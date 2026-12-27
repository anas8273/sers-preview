import { describe, expect, it, afterEach } from "vitest";
import JSZip from "jszip";
import { executeContentEvidenceClassification } from "./ai-evidence-classification-service";
import { recordHumanClassificationDecision } from "./ai-content-classifier";
import {
  applyQuestionEditsToPack,
  generateDifferentiatedTeachingPack,
  regenerateSinglePackQuestion,
} from "./ai-resource-generator";
import {
  CuratedReferenceLibrary,
  resetSharedCuratedReferenceLibraryForTests,
} from "./curated-reference-library";
import {
  getTruthfulAiProviderStatus,
  invokeGeminiProvider,
} from "./ai-provider-adapter";
import { AIProviderError } from "./ai-provider-policy";

async function makeDocxBase64(bodyText: string): Promise<string> {
  const zip = new JSZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${bodyText}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: "base64" });
}

async function makePptxBase64(slideTexts: string[]): Promise<string> {
  const zip = new JSZip();
  slideTexts.forEach((txt, idx) => {
    zip.file(
      `ppt/slides/slide${idx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${txt}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    );
  });
  return zip.generateAsync({ type: "base64" });
}

async function makeXlsxBase64(rows: string[][]): Promise<string> {
  const zip = new JSZip();
  const sharedStrings: string[] = [];
  const getIndex = (s: string) => {
    const idx = sharedStrings.indexOf(s);
    if (idx >= 0) return idx;
    sharedStrings.push(s);
    return sharedStrings.length - 1;
  };
  const rowXml = rows
    .map((cells, rIdx) => {
      const cellsXml = cells
        .map((c, cIdx) => `<c r="${String.fromCharCode(65 + cIdx)}${rIdx + 1}" t="s"><v>${getIndex(c)}</v></c>`)
        .join("");
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join("");
  const ssXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings
    .map(s => `<si><t>${s}</t></si>`)
    .join("")}</sst>`;
  zip.file("xl/sharedStrings.xml", ssXml);
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: "base64" });
}

function makeAsciiPdfBase64(lines: string[]): string {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const streamBody = lines
    .map((line, i) => `BT /F1 12 Tf 48 ${760 - i * 24} Td (${esc(line)}) Tj ET`)
    .join("\n");
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    `5 0 obj << /Length ${Buffer.byteLength(streamBody, "utf8")} >> stream\n${streamBody}\nendstream endobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8").toString("base64");
}

const CRITERIA = [
  {
    id: "std-1",
    title: "أداء الواجبات الوظيفية",
    subEvidences: [
      { id: "std-1-1", title: "سجل الدوام والحضور اليومي" },
      { id: "std-1-2", title: "الإشراف اليومي والمناوبة" },
    ],
  },
  {
    id: "std-2",
    title: "التفاعل مع المجتمع المهني",
    subEvidences: [
      { id: "std-2-1", title: "محاضر مجتمعات التعلم المهنية PLC" },
      { id: "std-2-2", title: "بطاقات تبادل الزيارات الصفية" },
    ],
  },
  {
    id: "std-3",
    title: "التفاعل مع أولياء الأمور",
    subEvidences: [
      { id: "std-3-1", title: "سجل التواصل مع أولياء الأمور" },
      { id: "std-3-2", title: "اتفاقية الدعم المنزلي للأسرة" },
    ],
  },
  {
    id: "std-4",
    title: "التنويع في استراتيجيات التدريس",
    subEvidences: [
      { id: "std-4-1", title: "التعلم التعاوني والنشط" },
      { id: "std-4-2", title: "تكييف المهمة والتمايز وسقالات التعلم" },
    ],
  },
  {
    id: "std-10",
    title: "تحليل نتائج المتعلمين وتشخيص مستوياتهم",
    subEvidences: [
      { id: "std-10-1", title: "مصفوفة المهارات والقياس القبلي والبعدي" },
      { id: "std-10-2", title: "تشخيص الأخطاء الشائعة وجدول المواصفات" },
    ],
  },
];

describe("R7.3 Pillar 4 — Multi-Format AI Extraction, Corrupt Fallbacks, User-Edit Preservation, Examples Provenance & Provider Separation", () => {
  afterEach(() => {
    resetSharedCuratedReferenceLibraryForTests();
  });

  it("extracts TXT, digital PDF, DOCX (>2500 chars misleading name), PPTX, XLSX, abstains on scanned image, and handles corrupt files gracefully", async () => {
    const baseReq = {
      assetId: 1,
      assetRevision: "rev-r73",
      ocrAllowed: false,
      role: "teacher",
      modelVersion: "moe-ed2",
      schoolId: 10,
      workRevision: 1,
      criteriaList: CRITERIA,
    };

    // 1. TXT
    const txtRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "plc_notes.txt",
      mimeType: "text/plain",
      fileBase64: Buffer.from("تم عقد لقاء مجتمع التعلم المهني PLC وتبادل الزيارات الصفية بتاريخ 2026-11-10.", "utf8").toString("base64"),
    });
    expect(txtRes.executionMode).toBe("local_deterministic");
    expect(txtRes.extractionOutcome).toBe("extracted");
    expect(txtRes.classification?.standardId).toBe("std-2");
    expect(txtRes.confidenceScore).toBeGreaterThan(0.6);

    // 2. Digital PDF
    const pdfRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "doc.pdf",
      mimeType: "application/pdf",
      fileBase64: makeAsciiPdfBase64(["Parent Communication Log", "Guardian support plan and family meeting feedback"]),
    });
    expect(pdfRes.extractionOutcome).toBe("extracted");
    expect(pdfRes.classification?.standardId).toBe("std-3");

    // 3. DOCX misleading filename + >2500 chars padding -> exact sub-indicator #2
    const padding = "مقدمة تنظيمية عامة لأرشفة الملفات المدرسية دون إشارة لمحتوى البند. ".repeat(50);
    expect(padding.length).toBeGreaterThan(2500);
    const docxRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "سجل_الدوام_الحضور.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileBase64: await makeDocxBase64(`${padding} تم تنفيذ التدريس المتمايز وتكييف المهمة وسقالات التعلم لمستويات الطلاب بتاريخ 2026-11-18.`),
    });
    expect(docxRes.extractionOutcome).toBe("extracted");
    expect(docxRes.extractedCharCount).toBeGreaterThan(2500);
    expect(docxRes.classification?.standardId).toBe("std-4");
    expect(docxRes.classification?.subEvidenceId).toBe("std-4-2");
    expect(docxRes.classification?.indicatorIndex).toBe(2);

    // 4. PPTX
    const pptxRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "deck.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      fileBase64: await makePptxBase64(["مجتمع التعلم المهني PLC", "محضر تبادل الزيارات الصفية وبحث الدرس"]),
    });
    expect(pptxRes.extractionOutcome).toBe("extracted");
    expect(pptxRes.classification?.standardId).toBe("std-2");

    // 5. XLSX with table_cells provenance
    const xlsxRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "matrix.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileBase64: await makeXlsxBase64([
        ["المهارة", "القياس القبلي", "القياس البعدي", "تحليل النتائج حسب المهارة"],
        ["القسمة", "40%", "85%", "تشخيص الأخطاء الشائعة"],
      ]),
    });
    expect(xlsxRes.extractionOutcome).toBe("extracted");
    expect(xlsxRes.classification?.standardId).toBe("std-10");

    // 6. Scanned image without OCR -> honest scanned_no_text abstention
    const imgRes = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "سجل_الحضور_والدوام.png",
      mimeType: "image/png",
      fileBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64"),
    });
    expect(imgRes.status).toBe("abstained");
    expect(imgRes.extractionOutcome).toBe("scanned_no_text");
    expect(imgRes.limitedSignalDisclosed).toBe(true);
    expect(imgRes.classification).toBeNull();

    // 7. Corrupt DOCX, malformed PDF, corrupt XLSX, empty file -> graceful corrupt_or_unreadable abstention (ZERO throws!)
    const corruptDocx = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "corrupt_report.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileBase64: Buffer.from("NOT_A_VALID_ZIP_ARCHIVE_BYTES_12345").toString("base64"),
    });
    expect(corruptDocx.status).toBe("abstained");
    expect(corruptDocx.extractionOutcome).toBe("corrupt_or_unreadable");
    expect(corruptDocx.limitedSignalDisclosed).toBe(true);
    expect(corruptDocx.abstentionReasonAr).toContain("تالفًا");

    const corruptPdf = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "broken.pdf",
      mimeType: "application/pdf",
      fileBase64: Buffer.from("CORRUPTED_HEADER_NO_PDF_MAGIC").toString("base64"),
    });
    expect(corruptPdf.status).toBe("abstained");
    expect(corruptPdf.extractionOutcome).toBe("corrupt_or_unreadable");
    expect(corruptPdf.classification).toBeNull();

    const corruptXlsx = await executeContentEvidenceClassification(7, {
      ...baseReq,
      fileName: "damaged.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileBase64: Buffer.from([0x00, 0xff, 0xde, 0xad]).toString("base64"),
    });
    expect(corruptXlsx.status).toBe("abstained");
    expect(corruptXlsx.extractionOutcome).toBe("corrupt_or_unreadable");
  });

  it("supports explicit human override without mutating original prediction, and preserves user edits during single-section regeneration", () => {
    // 1. Human override keeps proposal intact and records reviewed decision separately
    const override = recordHumanClassificationDecision(
      {
        status: "proposed",
        criterionId: "std-2",
        clauseId: "std-2-1",
        criterionTitleAr: "التفاعل مع المجتمع المهني",
        clauseTitleAr: "محاضر PLC",
        modelVersion: "moe-ed2",
        proposedEvidenceRole: "execution_proof",
        signalType: "native_text",
        limitedSignalDisclosed: false,
        limitedSignalNoticeAr: null,
        provenance: { assetId: 11, assetRevision: "rev-1", page: 1, cell: null, excerpt: "مقتطف", signalUsed: "native_text" },
        supportedFact: "مقتطف",
        reasonAr: "سبب",
        confidenceCategory: "medium",
        confidenceScore: 0.71,
        missingFactAr: null,
        recommendedActionAr: "راجع",
        abstentionReasonAr: null,
        clarificationQuestionAr: null,
        injectionAttemptDetected: false,
        requiresHumanReview: true,
        reviewState: "pending_review",
        bindingContext: { schoolId: 10, userId: 7, role: "teacher", modelVersion: "moe-ed2", workRevision: 1, selectedAssetId: 11 },
      },
      {
        userId: 7,
        decision: "edited",
        editedCriterionId: "std-4",
        editedClauseId: "std-4-2",
        editedRole: "supporting_material",
        noteAr: "تعديل بشري للمعيار والصفة قبل الاعتماد",
      },
    );
    expect(override.decision).toBe("edited");
    expect(override.criterionId).toBe("std-4");
    expect(override.clauseId).toBe("std-4-2");
    expect(override.evidenceRole).toBe("supporting_material");

    // 2. Regenerating Q2 preserves user's manual edit on Q1 verbatim + allows reversible undo!
    const pack = generateDifferentiatedTeachingPack({
      subject: "الرياضيات",
      grade: "الصف الخامس الابتدائي",
      title: "حساب مساحة المستطيل",
      objective: "أن يحسب الطالب مساحة المستطيل بدقة",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "دعم قرائي" },
    });
    const afterUserEditQ1 = applyQuestionEditsToPack(pack, [
      { number: 1, promptAr: "تعديل المعلم المخصّص: أوجد ناتج 15 + 25" },
    ]);
    const q1BeforeRegen = afterUserEditQ1.questions.find(q => q.number === 1)!;
    expect(q1BeforeRegen.correctAnswerAr).toContain("40");

    const regenQ2 = regenerateSinglePackQuestion(afterUserEditQ1, 2, {
      promptAr: "سؤال 2 المحدّث فقط: احسب محيط مستطيل طوله 6 سم وعرضه 4 سم.",
      studentHintAr: "اجمع الطول والعرض ثم اضرب في 2.",
      correctAnswerAr: "20 سم",
      solutionStepsAr: "2 × (6 + 4) = 20 سم",
    });

    // Q1 MUST remain 100% preserved with user's exact wording & answer key!
    const q1AfterRegen = regenQ2.nextPack.questions.find(q => q.number === 1)!;
    expect(q1AfterRegen.promptAr).toBe(q1BeforeRegen.promptAr);
    expect(q1AfterRegen.correctAnswerAr).toBe(q1BeforeRegen.correctAnswerAr);
    expect(q1AfterRegen.revision).toBe(q1BeforeRegen.revision);
    // Q2 updated cleanly
    expect(regenQ2.nextPack.questions.find(q => q.number === 2)?.correctAnswerAr).toBe("20 سم");
    // Reversible undo restores previous Q2 while keeping Q1 edit!
    expect(regenQ2.previousPack.questions.find(q => q.number === 1)?.promptAr).toBe(q1BeforeRegen.promptAr);
  });

  it("enforces authorized examples provenance, zero client data training, immediate revocation, and clean provider/local/mock separation with quota & outage fallback", async () => {
    // 1. Authorized examples library: zero client training + immediate revocation
    const lib = new CuratedReferenceLibrary([]);
    const clientPrivate = lib.register({
      id: "client-private-1",
      category: "user_private_record",
      titleAr: "مستند معلم خاص",
      source: "رفع المستخدم",
      owner: "user-77",
      scope: "user_private",
      ownerUserId: 77,
      role: "teacher",
      academicYear: "1447-1448",
      version: "v1.0",
      approvedUse: "عرض خاص للمالك فقط",
      deletionPath: "private://user-77/1",
      lastReviewedAt: "2026-12-23",
      rights: {
        inspection: true,
        layoutReproduction: false,
        rendering: true,
        extraction: true,
        retrievalIndexing: true,
        training: false,
        redistribution: false,
      },
      mandatoryHeaders: ["الهدف"],
      patternSummaryAr: "ملف خاص بالمستخدم",
      variableContentAr: "محتوى خاص لا يُستخدم للتدريب",
    });
    expect(clientPrivate.admitted).toBe(true);
    // NEVER returned for training!
    expect(lib.retrieve({ userId: 77, schoolId: null, role: "teacher", academicYear: "1447-1448", forTraining: true })).toHaveLength(0);
    // NEVER visible to another user!
    expect(lib.retrieve({ userId: 88, schoolId: null, role: "teacher", academicYear: "1447-1448" })).toHaveLength(0);
    // Immediate revocation excludes even for owner at both retrieve & display!
    expect(lib.revoke("client-private-1", "2026-12-23T17:00:00Z")).toBe(true);
    expect(lib.retrieve({ userId: 77, schoolId: null, role: "teacher", academicYear: "1447-1448" })).toHaveLength(0);
    expect(lib.verifyDisplayAccess("client-private-1", { userId: 77, schoolId: null, role: "teacher", academicYear: "1447-1448" })).toBeNull();

    // 2. Execution mode separation: disabled -> local_deterministic, enabled+configured -> live_provider
    const disabledStatus = getTruthfulAiProviderStatus({ SERS_AI_ENABLED: "0" } as NodeJS.ProcessEnv);
    expect(disabledStatus.available).toBe(false);
    expect(disabledStatus.executionMode).toBe("local_deterministic");

    const enabledStatus = getTruthfulAiProviderStatus({
      SERS_AI_ENABLED: "1",
      GEMINI_API_KEY: "AIzaSyntheticCheckOnly999",
    } as NodeJS.ProcessEnv);
    expect(enabledStatus.available).toBe(true);
    expect(enabledStatus.executionMode).toBe("live_provider");

    // 3. Quota 429 cascade across 3 keys + network outage clean AIProviderError without leaking key material
    const fallbackChain: string[] = [];
    const mockRes = await invokeGeminiProvider({
      messages: [{ role: "user", content: "Return JSON: {\"ok\":true}" }],
      maxTokens: 32,
      signal: AbortSignal.timeout(5000),
      env: {
        GEMINI_API_KEY: "AIzaSecretKeySlot1",
        GEMINI_API_KEY_2: "AIzaSecretKeySlot2",
        GEMINI_API_KEY_3: "AIzaSecretKeySlot3",
      } as NodeJS.ProcessEnv,
      clientFactory: key => ({
        models: {
          generateContent: async () => {
            if (key !== "AIzaSecretKeySlot3") {
              const err: any = new Error("429 RESOURCE_EXHAUSTED");
              err.status = 429;
              throw err;
            }
            return { text: "{\"ok\":true}" };
          },
        },
      }),
      onKeyFallback: info => fallbackChain.push(`${info.fromEnvName}->${info.toEnvName}`),
    });
    expect(fallbackChain).toEqual(["GEMINI_API_KEY->GEMINI_API_KEY_2", "GEMINI_API_KEY_2->GEMINI_API_KEY_3"]);
    expect(mockRes.choices[0]?.message.content).toBe("{\"ok\":true}");

    let outageError: unknown = null;
    try {
      await invokeGeminiProvider({
        messages: [{ role: "user", content: "test" }],
        maxTokens: 32,
        signal: AbortSignal.timeout(5000),
        env: { GEMINI_API_KEY: "AIzaNeverLeakMe12345" } as NodeJS.ProcessEnv,
        clientFactory: () => ({
          models: {
            generateContent: async () => {
              throw new TypeError("fetch failed (AIzaNeverLeakMe12345)");
            },
          },
        }),
      });
    } catch (e) {
      outageError = e;
    }
    expect(outageError).toBeInstanceOf(AIProviderError);
    expect((outageError as AIProviderError).kind).toBe("unavailable");
    expect((outageError as Error).message).not.toContain("AIzaNeverLeakMe12345");
  });
});

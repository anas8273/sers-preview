import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildPublicVerifyUrl,
  createUtf8QRCode,
  encodeQrUtf8Bytes,
  formatVerifyCode12Display,
  generateQRDataURL,
  normalizePublicVerifyCode12,
} from "./qr-utils";
import {
  applyNumeralModeToHtml,
  downloadOrShareExportBlob,
  formatExportTextNumerals,
} from "./pdf-export";
import {
  removeWhiteBackgroundFromImageData,
  sanitizeLetterheadMinistryHeader,
} from "../components/LetterheadStampPad";
import {
  formatVerifyDocumentTypeAr,
  normalizeVerifyCode12Input,
  resolveVerifyStatusCardMeta,
} from "../pages/VerifyDocumentPage";
import {
  CERTIFICATE_TYPES_CATALOG,
  formatCertificateDisplayName,
  formatCertificateNumerals,
  preflightCertificateTruthSlots,
} from "../pages/CertificateBuilder";
import {
  adaptSmartDocumentToOfficialForm,
  buildAutoTableOfContents,
  mapVisualThemeToOfficialA4Theme,
  removeNamedDraft,
  upsertNamedDraft,
  type NamedStudioDraft,
} from "../pages/OfficialFormsStudioPage";
import {
  CANONICAL_VISUAL_THEMES_8,
  CERTIFICATE_STRUCTURES_6,
  LAYOUT_MASTERS_5,
} from "@shared/visual-themes-registry";
import {
  SMART_DOCUMENT_DOMAINS,
  SMART_DOCUMENTS_CATALOG_BATCH1,
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  searchSmartDocumentsArabic,
} from "@shared/smart-documents-catalog";

const readClient = (relPath: string) =>
  readFileSync(resolve(process.cwd(), "client/src", relPath), "utf8");

describe("v8.0-S3 Track D: UTF-8 Arabic QR Encoding & Public Verify URL", () => {
  it("encodes Arabic names, titles, and URLs as exact UTF-8 bytes without Latin-1 mojibake", () => {
    const sample = "شهادة الأداء الوظيفي — أ. عبد الله بن محمد القحطاني | https://sers.edu.sa/verify/SERS1234ABCD";
    const encodedBytes = encodeQrUtf8Bytes(sample);
    const expectedBytes = Array.from(new TextEncoder().encode(sample));

    expect(encodedBytes).toEqual(expectedBytes);
    // Arabic letters are 2 bytes each in UTF-8, strictly exceeding JS UTF-16 string length
    expect(encodedBytes.length).toBeGreaterThan(sample.length);

    // Exact roundtrip proves zero mojibake corruption
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(encodedBytes));
    expect(decoded).toBe(sample);

    // QR matrix generates cleanly and produces a valid data URL
    const qr = createUtf8QRCode(sample, "M");
    expect(qr.getModuleCount()).toBeGreaterThan(29);
    const dataUrl = generateQRDataURL(sample, 4);
    expect(dataUrl).toMatch(/^data:image\/gif;base64,[A-Za-z0-9+/=]+$/);
  });

  it("normalizes Arabic-Indic digits, hyphens, and spaces in buildPublicVerifyUrl", () => {
    expect(normalizePublicVerifyCode12("sers-١٢٣٤-ab٥٦")).toBe("SERS1234AB56");
    expect(normalizePublicVerifyCode12(" \u200FSERS ٩٨٧٦ — 5432 ")).toBe("SERS98765432");
    expect(formatVerifyCode12Display("sers-١٢٣٤-ab٥٦")).toBe("SERS-1234-AB56");

    expect(buildPublicVerifyUrl("sers-١٢٣٤-ab٥٦")).toBe(
      "https://sers.edu.sa/verify/SERS1234AB56",
    );
    expect(buildPublicVerifyUrl("SERS-9988-7766", "https://school.sers.edu.sa/")).toBe(
      "https://school.sers.edu.sa/verify/SERS99887766",
    );
    // Rejects unsafe origins and falls back to canonical origin
    expect(buildPublicVerifyUrl("ABCD1234EF56", "javascript:alert(1)")).toBe(
      "https://sers.edu.sa/verify/ABCD1234EF56",
    );
    expect(buildPublicVerifyUrl("")).toBe("https://sers.edu.sa/verify");
  });
});

describe("v8.0-S3 Track D: Mobile Web Share + Anchor Fallback & Numeral Integration", () => {
  const makeMockDoc = () => {
    const clicked: Array<{ href: string; download: string }> = [];
    const anchor = {
      href: "",
      download: "",
      rel: "",
      style: { display: "" },
      click: vi.fn(() => {
        clicked.push({ href: anchor.href, download: anchor.download });
      }),
    };
    const doc = {
      createElement: vi.fn(() => anchor),
      body: {
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
    } as unknown as Document;
    const urlApi = {
      createObjectURL: vi.fn(() => "blob:sers-mock-1"),
      revokeObjectURL: vi.fn(),
    };
    return { doc, urlApi, anchor, clicked };
  };

  it("uses Web Share Level 2 (navigator.share({ files })) when canShare returns true", async () => {
    const blob = new Blob(["%PDF-1.7"], { type: "application/pdf" });
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);
    const { doc, urlApi } = makeMockDoc();

    const result = await downloadOrShareExportBlob(blob, "شهادة_1448.pdf", {
      nav: { share, canShare },
      doc,
      urlApi,
    });

    expect(result).toEqual({ method: "web-share", filename: "شهادة_1448.pdf" });
    expect(canShare).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    expect(urlApi.createObjectURL).not.toHaveBeenCalled();
  });

  it("treats AbortError from user cancelling share sheet as cancelled without double download", async () => {
    const blob = new Blob(["%PDF-1.7"], { type: "application/pdf" });
    const abortErr = Object.assign(new Error("User cancelled"), { name: "AbortError" });
    const share = vi.fn(async () => {
      throw abortErr;
    });
    const canShare = vi.fn(() => true);
    const { doc, urlApi } = makeMockDoc();

    const result = await downloadOrShareExportBlob(blob, "تقرير.pdf", {
      nav: { share, canShare },
      doc,
      urlApi,
    });

    expect(result).toEqual({ method: "cancelled", filename: "تقرير.pdf" });
    expect(urlApi.createObjectURL).not.toHaveBeenCalled();
  });

  it("falls back cleanly to <a download> when Web Share is unsupported or rejects with non-AbortError", async () => {
    const blob = new Blob(["DOCX"], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    // Case 1: Desktop browser without navigator.share
    const mock1 = makeMockDoc();
    const res1 = await downloadOrShareExportBlob(blob, "تقرير/1448:رسمي?.docx", {
      nav: {},
      doc: mock1.doc,
      urlApi: mock1.urlApi,
    });
    expect(res1).toEqual({ method: "anchor-download", filename: "تقرير_1448_رسمي_.docx" });
    expect(mock1.clicked).toEqual([
      { href: "blob:sers-mock-1", download: "تقرير_1448_رسمي_.docx" },
    ]);

    // Case 2: navigator.share fails (e.g. expired user activation NotAllowedError)
    const mock2 = makeMockDoc();
    const res2 = await downloadOrShareExportBlob(blob, "نموذج.docx", {
      nav: {
        canShare: () => true,
        share: async () => {
          throw Object.assign(new Error("Gesture expired"), { name: "NotAllowedError" });
        },
      },
      doc: mock2.doc,
      urlApi: mock2.urlApi,
    });
    expect(res2).toEqual({ method: "anchor-download", filename: "نموذج.docx" });
    expect(mock2.clicked).toHaveLength(1);
  });

  it("formats Arabic-Indic vs Western numerals in export HTML while protecting tags, styles, URLs, and SERS codes", () => {
    const text = "التاريخ 1448/06/15 هـ — الرمز SERS-CRT-01 — https://sers.edu.sa/verify/SERS1234ABCD";
    const indic = formatExportTextNumerals(text, "arabic_indic");
    expect(indic).toContain("١٤٤٨/٠٦/١٥");
    expect(indic).toContain("SERS-CRT-01");
    expect(indic).toContain("https://sers.edu.sa/verify/SERS1234ABCD");

    const backToWestern = formatExportTextNumerals(indic, "western");
    expect(backToWestern).toContain("1448/06/15");

    const html = `<style>.a { width: 210mm; }</style><div data-page="1">عدد الشواهد: 12 شاهدًا (SERS-CRT-01)</div>`;
    const convertedHtml = applyNumeralModeToHtml(html, "arabic_indic");
    expect(convertedHtml).toContain("width: 210mm");
    expect(convertedHtml).toContain('data-page="1"');
    expect(convertedHtml).toContain("عدد الشواهد: ١٢ شاهدًا");
    expect(convertedHtml).toContain("SERS-CRT-01");
  });
});

describe("v8.0-S3 Track D: Transparent Stamp White-Pixel Removal & LetterheadStampPad", () => {
  it("removes white/near-white neutral paper pixels while preserving colored and dark stamp ink", () => {
    // 6-pixel test image:
    // 0: Pure white paper (255,255,255,255) -> alpha 0
    // 1: Near-white paper (236,238,234,255) -> alpha 0
    // 2: Soft edge gray (210,210,210,255)   -> feathered (0 < alpha < 255)
    // 3: Royal blue school stamp ink (24,68,168,255) -> preserved alpha 255
    // 4: Crimson red ink (180,28,38,255)    -> preserved alpha 255
    // 5: Dark black ink (18,22,26,255)      -> preserved alpha 255
    const original = {
      width: 6,
      height: 1,
      data: new Uint8ClampedArray([
        255, 255, 255, 255,
        236, 238, 234, 255,
        210, 210, 210, 255,
        24, 68, 168, 255,
        180, 28, 38, 255,
        18, 22, 26, 255,
      ]),
    };

    const result = removeWhiteBackgroundFromImageData(original, {
      luminanceThreshold: 225,
      neutralChromaThreshold: 34,
      featherRange: 28,
    });

    // Does not mutate source buffer
    expect(original.data[3]).toBe(255);

    // Pure white & near-white paper become transparent
    expect(result.data[0 * 4 + 3]).toBe(0);
    expect(result.data[1 * 4 + 3]).toBe(0);

    // Anti-aliased edge pixel is softly feathered
    const edgeAlpha = result.data[2 * 4 + 3];
    expect(edgeAlpha).toBeGreaterThan(0);
    expect(edgeAlpha).toBeLessThan(255);

    // Colored & dark stamp inks remain 100% opaque
    expect(result.data[3 * 4 + 3]).toBe(255);
    expect(result.data[4 * 4 + 3]).toBe(255);
    expect(result.data[5 * 4 + 3]).toBe(255);
  });

  it("sanitizes obsolete pre-2015 ministry wording and follows Modern Web Guidance in LetterheadStampPad.tsx", () => {
    expect(sanitizeLetterheadMinistryHeader("المملكة العربية السعودية — وزارة التربية والتعليم")).toBe(
      "المملكة العربية السعودية — وزارة التعليم",
    );

    const src = readClient("components/LetterheadStampPad.tsx");
    expect(src).toContain('touchAction: "none"');
    expect(src).toContain("setPointerCapture");
    expect(src).toContain("trpc.branding.saveLetterheadStamp");
    expect(src).toContain('className="sr-only"');
    expect(src).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(src).toContain("بديل لوحة المفاتيح");
    expect(src).not.toMatch(/localStorage\.(getItem|setItem|removeItem)/);
  });
});

describe("v8.0-S3 Track D: Public /verify & /verify/:code Verification Portal", () => {
  it("normalizes 12-char and SERS-prefixed 16-char verification codes with Arabic-Indic digits and maps Arabic status & document type labels", () => {
    expect(normalizeVerifyCode12Input("sers-١٢٣٤-٥٦٧٨")).toBe("SERS12345678");
    expect(normalizeVerifyCode12Input("  ABcd-٠١٢٣-EF45  ")).toBe("ABCD0123EF45");
    expect(normalizeVerifyCode12Input("SERS-A1B2-C3D4-E5F6")).toBe("A1B2C3D4E5F6");
    expect(normalizeVerifyCode12Input("sers-١٢٣٤-٥٦٧٨-abcd")).toBe("12345678ABCD");

    expect(resolveVerifyStatusCardMeta("authentic").badgeAr).toBe("موثّق وسارٍ");
    expect(resolveVerifyStatusCardMeta("revoked").badgeAr).toBe("ملغى / مستبدل");
    expect(resolveVerifyStatusCardMeta("not_found").badgeAr).toBe("غير موجود");

    expect(formatVerifyDocumentTypeAr("certificate")).toBe("شهادة رسمية");
    expect(formatVerifyDocumentTypeAr("official_output")).toBe("مخرج رسمي موثّق");
  });

  it("registers /verify and /verify/:code publicly in App.tsx and keeps zero PII leakage in VerifyDocumentPage.tsx", () => {
    const appSrc = readClient("App.tsx");
    expect(appSrc).toContain('path={"/verify/:code"}');
    expect(appSrc).toContain('path={"/verify"}');
    expect(appSrc).toContain("isPublicVerifyRoute");
    expect(appSrc).toContain('if (location.startsWith("/output/")) return null;');

    const verifySrc = readClient("pages/VerifyDocumentPage.tsx");
    expect(verifySrc).toContain("trpc.verify.byCode12");
    expect(verifySrc).toContain("formatVerifyDocumentTypeAr");
    expect(verifySrc).toContain("موثّق وسارٍ");
    expect(verifySrc).toContain("ملغى / مستبدل");
    expect(verifySrc).toContain("غير موجود");
    expect(verifySrc).toContain("<search>");
    expect(verifySrc).toContain('autoCorrect="off"');
    expect(verifySrc).toContain("PDPL");
    expect(verifySrc).not.toContain("nationalId");
  });
});

describe("v8.0-S3 Track D: CertificateBuilder S1..S6, SERS-CRT-01, Nafis Family, Numerals & Name Shortener", () => {
  it("wires all 6 certificate structures (S1..S6), SERS-CRT-01, and SERS-CRT-10 Nafis Family certificate", () => {
    expect(CERTIFICATE_STRUCTURES_6).toHaveLength(6);
    expect(new Set(CERTIFICATE_STRUCTURES_6.map(s => s.code)).size).toBe(6);

    const crt01 = CERTIFICATE_TYPES_CATALOG.find(t => t.catalogCode === "SERS-CRT-01");
    const nafisFamily = CERTIFICATE_TYPES_CATALOG.find(t => t.catalogCode === "SERS-CRT-10");
    expect(crt01?.title).toBe("شهادة الأداء الوظيفي");
    expect(crt01?.defaultStructureId).toBe("S3_JOB_PERFORMANCE_OFFICIAL");
    expect(nafisFamily?.title).toBe("شهادة أسر نافس");
    expect(nafisFamily?.defaultStructureId).toBe("S6_FAMILY_PARTNERSHIP_HONOR");

    // 3/4-part Saudi compound name shortener preserves "عبد الله" as one indivisible unit
    expect(formatCertificateDisplayName("عبد الله بن محمد بن سعيد القحطاني", "3")).toBe(
      "عبد الله محمد القحطاني",
    );
    expect(formatCertificateDisplayName("عبد الله بن محمد بن سعيد القحطاني", "4")).toBe(
      "عبد الله محمد سعيد القحطاني",
    );
    expect(formatCertificateDisplayName("عبد الله بن محمد بن سعيد القحطاني", "full")).toBe(
      "عبد الله بن محمد بن سعيد القحطاني",
    );

    // Numeral toggle preserves SERS codes while converting dates/counts
    expect(formatCertificateNumerals("دورة 1448 هـ — SERS-CRT-01", "arabic_indic", "ar")).toBe(
      "دورة ١٤٤٨ هـ — SERS-CRT-01",
    );

    // [[SLOT]] preflight warning catches unresolved placeholders
    const blocked = preflightCertificateTruthSlots({
      recipientName: "[[SLOT:TEXT|اسم المستلم|required]]",
      reason: "شهادة {{topic}}",
    });
    expect(blocked.valid).toBe(false);
    expect(blocked.requiredCount).toBe(2);

    const clean = preflightCertificateTruthSlots({
      recipientName: "أ. عبد الله القحطاني",
      reason: "تقديرًا للتميز الوظيفي خلال العام الدراسي 1448 هـ",
    });
    expect(clean.valid).toBe(true);

    const src = readClient("pages/CertificateBuilder.tsx");
    expect(src).toContain("CERTIFICATE_STRUCTURES_6");
    expect(src).toContain("LetterheadStampPad");
    expect(src).toContain("certificate-truth-slot-warning");
    expect(src).not.toMatch(/قائدة?\s+مدرسة/);
  });
});

describe("v8.0-S3 Track D: OfficialFormsStudioPage 75 Live Smart Docs, 8×5 Switcher, Named Drafts & Auto-TOC", () => {
  it("searches and filters all 75 live Batch 1 parametric Smart Documents with Arabic normalization", () => {
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(75);
    expect(SMART_DOCUMENT_DOMAINS).toHaveLength(9);
    expect(CANONICAL_VISUAL_THEMES_8).toHaveLength(8);
    expect(LAYOUT_MASTERS_5).toHaveLength(5);

    // Arabic normalized search (diacritics / hamza / taa marbuta tolerant)
    const perfCertMatches = searchSmartDocumentsArabic("شهاده الاداء الوظيفي");
    expect(perfCertMatches.some(d => d.code === "SERS-CRT-01")).toBe(true);

    const nafisMatches = searchSmartDocumentsArabic("اسر نافس");
    expect(nafisMatches.some(d => d.code === "SERS-CRT-10")).toBe(true);

    const photoConsentMatches = searchSmartDocumentsArabic("موافقه التصوير");
    expect(photoConsentMatches.some(d => d.requiresPhotoConsent4Clauses)).toBe(true);

    const confidentialDocs = filterSmartDocumentsByDomainOrRole({ confidentialOnly: true });
    expect(confidentialDocs.length).toBeGreaterThan(0);
    expect(confidentialDocs.every(d => d.confidentialDefault)).toBe(true);

    // Adapts any Smart Document into a full editable OfficialFormDefinition
    const crt01 = getSmartDocumentByCode("SERS-CRT-01")!;
    const adapted = adaptSmartDocumentToOfficialForm(crt01);
    expect(adapted.code).toBe("SERS-CRT-01");
    expect(adapted.metaFields.length).toBeGreaterThan(0);
    expect(adapted.contentFields.length).toBeGreaterThan(0);
    expect(adapted.defaultSigners.length).toBeGreaterThanOrEqual(2);

    // Every one of the 8 canonical themes maps to a valid OfficialA4ThemeId
    for (const vt of CANONICAL_VISUAL_THEMES_8) {
      expect(mapVisualThemeToOfficialA4Theme(vt.id)).toBeTruthy();
    }
  });

  it("manages named drafts cleanly and generates accurate Auto-TOC (فهرس تلقائي) entries", () => {
    const makeDraft = (id: string, name: string): NamedStudioDraft => ({
      id,
      name,
      formSlug: "program-execution-report",
      formCode: "MOE-RPT-01",
      formTitle: "تقرير تنفيذ برنامج",
      updatedAt: "2026-12-28T01:00:00.000Z",
      snapshot: {
        themeId: "moe-teal",
        visualThemeId: "moe-formal-teal",
        layoutId: "L1_OFFICIAL_LETTERHEAD",
        educationDepartment: "تعليم الرياض",
        schoolName: "ثانوية النجاح",
        hijriDate: "1448/05/12 هـ",
        academicTerm: "الفصل الأول",
        showMinistryLogo: true,
        customTitle: name,
        metaValues: { programName: "مبادرة القراءة" },
        contentValues: { objectives: "تنمية مهارات الفهم القرائي لدى الطلاب" },
        qrUrl: "",
        qrLabel: "",
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. خالد العتيبي" }],
        isConfidential: false,
        includePhotoConsent4Clauses: true,
      },
    });

    let drafts: NamedStudioDraft[] = [];
    drafts = upsertNamedDraft(drafts, makeDraft("d1", "مسودة 1"));
    drafts = upsertNamedDraft(drafts, makeDraft("d2", "مسودة 2"));
    drafts = upsertNamedDraft(drafts, makeDraft("d1", "مسودة 1 محدثة"));

    expect(drafts).toHaveLength(2);
    expect(drafts[0].id).toBe("d1");
    expect(drafts[0].name).toBe("مسودة 1 محدثة");

    drafts = removeNamedDraft(drafts, "d2");
    expect(drafts).toHaveLength(1);
    expect(drafts[0].id).toBe("d1");

    const toc = buildAutoTableOfContents({
      documentTitle: "تقرير مبادرة نافس للقراءة",
      metaValues: { programName: "مبادرة القراءة" },
      contentFields: [
        { key: "objectives", label: "الأهداف التربوية" },
        { key: "results", label: "النتائج والتوصيات" },
      ],
      contentValues: {
        objectives: "رفع مستوى الفهم القرائي بنسبة 20%",
        results: "",
      },
      photosCount: 2,
      includePhotoConsent4Clauses: true,
      signersCount: 2,
    });

    expect(toc.map(e => e.kind)).toEqual([
      "header",
      "metadata",
      "section",
      "section",
      "photos",
      "photo_consent",
      "signers",
    ]);
    expect(toc[2].filled).toBe(true);
    expect(toc[2].wordCount).toBe(6);
    expect(toc[3].filled).toBe(false);
    expect(toc[5].titleAr).toContain("4 بنود PDPL");
  });

  it("wires 75 catalog, 8×5 switcher, 4-clause photo consent, [[SLOT]] blocker, «سري» watermark, and LetterheadStampPad in OfficialFormsStudioPage.tsx", () => {
    const src = readClient("pages/OfficialFormsStudioPage.tsx");
    expect(src).toContain("SMART_DOCUMENTS_CATALOG_BATCH1");
    expect(src).toContain("studio-8-themes-switcher");
    expect(src).toContain("studio-5-layouts-switcher");
    expect(src).toContain("studio-truth-slot-blocker");
    expect(src).toContain("studio-confidential-watermark");
    expect(src).toContain("studio-photo-consent-toggle");
    expect(src).toContain("PHOTO_CONSENT_4_CLAUSES_STRUCTURED");
    expect(src).toContain("studio-auto-toc-list");
    expect(src).toContain("LetterheadStampPad");
    expect(src).toContain("organizationId={activeOrgId}");
    expect(src).not.toMatch(/قائدة?\s+مدرسة/);
  });
});

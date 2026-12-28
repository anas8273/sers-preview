import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { legacyPdfAuditLogs } from "../drizzle/launch-ops";
import { users } from "../drizzle/schema";
import { LEGACY_PDF_MAX_BYTES } from "../shared/launch-ops-contracts";
import { CANONICAL_SAUDI_ROLES_18 } from "../shared/role-pack-registry";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import { getSmartDocumentByCode } from "../shared/smart-documents-catalog";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";
import { appRouter } from "./routers";
import {
  decodeAndValidatePdfBase64,
  enhancePdfAuditWithAiIfAvailable,
  extractVoiceFieldsEngine,
  redactPdplSensitiveText,
  resetVoiceAuditRateLimitersForTests,
  resolveVoiceRoleTemplate,
  runSaudiLegacyPdfComplianceAudit,
  type VoiceAiInvoker,
} from "./v8-voice-pdf-audit-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.90.1.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s10a-voice-${user.id}`,
          name: user.name,
          email: `s10a-voice-${user.id}@sers.test`,
          loginMethod: "standalone",
          role: user.role ?? "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as TrpcContext["user"])
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

function callVoiceAudit(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).voiceAudit;
}

// ─── 1. 18-Role Voice-to-Form Auto-Fill (`C-12`) Hermetic Suite ──────────────

describe("v8.1-S10a Voice-to-Form Auto-Fill (C-12) — 18 Canonical Saudi Roles & PDPL", () => {
  beforeEach(() => {
    resetVoiceAuditRateLimitersForTests();
  });

  it("lists all 18 canonical Saudi school role templates with gender-inflected titles & live smart doc links", async () => {
    const caller = callVoiceAudit(makeCtx(null));

    const boysRes = await caller.listVoiceRoleTemplates({ schoolGenderMode: "boys" });
    expect(boysRes.totalRoles).toBe(18);
    expect(boysRes.templates).toHaveLength(18);

    const roleIds = boysRes.templates.map(t => t.roleId);
    expect(roleIds).toEqual(CANONICAL_SAUDI_ROLES_18.map(r => r.id));

    const principalBoys = boysRes.templates.find(t => t.roleId === "principal");
    expect(principalBoys?.inflectedRoleTitleAr).toBe("مدير المدرسة");

    const girlsRes = await caller.listVoiceRoleTemplates({ schoolGenderMode: "girls" });
    const principalGirls = girlsRes.templates.find(t => t.roleId === "principal");
    expect(principalGirls?.inflectedRoleTitleAr).toBe("مديرة المدرسة");

    const kgRes = await caller.listVoiceRoleTemplates({ schoolGenderMode: "early_childhood" });
    const principalKg = kgRes.templates.find(t => t.roleId === "principal");
    expect(principalKg?.inflectedRoleTitleAr).toBe("مديرة الروضة");

    for (const tpl of boysRes.templates) {
      expect(tpl.fields.length).toBeGreaterThanOrEqual(4);
      expect(tpl.samplePromptAr.length).toBeGreaterThan(20);
      for (const rec of tpl.recommendedSmartDocs) {
        expect(getSmartDocumentByCode(rec.code)).toBeDefined();
        expect(rec.upgradeRoute).toBe(`/forms/${rec.code.toLowerCase()}`);
      }
    }
  });

  it("resolves all 18 canonical role IDs plus Arabic role labels & coordinator aliases", () => {
    for (const role of CANONICAL_SAUDI_ROLES_18) {
      const tpl = resolveVoiceRoleTemplate(role.id);
      expect(tpl?.roleId).toBe(role.id);
    }

    expect(resolveVoiceRoleTemplate("مدير المدرسة")?.roleId).toBe("principal");
    expect(resolveVoiceRoleTemplate("وكيل الشؤون التعليمية")?.roleId).toBe("deputy-academic");
    expect(resolveVoiceRoleTemplate("وكيل الشؤون المدرسية")?.roleId).toBe("deputy-school");
    expect(resolveVoiceRoleTemplate("وكيل شؤون الطلاب")?.roleId).toBe("deputy-student");
    expect(resolveVoiceRoleTemplate("الموجه الصحي")?.roleId).toBe("counselor-health");
    expect(resolveVoiceRoleTemplate("معلم التربية البدنية")?.roleId).toBe("pe-teacher");
    expect(resolveVoiceRoleTemplate("منسق الأمن والسلامة")?.roleId).toBe("deputy-school");
    expect(resolveVoiceRoleTemplate("منسق التميز والجودة")?.roleId).toBe("reviewer-supervisor");
    expect(resolveVoiceRoleTemplate("الإداري/السكرتير")?.roleId).toBe("admin-assistant");
    expect(resolveVoiceRoleTemplate("unknown-role-xyz")).toBeNull();
  });

  it("extracts structured fields deterministically across ALL 18 roles without external API key and ALWAYS requires user confirmation", async () => {
    const caller = callVoiceAudit(makeCtx({ id: 101, name: "أ. سالم الدوسري" }));
    const { templates } = await caller.listVoiceRoleTemplates();

    for (const tpl of templates) {
      const result = await caller.extractVoiceFields({
        roleKey: tpl.roleId,
        transcriptAr: tpl.samplePromptAr,
        allowAiEnhancement: false,
      });

      expect(result.roleId).toBe(tpl.roleId);
      expect(result.requiresUserConfirmation).toBe(true);
      expect(result.engineMode).toBe("deterministic_fallback");
      expect(result.fields.length).toBeGreaterThanOrEqual(3);
      expect(result.overallConfidence).toBeGreaterThan(0.5);
      expect(result.missingRequiredFields.length).toBe(0);
    }
  });

  it("handles Arabic-Indic digits, Hijri dates, and Arabic number words deterministically", async () => {
    const res = await extractVoiceFieldsEngine({
      roleKey: "activity-leader",
      transcriptAr:
        "تنفيذ مبادرة التشجير المدرسي بتاريخ ١٤٤٨/٠٤/١٢ بمشاركة ٣٥ طالبًا وبمجموع ٧٠ ساعة تطوعية ومخرجات ممتازة للتطوع.",
      allowAiEnhancement: false,
    });

    expect(res.requiresUserConfirmation).toBe(true);
    expect(res.fieldValues.dateIso).toBe("1448/04/12هـ");
    expect(res.fieldValues.participantsCount).toBe("35");
    expect(res.fieldValues.volunteerHours).toBe("70");
    expect(res.fieldValues.activityTitle).toContain("التشجير");
  });

  it("STRICT PDPL: redacts Saudi National IDs, mobile phones, emails, and medical diagnoses BEFORE calling invokeAiRouter2026", async () => {
    const capturedPrompts: string[] = [];
    const aiSpy: VoiceAiInvoker = vi.fn(async input => {
      capturedPrompts.push(String(input.prompt));
      return {
        id: "mock-ai-1",
        created: Math.floor(Date.now() / 1000),
        model: "gemini-helium",
        storeDisabled: true as const,
        taskClass: "structured_form" as const,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: JSON.stringify({
                fields: [
                  { key: "programTitle", value: "برنامج التوعية الوقائية", confidence: 0.94 },
                  { key: "dateIso", value: "2026-10-20", confidence: 0.96 },
                  { key: "beneficiariesCount", value: "42", confidence: 0.92 },
                  {
                    key: "findingsAr",
                    value: "توعية عامة دون ذكر تشخيصات أو هوية 1055123456 أو 0551234567 أو الربو",
                    confidence: 0.9,
                  },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
      };
    });

    const rawTranscript =
      "تنفيذ برنامج التوعية الوقائية بتاريخ 2026-10-20 لعدد 42 طالبًا، تواصل مع ولي الأمر على 0551234567 أو +966509876543 ورقم الهوية 1055123456 وإقامة ٢٠٨٨٩٩١١٢٢ وبريد parent@school.edu.sa مع ملاحظة إصابة الطالب بالربو والسكري.";

    const res = await extractVoiceFieldsEngine({
      roleKey: "counselor-health",
      transcriptAr: rawTranscript,
      formContext: {
        guardianNote: "جوال احتياطي 0541112233 هوية 1099112233 مصاب بالصرع",
      },
      allowAiEnhancement: true,
      aiInvoker: aiSpy,
    });

    expect(aiSpy).toHaveBeenCalledTimes(1);
    expect(capturedPrompts).toHaveLength(1);
    const sentPrompt = capturedPrompts[0]!;

    // ZERO raw National IDs, mobile numbers, emails, or medical diagnoses may reach external AI!
    expect(sentPrompt).not.toContain("1055123456");
    expect(sentPrompt).not.toContain("2088991122");
    expect(sentPrompt).not.toContain("1099112233");
    expect(sentPrompt).not.toContain("0551234567");
    expect(sentPrompt).not.toContain("966509876543");
    expect(sentPrompt).not.toContain("0541112233");
    expect(sentPrompt).not.toContain("parent@school.edu.sa");
    expect(containsMedicalDiagnosisLeak(sentPrompt)).toBe(false);

    // Output fields ALSO defense-in-depth scrubbed even if AI echoed anything back!
    const allReturnedValues = Object.values(res.fieldValues).join(" ");
    expect(allReturnedValues).not.toContain("1055123456");
    expect(allReturnedValues).not.toContain("0551234567");
    expect(containsMedicalDiagnosisLeak(allReturnedValues)).toBe(false);

    expect(res.requiresUserConfirmation).toBe(true);
    expect(res.engineMode).toBe("gemini_2026");
    expect(res.pdplRedaction.hadPdplRedactions).toBe(true);
    expect(res.pdplRedaction.nationalIdsRedacted).toBeGreaterThanOrEqual(3);
    expect(res.pdplRedaction.phonesRedacted).toBeGreaterThanOrEqual(3);
    expect(res.pdplRedaction.emailsRedacted).toBe(1);
    expect(res.pdplRedaction.medicalTermsRedacted).toBeGreaterThanOrEqual(3);
  });

  it("rejects unauthenticated callers on extractVoiceFields and listMyPdfAudits", async () => {
    const anonCaller = callVoiceAudit(makeCtx(null));
    await expect(
      anonCaller.extractVoiceFields({
        roleKey: "principal",
        transcriptAr: "اجتماع لجنة الجودة بتاريخ 2026-10-18",
      }),
    ).rejects.toThrow();
    await expect(anonCaller.listMyPdfAudits()).rejects.toThrow();
  });

  it("enforces rate limiting on extractVoiceFields after 30 requests per user window", async () => {
    const caller = callVoiceAudit(makeCtx({ id: 777, name: "أ. ماجد" }, "10.90.2.50"));
    for (let i = 0; i < 30; i += 1) {
      const res = await caller.extractVoiceFields({
        roleKey: "principal",
        transcriptAr: "اجتماع لجنة التميز بتاريخ 2026-10-18 والقرار اعتماد الخطة",
        allowAiEnhancement: false,
      });
      expect(res.requiresUserConfirmation).toBe(true);
    }

    await expect(
      caller.extractVoiceFields({
        roleKey: "principal",
        transcriptAr: "اجتماع إضافي",
        allowAiEnhancement: false,
      }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
});

// ─── 2. Legacy PDF AI Audit (`C-03`) Hermetic + Real Binary PDF `pdftotext` ──

describe("v8.1-S10a Legacy PDF AI Audit (C-03) — Real PDF pdftotext, Saudi Compliance & PDPL", () => {
  beforeEach(() => {
    resetVoiceAuditRateLimitersForTests();
  });

  afterAll(async () => {
    await closeBrowser();
  });

  it("audits a REAL binary Arabic PDF via pdftotext and detects legacy leader title, PDPL leaks (ID/phone/medical), missing truth-slots & recommends live smart docs", async () => {
    const legacyLeader = "\u0642\u0627\u0626\u062f \u0627\u0644\u0645\u062f\u0631\u0633\u0629";
    const html = `<!doctype html>
      <html lang="ar" dir="rtl">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: 'Cairo', 'Amiri', sans-serif; direction: rtl; padding: 24px;">
          <h1>وزارة التربية والتعليم — تقرير خطة تشغيلية قديمة</h1>
          <p>اعتماد ${legacyLeader}: أ. عبدالله</p>
          <p>بيانات طالب للمتابعة: الهوية الوطنية 1099887766 ورقم الجوال 0554433221.</p>
          <p>ملاحظة صحية مكشوفة: يعاني الطالب من الربو المزمن والسكري.</p>
          <p>تم تنفيذ النشاط بشكل وصفي عام دون قياس أثر.</p>
        </body>
      </html>`;

    const pdfBuffer = await renderHtmlToPdf(html, { format: "A4" });
    expect(pdfBuffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const publicCaller = callVoiceAudit(makeCtx(null, "10.90.3.11"));
    const result = await publicCaller.auditLegacyPdf({
      fileName: "old-school-plan.pdf",
      pdfBase64: pdfBuffer.toString("base64"),
      allowAiEnhancement: false,
    });

    expect(result.auditLogId).toBeNull();
    expect(result.sourceKind).toBe("pdf_upload");
    expect(result.extractionMethod).toBe("pdftotext");
    expect(result.extractedCharCount).toBeGreaterThan(50);
    expect(result.hasLegacyTerminology).toBe(true);
    expect(result.hasPdplRisk).toBe(true);
    expect(result.readinessTier).toBe("critical_pdpl_risk");
    expect(result.readinessScore).toBeLessThanOrEqual(45);

    const codes = result.issues.map(i => i.code);
    expect(codes).toContain("LEGACY_TERMINOLOGY_TITLE");
    expect(codes).toContain("LEGACY_MINISTRY_NAME");
    expect(codes).toContain("MISSING_ACADEMIC_DATE");
    expect(codes).toContain("MISSING_OFFICIAL_TRUTH_SLOTS");
    expect(codes).toContain("MISSING_ETEC_INDICATOR_KPI");
    expect(codes).toContain("PDPL_EXPOSED_NATIONAL_ID");
    expect(codes).toContain("PDPL_EXPOSED_PHONE_NUMBER");
    expect(codes).toContain("PDPL_EXPOSED_MEDICAL_DIAGNOSIS");

    // Critical issues MUST be prioritized at the top
    expect(result.issues[0]?.severity).toBe("critical");

    // Every recommended smart doc MUST exist in SERS's live 114-doc catalog
    expect(result.upgradedTemplateRecommendations.length).toBeGreaterThanOrEqual(3);
    for (const rec of result.upgradedTemplateRecommendations) {
      expect(getSmartDocumentByCode(rec.code)).toBeDefined();
      expect(rec.upgradeRoute).toBe(`/forms/${rec.code.toLowerCase()}`);
    }
  }, 30_000);

  it("scores a fully compliant 1448H Saudi MoE + ETEC 2026 document with zero PII as 'ready' (>= 85/100)", () => {
    const cleanText = [
      "المملكة العربية السعودية — وزارة التعليم — الإدارة العامة للتعليم بمنطقة الرياض",
      "مدرسة الدرعية الابتدائية النموذجية — العام الدراسي 1448هـ — التاريخ 2026-10-18",
      "تقرير خطة التحسين المرتبط بمؤشرات التقويم الذاتي المدرسي (ETEC 2026) ونواتج التعلم نافس.",
      "قياس قبلي وبعدي: ارتفع متوسط إتقان المهارات بنسبة 24% ليحقق مستوى 4 من شواهد الأثر.",
      "يعتمد مدير المدرسة — التوقيع والختم الرسمي — رمز التحقق الإلكتروني QR /verify",
    ].join("\n");

    const audit = runSaudiLegacyPdfComplianceAudit(cleanText);
    expect(audit.readinessScore).toBe(100);
    expect(audit.readinessTier).toBe("ready");
    expect(audit.issues).toHaveLength(0);
    expect(audit.hasLegacyTerminology).toBe(false);
    expect(audit.hasPdplRisk).toBe(false);
    expect(audit.truthSlotCoverage.missing).toHaveLength(0);
    expect(audit.upgradedTemplateRecommendations.length).toBeGreaterThanOrEqual(3);
  });

  it("STRICT PDPL: enhancePdfAuditWithAiIfAvailable sends ONLY locally-redacted text to external AI", async () => {
    const leakedPrompts: string[] = [];
    const aiSpy: VoiceAiInvoker = vi.fn(async input => {
      leakedPrompts.push(String(input.prompt));
      return {
        id: "mock-pdf-ai-1",
        created: Math.floor(Date.now() / 1000),
        model: "gemini-helium",
        storeDisabled: true as const,
        taskClass: "structured_form" as const,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: JSON.stringify({
                executiveSummaryAr: "يلزم إزالة البيانات الشخصية المكشوفة والترقية لقالب SERS الذكي.",
                quickWinsAr: [
                  "استبدال المسمى القديم بمسمى مدير المدرسة المعتمد.",
                  "حذف أرقام الهويات والجوالات فورًا وفق نظام PDPL.",
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
      };
    });

    const rawText =
      "تقرير مدرسي يحتوي على هوية 1044556677 وجوال 0501234567 وتشخيص الربو والسكري.";
    const localAudit = runSaudiLegacyPdfComplianceAudit(rawText);
    const enhanced = await enhancePdfAuditWithAiIfAvailable({
      redactedText: localAudit.redactedText,
      readinessScore: localAudit.readinessScore,
      detectedIssueCodes: localAudit.detectedIssueCodes,
      allowAiEnhancement: true,
      aiInvoker: aiSpy,
    });

    expect(aiSpy).toHaveBeenCalledTimes(1);
    expect(enhanced.usedAiEnhancement).toBe(true);
    expect(leakedPrompts[0]).not.toContain("1044556677");
    expect(leakedPrompts[0]).not.toContain("0501234567");
    expect(containsMedicalDiagnosisLeak(leakedPrompts[0]!)).toBe(false);
  });

  it("rejects oversized (>5 MB) PDFs with PAYLOAD_TOO_LARGE and non-PDF binaries with BAD_REQUEST", () => {
    const oversized = Buffer.alloc(LEGACY_PDF_MAX_BYTES + 1024, 0x41);
    oversized.write("%PDF-1.4\n", 0, "latin1");
    expect(() => decodeAndValidatePdfBase64(oversized.toString("base64"))).toThrowError(
      /5 ميجابايت/,
    );

    const notPdf = Buffer.from("<html><body>Not a PDF file</body></html>", "utf8");
    expect(() => decodeAndValidatePdfBase64(notPdf.toString("base64"))).toThrowError(
      /%PDF-/,
    );
  });

  it("enforces public rate limiting on auditLegacyPdf (20 requests / IP window -> TOO_MANY_REQUESTS)", async () => {
    const publicCaller = callVoiceAudit(makeCtx(null, "10.90.4.99"));
    for (let i = 0; i < 20; i += 1) {
      const r = await publicCaller.auditLegacyPdf({
        pastedText: "مدرسة الدرعية — وزارة التعليم — 1448هـ — مدير المدرسة — QR",
        allowAiEnhancement: false,
      });
      expect(r.readinessScore).toBeGreaterThanOrEqual(0);
    }

    await expect(
      publicCaller.auditLegacyPdf({
        pastedText: "طلب رقم 21",
        allowAiEnhancement: false,
      }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("redactPdplSensitiveText scrubs Arabic-Indic IDs, Saudi phones, emails, and clinical terms", () => {
    const { redactedText, summary } = redactPdplSensitiveText(
      "الهوية ١٠١١٢٢٣٣٤٤ والجوال ٠٥٥٩٩٨٨٧٧٦ والبريد test@moe.gov.sa وتشخيص حساسية الصدر والصرع.",
    );
    expect(summary.nationalIdsRedacted).toBe(1);
    expect(summary.phonesRedacted).toBe(1);
    expect(summary.emailsRedacted).toBe(1);
    expect(summary.medicalTermsRedacted).toBeGreaterThanOrEqual(2);
    expect(redactedText).not.toContain("1011223344");
    expect(redactedText).not.toContain("0559988776");
    expect(redactedText).not.toContain("test@moe.gov.sa");
    expect(containsMedicalDiagnosisLeak(redactedText)).toBe(false);
  });
});

// ─── 3. Live MySQL 8.4 (`sers_qa`) Persistence & Strict Per-User IDOR Suite ─

const hasLiveDb = Boolean(process.env.DATABASE_URL?.trim());

describe.skipIf(!hasLiveDb)(
  "v8.1-S10a Live MySQL 8.4 — legacy_pdf_audit_logs Anonymization & Per-User IDOR Isolation",
  () => {
    const suffix = randomUUID().slice(0, 8);
    let userAId = 0;
    let userBId = 0;
    let orgAId = 0;
    let orgBId = 0;

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("Live DB unavailable");

      const [resA] = await db.insert(users).values({
        openId: `s10a-voice-user-a-${suffix}`,
        name: "أ. نورة القحطاني",
        email: `s10a-voice-a-${suffix}@sers.test`,
        loginMethod: "standalone",
        role: "user",
      });
      userAId = Number(resA.insertId);

      const [resB] = await db.insert(users).values({
        openId: `s10a-voice-user-b-${suffix}`,
        name: "أ. خالد الحربي",
        email: `s10a-voice-b-${suffix}@sers.test`,
        loginMethod: "standalone",
        role: "user",
      });
      userBId = Number(resB.insertId);

      const [oA] = await db.insert(organizations).values({
        name: `مدرسة السبرنت أ ${suffix}`,
        slug: `s10a-voice-org-a-${suffix}`,
        ownerUserId: userAId,
      });
      orgAId = Number(oA.insertId);

      const [oB] = await db.insert(organizations).values({
        name: `مدرسة السبرنت ب ${suffix}`,
        slug: `s10a-voice-org-b-${suffix}`,
        ownerUserId: userBId,
      });
      orgBId = Number(oB.insertId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: userAId, role: "owner", status: "active" },
        { organizationId: orgBId, userId: userBId, role: "owner", status: "active" },
      ]);
    });

    beforeEach(() => {
      resetVoiceAuditRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      const uids = [userAId, userBId].filter(id => id > 0);
      if (uids.length > 0) {
        await db.delete(legacyPdfAuditLogs).where(inArray(legacyPdfAuditLogs.userId, uids));
        await db.delete(memberships).where(inArray(memberships.userId, uids));
      }
      const oids = [orgAId, orgBId].filter(id => id > 0);
      if (oids.length > 0) {
        await db.delete(organizations).where(inArray(organizations.id, oids));
      }
      if (uids.length > 0) {
        await db.delete(users).where(inArray(users.id, uids));
      }
    });

    it("persists strictly anonymized telemetry to legacy_pdf_audit_logs (zero raw PII/text) and enforces strict per-user IDOR isolation", async () => {
      const callerA = callVoiceAudit(makeCtx({ id: userAId, name: "أ. نورة القحطاني" }, "10.90.5.1"));
      const callerB = callVoiceAudit(makeCtx({ id: userBId, name: "أ. خالد الحربي" }, "10.90.5.2"));

      const legacyLeader = "\u0642\u0627\u0626\u062f \u0627\u0644\u0645\u062f\u0631\u0633\u0629";
      const auditA = await callerA.auditLegacyPdf({
        fileName: "خطة-مدرسية-قديمة.pdf",
        organizationId: orgAId,
        pastedText: `تقرير ${legacyLeader} وفيه هوية 1077665544 وجوال 0558877665 وتشخيص الربو.`,
        allowAiEnhancement: false,
      });

      expect(auditA.auditLogId).toBeGreaterThan(0);
      expect(auditA.hasLegacyTerminology).toBe(true);
      expect(auditA.hasPdplRisk).toBe(true);

      // Verify DB row directly: ZERO raw ID, phone, or medical diagnosis persisted!
      const db = await getDb();
      const [dbRow] = await db!
        .select()
        .from(legacyPdfAuditLogs)
        .where(eq(legacyPdfAuditLogs.id, auditA.auditLogId!));
      expect(dbRow).toBeDefined();
      expect(dbRow!.userId).toBe(userAId);
      expect(dbRow!.organizationId).toBe(orgAId);
      const serializedRow = JSON.stringify(dbRow);
      expect(serializedRow).not.toContain("1077665544");
      expect(serializedRow).not.toContain("0558877665");
      expect(containsMedicalDiagnosisLeak(serializedRow)).toBe(false);

      // Cross-org spoof attempt by User A passing orgBId -> organizationId stored as null!
      const spoofAttempt = await callerA.auditLegacyPdf({
        fileName: "spoof-org-test.txt",
        organizationId: orgBId,
        pastedText: "مدرسة الدرعية — وزارة التعليم — 1448هـ — مدير المدرسة — QR — ETEC 2026 — 22%",
        allowAiEnhancement: false,
      });
      const [spoofRow] = await db!
        .select()
        .from(legacyPdfAuditLogs)
        .where(eq(legacyPdfAuditLogs.id, spoofAttempt.auditLogId!));
      expect(spoofRow?.organizationId).toBeNull();

      // Strict per-user IDOR isolation: User B MUST NOT see User A's audits!
      const listBInitial = await callerB.listMyPdfAudits();
      expect(listBInitial.audits).toHaveLength(0);

      // User A sees ONLY their 2 audits
      const listA = await callerA.listMyPdfAudits();
      expect(listA.audits).toHaveLength(2);
      expect(listA.audits.map(a => a.id)).toContain(auditA.auditLogId);

      // User B creates 1 audit -> User B sees ONLY their own audit, User A still sees ONLY their 2
      const auditB = await callerB.auditLegacyPdf({
        fileName: "تقرير-المستخدم-ب.txt",
        organizationId: orgBId,
        pastedText: "مدرسة ب — وزارة التعليم — 1448هـ — مدير المدرسة — QR — ETEC 2026 — 30%",
        allowAiEnhancement: false,
      });
      const listBAfter = await callerB.listMyPdfAudits();
      expect(listBAfter.audits).toHaveLength(1);
      expect(listBAfter.audits[0]?.id).toBe(auditB.auditLogId);

      const listAAfter = await callerA.listMyPdfAudits();
      expect(listAAfter.audits).toHaveLength(2);
      expect(listAAfter.audits.map(a => a.id)).not.toContain(auditB.auditLogId);
    });
  },
);

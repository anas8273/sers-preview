import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  ARABIC_COUNT_DICTIONARY,
  formatArabicCount,
  formatLocalizedDigits,
  formatNumeralString,
  parseSaudiNameUnits,
  shortenSaudiName,
  toArabicIndicDigits,
  toWesternDigits,
  type ArabicCountDictionaryKey,
} from "../shared/arabic-plural";
import {
  buildReportIdentityDefaults,
  CANONICAL_GRAMMAR_ROLE_IDS,
  EDUCATOR_ROLE_LABELS,
  extractSchoolNameFromDepartment,
  formatBeneficiaryBySchoolMode,
  formatBeneficiaryPlural,
  formatCanonicalRoleLabel,
  formatEducatorRoleLabel,
  formatRecipientHonorific,
  formatRoleGrammarBundle,
  normalizeEducatorGender,
  normalizeEducatorRoleKey,
  normalizeSchoolGenderMode,
  ROLE_GRAMMAR_18_MATRIX,
  SCHOOL_GENDER_MODES,
} from "../shared/arabic-grammar";
import { CANONICAL_SAUDI_ROLES_18 } from "../shared/role-pack-registry";
import {
  assertNoUnresolvedTruthSlots,
  CONFIDENTIAL_DOCUMENT_DOMAINS,
  createTruthSlotToken,
  PHOTO_CONSENT_4_CLAUSES_AR,
  PHOTO_CONSENT_4_CLAUSES_STRUCTURED,
  resolveConfidentialWatermarkPolicy,
  scanUnresolvedTruthSlots,
  TruthSlotConflictError,
} from "../shared/truth-slots";
import {
  formatVerificationCode12Display,
  generateVerificationCode12,
  normalizeVerificationCode12,
  verifyDocumentByCode12,
} from "./verify-router";
import {
  CertificateLifecycleRegistry,
  issueSingleCertificate,
  type CertificateDraftState,
} from "./certificate-lifecycle";
import { appRouter } from "./routers";
import { getDb } from "./db";
import {
  memberships,
  organizations,
  outputs,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { certBatches, certItems } from "../drizzle/school-modules";
import { auditLogs, users } from "../drizzle/schema";
import { runLiveWiringCheck } from "../scripts/qa/check-live-wiring.mjs";

const FORBIDDEN_OLD_LEADER_MALE = "\u0642\u0627\u0626\u062F \u0645\u062F\u0631\u0633\u0629";
const FORBIDDEN_OLD_LEADER_FEMALE = "\u0642\u0627\u0626\u062F\u0629 \u0645\u062F\u0631\u0633\u0629";

const TINY_TRANSPARENT_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function makeCallerCtx(role: "user" | "admin" = "user", id = 701) {
  return {
    user: {
      id,
      openId: `s3-test-${role}-${id}`,
      name: "أ. عبد الله القحطاني",
      email: `s3-user-${id}@school.edu.sa`,
      role,
    } as never,
    req: {
      ip: `10.0.${Math.floor(id / 250)}.${id % 250}`,
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: `10.0.${Math.floor(id / 250)}.${id % 250}` },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

function makePublicCtx(ip = "10.20.30.40") {
  return {
    user: null,
    req: {
      ip,
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: ip },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

describe("v8.0-S3 Track B — shared/arabic-plural.ts", () => {
  it("inflects Saudi Arabic counts accurately across 0, 1, 2, 3, 10, 11, 25, 100, 105, 125", () => {
    expect(formatArabicCount(0, "teacher_male")).toBe("0 معلمين");
    expect(formatArabicCount(1, "teacher_male")).toBe("معلم واحد");
    expect(formatArabicCount(2, "teacher_male")).toBe("معلمان");
    expect(formatArabicCount(3, "teacher_male")).toBe("3 معلمين");
    expect(formatArabicCount(10, "teacher_male")).toBe("10 معلمين");
    expect(formatArabicCount(11, "teacher_male")).toBe("11 معلمًا");
    expect(formatArabicCount(25, "teacher_male")).toBe("25 معلمًا");
    expect(formatArabicCount(100, "teacher_male")).toBe("100 معلم");
    expect(formatArabicCount(105, "teacher_male")).toBe("105 معلمين");
    expect(formatArabicCount(125, "teacher_male")).toBe("125 معلمًا");

    // Feminine teacher & student forms + Arabic-Indic digits
    expect(formatArabicCount(0, "معلمة", "arabic_indic")).toBe("٠ معلمات");
    expect(formatArabicCount(1, "معلمة", "arabic_indic")).toBe("معلمة واحدة");
    expect(formatArabicCount(2, "معلمة", "arabic_indic")).toBe("معلمتان");
    expect(formatArabicCount(3, "معلمة", "arabic_indic")).toBe("٣ معلمات");
    expect(formatArabicCount(11, "طالبة", "arabic_indic")).toBe("١١ طالبةً");
    expect(formatArabicCount(25, "طالب", "arabic_indic")).toBe("٢٥ طالبًا");
    expect(formatArabicCount(100, "طالب", "arabic_indic")).toBe("١٠٠ طالب");

    // Verify all 12+ required built-in dictionary nouns
    const requiredKeys: ArabicCountDictionaryKey[] = [
      "teacher_male",
      "teacher_female",
      "student_male",
      "student_female",
      "evidence",
      "criterion",
      "indicator",
      "lesson",
      "day",
      "hour",
      "certificate",
      "document",
      "report",
      "activity",
    ];
    for (const key of requiredKeys) {
      const forms = ARABIC_COUNT_DICTIONARY[key];
      expect(formatArabicCount(0, forms)).toBe(`0 ${forms.plural}`);
      expect(formatArabicCount(1, forms)).toBe(forms.one);
      expect(formatArabicCount(2, forms)).toBe(forms.dual);
      expect(formatArabicCount(3, forms)).toBe(`3 ${forms.plural}`);
      expect(formatArabicCount(10, forms)).toBe(`10 ${forms.plural}`);
      expect(formatArabicCount(11, forms)).toBe(`11 ${forms.accusativeSingular}`);
      expect(formatArabicCount(25, forms)).toBe(`25 ${forms.accusativeSingular}`);
      expect(formatArabicCount(100, forms)).toBe(`100 ${forms.genitiveSingular}`);
    }

    // Specific Saudi school phrases spot-check
    expect(formatArabicCount(2, "شاهد")).toBe("شاهدان");
    expect(formatArabicCount(5, "معيار")).toBe("5 معايير");
    expect(formatArabicCount(10, "مؤشر")).toBe("10 مؤشرات");
    expect(formatArabicCount(2, "حصة")).toBe("حصتان");
    expect(formatArabicCount(3, "يوم")).toBe("3 أيام");
    expect(formatArabicCount(40, "ساعة")).toBe("40 ساعةً");
    expect(formatArabicCount(2, "شهادة")).toBe("شهادتان");
    expect(formatArabicCount(75, "وثيقة")).toBe("75 وثيقةً");
    expect(formatArabicCount(2, "تقرير")).toBe("تقريران");
    expect(formatArabicCount(8, "فعالية")).toBe("8 فعاليات");

    // Custom zero phrase
    expect(
      formatArabicCount(0, {
        zero: "لا توجد شواهد مرفقة",
        singular: "شاهد",
        dual: "شاهدان",
        plural: "شواهد",
        accusativeSingular: "شاهدًا",
      }),
    ).toBe("لا توجد شواهد مرفقة");
  });

  it("shortens 3/4-part Saudi Arabic names preserving compound units (عبد الله, عبد الرحمن, أبو بكر, آل سعود, بن/بنت)", () => {
    expect(shortenSaudiName("عبد الله بن محمد بن سعيد القحطاني", 3)).toBe(
      "عبد الله محمد القحطاني",
    );
    expect(shortenSaudiName("عبد الله بن محمد بن سعيد القحطاني", 4)).toBe(
      "عبد الله محمد سعيد القحطاني",
    );
    expect(shortenSaudiName("عبد الرحمن بن عبد العزيز بن فهد بن تركي آل سعود", 3)).toBe(
      "عبد الرحمن عبد العزيز آل سعود",
    );
    expect(shortenSaudiName("عبد الرحمن بن عبد العزيز بن فهد بن تركي آل سعود", 4)).toBe(
      "عبد الرحمن عبد العزيز فهد آل سعود",
    );
    expect(shortenSaudiName("أبو بكر بن عمر بن عثمان الغامدي", 3)).toBe(
      "أبو بكر عمر الغامدي",
    );
    expect(shortenSaudiName("نورة بنت عبد العزيز بن ناصر بن لادن", 3)).toBe(
      "نورة عبد العزيز بن لادن",
    );
    expect(shortenSaudiName("ضيف الله بن عوض الله بن راشد العتيبي", 3)).toBe(
      "ضيف الله عوض الله العتيبي",
    );
    expect(shortenSaudiName("صلاح الدين بن محمد بن سعيد الزهراني", 3)).toBe(
      "صلاح الدين محمد الزهراني",
    );
    expect(parseSaudiNameUnits("\u200Fعبد الله  بن   محمد آل الشيخ\u200E")).toEqual([
      "عبد الله",
      "محمد",
      "آل الشيخ",
    ]);
    // Never chops "عبد" off "الله"
    expect(shortenSaudiName("عبد الله بن محمد بن سعيد القحطاني", 3)).not.toMatch(/^عبد\s+محمد/);
  });

  it("toggles C-11 numerals (١٢٣ ⇄ 123) while preserving URLs, emails, ISO codes, HTML tags, and truth slots", () => {
    expect(toArabicIndicDigits("1448/05/12 - 95%")).toBe("١٤٤٨/٠٥/١٢ - ٩٥%");
    expect(toWesternDigits("١٤٤٨/٠٥/١٢ - ۹۵%")).toBe("1448/05/12 - 95%");

    const mixedSample =
      'تقرير النموذج SERS-CRT-01 بتاريخ 1448/05/12 بنسبة 98% — الرابط https://sers.edu.sa/verify/SERS-1234-5678 والبريد teacher2026@moe.gov.sa ورمز ISO-2026 وتاريخ 2026-12-28T01:41:29Z ولون #B91C1C ووسم <span data-step="2">25</span> وخانة [[SLOT:COUNT_1|العدد|required]]';

    const arabicFormatted = formatNumeralString(mixedSample, "arabic_indic");
    expect(arabicFormatted).toContain("١٤٤٨/٠٥/١٢");
    expect(arabicFormatted).toContain("٩٨%");
    expect(arabicFormatted).toContain(">٢٥<");
    // Preserved untouched:
    expect(arabicFormatted).toContain("SERS-CRT-01");
    expect(arabicFormatted).toContain("https://sers.edu.sa/verify/SERS-1234-5678");
    expect(arabicFormatted).toContain("teacher2026@moe.gov.sa");
    expect(arabicFormatted).toContain("ISO-2026");
    expect(arabicFormatted).toContain("2026-12-28T01:41:29Z");
    expect(arabicFormatted).toContain("#B91C1C");
    expect(arabicFormatted).toContain('<span data-step="2">');
    expect(arabicFormatted).toContain("[[SLOT:COUNT_1|العدد|required]]");

    // Round-trip back to Western digits
    expect(formatLocalizedDigits(arabicFormatted, "western")).toBe(mixedSample);
  });
});

describe("v8.0-S3 Track B — shared/arabic-grammar.ts (18 roles × 3 gender modes, zero deprecated title)", () => {
  it("covers all 18 canonical Saudi roles across boys, girls, and early_childhood with zero deprecated leader titles", () => {
    expect(CANONICAL_GRAMMAR_ROLE_IDS).toHaveLength(18);
    expect(SCHOOL_GENDER_MODES).toEqual(["boys", "girls", "early_childhood"]);
    expect(Object.keys(ROLE_GRAMMAR_18_MATRIX)).toHaveLength(18);

    for (const role of CANONICAL_SAUDI_ROLES_18) {
      const entry = ROLE_GRAMMAR_18_MATRIX[role.id];
      expect(entry).toBeDefined();
      for (const mode of SCHOOL_GENDER_MODES) {
        const label = formatCanonicalRoleLabel(role.id, mode);
        expect(label.trim().length).toBeGreaterThan(2);
        expect(label).not.toContain(FORBIDDEN_OLD_LEADER_MALE);
        expect(label).not.toContain(FORBIDDEN_OLD_LEADER_FEMALE);
      }
    }

    // Principal official MoE labels across all 3 modes
    expect(formatCanonicalRoleLabel("principal", "boys")).toBe("مدير المدرسة");
    expect(formatCanonicalRoleLabel("principal", "girls")).toBe("مديرة المدرسة");
    expect(formatCanonicalRoleLabel("principal", "early_childhood")).toBe("مديرة الروضة");

    // Legacy 4-role compatibility API uses official مدير المدرسة / مديرة المدرسة
    expect(EDUCATOR_ROLE_LABELS.principal).toEqual({
      male: "مدير المدرسة",
      female: "مديرة المدرسة",
    });
    expect(formatEducatorRoleLabel("principal", "male")).toBe("مدير المدرسة");
    expect(formatEducatorRoleLabel("principal", "female")).toBe("مديرة المدرسة");
    expect(formatEducatorRoleLabel("teacher", "female")).toBe("معلمة");
    expect(formatBeneficiaryPlural("male")).toBe("الطلاب");
    expect(formatBeneficiaryPlural("female")).toBe("الطالبات");
    expect(formatBeneficiaryBySchoolMode("early_childhood")).toBe("الأطفال");
    expect(normalizeSchoolGenderMode("kg")).toBe("early_childhood");
    expect(normalizeEducatorGender("female")).toBe("female");
    expect(normalizeEducatorRoleKey("counselor")).toBe("counselor");
    expect(
      extractSchoolNameFromDepartment("المملكة العربية السعودية\nوزارة التعليم\nثانوية الرواد"),
    ).toBe("ثانوية الرواد");

    // Grammar bundle & individual recipient override
    const girlsBundle = formatRoleGrammarBundle("deputy-student", "girls");
    expect(girlsBundle.roleTitleAr).toBe("وكيلة شؤون الطالبات");
    expect(girlsBundle.leaderTitleAr).toBe("مديرة المدرسة");
    expect(girlsBundle.beneficiaryPluralAr).toBe("الطالبات");

    const femaleInBoysSchool = formatRecipientHonorific("female", "boys");
    expect(femaleInBoysSchool.honorificAr).toBe("الأستاذة");
    expect(femaleInBoysSchool.appreciationClauseAr).toContain("لجهودها");

    const defaults = buildReportIdentityDefaults({
      organizationName: "متوسطة الأمل",
      fullName: "خالد العتيبي",
      roleKey: "principal",
      gender: "male",
    });
    expect(defaults.reportPreparer).toBe("خالد العتيبي — مدير المدرسة");

    // Static check: zero deprecated titles in shared/arabic-grammar.ts source
    const grammarSource = readFileSync(
      resolve(process.cwd(), "shared/arabic-grammar.ts"),
      "utf8",
    );
    expect(grammarSource).not.toContain(FORBIDDEN_OLD_LEADER_MALE);
    expect(grammarSource).not.toContain(FORBIDDEN_OLD_LEADER_FEMALE);
  });
});

describe("v8.0-S3 Track B — shared/truth-slots.ts ([[SLOT]] 409 guard, M-12 «سري» watermark, 4-clause photo consent)", () => {
  it("deeply detects all unresolved placeholder syntaxes and throws TruthSlotConflictError (409 / CONFLICT)", () => {
    const slotToken = createTruthSlotToken("DATE_HIJRI", "التاريخ الهجري الفعلي", true);
    expect(slotToken).toBe("[[SLOT:DATE_HIJRI|التاريخ الهجري الفعلي|required]]");

    const payload = {
      header: {
        hijriDate: slotToken,
        school: "{{schoolName}}",
      },
      sections: [
        {
          title: "ملخص التنفيذ",
          bodyHtml:
            '<div class="card__header" data-code="my_var"><p>الموقع: [أدخل مكان التنفيذ]</p><p>التوقيع: ______</p><p>الحالة: TBD و TODO_SLOT</p></div>',
        },
        {
          optionalMetric: "[[SLOT:METRIC_PRE_POST|القياس البعدي|optional]]",
        },
      ],
    };

    const scan = scanUnresolvedTruthSlots(payload);
    expect(scan.valid).toBe(false);
    expect(scan.requiredCount).toBe(6);
    expect(scan.optionalCount).toBe(1);
    expect(scan.unresolvedSlots.map(s => s.path)).toEqual(
      expect.arrayContaining([
        "header.hijriDate",
        "header.school",
        "sections[0].bodyHtml",
        "sections[1].optionalMetric",
      ]),
    );
    expect(scan.unresolvedSlots.map(s => s.token)).toEqual(
      expect.arrayContaining([
        slotToken,
        "{{schoolName}}",
        "[أدخل مكان التنفيذ]",
        "______",
        "TBD",
        "TODO_SLOT",
        "[[SLOT:METRIC_PRE_POST|القياس البعدي|optional]]",
      ]),
    );

    let caught: unknown;
    try {
      assertNoUnresolvedTruthSlots(payload);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(TruthSlotConflictError);
    const conflictErr = caught as TruthSlotConflictError;
    expect(conflictErr.httpStatus).toBe(409);
    expect(conflictErr.trpcCode).toBe("CONFLICT");
    expect(conflictErr.code).toBe("UNRESOLVED_TRUTH_SLOTS");
    expect(conflictErr.unresolvedSlots).toHaveLength(6);

    // Clean document with CSS BEM/snake_case classes passes cleanly
    const cleanPayload = {
      title: "تقرير تنفيذ مسابقة نافس",
      html: '<section class="sers__card_body" data-school_code="44012">نُفّذ البرنامج بتاريخ ١٤٤٨/٠٥/١٢ بحضور 45 طالبًا.</section>',
      optionalSlot: "[[SLOT:METRIC_PRE_POST|القياس البعدي|optional]]",
    };
    expect(scanUnresolvedTruthSlots(cleanPayload).valid).toBe(true);
    expect(scanUnresolvedTruthSlots(cleanPayload, { blockOptional: true }).valid).toBe(false);
  });

  it("enforces M-12 red «سري» watermark policy on all 4 confidential domains and exports 4 PDPL photo consent clauses", () => {
    expect(CONFIDENTIAL_DOCUMENT_DOMAINS).toEqual([
      "BEH-CASE",
      "SCH-HEALTH",
      "SPED-IEP",
      "COUNSELING_CASE",
    ]);

    for (const domain of CONFIDENTIAL_DOCUMENT_DOMAINS) {
      const policy = resolveConfidentialWatermarkPolicy({ domain });
      expect(policy.required).toBe(true);
      expect(policy.watermarkText).toBe("سري");
      expect(policy.colorHex).toBe("#B91C1C");
      expect(policy.opacity).toBe(0.14);
      expect(policy.matchedDomain).toBe(domain);
    }

    const publicDocPolicy = resolveConfidentialWatermarkPolicy({
      domain: "covers_letters",
      confidentialDefault: false,
    });
    expect(publicDocPolicy.required).toBe(false);
    expect(publicDocPolicy.watermarkText).toBe("سري");
    expect(publicDocPolicy.colorHex).toBe("#B91C1C");
    expect(publicDocPolicy.opacity).toBe(0.14);

    // 4-clause PDPL guardian photo consent
    expect(PHOTO_CONSENT_4_CLAUSES_AR).toHaveLength(4);
    expect(PHOTO_CONSENT_4_CLAUSES_STRUCTURED).toHaveLength(4);
    const joinedClauses = PHOTO_CONSENT_4_CLAUSES_AR.join(" ");
    expect(joinedClauses).toContain("حماية البيانات الشخصية");
    expect(joinedClauses).toContain("الهوية الوطنية");
    expect(joinedClauses).toContain("سحب هذه الموافقة");
    expect(joinedClauses).not.toContain("PDPL");
    expect(joinedClauses).not.toContain(FORBIDDEN_OLD_LEADER_MALE);
  });
});

describe("v8.0-S3 Track B — server/verify-router.ts & server/routers.ts live wiring", () => {
  it("generates & normalizes 12-char verification codes (including SERS-XXXX-XXXX & Arabic-Indic digits)", () => {
    const code1 = generateVerificationCode12("sample-token-1448");
    expect(code1).toMatch(/^[A-Z0-9]{12}$/);
    expect(generateVerificationCode12("sample-token-1448")).toBe(code1);
    expect(generateVerificationCode12()).toMatch(/^[A-Z0-9]{12}$/);

    expect(normalizeVerificationCode12("SERS-1234-5678")).toBe("SERS12345678");
    expect(normalizeVerificationCode12("SERS-١٢٣٤-٥٦٧٨")).toBe("SERS12345678");
    expect(normalizeVerificationCode12("  sers-a1b2-c3d4-e5f6  ")).toBe("A1B2C3D4E5F6");
    expect(normalizeVerificationCode12(`\u200F${formatVerificationCode12Display(code1)}\u200E`)).toBe(
      code1,
    );
    expect(normalizeVerificationCode12("SHORT")).toBeNull();
    expect(normalizeVerificationCode12("SERS-1234-567!")).toBeNull();
  });

  it("verifies authentic, revoked, and not_found 12-char codes via public trpc.verify.byCode12 with ZERO PII leakage", async () => {
    const issuerCaller = appRouter.createCaller(makeCallerCtx("user", 710));
    const publicCaller = appRouter.createCaller(makePublicCtx("10.20.30.41"));

    const issued = await issuerCaller.certificates.issueSingle({
      certificateNumber: "S3-CERT-1448-01",
      title: "شهادة الأداء الوظيفي المتميز",
      recipientName: "أ. فهد بن عبد الله الشمري",
      reason: "تحقيق أعلى معايير التميز المهني",
      issuedDate: "2026-12-28",
      authorityName: "أ. سالم بن ناصر الدوسري",
      authorityTitle: "مدير المدرسة",
      schoolName: "ثانوية الدرعية النموذجية",
    });

    // Verify authentic using formatted + Arabic-Indic digits code
    const arabicFormattedCode = toArabicIndicDigits(
      `SERS-${formatVerificationCode12Display(issued.verificationCode12)}`,
    );
    const authenticRes = await publicCaller.verify.byCode12({
      code: arabicFormattedCode,
    });
    expect(authenticRes.valid).toBe(true);
    expect(authenticRes.status).toBe("authentic");
    expect(authenticRes.httpStatus).toBe(200);
    expect(authenticRes.document?.piiRedacted).toBe(true);
    expect(authenticRes.document?.issuingSchoolName).toBe("ثانوية الدرعية النموذجية");
    expect(authenticRes.document?.documentTitleAr).toBe("شهادة الأداء الوظيفي المتميز");

    // Strict PII non-leakage assertion (NO recipient or authority personal names!)
    const serializedAuthentic = JSON.stringify(authenticRes);
    expect(serializedAuthentic).not.toContain("فهد");
    expect(serializedAuthentic).not.toContain("الشمري");
    expect(serializedAuthentic).not.toContain("سالم");
    expect(serializedAuthentic).not.toContain("الدوسري");

    // Revoke -> verify returns status: "revoked", httpStatus: 410, still ZERO PII
    await issuerCaller.certificates.revoke({
      certificateId: issued.issued.certificateId,
      reasonAr: "تم الإبطال للتصحيح",
    });
    const revokedRes = await publicCaller.verify.byCode12({
      code: issued.verificationCode12,
    });
    expect(revokedRes.valid).toBe(false);
    expect(revokedRes.status).toBe("revoked");
    expect(revokedRes.httpStatus).toBe(410);
    expect(JSON.stringify(revokedRes)).not.toContain("الشمري");

    // Unknown 12-char code -> not_found / 404
    const notFoundRes = await publicCaller.verify.byCode12({
      code: "ZZZZ-9999-8888",
    });
    expect(notFoundRes.valid).toBe(false);
    expect(notFoundRes.status).toBe("not_found");
    expect(notFoundRes.httpStatus).toBe(404);

    // Direct registry unit check with isolated registry
    const isolatedRegistry = new CertificateLifecycleRegistry();
    const draft: CertificateDraftState = {
      certificateId: "iso-cert-1",
      certificateNumber: "ISO-1",
      title: "شهادة أسرة نافس",
      recipientName: "أسرة الطالب سري للغاية",
      reason: "شراكة أسرية فاعلة",
      issuedDate: "2026-12-28",
      authorityName: "أ. نورة السديري",
      authorityTitle: "مديرة المدرسة",
      schoolName: "الابتدائية الخامسة",
      status: "draft",
      versionNumber: 1,
      signatureApproved: false,
      revokedTokens: [],
    };
    const { issued: isoIssued, rawToken: isoToken } = issueSingleCertificate(draft, {
      approverName: "أ. نورة السديري",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
    });
    const regRec = isolatedRegistry.registerIssued(isoIssued, isoToken, 710);
    const isoVerify = await verifyDocumentByCode12(regRec.verificationCode12, isolatedRegistry);
    expect(isoVerify.status).toBe("authentic");
    expect(JSON.stringify(isoVerify)).not.toContain("سري للغاية");
    expect(JSON.stringify(isoVerify)).not.toContain("السديري");
  });

  it("exposes live smartDocs.listCatalog, smartDocs.listThemes, smartDocs.getByCode, and smartDocs.preflightTruthSlots (409 CONFLICT)", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx("10.20.30.42"));

    const catalog = await publicCaller.smartDocs.listCatalog();
    expect(catalog.totalCount).toBe(114);
    expect(catalog.roadmapCounts).toEqual({
      batch1Live: 114,
      batch2V81: 0,
      batch3V82: 22,
      totalTarget: 136,
    });

    const certSearch = await publicCaller.smartDocs.listCatalog({
      domain: "certificates",
      query: "الاداء الوظيفي",
    });
    expect(certSearch.documents.some(d => d.code === "SERS-CRT-01")).toBe(true);

    const themes = await publicCaller.smartDocs.listThemes();
    expect(themes.themes).toHaveLength(8);
    expect(themes.layoutMasters).toHaveLength(5);
    expect(themes.certificateStructures).toHaveLength(6);

    const crt01 = await publicCaller.smartDocs.getByCode({ code: "SERS-CRT-01" });
    expect(crt01.document.code).toBe("SERS-CRT-01");
    expect(crt01.certificateStructure?.code).toBe("S3");

    const photoDoc = await publicCaller.smartDocs.getByCode({ code: "SERS-LTR-02" });
    expect(photoDoc.photoConsentClauses).toHaveLength(4);

    await expect(
      publicCaller.smartDocs.getByCode({ code: "NON-EXISTENT-999" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Non-strict preflight returns 409 payload + confidential watermark policy
    const preflightWarn = await publicCaller.smartDocs.preflightTruthSlots({
      payload: { summary: "التنفيذ في [[SLOT:LOCATION|المكان|required]]" },
      domain: "SCH-HEALTH",
      enforceStrict: false,
    });
    expect(preflightWarn.valid).toBe(false);
    expect(preflightWarn.httpStatus).toBe(409);
    expect(preflightWarn.watermarkPolicy.required).toBe(true);
    expect(preflightWarn.watermarkPolicy.watermarkText).toBe("سري");

    // Strict preflight throws tRPC CONFLICT
    await expect(
      publicCaller.smartDocs.preflightTruthSlots({
        payload: { notes: "معلومة غير مكتملة [أدخل التاريخ]" },
        enforceStrict: true,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("blocks unauthorized organizationId on certificates.issueSingle and branding.* endpoints, and rejects unsafe branding payloads", async () => {
    const userCaller = appRouter.createCaller(makeCallerCtx("user", 720));

    // S2 minor fix: non-member user supplying organizationId on certificates.issueSingle MUST get FORBIDDEN
    await expect(
      userCaller.certificates.issueSingle({
        organizationId: 999_999_001,
        certificateNumber: "FORBID-1448-1",
        title: "شهادة شكر",
        recipientName: "أ. اختبار",
        reason: "اختبار صلاحيات العضوية النشطة",
        issuedDate: "2026-12-28",
        authorityName: "مدير المدرسة",
        authorityTitle: "مدير المدرسة",
        schoolName: "مدرسة خارج الصلاحية",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Non-member cannot read or overwrite org branding
    await expect(
      userCaller.branding.getSettings({ organizationId: 999_999_001 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      userCaller.branding.saveLetterheadStamp({
        organizationId: 999_999_001,
        defaultVisualThemeId: "diriyah-emerald",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Reject unsafe SVG/XSS data URLs & forbidden ministry claims
    await expect(
      userCaller.branding.saveLetterheadStamp({
        signatureDataUrl: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      userCaller.branding.saveLetterheadStamp({
        letterhead: {
          schoolName: "مدرسة معتمد من وزارة التعليم",
        },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("persists branding, enforces org membership on certificates.issueSingle, and verifies MySQL cert_items without PII when DB is available", async () => {
    const db = await getDb();
    if (!db) {
      return;
    }

    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const createdUserIds: number[] = [];
    let createdOrgId: number | null = null;
    let createdWorkItemId: number | null = null;
    let createdWorkVersionId: number | null = null;
    let createdOutputId: number | null = null;
    let createdBatchId: number | null = null;
    let createdCertItemId: number | null = null;

    try {
      const [ownerInsert] = await db.insert(users).values({
        openId: `s3_owner_${suffix}`,
        name: "مدير اختبار S3",
        email: `s3-owner-${suffix}@school.edu.sa`,
        role: "user",
      });
      const ownerId = Number(ownerInsert.insertId);
      createdUserIds.push(ownerId);

      const [memberInsert] = await db.insert(users).values({
        openId: `s3_member_${suffix}`,
        name: "معلم اختبار S3",
        email: `s3-member-${suffix}@school.edu.sa`,
        role: "user",
      });
      const memberId = Number(memberInsert.insertId);
      createdUserIds.push(memberId);

      const [outsiderInsert] = await db.insert(users).values({
        openId: `s3_outsider_${suffix}`,
        name: "خارج المدرسة S3",
        email: `s3-outsider-${suffix}@school.edu.sa`,
        role: "user",
      });
      const outsiderId = Number(outsiderInsert.insertId);
      createdUserIds.push(outsiderId);

      const [orgInsert] = await db.insert(organizations).values({
        name: `مدرسة اختبار S3 ${suffix}`,
        status: "active",
      });
      createdOrgId = Number(orgInsert.insertId);

      await db.insert(memberships).values([
        { organizationId: createdOrgId, userId: ownerId, role: "owner", status: "active" },
        { organizationId: createdOrgId, userId: memberId, role: "member", status: "active" },
      ]);

      const ownerCaller = appRouter.createCaller(makeCallerCtx("user", ownerId));
      const memberCaller = appRouter.createCaller(makeCallerCtx("user", memberId));
      const outsiderCaller = appRouter.createCaller(makeCallerCtx("user", outsiderId));
      const publicCaller = appRouter.createCaller(makePublicCtx("10.20.30.43"));

      // 1. Active member CAN issue certificate scoped to their active org; outsider CANNOT
      const orgIssued = await memberCaller.certificates.issueSingle({
        organizationId: createdOrgId,
        certificateNumber: `ORG-${suffix}`,
        title: "شهادة تفوق",
        recipientName: "الطالب سري للغاية في الاختبار",
        reason: "تفوق دراسي في مادة العلوم",
        issuedDate: "2026-12-28",
        authorityName: "أ. مدير الاختبار",
        authorityTitle: "مدير المدرسة",
        schoolName: `مدرسة اختبار S3 ${suffix}`,
      });
      expect(orgIssued.verificationCode12).toMatch(/^[A-Z0-9]{12}$/);

      await expect(
        outsiderCaller.certificates.issueSingle({
          organizationId: createdOrgId,
          certificateNumber: `OUT-${suffix}`,
          title: "شهادة مزورة",
          recipientName: "متسلل",
          reason: "محاولة إصدار غير مخوّل",
          issuedDate: "2026-12-28",
          authorityName: "مجهول",
          authorityTitle: "مدير المدرسة",
          schoolName: "مدرسة أخرى",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 2. Owner CAN save letterhead/stamp/signature to organizations & users; regular member CANNOT save org branding
      await expect(
        memberCaller.branding.saveLetterheadStamp({
          organizationId: createdOrgId,
          defaultVisualThemeId: "diriyah-emerald",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const saved = await ownerCaller.branding.saveLetterheadStamp({
        organizationId: createdOrgId,
        letterhead: {
          ministryLine: "وزارة التعليم",
          educationRegion: "الإدارة العامة للتعليم بمنطقة الرياض",
          schoolName: `مدرسة اختبار S3 ${suffix}`,
          schoolCode: "44088",
          principalName: "أ. عبد الله القحطاني",
          transparentStampDataUrl: TINY_TRANSPARENT_PNG_DATA_URL,
        },
        defaultVisualThemeId: "diriyah-emerald",
        defaultNumeralMode: "arabic_indic",
        signatureDataUrl: TINY_TRANSPARENT_PNG_DATA_URL,
        preferredVisualThemeId: "royal-heritage-gold",
        preferredNumeralMode: "arabic_indic",
      });

      expect(saved.persisted).toBe(true);
      expect(saved.user.preferredVisualThemeId).toBe("royal-heritage-gold");
      expect(saved.user.preferredNumeralMode).toBe("arabic_indic");
      expect(saved.user.signatureDataUrl).toBe(TINY_TRANSPARENT_PNG_DATA_URL);
      expect(saved.organization?.defaultVisualThemeId).toBe("diriyah-emerald");
      expect(saved.organization?.defaultNumeralMode).toBe("arabic_indic");
      expect(saved.organization?.letterheadHeader?.schoolCode).toBe("44088");
      expect(saved.organization?.letterheadHeader?.transparentStampDataUrl).toBe(
        TINY_TRANSPARENT_PNG_DATA_URL,
      );

      // Active member CAN read org branding settings
      const loadedByMember = await memberCaller.branding.getSettings({
        organizationId: createdOrgId,
      });
      expect(loadedByMember.organization?.defaultVisualThemeId).toBe("diriyah-emerald");
      expect(loadedByMember.organization?.letterheadHeader?.schoolCode).toBe("44088");

      // 3. MySQL `cert_items` + `outputs` live verification via `verify.byCode12` (zero PII leakage)
      const [wiInsert] = await db.insert(workItems).values({
        creatorUserId: ownerId,
        ownerType: "organization",
        ownerOrganizationId: createdOrgId,
        type: "report",
        title: `دفعة شهادات ${suffix}`,
      });
      createdWorkItemId = Number(wiInsert.insertId);

      const [wvInsert] = await db.insert(workVersions).values({
        workItemId: createdWorkItemId,
        versionNumber: 1,
        createdByUserId: ownerId,
        snapshot: { title: "شهادة" },
      });
      createdWorkVersionId = Number(wvInsert.insertId);

      const rawOutputToken = `tok_s3_mysql_${suffix}`;
      const [outInsert] = await db.insert(outputs).values({
        workVersionId: createdWorkVersionId,
        createdByUserId: ownerId,
        type: "qr",
        visibility: "public",
        token: rawOutputToken,
      });
      createdOutputId = Number(outInsert.insertId);

      const [batchInsert] = await db.insert(certBatches).values({
        organizationId: createdOrgId,
        creatorUserId: ownerId,
        title: `دفعة تكريم ${suffix}`,
        totalRows: 1,
        cleanCount: 1,
        blankCount: 0,
        duplicateCount: 0,
        status: "issued",
        preflightJson: { valid: true },
      });
      createdBatchId = Number(batchInsert.insertId);

      const [itemInsert] = await db.insert(certItems).values({
        batchId: createdBatchId,
        organizationId: createdOrgId,
        rowIndex: 1,
        recipientName: "الطالب سري للغاية في قاعدة البيانات",
        certTitle: "شهادة تفوق أسر نافس",
        issuedDate: "2026-12-28",
        workVersionId: createdWorkVersionId,
        outputId: createdOutputId,
        outputToken: rawOutputToken,
        qrUrl: `https://sers.edu.sa/output/${rawOutputToken}`,
      });
      createdCertItemId = Number(itemInsert.insertId);

      const mysqlCode12 = generateVerificationCode12(rawOutputToken);
      const mysqlVerify = await publicCaller.verify.byCode12({ code: mysqlCode12 });
      expect(mysqlVerify.valid).toBe(true);
      expect(mysqlVerify.status).toBe("authentic");
      expect(mysqlVerify.document?.documentTitleAr).toBe("شهادة تفوق أسر نافس");
      expect(mysqlVerify.document?.issuingSchoolName).toBe(`مدرسة اختبار S3 ${suffix}`);
      expect(JSON.stringify(mysqlVerify)).not.toContain("سري للغاية");

      // Mark output revoked in MySQL -> verify.byCode12 returns revoked / 410
      await db
        .update(outputs)
        .set({ revokedAt: new Date() })
        .where(eq(outputs.id, createdOutputId));

      const mysqlRevoked = await publicCaller.verify.byCode12({ code: mysqlCode12 });
      expect(mysqlRevoked.valid).toBe(false);
      expect(mysqlRevoked.status).toBe("revoked");
      expect(mysqlRevoked.httpStatus).toBe(410);
      expect(JSON.stringify(mysqlRevoked)).not.toContain("سري للغاية");
    } finally {
      if (createdCertItemId) {
        await db.delete(certItems).where(eq(certItems.id, createdCertItemId));
      }
      if (createdBatchId) {
        await db.delete(certBatches).where(eq(certBatches.id, createdBatchId));
      }
      if (createdOutputId) {
        await db.delete(outputs).where(eq(outputs.id, createdOutputId));
      }
      if (createdWorkVersionId) {
        await db.delete(workVersions).where(eq(workVersions.id, createdWorkVersionId));
      }
      if (createdWorkItemId) {
        await db.delete(workItems).where(eq(workItems.id, createdWorkItemId));
      }
      if (createdOrgId) {
        await db.delete(memberships).where(eq(memberships.organizationId, createdOrgId));
        await db.delete(organizations).where(eq(organizations.id, createdOrgId));
      }
      if (createdUserIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    }
  });

  it("enforces a single shared per-token rate-limit bucket across hyphen, spacing, case, and Arabic-Indic code variants", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx("10.99.88.77"));
    const variants = [
      "SERS-1234-5678",
      "SERS-١٢٣٤-٥٦٧٨",
      "sers 1234 5678",
      "SERS12345678",
      "SERS-SERS-1234-5678",
    ];

    for (let i = 0; i < 20; i++) {
      const code = variants[i % variants.length];
      const res = await publicCaller.verify.byCode12({ code });
      expect(res.status).toBe("not_found");
    }

    // 21st request with yet another formatting variant MUST hit the shared maxTokenAttempts=20 bucket
    await expect(
      publicCaller.verify.byCode12({ code: "  sers-١٢٣٤-٥٦٧٨  " }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("passes check-live-wiring with server/verify-router.ts live-reachable and 0 orphaned modules", () => {
    const wiring = runLiveWiringCheck();
    expect(wiring.ok).toBe(true);
    expect(wiring.orphaned).toHaveLength(0);
    const reachable = new Set(wiring.reachable.map((r: { file: string }) => r.file));
    expect(reachable.has("server/verify-router.ts")).toBe(true);
  });
});

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  portfolioShareTokens,
  teacherLicenseProgress,
  teacherTrackingSheets,
  teacherWeeklyPlans,
} from "../drizzle/pe-sports";
import { users } from "../drizzle/schema";
import {
  assertNonDiagnosticCardText,
  buildWhatsAppShareUrl,
  calculateAttendance10Pct,
  calculateLicenseReadiness,
  calculateWeightedScore,
  CERTIFICATE_PHRASE_BANK_2026,
  computeTrackingRowSummary,
  convertGregorianToHijri,
  convertHijriToGregorian,
  createDefaultBrochure6Col,
  createDefaultWeeklyPlanDays,
  DEFAULT_TRACKING_COLUMNS,
  extractYouTubeVideoId,
  formatWhatsAppCardMessage,
  getPhraseBankCategoryStats,
  maskSaudiPhone,
  normalizeSaudiPhoneForWhatsApp,
  parseArabicSpokenGrade,
  parseStudentBarcode,
  PHRASE_BANK_CATEGORIES,
  PROFESSIONAL_LICENSE_DOMAINS,
  PROFESSIONAL_LICENSE_STANDARDS,
  sanitizeCertificateNamesBatch,
  searchPhraseBank,
} from "../shared/teacher-toolkit-2026";
import { getDb } from "./db";
import { closeBrowser } from "./pdf-renderer";
import { pdfPageCount } from "./render-limits";
import {
  buildBrochure6ColPdfHtml,
  buildTrackingSheetPdfHtml,
  buildWeeklyPlanPdfHtml,
  resetToolkitRateLimitersForTests,
  teacherToolkitRouter,
} from "./v8-teacher-toolkit-router";

function makeCtx(
  user: { id: number; name?: string; role?: "user" | "admin" } | null,
  ip = "10.88.0.1",
) {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s8-tk-${user.id}`,
          name: user.name ?? `أ. خالد ${user.id}`,
          email: null,
          role: user.role ?? "user",
        } as never)
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.sa" },
      socket: { remoteAddress: ip },
    } as never,
    res: { clearCookie: vi.fn(), cookie: vi.fn(), setHeader: vi.fn() } as never,
  };
}

// ─── 1. Phrase Bank (C-01 + C-03) ────────────────────────────────────────────

describe("v8.1-S8 C-01/C-03 — Saudi Certificate & Good Morning Phrase Bank (120+)", () => {
  it("contains 120+ unique authentic Saudi Arabic phrases balanced across all 6 categories", () => {
    expect(CERTIFICATE_PHRASE_BANK_2026.length).toBeGreaterThanOrEqual(120);
    expect(PHRASE_BANK_CATEGORIES).toHaveLength(6);

    const stats = getPhraseBankCategoryStats();
    for (const s of stats) {
      expect(s.count).toBeGreaterThanOrEqual(20);
    }

    const ids = new Set(CERTIFICATE_PHRASE_BANK_2026.map(p => p.id));
    expect(ids.size).toBe(CERTIFICATE_PHRASE_BANK_2026.length);

    // Zero forbidden competitor strings or deprecated titles
    const legacyTitleRe = new RegExp(["قائد", "(ة)?\\s+مدرسة"].join(""));
    const forbiddenBrandRe = new RegExp(["إب", "لاس|إي\\s*ب", "لس"].join(""));
    for (const phrase of CERTIFICATE_PHRASE_BANK_2026) {
      const combined = `${phrase.titleAr} ${phrase.bodyAr}`;
      expect(combined).not.toMatch(forbiddenBrandRe);
      expect(combined).not.toMatch(legacyTitleRe);
    }
  });

  it("supports Arabic-normalized search and category filtering", () => {
    const goodMorning = searchPhraseBank({ category: "good_morning_cards" });
    expect(goodMorning.length).toBeGreaterThanOrEqual(20);
    expect(goodMorning.every(p => p.category === "good_morning_cards")).toBe(true);

    // Search with normalized alef / teh-marbuta
    const nafsMatches = searchPhraseBank({ query: "نافس" });
    expect(nafsMatches.length).toBeGreaterThanOrEqual(2);

    const caller = teacherToolkitRouter.createCaller(makeCtx(null));
    return caller.phraseBank.list({ category: "sports_activity", query: "الدوري" }).then(res => {
      expect(res.totalCount).toBeGreaterThanOrEqual(120);
      expect(res.items.length).toBeGreaterThanOrEqual(1);
      expect(res.categories).toHaveLength(6);
    });
  });
});

// ─── 2. Professional License (M-13) & WhatsApp Cards (M-05) ──────────────────

describe("v8.1-S8 M-13 & M-05 — ETEC Professional License & WhatsApp Free Cards", () => {
  it("defines 3 canonical ETEC domains and 10 standards summing to 100% weight", () => {
    expect(PROFESSIONAL_LICENSE_DOMAINS).toHaveLength(3);
    expect(PROFESSIONAL_LICENSE_STANDARDS).toHaveLength(10);
    const totalWeight = PROFESSIONAL_LICENSE_STANDARDS.reduce((s, x) => s + x.weightPct, 0);
    expect(totalWeight).toBe(100);
  });

  it("calculates renewal readiness across ready, in_progress, expiring_soon, and expired states", () => {
    const readyReport = calculateLicenseReadiness({
      licenseTier: "advanced",
      targetPdHours: 75,
      generalScore: 78,
      specialtyScore: 82,
      completedStandards: PROFESSIONAL_LICENSE_STANDARDS.slice(0, 9).map(s => s.code),
      pdEntries: [
        {
          id: "pd-1",
          titleAr: "استراتيجيات التعلم النشط",
          providerAr: "المعهد الوطني للتطوير المهني التعليمي",
          hours: 40,
          domainCode: "PL-D3",
          completedDate: "2026-02-10",
        },
        {
          id: "pd-2",
          titleAr: "التقويم البنائي وتحليل نواتج التعلم",
          providerAr: "إدارة التدريب التربوي",
          hours: 35,
          domainCode: "PL-D2",
          completedDate: "2026-04-12",
        },
      ],
      expiryDate: "2028-09-01",
      referenceDate: new Date("2026-12-28T00:00:00Z"),
    });
    expect(readyReport.renewalStatus).toBe("ready");
    expect(readyReport.loggedPdHours).toBe(75);
    expect(readyReport.remainingPdHours).toBe(0);
    expect(readyReport.examScoresMet).toBe(true);
    expect(readyReport.overallReadinessPct).toBeGreaterThanOrEqual(95);

    const expiredReport = calculateLicenseReadiness({
      licenseTier: "practitioner",
      targetPdHours: 50,
      completedPdHours: 10,
      generalScore: 45,
      specialtyScore: 48,
      completedStandards: ["PL-01"],
      expiryDate: "2025-01-01",
      referenceDate: new Date("2026-12-28T00:00:00Z"),
    });
    expect(expiredReport.renewalStatus).toBe("expired");
    expect(expiredReport.daysUntilExpiry).toBeLessThan(0);
    expect(expiredReport.recommendationsAr.length).toBeGreaterThanOrEqual(3);
  });

  it("normalizes Saudi phone numbers, masks them safely, builds wa.me URLs, and blocks diagnoses", () => {
    expect(normalizeSaudiPhoneForWhatsApp("0551234567")).toBe("966551234567");
    expect(normalizeSaudiPhoneForWhatsApp("+966 55 123 4567")).toBe("966551234567");
    expect(normalizeSaudiPhoneForWhatsApp("٠٥٥١٢٣٤٥٦٧")).toBe("966551234567");
    expect(normalizeSaudiPhoneForWhatsApp("12345")).toBeNull();
    expect(maskSaudiPhone("0551234567")).toBe("05••••4567");

    const card = formatWhatsAppCardMessage({
      templateId: "excellence_praise",
      recipientName: "ولي أمر الطالب فيصل",
      schoolName: "متوسطة الدرعية",
      senderName: "أ. عبدالله السبيعي",
      phoneNumber: "0551234567",
    });
    expect(card.isNonDiagnostic).toBe(true);
    expect(card.normalizedPhone).toBe("966551234567");
    expect(card.shareUrl).toMatch(/^https:\/\/wa\.me\/966551234567\?text=/);

    expect(() =>
      buildWhatsAppShareUrl({
        messageAr: "تنبيه بخصوص حالة السكري والربو للطالب",
        phoneNumber: "0551234567",
      }),
    ).toThrow(/NON_DIAGNOSTIC_CARD_BLOCKED/);
    expect(() => assertNonDiagnosticCardText("إنجاز رائع في مادة العلوم")).not.toThrow();
  });
});

// ─── 3. Voice Grade Reviewer & Barcode Parser (C-05) ─────────────────────────

describe("v8.1-S8 C-05 — Arabic Spoken-Grade Reviewer & Barcode Parser", () => {
  it("parses Arabic spoken words, fractions, Western & Eastern Arabic digits, statuses, and qualitative labels", () => {
    expect(parseArabicSpokenGrade("ثمانية عشر ونصف", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 18.5,
      outOfBounds: false,
    });
    expect(parseArabicSpokenGrade("عشرون", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 20,
    });
    expect(parseArabicSpokenGrade("خمسة وعشرين", { maxScore: 30 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 25,
    });
    expect(parseArabicSpokenGrade("اثنا عشر وربع", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 12.25,
    });
    expect(parseArabicSpokenGrade("تسعة عشر إلا ربع", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 18.75,
    });
    expect(parseArabicSpokenGrade("١٨.٥", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 18.5,
    });
    expect(parseArabicSpokenGrade("١٧ ونصف", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 17.5,
    });
    expect(parseArabicSpokenGrade("ممتاز", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "qualitative",
      qualitativeLabelAr: "ممتاز",
      score: 20,
    });
    expect(parseArabicSpokenGrade("غائب", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "absent",
      score: null,
    });
    expect(parseArabicSpokenGrade("غياب بعذر", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "excused",
      score: null,
    });
    expect(parseArabicSpokenGrade("STU-12-0042 ثمانية عشر ونصف", { maxScore: 20 })).toMatchObject({
      ok: true,
      kind: "numeric",
      score: 18.5,
      studentCode: "STU-12-0042",
    });
  });

  it("rejects out-of-bounds scores and extracts student barcodes across formats", () => {
    expect(parseArabicSpokenGrade("خمسة وعشرين", { maxScore: 20 })).toMatchObject({
      ok: false,
      outOfBounds: true,
      score: 25,
    });
    expect(parseArabicSpokenGrade("-3", { maxScore: 20 })).toMatchObject({
      ok: false,
      outOfBounds: true,
      score: -3,
    });

    expect(parseStudentBarcode("STU-12-0001")).toEqual({
      ok: true,
      raw: "STU-12-0001",
      studentCode: "STU-12-0001",
      format: "sers_code",
    });
    expect(parseStudentBarcode("https://sers.sa/student/STU-09-0018")).toMatchObject({
      ok: true,
      studentCode: "STU-09-0018",
      format: "qr_url",
    });
    expect(parseStudentBarcode('{"studentCode":"STD-2026-07"}')).toMatchObject({
      ok: true,
      studentCode: "STD-2026-07",
      format: "qr_url",
    });
    expect(parseStudentBarcode("١٠٤٥٦٧٨")).toMatchObject({
      ok: true,
      studentCode: "1045678",
      format: "numeric_id",
    });
    expect(parseStudentBarcode("   ")).toMatchObject({ ok: false, format: "invalid" });
  });
});

// ─── 4. Free Viral Tools Math Engine (KS-11) ─────────────────────────────────

describe("v8.1-S8 KS-11 — 7 Free Saudi Viral Educator Tools Math Engine", () => {
  it("computes exact MoE 10% attendance thresholds and remaining days accurately", () => {
    // 180 school days: 3% = 6 days, 5% = 9 days, 10% = 18 days
    const safe = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 3 });
    expect(safe.status).toBe("safe");
    expect(safe.absencePercent).toBe(1.67);
    expect(safe.remainingDaysBefore).toEqual({
      warning3Pct: 3,
      warning5Pct: 6,
      deprivation10Pct: 15,
    });

    const w3 = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 6 });
    expect(w3.status).toBe("warning_3pct");
    expect(w3.absencePercent).toBe(3.33);
    expect(w3.remainingDaysBefore.warning3Pct).toBe(0);
    expect(w3.remainingDaysBefore.warning5Pct).toBe(3);

    const w5 = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 9 });
    expect(w5.status).toBe("warning_5pct");
    expect(w5.absencePercent).toBe(5);
    expect(w5.remainingDaysBefore.deprivation10Pct).toBe(9);

    const crit = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 18 });
    expect(crit.status).toBe("critical_10pct_deprivation");
    expect(crit.absencePercent).toBe(10);
    expect(crit.remainingDaysBefore.deprivation10Pct).toBe(0);
  });

  it("converts Gregorian <-> Hijri Umm al-Qura accurately with round-trip consistency", () => {
    const h = convertGregorianToHijri("2026-09-23");
    expect(h.hijriYear).toBeGreaterThanOrEqual(1447);
    expect(h.hijriYear).toBeLessThanOrEqual(1449);
    expect(h.formattedAr).toContain("هـ");

    const back = convertHijriToGregorian(h.hijriYear, h.hijriMonth, h.hijriDay);
    expect(back.gregorianIso).toBe("2026-09-23");
    expect(back.formattedAr).toContain("م");
  });

  it("computes Saudi High School Weighted Score with standard & custom weights", () => {
    const std = calculateWeightedScore({
      highSchoolScore: 98,
      qudratScore: 90,
      tahsiliScore: 85,
    });
    expect(std.weightsValid).toBe(true);
    // 98*0.3 + 90*0.3 + 85*0.4 = 29.4 + 27 + 34 = 90.4
    expect(std.weightedScore).toBe(90.4);

    const humanities = calculateWeightedScore({
      highSchoolScore: 96,
      qudratScore: 84,
      tahsiliScore: 0,
      weights: { highSchool: 50, qudrat: 50, tahsili: 0 },
    });
    expect(humanities.weightedScore).toBe(90);

    const invalid = calculateWeightedScore({
      highSchoolScore: 90,
      qudratScore: 90,
      tahsiliScore: 90,
      weights: { highSchool: 40, qudrat: 40, tahsili: 40 },
    });
    expect(invalid.weightsValid).toBe(false);
    expect(invalid.weightsSum).toBe(120);
  });

  it("sanitizes certificate name batches (double spaces, honorifics, legacy title, duplicates)", () => {
    const legacyPhrase = ["قائد", " ", "مدرسة"].join("");
    const raw = [
      "1-  أ.   سعد   العتيبي  ",
      `2. محمد الدوسري — ${legacyPhrase}`,
      "د. فهــــد الحربي",
      "أ. سعد العتيبي",
    ].join("\n");

    const res = sanitizeCertificateNamesBatch(raw);
    expect(res.totalInput).toBe(4);
    expect(res.totalDuplicatesRemoved).toBe(1);
    expect(res.cleanedNames).toEqual([
      "الأستاذ سعد العتيبي",
      "محمد الدوسري — مدير المدرسة",
      "الدكتور فهد الحربي",
    ]);
  });

  it("extracts YouTube IDs cleanly and summarizes tracking sheet rows accurately", () => {
    expect(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(extractYouTubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();

    const summary = computeTrackingRowSummary(
      {
        studentCode: "STU-1",
        studentName: "طلال الحربي",
        scores: { participation: 9, homework: 10, skills: "excused", quiz: 18 },
      },
      DEFAULT_TRACKING_COLUMNS,
    );
    // participation(10)+homework(10)+quiz(20) = 40 possible; earned = 37 -> 92.5%
    expect(summary).toEqual({
      totalEarned: 37,
      totalPossible: 40,
      percentage: 92.5,
      absentCount: 0,
      excusedCount: 1,
    });
  });
});

// ─── 5. Real PDF Rendering & Commercial Header Verification (ZERO MoE Logo) ──

describe("v8.1-S8 Real PDF Rendering — Weekly Plan, Tracking Sheet & 6-Col Folded Brochure", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("renders Weekly Plan (M-02) HTML & real PDF with independent commercial school header (ZERO MoE logo)", async () => {
    const days = createDefaultWeeklyPlanDays();
    days[0]!.lessonTitle = "المعادلات الخطية بمتغيرين";
    days[0]!.learningObjectives = "أن يحل الطالب نظام معادلتين خطيتين بالحذف والتعويض.";
    days[0]!.classActivities = "نشاط تعاوني على السبورة التفاعلية";
    days[0]!.homework = "تدريبات ص 42 رقم 1–5";

    const html = buildWeeklyPlanPdfHtml({
      titleAr: "خطة الأسبوع الرابع — رياضيات ثالث متوسط",
      subjectAr: "الرياضيات",
      gradeAr: "الثالث المتوسط",
      sectionAr: "شعبة 1",
      schoolName: "متوسطة الملك عبدالعزيز",
      weekNumber: 4,
      academicTerm: "الفصل الدراسي الثاني",
      academicYear: "1448هـ",
      days,
      teacherName: "أ. بدر الشمري",
    });

    expect(html).toContain('dir="rtl"');
    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).not.toContain("وزارة التعليم");

    const caller = teacherToolkitRouter.createCaller(makeCtx({ id: 9001, name: "أ. بدر الشمري" }));
    const pdfRes = await caller.weeklyPlans.exportPdf({
      draft: {
        titleAr: "خطة الأسبوع الرابع — رياضيات ثالث متوسط",
        subjectAr: "الرياضيات",
        gradeAr: "الثالث المتوسط",
        sectionAr: "شعبة 1",
        schoolName: "متوسطة الملك عبدالعزيز",
        weekNumber: 4,
        academicTerm: "الفصل الدراسي الثاني",
        academicYear: "1448هـ",
        days,
      },
      teacherName: "أ. بدر الشمري",
    });

    const buf = Buffer.from(pdfRes.pdfBase64, "base64");
    expect(pdfRes.mimeType).toBe("application/pdf");
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfRes.bytes).toBeGreaterThan(5_000);
  }, 30_000);

  it("renders Tracking Sheet (M-03) HTML & real PDF with independent commercial header", async () => {
    const html = buildTrackingSheetPdfHtml({
      titleAr: "كشف متابعة العلوم — ثاني متوسط",
      subjectAr: "العلوم",
      gradeAr: "الثاني المتوسط",
      schoolName: "متوسطة النخيل الأهلية",
      columns: [...DEFAULT_TRACKING_COLUMNS],
      rows: [
        {
          studentCode: "STU-02-001",
          studentName: "عمر القحطاني",
          scores: { participation: 10, homework: 9, skills: 10, quiz: 19 },
        },
        {
          studentCode: "STU-02-002",
          studentName: "زياد المالكي",
          scores: { participation: 8, homework: "absent", skills: 9, quiz: 16 },
        },
      ],
      teacherName: "أ. تركي الزهراني",
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).not.toContain("وزارة التعليم");
    expect(html).toContain("عمر القحطاني");

    const caller = teacherToolkitRouter.createCaller(makeCtx({ id: 9002 }));
    const pdfRes = await caller.trackingSheets.exportPdf({
      draft: {
        titleAr: "كشف متابعة العلوم — ثاني متوسط",
        subjectAr: "العلوم",
        gradeAr: "الثاني المتوسط",
        schoolName: "متوسطة النخيل الأهلية",
        columns: [...DEFAULT_TRACKING_COLUMNS],
        rows: [
          {
            studentCode: "STU-02-001",
            studentName: "عمر القحطاني",
            scores: { participation: 10, homework: 9, skills: 10, quiz: 19 },
          },
        ],
      },
    });
    const buf = Buffer.from(pdfRes.pdfBase64, "base64");
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfRes.bytes).toBeGreaterThan(5_000);
  }, 30_000);

  it("renders 2-page 6-column landscape RTL A4 Folded Brochure (KS-11) & enforces public rate limit", async () => {
    resetToolkitRateLimitersForTests({ brochureMaxIp: 2, brochureMaxToken: 2 });

    const brochure = createDefaultBrochure6Col({
      titleAr: "مطوية الانضباط المدرسي 1448هـ",
      schoolName: "ثانوية الرواد النموذجية",
    });
    brochure.qrUrl = "https://sers.sa/tools";
    brochure.qrCaptionAr = "امسح الرمز للوصول للأدوات المجانية";

    const html = buildBrochure6ColPdfHtml(brochure);
    expect(html).toContain('data-face="outer"');
    expect(html).toContain('data-face="inner"');
    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("<svg");
    expect(html).not.toContain("وزارة التعليم");

    const publicCaller = teacherToolkitRouter.createCaller(makeCtx(null, "203.0.113.77"));
    const pdfRes = await publicCaller.viralTools.exportBrochure6ColPdf({ brochure });
    const buf = Buffer.from(pdfRes.pdfBase64, "base64");
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfRes.pageCount).toBe(2);
    expect(pdfRes.bytes).toBeGreaterThan(8_000);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-brochure-"));
    try {
      const pdfPath = path.join(tmpDir, "brochure.pdf");
      writeFileSync(pdfPath, buf);
      const info = execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
      const actualPages = pdfPageCount(info, 10);
      expect(actualPages).toBe(2);
      // Verify A4 landscape (841.89 x 595.28 pts -> width > height)
      const sizeMatch = /Page size:\s+([\d.]+)\s+x\s+([\d.]+)/.exec(info);
      expect(sizeMatch).not.toBeNull();
      expect(Number(sizeMatch![1])).toBeGreaterThan(Number(sizeMatch![2]));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 2nd call allowed, 3rd call hits TOO_MANY_REQUESTS rate limit
    await publicCaller.viralTools.exportBrochure6ColPdf({ brochure });
    await expect(
      publicCaller.viralTools.exportBrochure6ColPdf({ brochure }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });

    resetToolkitRateLimitersForTests();
  }, 40_000);
});

// ─── 6. Live MySQL 8.4 DB Suite (CRUD, Atomic QR Counter, Revocation, Rate Limit, IDOR) ──

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S8 Live MySQL 8.4 — Teacher Toolkit CRUD, Dynamic QR Share & Cross-User IDOR Isolation",
  () => {
    let teacherAId = 0;
    let teacherBId = 0;
    const createdUserIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const suffix = randomUUID().slice(0, 8);
      const [uA] = await db
        .insert(users)
        .values({
          openId: `s8-tk-a-${suffix}`,
          name: "أ. سارة القحطاني",
          email: `s8-tk-a-${suffix}@example.test`,
          role: "user",
        })
        .$returningId();
      const [uB] = await db
        .insert(users)
        .values({
          openId: `s8-tk-b-${suffix}`,
          name: "أ. فهد المطيري",
          email: `s8-tk-b-${suffix}@example.test`,
          role: "user",
        })
        .$returningId();

      teacherAId = uA!.id;
      teacherBId = uB!.id;
      createdUserIds.push(teacherAId, teacherBId);
    });

    afterAll(async () => {
      resetToolkitRateLimitersForTests();
      const db = await getDb();
      if (db && createdUserIds.length > 0) {
        await db
          .delete(portfolioShareTokens)
          .where(inArray(portfolioShareTokens.userId, createdUserIds));
        await db
          .delete(teacherLicenseProgress)
          .where(inArray(teacherLicenseProgress.userId, createdUserIds));
        await db
          .delete(teacherTrackingSheets)
          .where(inArray(teacherTrackingSheets.userId, createdUserIds));
        await db
          .delete(teacherWeeklyPlans)
          .where(inArray(teacherWeeklyPlans.userId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
      await closeBrowser();
    });

    it("persists weekly plans & tracking sheets with strict cross-user IDOR isolation", async () => {
      const callerA = teacherToolkitRouter.createCaller(
        makeCtx({ id: teacherAId, name: "أ. سارة القحطاني" }),
      );
      const callerB = teacherToolkitRouter.createCaller(
        makeCtx({ id: teacherBId, name: "أ. فهد المطيري" }),
      );

      // Weekly Plan CRUD + IDOR
      const days = createDefaultWeeklyPlanDays();
      days[0]!.lessonTitle = "الكسور العشرية";
      const savedPlan = await callerA.weeklyPlans.save({
        titleAr: "خطة الأسبوع الثالث — خامس ابتدائي",
        subjectAr: "الرياضيات",
        gradeAr: "الخامس الابتدائي",
        weekNumber: 3,
        schoolName: "ابتدائية الياسمين",
        days,
      });
      expect(savedPlan.item.id).toBeGreaterThan(0);

      // Cross-user IDOR negatives for teacherB
      const listB = await callerB.weeklyPlans.list();
      expect(listB.items.some(p => p.id === savedPlan.item.id)).toBe(false);
      await expect(
        callerB.weeklyPlans.save({
          planId: savedPlan.item.id,
          titleAr: "تعديل غير مصرح",
          subjectAr: "الرياضيات",
          gradeAr: "الخامس",
          weekNumber: 3,
          days,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        callerB.weeklyPlans.exportPdf({ planId: savedPlan.item.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        callerB.weeklyPlans.delete({ planId: savedPlan.item.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Owner update + delete succeeds
      const updatedPlan = await callerA.weeklyPlans.save({
        planId: savedPlan.item.id,
        titleAr: "خطة الأسبوع الثالث (محدّثة)",
        subjectAr: "الرياضيات",
        gradeAr: "الخامس الابتدائي",
        weekNumber: 3,
        schoolName: "ابتدائية الياسمين",
        days,
      });
      expect(updatedPlan.item.titleAr).toContain("محدّثة");
      expect(await callerA.weeklyPlans.delete({ planId: savedPlan.item.id })).toEqual({
        deleted: true,
        planId: savedPlan.item.id,
      });

      // Tracking Sheet CRUD + score validation + IDOR
      const savedSheet = await callerA.trackingSheets.save({
        titleAr: "كشف متابعة لغتي — خامس أ",
        subjectAr: "لغتي الجميلة",
        gradeAr: "الخامس الابتدائي",
        columns: [...DEFAULT_TRACKING_COLUMNS],
        rows: [
          {
            studentCode: "STU-5A-01",
            studentName: "لمى العتيبي",
            scores: { participation: 10, homework: 10, skills: 9, quiz: 19 },
          },
        ],
      });
      expect(savedSheet.item.id).toBeGreaterThan(0);

      // Out-of-bounds score rejected
      await expect(
        callerA.trackingSheets.save({
          titleAr: "كشف بدرجة خاطئة",
          subjectAr: "لغتي",
          gradeAr: "الخامس",
          columns: [{ key: "quiz", labelAr: "اختبار", maxScore: 10 }],
          rows: [{ studentCode: "S1", studentName: "طالب", scores: { quiz: 15 } }],
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Cross-user IDOR on tracking sheet
      await expect(
        callerB.trackingSheets.delete({ sheetId: savedSheet.item.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        callerB.trackingSheets.exportPdf({ sheetId: savedSheet.item.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      expect(await callerA.trackingSheets.delete({ sheetId: savedSheet.item.id })).toEqual({
        deleted: true,
        sheetId: savedSheet.item.id,
      });
    });

    it("persists M-13 Professional License progress per user with readiness report", async () => {
      const callerA = teacherToolkitRouter.createCaller(makeCtx({ id: teacherAId }));
      const callerB = teacherToolkitRouter.createCaller(makeCtx({ id: teacherBId }));

      const initial = await callerA.license.getProgress();
      expect(initial.progress.licenseTier).toBe("practitioner");
      expect(initial.progress.completedPdHours).toBe(0);

      const saved = await callerA.license.saveProgress({
        licenseTier: "advanced",
        specialtyAr: "الرياضيات",
        licenseNumber: "ETEC-2026-88412",
        issueDate: "2024-09-01",
        expiryDate: "2029-09-01",
        targetPdHours: 75,
        generalScore: 84,
        specialtyScore: 81,
        completedStandards: PROFESSIONAL_LICENSE_STANDARDS.slice(0, 9).map(s => s.code),
        pdEntries: [
          {
            id: "pd-a1",
            titleAr: "تصميم مهام التقويم الأدائي",
            providerAr: "المعهد الوطني للتطوير المهني التعليمي",
            hours: 45,
            domainCode: "PL-D3",
            completedDate: "2026-01-15",
          },
          {
            id: "pd-a2",
            titleAr: "تدريس الرياضيات بالاستقصاء",
            providerAr: "إدارة تعليم الرياض",
            hours: 30,
            domainCode: "PL-D2",
            completedDate: "2026-05-20",
          },
        ],
      });

      expect(saved.progress.completedPdHours).toBe(75);
      expect(saved.readiness.renewalStatus).toBe("ready");

      // Teacher B remains isolated with fresh defaults
      const bProgress = await callerB.license.getProgress();
      expect(bProgress.progress.completedPdHours).toBe(0);
      expect(bProgress.progress.licenseNumber).toBe("");
    });

    it("creates dynamic QR portfolio share, atomically increments qrScanCount, enforces public rate limit & strict revocation + IDOR", async () => {
      resetToolkitRateLimitersForTests({ portfolioMaxIp: 5, portfolioMaxToken: 4 });

      const callerA = teacherToolkitRouter.createCaller(
        makeCtx({ id: teacherAId, name: "أ. سارة القحطاني" }),
      );
      const callerB = teacherToolkitRouter.createCaller(
        makeCtx({ id: teacherBId, name: "أ. فهد المطيري" }),
      );
      const publicCaller = teacherToolkitRouter.createCaller(makeCtx(null, "198.51.100.42"));

      const created = await callerA.portfolioShare.create({
        titleAr: "ملف الإنجاز التراكمي — أ. سارة القحطاني",
        ownerDisplayName: "أ. سارة القحطاني",
        ownerRoleAr: "معلمة رياضيات",
        schoolName: "ثانوية الياسمين للبنات",
        defaultViewMode: "timeline",
        isCumulativeMultiYear: true,
        academicYears: ["1446هـ", "1447هـ", "1448هـ"],
        youtubeVideoUrl: "https://youtu.be/dQw4w9WgXcQ",
        youtubeVideoTitleAr: "ملخص مبادرة التعلم النشط",
        recipientPhone: "0559876543",
        expiresInDays: 30,
        snapshot: {
          summaryAr: "ملف إنجاز توثيقي تراكمي لثلاثة أعوام دراسية يتضمن شواهد الأداء والاختبارات الوطنية.",
          themeId: "diriyah-emerald",
          stats: [
            { labelAr: "الشواهد الموثّقة", value: "42" },
            { labelAr: "ساعات التطوير المهني", value: "75 ساعة" },
          ],
          highlights: [
            {
              id: "ev-1",
              titleAr: "مبادرة رفع نواتج اختبارات نافس",
              categoryAr: "نواتج التعلم",
              descriptionAr: "تحسين متوسط إتقان الطالبات بنسبة 22% خلال فصلين دراسيين.",
              academicYear: "1448هـ",
              standardCode: "T-04",
            },
          ],
          milestones: [
            {
              id: "ms-1",
              dateLabelAr: "محرم 1448هـ",
              academicYear: "1448هـ",
              titleAr: "اعتماد الخطة الإثرائية للقدرات",
              summaryAr: "إطلاق خطة تدريبية من 8 أسابيع لطالبات الصف الثالث الثانوي.",
            },
          ],
        },
      });

      expect(created.sharePath).toMatch(/^\/p\/portfolio\/[A-Za-z0-9_-]{24,}$/);
      expect(created.whatsappShareUrl).toMatch(/^https:\/\/wa\.me\/966559876543\?text=/);
      expect(created.item.recipientPhoneMasked).toBe("05••••6543");
      expect(created.qrSvg).toContain("<svg");

      const token = created.item.shareToken;

      // 3 live public QR scans -> atomic counter increments 1, 2, 3
      const scan1 = await publicCaller.portfolioShare.getPublic({ token });
      expect(scan1.share.qrScanCount).toBe(1);
      expect(scan1.share.defaultViewMode).toBe("timeline");
      expect(scan1.share.isCumulativeMultiYear).toBe(true);
      expect(scan1.share.youtubeVideoId).toBe("dQw4w9WgXcQ");

      const scan2 = await publicCaller.portfolioShare.getPublic({ token });
      expect(scan2.share.qrScanCount).toBe(2);

      const scan3 = await publicCaller.portfolioShare.getPublic({ token });
      expect(scan3.share.qrScanCount).toBe(3);

      // 4th scan allowed, 5th hits TOO_MANY_REQUESTS
      const scan4 = await publicCaller.portfolioShare.getPublic({ token });
      expect(scan4.share.qrScanCount).toBe(4);
      await expect(publicCaller.portfolioShare.getPublic({ token })).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
      });

      // Reset rate limiter before revocation & IDOR checks
      resetToolkitRateLimitersForTests();

      // Cross-user IDOR negative: teacherB CANNOT revoke teacherA's share
      await expect(
        callerB.portfolioShare.revoke({ shareId: created.item.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Token is still live after failed cross-user revoke
      const scan5 = await publicCaller.portfolioShare.getPublic({ token });
      expect(scan5.share.qrScanCount).toBe(5);

      // Owner revokes token -> immediate NOT_FOUND and counter stops incrementing
      expect(await callerA.portfolioShare.revoke({ shareId: created.item.id })).toEqual({
        revoked: true,
        shareId: created.item.id,
      });

      await expect(publicCaller.portfolioShare.getPublic({ token })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });

      // Verify owner list reflects revoked state and qrScanCount stayed at 5
      const ownerList = await callerA.portfolioShare.list();
      const row = ownerList.items.find(i => i.id === created.item.id);
      expect(row?.isRevoked).toBe(true);
      expect(row?.qrScanCount).toBe(5);
    });

    it("blocks non-active org memberships (suspended/invited/left) from binding weekly plans or tracking sheets to organizationId", async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const [org] = await db
        .insert(organizations)
        .values({ name: `مدرسة اختبار عضوية ${randomUUID().slice(0, 6)}`, status: "active" })
        .$returningId();
      const orgId = org!.id;

      try {
        await db.insert(memberships).values([
          { organizationId: orgId, userId: teacherAId, role: "member", status: "suspended" },
          { organizationId: orgId, userId: teacherBId, role: "member", status: "invited" },
        ]);

        const callerA = teacherToolkitRouter.createCaller(makeCtx({ id: teacherAId }));
        const callerB = teacherToolkitRouter.createCaller(makeCtx({ id: teacherBId }));
        const days = createDefaultWeeklyPlanDays();

        // Suspended member blocked on both weeklyPlans.save and trackingSheets.save
        await expect(
          callerA.weeklyPlans.save({
            organizationId: orgId,
            titleAr: "خطة غير مصرحة — موقوف",
            subjectAr: "الرياضيات",
            gradeAr: "الخامس",
            weekNumber: 1,
            days,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        await expect(
          callerA.trackingSheets.save({
            organizationId: orgId,
            titleAr: "كشف غير مصرح — موقوف",
            subjectAr: "الرياضيات",
            gradeAr: "الخامس",
            columns: [...DEFAULT_TRACKING_COLUMNS],
            rows: [],
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        // Invited (not yet active) member blocked as well
        await expect(
          callerB.weeklyPlans.save({
            organizationId: orgId,
            titleAr: "خطة غير مصرحة — مدعو",
            subjectAr: "العلوم",
            gradeAr: "السادس",
            weekNumber: 2,
            days,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        // Left member blocked as well
        await db
          .update(memberships)
          .set({ status: "left" })
          .where(eq(memberships.userId, teacherBId));
        await expect(
          callerB.trackingSheets.save({
            organizationId: orgId,
            titleAr: "كشف غير مصرح — مغادر",
            subjectAr: "العلوم",
            gradeAr: "السادس",
            columns: [...DEFAULT_TRACKING_COLUMNS],
            rows: [],
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        // Activating membership allows binding cleanly
        await db
          .update(memberships)
          .set({ status: "active" })
          .where(eq(memberships.userId, teacherAId));

        const allowedPlan = await callerA.weeklyPlans.save({
          organizationId: orgId,
          titleAr: "خطة مصرحة — عضو نشط",
          subjectAr: "الرياضيات",
          gradeAr: "الخامس",
          weekNumber: 1,
          days,
        });
        expect(allowedPlan.item.organizationId).toBe(orgId);
        await callerA.weeklyPlans.delete({ planId: allowedPlan.item.id });
      } finally {
        await db.delete(memberships).where(eq(memberships.organizationId, orgId));
        await db.delete(organizations).where(eq(organizations.id, orgId));
      }
    });
  },
);

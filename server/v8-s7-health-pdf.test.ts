import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CANTEEN_MN107_CHECKLIST,
  containsMedicalDiagnosisLeak,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_COMMITTEE_MINUTE_CODES,
  JOINT_PLAN_1448H_PROGRAMS,
  type CanteenChecklistEntry,
} from "../shared/school-health-contracts";
import { closeBrowser, warmPdfRenderer } from "./pdf-renderer";
import {
  buildCanteen107Html,
  buildElevenSecondHealthReportHtml,
  buildHealthCommitteeMinuteHtml,
  buildHealthQrPosterHtml,
  HEALTH_KS07_TARGET_MS,
  renderCanteen107Pdf,
  renderElevenSecondHealthReportPdf,
  renderHealthCommitteeMinutePdf,
  renderHealthQrPosterPdf,
  type Canteen107PdfInput,
  type ElevenSecondHealthReportInput,
  type HealthCommitteeMinutePdfInput,
  type HealthQrPosterPdfInput,
} from "./v8-health-pdf-renderer";

const execFileAsync = promisify(execFile);
const PREVIEW_DIR = "/tmp/s7_health_preview";

async function extractPdfText(pdfBuffer: Buffer): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "s7-pdftotext-"));
  try {
    const pdfPath = path.join(tmpDir, "doc.pdf");
    await fs.writeFile(pdfPath, pdfBuffer);
    const { stdout } = await execFileAsync("pdftotext", [pdfPath, "-"], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function getPdfPageCount(pdfBuffer: Buffer): Promise<number> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "s7-pdfinfo-"));
  try {
    const pdfPath = path.join(tmpDir, "doc.pdf");
    await fs.writeFile(pdfPath, pdfBuffer);
    const { stdout } = await execFileAsync("pdfinfo", [pdfPath]);
    const match = /Pages:\s+(\d+)/i.exec(stdout);
    return match ? Number(match[1]) : 0;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function rasterizePdfToPreviewPngs(
  pdfBuffer: Buffer,
  prefix: string,
): Promise<string[]> {
  await fs.mkdir(PREVIEW_DIR, { recursive: true });
  const existing = await fs.readdir(PREVIEW_DIR);
  for (const name of existing) {
    if (name.startsWith(`${prefix}-`) && name.endsWith(".png")) {
      await fs.unlink(path.join(PREVIEW_DIR, name));
    }
  }
  const pdfPath = path.join(PREVIEW_DIR, `${prefix}.pdf`);
  await fs.writeFile(pdfPath, pdfBuffer);
  const outPrefix = path.join(PREVIEW_DIR, prefix);
  await execFileAsync("pdftoppm", ["-png", "-r", "150", pdfPath, outPrefix]);
  const after = await fs.readdir(PREVIEW_DIR);
  const pngs = after
    .filter(name => name.startsWith(`${prefix}-`) && name.endsWith(".png"))
    .sort()
    .map(name => path.join(PREVIEW_DIR, name));
  return pngs;
}

function sampleElevenSecondReportInput(
  overrides: Partial<ElevenSecondHealthReportInput> = {},
): ElevenSecondHealthReportInput {
  return {
    schoolName: "متوسطة الأمير سلطان النموذجية",
    educationDepartment: "تعليم الرياض — مكتب الشمال",
    academicYear: "1448هـ",
    academicTerm: "الفصل الأول",
    hijriDate: "1448/04/12هـ",
    gregorianDate: "2026-10-05",
    healthCounselorName: "أ. عبدالله بن محمد العتيبي",
    principalName: "أ. فهد بن عبدالعزيز الدوسري",
    principalTitleAr: "مدير المدرسة",
    verifyCode12: "HLT8K3M9P4Q2",
    verifyUrl: "https://sers.sa/verify?code=HLT8K3M9P4Q2",
    screeningAndClinic: {
      totalEnrolledStudents: 640,
      qrIntakeSubmissionsCount: 618,
      verifiedActiveCasesCount: 24,
      activeSafetyBadgesCount: 24,
      peExemptionsCount: 5,
      peModifiedCount: 11,
      clinicVisitsTotal: 86,
      clinicVisitsWithConsentCount: 84,
      urgentVisitsCount: 2,
      activePatternAlertsCount: 1,
      vaccinationTotalConsents: 412,
      vaccinationConsentedCount: 389,
      vaccinationDeclinedCount: 23,
      inventoryTotalItems: 28,
      inventoryValidItems: 26,
      inventoryExpiringSoonCount: 2,
      inventoryExpiredLockedCount: 0,
    },
    canteen: {
      totalInspections: 34,
      averageScorePercent: 93,
      latestScorePercent: 96,
      latestInspectionDate: "2026-10-04",
      criticalFailuresTotal: 1,
      consecutiveFailCount: 0,
      escalationStatus: "resolved_verified",
      safeLogEscalationsCount: 1,
      anonymousAllergenAlertsActiveCount: 3,
    },
    phcReferrals: {
      totalReferrals: 14,
      closedOrRepliedCount: 13,
      withinThreeDaySlaCount: 13,
      overdueCount: 1,
    },
    jointPlanPrograms: JOINT_PLAN_1448H_PROGRAMS.map((p, idx) => ({
      programCode: p.programCode,
      status:
        idx < 14
          ? "completed_with_impact"
          : idx < 20
            ? "completed"
            : idx < 23
              ? "in_progress"
              : "planned",
      participantsCount: idx < 20 ? 180 + idx * 10 : 0,
      preMetricValue: idx < 14 ? 58 : null,
      postMetricValue: idx < 14 ? 91 : null,
    })),
    committeeMinutes: [
      { code: "HCM-01", status: "approved", meetingDate: "1448/02/05هـ", decisionsCount: 4, attendeesCount: 6 },
      { code: "HCM-02", status: "approved", meetingDate: "1448/02/26هـ", decisionsCount: 3, attendeesCount: 5 },
      { code: "HCM-03", status: "approved", meetingDate: "1448/03/18هـ", decisionsCount: 3, attendeesCount: 5 },
      { code: "HCM-04", status: "draft", meetingDate: null, decisionsCount: 0, attendeesCount: 0 },
      { code: "HCM-05", status: "draft", meetingDate: null, decisionsCount: 0, attendeesCount: 0 },
    ],
    standardsEvidence: HEALTH_14_STANDARD_LINKS.map((s, idx) => ({
      standardCode: s.standardCode,
      evidenceCount: idx < 12 ? 3 : 0,
      ready: idx < 12,
    })),
    executiveSummaryNotesAr:
      "حققت المدرسة جاهزية صحية متقدمة خلال الفصل الدراسي الأول مع التزام كامل بحماية خصوصية بيانات الطلبة وإغلاق ملاحظات المقصف الموثقة.",
    ...overrides,
  };
}

function sampleCanteen107Input(
  overrides: Partial<Canteen107PdfInput> = {},
): Canteen107PdfInput {
  const entries: CanteenChecklistEntry[] = CANTEEN_MN107_CHECKLIST.map(item => ({
    code: item.code,
    passed: item.code !== "MN107-19" && item.code !== "MN107-27",
    isCritical: item.isCritical,
    noteAr:
      item.code === "MN107-19"
        ? "رُصد صنف منتهي الصلاحية وتم سحبه فورًا"
        : item.code === "MN107-27"
          ? "حرارة ثلاجة العصائر 9 درجات مئوية"
          : undefined,
  }));
  return {
    schoolName: "متوسطة الأمير سلطان النموذجية",
    educationDepartment: "تعليم الرياض — مكتب الشمال",
    academicYear: "1448هـ",
    inspectionDate: "2026-10-05",
    hijriDate: "1448/04/12هـ",
    inspectorName: "أ. عبدالله بن محمد العتيبي",
    operatorName: "شركة الوجبة المدرسية للتغذية",
    operatorAcknowledged: true,
    principalName: "أ. فهد بن عبدالعزيز الدوسري",
    principalTitleAr: "مدير المدرسة",
    entries,
    consecutiveFailCount: 2,
    escalationStatus: "escalated_to_principal",
    linkedSafeLogRecordId: 4092,
    generalNotesAr: "تم تجميد البيع من الثلاجة المعيبة لحين الصيانة وإعادة الفحص الميداني.",
    anonymousAllergenRemindersAr: [
      "تنبيه سلامة غذائية مدرسي عام (بدون بيانات طلاب): تطبيق ضوابط منع المكسرات ومسببات التحسس الغذائي الشديد في المقصف.",
    ],
    verifyCode12: "CNT107XYZ234",
    verifyUrl: "https://sers.sa/verify?code=CNT107XYZ234",
    ...overrides,
  };
}

function sampleCommitteeMinuteInput(
  overrides: Partial<HealthCommitteeMinutePdfInput> = {},
): HealthCommitteeMinutePdfInput {
  return {
    schoolName: "متوسطة الأمير سلطان النموذجية",
    educationDepartment: "تعليم الرياض — مكتب الشمال",
    academicYear: "1448هـ",
    academicTerm: "الفصل الأول",
    minuteCode: "HCM-02",
    meetingNumber: 2,
    meetingDate: "2026-10-05",
    hijriDate: "1448/04/12هـ",
    status: "approved",
    healthCounselorName: "أ. عبدالله بن محمد العتيبي",
    principalName: "أ. فهد بن عبدالعزيز الدوسري",
    principalTitleAr: "مدير المدرسة",
    attendees: [
      { name: "أ. فهد بن عبدالعزيز الدوسري", roleAr: "مدير المدرسة (رئيس اللجنة)", attended: true },
      { name: "أ. عبدالله بن محمد العتيبي", roleAr: "الموجه الصحي (مقرر اللجنة)", attended: true },
      { name: "أ. خالد بن ناصر القحطاني", roleAr: "وكيل الشؤون الطلابية", attended: true },
      { name: "أ. ماجد بن سالم الحربي", roleAr: "معلم التربية البدنية", attended: true },
    ],
    verifyCode12: "HCM02ABC789D",
    verifyUrl: "https://sers.sa/verify?code=HCM02ABC789D",
    ...overrides,
  };
}

function sampleQrPosterInput(
  overrides: Partial<HealthQrPosterPdfInput> = {},
): HealthQrPosterPdfInput {
  return {
    schoolName: "متوسطة الأمير سلطان النموذجية",
    educationDepartment: "تعليم الرياض — مكتب الشمال",
    academicYear: "1448هـ",
    campaignType: "intake_16_conditions",
    qrUrl: "https://sers.sa/p/health-intake/demo-token-1448-r1",
    campaignCode: "HLT-QR-1448-01",
    targetGradesAr: "جميع صفوف المرحلة المتوسطة",
    expiresAt: "1448/05/01هـ",
    healthCounselorName: "أ. عبدالله بن محمد العتيبي",
    ...overrides,
  };
}

// ─── 1. Hermetic HTML Structure, Independent Header & PDPL Leak Guard Tests ──

describe("v8.1-S7 HEALTH-DOCS-PDF — HTML structure, SERS independence & PDPL guards", () => {
  it("builds KS-07 executive HTML with Diriyah Emerald/Gold school header, zero MoE branding, all 25 programs, 5 minutes, and 14 standards", () => {
    const html = buildElevenSecondHealthReportHtml(sampleElevenSecondReportInput());
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain('data-sers-theme="diriyah-emerald"');
    expect(html).not.toContain("وزارة التعليم");
    expect(html).not.toContain("المملكة العربية السعودية");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toMatch(/قائد\s*(ة)?\s*مدرسة|إبلاس|إي بلس/);

    for (const prog of JOINT_PLAN_1448H_PROGRAMS) {
      expect(html).toContain(prog.programCode);
    }
    for (const code of HEALTH_COMMITTEE_MINUTE_CODES) {
      expect(html).toContain(code);
    }
    for (const std of HEALTH_14_STANDARD_LINKS) {
      expect(html).toContain(std.standardCode);
    }
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("supports Arabic-Indic numeral mode (١٢٣ ⇄ 123) on KS-07 report", () => {
    const html = buildElevenSecondHealthReportHtml(
      sampleElevenSecondReportInput({ numeralMode: "arabic_indic" }),
    );
    expect(html).toContain("١٤٤٨هـ");
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("blocks ANY leaked student medical diagnosis across all 4 PDF builders (LOG-09, LOG-11)", () => {
    expect(() =>
      buildElevenSecondHealthReportHtml(
        sampleElevenSecondReportInput({
          executiveSummaryNotesAr: "الطالب أحمد مصاب بداء السكري ويستخدم الأنسولين.",
        }),
      ),
    ).toThrow(/PDPL_DIAGNOSIS_LEAK_BLOCKED/);

    expect(() =>
      buildCanteen107Html(
        sampleCanteen107Input({
          generalNotesAr: "ملاحظة: وجود طالب لديه حساسية فول سوداني وصدمة تأقية.",
        }),
      ),
    ).toThrow(/PDPL_DIAGNOSIS_LEAK_BLOCKED/);

    expect(() =>
      buildHealthCommitteeMinuteHtml(
        sampleCommitteeMinuteInput({
          decisions: ["متابعة حالة الطالب المصاب بالصرع والتشنجات في الفصل الثالث."],
        }),
      ),
    ).toThrow(/PDPL_DIAGNOSIS_LEAK_BLOCKED/);

    expect(() =>
      buildHealthQrPosterHtml(
        sampleQrPosterInput({
          campaignSubtitleAr: "استمارة حصر حالات الربو والسيلياك والهيموفيليا.",
        }),
      ),
    ).toThrow(/PDPL_DIAGNOSIS_LEAK_BLOCKED/);
  });

  it("supports all 5 official Health Committee Minute types (HCM-01..HCM-05) with zero diagnosis leaks", () => {
    for (const code of HEALTH_COMMITTEE_MINUTE_CODES) {
      const html = buildHealthCommitteeMinuteHtml(
        sampleCommitteeMinuteInput({ minuteCode: code }),
      );
      expect(html).toContain(`data-sers-health-doc="${code}"`);
      expect(html).toContain(`SERS-HLT-${code}`);
      expect(html).not.toContain("وزارة التعليم");
      expect(html).not.toMatch(/قائد\s*(ة)?\s*مدرسة|إبلاس|إي بلس/);
      expect(containsMedicalDiagnosisLeak(html)).toBe(false);
    }
  });

  it("builds Canteen م ن 107 HTML with SAFE-LOG escalation stamp, all 32 items, critical badges, and operator acknowledgement line", () => {
    const html = buildCanteen107Html(sampleCanteen107Input());
    expect(html).toContain('data-safe-log-escalated="true"');
    expect(html).toContain("SAFE-LOG-4092");
    expect(html).toContain('data-operator-ack="true"');
    expect(html).toContain("إقرار مشغل المقصف المدرسي");
    expect(html).toContain("بند حرج");
    expect(html).toContain("غير مطابق — حرج");
    for (const item of CANTEEN_MN107_CHECKLIST) {
      expect(html).toContain(item.code);
    }
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("builds printable QR poster HTML for both 16-condition intake and vaccination consent campaigns with inline SVG QR & PDPL badge", () => {
    const intakeHtml = buildHealthQrPosterHtml(sampleQrPosterInput());
    expect(intakeHtml).toContain('data-campaign-type="intake_16_conditions"');
    expect(intakeHtml).toContain('data-qr-svg="true"');
    expect(intakeHtml).toContain("<svg");
    expect(intakeHtml).toContain('data-pdpl-assurance="true"');
    expect(intakeHtml).toContain("AES-256-GCM");
    expect(containsMedicalDiagnosisLeak(intakeHtml)).toBe(false);

    const vacHtml = buildHealthQrPosterHtml(
      sampleQrPosterInput({
        campaignType: "vaccination_consent",
        vaccineNameAr: "التحصين المدرسي الموسمي المعتمد",
        qrUrl: "https://sers.sa/p/vaccination/vac-token-1448",
      }),
    );
    expect(vacHtml).toContain('data-campaign-type="vaccination_consent"');
    expect(vacHtml).toContain("التحصين المدرسي الموسمي المعتمد");
    expect(vacHtml).toContain("https://sers.sa/p/vaccination/vac-token-1448");
    expect(containsMedicalDiagnosisLeak(vacHtml)).toBe(false);
  });
});

// ─── 2. Real Puppeteer PDF Rendering, <11s KS-07 SLA, pdftotext PDPL & PNG Rasterization ──

describe("v8.1-S7 HEALTH-DOCS-PDF — real Puppeteer PDF rendering, <11s SLA, pdftotext & PNG verification", () => {
  beforeAll(async () => {
    await warmPdfRenderer();
  }, 30_000);

  afterAll(async () => {
    await closeBrowser();
  });

  it("renders KS-07 Executive Health Report PDF in < 11s, passes pdftotext zero-diagnosis check, and rasterizes crisp PNGs to /tmp/s7_health_preview/", async () => {
    const t0 = Date.now();
    const result = await renderElevenSecondHealthReportPdf(sampleElevenSecondReportInput());
    const totalMs = Date.now() - t0;

    expect(result.mimeType).toBe("application/pdf");
    expect(result.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(result.bytes).toBeGreaterThan(15_000);
    expect(result.elapsedMs).toBeLessThan(HEALTH_KS07_TARGET_MS);
    expect(totalMs).toBeLessThan(HEALTH_KS07_TARGET_MS);

    const pages = await getPdfPageCount(result.pdfBuffer);
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(pages).toBeLessThanOrEqual(5);

    const text = await extractPdfText(result.pdfBuffer);
    expect(text).toContain("SERS-HLT-KS07");
    expect(text).toContain("JP1448-01");
    expect(text).toContain("JP1448-25");
    expect(text).toContain("SA-HEALTH-PERF-14");
    expect(text).toContain("HCM-01");
    expect(text).toContain("HCM-05");
    expect(text).not.toMatch(/قائد\s*(ة)?\s*مدرسة|إبلاس|إي بلس/);

    // Strict LOG-09 / LOG-11 zero student diagnosis check on extracted PDF text
    expect(containsMedicalDiagnosisLeak(text)).toBe(false);
    for (const forbidden of [
      "الربو",
      "السكري",
      "الصرع",
      "فول سوداني",
      "الهيموفيليا",
      "السيلياك",
      "asthma",
      "diabetes",
      "epilepsy",
      "peanut",
    ]) {
      expect(text.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }

    const pngs = await rasterizePdfToPreviewPngs(result.pdfBuffer, "ks07-executive-report");
    expect(pngs.length).toBe(pages);
    for (const pngPath of pngs) {
      const stat = await fs.stat(pngPath);
      expect(stat.size).toBeGreaterThan(20_000);
    }
  }, 45_000);

  it("renders Canteen م ن 107 PDF with SAFE-LOG escalation stamp & passes pdftotext PDPL verification", async () => {
    const result = await renderCanteen107Pdf(sampleCanteen107Input());
    expect(result.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(result.bytes).toBeGreaterThan(10_000);

    const pages = await getPdfPageCount(result.pdfBuffer);
    expect(pages).toBeGreaterThanOrEqual(1);
    expect(pages).toBeLessThanOrEqual(4);

    const text = await extractPdfText(result.pdfBuffer);
    expect(text).toContain("SERS-HLT-MN107");
    expect(text).toContain("SAFE-LOG-4092");
    expect(text).toContain("MN107-01");
    expect(text).toContain("MN107-32");
    expect(containsMedicalDiagnosisLeak(text)).toBe(false);
  }, 45_000);

  it("renders Health Committee Minute PDF (HCM-02) with verify code & passes pdftotext PDPL verification", async () => {
    const result = await renderHealthCommitteeMinutePdf(sampleCommitteeMinuteInput());
    expect(result.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(result.bytes).toBeGreaterThan(10_000);

    const pages = await getPdfPageCount(result.pdfBuffer);
    expect(pages).toBeGreaterThanOrEqual(1);
    expect(pages).toBeLessThanOrEqual(2);

    const text = await extractPdfText(result.pdfBuffer);
    expect(text).toContain("SERS-HLT-HCM-02");
    expect(text).toContain("HCM0-2ABC-789D");
    expect(text).toContain("SA-HEALTH-PERF-13");
    expect(containsMedicalDiagnosisLeak(text)).toBe(false);
  }, 45_000);

  it("renders strictly 1-page Parent QR Poster PDF (both intake & vaccination), passes pdftotext PDPL check, and rasterizes crisp PNG to /tmp/s7_health_preview/", async () => {
    const intakeResult = await renderHealthQrPosterPdf(sampleQrPosterInput());
    expect(intakeResult.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(intakeResult.bytes).toBeGreaterThan(10_000);

    const intakePages = await getPdfPageCount(intakeResult.pdfBuffer);
    expect(intakePages).toBe(1);

    const intakeText = await extractPdfText(intakeResult.pdfBuffer);
    expect(intakeText).toContain("https://sers.sa/p/health-intake/demo-token-1448-r1");
    expect(intakeText).toContain("PDPL");
    expect(intakeText).toContain("AES-256");
    expect(containsMedicalDiagnosisLeak(intakeText)).toBe(false);

    const pngs = await rasterizePdfToPreviewPngs(intakeResult.pdfBuffer, "health-qr-poster");
    expect(pngs.length).toBe(1);
    const stat = await fs.stat(pngs[0]!);
    expect(stat.size).toBeGreaterThan(20_000);

    // Also render vaccination consent variant and verify strictly 1 page & 0 diagnosis leak
    const vacResult = await renderHealthQrPosterPdf(
      sampleQrPosterInput({
        campaignType: "vaccination_consent",
        vaccineNameAr: "حملة التحصين المدرسي للعام 1448هـ",
        qrUrl: "https://sers.sa/p/vaccination/vac-token-1448",
      }),
    );
    expect(await getPdfPageCount(vacResult.pdfBuffer)).toBe(1);
    const vacText = await extractPdfText(vacResult.pdfBuffer);
    expect(vacText).toContain("https://sers.sa/p/vaccination/vac-token-1448");
    expect(containsMedicalDiagnosisLeak(vacText)).toBe(false);
  }, 45_000);
});

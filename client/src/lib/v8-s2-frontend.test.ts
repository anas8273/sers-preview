import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  normalizeReportDraft,
  REPORT_SCHEMA_VERSION,
} from "@shared/report-projection";
import { REPORT_IDENTITY_TEXT_LIMIT } from "@shared/report-appearance";
import {
  buildEtecPlanReportPayloads,
  buildEtecReportDraftSaveInput,
} from "../components/EtecReportImporterCard";
import { resolveSharedPortfolioGateState } from "../pages/SharedPortfolio";
import { buildPortfolioCloudIntroduction } from "../pages/PortfolioBuilder";
import { parsePortfolioIntroduction } from "../pages/PublicOutput";
import {
  buildSmartCvReportDraftSaveInput,
  buildSmartCvReportFields,
  type CVData,
} from "../pages/SmartCV";
import {
  buildSchoolRadioReportDraftSaveInput,
  buildSchoolRadioReportFields,
  normalizeRadioArabicSearch,
} from "../pages/SchoolRadio";
import { validateWorkAssetLinkInput } from "../pages/WorkDetail";
import {
  computeReportEditorReadOnlyState,
  parseReportNumberField,
  serverFieldValues,
} from "../pages/WorkReportEditor";
import {
  ARABIC_MCQ_LABELS,
  calculateExamPointsSummary,
  EXAM_NAT_CAPACITY_PER_MINUTE,
  EXAM_NAT_INDICATOR_LABEL,
  findIncompleteExamQuestions,
  formatExamPointsAr,
  getArabicMcqLabel,
  parseExamPoints,
  type Question,
} from "../pages/ExamBuilder";
import {
  createSharedDeviceSessionState,
  evaluateSharedDeviceSession,
  formatSharedDeviceCountdown,
  SHARED_DEVICE_HARD_CAP_MS,
  SHARED_DEVICE_IDLE_MS,
  SHARED_DEVICE_WARNING_THRESHOLD_MS,
  touchSharedDeviceActivity,
} from "../components/SharedDeviceSessionBanner";

const readClient = (relPath: string) =>
  readFileSync(resolve(process.cwd(), "client/src", relPath), "utf8");

describe("v8.0-S2 Track D: EtecReportImporterCard 4-Plan Rich Draft Save", () => {
  it("builds 4 rich report payloads preserving operational, improvement, status, and followup content", () => {
    const mockResult = {
      overallLevel: "التقدم",
      domainSummary: [
        {
          domain: "التعليم والتعلم",
          level: "التقدم",
          strengths: ["توظيف التقويم البنائي"],
          gaps: ["ضعف مهارات القراءة الناقدة"],
        },
      ],
      operationalPlan: {
        title: "الخطة التشغيلية 1448هـ",
        strategicGoals: [
          {
            goal: "رفع نواتج التعلم في القراءة والرياضيات",
            domain: "نواتج التعلم",
            initiatives: [
              {
                name: "مبادرة القراءة اليومية",
                ownerRole: "وكيل الشؤون التعليمية",
                kpi: "تحسن 15% في الاختبار البعدي",
                quarter: "الفصل الأول",
              },
            ],
          },
        ],
      },
      improvementPlan: {
        title: "خطة التحسين المدرسي",
        priorityGaps: [
          {
            indicatorCode: "2-2-1-2",
            gap: "تباين نتائج نافس في الصف السادس",
            rootCause: "قلة التدريب على أسئلة التفكير العليا",
            actions: ["ورشة بناء أسئلة مهارات التفكير العليا", "اختبار تشخيصي قبلي وبعدي"],
            targetMetric: "رفع متوسط نافس إلى 78%",
            timeline: "6 أسابيع",
          },
        ],
      },
      schoolStatusReport: {
        title: "تقرير واقع المدرسة",
        executiveSummary: "أداء مستقر في الإدارة المدرسية مع حاجة لتسريع التحسين في نواتج التعلم.",
        keyStrengths: ["انضباط الحضور المدرسي", "تفعيل الشراكة الأسرية"],
        priorityRisks: ["تسرب الفاقد المهاري في الرياضيات"],
      },
      followupPlan: {
        title: "خطة المتابعة والتنفيذ",
        checkpoints: [
          {
            period: "الأسبوع الرابع",
            focusDomain: "نواتج التعلم",
            verificationEvidence: "تقرير تحليل نتائج الاختبار التشخيصي",
            responsibleRole: "مدير المدرسة",
          },
        ],
      },
    };

    const payloads = buildEtecPlanReportPayloads(mockResult, {
      schoolName: "متوسطة النور الأهلية",
      academicYear: "1448هـ",
    });

    expect(payloads).toHaveLength(4);
    expect(payloads.map(p => p.key)).toEqual(["operational", "improvement", "status", "followup"]);

    // Every plan carries rich domain content (not empty title stubs)
    expect(payloads[0]!.fields.summary).toContain("التقدم");
    expect(payloads[0]!.fields.objectives).toContain("رفع نواتج التعلم");
    expect(payloads[0]!.fields.implementation).toContain("مبادرة القراءة اليومية");
    expect(payloads[0]!.fields.impact).toContain("15%");

    expect(payloads[1]!.fields.implementation).toContain("2-2-1-2");
    expect(payloads[1]!.fields.implementation).toContain("ورشة بناء أسئلة مهارات التفكير العليا");
    expect(payloads[1]!.fields.impact).toContain("78%");

    expect(payloads[2]!.fields.summary).toContain("أداء مستقر في الإدارة المدرسية");
    expect(payloads[2]!.fields.results).toContain("انضباط الحضور المدرسي");
    expect(payloads[2]!.fields.recommendations).toContain("تسرب الفاقد المهاري");

    expect(payloads[3]!.fields.implementation).toContain("الأسبوع الرابع");
    expect(payloads[3]!.fields.impact).toContain("تقرير تحليل نتائج الاختبار التشخيصي");
  });

  it("persists all 4 plans via domain.reportDraft.save with school scope and non-duplicating retry", () => {
    const src = readClient("components/EtecReportImporterCard.tsx");
    expect(src).toContain("trpc.domain.reportDraft.save.useMutation");
    expect(src).toContain("trpc.domain.organization.listMine.useQuery");
    expect(src).toContain("إعادة محاولة حفظ الخطط المتبقية");
    expect(src).not.toContain('"مدرسة التميز النموذجية"');
  });
});

describe("v8.0-S2 Track D: SharedPortfolio Wrong-Password Retry & Print Fixes", () => {
  it("keeps the password gate active with Arabic error on wrong password and allows immediate retry", () => {
    // 1. Initial prompt before submitting any password
    const initial = resolveSharedPortfolioGateState({
      isLoading: false,
      timedOut: false,
      hasQueryError: false,
      hasSubmittedPassword: false,
      data: { requiresPassword: true, error: "رمز الوصول غير صحيح", portfolio: null },
    });
    expect(initial).toEqual({ view: "password", passwordErrorMessage: null });

    // 2. Wrong password submitted -> stays on password gate (NEVER fatal error!) with Arabic alert
    const wrongAttempt = resolveSharedPortfolioGateState({
      isLoading: false,
      timedOut: false,
      hasQueryError: false,
      hasSubmittedPassword: true,
      passwordDirtyAfterFailure: false,
      data: { requiresPassword: true, error: "رمز الوصول غير صحيح", portfolio: null },
    });
    expect(wrongAttempt.view).toBe("password");
    expect(wrongAttempt.passwordErrorMessage).toContain("رمز الوصول غير صحيح");

    // 3. User edits input to retry -> inline error clears while staying on password gate
    const editingRetry = resolveSharedPortfolioGateState({
      isLoading: false,
      timedOut: false,
      hasQueryError: false,
      hasSubmittedPassword: true,
      passwordDirtyAfterFailure: true,
      data: { requiresPassword: true, error: "رمز الوصول غير صحيح", portfolio: null },
    });
    expect(editingRetry).toEqual({ view: "password", passwordErrorMessage: null });

    // 4. Correct password submitted -> opens portfolio
    const unlocked = resolveSharedPortfolioGateState({
      isLoading: false,
      timedOut: false,
      hasQueryError: false,
      hasSubmittedPassword: true,
      data: { error: null, portfolio: { id: 1, jobTitle: "معلم" } },
    });
    expect(unlocked).toEqual({ view: "ready", passwordErrorMessage: null });

    // 5. Revoked / expired link -> shows neutral fatal error
    const revoked = resolveSharedPortfolioGateState({
      isLoading: false,
      timedOut: false,
      hasQueryError: false,
      hasSubmittedPassword: false,
      data: { error: "الرابط غير صالح", portfolio: null },
    });
    expect(revoked).toEqual({ view: "error", passwordErrorMessage: null });
  });

  it("eliminates blocking alert(), moves break-inside-avoid to individual cards, and preserves safe error boundaries", () => {
    const src = readClient("pages/SharedPortfolio.tsx");
    expect(src).not.toMatch(/\balert\s*\(/);
    expect(src).toContain('toast.success("تم نسخ رابط ملف الإنجاز بنجاح")');
    expect(src).not.toContain('key={`print-${criterionId}`} className="rounded-xl border border-gray-200 p-4 break-inside-avoid"');
    expect(src).toContain("break-inside-avoid print:break-inside-avoid");
    expect(src).not.toContain("{data.error}");
  });
});

describe("v8.0-S2 Track D: PortfolioBuilder & PublicOutput Introduction Preservation (P1-03)", () => {
  it("builds structured introduction honoring includeContactPii and parses it cleanly for /output/:token", () => {
    const samplePortfolio = {
      personalInfo: {
        fullName: "أمل عبدالله العتيبي",
        jobTitle: "معلمة لغة عربية",
        school: "ابتدائية المعرفة",
        department: "اللغة العربية",
        qualification: "بكالوريوس",
        experience: "8 سنوات",
        email: "amal@example.edu.sa",
        phone: "0500000000",
      },
      certificates: [
        { id: "c1", title: "استراتيجيات التعلم النشط", issuer: "المعهد الوطني", date: "1447هـ", hours: "20", type: "training" as const },
      ],
      achievements: [
        { id: "a1", title: "جائزة التميز التعليمي", description: "المركز الأول على مستوى الإدارة", date: "1447هـ", category: "award" as const },
      ],
      activities: [
        { id: "act1", title: "نادي القراءة المدرسي", description: "تفعيل أسبوعي", date: "1448هـ", type: "school" as const },
      ],
      goals: ["تطوير استراتيجيات التقويم التكويني"],
      notes: "تحسن ملحوظ في مهارات التعبير الكتابي لدى الطالبات.",
    };

    const withoutPii = buildPortfolioCloudIntroduction(samplePortfolio, false);
    expect(withoutPii).toContain("أمل عبدالله العتيبي");
    expect(withoutPii).toContain("استراتيجيات التعلم النشط");
    expect(withoutPii).toContain("جائزة التميز التعليمي");
    expect(withoutPii).toContain("تطوير استراتيجيات التقويم التكويني");
    expect(withoutPii).not.toContain("amal@example.edu.sa");
    expect(withoutPii).not.toContain("0500000000");

    const withPii = buildPortfolioCloudIntroduction(samplePortfolio, true);
    expect(withPii).toContain("amal@example.edu.sa");

    const sections = parsePortfolioIntroduction(withoutPii);
    expect(sections.map(s => s.heading)).toEqual([
      "الهوية والبيانات المهنية",
      "الدورات والشهادات",
      "الإنجازات والجوائز",
      "الأنشطة والمبادرات",
      "الأهداف المهنية",
      "الانعكاس المهني",
    ]);
  });

  it("renders portfolio introduction and item notes in PublicOutput and removes deprecated title in PortfolioBuilder", () => {
    const publicOutputSrc = readClient("pages/PublicOutput.tsx");
    expect(publicOutputSrc).toContain('data-testid="public-output-portfolio-introduction"');
    expect(publicOutputSrc).toContain('data-testid="public-output-item-note"');
    expect(publicOutputSrc).toContain("grantData?.portfolio?.introduction");

    const builderSrc = readClient("pages/PortfolioBuilder.tsx");
    expect(builderSrc).not.toContain("قائد مدرسة");
    expect(builderSrc).toContain("معلم / مشرف / مدير المدرسة");
    expect(builderSrc).toContain("generatedShareSupervisorMode");
  });
});

describe("v8.0-S2 Track D: SmartCV & SchoolRadio In-Place Cloud Sync & Draft Recovery (P1-06)", () => {
  it("serializes SmartCV and SchoolRadio data into rich cloud report fields and normalizes Arabic search", () => {
    const cv: CVData = {
      name: "سعد القحطاني",
      title: "معلم رياضيات",
      phone: "0555555555",
      email: "saad@example.com",
      city: "الرياض",
      summary: "خبرة عشر سنوات في تدريس المرحلة الثانوية وتطوير نواتج نافس.",
      experience: [
        { id: "e1", title: "معلم رياضيات", organization: "ثانوية اليمامة", period: "1440-1448هـ", description: "قيادة مجتمع التعلم المهني" },
      ],
      education: [
        { id: "ed1", title: "بكالوريوس رياضيات", organization: "جامعة الملك سعود", period: "1439هـ", description: "مرتبة الشرف الثانية" },
      ],
      skills: ["التحليل الإحصائي", "التقويم التكويني"],
      courses: [
        { id: "c1", title: "بناء الاختبارات التحصيلية", organization: "المعهد الوطني", period: "1447هـ", description: "15 ساعة تدريبية" },
      ],
      achievements: ["رفع متوسط نافس بنسبة 18%"],
    };
    const cvFields = buildSmartCvReportFields(cv);
    expect(cvFields.summary).toContain("سعد القحطاني");
    expect(cvFields.implementation).toContain("قيادة مجتمع التعلم المهني");
    expect(cvFields.objectives).toContain("مرتبة الشرف الثانية");
    expect(cvFields.results).toContain("18%");

    const radioFields = buildSchoolRadioReportFields({
      title: "إذاعة اليوم الوطني",
      date: "2026-09-23",
      radioTheme: "الوطن والانتماء",
      segments: [
        { id: "s1", type: "quran", title: "القرآن الكريم", content: "آيات كريمة عن شكر النعم", presenter: "الطالب فيصل" },
        { id: "s2", type: "wisdom", title: "حكمة اليوم", content: "حب الوطن عمل وإتقان", presenter: "الطالب عمر" },
      ],
    });
    expect(radioFields.summary).toContain("إذاعة اليوم الوطني");
    expect(radioFields.audience).toContain("الطالب فيصل");
    expect(radioFields.implementation).toContain("حب الوطن عمل وإتقان");

    expect(normalizeRadioArabicSearch("الإذاعة المدرسية")).toBe("الاذاعه المدرسيه");
    expect(normalizeRadioArabicSearch("الاذاعه")).toBe("الاذاعه");
  });

  it("tracks cloudWorkId in-place without silent error swallowing and provides retry UI", () => {
    const cvSrc = readClient("pages/SmartCV.tsx");
    expect(cvSrc).toContain("trpc.domain.work.update.useMutation");
    expect(cvSrc).toContain("trpc.domain.reportDraft.save.useMutation");
    expect(cvSrc).toContain("إعادة محاولة الحفظ السحابي");
    expect(cvSrc).not.toContain("Local encrypted vault already saved");

    const radioSrc = readClient("pages/SchoolRadio.tsx");
    expect(radioSrc).toContain("trpc.domain.work.update.useMutation");
    expect(radioSrc).toContain("trpc.domain.reportDraft.save.useMutation");
    expect(radioSrc).toContain("إعادة محاولة الحفظ السحابي");
    expect(radioSrc).toContain("استعادة المسودة");
    expect(radioSrc).not.toContain("Local copy is already persisted durably");
  });
});

describe("v8.0-S2 Track D: WorkDetail Caption (P1-17) & WorkReportEditor Decimals/Read-Only (P1-18)", () => {
  it("requires non-empty caption for execution_proof while keeping supporting_material optional", () => {
    const missingProofCaption = validateWorkAssetLinkInput({
      assetId: 12,
      role: "execution_proof",
      caption: "   ",
    });
    expect(missingProofCaption.valid).toBe(false);
    expect(missingProofCaption.captionError).toContain("وصفًا");

    const validProof = validateWorkAssetLinkInput({
      assetId: 12,
      role: "execution_proof",
      caption: "توثيق حضور الطلاب لورشة القراءة بتاريخ 1448/03/10هـ",
    });
    expect(validProof.valid).toBe(true);
    expect(validProof.captionError).toBeNull();
    expect(validProof.normalizedCaption).toContain("توثيق حضور الطلاب");

    const supportingNoCaption = validateWorkAssetLinkInput({
      assetId: 12,
      role: "supporting_material",
      caption: "",
    });
    expect(supportingNoCaption.valid).toBe(true);
    expect(supportingNoCaption.captionError).toBeNull();
  });

  it("preserves decimal report numbers (87.5, 92.25, Arabic-Indic ٨٧٫٥) and rejects malformed text", () => {
    expect(parseReportNumberField("87.5")).toBe(87.5);
    expect(parseReportNumberField("92.25")).toBe(92.25);
    expect(parseReportNumberField("4.75")).toBe(4.75);
    expect(parseReportNumberField("٨٧٫٥")).toBe(87.5);
    expect(parseReportNumberField("0")).toBe(0);
    expect(parseReportNumberField("87.5abc")).toBeUndefined();
    expect(parseReportNumberField("")).toBeUndefined();

    const serialized = serverFieldValues(
      {
        templateId: "custom",
        schemaVersion: 2,
        fieldDefinitions: [
          { key: "masteryRate", label: "نسبة الإتقان", type: "number" },
          { key: "avgScore", label: "المتوسط", type: "number" },
        ],
      },
      { masteryRate: "87.5", avgScore: "92.25" },
    );
    expect(serialized).toEqual({ masteryRate: 87.5, avgScore: 92.25 });
  });

  it("locks archived and read-only reports and disables autosave cleanly", () => {
    const archived = computeReportEditorReadOnlyState({ status: "archived", viewerCanWrite: true });
    expect(archived.isArchived).toBe(true);
    expect(archived.isLocked).toBe(true);
    expect(archived.lockReasonAr).toContain("مؤرشف");

    const readOnly = computeReportEditorReadOnlyState({ status: "draft", viewerCanWrite: false });
    expect(readOnly.isReadOnlyPermission).toBe(true);
    expect(readOnly.isLocked).toBe(true);
    expect(readOnly.lockReasonAr).toContain("القراءة فقط");

    const writable = computeReportEditorReadOnlyState({ status: "draft", viewerCanWrite: true });
    expect(writable.isLocked).toBe(false);
    expect(writable.lockReasonAr).toBeNull();

    const editorSrc = readClient("pages/WorkReportEditor.tsx");
    expect(editorSrc).toContain('step="any"');
    expect(editorSrc).toContain('inputMode="decimal"');
    expect(editorSrc).toContain('if (saveState !== "dirty" || assignmentBlocked) return;');
    expect(editorSrc).not.toContain("وWord");
    expect(editorSrc).not.toContain("ReportDocumentModel");
    expect(editorSrc).not.toContain("ليست parity");
  });
});

describe("v8.0-S2 Track D: ExamBuilder Arabic MCQ Labels, Decimals, NAT 100/د & Unanswered Guard", () => {
  it("renders true Arabic MCQ letters أ ب ج د instead of broken charCode 1571+i (أ ؤ إ ئ)", () => {
    expect([0, 1, 2, 3].map(getArabicMcqLabel)).toEqual(["أ", "ب", "ج", "د"]);
    expect(ARABIC_MCQ_LABELS.slice(0, 4)).toEqual(["أ", "ب", "ج", "د"]);
    expect(getArabicMcqLabel(1)).not.toBe("ؤ");
    expect(getArabicMcqLabel(2)).not.toBe("إ");
    expect(getArabicMcqLabel(3)).not.toBe("ئ");

    const src = readClient("pages/ExamBuilder.tsx");
    expect(src).not.toContain("String.fromCharCode(1571");
    expect(src).toContain("EXAM_NAT_INDICATOR_LABEL");
    expect(EXAM_NAT_CAPACITY_PER_MINUTE).toBe(100);
    expect(EXAM_NAT_INDICATOR_LABEL).toContain("100/د");
  });

  it("supports decimal grades and splits objective vs essay totals accurately", () => {
    expect(parseExamPoints("0.5")).toBe(0.5);
    expect(parseExamPoints("1.25")).toBe(1.25);
    expect(parseExamPoints("٢٫٥")).toBe(2.5);
    expect(parseExamPoints("0", 1)).toBe(1);
    expect(parseExamPoints("-3", 1)).toBe(1);
    expect(formatExamPointsAr(0.5)).toBe("0.5 درجة");
    expect(formatExamPointsAr(1)).toBe("درجة واحدة");
    expect(formatExamPointsAr(2)).toBe("درجتان");

    const summary = calculateExamPointsSummary([
      { type: "multiple-choice", points: 0.5 },
      { type: "true-false", points: 0.25 },
      { type: "fill-blank", points: 1.25 },
      { type: "essay", points: 2.5 },
    ]);
    expect(summary).toEqual({
      totalPoints: 4.5,
      objectivePoints: 2,
      essayPoints: 2.5,
      objectiveCount: 3,
      essayCount: 1,
    });
  });

  it("flags unanswered or incomplete questions before export/print/online publish", () => {
    const incompleteQuestions: Question[] = [
      {
        id: "q1",
        type: "multiple-choice",
        text: "ما ناتج 3 × 4؟",
        points: 1,
        options: ["10", "12", "14", "16"],
        correctIndex: 1,
      },
      {
        id: "q2",
        type: "multiple-choice",
        text: "سؤال بلا خيار صحيح معبأ",
        points: 0.5,
        options: ["أول", "", "", ""],
        correctIndex: 1,
      },
      {
        id: "q3",
        type: "true-false",
        text: "الأرض كروية",
        points: 0.5,
        correctAnswer: undefined,
      },
      {
        id: "q4",
        type: "essay",
        text: "اشرح دورة الماء في الطبيعة",
        points: 2.5,
        correctAnswer: "",
      },
    ];

    const review = findIncompleteExamQuestions(incompleteQuestions);
    expect(review.hasWarnings).toBe(true);
    expect(review.unansweredCount).toBe(3);
    expect(review.objectiveUnansweredCount).toBe(2);
    expect(review.essayWithoutModelCount).toBe(1);
    expect(review.incompleteItems.map(i => i.questionNumber)).toEqual([2, 3, 4]);

    const completeReview = findIncompleteExamQuestions([
      incompleteQuestions[0]!,
      { id: "q-ok", type: "essay", text: "علل ما يلي", points: 1.5, correctAnswer: "لأن الحرارة تزيد التبخر" },
    ]);
    expect(completeReview.hasWarnings).toBe(false);
    expect(completeReview.unansweredCount).toBe(0);
  });
});

describe("v8.0-S2 Track D: SharedDeviceSessionBanner (15m Idle / 2h Hard Cap) & SEC-SECRET-01 Cleanup", () => {
  it("enforces 15-minute idle lock and 2-hour hard cap that activity cannot extend", () => {
    expect(SHARED_DEVICE_IDLE_MS).toBe(15 * 60 * 1000);
    expect(SHARED_DEVICE_HARD_CAP_MS).toBe(2 * 60 * 60 * 1000);

    const t0 = 1_700_000_000_000;
    const state = createSharedDeviceSessionState(42, t0);

    // Fresh session
    const evalStart = evaluateSharedDeviceSession(state, t0 + 60_000);
    expect(evalStart.enabled).toBe(true);
    expect(evalStart.expired).toBe(false);
    expect(evalStart.warningActive).toBe(false);
    expect(evalStart.idleRemainingMs).toBe(14 * 60 * 1000);

    // Warning activates at <= 2 minutes remaining
    const evalWarn = evaluateSharedDeviceSession(
      state,
      t0 + SHARED_DEVICE_IDLE_MS - SHARED_DEVICE_WARNING_THRESHOLD_MS + 1000,
    );
    expect(evalWarn.expired).toBe(false);
    expect(evalWarn.warningActive).toBe(true);

    // Idle timeout at 15 minutes
    const evalIdleExpired = evaluateSharedDeviceSession(state, t0 + SHARED_DEVICE_IDLE_MS);
    expect(evalIdleExpired.expired).toBe(true);
    expect(evalIdleExpired.reason).toBe("idle_timeout");

    // Activity resets idle timer ONLY, NEVER extends 2-hour hard cap!
    const nearHardCap = t0 + SHARED_DEVICE_HARD_CAP_MS - 60_000;
    const touched = touchSharedDeviceActivity(state, nearHardCap);
    expect(touched.startedAtMs).toBe(t0);
    expect(touched.lastActivityAtMs).toBe(nearHardCap);

    const evalBeforeCap = evaluateSharedDeviceSession(touched, nearHardCap + 30_000);
    expect(evalBeforeCap.expired).toBe(false);
    expect(evalBeforeCap.warningActive).toBe(true);
    expect(evalBeforeCap.hardCapRemainingMs).toBe(30_000);

    const evalAtHardCap = evaluateSharedDeviceSession(touched, t0 + SHARED_DEVICE_HARD_CAP_MS);
    expect(evalAtHardCap.expired).toBe(true);
    expect(evalAtHardCap.reason).toBe("hard_cap");

    expect(formatSharedDeviceCountdown(90_000)).toBe("01:30");
    expect(formatSharedDeviceCountdown(2 * 60 * 60 * 1000)).toBe("02:00:00");
  });

  it("uses sessionStorage exclusively in SharedDeviceSessionBanner, wires AccountHub cleanly, and removes SECRET_KIT_KEY_1448", () => {
    const bannerSrc = readClient("components/SharedDeviceSessionBanner.tsx");
    expect(bannerSrc).toContain("window.sessionStorage");
    expect(bannerSrc).not.toContain("window.localStorage");
    expect(bannerSrc).toContain("trpc.auth.revokeAllSessions.useMutation");
    expect(bannerSrc).toContain("queryClient.clear()");
    expect(bannerSrc).toContain("تسجيل الخروج من جميع الأجهزة");
    expect(bannerSrc).not.toContain("window.confirm");

    const accountSrc = readClient("pages/AccountHub.tsx");
    expect(accountSrc).toContain("<SharedDeviceSessionBanner");
    expect(accountSrc).not.toContain("window.confirm(");
    expect(accountSrc).not.toContain("durable");

    const supportSrc = readClient("pages/Modules/SupportModulesPage.tsx");
    expect(supportSrc).not.toContain("SECRET_KIT_KEY_1448");
  });
});

describe("v8.0-S2 Track D: Blocker 6 Schema v2 Contract Validation Against Real shared/report-projection", () => {
  it("validates EtecReportImporterCard, SmartCV, and SchoolRadio reportDraft.save payloads with real normalizeReportDraft()", () => {
    // 1. ETEC 4-plan payload with overlong school name (>120 chars) -> clamped to REPORT_IDENTITY_TEXT_LIMIT & passes normalizeReportDraft
    const overlongSchool = "مدرسة ".repeat(35);
    const etecInput = buildEtecReportDraftSaveInput({
      workItemId: 101,
      expectedRevision: 0,
      fields: {
        summary: "ملخص الخطة التشغيلية 1448هـ",
        objectives: "رفع نواتج التعلم",
        implementation: "تطبيق خطة القراءة اليومية",
      },
      schoolName: overlongSchool,
    });
    expect(etecInput.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
    expect(etecInput.templateVersionId).toBe("custom@1");
    expect(etecInput.fieldDefinitions.length).toBeGreaterThan(0);
    expect(etecInput.reportIdentity?.schoolName?.length).toBeLessThanOrEqual(REPORT_IDENTITY_TEXT_LIMIT);
    const normalizedEtec = normalizeReportDraft(etecInput, { allowLegacy: false });
    expect(normalizedEtec.schemaVersion).toBe(2);
    expect(normalizedEtec.templateVersionId).toBe("custom@1");
    expect(normalizedEtec.fields.summary).toContain("الخطة التشغيلية");

    // 2. SmartCV payload (fresh + non-report font fallback + preserved contract on update)
    const sampleCv: CVData = {
      name: "نورة السبيعي",
      title: "معلمة علوم",
      phone: "0501234567",
      email: "noura@example.edu.sa",
      city: "جدة",
      summary: "خبرة 7 سنوات في تدريس العلوم وتنفيذ المختبرات الافتراضية.",
      experience: [{ id: "e1", title: "معلمة علوم", organization: "متوسطة جدة", period: "1441-1448هـ", description: "تصميم تجارب علمية" }],
      education: [{ id: "ed1", title: "بكالوريوس أحياء", organization: "جامعة الملك عبدالعزيز", period: "1440هـ", description: "ممتاز" }],
      skills: ["التعلم النشط", "التقويم البنائي"],
      courses: [],
      achievements: ["المركز الأول في الأولمبياد العلمي"],
    };
    const cvInput = buildSmartCvReportDraftSaveInput({
      workItemId: 202,
      expectedRevision: 0,
      data: sampleCv,
      fontFamily: "Comic Sans MS", // unsupported font must fall back cleanly to Cairo!
    });
    expect(cvInput.templateVersionId).toBe("custom@1");
    expect(cvInput.fieldDefinitions.length).toBeGreaterThan(0);
    const normalizedCv = normalizeReportDraft(cvInput, { allowLegacy: false });
    expect(normalizedCv.schemaVersion).toBe(2);
    expect(normalizedCv.fontFamily).toBe("Cairo");
    expect(normalizedCv.fields.summary).toContain("نورة السبيعي");

    const cvKufi = normalizeReportDraft(
      buildSmartCvReportDraftSaveInput({
        workItemId: 202,
        expectedRevision: 1,
        data: sampleCv,
        fontFamily: "Noto Kufi Arabic",
      }),
      { allowLegacy: false },
    );
    expect(cvKufi.fontFamily).toBe("Noto Kufi Arabic");

    // 3. SchoolRadio payload (fresh + preserved frozen contract on update)
    const radioInput = buildSchoolRadioReportDraftSaveInput({
      workItemId: 303,
      expectedRevision: 2,
      program: {
        title: "إذاعة القراءة والمعرفة",
        date: "2026-10-01",
        radioTheme: "العلم والمعرفة",
        fontFamily: "Tajawal",
        segments: [
          { id: "s1", type: "quran", title: "القرآن الكريم", content: "آيات كريمة في فضل العلم", presenter: "خالد" },
        ],
      },
      existingDraft: {
        templateId: "custom",
        templateVersionId: "custom@1",
        themeId: "formal",
        fontFamily: "Tajawal",
        fieldDefinitions: [
          { key: "summary", label: "ملخص", type: "textarea" },
          { key: "implementation", label: "الفقرات", type: "textarea" },
        ],
      },
    });
    expect(radioInput.templateVersionId).toBe("custom@1");
    expect(radioInput.themeId).toBe("formal");
    expect(Object.keys(radioInput.fields)).toEqual(["summary", "implementation"]);
    const normalizedRadio = normalizeReportDraft(radioInput, { allowLegacy: false });
    expect(normalizedRadio.schemaVersion).toBe(2);
    expect(normalizedRadio.templateVersionId).toBe("custom@1");
    expect(normalizedRadio.fields.implementation).toContain("آيات كريمة");
  });
});

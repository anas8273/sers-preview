import {
  buildAggregateGradeSummary,
  type AggregateGradeSummary,
  type GradeRowAttendanceStatus,
  type ValidatedGradeSetResult,
} from "./m7a-diagnostics-contracts";

export const SMALL_GROUP_REDACTION_THRESHOLD = 5;

export type GradeReportPrivacyMode = "aggregate" | "internal_named";

export type GradeDistributionBin = {
  key: "excellent" | "veryGood" | "good" | "acceptable" | "needsSupport";
  label: string;
  rangeLabel: string;
  count: number;
  percentDisplay: string;
  color: string;
};

export type GradeSummaryCardItem = {
  key: "total" | "avg" | "highest" | "lowest" | "passRate";
  label: string;
  value: string;
  rawValue: number | null;
  redacted: boolean;
  color: string;
};

export type RedactedGradeXlsxPayload = {
  columns: Array<{ header: string; key: string; width: number }>;
  rows: Array<Record<string, string | number>>;
  containsStudentNames: boolean;
  smallGroupRedacted: boolean;
};

export type RedactedGradeReportView = {
  privacyMode: GradeReportPrivacyMode;
  containsStudentNames: boolean;
  smallGroupRedacted: boolean;
  privacyNoticeAr: string;
  gradedCount: number;
  absentCount: number;
  exemptCount: number;
  excludedCount: number;
  maxScore: number;
  averageExact: number;
  averageDisplay: string;
  averagePercentDisplay: string;
  passRateDisplay: string;
  highest: number | null;
  lowest: number | null;
  cards: GradeSummaryCardItem[];
  chart: {
    visible: boolean;
    suppressionReasonAr: string | null;
    bins: GradeDistributionBin[] | null;
  };
  table: {
    mode: "aggregate_redacted" | "aggregate_bins" | "internal_named";
    suppressedMessageAr: string | null;
    bins: GradeDistributionBin[] | null;
  };
  xlsxExport: RedactedGradeXlsxPayload;
  cloudSummaryText: string;
  aggregateSummary: AggregateGradeSummary;
};

export interface GradeRedactionContext {
  subject?: string;
  grade?: string;
  section?: string;
  internalRows?: ReadonlyArray<{
    name: string;
    score: number | null;
    status?: GradeRowAttendanceStatus;
  }>;
}

const REDACTED_VALUE_LABEL = "محجوب (< 5)";

/**
 * Single authoritative data-layer redaction policy for GradeAnalysis (F03 / A31 / B4).
 * Applies small-group suppression (< 5 scored learners) to the DATA BEFORE rendering
 * cards, charts, tables, print, PDF, Excel, cloud summary, and recipient exports.
 */
export function buildRedactedGradeReportView(
  validation: ValidatedGradeSetResult,
  mode: GradeReportPrivacyMode,
  context?: GradeRedactionContext,
): RedactedGradeReportView | null {
  if (!validation.valid || !validation.stats) return null;
  const aggregateSummary = buildAggregateGradeSummary(validation);
  if (!aggregateSummary) return null;

  const s = validation.stats;
  const isAggregate = mode === "aggregate";
  const smallGroupRedacted = isAggregate && aggregateSummary.smallGroupPrivacyGuarded;

  const avgDisplay = s.average.toFixed(1);
  const avgPctDisplay = s.averagePercent.toFixed(1);
  const passRateDisplay = s.passRate.toFixed(1);

  const visibleHighest = smallGroupRedacted ? null : s.highest;
  const visibleLowest = smallGroupRedacted ? null : s.lowest;

  const privacyNoticeAr = isAggregate
    ? aggregateSummary.privacyNoticeAr
    : "تنبيه خصوصية: هذا العرض يحتوي على أسماء طلاب وهو مخصص للاستخدام المدرسي الداخلي المصرح به فقط، ولا يُشارك خارجيًا.";

  const cards: GradeSummaryCardItem[] = [
    {
      key: "total",
      label: "عدد الطلاب المرصودين",
      value: String(s.total),
      rawValue: s.total,
      redacted: false,
      color: "#0e4d3a",
    },
    {
      key: "avg",
      label: "المتوسط",
      value: `${avgDisplay} (${avgPctDisplay}%)`,
      rawValue: s.average,
      redacted: false,
      color: "#1a5f3f",
    },
    {
      key: "highest",
      label: "أعلى درجة",
      value: smallGroupRedacted ? REDACTED_VALUE_LABEL : String(s.highest),
      rawValue: visibleHighest,
      redacted: smallGroupRedacted,
      color: "#059669",
    },
    {
      key: "lowest",
      label: "أدنى درجة",
      value: smallGroupRedacted ? REDACTED_VALUE_LABEL : String(s.lowest),
      rawValue: visibleLowest,
      redacted: smallGroupRedacted,
      color: "#dc2626",
    },
    {
      key: "passRate",
      label: "نسبة النجاح",
      value: `${passRateDisplay}%`,
      rawValue: s.passRate,
      redacted: false,
      color: "#2d7a4a",
    },
  ];

  const fullBins: GradeDistributionBin[] = [
    {
      key: "excellent",
      label: "ممتاز",
      rangeLabel: "ممتاز (90% فأعلى)",
      count: s.distribution.excellent,
      percentDisplay: s.total > 0 ? `${((s.distribution.excellent / s.total) * 100).toFixed(1)}%` : "0%",
      color: "#059669",
    },
    {
      key: "veryGood",
      label: "جيد جداً",
      rangeLabel: "جيد جداً (80% – 89%)",
      count: s.distribution.veryGood,
      percentDisplay: s.total > 0 ? `${((s.distribution.veryGood / s.total) * 100).toFixed(1)}%` : "0%",
      color: "#1a5f3f",
    },
    {
      key: "good",
      label: "جيد",
      rangeLabel: "جيد (70% – 79%)",
      count: s.distribution.good,
      percentDisplay: s.total > 0 ? `${((s.distribution.good / s.total) * 100).toFixed(1)}%` : "0%",
      color: "#d97706",
    },
    {
      key: "acceptable",
      label: "مقبول",
      rangeLabel: "مقبول (60% – 69%)",
      count: s.distribution.acceptable,
      percentDisplay: s.total > 0 ? `${((s.distribution.acceptable / s.total) * 100).toFixed(1)}%` : "0%",
      color: "#ea580c",
    },
    {
      key: "needsSupport",
      label: "بحاجة دعم",
      rangeLabel: "بحاجة دعم (< 60%)",
      count: s.distribution.needsSupport,
      percentDisplay: s.total > 0 ? `${((s.distribution.needsSupport / s.total) * 100).toFixed(1)}%` : "0%",
      color: "#dc2626",
    },
  ];

  const suppressedMessageAr = smallGroupRedacted
    ? `تم إخفاء توزيع الفئات التفصيلي والقيم الطرفية (أعلى/أدنى درجة) لحماية خصوصية المجموعة الصغيرة (عدد المرصودين: ${s.total} · الغائبون: ${s.absentCount} · المعفون: ${s.exemptCount}).`
    : null;

  const chart = smallGroupRedacted
    ? {
        visible: false,
        suppressionReasonAr: suppressedMessageAr,
        bins: null,
      }
    : {
        visible: true,
        suppressionReasonAr: null,
        bins: fullBins,
      };

  const table = isAggregate
    ? smallGroupRedacted
      ? {
          mode: "aggregate_redacted" as const,
          suppressedMessageAr,
          bins: null,
        }
      : {
          mode: "aggregate_bins" as const,
          suppressedMessageAr: null,
          bins: fullBins,
        }
    : {
        mode: "internal_named" as const,
        suppressedMessageAr: null,
        bins: fullBins,
      };

  // Build Excel payload obeying the exact same redaction policy
  let xlsxExport: RedactedGradeXlsxPayload;
  if (isAggregate) {
    const summaryRows: Array<Record<string, string | number>> = [
      { metric: "عدد الطلاب المرصودين", value: s.total, notes: `من الدرجة العظمى ${validation.maxScore}` },
      { metric: "عدد الغائبين", value: s.absentCount, notes: "مستبعدون من المقام" },
      { metric: "عدد المعفين", value: s.exemptCount, notes: "مستبعدون من المقام" },
      { metric: "المتوسط الحسابي", value: `${avgDisplay} (${avgPctDisplay}%)`, notes: `الدقيق قبل التقريب: ${s.average}` },
      { metric: "نسبة النجاح", value: `${passRateDisplay}%`, notes: "وفق حد الإتقان 60% قبل التقريب" },
    ];
    if (smallGroupRedacted) {
      summaryRows.push({
        metric: "أعلى / أدنى درجة وتوزيع الفئات",
        value: REDACTED_VALUE_LABEL,
        notes: aggregateSummary.privacyNoticeAr,
      });
    } else {
      summaryRows.push(
        { metric: "أعلى درجة", value: s.highest, notes: "" },
        { metric: "أدنى درجة", value: s.lowest, notes: "" },
        ...fullBins.map(b => ({
          metric: `فئة: ${b.rangeLabel}`,
          value: b.count,
          notes: b.percentDisplay,
        })),
      );
    }
    xlsxExport = {
      columns: [
        { header: "المؤشر الإحصائي", key: "metric", width: 32 },
        { header: "القيمة", key: "value", width: 20 },
        { header: "ملاحظات", key: "notes", width: 44 },
      ],
      rows: summaryRows,
      containsStudentNames: false,
      smallGroupRedacted,
    };
  } else {
    const namedRows = (context?.internalRows ?? []).map((r, idx) => ({
      studentCode: r.name.trim() || `طالب-${idx + 1}`,
      score: r.status === "absent" ? "غائب" : r.status === "exempt" ? "معفى" : (r.score ?? ""),
    }));
    xlsxExport = {
      columns: [
        { header: "الطالب (كشف داخلي)", key: "studentCode", width: 28 },
        { header: "الدرجة", key: "score", width: 16 },
      ],
      rows: namedRows,
      containsStudentNames: true,
      smallGroupRedacted: false,
    };
  }

  // Cloud summary text is ALWAYS aggregate-safe and obeys small-group redaction
  const cloudLines = [
    `تحليل إحصائي مجمّع (دون أسماء طلاب لحماية الخصوصية)`,
    context?.subject?.trim() ? `المادة: ${context.subject.trim()}` : "",
    context?.grade?.trim()
      ? `الصف: ${context.grade.trim()}${context?.section?.trim() ? ` (${context.section.trim()})` : ""}`
      : "",
    `العدد الكلي المرصود: ${s.total} طالب/ـة من الدرجة العظمى ${validation.maxScore} (غائب: ${s.absentCount} · معفى: ${s.exemptCount})`,
    `المتوسط الحسابي: ${avgDisplay} (${avgPctDisplay}%) | نسبة النجاح: ${passRateDisplay}%`,
    aggregateSummary.smallGroupPrivacyGuarded
      ? aggregateSummary.privacyNoticeAr
      : `أعلى درجة: ${s.highest} | أدنى درجة: ${s.lowest}`,
    aggregateSummary.smallGroupPrivacyGuarded
      ? ""
      : `التوزيع: ممتاز (${s.distribution.excellent}) · جيد جداً (${s.distribution.veryGood}) · جيد (${s.distribution.good}) · مقبول (${s.distribution.acceptable}) · بحاجة دعم (${s.distribution.needsSupport})`,
  ].filter(Boolean);

  return {
    privacyMode: mode,
    containsStudentNames: !isAggregate,
    smallGroupRedacted,
    privacyNoticeAr,
    gradedCount: s.total,
    absentCount: s.absentCount,
    exemptCount: s.exemptCount,
    excludedCount: s.excludedCount,
    maxScore: validation.maxScore,
    averageExact: s.average,
    averageDisplay: avgDisplay,
    averagePercentDisplay: avgPctDisplay,
    passRateDisplay,
    highest: visibleHighest,
    lowest: visibleLowest,
    cards,
    chart,
    table,
    xlsxExport,
    cloudSummaryText: cloudLines.join("\n"),
    aggregateSummary,
  };
}

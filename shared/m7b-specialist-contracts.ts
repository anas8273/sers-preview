export class SpecialistValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpecialistValidationError";
  }
}

export class SpecialistConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpecialistConflictError";
  }
}

// ===========================================================================
// 1. BEH-CASE — 1447H Behavior & Attendance Classification Rules
// ===========================================================================

export const BEHAVIOR_RULE_BOOK_1447 = "1447" as const;

export function evaluateBehaviorCase1447(input: {
  ruleBook?: string | null;
  incidentType?: string | null;
  absenceType?: string | null;
  classification?: string | null;
}) {
  const ruleBook = input.ruleBook?.trim() || BEHAVIOR_RULE_BOOK_1447;
  const incidentType = input.incidentType?.trim() || "behavior_note";
  const absenceType = input.absenceType?.trim() || null;
  const classification = input.classification?.trim() || null;

  const isUnclassified =
    incidentType === "absence_unclassified" ||
    absenceType === "unclassified" ||
    classification === "unclassified";

  const disciplineActionBlocked = isUnclassified;
  const status = disciplineActionBlocked
    ? "awaiting_absence_classification"
    : "open_documented";

  return {
    ruleBook,
    incidentType,
    absenceType,
    classification,
    disciplineActionBlocked,
    status,
    blockReasonAr: disciplineActionBlocked
      ? "قواعد السلوك والمواظبة 1447هـ: يُحظر تطبيق إجراء تأديبي قبل تصنيف الغياب (بعذر/بدون عذر)"
      : null,
  };
}

export function buildBehaviorEventDedupeKey(
  recordId: number,
  eventType: string,
  explicitKey?: string | null,
): string {
  const trimmed = explicitKey?.trim();
  if (trimmed) return trimmed;
  return `beh:${recordId}:${eventType.trim()}`;
}

export function assertCanApplyBehaviorAction(
  currentPayload: Record<string, unknown>,
  eventType: string,
  classification?: string | null,
) {
  const normalizedType = eventType.trim();
  const isBlocked = currentPayload.disciplineActionBlocked === true;
  if (normalizedType === "discipline_action" && isBlocked) {
    const resolved = classification?.trim();
    if (resolved !== "excused" && resolved !== "unexcused") {
      throw new SpecialistConflictError(
        "قواعد 1447هـ: لا يمكن تنفيذ إجراء تأديبي على غياب غير مصنف؛ صنّف الغياب أولاً (بعذر أو بدون عذر)",
      );
    }
  }
}

export function computeBehaviorAggregateSummary(
  records: ReadonlyArray<{
    moduleCode: string;
    studentAliasCode: string;
  }>,
) {
  const behCases = records.filter(r => r.moduleCode === "BEH-CASE");
  const distinctStudents = new Set(
    behCases.map(r => r.studentAliasCode.trim()).filter(Boolean),
  );
  return {
    incidentsCount: behCases.length,
    uniqueStudentsCount: distinctStudents.size,
  };
}

// ===========================================================================
// 2. OBS-CHILD — 3-State Kindergarten Observation & Single-Child Summary
// ===========================================================================

export const OBS_CHILD_INPUT_STATES = [
  "achieved",
  "observed",
  "not_shown",
  "in_progress",
  "no_opportunity",
] as const;

export type ObsChildInputState = (typeof OBS_CHILD_INPUT_STATES)[number];
export type ObsChildCanonicalState = "observed" | "not_shown" | "no_opportunity";

export function normalizeChildObservationState(
  state: string,
): ObsChildCanonicalState {
  const trimmed = state.trim().toLowerCase();
  if (trimmed === "achieved" || trimmed === "observed") return "observed";
  if (trimmed === "not_shown" || trimmed === "in_progress") return "not_shown";
  if (trimmed === "no_opportunity") return "no_opportunity";
  throw new SpecialistValidationError(
    `حالة ملاحظة الطفل غير معتمدة: ${state}`,
  );
}

export type ChildObservationIndicatorInput = {
  code?: string;
  title?: string;
  domain?: string;
  state: string;
  note?: string;
};

export type NormalizedChildIndicator = {
  code: string;
  title: string;
  domain?: string;
  state: ObsChildCanonicalState;
  rawState: string;
};

export function computeChildObservationProgress(
  indicators: readonly ChildObservationIndicatorInput[],
) {
  const normalized: NormalizedChildIndicator[] = indicators.map((ind, idx) => ({
    code: ind.code?.trim() || `IND-${idx + 1}`,
    title: ind.title?.trim() || `مؤشر نمائي ${idx + 1}`,
    ...(ind.domain?.trim() ? { domain: ind.domain.trim() } : {}),
    state: normalizeChildObservationState(ind.state),
    rawState: ind.state,
  }));

  let observedCount = 0;
  let notShownCount = 0;
  let noOpportunityCount = 0;

  for (const ind of normalized) {
    if (ind.state === "observed") observedCount += 1;
    else if (ind.state === "not_shown") notShownCount += 1;
    else noOpportunityCount += 1;
  }

  // Strictly exclude "no_opportunity" from BOTH numerator and denominator.
  const denominator = observedCount + notShownCount;
  const achievedCount = observedCount;
  const progressPercent =
    denominator === 0
      ? null
      : Math.round((achievedCount / denominator) * 1000) / 10;

  const statusLabel =
    denominator === 0
      ? "لم تتح فرصة الملاحظة"
      : `${achievedCount}/${denominator} (${progressPercent}%)`;

  return {
    indicators: normalized,
    denominator,
    achievedCount,
    notShownCount,
    noOpportunityCount,
    progressPercent,
    statusLabel,
  };
}

export function buildSingleChildFamilySummary(input: {
  organizationId: number;
  childCode: string;
  records: ReadonlyArray<{
    id: number;
    organizationId: number;
    moduleCode: string;
    studentAliasCode: string;
    payloadJson: Record<string, unknown>;
  }>;
}) {
  const targetCode = input.childCode.trim();
  if (!targetCode) {
    throw new SpecialistValidationError("رمز الطفل مطلوب لإعداد ملخص الأسرة");
  }

  // Strictly filter to ONLY this single child and this organization.
  const childRecords = input.records.filter(
    r =>
      r.organizationId === input.organizationId &&
      r.moduleCode === "OBS-CHILD" &&
      r.studentAliasCode.trim() === targetCode,
  );

  const flatIndicators: ChildObservationIndicatorInput[] = [];
  for (const rec of childRecords) {
    const rawIndicators = Array.isArray(rec.payloadJson?.indicators)
      ? (rec.payloadJson.indicators as Array<Record<string, unknown>>)
      : [];
    for (const item of rawIndicators) {
      if (item && typeof item.state === "string") {
        flatIndicators.push({
          code: typeof item.code === "string" ? item.code : undefined,
          title: typeof item.title === "string" ? item.title : undefined,
          domain: typeof item.domain === "string" ? item.domain : undefined,
          state: item.state,
        });
      }
    }
  }

  const progress = computeChildObservationProgress(flatIndicators);
  const summaryText =
    progress.denominator === 0
      ? `ملخص متابعة الطفل (${targetCode}): لم تتح فرصة الملاحظة للمؤشرات المسجلة.`
      : `ملخص متابعة الطفل (${targetCode}): تحقق ${progress.achievedCount} من أصل ${progress.denominator} مؤشرات متاحة للملاحظة (${progress.progressPercent}%).`;

  return {
    organizationId: input.organizationId,
    childCode: targetCode,
    observationsCount: childRecords.length,
    achievedCount: progress.achievedCount,
    denominator: progress.denominator,
    notShownCount: progress.notShownCount,
    noOpportunityCount: progress.noOpportunityCount,
    progressPercent: progress.progressPercent,
    statusLabel: progress.statusLabel,
    indicators: progress.indicators.map(({ code, title, domain, state }) => ({
      code,
      title,
      ...(domain ? { domain } : {}),
      state,
    })),
    summaryText,
  };
}

// ===========================================================================
// 3. SPED-IEP & BEH-TRAIN — Track Isolation & Model-18 Boundary
// ===========================================================================

export const SPED_TRACKS = [
  "iep",
  "learning_disabilities",
  "early_intervention",
  "early_intervention_m18",
  "beh_train",
] as const;

export type SpedTrack = (typeof SPED_TRACKS)[number];

export function isEarlyInterventionTrack(track: string): boolean {
  return track === "early_intervention" || track === "early_intervention_m18";
}

export function normalizeSpedIepInput(input: {
  track: SpedTrack;
  familySummary?: string | null;
  model18Fields?: Record<string, unknown> | null;
}) {
  const earlyIntervention = isEarlyInterventionTrack(input.track);
  if (!earlyIntervention && input.model18Fields != null) {
    throw new SpecialistValidationError(
      "حقول نموذج 18 للتدخل المبكر لا تُطبّق على مسار صعوبات التعلم أو التعليم العام",
    );
  }

  if (!earlyIntervention) {
    return {
      track: input.track,
      model18Fields: null as Record<string, unknown> | null,
      isolatedFromDevInd: true as const,
    };
  }

  const normalizedModel18: Record<string, unknown> =
    input.model18Fields && Object.keys(input.model18Fields).length > 0
      ? { pathway: "model_18", ...input.model18Fields }
      : {
          pathway: "model_18",
          eligibilityConfirmed: true,
          familyGoals:
            input.familySummary?.trim() || "أهداف التدخل المبكر — نموذج 18",
        };

  return {
    track: input.track,
    model18Fields: normalizedModel18,
    isolatedFromDevInd: true as const,
  };
}

export function buildSpedAiSuggestionDraft(input: {
  track: SpedTrack;
  focusArea?: string | null;
  goalsCount?: number;
}) {
  const focus = input.focusArea?.trim() || "المهارات النمائية والأكاديمية الأساسية";
  const count = Math.min(Math.max(input.goalsCount ?? 3, 1), 6);

  const templatesByTrack: Record<SpedTrack, string[]> = {
    learning_disabilities: [
      `تنمية مهارات الفهم القرائي والتمييز الصوتي في (${focus})`,
      `تدعيم الحساب الأساسي عبر الوسائل المحسوسة والبطاقات المتدرجة`,
      `تقسيم المهام الصفية إلى خطوات قصيرة مع تغذية راجعة فورية`,
      `تعزيز الذاكرة العاملة والانتباه البصري لمدة 15 دقيقة يومياً`,
      `تدريب الطالب على استراتيجيات المراجعة الذاتية قبل التسليم`,
      `إشراك الأسرة بأنشطة منزلية مساندة أسبوعية بدون أحمال إضافية`,
    ],
    early_intervention: [
      `تنمية التواصل التعبيري والوظيفي ضمن روتين الأسرة اليومي (${focus})`,
      `تعزيز المهارات الحركية الدقيقة عبر اللعب الموجه`,
      `دعم التفاعل الاجتماعي بالمشاركة في مجموعات صغيرة`,
      `تهيئة البيئة الحسية لتقليل المشتتات أثناء النشاط`,
      `متابعة مؤشرات النمو الشهرية وفق خطة نموذج 18`,
      `تدريب الأسرة على نمذجة السلوك الإيجابي في المنزل`,
    ],
    early_intervention_m18: [
      `تنمية التواصل التعبيري والوظيفي وفق نموذج 18 (${focus})`,
      `تفعيل أهداف الأسرة اليومية ضمن برنامج التدخل المبكر`,
      `قياس الاستجابة الفردية للمهارات النمائية الأساسية أسبوعياً`,
      `تعزيز الاستقلالية المبكرة في المهارات الحياتية`,
      `توثيق تقدم التآزر الحركي البصري بالملاحظة المنظمة`,
      `تحديث خطة الانتقال المرحلي بالتنسيق مع فريق المختصين`,
    ],
    iep: [
      `تحقيق هدف فردي قابل للقياس في مجال (${focus}) بنسبة إتقان 80%`,
      `تكييف الأنشطة وأدوات التقويم بما يناسب الخطة التربوية الفردية`,
      `توثيق التقدم في الجلسات الفردية ومراجعته أسبوعياً`,
      `تعزيز الاستقلالية في تنفيذ المهمات المدرسية المتدرجة`,
      `مشاركة ملخص التقدم مع ولي الأمر بعد اعتماد المختص`,
      `بناء خطة دعم مساندة للتعميم داخل الصف`,
    ],
    beh_train: [
      `تعزيز السلوك البديل الإيجابي في مواقف (${focus})`,
      `استخدام جداول التعزيز الفوري المتدرج أثناء الأنشطة الصفية`,
      `تدريب الطالب على مهارات التنظيم الذاتي وطلب المساعدة`,
      `خفض السلوك المستهدف عبر تهيئة المثيرات القبلية`,
      `توثيق تكرار السلوك وتطوره في سجل الجلسات السلوكية`,
      `تنسيق خطة التعزيز المشتركة بين المختص والأسرة`,
    ],
  };

  const suggestedGoals = templatesByTrack[input.track].slice(0, count);

  return {
    aiSuggestedDraft: true as const,
    specialistApprovalRequired: true as const,
    approvedBySpecialistUserId: null as number | null,
    track: input.track,
    focusArea: focus,
    suggestedGoals,
    disclaimerAr:
      "مسودة مقترحة بالذكاء الاصطناعي — لا تُعتمد أو تُطبّق إلا بعد موافقة المختص",
  };
}

// ===========================================================================
// 4. GIFT-NOM — 3-Stage Gifted Pipeline & 1-Decimal Rates
// ===========================================================================

function dedupeStudentCodes(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function computeGiftedNominationMetrics(input: {
  nominees: readonly string[];
  participants: readonly string[];
  winners: readonly string[];
}) {
  const nominees = dedupeStudentCodes(input.nominees);
  const participants = dedupeStudentCodes(input.participants);
  const winners = dedupeStudentCodes(input.winners);

  const nomineeSet = new Set(nominees);
  const participantSet = new Set(participants);

  for (const p of participants) {
    if (!nomineeSet.has(p)) {
      throw new SpecialistConflictError(
        `لا يمكن تسجيل مشاركة طالب غير مرشح (${p}) قبل إدراجه في قائمة المرشحين`,
      );
    }
  }

  for (const w of winners) {
    if (!participantSet.has(w)) {
      throw new SpecialistConflictError(
        `لا يمكن اعتماد فائز غائب (${w}) لم يُثبت حضوره ومشاركته في الفعالية`,
      );
    }
  }

  const round1 = (num: number, den: number) =>
    den > 0 ? Math.round((num / den) * 1000) / 10 : 0;

  const participationPercent = round1(participants.length, nominees.length);
  const winPercent = round1(winners.length, participants.length);

  return {
    nominees,
    participants,
    winners,
    nomineesCount: nominees.length,
    participantsCount: participants.length,
    winnersCount: winners.length,
    participationPercent,
    winPercent,
    participationRate: participationPercent,
    winRate: winPercent,
  };
}

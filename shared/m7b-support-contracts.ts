import type { ModuleRecordFrozenSnapshot } from "./school-modules-contracts";

export class SupportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupportValidationError";
  }
}

export class SupportConflictError extends Error {
  readonly code: string;
  constructor(message: string, code = "CONFLICT") {
    super(message);
    this.name = "SupportConflictError";
    this.code = code;
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// ===========================================================================
// 1. LAB-INV & LRC-INV — Inventory Ledger & Balances
// ===========================================================================

export const INVENTORY_MODULE_CODES = ["LAB-INV", "LRC-INV"] as const;
export type InventoryModuleCode = (typeof INVENTORY_MODULE_CODES)[number];

export const INVENTORY_TX_TYPES = [
  "set_opening",
  "restock",
  "reserve",
  "cancel_reserve",
  "issue",
  "borrow",
  "return",
  "broken",
  "damaged",
] as const;

export type InventoryTxType = (typeof INVENTORY_TX_TYPES)[number];

export type InventoryBalanceState = {
  openingBalance: number;
  restockedQuantity: number;
  availableBalance: number;
  reservedQuantity: number;
  issuedOutQuantity: number;
  damagedQuantity: number;
};

export function assertInventoryInvariant(state: InventoryBalanceState): void {
  if (
    state.openingBalance < 0 ||
    state.restockedQuantity < 0 ||
    state.availableBalance < 0 ||
    state.reservedQuantity < 0 ||
    state.issuedOutQuantity < 0 ||
    state.damagedQuantity < 0
  ) {
    throw new SupportConflictError(
      "INSUFFICIENT_STOCK: لا يمكن أن يكون أي رصيد أو كمية مخزنية أقل من الصفر",
      "INSUFFICIENT_STOCK",
    );
  }
  const expected =
    state.openingBalance +
    state.restockedQuantity -
    state.reservedQuantity -
    state.issuedOutQuantity -
    state.damagedQuantity;
  if (expected !== state.availableBalance) {
    throw new SupportConflictError(
      `INVENTORY_INVARIANT_MISMATCH: الرصيد المحسوب (${expected}) لا يطابق الرصيد المتاح (${state.availableBalance})`,
      "INVENTORY_INVARIANT_MISMATCH",
    );
  }
}

export function computeInventoryTransition(
  current: InventoryBalanceState,
  txType: InventoryTxType,
  rawQuantity: number,
): InventoryBalanceState {
  if (!Number.isInteger(rawQuantity) || rawQuantity < 0) {
    throw new SupportValidationError("الكمية يجب أن تكون عدداً صحيحاً غير سالب");
  }
  if (txType !== "set_opening" && rawQuantity <= 0) {
    throw new SupportValidationError("الكمية يجب أن تكون أكبر من صفر لهذه الحركة");
  }

  const next: InventoryBalanceState = { ...current };

  switch (txType) {
    case "set_opening": {
      if (
        next.issuedOutQuantity > 0 ||
        next.reservedQuantity > 0 ||
        next.damagedQuantity > 0
      ) {
        throw new SupportConflictError(
          "لا يمكن إعادة ضبط الرصيد الافتتاحي مع وجود عهد مصروفة أو حجوزات أو تلفيات قائمة",
        );
      }
      next.openingBalance = rawQuantity;
      next.restockedQuantity = 0;
      next.availableBalance = rawQuantity;
      break;
    }
    case "restock": {
      next.restockedQuantity += rawQuantity;
      next.availableBalance += rawQuantity;
      break;
    }
    case "reserve": {
      if (next.availableBalance < rawQuantity) {
        throw new SupportConflictError(
          `INSUFFICIENT_STOCK: الرصيد المتاح (${next.availableBalance}) لا يكفي لحجز (${rawQuantity})`,
          "INSUFFICIENT_STOCK",
        );
      }
      next.availableBalance -= rawQuantity;
      next.reservedQuantity += rawQuantity;
      break;
    }
    case "cancel_reserve": {
      if (next.reservedQuantity < rawQuantity) {
        throw new SupportValidationError(
          `كمية إلغاء الحجز (${rawQuantity}) تتجاوز الكمية المحجوزة (${next.reservedQuantity})`,
        );
      }
      next.reservedQuantity -= rawQuantity;
      next.availableBalance += rawQuantity;
      break;
    }
    case "issue":
    case "borrow": {
      if (next.availableBalance < rawQuantity) {
        throw new SupportConflictError(
          `INSUFFICIENT_STOCK: الرصيد المتاح (${next.availableBalance}) لا يكفي لصرف أو إعارة (${rawQuantity})`,
          "INSUFFICIENT_STOCK",
        );
      }
      next.availableBalance -= rawQuantity;
      next.issuedOutQuantity += rawQuantity;
      break;
    }
    case "return": {
      if (next.issuedOutQuantity < rawQuantity) {
        throw new SupportValidationError(
          `كمية الإرجاع (${rawQuantity}) تتجاوز الكمية المصروفة/المعارة حالياً (${next.issuedOutQuantity})`,
        );
      }
      next.issuedOutQuantity -= rawQuantity;
      next.availableBalance += rawQuantity;
      break;
    }
    case "broken":
    case "damaged": {
      // Unreturned issued units are already deducted from availableBalance; settle those first.
      const settledFromIssued = Math.min(rawQuantity, next.issuedOutQuantity);
      const excessFromAvailable = rawQuantity - settledFromIssued;
      if (excessFromAvailable > next.availableBalance) {
        throw new SupportConflictError(
          `INSUFFICIENT_STOCK: الكمية التالفة (${rawQuantity}) تتجاوز الرصيد المتاح والمصروف`,
          "INSUFFICIENT_STOCK",
        );
      }
      next.issuedOutQuantity -= settledFromIssued;
      next.availableBalance -= excessFromAvailable;
      next.damagedQuantity += rawQuantity;
      break;
    }
  }

  assertInventoryInvariant(next);
  return next;
}

// ===========================================================================
// 2. ADM-CORR — Administrative Correspondence & Confidential Leave Scope
// ===========================================================================

export const ADM_CORR_STATUSES = [
  "registered",
  "referred",
  "acknowledged",
  "delivered_pending_archive",
  "archived",
  "cancelled",
] as const;

export type AdmCorrStatus = (typeof ADM_CORR_STATUSES)[number];

export const ADM_CORR_ALLOWED_PACKS = [
  "admin-assistant",
  "deputy-school",
  "deputy-school-affairs",
  "principal",
] as const;

export function validateCorrespondenceInput(input: {
  registryNumber: string;
  subject?: string;
}): { registryNumber: string; subject: string } {
  const registryNumber = input.registryNumber.trim();
  if (!registryNumber) {
    throw new SupportValidationError("رقم القيد الإداري مطلوب");
  }
  const subject = input.subject?.trim() || `معاملة إدارية (${registryNumber})`;
  return { registryNumber, subject };
}

export function assertValidCorrespondenceTransition(
  current: AdmCorrStatus,
  next: AdmCorrStatus,
): void {
  if (current === next) return;
  if (current === "archived" || current === "cancelled") {
    throw new SupportConflictError(
      "لا يمكن تعديل معاملة مؤرشفة أو ملغاة بعد إغلاقها",
    );
  }
}

export function canAccessCorrespondenceRecord(input: {
  isConfidentialLeave: boolean;
  membershipRole: string;
  actorUserId: number;
  creatorUserId: number;
  assignedToUserId: number | null;
  activeRolePackIds: readonly string[];
  syntheticRolePackIds?: readonly string[];
}): boolean {
  if (input.membershipRole === "owner") {
    return true;
  }
  if (
    input.actorUserId === input.creatorUserId ||
    (input.assignedToUserId != null &&
      input.actorUserId === input.assignedToUserId)
  ) {
    return true;
  }

  const effectivePacks =
    input.activeRolePackIds.length > 0
      ? input.activeRolePackIds
      : (input.syntheticRolePackIds ?? []);

  const hasSupportPack = effectivePacks.some(p =>
    (ADM_CORR_ALLOWED_PACKS as readonly string[]).includes(p),
  );
  if (!hasSupportPack) {
    return false;
  }

  if (input.isConfidentialLeave) {
    return effectivePacks.some(
      p =>
        p === "admin-assistant" ||
        p === "deputy-school" ||
        p === "deputy-school-affairs" ||
        p === "principal",
    );
  }

  return true;
}

// ===========================================================================
// 3. SURV-POLL — Surveys, Anonymous Stripping & Response Rate
// ===========================================================================

export type SurveyResponseSample = {
  score?: number | null;
  isComplete?: boolean;
  isDuplicate?: boolean;
};

export type SurveyBatchSummary = {
  responsesCount: number;
  satisfactionPercent?: number | null;
};

export type ComputedSurveyMetrics = {
  validResponseCount: number;
  responseRatePercent: number | null;
  responseRateLabel: string;
  satisfactionPercent: number | null;
};

export function computeSurveyMetrics(input: {
  invitedCount: number | null | undefined;
  responses: readonly SurveyResponseSample[];
  batchSummary?: SurveyBatchSummary | null;
}): ComputedSurveyMetrics {
  const invited =
    typeof input.invitedCount === "number" &&
    Number.isFinite(input.invitedCount) &&
    input.invitedCount > 0
      ? input.invitedCount
      : null;

  if (
    input.batchSummary &&
    typeof input.batchSummary.responsesCount === "number" &&
    input.batchSummary.responsesCount >= 0
  ) {
    const validResponseCount = Math.floor(input.batchSummary.responsesCount);
    const responseRatePercent =
      invited !== null ? round1((validResponseCount / invited) * 100) : null;
    const satisfactionPercent =
      typeof input.batchSummary.satisfactionPercent === "number" &&
      Number.isFinite(input.batchSummary.satisfactionPercent)
        ? round1(input.batchSummary.satisfactionPercent)
        : null;
    return {
      validResponseCount,
      responseRatePercent,
      responseRateLabel:
        responseRatePercent !== null ? `${responseRatePercent}%` : "غير محسوبة",
      satisfactionPercent,
    };
  }

  const valid = input.responses.filter(
    r => r.isComplete !== false && r.isDuplicate !== true,
  );
  const validResponseCount = valid.length;
  const responseRatePercent =
    invited !== null ? round1((validResponseCount / invited) * 100) : null;

  const scores = valid
    .map(r => r.score)
    .filter((s): s is number => typeof s === "number" && Number.isFinite(s));

  let satisfactionPercent: number | null = null;
  if (scores.length > 0) {
    const normalized = scores.map(s =>
      s <= 5 ? Math.max(0, Math.min(100, (s / 5) * 100)) : Math.max(0, Math.min(100, s)),
    );
    satisfactionPercent = round1(
      normalized.reduce((acc, v) => acc + v, 0) / normalized.length,
    );
  }

  return {
    validResponseCount,
    responseRatePercent,
    responseRateLabel:
      responseRatePercent !== null ? `${responseRatePercent}%` : "غير محسوبة",
    satisfactionPercent,
  };
}

export function buildSurveyReportResultsText(input: {
  title: string;
  validResponseCount: number;
  invitedCount: number | null;
  satisfactionPercent: number | null;
  responseRatePercent: number | null;
}): string {
  const parts: string[] = [`نتائج استبانة «${input.title}»:`];
  if (input.satisfactionPercent !== null) {
    parts.push(`نسبة الرضا ${input.satisfactionPercent}%`);
  }
  if (input.invitedCount && input.invitedCount > 0) {
    parts.push(`عدد الاستجابات ${input.validResponseCount}/${input.invitedCount}`);
  } else {
    parts.push(`عدد الاستجابات المعتمدة ${input.validResponseCount}`);
  }
  if (input.responseRatePercent !== null) {
    parts.push(`معدل الاستجابة ${input.responseRatePercent}%`);
  }
  return parts.join(" — ");
}

export function stripAnonymousSurveyTokens<T>(
  value: T,
  isAnonymous: boolean,
): T {
  if (!isAnonymous || value == null) return value;
  const forbiddenKeys = new Set([
    "respondentToken",
    "respondentHash",
    "respondentEmail",
    "respondentName",
    "respondentPhone",
    "userId",
  ]);
  if (Array.isArray(value)) {
    return value.map(item => stripAnonymousSurveyTokens(item, true)) as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (forbiddenKeys.has(k)) continue;
      out[k] = stripAnonymousSurveyTokens(v, true);
    }
    return out as T;
  }
  return value;
}

// ===========================================================================
// 4. SAFE-LOG & THOUGHT-PLAN — Safety Logs & Guidance Awareness Plans
// ===========================================================================

export function resolveSafetyEvidenceAssetId(input: {
  proofAssetId?: number | null;
  evidenceAssetId?: number | null;
}): number {
  const resolved = input.proofAssetId ?? input.evidenceAssetId ?? null;
  if (typeof resolved !== "number" || !Number.isInteger(resolved) || resolved <= 0) {
    throw new SupportValidationError(
      "يتطلب إغلاق ملاحظة الأمن والسلامة إرفاق شاهد إثبات فعلي (proofAssetId / evidenceAssetId)",
    );
  }
  return resolved;
}

// ===========================================================================
// 5. TRN-KIT — Single-Source 3-Variant Training Kit & Secret Stripping
// ===========================================================================

export const TRAINING_KIT_VARIANTS = [
  "TRN-TRAINER",
  "TRN-LEARNER",
  "TRN-DECK",
] as const;

export type TrainingKitVariant = (typeof TRAINING_KIT_VARIANTS)[number];

export type TrainingKitSource = {
  id: number;
  organizationId: number;
  title: string;
  sessions: number;
  activities: number;
  objectives?: string[];
  targetAudience?: string;
  trainerAnswerKey?: string | null;
  answerKeys?: string[];
  schoolName?: string;
  presenter?: string;
};

export const INVISIBLE_BOM_AND_BIDI_RE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const INVISIBLE_BOM_AND_BIDI_CHAR_RE =
  /^[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]$/;
export const TRAINING_KIT_REDACTED_PLACEHOLDER = "[تم إخفاء المحتوى]" as const;

export function collectTrainingKitSecrets(source: {
  trainerAnswerKey?: string | null;
  answerKeys?: readonly string[] | null;
}): string[] {
  const out = new Set<string>();
  if (typeof source.trainerAnswerKey === "string" && source.trainerAnswerKey.trim()) {
    out.add(source.trainerAnswerKey.trim());
  }
  if (Array.isArray(source.answerKeys)) {
    for (const k of source.answerKeys) {
      if (typeof k === "string" && k.trim()) {
        out.add(k.trim());
      }
    }
  }
  return Array.from(out).sort((a, b) => b.length - a.length);
}

export function scrubSecretsFromText(
  text: string,
  secrets: readonly string[],
): string {
  if (!text || secrets.length === 0) return text;

  const normalizedSecrets = Array.from(
    new Set(
      secrets
        .map(s => s.replace(INVISIBLE_BOM_AND_BIDI_RE, ""))
        .filter(s => s.length > 0),
    ),
  ).sort((a, b) => b.length - a.length);

  if (normalizedSecrets.length === 0) return text;

  const strippedChars: string[] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (!INVISIBLE_BOM_AND_BIDI_CHAR_RE.test(ch)) {
      strippedChars.push(ch);
      origIndices.push(i);
    }
  }

  const stripped = strippedChars.join("");
  if (!stripped) return text;

  const rawRanges: Array<{ start: number; end: number }> = [];
  for (const secret of normalizedSecrets) {
    let fromIndex = 0;
    while (fromIndex <= stripped.length - secret.length) {
      const idx = stripped.indexOf(secret, fromIndex);
      if (idx === -1) break;
      rawRanges.push({ start: idx, end: idx + secret.length });
      fromIndex = idx + secret.length;
    }
  }

  if (rawRanges.length === 0) return text;

  rawRanges.sort((a, b) => a.start - b.start || b.end - a.end);
  const mergedRanges: Array<{ start: number; end: number }> = [];
  for (const r of rawRanges) {
    const prev = mergedRanges[mergedRanges.length - 1];
    if (prev && r.start < prev.end) {
      if (r.end > prev.end) prev.end = r.end;
    } else {
      mergedRanges.push({ ...r });
    }
  }

  let result = "";
  let origCursor = 0;
  for (const range of mergedRanges) {
    const origStart = origIndices[range.start]!;
    const origEnd = origIndices[range.end - 1]! + 1;
    if (origStart > origCursor) {
      result += text.slice(origCursor, origStart);
    }
    result += TRAINING_KIT_REDACTED_PLACEHOLDER;
    origCursor = origEnd;
  }
  if (origCursor < text.length) {
    result += text.slice(origCursor);
  }
  return result;
}

export function stripSecretKeysDeep<T>(
  value: T,
  secrets: readonly string[],
): T {
  if (value == null) return value;
  if (typeof value === "string") {
    return scrubSecretsFromText(value, secrets) as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => stripSecretKeysDeep(item, secrets)) as T;
  }
  if (typeof value === "object") {
    const secretFields = new Set([
      "trainerAnswerKey",
      "answerKeys",
      "answerKey",
      "trainerNotes",
    ]);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (secretFields.has(k)) continue;
      out[k] = stripSecretKeysDeep(v, secrets);
    }
    return out as T;
  }
  return value;
}

export function buildTrainingKitSnapshot(
  source: TrainingKitSource,
  variant: "TRN-TRAINER" | "TRN-LEARNER",
): ModuleRecordFrozenSnapshot {
  const secrets = collectTrainingKitSecrets(source);
  const rawObjectives =
    source.objectives && source.objectives.length > 0
      ? source.objectives
      : [
          `تمكين المستفيدين من مهارات «${source.title}» عبر ${source.sessions} جلسات تطبيقية`,
          `تنفيذ ${source.activities} أنشطة تدريبية تفاعلية`,
        ];

  const safeTitle =
    variant === "TRN-TRAINER"
      ? source.title
      : scrubSecretsFromText(source.title, secrets);
  const safeObjectives =
    variant === "TRN-TRAINER"
      ? rawObjectives
      : rawObjectives.map(o => scrubSecretsFromText(o, secrets));
  const rawTargetAudience = source.targetAudience || "منسوبو المدرسة";
  const safeTargetAudience =
    variant === "TRN-TRAINER"
      ? rawTargetAudience
      : scrubSecretsFromText(rawTargetAudience, secrets);

  const sessionRows: string[][] = [];
  for (let i = 1; i <= Math.max(1, source.sessions); i += 1) {
    sessionRows.push([
      `الجلسة ${i}`,
      variant === "TRN-TRAINER"
        ? "45 دقيقة (شاملة توجيهات التيسير ومفتاح التصحيح)"
        : "45 دقيقة",
      `نشاط تطبيقي ${Math.min(i, Math.max(1, source.activities))}`,
    ]);
  }

  const sections: ModuleRecordFrozenSnapshot["sections"] = [
    {
      title:
        variant === "TRN-TRAINER"
          ? "دليل المدرب والأهداف التدريبية"
          : "دليل المتدرب والأهداف التدريبية",
      paragraphs: [
        `الحقيبة: ${safeTitle}`,
        `الفئة المستهدفة: ${safeTargetAudience}`,
      ],
      items: safeObjectives,
    },
    {
      title: "الأنشطة التدريبية",
      items: Array.from(
        { length: Math.max(1, source.activities) },
        (_, idx) => `النشاط (${idx + 1}): تطبيق عملي مرتبط بمحاور الورشة`,
      ),
    },
  ];

  if (variant === "TRN-TRAINER" && secrets.length > 0) {
    sections.push({
      title: "مفتاح الإجابات وإرشادات المدرب",
      items: secrets,
    });
  }

  return {
    schemaVersion: 1,
    kind: "module_record",
    moduleCode: "TRN-KIT",
    moduleTitleAr:
      variant === "TRN-TRAINER"
        ? "الحقيبة التدريبية — نسخة المدرب"
        : "الحقيبة التدريبية — نسخة المتدرب",
    work: {
      id: source.id,
      title: `${safeTitle} (${variant})`,
      ownerType: "organization",
      ownerOrganizationId: source.organizationId,
    },
    sections,
    tables: [
      {
        title: "توزيع الجلسات التدريبية",
        headers: ["الجلسة", "الزمن", "النشاط"],
        rows: sessionRows,
      },
    ],
    notices:
      variant === "TRN-LEARNER"
        ? ["نسخة المتدرب — مخصصة للمشاركين والتطبيقات العملية"]
        : ["نسخة المدرب — تحتوي على مفاتيح الإجابة والتيسير"],
    capturedAt: new Date().toISOString(),
  };
}

export function buildTrainingKitDeckInput(source: TrainingKitSource) {
  const secrets = collectTrainingKitSecrets(source);
  const safeTitle = scrubSecretsFromText(source.title, secrets) || "حقيبة تدريبية";
  const sessionsCount = Math.max(1, source.sessions);
  const slides: Array<{
    title: string;
    bullets: string[];
    notes?: string;
    isAnswerKey: false;
    trainerOnly: false;
  }> = [];

  for (let i = 1; i <= sessionsCount; i += 1) {
    slides.push({
      title: `الجلسة التدريبية (${i}): ${safeTitle}`,
      bullets: [
        `الهدف الإجرائي للجلسة ${i} وتطبيقات المشاركين`,
        `النشاط العملي المخصص (${Math.min(i, Math.max(1, source.activities))} من ${Math.max(1, source.activities)})`,
        "مناقشة المخرجات الصفية والمهنية",
      ],
      notes: "شريحة عرض للمتدربين دون مفاتيح إجابة.",
      isAnswerKey: false,
      trainerOnly: false,
    });
  }

  // Ensure at least 3 content slides (+ 1 cover slide in exportStructuredPptx => >= 4 total slides)
  while (slides.length < 3) {
    const idx = slides.length + 1;
    slides.push({
      title: `محور تطبيقي (${idx}): ${safeTitle}`,
      bullets: [
        "نقل أثر التدريب داخل المدرسة",
        "أدوات التقويم البنائي للمتدربين",
      ],
      notes: "شريحة عرض للمتدربين دون مفاتيح إجابة.",
      isAnswerKey: false,
      trainerOnly: false,
    });
  }

  slides.push({
    title: "الأنشطة الختامية وخطة التنفيذ",
    bullets: [
      `إجمالي الجلسات: ${sessionsCount}`,
      `إجمالي الأنشطة: ${Math.max(1, source.activities)}`,
      "متابعة التطبيق المهني في البيئة المدرسية",
    ],
    notes: "ملخص ختامي للورشة.",
    isAnswerKey: false,
    trainerOnly: false,
  });

  const safeTargetAudience = source.targetAudience?.trim()
    ? scrubSecretsFromText(source.targetAudience.trim(), secrets)
    : undefined;

  return {
    title: safeTitle,
    subtitle: safeTargetAudience
      ? `عرض تدريبي تفاعلي — ${sessionsCount} جلسات و${Math.max(1, source.activities)} أنشطة · الفئة المستهدفة: ${safeTargetAudience}`
      : `عرض تدريبي تفاعلي — ${sessionsCount} جلسات و${Math.max(1, source.activities)} أنشطة`,
    schoolName: source.schoolName
      ? scrubSecretsFromText(source.schoolName, secrets)
      : undefined,
    presenter: source.presenter
      ? scrubSecretsFromText(source.presenter, secrets)
      : undefined,
    kind: "TRN-DECK" as const,
    slides,
  };
}

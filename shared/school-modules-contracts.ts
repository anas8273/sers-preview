import {
  hasForbiddenMinistryClaim,
  normalizeReportIdentity,
  ZERO_WIDTH_AND_BIDI_RE,
  type ReportIdentity,
} from "./report-appearance";
import type { AcceptedRolePackId } from "./role-pack-registry";
import type { CurriculumPlanWeek } from "./hijri-school-triggers";

export const SCHOOL_MODULE_CODES = [
  "SCH-OPERATE",
  "MTG-MINUTES",
  "SCH-CAL",
  "PLAN-CURR",
  "WAIT-DUTY",
  "SE-CYCLE",
  "SE-IMPROVE",
  "ORD-ASSIGN",
  "TCH-EVID",
  "PORT-ACH",
  "PRG-REPORT",
  "DIAG-PAIR",
  "DIAG-PLAN",
  "NAFS-PLAN",
  "EXAM-SPEC",
  "GRADE-ANALYZE",
  "CERT-BATCH",
  "DEV-IND",
  "SUP-VISIT",
  "BEH-CASE",
  "OBS-CHILD",
  "SPED-IEP",
  "GIFT-NOM",
  "LAB-INV",
  "LRC-INV",
  "ADM-CORR",
  "SURV-POLL",
  "SAFE-LOG",
  "TRN-KIT",
] as const;

export type SchoolModuleCode = (typeof SCHOOL_MODULE_CODES)[number];

export type SchoolModuleMeta = {
  code: SchoolModuleCode | "THOUGHT-PLAN";
  titleAr: string;
  workType: "report" | "portfolio" | "module_record" | "action_item";
  routePath: string;
};

export const SCHOOL_MODULE_METADATA: Readonly<Record<string, SchoolModuleMeta>> = {
  "SCH-OPERATE": {
    code: "SCH-OPERATE",
    titleAr: "الخطة التشغيلية السنوية",
    workType: "module_record",
    routePath: "/modules/leadership?tab=operate",
  },
  "MTG-MINUTES": {
    code: "MTG-MINUTES",
    titleAr: "محاضر اللجان والاجتماعات",
    workType: "module_record",
    routePath: "/modules/leadership?tab=minutes",
  },
  "SCH-CAL": {
    code: "SCH-CAL",
    titleAr: "التقويم المدرسي",
    workType: "module_record",
    routePath: "/modules/leadership?tab=calendar",
  },
  "PLAN-CURR": {
    code: "PLAN-CURR",
    titleAr: "توزيع المنهج والخطة الأسبوعية",
    workType: "module_record",
    routePath: "/modules/leadership?tab=calendar",
  },
  "WAIT-DUTY": {
    code: "WAIT-DUTY",
    titleAr: "سجل الانتظار والمناوبة",
    workType: "module_record",
    routePath: "/modules/leadership?tab=wait-duty",
  },
  "SE-CYCLE": {
    code: "SE-CYCLE",
    titleAr: "التقويم الذاتي المدرسي",
    workType: "portfolio",
    routePath: "/self-evaluation",
  },
  "SE-IMPROVE": {
    code: "SE-IMPROVE",
    titleAr: "خطة التحسين ومتابعة الأثر",
    workType: "action_item",
    routePath: "/self-evaluation",
  },
  "ORD-ASSIGN": {
    code: "ORD-ASSIGN",
    titleAr: "أوامر التكليف المدرسي",
    workType: "module_record",
    routePath: "/account",
  },
  "TCH-EVID": {
    code: "TCH-EVID",
    titleAr: "ملف شواهد الأداء الوظيفي",
    workType: "portfolio",
    routePath: "/evidence",
  },
  "PORT-ACH": {
    code: "PORT-ACH",
    titleAr: "ملف الإنجاز المهني",
    workType: "portfolio",
    routePath: "/work",
  },
  "PRG-REPORT": {
    code: "PRG-REPORT",
    titleAr: "تقارير البرامج والمبادرات",
    workType: "report",
    routePath: "/reports",
  },
  "DIAG-PAIR": {
    code: "DIAG-PAIR",
    titleAr: "القياس القبلي والبعدي",
    workType: "module_record",
    routePath: "/grade-analysis",
  },
  "DIAG-PLAN": {
    code: "DIAG-PLAN",
    titleAr: "الخطط العلاجية والإثرائية",
    workType: "module_record",
    routePath: "/treatment-plans",
  },
  "NAFS-PLAN": {
    code: "NAFS-PLAN",
    titleAr: "تحليل نافس وخطة التدخل",
    workType: "module_record",
    routePath: "/grade-analysis",
  },
  "EXAM-SPEC": {
    code: "EXAM-SPEC",
    titleAr: "جدول المواصفات والاختبارات",
    workType: "module_record",
    routePath: "/exams",
  },
  "GRADE-ANALYZE": {
    code: "GRADE-ANALYZE",
    titleAr: "تحليل النتائج والدرجات",
    workType: "module_record",
    routePath: "/grade-analysis",
  },
  "CERT-BATCH": {
    code: "CERT-BATCH",
    titleAr: "الشهادات الجماعية",
    workType: "module_record",
    routePath: "/certificates",
  },
  "DEV-IND": {
    code: "DEV-IND",
    titleAr: "خطة التطوير الفردية للموظف",
    workType: "module_record",
    routePath: "/work",
  },
  "SUP-VISIT": {
    code: "SUP-VISIT",
    titleAr: "الزيارة الإشرافية والمتابعة",
    workType: "module_record",
    routePath: "/reviews",
  },
  "BEH-CASE": {
    code: "BEH-CASE",
    titleAr: "سجل السلوك والحالات الفردية",
    workType: "module_record",
    routePath: "/modules/specialist?tab=beh-case",
  },
  "OBS-CHILD": {
    code: "OBS-CHILD",
    titleAr: "بطاقة ملاحظة الطفل النمائية",
    workType: "module_record",
    routePath: "/modules/specialist?tab=obs-child",
  },
  "SPED-IEP": {
    code: "SPED-IEP",
    titleAr: "البرنامج التربوي الفردي",
    workType: "module_record",
    routePath: "/modules/specialist?tab=sped-iep",
  },
  "GIFT-NOM": {
    code: "GIFT-NOM",
    titleAr: "سجل ورعاية الموهوبين",
    workType: "module_record",
    routePath: "/modules/specialist?tab=gift-nom",
  },
  "LAB-INV": {
    code: "LAB-INV",
    titleAr: "جرد وعهد المختبر",
    workType: "module_record",
    routePath: "/modules/support?tab=lab-inv",
  },
  "LRC-INV": {
    code: "LRC-INV",
    titleAr: "جرد مصادر التعلم",
    workType: "module_record",
    routePath: "/modules/support?tab=lrc-inv",
  },
  "ADM-CORR": {
    code: "ADM-CORR",
    titleAr: "سجل المعاملات الإدارية",
    workType: "module_record",
    routePath: "/modules/support?tab=adm-corr",
  },
  "SURV-POLL": {
    code: "SURV-POLL",
    titleAr: "الاستبانات المدرسية",
    workType: "module_record",
    routePath: "/modules/support?tab=surv-poll",
  },
  "SAFE-LOG": {
    code: "SAFE-LOG",
    titleAr: "سجل الأمن والسلامة",
    workType: "module_record",
    routePath: "/modules/support?tab=safe-log",
  },
  "THOUGHT-PLAN": {
    code: "THOUGHT-PLAN",
    titleAr: "برامج التوعية الفكرية والوقائية",
    workType: "module_record",
    routePath: "/modules/support?tab=safe-log",
  },
  "TRN-KIT": {
    code: "TRN-KIT",
    titleAr: "الحقائب التدريبية والورش",
    workType: "module_record",
    routePath: "/modules/support?tab=trn-kit",
  },
};

export type OperationalPlanGoal = {
  id: string;
  title: string;
  indicator?: string;
  unit?: string;
  baseline?: number;
  target?: number;
};

export type OperationalPlanProgram = {
  id: string;
  title: string;
  goalIds: string[];
  due?: boolean;
  executed?: boolean;
  week?: number;
  dueWeek?: number;
  assignmentId?: number;
  linkedImprovementActionId?: string;
};

export type SafetyReadinessSummary = {
  openCount: number;
  closedCount: number;
  totalCount: number;
  statusLabel: string;
};

export type OperationalPlanSummary = {
  dueProgramsCount: number;
  executedProgramsCount: number;
  uniqueProgramsCount: number;
  completionPercent: number | null;
  scheduleCompletionLabel: string;
  safetyReadiness: SafetyReadinessSummary;
};

export const UNCALCULATED_COMPLETION_LABEL = "غير محسوبة" as const;

export function deduplicateOperationalPrograms(
  programs: readonly OperationalPlanProgram[],
): OperationalPlanProgram[] {
  const byKey = new Map<string, OperationalPlanProgram>();
  for (const prog of programs) {
    const key = prog.id?.trim() || prog.title.trim().toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        ...prog,
        id: prog.id?.trim() || key,
        title: prog.title.trim(),
        goalIds: Array.from(new Set(prog.goalIds.map(g => g.trim()).filter(Boolean))),
      });
    } else {
      byKey.set(key, {
        ...existing,
        title: prog.title.trim() || existing.title,
        goalIds: Array.from(new Set([...existing.goalIds, ...prog.goalIds.map(g => g.trim()).filter(Boolean)])),
        due: prog.due ?? existing.due,
        executed:
          existing.executed === true || prog.executed === true
            ? true
            : prog.executed ?? existing.executed,
        week: prog.week ?? existing.week,
        dueWeek: prog.dueWeek ?? existing.dueWeek,
        assignmentId: prog.assignmentId ?? existing.assignmentId,
        linkedImprovementActionId:
          prog.linkedImprovementActionId ?? existing.linkedImprovementActionId,
      });
    }
  }
  return Array.from(byKey.values());
}

export function computeOperationalPlanSummary(
  programs: readonly OperationalPlanProgram[],
  options?: {
    week?: number;
    safetyReadiness?: SafetyReadinessSummary;
  },
): OperationalPlanSummary {
  const uniquePrograms = deduplicateOperationalPrograms(programs);
  const scopedPrograms =
    options?.week !== undefined
      ? uniquePrograms.filter(
          p => p.due !== false && (p.dueWeek === options.week || p.week === options.week),
        )
      : uniquePrograms;

  const duePrograms = scopedPrograms.filter(p => p.due !== false);
  const dueProgramsCount = duePrograms.length;
  const executedProgramsCount = duePrograms.filter(p => p.executed === true).length;

  const completionPercent =
    dueProgramsCount > 0
      ? Math.round((executedProgramsCount / dueProgramsCount) * 1000) / 10
      : null;

  const scheduleCompletionLabel =
    completionPercent !== null ? `${completionPercent}%` : UNCALCULATED_COMPLETION_LABEL;

  const safetyReadiness: SafetyReadinessSummary = options?.safetyReadiness ?? {
    openCount: 0,
    closedCount: 0,
    totalCount: 0,
    statusLabel: "لا توجد ملاحظات سلامة مفتوحة",
  };

  return {
    dueProgramsCount,
    executedProgramsCount,
    uniqueProgramsCount: uniquePrograms.length,
    completionPercent,
    scheduleCompletionLabel,
    safetyReadiness,
  };
}

export type MeetingDecisionItem = {
  code: string;
  text: string;
  assigneeUserId: number | null;
  ownerUserId?: number | null;
  assignmentId?: number | null;
  dueDate?: string;
  status?: "planned" | "in_progress" | "closed_with_proof";
};

export type MeetingMinutesFrozenVersion = {
  versionNumber: number;
  workVersionId: number | null;
  title: string;
  invitedCount: number;
  actualAttendees: string[];
  apologized: string[];
  attendancePercent: number;
  decisions: MeetingDecisionItem[];
  approvedByUserId: number;
  approvedAt: string;
};

export function computeMeetingAttendancePercent(
  actualCount: number,
  invitedCount: number,
): number {
  if (!Number.isFinite(invitedCount) || invitedCount <= 0 || actualCount <= 0) {
    return 0;
  }
  return Math.round((actualCount / invitedCount) * 1000) / 10;
}

export function validateMeetingApproval(input: {
  actualAttendees: readonly string[];
  decisions: readonly MeetingDecisionItem[];
}):
  | { ok: true }
  | { ok: false; code: "ATTENDANCE_AND_OWNER_REQUIRED"; message: string } {
  if (input.actualAttendees.length === 0) {
    return {
      ok: false,
      code: "ATTENDANCE_AND_OWNER_REQUIRED",
      message:
        "ATTENDANCE_AND_OWNER_REQUIRED: لا يمكن اعتماد محضر الاجتماع دون تسجيل الحضور الفعلي.",
    };
  }
  const missingOwner = input.decisions.some(
    d => d.assigneeUserId == null && d.ownerUserId == null,
  );
  if (missingOwner) {
    return {
      ok: false,
      code: "ATTENDANCE_AND_OWNER_REQUIRED",
      message:
        "ATTENDANCE_AND_OWNER_REQUIRED: يجب إسناد مالك مسؤول لكل قرار قبل اعتماد المحضر.",
    };
  }
  return { ok: true };
}

const MODULE_IDENTITY_ALLOWED_KEYS = new Set([
  "version",
  "reportIdentityVersion",
  "schoolName",
  "reportPreparer",
  "schoolPrincipal",
  "ministryLogo",
  "schoolLogoPng",
]);

export function stripForbiddenMinistryClaims(value: string): string {
  const cleaned = value
    .replace(ZERO_WIDTH_AND_BIDI_RE, "")
    .replace(/معتمد\s+رسمي[ااً]?\s+من\s+وزارة\s+التعليم/g, "")
    .replace(/معتمد\s+من\s+وزارة\s+التعليم/g, "")
    .replace(/معتمد\s+من\s+الوزارة/g, "")
    .replace(ZERO_WIDTH_AND_BIDI_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return hasForbiddenMinistryClaim(cleaned) ? "" : cleaned;
}

export function sanitizeModuleReportIdentity(
  rawIdentity: unknown,
  fallbackSchoolName?: string,
): { schoolName: string; reportIdentity?: ReportIdentity } {
  const fallback = stripForbiddenMinistryClaims(fallbackSchoolName ?? "") || "المدرسة";
  if (!rawIdentity || typeof rawIdentity !== "object" || Array.isArray(rawIdentity)) {
    return { schoolName: fallback };
  }
  const rawObj = rawIdentity as Record<string, unknown>;
  const candidate: Record<string, unknown> = {};
  for (const key of Object.keys(rawObj)) {
    if (MODULE_IDENTITY_ALLOWED_KEYS.has(key)) {
      candidate[key] = rawObj[key];
    }
  }
  if (typeof candidate.schoolName === "string") {
    candidate.schoolName = stripForbiddenMinistryClaims(candidate.schoolName) || fallback;
  }
  if (typeof candidate.reportPreparer === "string") {
    candidate.reportPreparer = stripForbiddenMinistryClaims(candidate.reportPreparer);
  }
  if (typeof candidate.schoolPrincipal === "string") {
    candidate.schoolPrincipal = stripForbiddenMinistryClaims(candidate.schoolPrincipal);
  }
  if (candidate.version === undefined && candidate.reportIdentityVersion === undefined) {
    candidate.version = "1";
  } else if (candidate.version !== undefined && candidate.reportIdentityVersion !== undefined) {
    delete candidate.reportIdentityVersion;
  }
  try {
    const normalized = normalizeReportIdentity(candidate);
    return {
      schoolName: normalized?.schoolName || fallback,
      reportIdentity: normalized,
    };
  } catch {
    if ("schoolLogoPng" in candidate) {
      const { schoolLogoPng: _droppedLogo, ...withoutLogo } = candidate;
      try {
        const normalized = normalizeReportIdentity(withoutLogo);
        return {
          schoolName: normalized?.schoolName || fallback,
          reportIdentity: normalized,
        };
      } catch {
        return { schoolName: fallback };
      }
    }
    return { schoolName: fallback };
  }
}

export type CurriculumPublishedVersion = {
  id: number;
  versionNumber: number;
  title: string;
  weeks: CurriculumPlanWeek[];
  publishedAt: string;
};

export type CurriculumOpenDraft = {
  id: number;
  title: string;
  weeks: CurriculumPlanWeek[];
  calendarChangeNotice: string | null;
  shiftNotice: string | null;
  updatedAt: string;
};

export type WaitDutyExecutionReceipt = {
  id: number;
  reportId: number;
  dutyId: number;
  status: "submitted";
  executionCount: 1;
  activityTitle: string;
  summary: string;
};

export type ModuleRecordFrozenSnapshot = {
  schemaVersion: 1;
  kind: "module_record";
  moduleCode: string;
  moduleTitleAr: string;
  work: {
    id: number;
    title: string;
    ownerType: "personal" | "organization";
    ownerUserId?: number | null;
    ownerOrganizationId?: number | null;
    assignment?: Record<string, unknown>;
  };
  academicContext?: { yearLabel?: string; termLabel?: string | null } | null;
  reportIdentity?: ReportIdentity;
  denominatorSummary?: {
    label: string;
    numerator: number;
    denominator: number;
    badge: string;
    percent: number | null;
  };
  sections: Array<{
    title: string;
    paragraphs?: string[];
    items?: string[];
  }>;
  tables?: Array<{
    title: string;
    headers: string[];
    rows: string[][];
  }>;
  notices?: string[];
  capturedAt: string;
  shareReference?: { url: string; label?: string };
};

export type RoleDiscoveryAssignmentSummary = {
  id: number;
  rolePackId: AcceptedRolePackId;
  rolePackTitleAr: string;
  organizationId: number;
  organizationName: string | null;
  writable: boolean;
  effectiveStatus: string;
  endsAt: string;
};

export type RoleDiscoveryItem = {
  id: string;
  sourceKind:
    | "assignment"
    | "module_record"
    | "wait_duty"
    | "work_item"
    | "calendar_trigger"
    | "baseline_role";
  assignment: RoleDiscoveryAssignmentSummary | null;
  rolePackId: AcceptedRolePackId;
  workType: "report" | "portfolio" | "module_record" | "action_item";
  moduleCode: string;
  title: string;
  titleAr: string;
  route: string;
  routePath: string;
  dueDate: string | null;
  status: string;
  denominatorBadge: string;
  priorityRank: number;
};

export type RoleDiscoveryGroup = {
  rolePackId: AcceptedRolePackId;
  titleAr: string;
  assignmentId: number | null;
  standardsStatus?: {
    referenceStatus: "official" | "reference_unverified";
    sourceNoteAr: string;
    version: string;
  };
  items: RoleDiscoveryItem[];
};

export type RoleDiscoveryTeamEntry = {
  teamId: string;
  code: "T-01" | "T-02" | "T-03" | "T-04" | "T-05";
  titleAr: string;
  descriptionAr: string;
  route: string;
  organizationId: number;
  organizationName: string;
  isLead: boolean;
  ownerBoundaryAr: string;
  moduleCodes: string[];
  itemCount: number;
  openCount: number;
  denominatorBadge: string;
  pdplAggregateNote?: string;
  items: RoleDiscoveryItem[];
};

export type PrincipalControlEntry = {
  key:
    | "self_evaluation"
    | "improvement_plan"
    | "operational_plan"
    | "assignments"
    | "committees_minutes"
    | "execution_followup";
  title: string;
  route: string;
  countLabel: string;
  openCount: number;
  totalCount: number;
};

import { describe, expect, it, vi } from "vitest";
import {
  schoolModuleRecords,
  waitDutyExecutions,
  waitDutyRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { inspectNativeDocx, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { getServiceAvailability, getServiceEntryRoute, sections } from "../client/src/lib/data";
import {
  detectHolidayOverlaps,
  HIJRI_SCHOOL_CALENDAR_TRIGGERS,
  shiftOpenDraftWeeks,
} from "../shared/hijri-school-triggers";
import {
  ACCEPTED_ROLE_PACK_IDS,
  getRolePack,
  isValidRolePackId,
  ROLE_PACK_IDS,
  ROLE_PACK_REGISTRY,
} from "../shared/role-pack-registry";
import {
  computeMeetingAttendancePercent,
  computeOperationalPlanSummary,
  deduplicateOperationalPrograms,
  sanitizeModuleReportIdentity,
  validateMeetingApproval,
  type ModuleRecordFrozenSnapshot,
} from "../shared/school-modules-contracts";
import {
  assertWithinScopeBoundary,
  getScopeGuardsStatus,
  isForbiddenInviteRole,
  SCOPE_BOUNDARIES,
  ScopeBoundaryError,
} from "../shared/scope-boundaries";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { accountRouter } from "./account-router";
import { domainRouter } from "./domain-router";
import { projectModuleRecordSnapshot, projectReportSnapshot } from "./public-output-service";
import { selfEvaluationRouter } from "./self-evaluation-router";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

function makeCallerUser(id = 101) {
  return {
    id,
    openId: `m7a1-unit-${id}`,
    name: "مستخدم اختبار",
    email: `u${id}@example.test`,
    loginMethod: "manus",
    role: "user" as const,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-01T00:00:00Z"),
    lastSignedIn: new Date("2026-09-01T00:00:00Z"),
  };
}

describe("M7a-1 Drizzle schema & pure domain contracts", () => {
  it("exports schoolModuleRecords, waitDutyRecords, waitDutyExecutions alongside workAssignments", () => {
    expect(schoolModuleRecords).toBeDefined();
    expect(waitDutyRecords).toBeDefined();
    expect(waitDutyExecutions).toBeDefined();
    expect(workAssignments).toBeDefined();
  });

  it("deduplicates operational plan programs linked to multiple goals and computes 'غير محسوبة' on zero due", () => {
    const emptyDue = computeOperationalPlanSummary([
      { id: "P1", title: "برنامج أ", goalIds: ["G1", "G2"], due: false, executed: false },
    ]);
    expect(emptyDue.dueProgramsCount).toBe(0);
    expect(emptyDue.completionPercent).toBeNull();
    expect(emptyDue.scheduleCompletionLabel).toBe("غير محسوبة");
    expect(emptyDue.uniqueProgramsCount).toBe(1);

    const populated = computeOperationalPlanSummary([
      { id: "P1", title: "نادي القراءة", goalIds: ["G1"], due: true, executed: true },
      { id: "P1", title: "نادي القراءة", goalIds: ["G1", "G2"], due: true, executed: true },
      { id: "P2", title: "برنامج القيم", goalIds: ["G1"], due: true, executed: false },
      { id: "P3", title: "برنامج الموهبة", goalIds: ["G2"], due: true, executed: true },
    ]);
    expect(populated.uniqueProgramsCount).toBe(3);
    expect(populated.dueProgramsCount).toBe(3);
    expect(populated.executedProgramsCount).toBe(2);
    expect(populated.completionPercent).toBe(66.7);
    expect(populated.scheduleCompletionLabel).toBe("66.7%");

    const mergedOr = deduplicateOperationalPrograms([
      { id: "P1", title: "نادي القراءة", goalIds: ["G1"], due: true, executed: true },
      { id: "P1", title: "نادي القراءة", goalIds: ["G2"], due: true, executed: false },
      { id: "P2", title: "مبادرة المواظبة", goalIds: ["G1"], due: true, executed: false },
      { id: "P2", title: "مبادرة المواظبة", goalIds: ["G2"], due: true },
    ]);
    expect(mergedOr.find(p => p.id === "P1")?.executed).toBe(true);
    expect(mergedOr.find(p => p.id === "P2")?.executed).toBe(false);
  });

  it("validates meeting attendance percent, approval quorum/owner guard, and forbidden ministry claim stripping", () => {
    expect(computeMeetingAttendancePercent(3, 5)).toBe(60);
    expect(computeMeetingAttendancePercent(0, 5)).toBe(0);

    const noAttendance = validateMeetingApproval({
      actualAttendees: [],
      decisions: [{ code: "DEC-1", text: "قرار", assigneeUserId: 2 }],
    });
    expect(noAttendance.ok).toBe(false);
    if (!noAttendance.ok) expect(noAttendance.code).toBe("ATTENDANCE_AND_OWNER_REQUIRED");

    const noOwner = validateMeetingApproval({
      actualAttendees: ["أ. أحمد"],
      decisions: [{ code: "DEC-1", text: "قرار", assigneeUserId: null }],
    });
    expect(noOwner.ok).toBe(false);
    if (!noOwner.ok) expect(noOwner.code).toBe("ATTENDANCE_AND_OWNER_REQUIRED");

    const valid = validateMeetingApproval({
      actualAttendees: ["أ. أحمد"],
      decisions: [{ code: "DEC-1", text: "قرار", assigneeUserId: 2 }],
    });
    expect(valid.ok).toBe(true);

    const sanitized = sanitizeModuleReportIdentity(
      {
        version: "1",
        schoolName: "مدرسة السهل — معتمد من وزارة التعليم",
        reportPreparer: "أ. خالد معتمد من الوزارة",
      },
      "مدرسة السهل",
    );
    expect(sanitized.schoolName).not.toContain("معتمد من الوزارة");
    expect(sanitized.schoolName).not.toContain("معتمد من وزارة التعليم");
    expect(sanitized.reportIdentity?.reportPreparer).not.toContain("معتمد من الوزارة");
  });

  it("detects holiday overlaps and shifts open draft weeks without mutating source arrays", () => {
    expect(HIJRI_SCHOOL_CALENDAR_TRIGGERS.length).toBeGreaterThanOrEqual(6);
    const weeks = [
      { week: 4, date: "2026-10-11", topic: "وحدة 4" },
      { week: 5, date: "2026-10-18", topic: "وحدة 5" },
    ];
    const overlaps = detectHolidayOverlaps(weeks);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.week).toBe(5);

    const shifted = shiftOpenDraftWeeks(weeks, {
      week: 5,
      oldDate: "2026-10-18",
      newDate: "2026-10-25",
    });
    expect(shifted.shifted).toBe(true);
    expect(shifted.weeks.find(w => w.week === 5)?.date).toBe("2026-10-25");
    expect(weeks[1]?.date).toBe("2026-10-18");
  });

  it("updates role-pack-registry for deputy-academic, teacher-general, and new role aliases while isolating deputy-student", () => {
    expect(ROLE_PACK_IDS).toHaveLength(16);
    expect(ACCEPTED_ROLE_PACK_IDS).toContain("reviewer-internal");
    expect(ACCEPTED_ROLE_PACK_IDS).toContain("teacher-remedial");
    expect(ACCEPTED_ROLE_PACK_IDS).toContain("deputy-school-affairs");
    expect(isValidRolePackId("teacher-remedial")).toBe(true);
    expect(isValidRolePackId("reviewer-internal")).toBe(true);
    expect(isValidRolePackId("deputy-school-affairs")).toBe(true);
    expect(getRolePack("deputy-academic")?.moduleCodes).toContain("WAIT-DUTY");
    expect(getRolePack("deputy-academic")?.moduleCodes).toContain("DIAG-PLAN");
    expect(getRolePack("teacher-general")?.moduleCodes).toContain("DEV-IND");
    expect(getRolePack("teacher-general")?.moduleCodes).toContain("WAIT-DUTY");
    expect(ROLE_PACK_REGISTRY["deputy-student"].moduleCodes).not.toContain("WAIT-DUTY");
    expect(ROLE_PACK_REGISTRY["deputy-student"].moduleCodes).not.toContain("LAB-INV");
  });
});

describe("M7a-1 Scope Guards (ADJ-01..07) & ADJ-03 / ADJ-07 enforcement", () => {
  it("exposes SCOPE_BOUNDARIES ADJ-01..07 and domain.scopeGuards.status", async () => {
    expect(Object.keys(SCOPE_BOUNDARIES)).toEqual([
      "ADJ-01",
      "ADJ-02",
      "ADJ-03",
      "ADJ-04",
      "ADJ-05",
      "ADJ-06",
      "ADJ-07",
    ]);
    expect(isForbiddenInviteRole("student")).toBe(true);
    expect(isForbiddenInviteRole("parent")).toBe(true);
    expect(isForbiddenInviteRole("guardian")).toBe(true);
    expect(isForbiddenInviteRole("ولي أمر")).toBe(true);
    expect(isForbiddenInviteRole("member")).toBe(false);
    expect(() => assertWithinScopeBoundary("ADJ-07", true)).toThrow(ScopeBoundaryError);

    const status = getScopeGuardsStatus();
    expect(status.excluded).toEqual([
      "ADJ-01",
      "ADJ-02",
      "ADJ-03",
      "ADJ-04",
      "ADJ-05",
      "ADJ-06",
      "ADJ-07",
    ]);
    expect(status.deferred).toEqual(["ADJ-05", "ADJ-06"]);
    expect(status.card12_6).toBe("blocked");
    expect(status.livePaymentsAllowed).toBe(false);

    const caller = domainRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    const remoteStatus = await caller.scopeGuards.status();
    expect(remoteStatus.card12_6).toBe("blocked");
    expect(remoteStatus.livePaymentsAllowed).toBe(false);
  });

  it("rejects student/parent/guardian invitations in account.inviteMember (ADJ-03)", async () => {
    const caller = accountRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    for (const forbiddenRole of ["student", "parent", "guardian", "طالب", "ولي أمر"]) {
      await expect(
        caller.inviteMember({
          organizationId: 101,
          targetUserId: 9999,
          role: forbiddenRole,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("marks catalog card 12-6 (noor-reports-export) as blocked/planned with no active entry route (ADJ-07)", () => {
    const sec12 = sections.find(s => s.id === "12")!;
    const card12_6 = sec12.services.find(svc => svc.id === "12-6")!;
    expect(card12_6.comingSoon).toBe(true);
    expect(card12_6.description).toContain("ADJ-07");
    expect(getServiceAvailability(sec12, card12_6)).toBe("planned");
    expect(getServiceEntryRoute(sec12, card12_6)).toBeUndefined();
  });
});

describe("M7a-1 WorkVersion module_record HTML, DOCX, QR & public projection", () => {
  const sampleSnapshot: ModuleRecordFrozenSnapshot = {
    schemaVersion: 1,
    kind: "module_record",
    moduleCode: "MTG-MINUTES",
    moduleTitleAr: "محضر اجتماع لجنة التميز",
    work: {
      id: 55,
      title: "محضر اجتماع اللجنة رقم 1",
      ownerType: "organization",
      ownerOrganizationId: 101,
    },
    academicContext: {
      yearLabel: "1448هـ / 2026م",
      termLabel: "الفصل الأول",
    },
    reportIdentity: {
      version: "1",
      schoolName: "مدرسة السهل التجريبية",
      reportPreparer: "أ. خالد الدوسري",
      schoolPrincipal: "أ. عبدالله الشهري",
    },
    denominatorSummary: {
      label: "نسبة الحضور الفعلي",
      numerator: 3,
      denominator: 5,
      badge: "3/5",
      percent: 60,
    },
    sections: [
      {
        title: "الحضور الفعلي",
        paragraphs: ["حضر 3 أعضاء من أصل 5 مدعوين."],
        items: ["أ. عبدالله الشهري", "أ. خالد الدوسري", "أ. أحمد العتيبي"],
      },
    ],
    tables: [
      {
        title: "القرارات التنفيذية",
        headers: ["الرمز", "القرار", "الحالة"],
        rows: [
          ["DEC-01", "تنفيذ مبادرة القراءة", "planned"],
          ["DEC-02", "توزيع خطة الانتظار", "planned"],
        ],
      },
    ],
    notices: ["وثيقة مؤسسية داخلية غير صادرة كاعتماد وزاري"],
    capturedAt: "2026-12-01T00:00:00Z",
    shareReference: {
      url: "https://sers.local/output/module_record_qr_token_1234567890",
      label: "رابط التحقق",
    },
  };

  it("renders RTL HTML with embedded fonts and QR SVG for module_record", () => {
    const html = renderReportWorkVersionHtml(sampleSnapshot, 1);
    expect(html).toContain('dir="rtl"');
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).toContain("محضر اجتماع اللجنة رقم 1");
    expect(html).toContain("3/5");
    expect(html).toContain("DEC-01");
    expect(html).toContain("<svg");
  });

  it("renders valid RTL OpenXML DOCX with cantSplit rows, embedded fonts, and decodable QR", async () => {
    const docx = await renderReportWorkVersionDocx(sampleSnapshot, 1);
    const structure = await validateDocxStructure(docx, {
      expectCantSplit: true,
      expectTableHeader: true,
    });
    expect(structure.valid).toBe(true);
    expect(structure.nativeTables).toBeGreaterThanOrEqual(1);
    expect(structure.rowsWithoutCantSplit).toBe(0);

    const inspected = await inspectNativeDocx(docx);
    expect(inspected.text).toContain("محضر اجتماع اللجنة رقم 1");
    expect(inspected.text).toContain("DEC-01");
    expect(inspected.decodedQr).toContain(
      "https://sers.local/output/module_record_qr_token_1234567890",
    );
  });

  it("projects module_record snapshot cleanly for publicOutput.resolve", () => {
    const projected = projectReportSnapshot(sampleSnapshot);
    expect(projected).toBeDefined();
    expect(projected?.title).toBe("محضر اجتماع اللجنة رقم 1");
    expect(projected?.fields.length).toBeGreaterThanOrEqual(2);
    expect(projectModuleRecordSnapshot({ kind: "other" })).toBeUndefined();
  });

  it("rejects partial postMeasurePassed/postMeasureTotal in selfEvaluation.approveActionClosure", async () => {
    const caller = selfEvaluationRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    await expect(
      caller.approveActionClosure({
        workItemId: 1,
        actionId: "act-1",
        postMeasurePassed: 12,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.approveActionClosure({
        workItemId: 1,
        actionId: "act-1",
        postMeasureTotal: 20,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

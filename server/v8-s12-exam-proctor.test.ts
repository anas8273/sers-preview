import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  examCommittees,
  examKinshipDeclarations,
  examProctorAssignments,
  examSeatAssignments,
  examSessions,
} from "../drizzle/exam-proctor";
import { auditLogs, users } from "../drizzle/schema";
import {
  allocateInterleavedExamSeats,
  arrangeClassroomSeating,
  autoAssignExamProctors,
  EXAM_ADMIN_FORBIDDEN_CODE,
  EXAM_FORM_CODES,
  EXAM_FORMS_PACK_23,
  EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE,
  findClassroomSeatingMedicalLeaks,
  PROCTOR_DOUBLE_BOOKED_CODE,
  PROCTOR_KINSHIP_CONFLICT_2026_CODE,
  PROCTOR_SUBJECT_CONFLICT_CODE,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
} from "../shared/exam-proctor-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  buildExamFormPdfHtml,
  resetExamProctorRateLimitersForTests,
} from "./v8-exam-proctor-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.92.12.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s12-exam-${user.id}`,
          name: user.name,
          email: `s12-exam-${user.id}@sers.test`,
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

function callExamProctor(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).examProctor;
}

const FORBIDDEN_COPY_PATTERN = /(إبلاس|إي بلس|قائد مدرسة|قائد المدرسة)/;

// ─── 1. Hermetic Contract, Algorithm & 23 Official Forms Tests ───────────────

describe("v8.2-S12 EXAM-PROCTOR — Hermetic Contracts, Algorithms & 23 Official Forms", () => {
  it("exposes all 23 official Saudi exam forms (EXM-01..EXM-23) with zero forbidden copy", async () => {
    expect(EXAM_FORMS_PACK_23).toHaveLength(23);
    expect(EXAM_FORMS_PACK_23.map(f => f.code)).toEqual([...EXAM_FORM_CODES]);
    expect(YEAR_ROLLOVER_CONFIRM_PHRASE).toBe("ترحيل العام الدراسي وحفظ الأرشيف");

    for (const form of EXAM_FORMS_PACK_23) {
      expect(form.titleAr.length).toBeGreaterThan(5);
      expect(form.defaultColumnsAr.length).toBeGreaterThanOrEqual(4);
      expect(form.requiredSignersAr.length).toBeGreaterThanOrEqual(2);
      const serialized = JSON.stringify(form);
      expect(serialized).not.toMatch(FORBIDDEN_COPY_PATTERN);
    }

    const pack = await callExamProctor(makeCtx(null)).listExamFormsPack23();
    expect(pack.totalCount).toBe(23);
    expect(pack.forms).toHaveLength(23);

    const filtered = await callExamProctor(makeCtx(null)).listExamFormsPack23({
      search: "القرابة",
    });
    expect(filtered.forms.some(f => f.code === "EXM-21")).toBe(true);
  });

  it("interleaves multi-grade exam seats with 0 adjacent same-grade pairs & unique seat numbers", () => {
    const students = [
      ...Array.from({ length: 8 }, (_, i) => ({
        studentCode: `G10-${i + 1}`,
        studentNameAr: `طالب أول ثانوي ${i + 1}`,
        gradeCode: "G10",
        gradeLabelAr: "الأول الثانوي",
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        studentCode: `G11-${i + 1}`,
        studentNameAr: `طالب ثاني ثانوي ${i + 1}`,
        gradeCode: "G11",
        gradeLabelAr: "الثاني الثانوي",
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        studentCode: `G12-${i + 1}`,
        studentNameAr: `طالب ثالث ثانوي ${i + 1}`,
        gradeCode: "G12",
        gradeLabelAr: "الثالث الثانوي",
      })),
    ];

    const res = allocateInterleavedExamSeats({
      committees: [
        { committeeId: 10, committeeNumber: 1, nameAr: "اللجنة 1", maxSeats: 12, columnsCount: 3 },
        { committeeId: 11, committeeNumber: 2, nameAr: "اللجنة 2", maxSeats: 12, columnsCount: 3 },
      ],
      students,
    });

    expect(res.totalAssigned).toBe(24);
    expect(res.unassignedStudents).toHaveLength(0);
    expect(res.adjacentSameGradeCount).toBe(0);
    expect(new Set(res.assignments.map(a => a.seatNumber)).size).toBe(24);

    // Explicitly verify horizontal adjacency in every row of every committee
    for (const cId of [10, 11]) {
      const cSeats = res.assignments.filter(a => a.committeeId === cId);
      const byPos = new Map(cSeats.map(s => [`${s.rowIndex}:${s.columnIndex}`, s.gradeCode]));
      for (const s of cSeats) {
        const right = byPos.get(`${s.rowIndex}:${s.columnIndex + 1}`);
        if (right) {
          expect(right).not.toBe(s.gradeCode);
        }
      }
    }
  });

  it("auto-assigns proctors fairly with 0 subject conflicts, 0 kinship conflicts & 0 double-bookings", () => {
    const result = autoAssignExamProctors({
      candidates: [
        { proctorKey: "t_math", proctorNameAr: "أ. معلم رياضيات", teachingSubjects: ["الرياضيات"] },
        { proctorKey: "t_kin", proctorNameAr: "أ. قريب الطالب", teachingSubjects: ["الأحياء"] },
        { proctorKey: "t_eng", proctorNameAr: "أ. معلم إنجليزي", teachingSubjects: ["اللغة الإنجليزية"] },
        { proctorKey: "t_hist", proctorNameAr: "أ. معلم اجتماعيات", teachingSubjects: ["الدراسات الاجتماعية"] },
        { proctorKey: "t_ctrl", proctorNameAr: "أ. عضو كنترول", teachingSubjects: ["الفيزياء"], isControlCommitteeMember: true },
      ],
      slots: [
        {
          committeeId: 1,
          committeeNumber: 1,
          committeeNameAr: "اللجنة 1",
          examDateIso: "2026-05-10",
          periodIndex: 1,
          subjectNameAr: "رياضيات 1",
          seatedStudentCodes: ["S-REL-1", "S-102"],
          proctorsRequired: 1,
        },
        {
          committeeId: 2,
          committeeNumber: 2,
          committeeNameAr: "اللجنة 2",
          examDateIso: "2026-05-10",
          periodIndex: 1,
          subjectNameAr: "رياضيات 1",
          seatedStudentCodes: ["S-201", "S-202"],
          proctorsRequired: 1,
        },
      ],
      kinshipBlocks: [{ proctorKey: "t_kin", studentCode: "S-REL-1", relationCode: "sibling" }],
    });

    expect(result.unfilledSlots).toHaveLength(0);
    expect(result.assignments).toHaveLength(2);
    // Math teacher & Control member must NOT be assigned to Math exam
    expect(result.assignments.some(a => a.proctorKey === "t_math")).toBe(false);
    expect(result.assignments.some(a => a.proctorKey === "t_ctrl")).toBe(false);
    // Relative proctor must NOT be in Committee 1
    const comm1 = result.assignments.find(a => a.committeeId === 1)!;
    expect(comm1.proctorKey).not.toBe("t_kin");
    // Distinct proctors in same date/period
    expect(new Set(result.assignments.map(a => a.proctorKey)).size).toBe(2);
  });

  it("arranges M-04 classroom seating across rows/clusters/u_shape honoring front-row & separation pairs", () => {
    const students = [
      { studentKey: "st_1", displayNameAr: "سعد الأول", frontRowPriority: true },
      { studentKey: "st_2", displayNameAr: "فهد الثاني", frontRowPriority: true },
      { studentKey: "st_3", displayNameAr: "عمر الثالث" },
      { studentKey: "st_4", displayNameAr: "بدر الرابع" },
      { studentKey: "st_5", displayNameAr: "ناصر الخامس" },
      { studentKey: "st_6", displayNameAr: "طلال السادس" },
      { studentKey: "st_7", displayNameAr: "خالد السابع" },
      { studentKey: "st_8", displayNameAr: "ماجد الثامن" },
    ];
    const separationPairs: Array<[string, string]> = [
      ["st_1", "st_2"],
      ["st_3", "st_4"],
    ];

    for (const layoutMode of ["rows", "clusters", "u_shape"] as const) {
      const arranged = arrangeClassroomSeating({
        layoutMode,
        rowsCount: 4,
        colsCount: 4,
        students,
        separationPairs,
      });

      expect(arranged.unassignedStudents).toHaveLength(0);
      expect(arranged.metrics.assignedCount).toBe(8);
      expect(arranged.metrics.frontPriorityHonored).toBe(2);
      expect(arranged.metrics.separationViolationsCount).toBe(0);
    }

    // Verify medical diagnosis guard catches clinical text cleanly
    const leaks = findClassroomSeatingMedicalLeaks([
      { label: "ملاحظة", value: "طالب يعاني من السكري ويحتاج جلوس أمامي" },
    ]);
    expect(leaks.length).toBeGreaterThan(0);
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) & Real Chromium PDF Integration Suite ─────

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S12 EXAM-PROCTOR — Live MySQL 8.4, 409 Rules, 23 PDF Forms & Public KS-14 Lookup",
  () => {
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];

    let orgAId = 0;
    let orgBId = 0;
    let adminA = { id: 0, name: "مدير مدرسة أ" };
    let teacherA = { id: 0, name: "معلم مدرسة أ" };
    let suspendedA = { id: 0, name: "عضو موقوف أ" };
    let adminB = { id: 0, name: "مدير مدرسة ب" };

    let sessionAId = 0;
    let sessionAToken = "";
    let comm1Id = 0;
    let comm2Id = 0;
    let kinshipDeclId = 0;
    let studentInComm1Code = "";
    let studentInComm2Code = "";

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL required for live S12 tests");

      const tag = randomUUID().slice(0, 8);

      const createUser = async (name: string) => {
        const [ins] = await db.insert(users).values({
          openId: `s12-exm-${tag}-${randomUUID().slice(0, 6)}`,
          name,
          email: `s12-${tag}-${randomUUID().slice(0, 6)}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(ins.insertId);
        createdUserIds.push(id);
        return { id, name };
      };

      adminA = await createUser("أ. عبدالله الدوسري");
      teacherA = await createUser("أ. سلطان الحربي");
      suspendedA = await createUser("أ. راشد الموقوف");
      adminB = await createUser("أ. نايف القحطاني");

      const [orgAIns] = await db.insert(organizations).values({
        name: `ثانوية النخبة السحابية ${tag}`,
        slug: `s12-org-a-${tag}`,
        ownerUserId: adminA.id,
      });
      orgAId = Number(orgAIns.insertId);
      createdOrgIds.push(orgAId);

      const [orgBIns] = await db.insert(organizations).values({
        name: `ثانوية المستقبل المستقلة ${tag}`,
        slug: `s12-org-b-${tag}`,
        ownerUserId: adminB.id,
      });
      orgBId = Number(orgBIns.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: adminA.id, role: "owner", status: "active" },
        { organizationId: orgAId, userId: teacherA.id, role: "member", status: "active" },
        { organizationId: orgAId, userId: suspendedA.id, role: "member", status: "suspended" },
        { organizationId: orgBId, userId: adminB.id, role: "owner", status: "active" },
      ]);
    });

    beforeEach(() => {
      resetExamProctorRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      if (createdOrgIds.length > 0) {
        await db.delete(examProctorAssignments).where(inArray(examProctorAssignments.organizationId, createdOrgIds));
        await db.delete(examKinshipDeclarations).where(inArray(examKinshipDeclarations.organizationId, createdOrgIds));
        await db.delete(examSeatAssignments).where(inArray(examSeatAssignments.organizationId, createdOrgIds));
        await db.delete(examCommittees).where(inArray(examCommittees.organizationId, createdOrgIds));
        await db.delete(examSessions).where(inArray(examSessions.organizationId, createdOrgIds));
        await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
        await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("creates session & committees, allocates interleaved seats with 0 adjacent same-grade pairs, and enforces role/status gates", async () => {
      // Inactive/suspended member is rejected
      await expect(
        callExamProctor(makeCtx(suspendedA)).listSessions({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Regular teacher cannot create exam session
      await expect(
        callExamProctor(makeCtx(teacherA)).createSession({
          organizationId: orgAId,
          titleAr: "اختبارات غير مصرح بها",
          startDateIso: "2026-05-10",
          endDateIso: "2026-05-18",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(EXAM_ADMIN_FORBIDDEN_CODE),
      });

      // Org A admin creates session
      const created = await callExamProctor(makeCtx(adminA)).createSession({
        organizationId: orgAId,
        titleAr: "الاختبارات النهائية — الفصل الثاني 1448هـ",
        academicYear: "1448هـ",
        termLabelAr: "الفصل الدراسي الثاني",
        startDateIso: "2026-05-10",
        endDateIso: "2026-05-20",
      });
      sessionAId = created.session.id;
      sessionAToken = created.session.publicLookupToken;
      expect(sessionAId).toBeGreaterThan(0);
      expect(created.session.publicLookupPath).toBe(`/p/exam-seat/${sessionAToken}`);

      // Add 2 exam committees
      const c1 = await callExamProctor(makeCtx(adminA)).addCommittee({
        organizationId: orgAId,
        sessionId: sessionAId,
        committeeNumber: 1,
        nameAr: "اللجنة الأولى",
        roomLabelAr: "قاعة 101 — الدور الأرضي",
        floorNumber: 0,
        maxSeats: 9,
        columnsCount: 3,
      });
      const c2 = await callExamProctor(makeCtx(adminA)).addCommittee({
        organizationId: orgAId,
        sessionId: sessionAId,
        committeeNumber: 2,
        nameAr: "اللجنة الثانية",
        roomLabelAr: "قاعة 204 — الدور الأول",
        floorNumber: 1,
        maxSeats: 9,
        columnsCount: 3,
      });
      comm1Id = c1.committee.id;
      comm2Id = c2.committee.id;

      // Allocate 18 multi-grade students (6 G10, 6 G11, 6 G12)
      const students = [
        ...Array.from({ length: 6 }, (_, i) => ({
          studentCode: `ST-10-${i + 1}`,
          studentNameAr: `محمد العتيبي ${i + 1}`,
          gradeCode: "G10",
          gradeLabelAr: "الأول الثانوي",
        })),
        ...Array.from({ length: 6 }, (_, i) => ({
          studentCode: `ST-11-${i + 1}`,
          studentNameAr: `فيصل الشهري ${i + 1}`,
          gradeCode: "G11",
          gradeLabelAr: "الثاني الثانوي",
        })),
        ...Array.from({ length: 6 }, (_, i) => ({
          studentCode: `ST-12-${i + 1}`,
          studentNameAr: `يوسف الغامدي ${i + 1}`,
          gradeCode: "G12",
          gradeLabelAr: "الثالث الثانوي",
        })),
      ];

      const alloc = await callExamProctor(makeCtx(adminA)).allocateSeatsInterleaved({
        organizationId: orgAId,
        sessionId: sessionAId,
        students,
      });

      expect(alloc.totalAssigned).toBe(18);
      expect(alloc.adjacentSameGradeCount).toBe(0);
      expect(alloc.assignments).toHaveLength(18);

      const comm1Seats = alloc.assignments.filter(a => a.committeeId === comm1Id);
      const comm2Seats = alloc.assignments.filter(a => a.committeeId === comm2Id);
      expect(comm1Seats).toHaveLength(9);
      expect(comm2Seats).toHaveLength(9);

      studentInComm1Code = comm1Seats[0]!.studentCode;
      studentInComm2Code = comm2Seats[0]!.studentCode;
    });

    it("enforces HARD 409 CONFLICT for Subject Prohibition, 2026 Kinship Prohibition & Double-Booking", async () => {
      // Teacher cannot view or save kinship declarations
      await expect(
        callExamProctor(makeCtx(teacherA)).listKinshipDeclarations({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callExamProctor(makeCtx(teacherA)).saveKinshipDeclaration({
          organizationId: orgAId,
          proctorKey: "t_kin_2026",
          proctorNameAr: "أ. مشعل القحطاني",
          studentCode: studentInComm1Code,
          studentNameAr: "طالب قريب",
          relationCode: "child",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Admin registers 2026 kinship declaration linking t_kin_2026 to studentInComm1Code (seated in Committee 1)
      const savedKin = await callExamProctor(makeCtx(adminA)).saveKinshipDeclaration({
        organizationId: orgAId,
        sessionId: sessionAId,
        proctorKey: "t_kin_2026",
        proctorNameAr: "أ. مشعل القحطاني",
        studentCode: studentInComm1Code,
        studentNameAr: "طالب قريب باللجنة 1",
        relationCode: "child",
      });
      kinshipDeclId = savedKin.declaration.id;
      expect(kinshipDeclId).toBeGreaterThan(0);

      // 1) HARD 409 CONFLICT: Subject Prohibition (Math teacher on Math exam)
      await expect(
        callExamProctor(makeCtx(adminA)).assignProctor({
          organizationId: orgAId,
          sessionId: sessionAId,
          committeeId: comm1Id,
          examDateIso: "2026-05-10",
          periodIndex: 1,
          subjectNameAr: "الرياضيات 2",
          proctorKey: "t_math_proctor",
          proctorNameAr: "أ. خالد معلم الرياضيات",
          proctorSubjects: ["رياضيات"],
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(PROCTOR_SUBJECT_CONFLICT_CODE),
      });

      // 2) HARD 409 CONFLICT: 2026 Kinship Prohibition (proctor has relative in Committee 1)
      await expect(
        callExamProctor(makeCtx(adminA)).assignProctor({
          organizationId: orgAId,
          sessionId: sessionAId,
          committeeId: comm1Id,
          examDateIso: "2026-05-10",
          periodIndex: 1,
          subjectNameAr: "الرياضيات 2",
          proctorKey: "t_kin_2026",
          proctorNameAr: "أ. مشعل القحطاني",
          proctorSubjects: ["الأحياء"],
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(PROCTOR_KINSHIP_CONFLICT_2026_CODE),
      });

      // Same proctor CAN safely proctor Committee 2 (where their relative is NOT seated!)
      const okComm2 = await callExamProctor(makeCtx(adminA)).assignProctor({
        organizationId: orgAId,
        sessionId: sessionAId,
        committeeId: comm2Id,
        examDateIso: "2026-05-10",
        periodIndex: 1,
        subjectNameAr: "الرياضيات 2",
        proctorKey: "t_kin_2026",
        proctorNameAr: "أ. مشعل القحطاني",
        proctorSubjects: ["الأحياء"],
      });
      expect(okComm2.assignment.committeeId).toBe(comm2Id);

      // 3) HARD 409 CONFLICT: Double-Booking in same date + period
      await expect(
        callExamProctor(makeCtx(adminA)).assignProctor({
          organizationId: orgAId,
          sessionId: sessionAId,
          committeeId: comm2Id,
          examDateIso: "2026-05-10",
          periodIndex: 1,
          subjectNameAr: "الرياضيات 2",
          proctorKey: "t_kin_2026",
          proctorNameAr: "أ. مشعل القحطاني",
          proctorSubjects: ["الأحياء"],
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(PROCTOR_DOUBLE_BOOKED_CODE),
      });

      // Clean fair auto-assignment across a second day
      const autoRes = await callExamProctor(makeCtx(adminA)).autoAssignProctorsFair({
        organizationId: orgAId,
        sessionId: sessionAId,
        candidates: [
          { proctorKey: "t_kin_2026", proctorNameAr: "أ. مشعل القحطاني", teachingSubjects: ["الأحياء"] },
          { proctorKey: "t_eng_1", proctorNameAr: "أ. طارق الإنجليزية", teachingSubjects: ["اللغة الإنجليزية"] },
          { proctorKey: "t_chem_1", proctorNameAr: "أ. سلمان الكيمياء", teachingSubjects: ["الكيمياء"] },
        ],
        scheduleSlots: [
          { examDateIso: "2026-05-11", periodIndex: 1, subjectNameAr: "الكيمياء" },
        ],
      });

      expect(autoRes.createdCount).toBe(2);
      expect(autoRes.unfilledSlots).toHaveLength(0);
      // Chemistry teacher excluded from Chemistry exam, kinship proctor excluded from Committee 1!
      const day2Assignments = autoRes.assignments.filter(a => a.examDateIso === "2026-05-11");
      expect(day2Assignments).toHaveLength(2);
      expect(day2Assignments.some(a => a.proctorKey === "t_chem_1")).toBe(false);
      expect(day2Assignments.find(a => a.committeeId === comm1Id)?.proctorKey).toBe("t_eng_1");
      expect(day2Assignments.find(a => a.committeeId === comm2Id)?.proctorKey).toBe("t_kin_2026");
    });

    it("renders all 23 exam forms HTML & generates real Chromium RTL A4 Commercial PDFs", async () => {
      const db = await getDb();
      const [sessionRow] = await db!
        .select()
        .from(examSessions)
        .where(eq(examSessions.id, sessionAId))
        .limit(1);
      const committees = await db!
        .select()
        .from(examCommittees)
        .where(eq(examCommittees.sessionId, sessionAId));
      const seats = await db!
        .select()
        .from(examSeatAssignments)
        .where(eq(examSeatAssignments.sessionId, sessionAId));
      const proctors = await db!
        .select()
        .from(examProctorAssignments)
        .where(eq(examProctorAssignments.sessionId, sessionAId));

      // Verify all 23 form codes build clean commercial RTL HTML with zero forbidden copy
      for (const code of EXAM_FORM_CODES) {
        const html = buildExamFormPdfHtml({
          formCode: code,
          schoolNameAr: "ثانوية النخبة السحابية",
          session: sessionRow!,
          committees,
          seats,
          proctors,
          issuedDateIso: "2026-05-10",
        });
        expect(html).toContain('dir="rtl"');
        expect(html).toContain(code);
        expect(html).not.toMatch(FORBIDDEN_COPY_PATTERN);
      }

      // Teacher CANNOT export EXM-21 (kinship confidentiality)
      await expect(
        callExamProctor(makeCtx(teacherA)).exportExamFormPdf({
          organizationId: orgAId,
          sessionId: sessionAId,
          formCode: "EXM-21",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Real Chromium PDF render for EXM-03 (Door Roster) & EXM-11 (Proctor Schedule)
      const pdfDoor = await callExamProctor(makeCtx(adminA)).exportExamFormPdf({
        organizationId: orgAId,
        sessionId: sessionAId,
        formCode: "EXM-03",
        committeeId: comm1Id,
      });
      expect(pdfDoor.mimeType).toBe("application/pdf");
      expect(pdfDoor.bytes).toBeGreaterThan(4000);
      const headerDoor = Buffer.from(pdfDoor.pdfBase64, "base64").subarray(0, 5).toString("ascii");
      expect(headerDoor).toBe("%PDF-");
      expect(pdfDoor.html).toContain("كشف المناداة وأرقام الجلوس للجنة");
      expect(pdfDoor.html).toContain(studentInComm1Code);
      expect(pdfDoor.html).not.toMatch(FORBIDDEN_COPY_PATTERN);

      const pdfProctor = await callExamProctor(makeCtx(adminA)).exportExamFormPdf({
        organizationId: orgAId,
        sessionId: sessionAId,
        formCode: "EXM-11",
      });
      expect(pdfProctor.bytes).toBeGreaterThan(4000);
      expect(Buffer.from(pdfProctor.pdfBase64, "base64").subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(pdfProctor.html).toContain("أ. طارق الإنجليزية");
    }, 30_000);

    it("serves public /p/exam-seat/:token (KS-14) with rate limiting & ZERO cross-student or kinship PII leak", async () => {
      // 1) Public session header contains ZERO student or kinship data
      const info = await callExamProctor(makeCtx(null, "10.92.12.50")).getPublicExamSessionInfo({
        token: sessionAToken,
      });
      expect(info.sessionTitleAr).toContain("الاختبارات النهائية");
      const infoSerialized = JSON.stringify(info);
      expect(infoSerialized).not.toContain(studentInComm1Code);
      expect(infoSerialized).not.toContain(studentInComm2Code);
      expect(infoSerialized).not.toContain("t_kin_2026");

      // 2) Public student seat lookup returns ONLY that student's seat/room/floor/session
      const seat = await callExamProctor(makeCtx(null, "10.92.12.51")).lookupPublicExamSeat({
        token: sessionAToken,
        studentCode: studentInComm1Code,
      });
      expect(seat.found).toBe(true);
      expect(seat.studentCode).toBe(studentInComm1Code);
      expect(seat.committeeNumber).toBe(1);
      expect(seat.roomLabelAr).toContain("قاعة 101");
      expect(seat.floorNumber).toBe(0);
      expect(seat.seatNumber.length).toBeGreaterThan(0);

      // Strict Zero-Leak assertions: ZERO other students, ZERO proctors, ZERO kinship data!
      const serialized = JSON.stringify(seat);
      expect(serialized).not.toContain(studentInComm2Code);
      expect(serialized).not.toContain("t_kin_2026");
      expect(serialized).not.toContain("مشعل القحطاني");
      expect(serialized).not.toContain("طارق الإنجليزية");
      expect(serialized).not.toContain("kinship");

      // 2b) Lookup by Western seatNumber & Arabic-Indic seatNumber (e.g., "١٠٠١")
      const byWesternSeat = await callExamProctor(makeCtx(null, "10.92.12.53")).lookupPublicExamSeat({
        token: sessionAToken,
        studentCode: seat.seatNumber,
      });
      expect(byWesternSeat.studentCode).toBe(studentInComm1Code);
      expect(byWesternSeat.seatNumber).toBe(seat.seatNumber);

      const arabicIndicSeatNumber = seat.seatNumber.replace(
        /[0-9]/g,
        d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!,
      );
      const byArabicIndicSeat = await callExamProctor(
        makeCtx(null, "10.92.12.54"),
      ).lookupPublicExamSeat({
        token: sessionAToken,
        studentCode: arabicIndicSeatNumber,
      });
      expect(byArabicIndicSeat.found).toBe(true);
      expect(byArabicIndicSeat.studentCode).toBe(studentInComm1Code);
      expect(byArabicIndicSeat.seatNumber).toBe(seat.seatNumber);
      expect(byArabicIndicSeat.committeeNumber).toBe(1);
      expect(JSON.stringify(byArabicIndicSeat)).not.toContain(studentInComm2Code);
      expect(JSON.stringify(byArabicIndicSeat)).not.toContain("t_kin_2026");

      // 3) Unknown student code -> NOT_FOUND
      await expect(
        callExamProctor(makeCtx(null, "10.92.12.52")).lookupPublicExamSeat({
          token: sessionAToken,
          studentCode: "NON-EXISTENT-999",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // 4) Strict Rate-Limit enforcement
      resetExamProctorRateLimitersForTests({ maxIpAttempts: 2, maxTokenAttempts: 10 });
      await callExamProctor(makeCtx(null, "10.92.12.77")).lookupPublicExamSeat({
        token: sessionAToken,
        studentCode: studentInComm1Code,
      });
      await callExamProctor(makeCtx(null, "10.92.12.77")).lookupPublicExamSeat({
        token: sessionAToken,
        studentCode: studentInComm1Code,
      });
      await expect(
        callExamProctor(makeCtx(null, "10.92.12.77")).lookupPublicExamSeat({
          token: sessionAToken,
          studentCode: studentInComm1Code,
        }),
      ).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: expect.stringContaining(EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE),
      });
    });

    it("blocks cross-org IDOR across sessions, committees, proctor assignments, kinship & PDF export", async () => {
      // Org B admin cannot access Org A's session, committees, kinship declarations, or PDFs
      await expect(
        callExamProctor(makeCtx(adminB)).listProctorAssignments({
          organizationId: orgBId,
          sessionId: sessionAId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callExamProctor(makeCtx(adminB)).addCommittee({
          organizationId: orgBId,
          sessionId: sessionAId,
          committeeNumber: 9,
          nameAr: "لجنة متسللة",
          roomLabelAr: "قاعة 999",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callExamProctor(makeCtx(adminB)).deleteKinshipDeclaration({
          organizationId: orgBId,
          declarationId: kinshipDeclId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callExamProctor(makeCtx(adminB)).exportExamFormPdf({
          organizationId: orgBId,
          sessionId: sessionAId,
          formCode: "EXM-03",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Org B admin requesting Org A's organizationId directly -> FORBIDDEN
      await expect(
        callExamProctor(makeCtx(adminB)).listSessions({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Org A admin cleanly deletes the kinship declaration
      const del = await callExamProctor(makeCtx(adminA)).deleteKinshipDeclaration({
        organizationId: orgAId,
        declarationId: kinshipDeclId,
      });
      expect(del.deleted).toBe(true);
    });
  },
);

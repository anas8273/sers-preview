import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  organizations,
  reviews,
  standardVersions,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { shareGrants, workAssignments } from "../drizzle/school-modules";
import {
  ROLE_PACK_IDS,
  ROLE_PACK_LIST,
  ROLE_PACK_REGISTRY,
  getRolePack,
  isValidRolePackId,
} from "../shared/role-pack-registry";
import {
  buildSmartEvidenceCoverage,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";
import {
  evaluateWorkReadiness,
  formatScanStatusAr,
  formatVerificationStatusAr,
  normalizeWorkAssetRole,
} from "../shared/evidence-readiness";
import {
  computeSelfEvaluationSummary,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  type SelfEvaluationFrozenSnapshot,
} from "../shared/self-evaluation";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import {
  buildImprovementReportDraft,
  saveSelfEvaluationCycleForUser,
  SELF_EVALUATION_CYCLE_BLOCK,
} from "./self-evaluation-db";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { sanitizeStudentPiiText } from "./share-grant-db";
import { shareGrantRouter } from "./share-grant-router";
import { getSmartEvidenceMatrixForUser } from "./standards-db";
import { linkAssetToWorkForUser } from "./domain-db";
import { projectPortfolioSnapshot } from "./public-output-service";

describe("M5b contracts", () => {
  it("exposes all 16 official Saudi school role packs with valid metadata", () => {
    expect(ROLE_PACK_IDS).toHaveLength(16);
    expect(ROLE_PACK_LIST).toHaveLength(16);
    expect(isValidRolePackId("teacher-general")).toBe(true);
    expect(isValidRolePackId("gifted-coordinator")).toBe(true);
    expect(isValidRolePackId("nonexistent-role")).toBe(false);
    expect(getRolePack("teacher-general")?.titleAr).toContain("معلم");
    expect(ROLE_PACK_REGISTRY["gifted-coordinator"].moduleCodes.length).toBeGreaterThan(0);
  });

  it("strips student PII patterns cleanly for ShareGrant personal reuse", () => {
    const clean = sanitizeStudentPiiText("ورشة تفعيل مهارات التفكير الإبداعي — الصف السادس");
    expect(clean.hadPii).toBe(false);
    expect(clean.sanitized).toContain("ورشة تفعيل مهارات التفكير الإبداعي");

    const dirty = sanitizeStudentPiiText(
      "اسم الطالب: محمد الأحمد، الهوية 1098765432، الجوال 0551234567، البريد stu@school.sa",
    );
    expect(dirty.hadPii).toBe(true);
    expect(dirty.sanitized).not.toContain("محمد الأحمد");
    expect(dirty.sanitized).not.toContain("1098765432");
    expect(dirty.sanitized).not.toContain("0551234567");
    expect(dirty.sanitized).not.toContain("stu@school.sa");
  });

  it("projects selective portfolio ShareGrant snapshots strictly to selectedItemIds while preserving introduction (P1-03)", () => {
    const snapshot = {
      schemaVersion: 1,
      kind: "portfolio",
      work: { id: 10, title: "ملف إنجاز معلم", ownerType: "organization" },
      portfolioDraft: {
        schemaVersion: 1,
        revision: 3,
        introduction: "الاسم: أ. خالد السبيعي — الشهادات والإنجازات والأهداف المهنية",
        entries: [
          { id: "e1", kind: "asset", refId: 101, sectionTitle: "الشواهد", sortOrder: 0 },
          { id: "e2", kind: "work", refId: 202, sectionTitle: "التقارير", sortOrder: 1 },
        ],
      },
      resolvedReferences: [
        { id: "e1", kind: "asset", refId: 101, sectionTitle: "الشواهد", title: "شاهد منتقى" },
        { id: "e2", kind: "work", refId: 202, sectionTitle: "التقارير", title: "تقرير سري غير مشارك" },
      ],
    };

    const selective = projectPortfolioSnapshot(snapshot, ["e1"]);
    expect(selective).toBeTruthy();
    expect(selective?.selective).toBe(true);
    expect(selective?.introduction).toBe("الاسم: أ. خالد السبيعي — الشهادات والإنجازات والأهداف المهنية");
    expect(selective?.items).toHaveLength(1);
    expect(selective?.items.map(i => i.id)).toEqual(["e1"]);
    expect(JSON.stringify(selective)).not.toContain("تقرير سري غير مشارك");

    expect(projectPortfolioSnapshot(snapshot, ["nonexistent"])).toBeUndefined();
  });

  it("separates technical scan status from human verification and excludes rejected_relevance from coverage", () => {
    expect(normalizeWorkAssetRole("evidence")).toBe("supporting_material");
    expect(normalizeWorkAssetRole("execution_proof")).toBe("execution_proof");
    expect(formatScanStatusAr("clean", "file")).toBe("فحص تقني سليم");
    expect(formatVerificationStatusAr("verified", "المشرف التربوي")).toContain("المشرف التربوي");

    const pendingReadiness = evaluateWorkReadiness({
      workType: "report",
      hasAcademicContext: true,
      hasSubstantiveContent: true,
      linkedAssets: [
        { id: 1, kind: "file", role: "execution_proof", scanStatus: "clean", verificationStatus: "pending_review" },
      ],
    });
    expect(pendingReadiness.verificationBadge).toBe("بانتظار التحقق البشري");
    expect(pendingReadiness.humanVerificationSummary.hasExecutionProof).toBe(true);
    expect(pendingReadiness.humanVerificationSummary.verifiedCount).toBe(0);

    const rejectedReadiness = evaluateWorkReadiness({
      workType: "report",
      hasAcademicContext: true,
      hasSubstantiveContent: true,
      linkedAssets: [
        { id: 1, kind: "file", role: "execution_proof", scanStatus: "clean", verificationStatus: "rejected_relevance" },
      ],
    });
    expect(rejectedReadiness.verificationBadge).toBe("يتضمن شاهدًا مرفوضًا لعدم الصلة");
    expect(rejectedReadiness.humanVerificationSummary.rejectedCount).toBe(1);
    expect(rejectedReadiness.humanVerificationSummary.verifiedCount).toBe(0);

    const verifiedReadiness = evaluateWorkReadiness({
      workType: "report",
      hasAcademicContext: true,
      hasSubstantiveContent: true,
      linkedAssets: [
        { id: 1, kind: "file", role: "execution_proof", scanStatus: "clean", verificationStatus: "verified" },
      ],
    });
    expect(verifiedReadiness.verificationBadge).toBe("شواهد موثقة بشريًا");
    expect(verifiedReadiness.humanVerificationSummary.verifiedCount).toBe(1);

    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      seed => seed.packId === TEACHER_PERFORMANCE_MODEL.packId && seed.version === TEACHER_PERFORMANCE_MODEL.version,
    );
    const matrix = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: [
        {
          id: 1,
          standardKey: teacherSeeds[0]!.standardKey,
          version: TEACHER_PERFORMANCE_MODEL.version,
          title: teacherSeeds[0]!.title,
        },
        {
          id: 2,
          standardKey: teacherSeeds[1]!.standardKey,
          version: TEACHER_PERFORMANCE_MODEL.version,
          title: teacherSeeds[1]!.title,
        },
      ],
      assets: [
        { id: 11, title: "ملف سليم لكنه مرفوض", kind: "file", scanStatus: "clean" },
        { id: 12, title: "ملف موثق", kind: "file", scanStatus: "clean" },
      ],
      links: [
        { assetId: 11, standardVersionId: 1, note: null, verificationStatus: "rejected_relevance" },
        { assetId: 12, standardVersionId: 2, note: null, verificationStatus: "verified" },
      ],
    });
    expect(matrix.coveredStandards).toBe(1);
    expect(matrix.verifiedStandards).toBe(1);
    expect(matrix.rows[0]?.status).toBe("rejected_relevance");
    expect(matrix.rows[1]?.status).toBe("verified_proof");
  });

  it("enforces SE-IMPROVE post-measure closure rules and preserves planned status on report creation", () => {
    const normalizedLegacy = normalizeSelfEvaluationDraft({
      schemaVersion: 1,
      revision: 1,
      assessments: {},
      improvementActions: [
        {
          id: "act-legacy",
          indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
          goal: "رفع إتقان القراءة",
          action: "حصة علاجية أسبوعية",
          ownerName: "أ. سارة",
          dueDate: "2026-06-01",
          status: "completed",
          linkedWorkItemId: null,
        },
      ],
    });
    expect(normalizedLegacy.improvementActions[0]?.status).toBe("executed_pending_measure");

    expect(() =>
      normalizeSelfEvaluationDraft(
        {
          schemaVersion: 1,
          revision: 1,
          assessments: {},
          improvementActions: [
            {
              id: "act-close-fail",
              indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
              goal: "رفع مهارة الحساب",
              action: "ورشة تطبيقية",
              status: "closed",
            },
          ],
        },
        { strictValidation: true },
      ),
    ).toThrow(/القياس البعدي/);

    const draftReport = buildImprovementReportDraft({
      id: "act-1",
      indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
      goal: "رفع نواتج القراءة",
      action: "تطبيق مسابقة القارئ الماهر",
      ownerName: "معلم اللغة العربية",
      dueDate: "2026-05-15",
      status: "planned",
      linkedWorkItemId: null,
      unit: "٪",
      baseline: 62,
      target: 85,
    });
    expect(draftReport.fields.objectives).toContain("القياس القبلي (الأساس): 62 ٪");
    expect(draftReport.fields.objectives).toContain("المستهدف: 85 ٪");

    const summary = computeSelfEvaluationSummary({
      schemaVersion: 2,
      frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
      schoolCategory: "government",
      revision: 1,
      executiveSummary: "",
      committeeMembers: [],
      assessments: {
        [SELF_EVALUATION_INDICATORS[0]!.key]: {
          indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
          level: 3,
          rationale: "توثيق مبدئي",
          evidenceAssetIds: [],
        },
      },
      improvementActions: normalizedLegacy.improvementActions,
      updatedAt: new Date().toISOString(),
    });
    expect(summary.totalIndicators).toBe(48);
    expect(summary.ratedIndicators).toBe(1);
    expect(summary.overallReadinessPercent).toBeNull();
    expect(summary.actionCounts.executed_pending_measure).toBe(1);
    expect(summary.actionCounts.closed).toBe(0);
  });

  it("renders frozen SE-CYCLE HTML and DOCX with explicit 1/48 denominator, reference_unverified, and null readiness", async () => {
    const draft = normalizeSelfEvaluationDraft({
      schemaVersion: 2,
      frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
      schoolCategory: "government",
      revision: 2,
      executiveSummary: "ملخص تنفيذي لدورة التقييم.",
      committeeMembers: [],
      assessments: {
        [SELF_EVALUATION_INDICATORS[0]!.key]: {
          indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
          level: 3,
          rationale: "متحقق جزئيًا",
          evidenceAssetIds: [11],
        },
      },
      improvementActions: [
        {
          id: "act-1",
          indicatorKey: SELF_EVALUATION_INDICATORS[0]!.key,
          goal: "تعزيز الانضباط",
          action: "تفعيل برنامج الحضور الصباحي",
          ownerName: "وكيل شؤون الطلاب",
          dueDate: "2026-06-01",
          status: "executed_pending_measure",
          linkedWorkItemId: null,
          unit: "٪",
          baseline: 70,
          target: 90,
          postMeasure: null,
        },
      ],
    });
    const seSnapshot: SelfEvaluationFrozenSnapshot = {
      schemaVersion: 2,
      kind: "self_evaluation",
      frameworkMeta: SELF_EVALUATION_FRAMEWORK_META,
      work: {
        id: 500,
        title: "التقويم الذاتي المدرسي ١٤٤٧",
        ownerType: "organization",
        ownerUserId: null,
        ownerOrganizationId: 1,
      },
      academicContext: null,
      cycle: {
        schoolCategory: "government",
        executiveSummary: draft.executiveSummary,
        committeeMembers: draft.committeeMembers,
        assessments: draft.assessments,
        improvementActions: draft.improvementActions,
        summary: computeSelfEvaluationSummary(draft),
      },
      evidenceAssets: [
        {
          id: 11,
          title: "سجل خطة العمل",
          kind: "file",
        },
      ],
      capturedAt: "2026-11-28T01:00:00.000Z",
    };

    const html = renderReportWorkVersionHtml(seSnapshot, 1);
    expect(html).toContain("1 / 48");
    expect(html).toContain("reference_unverified");
    expect(html).toContain("غير محتسبة");

    const docx = await renderReportWorkVersionDocx(seSnapshot, 1);
    expect(Buffer.isBuffer(docx)).toBe(true);
    expect(docx.length).toBeGreaterThan(2000);
  });

  describe("Iteration 2 security & hardening unit tests", () => {
    function makeTableRouterDb(
      selectHandler: (table: unknown, callIndex: number) => unknown[],
      updateRecorder?: Array<{ table: unknown; values: Record<string, unknown> }>,
    ) {
      let selectIdx = 0;
      const makeChain = (rows: unknown[]) => {
        const chain: any = {
          innerJoin: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          for: () => Promise.resolve(rows),
          then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
            Promise.resolve(rows).then(resolve, reject),
        };
        return chain;
      };

      const txOrDb: any = {
        select: () => ({
          from: (table: unknown) => makeChain(selectHandler(table, selectIdx++)),
        }),
        update: (table: unknown) => ({
          set: (values: Record<string, unknown>) => {
            updateRecorder?.push({ table, values });
            return {
              where: () => Promise.resolve([{ affectedRows: 1 }]),
            };
          },
        }),
        insert: () => ({
          values: () => {
            const p: any = Promise.resolve([{ insertId: 1 }]);
            p.onDuplicateKeyUpdate = () => Promise.resolve([{ insertId: 1 }]);
            return p;
          },
        }),
        delete: () => ({
          where: () => Promise.resolve([{ affectedRows: 1 }]),
        }),
        transaction: async (fn: (tx: any) => Promise<unknown>) => fn(txOrDb),
      };
      return txOrDb;
    }

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("rejects anonymous and wrong-user shareGrant.resolve on granteeType=user grants", async () => {
      const token = "u".repeat(32);
      const userGrant = {
        id: 11,
        organizationId: 10,
        createdByUserId: 1,
        sourceType: "portfolio_items",
        sourceId: 55,
        granteeType: "user",
        granteeUserId: 7,
        token,
        passwordHash: null,
        purpose: "portfolio_item_read",
        selectedItemIds: ["e1"],
        sanitizedTitle: "ملف منتقى لمستخدم محدد",
        sanitizedSummary: null,
        piiStripped: true,
        approvedByUserId: 1,
        approvedAt: new Date(),
        expiresAt: null,
        revokedAt: null,
        revokedByUserId: null,
        createdAt: new Date(),
      };
      const db = makeTableRouterDb(table => {
        if (table === shareGrants) return [userGrant];
        if (table === workVersions) {
          return [
            {
              version: {
                id: 55,
                workItemId: 20,
                versionNumber: 1,
                snapshot: {
                  schemaVersion: 1,
                  kind: "portfolio",
                  work: { id: 20, title: "ملف", ownerType: "personal" },
                  portfolioDraft: {
                    schemaVersion: 1,
                    revision: 1,
                    introduction: "مقدمة خاصة",
                    entries: [{ id: "e1", kind: "asset", refId: 1, sectionTitle: "الشواهد" }],
                  },
                  resolvedReferences: [{ id: "e1", kind: "asset", refId: 1, sectionTitle: "الشواهد", title: "شاهد ١" }],
                },
              },
              work: { id: 20, ownerType: "personal", deletedAt: null },
            },
          ];
        }
        return [];
      });
      mockGetDb.mockResolvedValue(db);

      const anonCaller = shareGrantRouter.createCaller({
        user: null,
        req: { ip: "127.0.0.1" } as any,
        res: {} as any,
      });
      await expect(anonCaller.resolve({ token })).rejects.toMatchObject({ code: "FORBIDDEN" });

      const otherUserCaller = shareGrantRouter.createCaller({
        user: { id: 9, openId: "other", name: "مستخدم آخر", role: "user" } as any,
        req: { ip: "127.0.0.1" } as any,
        res: {} as any,
      });
      await expect(otherUserCaller.resolve({ token })).rejects.toMatchObject({ code: "FORBIDDEN" });

      const intendedCaller = shareGrantRouter.createCaller({
        user: { id: 7, openId: "target", name: "المستفيد", role: "user" } as any,
        req: { ip: "127.0.0.1" } as any,
        res: {} as any,
      });
      const okRes = await intendedCaller.resolve({ token });
      expect(okRes.grantId).toBe(11);
      expect(okRes.portfolio.items.map(i => i.id)).toEqual(["e1"]);
    });

    it("strips student PII from asset_standard_links.note in standards.coverageMatrix for ShareGrant-reused assets", async () => {
      const teacherSeed = OFFICIAL_SAUDI_STANDARD_SEEDS.find(
        s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
      )!;
      const db = makeTableRouterDb((table, idx) => {
        if (table === standardVersions) {
          return [
            {
              id: 501,
              standardKey: teacherSeed.standardKey,
              version: teacherSeed.version,
              title: teacherSeed.title,
              data: { packId: teacherSeed.packId, weightPercent: teacherSeed.weightPercent },
              isActive: true,
            },
          ];
        }
        if (table === memberships) return [];
        if (table === assets && idx <= 3) return [];
        if (table === shareGrants) {
          return [
            {
              grant: {
                id: 88,
                organizationId: 10,
                sourceType: "asset",
                sourceId: 300,
                granteeType: "user",
                granteeUserId: 2,
                purpose: "personal_performance_reuse",
                sanitizedTitle: "شاهد مدرسي مأذون",
                sanitizedSummary: "ملخص منزوع البيانات",
                piiStripped: true,
                approvedByUserId: 1,
                approvedAt: new Date(),
                expiresAt: null,
                revokedAt: null,
                createdAt: new Date(),
              },
              asset: {
                id: 300,
                title: "شاهد مدرسي",
                kind: "text",
                mimeType: null,
                ownerType: "organization",
                ownerOrganizationId: 10,
              },
              orgName: "مدرسة التميز",
              approverName: "القائد",
              intentState: null,
              intentTombstonedAt: null,
            },
          ];
        }
        if (table === assetStandardLinks) {
          return [
            {
              assetId: 300,
              standardVersionId: 501,
              note: "اسم الطالب: سعد القحطاني، 0501234567",
              verificationStatus: "verified",
              verifiedByName: "المشرف",
              verifiedAt: new Date(),
              observedAt: null,
            },
          ];
        }
        return [];
      });
      mockGetDb.mockResolvedValue(db);

      const matrix = await getSmartEvidenceMatrixForUser(2, TEACHER_PERFORMANCE_MODEL.packId);
      const serialized = JSON.stringify(matrix);
      expect(serialized).not.toContain("سعد القحطاني");
      expect(serialized).not.toContain("0501234567");
      expect(matrix.rows[0]?.linkedAssets[0]?.note).toContain("[بيانات طالب محجوبة]");
      expect(matrix.rows[0]?.linkedAssets[0]?.viaShareGrant).toBe(true);
    });

    it("resets verificationStatus to pending_review when caption is updated in linkAssetToWorkForUser", async () => {
      const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
      const db = makeTableRouterDb(table => {
        if (table === workItems) {
          return [
            {
              id: 40,
              ownerType: "organization",
              ownerUserId: null,
              ownerOrganizationId: 10,
              assignmentId: null,
              status: "draft",
              deletedAt: null,
              metadata: null,
            },
          ];
        }
        if (table === organizations) return [{ id: 10, status: "active" }];
        if (table === memberships) {
          return [{ organizationId: 10, userId: 2, role: "member", status: "active" }];
        }
        if (table === assets) {
          return [
            {
              id: 90,
              ownerType: "organization",
              ownerUserId: null,
              ownerOrganizationId: 10,
              deletedAt: null,
            },
          ];
        }
        if (table === workAssetLinks) {
          return [
            {
              id: 12,
              workItemId: 40,
              assetId: 90,
              role: "execution_proof",
              caption: "وصف قديم",
              observedAt: null,
              verificationStatus: "verified",
              verifiedByUserId: 5,
              verifiedAt: new Date(),
              verificationNote: "معتمد",
            },
          ];
        }
        return [];
      }, updates);
      mockGetDb.mockResolvedValue(db);

      await linkAssetToWorkForUser(2, {
        workItemId: 40,
        assetId: 90,
        role: "execution_proof",
        caption: "وصف معدّل يغيّر دلالة الشاهد",
      });

      const linkUpdate = updates.find(u => u.table === workAssetLinks);
      expect(linkUpdate).toBeDefined();
      expect(linkUpdate?.values.verificationStatus).toBe("pending_review");
      expect(linkUpdate?.values.verifiedByUserId).toBeNull();
      expect(linkUpdate?.values.verifiedAt).toBeNull();
    });

    it("rejects personal or cross-organization ImprovementAction.assignmentId in saveSelfEvaluationCycleForUser", async () => {
      const indicatorKey = SELF_EVALUATION_INDICATORS[0]!.key;
      const personalDb = makeTableRouterDb(table => {
        if (table === workItems) {
          return [
            {
              id: 50,
              type: "portfolio",
              ownerType: "personal",
              ownerUserId: 2,
              ownerOrganizationId: null,
              status: "draft",
              deletedAt: null,
              metadata: { module: "self_evaluation" },
            },
          ];
        }
        if (table === users) return [{ id: 2 }];
        if (table === contentBlocks) {
          return [
            {
              id: 1,
              workItemId: 50,
              blockType: SELF_EVALUATION_CYCLE_BLOCK,
              data: { schemaVersion: 2, revision: 1, assessments: {}, improvementActions: [] },
            },
          ];
        }
        return [];
      });
      mockGetDb.mockResolvedValue(personalDb);

      await expect(
        saveSelfEvaluationCycleForUser(2, {
          workItemId: 50,
          expectedRevision: 1,
          executiveSummary: "",
          assessments: {},
          improvementActions: [
            {
              id: "act-p1",
              indicatorKey,
              goal: "تحسين الأداء",
              action: "تنفيذ مبادرة",
              ownerName: "أ. أحمد",
              assignmentId: 77,
              dueDate: "2026-06-01",
              status: "planned",
              linkedWorkItemId: null,
            },
          ],
        }),
      ).rejects.toThrow(/تكليف مدرسي/);

      const crossOrgDb = makeTableRouterDb(table => {
        if (table === workItems) {
          return [
            {
              id: 51,
              type: "portfolio",
              ownerType: "organization",
              ownerUserId: null,
              ownerOrganizationId: 10,
              status: "draft",
              deletedAt: null,
              metadata: { module: "self_evaluation" },
            },
          ];
        }
        if (table === organizations) return [{ id: 10, status: "active" }];
        if (table === memberships) {
          return [{ userId: 1, organizationId: 10, role: "owner", status: "active" }];
        }
        if (table === contentBlocks) {
          return [
            {
              id: 2,
              workItemId: 51,
              blockType: SELF_EVALUATION_CYCLE_BLOCK,
              data: { schemaVersion: 2, revision: 1, assessments: {}, improvementActions: [] },
            },
          ];
        }
        if (table === workAssignments) {
          return [{ id: 77, organizationId: 999 }];
        }
        return [];
      });
      mockGetDb.mockResolvedValue(crossOrgDb);

      await expect(
        saveSelfEvaluationCycleForUser(1, {
          workItemId: 51,
          expectedRevision: 1,
          executiveSummary: "",
          assessments: {},
          improvementActions: [
            {
              id: "act-o1",
              indicatorKey,
              goal: "تحسين الأداء",
              action: "تنفيذ مبادرة",
              ownerName: "أ. أحمد",
              assignmentId: 77,
              dueDate: "2026-06-01",
              status: "planned",
              linkedWorkItemId: null,
            },
          ],
        }),
      ).rejects.toThrow(/لا يتبع هذه المدرسة/);
    });
  });
});

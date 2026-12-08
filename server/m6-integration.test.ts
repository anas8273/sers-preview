import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  organizations,
  outputs,
  reviews,
  standardVersions,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users, type User } from "../drizzle/schema";
import { shareGrants, workAssignments } from "../drizzle/school-modules";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { reportDraftRouter } from "./report-draft-router";
import { shareGrantRouter } from "./share-grant-router";
import { standardsRouter } from "./standards-router";
import { generatePrivatePptxForWorkVersion, generatePrivateXlsxForWorkVersion, hasRevokedRendererArtifact } from "./work-version-output-service";
import { REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M6 MySQL integration — Outputs (xlsx/pptx), Report Assistant, Smart Evidence & M5b Follow-ups", () => {
  let principal!: User;
  let teacher!: User;
  let reviewer!: User;
  let orgId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      assignment: assignmentRouter.createCaller(ctx),
      shareGrant: shareGrantRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
      reportDraft: reportDraftRouter.createCaller(ctx),
      standards: standardsRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;
    const scopedWorks = await db
      .select({ id: workItems.id })
      .from(workItems)
      .where(
        or(
          inArray(workItems.creatorUserId, createdUserIds),
          createdOrgIds.length ? inArray(workItems.ownerOrganizationId, createdOrgIds) : eq(workItems.id, -1),
        ),
      );
    const workIds = scopedWorks.map(w => w.id);
    if (workIds.length) {
      const vers = await db.select({ id: workVersions.id }).from(workVersions).where(inArray(workVersions.workItemId, workIds));
      const vIds = vers.map(v => v.id);
      if (vIds.length) {
        await db.delete(reviews).where(inArray(reviews.workVersionId, vIds));
        await db.delete(outputs).where(inArray(outputs.workVersionId, vIds));
        await db.delete(workVersions).where(inArray(workVersions.id, vIds));
      }
      await db.delete(workAssetLinks).where(inArray(workAssetLinks.workItemId, workIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }
    if (createdOrgIds.length) {
      await db.delete(shareGrants).where(inArray(shareGrants.organizationId, createdOrgIds));
      await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
    }
    const scopedAssets = await db
      .select({ id: assets.id })
      .from(assets)
      .where(
        or(
          inArray(assets.creatorUserId, createdUserIds),
          createdOrgIds.length ? inArray(assets.ownerOrganizationId, createdOrgIds) : eq(assets.id, -1),
        ),
      );
    if (scopedAssets.length) {
      await db.delete(assetStandardLinks).where(inArray(assetStandardLinks.assetId, scopedAssets.map(a => a.id)));
      await db.delete(assets).where(inArray(assets.id, scopedAssets.map(a => a.id)));
    }
    if (createdUserIds.length) {
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
    }
    if (createdOrgIds.length) {
      await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  }

  beforeAll(async () => {
    await assertDisposableMySQL();
    const db = (await getDb())!;
    const suffix = randomUUID().slice(0, 8);
    const makeUser = async (name: string) => {
      const [res] = await db.insert(users).values({
        openId: `m6-${suffix}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        email: `${suffix}-${Math.random().toString(36).slice(2, 6)}@example.test`,
        role: "user",
      });
      const id = Number(res.insertId);
      createdUserIds.push(id);
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u!;
    };
    principal = await makeUser("مدير المدرسة");
    teacher = await makeUser("معلم المبادرة");
    reviewer = await makeUser("المراجع المستقل");

    const [orgRes] = await db.insert(organizations).values({ name: `مدرسة M6 ${suffix}`, status: "active" });
    orgId = Number(orgRes.insertId);
    createdOrgIds.push(orgId);
    await db.insert(memberships).values([
      { organizationId: orgId, userId: principal.id, role: "owner", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: teacher.id, role: "member", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: reviewer.id, role: "reviewer", status: "active", invitationAccepted: true },
    ]);

    await callers(principal).standards.seedOfficialPacks({ packId: "saudi-teacher-performance-11" });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("supports xlsx/pptx WorkVersion private output creation and revocation invariants", async () => {
    const t = callers(teacher);
    const work = (await t.domain.work.create({ title: "ورشة قراءة", type: "report", ownerType: "personal" }))!;
    expect(work).toBeDefined();
    await t.reportDraft.save({
      workItemId: work.id,
      expectedRevision: 0,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: "custom",
      templateVersionId: "custom@1",
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS.custom.fields.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
        ...(f.options !== undefined ? { options: [...f.options] } : {}),
        ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
        ...(f.rows !== undefined ? { rows: f.rows } : {}),
      })),
      fields: { summary: "حضر 8 من أصل 12 طالباً", impact: "لم يُقَس" },
      evidenceAssetIds: [],
    });
    await t.reportDraft.switchTemplate({
      workItemId: work.id,
      expectedRevision: 1,
      targetTemplateId: "workshop-report",
      unmappedStrategy: "append_to_summary",
    });
    const version = await t.reportDraft.createVersion({ workItemId: work.id, expectedRevision: 2, reason: "نسخة أولى" });

    const memoryStore = new Map<string, Buffer>();
    const deps = {
      putStorage: async (key: string, data: Buffer | Uint8Array | string) => {
        memoryStore.set(key, Buffer.isBuffer(data) ? data : Buffer.from(data));
        return { key, url: "" };
      },
      getStorage: async (key: string) => {
        if (!memoryStore.has(key)) throw new Error("missing");
        return { key, url: "" };
      },
    };

    const xlsxOut = await generatePrivateXlsxForWorkVersion(teacher.id, version.id, {
      ...deps,
      renderXlsx: async (snap, ver) => (await import("./xlsx-exporter")).exportStructuredXlsx({
        title: `تقرير-${ver}`,
        rows: [{ item: "الحضور", value: String((snap as { kind?: string }).kind ?? "report") }],
      }).then(r => r.buffer),
    });
    expect(xlsxOut?.type).toBe("xlsx");

    const pptxOut = await generatePrivatePptxForWorkVersion(teacher.id, version.id, {
      ...deps,
      renderPptx: async (_snap, ver) => (await import("./pptx-exporter")).exportStructuredPptx({
        title: `عرض-${ver}`,
        slides: [{ title: "الشريحة الأولى", bullets: ["نقطة"] }],
      }).then(r => r.buffer),
    });
    expect(pptxOut?.type).toBe("pptx");

    await t.domain.output.revoke({ id: xlsxOut!.outputId });
    expect(await hasRevokedRendererArtifact(version.id, "xlsx", work.id)).toBe(true);
    await expect(
      generatePrivateXlsxForWorkVersion(teacher.id, version.id, {
        ...deps,
        renderXlsx: async () => Buffer.from("nope"),
      }),
    ).rejects.toThrow(/revoked/);
  });

  it("enforces assertActiveAssignmentInTx when reportAssistant persists drafts into org WorkItems", async () => {
    const p = callers(principal);
    const t = callers(teacher);
    const assignment = (await p.assignment.create({
      organizationId: orgId,
      assigneeUserId: teacher.id,
      rolePackId: "teacher-general",
      title: "تكليف معلم الصف السادس",
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000 * 30),
    }))!;
    expect(assignment).toBeDefined();
    const orgWork = (await t.domain.work.create({
      title: "تقرير تكليف",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
      assignmentId: assignment.id,
    }))!;
    expect(orgWork).toBeDefined();
    const applied = await t.domain.reportAssistant.manualDraft({
      promptText: "نفّذنا ورشة قراءة",
      workItemId: orgWork.id,
      expectedRevision: 0,
      confirmApply: true,
    });
    expect(applied.applied).toBe(true);
    expect(applied.savedRevision).toBeGreaterThanOrEqual(1);

    await p.assignment.revoke({ assignmentId: assignment.id });
    await expect(
      t.domain.reportAssistant.manualDraft({
        promptText: "محاولة تعديل بعد السحب",
        workItemId: orgWork.id,
        expectedRevision: applied.savedRevision,
        confirmApply: true,
      }),
    ).rejects.toThrow();
  });

  it("keeps createSupportingMaterial coverage at 0, prevents duplicate links, and sanitizes ShareGrant notes", async () => {
    const p = callers(principal);
    const t = callers(teacher);
    const r = callers(reviewer);

    const supporting = await t.domain.smartEvidence.createSupportingMaterial({
      title: "ورقة عمل كسور 6/أ",
      content: "ورقة عمل تدريبية ستُطبّق الأسبوع القادم",
      standardKey: "SA-TEACHER-PERF-04",
    });
    expect(supporting.role).toBe("supporting_material");
    expect(supporting.observedAt).toBeNull();

    const matrixBefore = await t.standards.coverageMatrix({ packId: "saudi-teacher-performance-11" });
    expect(matrixBefore.coveredStandards).toBe(0);

    // commitLink with role='supporting_material' must also keep coveredStandards at 0
    await t.domain.smartEvidence.commitLink({
      assetId: supporting.asset.id,
      standardKey: "SA-TEACHER-PERF-04",
      role: "supporting_material",
      note: "مادة مساندة مرتبطة عبر المعالج",
    });
    const matrixAfterSupportingCommit = await t.standards.coverageMatrix({ packId: "saudi-teacher-performance-11" });
    expect(matrixAfterSupportingCommit.coveredStandards).toBe(0);

    // Organization asset with PII in standard note, shared via ShareGrant
    const orgAsset = await p.domain.asset.createReference({
      title: "تقرير نشاط مدرسي",
      kind: "text",
      text: "وصف النشاط بدون طلاب",
      ownerType: "organization",
      organizationId: orgId,
    });
    const db = (await getDb())!;
    const [std04] = await db
      .select()
      .from(standardVersions)
      .where(eq(standardVersions.standardKey, "SA-TEACHER-PERF-04"))
      .limit(1);

    await p.standards.linkAsset({
      assetId: orgAsset!.id,
      standardVersionId: std04!.id,
      note: "الطالبة رهف السالم جوالها ٠٥٥١٢٣٤٥٦٧",
    });
    await p.shareGrant.createAssetPersonalReuse({
      assetId: orgAsset!.id,
      granteeUserId: teacher.id,
      piiStripped: true,
    });

    const listForTeacher = await t.standards.listForAsset({ assetId: orgAsset!.id });
    expect(listForTeacher[0]?.note).not.toContain("رهف السالم");
    expect(listForTeacher[0]?.note).not.toContain("٠٥٥١٢٣٤٥٦٧");

    // Duplicate commitLink check & BR01
    const myAsset = await t.domain.asset.createReference({
      title: "صورة تنفيذ حقيقية",
      kind: "text",
      text: "تنفيذ فعلي بتاريخ ٢٠٢٦-١١-١٨",
      ownerType: "organization",
      organizationId: orgId,
    });
    await t.domain.smartEvidence.commitLink({
      assetId: myAsset!.id,
      standardVersionId: std04!.id,
      observedAt: new Date("2026-11-18T00:00:00Z"),
      note: "تطبيق استراتيجية التعلم التعاوني",
    });
    await expect(
      t.domain.smartEvidence.commitLink({
        assetId: myAsset!.id,
        standardVersionId: std04!.id,
      }),
    ).rejects.toThrow();

    // BR01: creator cannot self-verify even if creator has owner/admin/reviewer role
    await expect(
      p.standards.verifyAssetLink({
        assetId: orgAsset!.id,
        standardVersionId: std04!.id,
        decision: "verified",
      }),
    ).rejects.toThrow(/BR01/);

    // Independent reviewer can verify
    const verified = await r.standards.verifyAssetLink({
      assetId: myAsset!.id,
      standardVersionId: std04!.id,
      decision: "verified",
      note: "تم التحقق",
    });
    expect(verified.verificationStatus).toBe("verified");

    // Iteration 3 MySQL isolation: supporting_material cannot be linked via standards.linkAsset or commitLink(execution_proof)
    const [std05] = await db
      .select()
      .from(standardVersions)
      .where(eq(standardVersions.standardKey, "SA-TEACHER-PERF-05"))
      .limit(1);
    expect(std05).toBeDefined();

    await expect(
      t.standards.linkAsset({ assetId: supporting.asset.id, standardVersionId: std05!.id }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      t.domain.smartEvidence.commitLink({
        assetId: supporting.asset.id,
        standardVersionId: std05!.id,
        role: "execution_proof",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      t.domain.smartEvidence.rejectAndAttachManual({
        assetId: supporting.asset.id,
        standardVersionId: std05!.id,
        role: "execution_proof",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const supportingStandardLinks = await db
      .select()
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.assetId, supporting.asset.id));
    expect(supportingStandardLinks).toHaveLength(0);

    const matrixAfterSupportingAttempts = await t.standards.coverageMatrix({ packId: "saudi-teacher-performance-11" });
    expect(matrixAfterSupportingAttempts.coveredStandards).toBe(1); // Only orgAsset via ShareGrant on std04
    const std05Row = matrixAfterSupportingAttempts.rows.find(row => row.standardKey === "SA-TEACHER-PERF-05");
    expect(std05Row?.status).toBe("missing");
    expect(std05Row?.linkedAssets).toHaveLength(0);
  });

  it("enforces ministry-claim & PII guards end-to-end in MySQL manualDraft and transferData", async () => {
    const t = callers(teacher);

    await expect(
      t.domain.reportAssistant.manualDraft({
        promptText: "ورشة قراءة",
        executionDate: "معتمد من الوزارة",
        createWork: { title: "ورشة", ownerType: "personal" },
        confirmApply: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      t.domain.reportAssistant.transferData({
        snippet: "ورشة معتـمد من الوزارة\nحضور 8/12",
        confirmedItemIds: ["attendance_ratio"],
        confirmApply: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const created = await t.domain.reportAssistant.manualDraft({
      promptText: "نفّذنا ورشة قراءة",
      createWork: {
        title: "تقرير مدرسة التميز للطالب خالد 0551234567",
        ownerType: "personal",
      },
      confirmApply: true,
    });
    expect(created.applied).toBe(true);
    const work = await t.domain.work.get({ id: created.workItemId! });
    expect(work?.title).toContain("مدرسة التميز");
    expect(work?.title).not.toContain("خالد");
    expect(work?.title).not.toContain("0551234567");

    const transferred = await t.domain.reportAssistant.transferData({
      snippet: "الطالب خالد 0551234567 حضور 8/12",
      workItemId: created.workItemId!,
      expectedRevision: created.savedRevision,
      confirmedItemIds: ["attendance_ratio"],
      confirmApply: true,
    });
    expect(transferred.applied).toBe(true);
    const savedDraft = await t.reportDraft.get({ workItemId: created.workItemId! });
    expect(JSON.stringify(savedDraft?.draft.fields ?? {})).not.toContain("خالد");
    expect(JSON.stringify(savedDraft?.draft.fields ?? {})).not.toContain("0551234567");

    // Iteration 4: manualDraft with a supporting_material asset coerces work_asset_links.role to "supporting_material" & observedAt to null
    const supportingForDraft = await t.domain.smartEvidence.createSupportingMaterial({
      title: "مذكرة تحضيرية مستقبلية",
      content: "مادة مساندة مرتبطة بمسودة التقرير",
      standardKey: "SA-TEACHER-PERF-04",
    });
    const manualWithSupporting = await t.domain.reportAssistant.manualDraft({
      promptText: "نفّذنا ورشة قراءة",
      evidenceAssetIds: [supportingForDraft.asset.id],
      createWork: { title: "تقرير بمادة مساندة", ownerType: "personal" },
      confirmApply: true,
    });
    expect(manualWithSupporting.applied).toBe(true);
    const db = (await getDb())!;
    const [workLinkRow] = await db
      .select()
      .from(workAssetLinks)
      .where(eq(workAssetLinks.workItemId, manualWithSupporting.workItemId!));
    expect(workLinkRow?.assetId).toBe(supportingForDraft.asset.id);
    expect(workLinkRow?.role).toBe("supporting_material");
    expect(workLinkRow?.observedAt).toBeNull();
  });
});

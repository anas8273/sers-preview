import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { buildSmartEvidenceCoverage, OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import { plainXml, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { accountRouter } from "./account-router";
import { commerceRouter } from "./commerce-router";
import { domainRouter } from "./domain-router";
import { appRouter } from "./root-router";
import { standardsRouter } from "./standards-router";
import { inspectFailedJobForAdmin, redactSupportOutput, supportRouter } from "./support-router";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { buildLocalCandidate } from "../scripts/release/build-local-candidate.mjs";
import { resolveServerMode } from "../scripts/run-e2e-opaque.mjs";
import { getDb } from "./db";
import { auditLogs, users } from "../drizzle/schema";
import {
  assets,
  contentBlocks,
  entitlements,
  memberships,
  notifications,
  organizations,
  products,
  purchases,
  standardVersions,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { shareGrants } from "../drizzle/school-modules";
import { assertDisposableMySQL, resolveDisposableMySQLPort } from "../tests/fixtures/assert-disposable-mysql";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function callerCtx(role: "user" | "admin", id = 999) {
  return {
    user: { id, openId: `test-${role}-${id}`, name: "Test Actor", role } as never,
    req: {} as never,
    res: {} as never,
  };
}

describe("M9 support.inspectFailedJob RBAC & redaction", () => {
  it("rejects non-admin callers with FORBIDDEN (403)", async () => {
    const caller = supportRouter.createCaller(callerCtx("user", 1002));
    await expect(caller.inspectFailedJob({ jobId: "job-fail-1" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("redacts student/minor codes, emails, phones, cookies, DB URLs, API tokens, and school names", () => {
    const dbCreds = `${"mysql"}://root:s3cr3tPass@10.0.0.5:3306/sers_prod`;
    const liveTok = `${"sk"}_${"live"}_51AbCdEfGhIjKlMnOpQrStUvWx`;
    const testTok = `${"sk"}_${"test"}_99XyZaBcDeFgHiJkLmNoPqRs`;
    const ghTok = `${"ghp"}_123456789012345678901234567890123456`;
    const oaiTok = `${"sk"}-projAbCdEfGhIjKlMnOpQr1234`;
    const raw =
      `School=مدرسة السهل التجريبية | STU-01 | OFOQ-02 | KG-01 | SP-02 | EI-03 | ID=1098765432 | email=parent@example.com | phone=+966551234567 | auth=Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload.sig | Cookie: app_session_id=deadbeef12345678 | Set-Cookie: sid=xyz; HttpOnly | db=${dbCreds} | stripe=${liveTok} | test=${testTok} | gh=${ghTok} | oai=${oaiTok}`;
    const redacted = redactSupportOutput(raw, ["مدرسة السهل التجريبية"]);
    expect(redacted).not.toContain("STU-01");
    expect(redacted).not.toContain("OFOQ-02");
    expect(redacted).not.toContain("KG-01");
    expect(redacted).not.toContain("SP-02");
    expect(redacted).not.toContain("EI-03");
    expect(redacted).not.toContain("1098765432");
    expect(redacted).not.toContain("parent@example.com");
    expect(redacted).not.toContain("551234567");
    expect(redacted).not.toContain("secretpayload");
    expect(redacted).not.toContain("deadbeef12345678");
    expect(redacted).not.toContain("sid=xyz");
    expect(redacted).not.toContain("s3cr3tPass");
    expect(redacted).not.toContain("10.0.0.5");
    expect(redacted).not.toContain(liveTok);
    expect(redacted).not.toContain(testTok);
    expect(redacted).not.toContain(ghTok);
    expect(redacted).not.toContain(oaiTok);
    expect(redacted).not.toContain("مدرسة السهل التجريبية");
  });
});

describe("M9 commerce, standards, PDF fail-closed gate & invite contracts", () => {
  it("keeps livePaymentsAllowed=false on commerce.status and rejects direct sandboxPurchase", async () => {
    const caller = commerceRouter.createCaller(callerCtx("user", 1007));
    const status = await caller.status();
    expect(status.livePaymentsAllowed).toBe(false);
    await expect(
      caller.sandboxPurchase({ productId: 1, idempotencyKey: "direct-unwebhooked-1" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("blocks handleSandboxWebhook in display_only mode and rejects missing/magic/invalid HMAC signatures", async () => {
    const prevSandbox = process.env.SERS_COMMERCE_SANDBOX;
    const prevSecret = process.env.SERS_COMMERCE_WEBHOOK_SECRET;
    try {
      process.env.SERS_COMMERCE_SANDBOX = "0";
      process.env.SERS_COMMERCE_WEBHOOK_SECRET = "test-webhook-secret-123";
      const caller = commerceRouter.createCaller(callerCtx("user", 1007));
      await expect(
        caller.handleSandboxWebhook({ productId: 1, idempotencyKey: "wh-display-only" }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      process.env.SERS_COMMERCE_SANDBOX = "1";
      await expect(
        caller.handleSandboxWebhook({ productId: 1, idempotencyKey: "wh-unsigned" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        caller.handleSandboxWebhook({
          productId: 1,
          idempotencyKey: "wh-magic",
          signature: "sandbox-hmac-valid",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        caller.handleSandboxWebhook({
          productId: 1,
          idempotencyKey: "wh-bad-hex",
          signature: "a".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const validSigFor_1_k1 = createHmac("sha256", "test-webhook-secret-123")
        .update("1:k1", "utf8")
        .digest("hex");
      await expect(
        caller.handleSandboxWebhook({
          productId: 999,
          idempotencyKey: "stolen-idem",
          rawPayload: "1:k1",
          signature: validSigFor_1_k1,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const jsonBody1 = JSON.stringify({ productId: 1, idempotencyKey: "k1", organizationId: 2 });
      const validSigJson1 = createHmac("sha256", "test-webhook-secret-123")
        .update(jsonBody1, "utf8")
        .digest("hex");
      await expect(
        caller.handleSandboxWebhook({
          organizationId: 1,
          productId: 1,
          idempotencyKey: "k1",
          rawPayload: jsonBody1,
          signature: validSigJson1,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      if (prevSandbox === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prevSandbox;
      if (prevSecret === undefined) delete process.env.SERS_COMMERCE_WEBHOOK_SECRET;
      else process.env.SERS_COMMERCE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it("rejects global product creation by non-admin callers", async () => {
    const caller = commerceRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.createProduct({ title: "منتج عام غير مصرح", priceSar: 0 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("fails closed with PRECONDITION_FAILED on generatePrivatePdf when storage is unconfigured", async () => {
    const prevDir = process.env.SERS_PRIVATE_STORAGE_DIR;
    const prevUrl = process.env.BUILT_IN_FORGE_API_URL;
    const prevKey = process.env.BUILT_IN_FORGE_API_KEY;
    try {
      delete process.env.SERS_PRIVATE_STORAGE_DIR;
      delete process.env.BUILT_IN_FORGE_API_URL;
      delete process.env.BUILT_IN_FORGE_API_KEY;
      const caller = domainRouter.createCaller(callerCtx("user", 1002));
      await expect(caller.output.generatePrivatePdf({ workVersionId: 1 })).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
    } finally {
      if (prevDir !== undefined) process.env.SERS_PRIVATE_STORAGE_DIR = prevDir;
      if (prevUrl !== undefined) process.env.BUILT_IN_FORGE_API_URL = prevUrl;
      if (prevKey !== undefined) process.env.BUILT_IN_FORGE_API_KEY = prevKey;
    }
  });

  it("rejects blank invitation token cleanly", async () => {
    const caller = accountRouter.createCaller(callerCtx("user", 1018));
    await expect(
      caller.acceptInvitationToken({ token: "   " }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("enforces admin RBAC on domain.standards.publishVersion", async () => {
    const caller = standardsRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.publishVersion({
        packId: "saudi-teacher-performance-11",
        newVersion: "moe-ed3-1449",
        effectiveAcademicYear: "1449",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks createFromLicensedTemplate when simulateExpiredEntitlement is set in non-prod", async () => {
    const caller = commerceRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.createFromLicensedTemplate({ templateId: 1, simulateExpiredEntitlement: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("supports academicYear-scoped versions in buildSmartEvidenceCoverage while keeping default at 11 moe-ed2 rows", () => {
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === "saudi-teacher-performance-11",
    );
    const defaultStandards = teacherSeeds.map((s, idx) => ({
      id: idx + 1,
      standardKey: s.standardKey,
      version: s.version,
      title: s.title,
      data: { packId: s.packId, weightPercent: s.weightPercent },
    }));
    const year1449Standards = [
      ...teacherSeeds.map((s, idx) => ({
        id: 100 + idx,
        standardKey: s.standardKey,
        version: "moe-ed3-1449",
        title: s.title,
        data: { packId: s.packId, effectiveAcademicYear: "1449", weightPercent: s.weightPercent },
      })),
      {
        id: 200,
        standardKey: "SA-TEACHER-PERF-1449-CUSTOM",
        version: "moe-ed3-1449",
        title: "معيار مخصص 1449",
        data: { packId: "saudi-teacher-performance-11", effectiveAcademicYear: "1449", weightPercent: 10 },
      },
    ];

    const defaultMatrix = buildSmartEvidenceCoverage({
      packId: "saudi-teacher-performance-11",
      standards: [...defaultStandards, ...year1449Standards],
      assets: [],
      links: [],
    });
    expect(defaultMatrix.totalStandards).toBe(11);
    expect(defaultMatrix.rows).toHaveLength(11);
    expect(defaultMatrix.rows.every(r => r.version === "moe-ed2")).toBe(true);
    expect(defaultMatrix.rows.reduce((sum, r) => sum + (r.weightPercent ?? 0), 0)).toBe(100);

    const matrix1449 = buildSmartEvidenceCoverage({
      packId: "saudi-teacher-performance-11",
      academicYear: "1449",
      allowNonDefaultVersion: true,
      standards: year1449Standards,
      assets: [],
      links: [],
    });
    expect(matrix1449.totalStandards).toBe(12);
    expect(matrix1449.rows).toHaveLength(12);
    expect(matrix1449.rows.every(r => r.version === "moe-ed3-1449")).toBe(true);
  });
});

const mysqlIntegration = Boolean(process.env.SERS_INTEGRATION === "1" && process.env.DATABASE_URL);

describe.skipIf(!mysqlIntegration)("M9 MySQL Integration Contracts (support, commerce, standards, invite)", () => {
  const createdAuditIds: number[] = [];
  const createdProductIds: number[] = [];
  const createdPurchaseIds: number[] = [];
  const createdOrgIds: number[] = [];
  const createdWorkIds: number[] = [];
  const createdAssetIds: number[] = [];
  const createdShareGrantIds: number[] = [];
  const createdUserIds: number[] = [];
  let testAdminId = 0;
  let testSchoolAOwnerId = 0;
  let testSchoolBOwnerId = 0;

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    if (createdShareGrantIds.length > 0) {
      await db.delete(shareGrants).where(inArray(shareGrants.id, createdShareGrantIds));
    }
    if (createdWorkIds.length > 0) {
      await db.delete(workVersions).where(inArray(workVersions.workItemId, createdWorkIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, createdWorkIds));
      await db.delete(workItems).where(inArray(workItems.id, createdWorkIds));
    }
    if (createdAssetIds.length > 0) {
      await db.delete(assets).where(inArray(assets.id, createdAssetIds));
    }
    for (const id of createdAuditIds) {
      await db.delete(auditLogs).where(eq(auditLogs.id, id));
    }
    for (const id of createdPurchaseIds) {
      await db.delete(entitlements).where(eq(entitlements.purchaseId, id));
      await db.delete(purchases).where(eq(purchases.id, id));
    }
    for (const id of createdProductIds) {
      await db.delete(products).where(eq(products.id, id));
    }
    for (const id of createdOrgIds) {
      await db.delete(memberships).where(eq(memberships.organizationId, id));
      await db.delete(organizations).where(eq(organizations.id, id));
    }
    const allUserIds = [...createdUserIds, testAdminId, testSchoolAOwnerId, testSchoolBOwnerId].filter(Boolean);
    if (allUserIds.length > 0) {
      await db.delete(notifications).where(inArray(notifications.userId, allUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, allUserIds));
      await db.delete(users).where(inArray(users.id, allUserIds));
    }
    await db.delete(standardVersions).where(eq(standardVersions.version, "moe-m9-contract-1450"));
    await db.delete(standardVersions).where(eq(standardVersions.version, "moe-ed3-1449"));
  });

  it("inspectFailedJob throws NOT_FOUND for nonexistent jobId and redacts real persisted DB failure", async () => {
    assertDisposableMySQL();
    const db = await getDb();
    expect(db).toBeTruthy();

    const [uAdm] = await db!.insert(users).values({
      openId: `m9-contract-adm-${Date.now()}`,
      name: "M9 Contract Admin",
      role: "admin",
    });
    testAdminId = Number(uAdm.insertId);

    await expect(
      inspectFailedJobForAdmin({ id: testAdminId, role: "admin" }, { jobId: "nonexistent-m9-job-999" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const jobId = `m9-contract-fail-${Date.now()}`;
    const [insAudit] = await db!.insert(auditLogs).values({
      actorUserId: testAdminId,
      action: "render_job_failed",
      resourceType: "failed_job",
      resourceId: jobId,
      metadata: {
        stage: "worker_render_pipeline",
        errorCode: "RENDER_FRAME_TIMEOUT",
        error: `Failure on STU-01 Cookie: sid=secret123 ${"mysql"}://root:pw@10.0.0.5:3306/db`,
      },
    });
    createdAuditIds.push(Number(insAudit.insertId));

    const inspected = await inspectFailedJobForAdmin({ id: testAdminId, role: "admin" }, { jobId });
    expect(inspected.jobId).toBe(jobId);
    expect(inspected.redacted).toBe(true);
    expect(inspected.technicalError).not.toContain("STU-01");
    expect(inspected.technicalError).not.toContain("secret123");
    expect(inspected.technicalError).not.toContain("10.0.0.5");
  });

  it("rejects nonexistent invitation token via DB lookup cleanly", async () => {
    assertDisposableMySQL();
    const caller = accountRouter.createCaller(callerCtx("user", testAdminId || 1));
    await expect(
      caller.acceptInvitationToken({ token: "expired-invite-token" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("verifies real HMAC-SHA256 webhook, replay org consistency, and cross-tenant product isolation", async () => {
    assertDisposableMySQL();
    const db = await getDb();
    const suffix = Date.now();
    const [uA] = await db!.insert(users).values({ openId: `m9-org-a-${suffix}`, name: "Owner A", role: "user" });
    const [uB] = await db!.insert(users).values({ openId: `m9-org-b-${suffix}`, name: "Owner B", role: "user" });
    testSchoolAOwnerId = Number(uA.insertId);
    testSchoolBOwnerId = Number(uB.insertId);

    const [orgA] = await db!.insert(organizations).values({ name: `M9 School A ${suffix}`, status: "active" });
    const [orgB] = await db!.insert(organizations).values({ name: `M9 School B ${suffix}`, status: "active" });
    const orgAId = Number(orgA.insertId);
    const orgBId = Number(orgB.insertId);
    createdOrgIds.push(orgAId, orgBId);

    await db!.insert(memberships).values([
      { organizationId: orgAId, userId: testSchoolAOwnerId, role: "owner", status: "active", invitationAccepted: true },
      { organizationId: orgBId, userId: testSchoolBOwnerId, role: "owner", status: "active", invitationAccepted: true },
    ]);

    const callerA = commerceRouter.createCaller(callerCtx("user", testSchoolAOwnerId));
    const callerB = commerceRouter.createCaller(callerCtx("user", testSchoolBOwnerId));

    const prodB = await callerB.createProduct({
      organizationId: orgBId,
      title: `منتج خاص بمدرسة ب ${suffix}`,
      priceSar: 0,
    });
    createdProductIds.push(prodB.id);

    const listA = await callerA.listProducts();
    expect(listA.some(p => p.id === prodB.id)).toBe(false);
    const listB = await callerB.listProducts();
    expect(listB.some(p => p.id === prodB.id)).toBe(true);

    const prevSandbox = process.env.SERS_COMMERCE_SANDBOX;
    const prevSecret = process.env.SERS_COMMERCE_WEBHOOK_SECRET;
    try {
      process.env.SERS_COMMERCE_SANDBOX = "1";
      process.env.SERS_COMMERCE_WEBHOOK_SECRET = "m9-contract-hmac-secret";
      const idemKey = `m9-wh-${suffix}`;
      const sig = createHmac("sha256", "m9-contract-hmac-secret")
        .update(`${prodB.id}:${idemKey}`, "utf8")
        .digest("hex");

      await expect(
        callerA.handleSandboxWebhook({ organizationId: orgAId, productId: prodB.id, idempotencyKey: idemKey, signature: sig }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const wh1 = await callerB.handleSandboxWebhook({
        organizationId: orgBId,
        productId: prodB.id,
        idempotencyKey: idemKey,
        signature: sig,
      });
      createdPurchaseIds.push(wh1.purchaseId);
      expect(wh1.entitlementCount).toBe(1);
      expect(wh1.deduplicated).toBe(false);

      const wh2 = await callerB.handleSandboxWebhook({
        organizationId: orgBId,
        productId: prodB.id,
        idempotencyKey: idemKey,
        signature: sig,
      });
      expect(wh2.deduplicated).toBe(true);
      expect(wh2.entitlementCount).toBe(1);

      await expect(
        callerB.handleSandboxWebhook({
          productId: prodB.id,
          idempotencyKey: idemKey,
          signature: sig,
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    } finally {
      if (prevSandbox === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prevSandbox;
      if (prevSecret === undefined) delete process.env.SERS_COMMERCE_WEBHOOK_SECRET;
      else process.env.SERS_COMMERCE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it("keeps default standards.list and coverageMatrix isolated from future effectiveAcademicYear versions", async () => {
    assertDisposableMySQL();
    const adminCaller = standardsRouter.createCaller(callerCtx("admin", testAdminId || 1));
    await adminCaller.seedOfficialPacks({ packId: "saudi-teacher-performance-11" });
    await adminCaller.publishVersion({
      packId: "saudi-teacher-performance-11",
      newVersion: "moe-m9-contract-1450",
      effectiveAcademicYear: "1450",
    });

    const defaultList = await adminCaller.list({ packId: "saudi-teacher-performance-11" });
    expect(defaultList).toHaveLength(11);
    const defaultWeight = defaultList.reduce((sum, item) => sum + (item.weightPercent ?? 0), 0);
    expect(defaultWeight).toBe(100);

    const futureList = await adminCaller.list({
      packId: "saudi-teacher-performance-11",
      academicYear: "1450",
    });
    expect(futureList).toHaveLength(11);
    expect(futureList.every(item => item.version === "moe-m9-contract-1450")).toBe(true);

    const baseSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === "saudi-teacher-performance-11",
    );
    await adminCaller.publishVersion({
      packId: "saudi-teacher-performance-11",
      newVersion: "moe-ed3-1449",
      effectiveAcademicYear: "1449",
      criteria: [
        ...baseSeeds.map(s => ({
          standardKey: s.standardKey,
          titleAr: s.title,
          weightPercent: s.weightPercent,
        })),
        {
          standardKey: "SA-TEACHER-PERF-1449-EXTRA",
          titleAr: "معيار مخصص لعام 1449",
          weightPercent: 0,
        },
      ],
    });

    const defaultMatrix = await adminCaller.coverageMatrix({
      packId: "saudi-teacher-performance-11",
    });
    expect(defaultMatrix.totalStandards).toBe(11);
    expect(defaultMatrix.rows).toHaveLength(11);
    expect(defaultMatrix.rows.every(r => r.version === "moe-ed2")).toBe(true);
    expect(defaultMatrix.rows.reduce((sum, r) => sum + (r.weightPercent ?? 0), 0)).toBe(100);

    const matrix1449 = await adminCaller.coverageMatrix({
      packId: "saudi-teacher-performance-11",
      academicYear: "1449",
    });
    expect(matrix1449.totalStandards).toBe(12);
    expect(matrix1449.rows).toHaveLength(12);
    expect(matrix1449.rows.every(r => r.version === "moe-ed3-1449")).toBe(true);
  });

  it("permits ShareGrant-approved organization assets in personal portfolioDraft while rejecting ungranted org assets & cross-scope works", async () => {
    assertDisposableMySQL();
    const db = await getDb();
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const [uPrin] = await db!.insert(users).values({ openId: `m9-pf-prin-${suffix}`, name: "Principal PF", role: "user" });
    const [uTch] = await db!.insert(users).values({ openId: `m9-pf-tch-${suffix}`, name: "Teacher PF", role: "user" });
    const [uOther] = await db!.insert(users).values({ openId: `m9-pf-other-${suffix}`, name: "Other Org PF", role: "user" });
    const prinId = Number(uPrin.insertId);
    const tchId = Number(uTch.insertId);
    const otherId = Number(uOther.insertId);
    createdUserIds.push(prinId, tchId, otherId);

    const [org1] = await db!.insert(organizations).values({ name: `M9 PF School 1 ${suffix}`, status: "active" });
    const [org2] = await db!.insert(organizations).values({ name: `M9 PF School 2 ${suffix}`, status: "active" });
    const org1Id = Number(org1.insertId);
    const org2Id = Number(org2.insertId);
    createdOrgIds.push(org1Id, org2Id);

    await db!.insert(memberships).values([
      { organizationId: org1Id, userId: prinId, role: "owner", status: "active", invitationAccepted: true },
      { organizationId: org1Id, userId: tchId, role: "member", status: "active", invitationAccepted: true },
      { organizationId: org2Id, userId: otherId, role: "owner", status: "active", invitationAccepted: true },
    ]);

    const prinCaller = appRouter.createCaller(callerCtx("user", prinId));
    const tchCaller = appRouter.createCaller(callerCtx("user", tchId));
    const otherCaller = appRouter.createCaller(callerCtx("user", otherId));

    const orgAsset = (await prinCaller.domain.asset.createReference({
      title: "شاهد نادي القراءة المدرسي للطالب STU-01",
      kind: "text",
      text: "تنفيذ فعالية القراءة المدرسية",
      ownerType: "organization",
      organizationId: org1Id,
    }))!;
    const otherOrgAsset = (await otherCaller.domain.asset.createReference({
      title: "شاهد مدرسة أخرى",
      kind: "text",
      text: "شاهد غير مأذون",
      ownerType: "organization",
      organizationId: org2Id,
    }))!;
    const orgReport = await prinCaller.domain.work.create({
      title: "تقرير مدرسي لا ينتقل بدون نسخ شخصي",
      type: "report",
      ownerType: "organization",
      organizationId: org1Id,
    });
    const personalPortfolio = await tchCaller.domain.work.create({
      title: "ملف الإنجاز الشخصي — اختبار ShareGrant",
      type: "portfolio",
      ownerType: "personal",
    });
    createdAssetIds.push(orgAsset.id, otherOrgAsset.id);
    createdWorkIds.push(orgReport.id, personalPortfolio.id);

    const initDraft = await tchCaller.domain.portfolioDraft.get({ workItemId: personalPortfolio.id });
    expect(initDraft.draft.revision).toBe(0);

    // 1) Ungranted org asset from own school MUST be rejected
    await expect(
      tchCaller.domain.portfolioDraft.save({
        workItemId: personalPortfolio.id,
        expectedRevision: 0,
        introduction: "محاولة ربط شاهد مدرسي بدون منحة",
        entries: [{ id: "e-ungranted", sectionTitle: "الشواهد", kind: "asset", refId: orgAsset.id }],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 2) Ungranted org asset from another school MUST be rejected
    await expect(
      tchCaller.domain.portfolioDraft.save({
        workItemId: personalPortfolio.id,
        expectedRevision: 0,
        introduction: "محاولة ربط شاهد من مدرسة أخرى",
        entries: [{ id: "e-other-org", sectionTitle: "الشواهد", kind: "asset", refId: otherOrgAsset.id }],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 3) Direct org work item in personal portfolio MUST be rejected (requires copyToPersonal)
    await expect(
      tchCaller.domain.portfolioDraft.save({
        workItemId: personalPortfolio.id,
        expectedRevision: 0,
        introduction: "محاولة ربط عمل مدرسي مباشرة",
        entries: [{ id: "e-org-work", sectionTitle: "الأعمال", kind: "work", refId: orgReport.id }],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // 4) Principal issues personal_performance_reuse ShareGrant -> personal portfolioDraft MUST allow it
    const grant = (await prinCaller.shareGrant.createAssetPersonalReuse({
      assetId: orgAsset.id,
      granteeUserId: tchId,
      piiStripped: true,
      sanitizedTitle: "شاهد نادي القراءة (منزوع البيانات)",
    }))!;
    createdShareGrantIds.push(grant.id);

    const savedWithGrant = await tchCaller.domain.portfolioDraft.save({
      workItemId: personalPortfolio.id,
      expectedRevision: 0,
      introduction: "ملف إنجاز شخصي بشاهد مأذون",
      entries: [{ id: "e-granted", sectionTitle: "الشواهد المدرسية المأذونة", kind: "asset", refId: orgAsset.id }],
    });
    expect(savedWithGrant.draft.revision).toBe(1);
    expect(savedWithGrant.readiness.assetCount).toBe(1);

    const loaded = await tchCaller.domain.portfolioDraft.get({ workItemId: personalPortfolio.id });
    expect(loaded.resolvedEntries).toHaveLength(1);
    expect(loaded.resolvedEntries[0]?.unavailable).toBe(false);
    expect(loaded.resolvedEntries[0]?.title).toBe("شاهد نادي القراءة (منزوع البيانات)");

    // 5) Revoking ShareGrant marks resolvedEntry unavailable and blocks freezing version
    await prinCaller.shareGrant.revoke({ grantId: grant.id });
    const loadedAfterRevoke = await tchCaller.domain.portfolioDraft.get({ workItemId: personalPortfolio.id });
    expect(loadedAfterRevoke.resolvedEntries[0]?.unavailable).toBe(true);
    await expect(
      tchCaller.domain.portfolioDraft.createVersion({
        workItemId: personalPortfolio.id,
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("M9 Release Engineering & Traceability Snapshot", () => {
  it("validates traceability-snapshot.json denominators and partial/blocked disclosures", () => {
    const raw = readFileSync(path.join(REPO_ROOT, "traceability-snapshot.json"), "utf8");
    const snap = JSON.parse(raw) as Record<string, any>;
    expect(snap.denominators).toEqual({
      r01_r22: 22,
      r1_r5: 5,
      c_001_c_020: 20,
      conv_01_conv_12: 12,
      documentSpecCards: 30,
      roles: 14,
      teams: 5,
      catalog87: 87,
      scopeAdj: 7,
      openDecisions: 12,
      e2eOpaque: 212,
    });
    expect(snap.openDecisions).toHaveLength(12);
    expect(snap.scopeAdj).toHaveLength(7);
    expect(snap.e2eOpaque.items).toHaveLength(212);
    const conv12 = snap.conv_01_conv_12.find((x: any) => x.id === "CONV-12");
    expect(conv12?.classification).toBe("محجوب");
    expect(typeof conv12?.impactAndResumeCondition).toBe("string");
  });

  it("validates .env.example and LOCAL_CANDIDATE_RUNBOOK.md", () => {
    const envEx = readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8");
    expect(envEx).toContain("SERS_LIVE_PAYMENTS_ALLOWED=false");
    expect(envEx).toContain("SERS_COMMERCE_SANDBOX=0");
    expect(envEx).toContain("SERS_AI_ENABLED=0");
    expect(envEx).toContain("127.0.0.1:3307");

    const runbook = readFileSync(path.join(REPO_ROOT, "docs/operations/LOCAL_CANDIDATE_RUNBOOK.md"), "utf8");
    expect(runbook).toContain("إصدار جزئي");
    expect(runbook).toContain("O001");
    expect(runbook).toContain("ADJ-01");
    expect(runbook).toContain("CONV-12");
  });

  it("refuses build-local-candidate inside repo root and emits verified MANIFEST.json outside repo", () => {
    expect(() =>
      buildLocalCandidate({
        outDir: path.join(REPO_ROOT, "qa-artifacts", "inside-repo-illegal"),
        repoRoot: REPO_ROOT,
      }),
    ).toThrow(/MUST NOT be inside the git repository/);

    if (!existsSync(path.join(REPO_ROOT, "dist", "index.js"))) return;

    const appData = process.env.LOCALAPPDATA || process.env.USERPROFILE || tmpdir();
    const tmpBase = path.join(appData, ".sers-m9-release-test");
    const outDir = path.join(tmpBase, `candidate-${Date.now()}`);
    mkdirSync(tmpBase, { recursive: true });
    try {
      const res = buildLocalCandidate({ outDir, repoRoot: REPO_ROOT });
      const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
      expect(res.fileCount).toBeGreaterThan(20);
      expect(existsSync(path.join(outDir, ".git"))).toBe(false);
      expect(existsSync(path.join(outDir, "node_modules"))).toBe(false);
      expect(existsSync(path.join(outDir, ".env"))).toBe(false);
      const manifest = JSON.parse(readFileSync(res.manifestPath, "utf8"));
      expect(manifest.format).toBe(1);
      expect(manifest.gitSha).toBe(headSha);
      expect(manifest.secretScanPassed).toBe(true);
      expect(manifest.livePaymentsAllowed).toBe(false);
      const envDigest = createHash("sha256")
        .update(readFileSync(path.join(outDir, ".env.example")))
        .digest("hex");
      expect(manifest.files[".env.example"]?.sha256).toBe(envDigest);
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 180_000);

  it("scans .sh scripts, >2MB files, and non-loopback mysql:// URLs in buildLocalCandidate", () => {
    const appData = process.env.LOCALAPPDATA || process.env.USERPROFILE || tmpdir();
    const tmpBase = path.join(appData, `.sers-m9-scan-${Date.now()}`);
    const makeMiniRepo = (files: Record<string, string>) => {
      const repoDir = path.join(tmpBase, `repo-${Math.random().toString(36).slice(2, 8)}`);
      const outDir = path.join(tmpBase, `out-${Math.random().toString(36).slice(2, 8)}`);
      mkdirSync(path.join(repoDir, "dist", "public"), { recursive: true });
      writeFileSync(path.join(repoDir, ".env.example"), "SERS_LIVE_PAYMENTS_ALLOWED=false\n", "utf8");
      writeFileSync(path.join(repoDir, "traceability-snapshot.json"), "{}\n", "utf8");
      writeFileSync(path.join(repoDir, "dist", "index.js"), "console.log('ok');\n", "utf8");
      writeFileSync(path.join(repoDir, "dist", "public", "index.html"), "<html></html>\n", "utf8");
      for (const [rel, content] of Object.entries(files)) {
        const full = path.join(repoDir, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content, "utf8");
      }
      execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@sers.invalid"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "SERS Test"], { cwd: repoDir, stdio: "ignore" });
      execFileSync("git", ["add", ".env.example", "traceability-snapshot.json", ...Object.keys(files).filter(k => !k.startsWith("dist/"))], {
        cwd: repoDir,
        stdio: "ignore",
      });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      return { repoDir, outDir };
    };

    try {
      const ghToken = `${"ghp"}_123456789012345678901234567890123456`;
      const shRepo = makeMiniRepo({
        "deploy.sh": `#!/bin/sh\nTOKEN=${ghToken}\n`,
      });
      expect(() => buildLocalCandidate({ outDir: shRepo.outDir, repoRoot: shRepo.repoDir })).toThrow(
        /Secret scan failed/,
      );

      const extDbUrl = `${"mysql"}://produser:RealSecretPass@db.prod.example.com:3306/sers`;
      const bigBundleRepo = makeMiniRepo({
        "dist/index.js": `${" ".repeat(2_500_000)}\nconst db = "${extDbUrl}";\n`,
      });
      expect(() => buildLocalCandidate({ outDir: bigBundleRepo.outDir, repoRoot: bigBundleRepo.repoDir })).toThrow(
        /Non-loopback MySQL Credential URL/,
      );

      const lookalikeIpRepo = makeMiniRepo({
        "config.txt": `DATABASE_URL=${"mysql"}://admin:RealPass99@127.0.0.1.evil.com:3306/sers_prod\n`,
      });
      expect(() => buildLocalCandidate({ outDir: lookalikeIpRepo.outDir, repoRoot: lookalikeIpRepo.repoDir })).toThrow(
        /Non-loopback MySQL Credential URL/,
      );

      const lookalikeLocalhostRepo = makeMiniRepo({
        "config.txt": `DATABASE_URL=${"mysql"}://admin:RealPass99@localhost.evil.com:3306/sers_prod\n`,
      });
      expect(() =>
        buildLocalCandidate({ outDir: lookalikeLocalhostRepo.outDir, repoRoot: lookalikeLocalhostRepo.repoDir }),
      ).toThrow(/Non-loopback MySQL Credential URL/);

      for (const userinfoBypassHost of [
        "localhost:80@evil.com:3306/sers_prod",
        "127.0.0.1:3306@evil.com:3306/sers_prod",
        "[::1]:3306@evil.com:3306/sers_prod",
      ]) {
        const bypassRepo = makeMiniRepo({
          "config.txt": `DATABASE_URL=${"mysql"}://admin:RealPass99@${userinfoBypassHost}\n`,
        });
        expect(() =>
          buildLocalCandidate({ outDir: bypassRepo.outDir, repoRoot: bypassRepo.repoDir }),
        ).toThrow(/Non-loopback MySQL Credential URL/);
      }

      const validLoopbackRepo = makeMiniRepo({
        "config.txt": [
          `DB_IP=${"mysql"}://root:sers-loopback-test-only@127.0.0.1:3307/sers_test`,
          `DB_HOST=${"mysql"}://root:sers-loopback-test-only@localhost:3307/sers_test`,
          `DB_V6=${"mysql"}://root:sers-loopback-test-only@[::1]:3307/sers_test`,
          `DB_QUERY_AT=${"mysql"}://root:pass@127.0.0.1:3307/db?x=@bar`,
        ].join("\n") + "\n",
      });
      const validResult = buildLocalCandidate({ outDir: validLoopbackRepo.outDir, repoRoot: validLoopbackRepo.repoDir });
      const validManifest = JSON.parse(readFileSync(validResult.manifestPath, "utf8"));
      expect(validManifest.secretScanPassed).toBe(true);

      // Non-test .mjs dynamic port regression: template interpolation after @127.0.0.1: fails, URL.port passes.
      const interpolatedMjsRepo = makeMiniRepo({
        "scripts/dynamic-dsn.mjs": [
          "export function makeUrl(port) {",
          `  return \`${"mysql"}://root:sers-loopback-test-only@127.0.0.1:\${port}/sers_test\`;`,
          "}",
        ].join("\n") + "\n",
      });
      expect(() =>
        buildLocalCandidate({ outDir: interpolatedMjsRepo.outDir, repoRoot: interpolatedMjsRepo.repoDir }),
      ).toThrow(/Non-loopback MySQL Credential URL/);

      const urlBuilderMjsRepo = makeMiniRepo({
        "scripts/dynamic-dsn.mjs": [
          "export function makeUrl(port) {",
          `  const url = new URL("${"mysql"}://root:sers-loopback-test-only@127.0.0.1/sers_test");`,
          "  url.port = String(port);",
          "  return url.toString();",
          "}",
        ].join("\n") + "\n",
      });
      const urlBuilderResult = buildLocalCandidate({
        outDir: urlBuilderMjsRepo.outDir,
        repoRoot: urlBuilderMjsRepo.repoDir,
      });
      const urlBuilderManifest = JSON.parse(readFileSync(urlBuilderResult.manifestPath, "utf8"));
      expect(urlBuilderManifest.secretScanPassed).toBe(true);

      // Scan live working-tree files with build-local-candidate.mjs's Non-loopback MySQL Credential URL regex
      // so dirty pre-commit edits fail fast without waiting for `git commit`.
      const buildCandidateSrc = readFileSync(
        path.join(REPO_ROOT, "scripts", "release", "build-local-candidate.mjs"),
        "utf8",
      );
      const rxMatch = buildCandidateSrc.match(
        /name:\s*"Non-loopback MySQL Credential URL",\s*\r?\n\s*rx:\s*\/(.+)\/([a-z]*),/,
      );
      expect(rxMatch).not.toBeNull();
      const rxFlags = rxMatch![2].includes("g") ? rxMatch![2] : `${rxMatch![2]}g`;
      const nonLoopbackMysqlRx = new RegExp(rxMatch![1], rxFlags);
      for (const relPath of [
        "scripts/run-e2e-opaque.mjs",
        "server/legacy-ownership.integration.ts",
        "tests/fixtures/assert-disposable-mysql.ts",
      ]) {
        const content = readFileSync(path.join(REPO_ROOT, relPath), "utf8");
        nonLoopbackMysqlRx.lastIndex = 0;
        expect(content.match(nonLoopbackMysqlRx), `Secret scan match in working tree file ${relPath}`).toBeNull();
      }
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 180_000);

  it("refuses unauthorized --server=mysql / --server=auto in run-e2e-opaque without opening a TCP connection", async () => {
    let tcpConnections = 0;
    const server = net.createServer(socket => {
      tcpConnections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Expected ephemeral TCP port address");
    }
    const ephemeralPort = address.port;
    const mismatchedUrlObj = new URL("mysql://root:sers-loopback-test-only@127.0.0.1/sers_test");
    mismatchedUrlObj.port = String(ephemeralPort);
    const mismatchedUrl = mismatchedUrlObj.toString();

    const savedEnv = {
      SERS_INTEGRATION: process.env.SERS_INTEGRATION,
      SERS_DISPOSABLE_LOCAL_MYSQL: process.env.SERS_DISPOSABLE_LOCAL_MYSQL,
      SERS_MYSQL_PORT: process.env.SERS_MYSQL_PORT,
      DATABASE_URL: process.env.DATABASE_URL,
      GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
    };

    try {
      delete process.env.GITHUB_ACTIONS;

      // Case 1: SERS_MYSQL_PORT=3308 while DATABASE_URL points to ephemeralPort (!envAuthorized).
      process.env.SERS_INTEGRATION = "1";
      process.env.SERS_DISPOSABLE_LOCAL_MYSQL = "1";
      process.env.SERS_MYSQL_PORT = "3308";
      process.env.DATABASE_URL = mismatchedUrl;

      await expect(resolveServerMode("mysql")).rejects.toThrow(
        /Refusing --server=mysql without disposable MySQL permission.*127\.0\.0\.1:3308\/sers_test/,
      );
      expect(tcpConnections).toBe(0);

      const autoRes = await resolveServerMode("auto");
      expect(autoRes.mode).toBe("local");
      expect(tcpConnections).toBe(0);

      // Case 2: DATABASE_URL port matches SERS_MYSQL_PORT, but SERS_INTEGRATION is not "1".
      process.env.SERS_INTEGRATION = "0";
      process.env.SERS_MYSQL_PORT = String(ephemeralPort);
      process.env.DATABASE_URL = mismatchedUrl;

      await expect(resolveServerMode("mysql")).rejects.toThrow(/Refusing --server=mysql without disposable MySQL permission/);
      expect(tcpConnections).toBe(0);

      const autoUnauthorized = await resolveServerMode("auto");
      expect(autoUnauthorized.mode).toBe("local");
      expect(tcpConnections).toBe(0);

      // Case 3: Real CLI invocation with --server=mysql must exit 1 without probing TCP.
      const cli = spawnSync(
        process.execPath,
        ["scripts/run-e2e-opaque.mjs", "--server=mysql", "--tier=1"],
        {
          cwd: REPO_ROOT,
          encoding: "utf8",
          env: {
            ...process.env,
            SERS_INTEGRATION: "1",
            SERS_DISPOSABLE_LOCAL_MYSQL: "1",
            SERS_MYSQL_PORT: "3308",
            DATABASE_URL: mismatchedUrl,
            GITHUB_ACTIONS: "",
          },
        },
      );
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain("Refusing --server=mysql without disposable MySQL permission");
      expect(cli.stderr).toContain("127.0.0.1:3308/sers_test");
      expect(tcpConnections).toBe(0);
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

describe("M9-T2 DOCX relationship, missingParts, macro & NaN date validation contracts", () => {
  async function createCleanGoldenDocx(): Promise<Buffer> {
    return renderReportWorkVersionDocx(
      {
        kind: "report",
        academicContext: { yearLabel: "١٤٤٨ هـ", termLabel: "الفصل الدراسي الأول" },
        capturedAt: "2026-10-28T05:00:00Z",
        work: { title: "تقرير فحص أمان ملفات Word" },
        reportDraft: {
          fontFamily: "Arial",
          fields: { summary: "نص عربي نظيف لاختبار قبول ملفات DOCX." },
          evidenceAssetIds: [],
        },
        assets: [],
      },
      1,
    );
  }

  it("accepts a genuine clean golden DOCX in both validateDocxStructure and domain.docx.validateUpload", async () => {
    const golden = await createCleanGoldenDocx();
    const structure = await validateDocxStructure(golden);
    expect(structure.valid).toBe(true);
    expect(structure.missingParts).toEqual([]);
    expect(structure.brokenRels).toEqual([]);
    expect(structure.externalRels).toEqual([]);
    expect(structure.hasVbaMacro).toBe(false);

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    const uploaded = await caller.domain.docx.validateUpload({
      fileName: "clean-golden.docx",
      base64: golden.toString("base64"),
    });
    expect(uploaded.valid).toBe(true);
    expect(uploaded.hasVbaMacro).toBe(false);
    expect(uploaded.partsCount).toBeGreaterThan(4);
  });

  it("rejects external relationships in package-level _rels/.rels", async () => {
    const golden = await createCleanGoldenDocx();
    const zip = await JSZip.loadAsync(golden);
    const rootRels = await zip.file("_rels/.rels")!.async("string");
    zip.file(
      "_rels/.rels",
      rootRels.replace(
        "</Relationships>",
        '<Relationship Id="rIdExtRoot" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="https://evil.invalid/root" TargetMode="External"/></Relationships>',
      ),
    );
    const mutated = await zip.generateAsync({ type: "nodebuffer" });

    const structure = await validateDocxStructure(mutated);
    expect(structure.valid).toBe(false);
    expect(structure.externalRels).toContain("_rels/.rels:https://evil.invalid/root");

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.docx.validateUpload({
        fileName: "ext-root.docx",
        base64: mutated.toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects single-quoted and case-variant external relationships in word/_rels/document.xml.rels", async () => {
    const golden = await createCleanGoldenDocx();
    const variants = [
      {
        tag: `<Relationship Id='rIdExtSq' Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink' Target='https://evil.invalid/sq' TargetMode='External'/>`,
        expected: "word/_rels/document.xml.rels:https://evil.invalid/sq",
      },
      {
        tag: `<relationship id='rIdExtLc' target='http://evil.invalid/lc' targetmode='external' type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'/>`,
        expected: "word/_rels/document.xml.rels:http://evil.invalid/lc",
      },
      {
        tag: `<Relationship TargetMode='External' Id='rIdExtRev' Target='https://evil.invalid/rev' Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'/>`,
        expected: "word/_rels/document.xml.rels:https://evil.invalid/rev",
      },
    ];

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    for (const variant of variants) {
      const zip = await JSZip.loadAsync(golden);
      const docRels = await zip.file("word/_rels/document.xml.rels")!.async("string");
      zip.file("word/_rels/document.xml.rels", docRels.replace("</Relationships>", `${variant.tag}</Relationships>`));
      const mutated = await zip.generateAsync({ type: "nodebuffer" });

      const structure = await validateDocxStructure(mutated);
      expect(structure.valid).toBe(false);
      expect(structure.externalRels).toContain(variant.expected);

      await expect(
        caller.domain.docx.validateUpload({
          fileName: "ext-sq.docx",
          base64: mutated.toString("base64"),
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("rejects DOCX missing word/_rels/document.xml.rels (missingParts)", async () => {
    const golden = await createCleanGoldenDocx();
    const zip = await JSZip.loadAsync(golden);
    zip.remove("word/_rels/document.xml.rels");
    const mutated = await zip.generateAsync({ type: "nodebuffer" });

    const structure = await validateDocxStructure(mutated);
    expect(structure.valid).toBe(false);
    expect(structure.missingParts).toContain("word/_rels/document.xml.rels");

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.docx.validateUpload({
        fileName: "missing-doc-rels.docx",
        base64: mutated.toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects DOCX containing word/vbaProject.bin macro", async () => {
    const golden = await createCleanGoldenDocx();
    const zip = await JSZip.loadAsync(golden);
    zip.file("word/vbaProject.bin", Buffer.from("VBA-MACRO-PAYLOAD"));
    const mutated = await zip.generateAsync({ type: "nodebuffer" });

    const structure = await validateDocxStructure(mutated);
    expect(structure.valid).toBe(false);
    expect(structure.hasVbaMacro).toBe(true);

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.docx.validateUpload({
        fileName: "macro.docx",
        base64: mutated.toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects broken internal relationship in word/_rels/document.xml.rels", async () => {
    const golden = await createCleanGoldenDocx();
    const zip = await JSZip.loadAsync(golden);
    const docRels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    zip.file(
      "word/_rels/document.xml.rels",
      docRels.replace(
        "</Relationships>",
        '<Relationship Id="rIdBroken" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/nonexistent.png"/></Relationships>',
      ),
    );
    const mutated = await zip.generateAsync({ type: "nodebuffer" });

    const structure = await validateDocxStructure(mutated);
    expect(structure.valid).toBe(false);
    expect(structure.brokenRels).toContain("word/_rels/document.xml.rels:media/nonexistent.png");

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.docx.validateUpload({
        fileName: "broken-rel.docx",
        base64: mutated.toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects invalid/NaN observedAt at domain.asset.linkToWork router boundary", async () => {
    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.asset.linkToWork({
        workItemId: 1,
        assetId: 1,
        role: "supporting_material",
        observedAt: new Date(Number.NaN),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("handles namespace-prefixed <r:Relationships>/<r:Relationship> (rejecting external, accepting internal)", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));

    // Valid internal <r:Relationship Target="styles.xml"/>
    const validZip = await JSZip.loadAsync(golden);
    validZip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships"><r:Relationship Id="rIdStylesNs" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></r:Relationships>',
    );
    const validBuf = await validZip.generateAsync({ type: "nodebuffer" });
    const validStruct = await validateDocxStructure(validBuf);
    expect(validStruct.malformedParts).toEqual([]);
    expect(validStruct.brokenRels).toEqual([]);
    expect(validStruct.externalRels).toEqual([]);
    const uploaded = await caller.domain.docx.validateUpload({
      fileName: "ns-internal.docx",
      base64: validBuf.toString("base64"),
    });
    expect(uploaded.valid).toBe(true);

    // Malicious external <r:Relationship>
    const evilZip = await JSZip.loadAsync(golden);
    evilZip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><r:Relationships xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships"><r:Relationship Id="rIdExtNs" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/ns-prefix" TargetMode="External"/></r:Relationships>',
    );
    const evilBuf = await evilZip.generateAsync({ type: "nodebuffer" });
    const evilStruct = await validateDocxStructure(evilBuf);
    expect(evilStruct.valid).toBe(false);
    expect(evilStruct.externalRels).toContain("word/_rels/document.xml.rels:https://evil.invalid/ns-prefix");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "ns-external.docx", base64: evilBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects literal '>' inside quoted attribute before TargetMode='External'", async () => {
    const golden = await createCleanGoldenDocx();
    const zip = await JSZip.loadAsync(golden);
    const docRels = await zip.file("word/_rels/document.xml.rels")!.async("string");
    zip.file(
      "word/_rels/document.xml.rels",
      docRels.replace(
        "</Relationships>",
        '<Relationship Id="r>1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/gt" TargetMode="External"/></Relationships>',
      ),
    );
    const mutated = await zip.generateAsync({ type: "nodebuffer" });

    const structure = await validateDocxStructure(mutated);
    expect(structure.valid).toBe(false);
    expect(structure.externalRels).toContain("word/_rels/document.xml.rels:https://evil.invalid/gt");

    const caller = appRouter.createCaller(callerCtx("user", 1002));
    await expect(
      caller.domain.docx.validateUpload({ fileName: "gt-attr.docx", base64: mutated.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects XML entity-encoded TargetMode, double-encoded TargetMode, and entity-encoded javascript: Target", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));

    for (const encodedMode of ["&#x45;xternal", "&#69;xternal"]) {
      const zip = await JSZip.loadAsync(golden);
      const docRels = await zip.file("word/_rels/document.xml.rels")!.async("string");
      zip.file(
        "word/_rels/document.xml.rels",
        docRels.replace(
          "</Relationships>",
          `<Relationship Id="rIdEnt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" TargetMode="${encodedMode}"/></Relationships>`,
        ),
      );
      const buf = await zip.generateAsync({ type: "nodebuffer" });
      const structure = await validateDocxStructure(buf);
      expect(structure.valid).toBe(false);
      expect(structure.externalRels).toContain("word/_rels/document.xml.rels:styles.xml");
      await expect(
        caller.domain.docx.validateUpload({ fileName: "ent-mode.docx", base64: buf.toString("base64") }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }

    // Double-encoded &amp;#x45;xternal must NOT double-decode and must be rejected cleanly
    const dblZip = await JSZip.loadAsync(golden);
    const dblRels = await dblZip.file("word/_rels/document.xml.rels")!.async("string");
    dblZip.file(
      "word/_rels/document.xml.rels",
      dblRels.replace(
        "</Relationships>",
        '<Relationship Id="rIdDbl" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" TargetMode="&amp;#x45;xternal"/></Relationships>',
      ),
    );
    const dblBuf = await dblZip.generateAsync({ type: "nodebuffer" });
    const dblStruct = await validateDocxStructure(dblBuf);
    expect(dblStruct.valid).toBe(false);
    expect(dblStruct.brokenRels).toContain("word/_rels/document.xml.rels:styles.xml");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "dbl-ent.docx", base64: dblBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Entity-encoded javascript: Target
    const jsZip = await JSZip.loadAsync(golden);
    const jsRels = await jsZip.file("word/_rels/document.xml.rels")!.async("string");
    jsZip.file(
      "word/_rels/document.xml.rels",
      jsRels.replace(
        "</Relationships>",
        '<Relationship Id="rIdJs" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="java&#x73;cript:alert(1)"/></Relationships>',
      ),
    );
    const jsBuf = await jsZip.generateAsync({ type: "nodebuffer" });
    const jsStruct = await validateDocxStructure(jsBuf);
    expect(jsStruct.valid).toBe(false);
    expect(jsStruct.brokenRels).toContain("word/_rels/document.xml.rels:javascript:alert(1)");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "js-ent.docx", base64: jsBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("ignores XML comments in .rels without false positives and rejects malformed XML, DTD/XXE, and spoofed document.xml", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));

    // Commented-out external relationship inside valid .rels must NOT false-positive
    const cmtZip = await JSZip.loadAsync(golden);
    const cmtRels = await cmtZip.file("word/_rels/document.xml.rels")!.async("string");
    cmtZip.file(
      "word/_rels/document.xml.rels",
      cmtRels.replace(
        "</Relationships>",
        '<!-- <Relationship Id="rIdCmt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/cmt" TargetMode="External"/> --></Relationships>',
      ),
    );
    const cmtBuf = await cmtZip.generateAsync({ type: "nodebuffer" });
    const cmtStruct = await validateDocxStructure(cmtBuf);
    expect(cmtStruct.valid).toBe(true);
    expect(cmtStruct.externalRels).toEqual([]);
    const cmtUpload = await caller.domain.docx.validateUpload({
      fileName: "commented-rel.docx",
      base64: cmtBuf.toString("base64"),
    });
    expect(cmtUpload.valid).toBe(true);

    // Malformed .rels, mismatched tag, DTD/XXE, malformed [Content_Types].xml, comment-spoofed word/document.xml
    const malformedCases: Array<{ file: string; content: string; name: string }> = [
      {
        file: "word/_rels/document.xml.rels",
        content: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="styles.xml" TargetMode="External"',
        name: "unclosed-rels",
      },
      {
        file: "word/_rels/document.xml.rels",
        content: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="styles.xml"/></Wrong>',
        name: "mismatched-rels",
      },
      {
        file: "word/_rels/document.xml.rels",
        content: '<?xml version="1.0"?><!DOCTYPE Relationships [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
        name: "dtd-xxe-rels",
      },
      {
        file: "[Content_Types].xml",
        content: "not-xml-at-all",
        name: "malformed-ct",
      },
      {
        file: "word/document.xml",
        content: "<!-- <w:document></w:document> --><broken",
        name: "spoofed-doc",
      },
    ];

    for (const tc of malformedCases) {
      const z = await JSZip.loadAsync(golden);
      z.file(tc.file, tc.content);
      const buf = await z.generateAsync({ type: "nodebuffer" });
      const struct = await validateDocxStructure(buf);
      expect(struct.valid, `Expected invalid for ${tc.name}`).toBe(false);
      expect(struct.malformedParts.length, `Expected malformedParts for ${tc.name}`).toBeGreaterThan(0);
      await expect(
        caller.domain.docx.validateUpload({ fileName: `${tc.name}.docx`, base64: buf.toString("base64") }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("rejects '..' root escape traversal, UNC/backslash targets, nested .rels external rels, and preserves valid LTR uploads", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));

    // '..' escaping above package root from _rels/.rels
    const travZip = await JSZip.loadAsync(golden);
    const rootRels = await travZip.file("_rels/.rels")!.async("string");
    travZip.file(
      "_rels/.rels",
      rootRels.replace(
        "</Relationships>",
        '<Relationship Id="rIdTrav" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="../word/document.xml"/></Relationships>',
      ),
    );
    const travBuf = await travZip.generateAsync({ type: "nodebuffer" });
    const travStruct = await validateDocxStructure(travBuf);
    expect(travStruct.valid).toBe(false);
    expect(travStruct.brokenRels).toContain("_rels/.rels:../word/document.xml");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "root-trav.docx", base64: travBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // UNC '//evil.invalid/x' and backslash '\\server\share'
    for (const badTarget of ["//evil.invalid/x", "\\\\server\\share"]) {
      const z = await JSZip.loadAsync(golden);
      const docRels = await z.file("word/_rels/document.xml.rels")!.async("string");
      z.file(
        "word/_rels/document.xml.rels",
        docRels.replace(
          "</Relationships>",
          `<Relationship Id="rIdBadPath" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${badTarget}"/></Relationships>`,
        ),
      );
      const buf = await z.generateAsync({ type: "nodebuffer" });
      const struct = await validateDocxStructure(buf);
      expect(struct.valid).toBe(false);
      expect(struct.brokenRels).toContain(`word/_rels/document.xml.rels:${badTarget}`);
      await expect(
        caller.domain.docx.validateUpload({ fileName: "bad-path.docx", base64: buf.toString("base64") }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }

    // Nested word/_rels/header1.xml.rels external rel
    const nestedZip = await JSZip.loadAsync(golden);
    nestedZip.file(
      "word/_rels/header1.xml.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdHdrExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://evil.invalid/hdr" TargetMode="External"/></Relationships>',
    );
    const nestedBuf = await nestedZip.generateAsync({ type: "nodebuffer" });
    const nestedStruct = await validateDocxStructure(nestedBuf);
    expect(nestedStruct.valid).toBe(false);
    expect(nestedStruct.externalRels).toContain("word/_rels/header1.xml.rels:https://evil.invalid/hdr");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "nested-hdr.docx", base64: nestedBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Valid LTR DOCX (no <w:bidi/>) must still pass domain.docx.validateUpload
    const ltrZip = await JSZip.loadAsync(golden);
    ltrZip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>English LTR text</w:t></w:r></w:p></w:body></w:document>',
    );
    ltrZip.file(
      "word/styles.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults></w:styles>',
    );
    const ltrBuf = await ltrZip.generateAsync({ type: "nodebuffer" });
    const ltrStruct = await validateDocxStructure(ltrBuf);
    expect(ltrStruct.malformedParts).toEqual([]);
    expect(ltrStruct.valid).toBe(false);
    const ltrUploaded = await caller.domain.docx.validateUpload({
      fileName: "valid-ltr.docx",
      base64: ltrBuf.toString("base64"),
    });
    expect(ltrUploaded.valid).toBe(true);

    // Non-regex plainXml checks (quoted '>', comment stripping, CDATA, single-pass entities)
    expect(
      plainXml('<root attr="a>b"><!-- hidden --><item>Hello &amp;#x45; <![CDATA[<raw>]]></item></root>'),
    ).toBe("Hello &#x45; <raw>");
  });

  it("rejects 10,000-deep nested XML in .rels and document.xml via malformedParts without RangeError", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));

    const deepRelsZip = await JSZip.loadAsync(golden);
    deepRelsZip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${"<x>".repeat(10000)}${"</x>".repeat(10000)}</Relationships>`,
    );
    const deepRelsBuf = await deepRelsZip.generateAsync({ type: "nodebuffer" });
    const deepRelsStruct = await validateDocxStructure(deepRelsBuf);
    expect(deepRelsStruct.valid).toBe(false);
    expect(deepRelsStruct.malformedParts).toContain("word/_rels/document.xml.rels");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "deep-rels.docx", base64: deepRelsBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const deepDocZip = await JSZip.loadAsync(golden);
    deepDocZip.file(
      "word/document.xml",
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${"<w:p>".repeat(10000)}${"</w:p>".repeat(10000)}</w:body></w:document>`,
    );
    const deepDocBuf = await deepDocZip.generateAsync({ type: "nodebuffer" });
    const deepDocStruct = await validateDocxStructure(deepDocBuf);
    expect(deepDocStruct.valid).toBe(false);
    expect(deepDocStruct.malformedParts).toContain("word/document.xml");
    await expect(
      caller.domain.docx.validateUpload({ fileName: "deep-doc.docx", base64: deepDocBuf.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects foreign-prefixed and case-colliding attributes in <Relationship> elements", async () => {
    const golden = await createCleanGoldenDocx();
    const caller = appRouter.createCaller(callerCtx("user", 1002));
    const collisionPayloads = [
      {
        name: "prefixed-targetmode-collision",
        relsXml:
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" xmlns:a="urn:x"><Relationship Id="rCaseCol" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" a:TargetMode="Internal" targetMode="External"/></Relationships>',
        expectExternal: "word/_rels/document.xml.rels:styles.xml",
      },
      {
        name: "prefixed-target-collision",
        relsXml:
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" xmlns:a="urn:x"><Relationship Id="rCol" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" a:Target="styles.xml" target="https://evil.invalid" TargetMode="Internal"/></Relationships>',
      },
      {
        name: "prefixed-target-only",
        relsXml:
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" xmlns:a="urn:x"><Relationship Id="rPrefOnly" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" a:Target="styles.xml"/></Relationships>',
      },
      {
        name: "unprefixed-case-collision",
        relsXml:
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rUnprefCol" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" target="https://evil.invalid"/></Relationships>',
      },
    ];

    for (const tc of collisionPayloads) {
      const zip = await JSZip.loadAsync(golden);
      zip.file("word/_rels/document.xml.rels", tc.relsXml);
      const buf = await zip.generateAsync({ type: "nodebuffer" });
      const structure = await validateDocxStructure(buf);
      expect(structure.valid, `Expected invalid for ${tc.name}`).toBe(false);
      expect(structure.brokenRels.length, `Expected brokenRels for ${tc.name}`).toBeGreaterThan(0);
      if (tc.expectExternal) {
        expect(structure.externalRels).toContain(tc.expectExternal);
      }
      await expect(
        caller.domain.docx.validateUpload({ fileName: `${tc.name}.docx`, base64: buf.toString("base64") }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("resolves SERS_MYSQL_PORT with default 3307 and validates explicit isolated ports", () => {
    expect(resolveDisposableMySQLPort({})).toBe(3307);
    expect(resolveDisposableMySQLPort({ SERS_MYSQL_PORT: "   " })).toBe(3307);
    expect(resolveDisposableMySQLPort({ SERS_MYSQL_PORT: "3308" })).toBe(3308);

    expect(() =>
      assertDisposableMySQL({
        SERS_INTEGRATION: "1",
        SERS_DISPOSABLE_LOCAL_MYSQL: "1",
        DATABASE_URL: "mysql://root:sers-loopback-test-only@127.0.0.1:3307/sers_test",
      }),
    ).not.toThrow();

    expect(() =>
      assertDisposableMySQL({
        SERS_INTEGRATION: "1",
        SERS_DISPOSABLE_LOCAL_MYSQL: "1",
        SERS_MYSQL_PORT: "3308",
        DATABASE_URL: "mysql://root:sers-loopback-test-only@127.0.0.1:3308/sers_test",
      }),
    ).not.toThrow();

    expect(() =>
      assertDisposableMySQL({
        SERS_INTEGRATION: "1",
        SERS_DISPOSABLE_LOCAL_MYSQL: "1",
        DATABASE_URL: "mysql://root:sers-loopback-test-only@127.0.0.1:3308/sers_test",
      }),
    ).toThrow("non-disposable");

    expect(() =>
      assertDisposableMySQL({
        SERS_INTEGRATION: "1",
        SERS_DISPOSABLE_LOCAL_MYSQL: "1",
        SERS_MYSQL_PORT: "3308",
        DATABASE_URL: "mysql://root:sers-loopback-test-only@127.0.0.1:3307/sers_test",
      }),
    ).toThrow("non-disposable");

    for (const badPort of ["0", "65536", "abc", "-1", "3308x"]) {
      expect(() => resolveDisposableMySQLPort({ SERS_MYSQL_PORT: badPort })).toThrow("Invalid SERS_MYSQL_PORT");
    }
  });
});

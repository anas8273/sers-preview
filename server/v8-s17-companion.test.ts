import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  companionDeviceTokens,
  companionSelectorPacks,
  companionSyncLogs,
} from "../drizzle/v8-s17-companion";
import {
  COMPANION_ALLOWED_HOST_PERMISSIONS,
  COMPANION_BROWSER_FAMILIES,
  COMPANION_MAX_TOKEN_TTL_DAYS,
  COMPANION_PORTALS,
  COMPANION_PRIVACY_MODES,
  COMPANION_SCOPES,
  COMPANION_TOKEN_PREFIX,
  containsForbiddenCredentialFields,
  DEFAULT_SIGNED_SELECTOR_PACK,
  FORBIDDEN_CREDENTIAL_KEYS,
  scanPayloadForUnredactedSaudiPii,
} from "../shared/v8-s17-companion-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  computeSelectorPackSignature,
  verifySelectorPackSignature,
} from "./v8-s17-companion-db";
import { createCompanionHttpRouter } from "./v8-s17-companion-http";

// Tiny valid 1x1 transparent PNG
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

function makeAuthCtx(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s17-test-${user.id}`,
      name: user.name,
      email: `s17-${user.id}@sers.test`,
      role: user.role ?? "user",
      loginMethod: "standalone",
      signatureAssetId: null,
      signatureDataUrl: null,
      preferredVisualThemeId: null,
      preferredNumeralMode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function callCompanion(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}) {
  return appRouter.createCaller(makeAuthCtx(user)).companion;
}

// ─── 1. Hermetic Contract, Signing & Firewall Unit Tests ─────────────────────

describe("v8.3-S17 Browser Companion Bridge — Hermetic Contracts & Scanners", () => {
  it("exports exact portals, scopes, browsers, privacy modes, TTL, and 5 allowed host permissions (zero <all_urls>)", () => {
    expect(COMPANION_PORTALS).toEqual(["noor", "madrasati", "hadori", "faris"]);
    expect(COMPANION_SCOPES).toEqual([
      "evidence_capture",
      "kpi_sync",
      "hadori_waiting",
      "assisted_prefill",
    ]);
    expect(COMPANION_BROWSER_FAMILIES).toEqual([
      "chrome",
      "edge",
      "orion_ios",
      "safari",
    ]);
    expect(COMPANION_PRIVACY_MODES).toEqual([
      "aggregates_only",
      "tokenized_local",
    ]);
    expect(COMPANION_MAX_TOKEN_TTL_DAYS).toBe(90);
    expect(COMPANION_ALLOWED_HOST_PERMISSIONS).toEqual([
      "https://schools.madrasati.sa/*",
      "https://noor.moe.gov.sa/*",
      "https://hather-ui.moe.gov.sa/*",
      "https://sshr.moe.gov.sa/*",
      "https://*.sers.sa/*",
    ]);
    expect(COMPANION_ALLOWED_HOST_PERMISSIONS).not.toContain("<all_urls>");
  });

  it("defines declarative JSON-only selector pack with 3-tier anchors, Arabic labels, and deterministic HMAC signature", () => {
    expect(DEFAULT_SIGNED_SELECTOR_PACK.version).toBe("2026.12.1");
    expect(DEFAULT_SIGNED_SELECTOR_PACK.canaryThreshold).toBe(1.0);
    expect(DEFAULT_SIGNED_SELECTOR_PACK.executableCodeAllowed).toBe(false);
    expect(DEFAULT_SIGNED_SELECTOR_PACK.neverAutoClickSave).toBe(true);

    for (const portal of COMPANION_PORTALS) {
      const rule = DEFAULT_SIGNED_SELECTOR_PACK.portals[portal];
      expect(rule.portal).toBe(portal);
      expect(rule.neverAutoClickSave).toBe(true);
      expect(rule.anchors.tier1SemanticAria.length).toBeGreaterThanOrEqual(3);
      expect(rule.anchors.tier2ArabicLabelText.length).toBeGreaterThanOrEqual(
        3,
      );
      expect(rule.anchors.tier3StructuralCss.length).toBeGreaterThanOrEqual(3);
      expect(rule.piiLabelAnchorsAr).toContain("رقم الهوية");
      expect(rule.piiLabelAnchorsAr).toContain("السجل المدني");
    }

    const sig1 = computeSelectorPackSignature(DEFAULT_SIGNED_SELECTOR_PACK);
    const sig2 = computeSelectorPackSignature(DEFAULT_SIGNED_SELECTOR_PACK);
    expect(sig1).toBe(sig2);
    expect(sig1).toMatch(/^[a-f0-9]{64}$/);
    expect(verifySelectorPackSignature(DEFAULT_SIGNED_SELECTOR_PACK, sig1)).toBe(
      true,
    );
    expect(
      verifySelectorPackSignature(
        { ...DEFAULT_SIGNED_SELECTOR_PACK, version: "tampered" },
        sig1,
      ),
    ).toBe(false);
  });

  it("detects every forbidden credential key recursively and passes clean payloads", () => {
    for (const key of FORBIDDEN_CREDENTIAL_KEYS) {
      expect(containsForbiddenCredentialFields({ [key]: "secret" })).toBe(true);
      expect(
        containsForbiddenCredentialFields({ nested: [{ [key.toUpperCase()]: 1 }] }),
      ).toBe(true);
    }
    expect(
      containsForbiddenCredentialFields({
        portal: "noor",
        metrics: { attendanceRate: 97.4 },
      }),
    ).toBe(false);
  });

  it("detects Saudi PII (Western & Arabic-Indic 10-digit IDs, mobiles, emails, IBANs, student name keys)", () => {
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "الطالب 1098765432" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "الهوية ١٠٩٨٧٦٥٤٣٢" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "جوال 0551234567" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "student@school.edu.sa" })
        .detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({
        note: "SA0380000000608010167519",
      }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ studentName: "خالد" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ "اسم الطالب": "سارة" }).detected,
    ).toBe(true);
    // Adversarial separated Saudi IDs (2-4-4, 3-3-4, Arabic-Indic spaced)
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "10 9876 5432" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "204-567-8912" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ note: "١٠ ٩٨٧٦ ٥٤٣٢" }).detected,
    ).toBe(true);
    // Adversarial separated Saudi mobile formats
    expect(
      scanPayloadForUnredactedSaudiPii({ phone: "+966 55 123 4567" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ phone: "055-123-4567" }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({ phone: "٠٥٥-١٢٣-٤٥٦٧" }).detected,
    ).toBe(true);
    // Nested skip-key PII bypass attempts MUST be caught (skip-keys restricted strictly to depth === 1)
    expect(
      scanPayloadForUnredactedSaudiPii({
        metrics: { imageDataUrl: "1023456789 student@moe.gov.sa" },
      }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({
        metrics: { idempotencyKey: "1023456789" },
      }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({
        metrics: { signatureHex: "055-123-4567" },
      }).detected,
    ).toBe(true);
    expect(
      scanPayloadForUnredactedSaudiPii({
        imageDataUrl: "1023456789 student@moe.gov.sa",
      }).detected,
    ).toBe(true);
    // Clean payloads & timestamps must not false-positive
    expect(
      scanPayloadForUnredactedSaudiPii({
        idempotencyKey: "1098765432-key",
        portal: "hadori",
        dateIso: "2026-12-29",
        periodLabelAr: "2026-12-29 04:27",
        absentCount: 2,
        maskedStaffRefs: [{ staffRef: "STF-001", status: "absent" }],
      }).detected,
    ).toBe(false);
  });
});

// ─── 2. Live MySQL & Express HTTP Integration Suite ──────────────────────────

const HAS_DB = Boolean(process.env.DATABASE_URL);

describe.skipIf(!HAS_DB)(
  "v8.3-S17 Browser Companion Bridge — Live MySQL, HTTP Endpoints & IDOR Suite",
  () => {
    let server: Server;
    let baseUrl = "";
    let userAId = 0;
    let userBId = 0;
    let orgAId = 0;
    let orgBId = 0;
    const createdAssetIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL is configured but getDb() returned null");

      const runId = randomUUID().slice(0, 8);
      const [uARes] = await db.insert(users).values({
        openId: `s17-userA-${runId}`,
        name: "معلم اختبار أ",
        email: `s17-a-${runId}@sers.test`,
        role: "user",
      });
      userAId = Number((uARes as { insertId: number }).insertId);

      const [uBRes] = await db.insert(users).values({
        openId: `s17-userB-${runId}`,
        name: "معلم اختبار ب",
        email: `s17-b-${runId}@sers.test`,
        role: "user",
      });
      userBId = Number((uBRes as { insertId: number }).insertId);

      const [orgARes] = await db.insert(organizations).values({
        name: `مدرسة الجسر أ ${runId}`,
        status: "active",
      });
      orgAId = Number((orgARes as { insertId: number }).insertId);

      const [orgBRes] = await db.insert(organizations).values({
        name: `مدرسة الجسر ب ${runId}`,
        status: "active",
      });
      orgBId = Number((orgBRes as { insertId: number }).insertId);

      await db.insert(memberships).values([
        {
          organizationId: orgAId,
          userId: userAId,
          role: "owner",
          status: "active",
          invitationAccepted: true,
        },
        {
          organizationId: orgBId,
          userId: userBId,
          role: "owner",
          status: "active",
          invitationAccepted: true,
        },
      ]);

      const app = express();
      app.disable("x-powered-by");
      app.use("/api/companion", createCompanionHttpRouter());
      server = createServer(app);
      await new Promise<void>(resolve => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}/api/companion`;
    });

    afterAll(async () => {
      if (server) {
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
      const db = await getDb();
      if (!db) return;

      const userIds = [userAId, userBId].filter(id => id > 0);
      if (userIds.length > 0) {
        await db
          .delete(companionSyncLogs)
          .where(inArray(companionSyncLogs.userId, userIds));
        await db
          .delete(companionDeviceTokens)
          .where(inArray(companionDeviceTokens.userId, userIds));
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, userIds));
      }
      if (createdAssetIds.length > 0) {
        await db
          .delete(assetStandardLinks)
          .where(inArray(assetStandardLinks.assetId, createdAssetIds));
        await db.delete(assets).where(inArray(assets.id, createdAssetIds));
      }
      const orgIds = [orgAId, orgBId].filter(id => id > 0);
      if (orgIds.length > 0) {
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, orgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, orgIds));
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    });

    it("issues a 90-day SHA-256-hashed token, authenticates /status & /selector-pack, and handles extension CORS", async () => {
      const callerA = callCompanion({ id: userAId, name: "معلم أ" });
      const issued = await callerA.createPairingToken({
        organizationId: orgAId,
        deviceLabelAr: "متصفح جهاز المدرسة — وكيل الشؤون التعليمية",
        browserFamily: "chrome",
        scopes: [
          "evidence_capture",
          "kpi_sync",
          "hadori_waiting",
          "assisted_prefill",
        ],
        privacyMode: "aggregates_only",
        ttlDays: 90,
      });

      expect(issued.plainToken.startsWith(COMPANION_TOKEN_PREFIX)).toBe(true);
      expect(issued.plainToken.length).toBeGreaterThanOrEqual(48);
      expect(issued.token.tokenPrefix).toBe(issued.plainToken.slice(0, 12));
      expect(issued.token.isActive).toBe(true);

      // Verify DB stores ONLY SHA-256 hash, NEVER plaintext
      const db = (await getDb())!;
      const [dbRow] = await db
        .select()
        .from(companionDeviceTokens)
        .where(eq(companionDeviceTokens.id, issued.token.id))
        .limit(1);
      expect(dbRow).toBeDefined();
      const expectedHash = createHash("sha256")
        .update(issued.plainToken, "utf8")
        .digest("hex");
      expect(dbRow!.tokenHash).toBe(expectedHash);
      expect(JSON.stringify(dbRow)).not.toContain(issued.plainToken);

      // Missing Bearer token -> 401
      const noAuthRes = await fetch(`${baseUrl}/status`);
      expect(noAuthRes.status).toBe(401);

      // Valid Bearer token + MV3 chrome-extension:// origin -> 200
      const extOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
      const statusRes = await fetch(`${baseUrl}/status`, {
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          Origin: extOrigin,
        },
      });
      expect(statusRes.status).toBe(200);
      expect(statusRes.headers.get("access-control-allow-origin")).toBe(
        extOrigin,
      );
      expect(statusRes.headers.get("x-content-type-options")).toBe("nosniff");
      const statusBody = (await statusRes.json()) as {
        ok: boolean;
        selectorPackVersion: string;
        token: { id: number; lastUsedAt: string | null };
      };
      expect(statusBody.ok).toBe(true);
      expect(statusBody.selectorPackVersion).toBe("2026.12.1");
      expect(statusBody.token.id).toBe(issued.token.id);
      expect(statusBody.token.lastUsedAt).not.toBeNull();

      // CORS OPTIONS preflight must allow X-Sers-Companion-Version from MV3 extension origin
      const preflightRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "OPTIONS",
        headers: {
          Origin: extOrigin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers":
            "authorization, content-type, x-idempotency-key, x-sers-companion-version",
        },
      });
      expect(preflightRes.status).toBe(204);
      expect(preflightRes.headers.get("access-control-allow-origin")).toBe(
        extOrigin,
      );
      expect(
        preflightRes.headers.get("access-control-allow-headers"),
      ).toContain("X-Sers-Companion-Version");
      expect(
        preflightRes.headers.get("access-control-allow-credentials"),
      ).toBeNull();

      // Foreign web origin -> 403
      const foreignRes = await fetch(`${baseUrl}/status`, {
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          Origin: "https://evil.example.com",
        },
      });
      expect(foreignRes.status).toBe(403);

      // GET /selector-pack returns signed manifest seeded in MySQL
      const packRes = await fetch(`${baseUrl}/selector-pack`, {
        headers: { Authorization: `Bearer ${issued.plainToken}` },
      });
      expect(packRes.status).toBe(200);
      const packBody = (await packRes.json()) as {
        ok: boolean;
        selectorPack: {
          version: string;
          signatureHex: string;
          manifest: typeof DEFAULT_SIGNED_SELECTOR_PACK;
        };
      };
      expect(packBody.ok).toBe(true);
      expect(packBody.selectorPack.version).toBe("2026.12.1");
      expect(
        verifySelectorPackSignature(
          packBody.selectorPack.manifest,
          packBody.selectorPack.signatureHex,
        ),
      ).toBe(true);

      const seededPacks = await db
        .select()
        .from(companionSelectorPacks)
        .where(eq(companionSelectorPacks.version, "2026.12.1"));
      expect(seededPacks).toHaveLength(1);
    });

    it("enforces scope checks (403), immediate revocation (401), and expiry (401)", async () => {
      const callerA = callCompanion({ id: userAId, name: "معلم أ" });
      const scoped = await callerA.createPairingToken({
        deviceLabelAr: "جهاز محدود بنطاق المؤشرات فقط",
        browserFamily: "edge",
        scopes: ["kpi_sync"],
        privacyMode: "aggregates_only",
        ttlDays: 30,
      });

      // Missing evidence_capture scope -> 403
      const forbiddenEvidence = await fetch(`${baseUrl}/evidence-capture`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${scoped.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `scope-ev-${randomUUID()}`,
          titleAr: "اختبار صلاحية",
          imageDataUrl: SAMPLE_PNG_DATA_URL,
          piiRedactedConfirmed: true,
        }),
      });
      expect(forbiddenEvidence.status).toBe(403);

      // Missing hadori_waiting scope -> 403
      const forbiddenHadori = await fetch(`${baseUrl}/hadori-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${scoped.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idempotencyKey: `scope-had-${randomUUID()}`,
          absentCount: 1,
          lateCount: 0,
          approvedPermissionsCount: 0,
          waitingSlotsSuggested: 2,
        }),
      });
      expect(forbiddenHadori.status).toBe(403);

      // Missing assisted_prefill scope -> 403
      const forbiddenPrefill = await fetch(`${baseUrl}/prefill-audit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${scoped.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `scope-pre-${randomUUID()}`,
          neverAutoClickSave: true,
          humanConfirmed: true,
          matchedCount: 5,
          unmatchedCount: 0,
          blankCellsSkipped: 1,
        }),
      });
      expect(forbiddenPrefill.status).toBe(403);

      // Revoke token -> immediate 401
      await callerA.revokeToken({ tokenId: scoped.token.id });
      const revokedStatus = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${scoped.plainToken}` },
      });
      expect(revokedStatus.status).toBe(401);
      const revokedJson = (await revokedStatus.json()) as { error: string };
      expect(revokedJson.error).toBe("TOKEN_REVOKED");

      // Expired token -> immediate 401
      const expToken = await callerA.createPairingToken({
        deviceLabelAr: "رمز منتهي الصلاحية",
        browserFamily: "orion_ios",
        scopes: ["kpi_sync"],
        privacyMode: "aggregates_only",
        ttlDays: 1,
      });
      const db = (await getDb())!;
      await db
        .update(companionDeviceTokens)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(companionDeviceTokens.id, expToken.token.id));

      const expiredRes = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${expToken.plainToken}` },
      });
      expect(expiredRes.status).toBe(401);
      const expiredJson = (await expiredRes.json()) as { error: string };
      expect(expiredJson.error).toBe("TOKEN_EXPIRED");
    });

    it("rejects forbidden credential fields (400) and unredacted Saudi PII (422 + rejected_pii log)", async () => {
      const callerA = callCompanion({ id: userAId, name: "معلم أ" });
      const fullToken = await callerA.createPairingToken({
        organizationId: orgAId,
        deviceLabelAr: "جهاز اختبارات الجدار الناري",
        browserFamily: "chrome",
        scopes: [
          "evidence_capture",
          "kpi_sync",
          "hadori_waiting",
          "assisted_prefill",
        ],
        privacyMode: "tokenized_local",
      });

      // Credential field rejection (400)
      const credRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `cred-${randomUUID()}`,
          metrics: { completionPct: 92 },
          nestedMeta: { password: "should-never-be-accepted" },
        }),
      });
      expect(credRes.status).toBe(400);
      const credJson = (await credRes.json()) as { error: string };
      expect(credJson.error).toBe("FORBIDDEN_CREDENTIAL_FIELDS");

      // KPI sync with Arabic-Indic 10-digit ID -> 422 + rejected_pii
      const kpiPiiRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `kpi-pii-ar-${randomUUID()}`,
          metrics: { note: "هوية الطالب ١٠٩٨٧٦٥٤٣٢" },
        }),
      });
      expect(kpiPiiRes.status).toBe(422);

      // KPI sync with top-level studentName key -> 422 + rejected_pii
      const kpiNameRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `kpi-pii-name-${randomUUID()}`,
          metrics: { avgScore: 88 },
          studentName: "عبدالله السبيعي",
        }),
      });
      expect(kpiNameRes.status).toBe(422);

      // Canary alert with email -> 422 + rejected_pii
      const canaryPiiRes = await fetch(`${baseUrl}/canary-alert`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `canary-pii-${randomUUID()}`,
          selectorPackVersion: "2026.12.1",
          canaryScore: 0.33,
          failedAnchors: ["teacher@moe.gov.sa"],
        }),
      });
      expect(canaryPiiRes.status).toBe(422);

      // Hadori sync with raw 10-digit National ID -> 422 + rejected_pii
      const hadoriPiiRes = await fetch(`${baseUrl}/hadori-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "hadori",
          idempotencyKey: `hadori-pii-${randomUUID()}`,
          absentCount: 1,
          lateCount: 0,
          approvedPermissionsCount: 0,
          waitingSlotsSuggested: 3,
          summaryAr: "غياب الموظف 1045678912",
        }),
      });
      expect(hadoriPiiRes.status).toBe(422);

      // Adversarial nested skip-key bypass attempts on /kpi-sync -> MUST return 422 + rejected_pii
      const nestedImageKeyRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
          "X-Sers-Companion-Version": "1.5.0",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `kpi-nested-img-${randomUUID()}`,
          metrics: { imageDataUrl: "1023456789 student@moe.gov.sa" },
        }),
      });
      expect(nestedImageKeyRes.status).toBe(422);

      const nestedIdemKeyRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `kpi-nested-idem-${randomUUID()}`,
          metrics: { idempotencyKey: "1023456789" },
        }),
      });
      expect(nestedIdemKeyRes.status).toBe(422);

      const separatedIdAndMobileRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fullToken.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `kpi-sep-id-${randomUUID()}`,
          metrics: {
            refA: "10 9876 5432",
            refB: "204-567-8912",
            contact: "+966 55 123 4567",
          },
        }),
      });
      expect(separatedIdAndMobileRes.status).toBe(422);

      // Verify rejected_pii logs recorded WITHOUT raw PII strings
      const rejectedLogs = await callerA.listSyncLogs({
        organizationId: orgAId,
        status: "rejected_pii",
      });
      expect(rejectedLogs.length).toBeGreaterThanOrEqual(7);
      const serializedLogs = JSON.stringify(rejectedLogs);
      expect(serializedLogs).not.toContain("١٠٩٨٧٦٥٤٣٢");
      expect(serializedLogs).not.toContain("عبدالله السبيعي");
      expect(serializedLogs).not.toContain("teacher@moe.gov.sa");
      expect(serializedLogs).not.toContain("1045678912");
      expect(serializedLogs).not.toContain("1023456789");
      expect(serializedLogs).not.toContain("10 9876 5432");
      expect(serializedLogs).not.toContain("+966 55 123 4567");
    });

    it("executes all 5 POST endpoints cleanly: evidence-capture (+ idempotent replay + asset_standard_links), kpi-sync, hadori-sync, prefill-audit (neverAutoClickSave), and canary-alert", async () => {
      const callerA = callCompanion({ id: userAId, name: "معلم أ" });
      const issued = await callerA.createPairingToken({
        organizationId: orgAId,
        deviceLabelAr: "متصفح الكامل للاختبار",
        browserFamily: "chrome",
        scopes: [
          "evidence_capture",
          "kpi_sync",
          "hadori_waiting",
          "assisted_prefill",
        ],
        privacyMode: "tokenized_local",
      });

      // 1) evidence-capture: reject without piiRedactedConfirmed=true
      const unconfirmedEv = await fetch(`${baseUrl}/evidence-capture`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `ev-bad-${randomUUID()}`,
          titleAr: "شاهد بدون تأكيد طمس",
          imageDataUrl: SAMPLE_PNG_DATA_URL,
          piiRedactedConfirmed: false,
        }),
      });
      expect(unconfirmedEv.status).toBe(400);

      // 2) evidence-capture: valid PNG creates real Asset + asset_standard_links(pending_review)
      const evIdemKey = `ev-ok-${randomUUID()}`;
      const evRes1 = await fetch(`${baseUrl}/evidence-capture`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: evIdemKey,
          titleAr: "تقرير إنجاز الدروس الافتراضية — مطموس محلياً",
          imageDataUrl: SAMPLE_PNG_DATA_URL,
          piiRedactedConfirmed: true,
          piiRedactedCount: 4,
          schoolMinistryCode: "41234",
          standardKeys: ["SA-TEACHER-PERF-04"],
        }),
      });
      expect(evRes1.status).toBe(200);
      const evJson1 = (await evRes1.json()) as {
        ok: boolean;
        assetId: number;
        deduplicated: boolean;
        verificationStatus: string;
      };
      expect(evJson1.ok).toBe(true);
      expect(evJson1.assetId).toBeGreaterThan(0);
      expect(evJson1.deduplicated).toBe(false);
      expect(evJson1.verificationStatus).toBe("pending_review");
      createdAssetIds.push(evJson1.assetId);

      // Verify real Asset + asset_standard_links in MySQL
      const db = (await getDb())!;
      const [assetRow] = await db
        .select()
        .from(assets)
        .where(eq(assets.id, evJson1.assetId))
        .limit(1);
      expect(assetRow).toBeDefined();
      expect(assetRow!.ownerType).toBe("organization");
      expect(assetRow!.ownerOrganizationId).toBe(orgAId);
      expect(assetRow!.mimeType).toBe("image/png");

      const links = await db
        .select()
        .from(assetStandardLinks)
        .where(eq(assetStandardLinks.assetId, evJson1.assetId));
      expect(links).toHaveLength(1);
      expect(links[0]!.verificationStatus).toBe("pending_review");

      // 3) Idempotent replay returns same assetId & deduplicated: true without duplicate asset
      const evRes2 = await fetch(`${baseUrl}/evidence-capture`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: evIdemKey,
          titleAr: "تقرير إنجاز الدروس الافتراضية — مطموس محلياً",
          imageDataUrl: SAMPLE_PNG_DATA_URL,
          piiRedactedConfirmed: true,
          piiRedactedCount: 4,
        }),
      });
      expect(evRes2.status).toBe(200);
      const evJson2 = (await evRes2.json()) as {
        ok: boolean;
        assetId: number;
        deduplicated: boolean;
      };
      expect(evJson2.ok).toBe(true);
      expect(evJson2.assetId).toBe(evJson1.assetId);
      expect(evJson2.deduplicated).toBe(true);

      // 4) Clean KPI sync
      const kpiRes = await fetch(`${baseUrl}/kpi-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "madrasati",
          idempotencyKey: `kpi-ok-${randomUUID()}`,
          schoolMinistryCode: "41234",
          periodLabelAr: "الأسبوع الثامن",
          metrics: {
            virtualClassesCompletionPct: 96.5,
            homeworkSubmissionPct: 89.2,
          },
          piiRedactedCount: 12,
        }),
      });
      expect(kpiRes.status).toBe(200);
      const kpiJson = (await kpiRes.json()) as { ok: boolean; status: string };
      expect(kpiJson.ok).toBe(true);
      expect(kpiJson.status).toBe("accepted");

      // 5) Clean anonymized Hadori+Faris sync -> SCH-TIMING handoff
      const hadoriRes = await fetch(`${baseUrl}/hadori-sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "hadori",
          idempotencyKey: `hadori-ok-${randomUUID()}`,
          schoolMinistryCode: "41234",
          dateIso: "2026-12-29",
          absentCount: 2,
          lateCount: 1,
          approvedPermissionsCount: 1,
          waitingSlotsSuggested: 8,
          maskedStaffRefs: [
            { staffRef: "STF-001", status: "absent" },
            { staffRef: "STF-002", status: "late", lateMinutes: 14 },
            {
              staffRef: "STF-003",
              status: "excused_permission",
              permissionRef: "FARIS-EX-12",
            },
          ],
          piiRedactedCount: 3,
        }),
      });
      expect(hadoriRes.status).toBe(200);
      const hadoriJson = (await hadoriRes.json()) as {
        ok: boolean;
        handoffTarget: string;
        waitingSlotsSuggested: number;
      };
      expect(hadoriJson.ok).toBe(true);
      expect(hadoriJson.handoffTarget).toBe("SCH-TIMING");
      expect(hadoriJson.waitingSlotsSuggested).toBe(8);

      // 6) Assisted prefill-audit: reject neverAutoClickSave=false (400), accept true+true (200)
      const badPrefill = await fetch(`${baseUrl}/prefill-audit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `prefill-bad-${randomUUID()}`,
          neverAutoClickSave: false,
          humanConfirmed: true,
          matchedCount: 20,
          unmatchedCount: 0,
          blankCellsSkipped: 2,
        }),
      });
      expect(badPrefill.status).toBe(400);

      const badPrefill2 = await fetch(`${baseUrl}/prefill-audit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `prefill-bad2-${randomUUID()}`,
          neverAutoClickSave: true,
          humanConfirmed: false,
          matchedCount: 20,
          unmatchedCount: 0,
          blankCellsSkipped: 2,
        }),
      });
      expect(badPrefill2.status).toBe(400);

      const okPrefill = await fetch(`${baseUrl}/prefill-audit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `prefill-ok-${randomUUID()}`,
          schoolMinistryCode: "41234",
          neverAutoClickSave: true,
          humanConfirmed: true,
          matchedCount: 28,
          unmatchedCount: 2,
          blankCellsSkipped: 5,
          maxScoreMismatchCount: 0,
        }),
      });
      expect(okPrefill.status).toBe(200);
      const okPrefillJson = (await okPrefill.json()) as {
        ok: boolean;
        neverAutoClickSave: boolean;
        humanConfirmed: boolean;
      };
      expect(okPrefillJson.ok).toBe(true);
      expect(okPrefillJson.neverAutoClickSave).toBe(true);
      expect(okPrefillJson.humanConfirmed).toBe(true);

      // 7) Canary alert -> circuit_breaker_tripped + Track-1 fallback guide
      const canaryRes = await fetch(`${baseUrl}/canary-alert`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${issued.plainToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          portal: "noor",
          idempotencyKey: `canary-ok-${randomUUID()}`,
          selectorPackVersion: "2026.12.1",
          canaryScore: 0.33,
          failedAnchors: ["table.GridView", "input[id*='txtMark']"],
          pagePath: "/Marks/EnterMarks.aspx",
        }),
      });
      expect(canaryRes.status).toBe(200);
      const canaryJson = (await canaryRes.json()) as {
        ok: boolean;
        status: string;
        fallbackGuideAr: string;
      };
      expect(canaryJson.ok).toBe(true);
      expect(canaryJson.status).toBe("circuit_breaker_tripped");
      expect(canaryJson.fallbackGuideAr).toContain("Excel");
    });

    it("enforces strict cross-user & cross-org IDOR isolation on trpc.companion.* and org-membership token revocation", async () => {
      const callerA = callCompanion({ id: userAId, name: "معلم أ" });
      const callerB = callCompanion({ id: userBId, name: "معلم ب" });

      // User A issues an orgA-scoped token
      const tokenA = await callerA.createPairingToken({
        organizationId: orgAId,
        deviceLabelAr: "جهاز أ داخل مدرسة أ",
        browserFamily: "chrome",
        scopes: ["kpi_sync"],
        privacyMode: "aggregates_only",
      });

      // User B CANNOT create token in orgA
      await expect(
        callerB.createPairingToken({
          organizationId: orgAId,
          deviceLabelAr: "محاولة وصول غير مصرح",
          browserFamily: "chrome",
          scopes: ["kpi_sync"],
          privacyMode: "aggregates_only",
        }),
      ).rejects.toThrow();

      // User B CANNOT list tokens, sync logs, or overview for orgA
      await expect(
        callerB.listTokens({ organizationId: orgAId }),
      ).rejects.toThrow();
      await expect(
        callerB.listSyncLogs({ organizationId: orgAId }),
      ).rejects.toThrow();
      await expect(
        callerB.getOverview({ organizationId: orgAId }),
      ).rejects.toThrow();

      // User B CANNOT revoke User A's token
      await expect(
        callerB.revokeToken({ tokenId: tokenA.token.id }),
      ).rejects.toThrow();

      // User B's personal overview & token list MUST NOT leak User A's tokens or logs
      const overviewB = await callerB.getOverview();
      expect(overviewB.tokens.some(t => t.id === tokenA.token.id)).toBe(false);
      expect(overviewB.recentLogs.some(l => l.userId === userAId)).toBe(false);

      // User A's token is STILL active
      const stillOk = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${tokenA.plainToken}` },
      });
      expect(stillOk.status).toBe(200);

      // Suspending User A's orgA membership immediately blocks orgA-scoped Bearer token
      const db = (await getDb())!;
      await db
        .update(memberships)
        .set({ status: "suspended" })
        .where(
          and(
            eq(memberships.organizationId, orgAId),
            eq(memberships.userId, userAId),
          ),
        );

      const suspendedRes = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${tokenA.plainToken}` },
      });
      expect(suspendedRes.status).toBe(401);
      const suspendedJson = (await suspendedRes.json()) as { error: string };
      expect(suspendedJson.error).toBe("TOKEN_ORG_MEMBERSHIP_INACTIVE");

      // Restore membership and verify revokeAllTokens only revokes caller's own tokens
      await db
        .update(memberships)
        .set({ status: "active" })
        .where(
          and(
            eq(memberships.organizationId, orgAId),
            eq(memberships.userId, userAId),
          ),
        );

      const tokenB = await callerB.createPairingToken({
        organizationId: orgBId,
        deviceLabelAr: "جهاز ب",
        browserFamily: "safari",
        scopes: ["kpi_sync"],
        privacyMode: "aggregates_only",
      });

      const revokeAllRes = await callerA.revokeAllTokens();
      expect(revokeAllRes.revokedCount).toBeGreaterThanOrEqual(1);

      // User B's token must remain completely unaffected!
      const bStillOk = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${tokenB.plainToken}` },
      });
      expect(bStillOk.status).toBe(200);
    });
  },
);

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveAuthBootMode,
  validateProductionBootAuthConfig,
} from "./_core/env";
import { registerHttpSecurity } from "./_core/http-security";
import {
  enforceStandaloneAuthRateLimit,
  hashStandalonePasswordAsync,
  resetStandaloneAuthRateLimitsForTests,
  verifyStandalonePasswordAsync,
} from "./auth-standalone";
import {
  EmailPolicyError,
  renderOrderReceiptEmail,
  renderPasswordResetEmail,
  renderSchoolInviteEmail,
  resolveEmailTransportMode,
  sendTransactionalEmail,
} from "./email-service";
import {
  UPLOAD_RECEPTION_TIMEOUT_MS,
  startUploadQuarantineSweeper,
} from "./upload-reception-service";
import {
  createClamAvUploadScanner,
  UPLOAD_SCANNER_MAX_IMAGE_MP,
  UPLOAD_SCANNER_MAX_IMAGE_PIXELS,
} from "./upload-scanner";
import {
  assertUpgradeSourceWorksAccessible,
  PersistentUpgradeOrderStore,
  UpgradePermissionError,
} from "./upgrade-service";
import { createUpgradeRouter } from "./upgrade-router";
import {
  flushDueDeferredRemindersForUser,
  resetNotificationRuntimeStateForTests,
  resolveNotificationTargetPath,
  scheduleContextualReminderForUser,
  updateNotificationPreferencesForUser,
} from "./notification-db";
import { verifyProtectedOutputPassword } from "./output-password";
import {
  AI_2026_ROUTE_TABLE,
  assertPdplPaidTier,
  assertSafeGeminiFinishReason,
  buildInteractions2026Payload,
  computeExponentialBackoffMs,
  invokeAiRouter2026,
} from "./ai-router-2026";
import { invokeGeminiProvider } from "./ai-provider-adapter";
import { AIProviderError } from "./ai-provider-policy";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";

// ─── Helper: real HTTP request against an ephemeral Express server ───
async function requestExpress(app: express.Express, routePath: string) {
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Failed to bind ephemeral HTTP server");
  }
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}${routePath}`);
    return { status: res.status, headers: res.headers, body: await res.text() };
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

describe("v8.0-S1 Track B — Standalone Production Boot (SEC-P0-5) & Permissions-Policy (UX-P0-8)", () => {
  const baseProdEnv = {
    appId: "sers-prod-app",
    cookieSecret: "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGH",
    appPublicOrigin: "https://sers.edu.sa",
    oAuthServerUrl: "",
    oAuthPortalUrl: "",
    isProduction: true,
  };

  it("boots cleanly in standalone production mode without OAuth env vars (explicit AUTH_MODE=standalone or absent OAuth)", () => {
    expect(resolveAuthBootMode({ authMode: "", oAuthServerUrl: "", oAuthPortalUrl: "" })).toBe("standalone");
    expect(resolveAuthBootMode({ authMode: "standalone", oAuthServerUrl: "", oAuthPortalUrl: "" })).toBe("standalone");

    const autoStandalone = validateProductionBootAuthConfig({ ...baseProdEnv, authMode: "" });
    expect(autoStandalone.mode).toBe("standalone");
    expect(autoStandalone.session.publicOrigin).toBe("https://sers.edu.sa");
    expect(autoStandalone.session.secureCookies).toBe(true);

    const explicitStandalone = validateProductionBootAuthConfig({ ...baseProdEnv, authMode: "standalone" });
    expect(explicitStandalone.mode).toBe("standalone");
    expect(explicitStandalone.session.appId).toBe("sers-prod-app");
  });

  it("fails closed in production standalone mode for weak JWT secret or HTTP origin, and enforces OAuth URLs when AUTH_MODE=oauth or partial OAuth is present", () => {
    expect(() =>
      validateProductionBootAuthConfig({ ...baseProdEnv, cookieSecret: "a".repeat(64), authMode: "standalone" }),
    ).toThrow("Authentication configuration is invalid");

    expect(() =>
      validateProductionBootAuthConfig({ ...baseProdEnv, appPublicOrigin: "http://sers.edu.sa", authMode: "standalone" }),
    ).toThrow("Authentication configuration is invalid");

    // Explicit OAuth mode without OAuth URLs must fail closed
    expect(() =>
      validateProductionBootAuthConfig({ ...baseProdEnv, authMode: "oauth" }),
    ).toThrow("Authentication configuration is invalid");

    // Partial OAuth URL without matching portal URL must fail closed
    expect(() =>
      validateProductionBootAuthConfig({
        ...baseProdEnv,
        authMode: "",
        oAuthServerUrl: "https://oauth.example.sa",
        oAuthPortalUrl: "",
      }),
    ).toThrow("Authentication configuration is invalid");

    // Complete OAuth mode passes
    const oauthBoot = validateProductionBootAuthConfig({
      ...baseProdEnv,
      authMode: "oauth",
      oAuthServerUrl: "https://oauth.example.sa",
      oAuthPortalUrl: "https://portal.example.sa",
    });
    expect(oauthBoot.mode).toBe("oauth");
  });

  it("release-preflight validateReleaseConfiguration accepts standalone production config without OAuth secrets and enforces OAuth when AUTH_MODE=oauth", async () => {
    const { validateReleaseConfiguration } = await import("../scripts/operations/release-preflight.mjs");
    const standaloneReleaseEnv = {
      NODE_ENV: "production",
      AUTH_MODE: "standalone",
      JWT_SECRET: "0123456789abcdef".repeat(4),
      SERS_HEALTHCHECK_TOKEN: "b".repeat(64),
      DATABASE_URL: "mysql://sers:private-password@mysql/sers_staging",
      APP_PUBLIC_ORIGIN: "https://sers.example",
      VITE_APP_ID: "registered-app",
      SERS_UPLOAD_PERSONAL_LIMIT_BYTES: "10000",
      SERS_UPLOAD_SCHOOL_LIMIT_BYTES: "100000",
      SERS_UPLOAD_MAX_ACTIVE_INTENTS: "20",
      SERS_UPLOADS_ENABLED: "1",
      SERS_CLAMAV_HOST: "clamav",
      SERS_CLAMAV_PORT: "3310",
      SERS_PRIVATE_STORAGE_DIR: "/var/lib/sers/evidence",
      SERS_WORKER_HEARTBEAT_PATH: "/var/run/sers-worker/heartbeat.json",
    };

    expect(() => validateReleaseConfiguration(standaloneReleaseEnv)).not.toThrow();
    expect(() => validateReleaseConfiguration({ ...standaloneReleaseEnv, AUTH_MODE: "" })).not.toThrow();
    expect(() => validateReleaseConfiguration({ ...standaloneReleaseEnv, AUTH_MODE: "oauth" })).toThrow(
      /Authentication configuration/,
    );
  });

  it("emits Permissions-Policy allowing camera=(self) and microphone=(self) while keeping geolocation=() (UX-P0-8)", async () => {
    const app = express();
    registerHttpSecurity(app, { secure: true, origin: "https://sers.edu.sa" });
    app.get("/health-probe", (_req, res) => {
      res.status(200).send("ok");
    });

    const response = await requestExpress(app, "/health-probe");
    expect(response.status).toBe(200);
    expect(response.headers.get("permissions-policy")).toBe(
      "camera=(self), microphone=(self), geolocation=()",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});

describe("v8.0-S1 Track B — Async Scrypt & Standalone Auth Rate Limiting (LOG-28)", () => {
  beforeEach(() => {
    resetStandaloneAuthRateLimitsForTests();
  });

  it("hashes and verifies passwords asynchronously via non-blocking scrypt without blocking concurrent calls", async () => {
    const [h1, h2, h3] = await Promise.all([
      hashStandalonePasswordAsync("TeacherPass#2026"),
      hashStandalonePasswordAsync("TeacherPass#2026"),
      hashStandalonePasswordAsync("PrincipalPass#1448"),
    ]);

    expect(h1).toMatch(/^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    expect(h1).not.toBe(h2); // Unique salts
    expect(await verifyStandalonePasswordAsync("TeacherPass#2026", h1)).toBe(true);
    expect(await verifyStandalonePasswordAsync("TeacherPass#2026", h2)).toBe(true);
    expect(await verifyStandalonePasswordAsync("WrongPassword!", h1)).toBe(false);
    expect(await verifyStandalonePasswordAsync("PrincipalPass#1448", h3)).toBe(true);
    expect(await verifyStandalonePasswordAsync("anything", "plaintext-not-scrypt")).toBe(false);
  });

  it("enforces standalone auth rate limits across IP and email dimensions and resets cleanly after window expiry", async () => {
    const t0 = new Date("2026-12-27T10:00:00Z");

    for (let i = 0; i < 3; i += 1) {
      const res = await enforceStandaloneAuthRateLimit({
        action: "login",
        ip: "198.51.100.77",
        email: "teacher@school.edu.sa",
        now: t0,
        maxOverrides: { ipMax: 5, emailMax: 3, ipWindowMs: 60_000, emailWindowMs: 60_000 },
      });
      expect(res.allowed).toBe(true);
    }

    // 4th attempt for the same email is rejected with retryAfterSeconds > 0
    const blockedByEmail = await enforceStandaloneAuthRateLimit({
      action: "login",
      ip: "198.51.100.88",
      email: "TEACHER@school.edu.sa",
      now: t0,
      maxOverrides: { ipMax: 5, emailMax: 3, ipWindowMs: 60_000, emailWindowMs: 60_000 },
    });
    expect(blockedByEmail.allowed).toBe(false);
    if (!blockedByEmail.allowed) {
      expect(blockedByEmail.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Different email + different IP is unaffected
    const otherUser = await enforceStandaloneAuthRateLimit({
      action: "login",
      ip: "198.51.100.99",
      email: "other@school.edu.sa",
      now: t0,
      maxOverrides: { ipMax: 5, emailMax: 3, ipWindowMs: 60_000, emailWindowMs: 60_000 },
    });
    expect(otherUser.allowed).toBe(true);

    // After window expiry, the original user is allowed again
    const afterWindow = await enforceStandaloneAuthRateLimit({
      action: "login",
      ip: "198.51.100.77",
      email: "teacher@school.edu.sa",
      now: new Date(t0.getTime() + 61_000),
      maxOverrides: { ipMax: 5, emailMax: 3, ipWindowMs: 60_000, emailWindowMs: 60_000 },
    });
    expect(afterWindow.allowed).toBe(true);
  });

  it("rejects burst auth.resetPassword tRPC calls from the same IP with TOO_MANY_REQUESTS", async () => {
    const {
      createInMemoryPasswordResetStore,
      setPasswordResetStoreForTests,
    } = await import("./password-reset-service");
    setPasswordResetStoreForTests(createInMemoryPasswordResetStore([]));

    try {
      const ctx: TrpcContext = {
        user: null,
        req: {
          ip: "203.0.113.55",
          protocol: "https",
          headers: { origin: "https://sers.edu.sa", host: "sers.edu.sa" },
        } as unknown as TrpcContext["req"],
        res: {
          cookie: vi.fn(),
          clearCookie: vi.fn(),
          setHeader: vi.fn(),
        } as unknown as TrpcContext["res"],
      };
      const caller = appRouter.createCaller(ctx);

      // Exhaust reset_password IP limit (10/15min)
      for (let i = 0; i < 10; i += 1) {
        await expect(
          caller.auth.resetPassword({
            token: "a".repeat(32),
            newPassword: "StrongPassword123",
          }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }

      // 11th call hits TOO_MANY_REQUESTS before touching password reset store
      await expect(
        caller.auth.resetPassword({
          token: "a".repeat(32),
          newPassword: "StrongPassword123",
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    } finally {
      setPasswordResetStoreForTests(null);
    }
  });
});

describe("v8.0-S1 Track B — Upload Quarantine Sweeper (P0-01) & 25 MP Smartphone Photo Support (P0-02 / LOG-30)", () => {
  it("raises upload reception timeout to 120s and scanner ceiling to 25 MP while rejecting >25 MP & polyglot/MIME spoofs", async () => {
    expect(UPLOAD_RECEPTION_TIMEOUT_MS).toBe(120_000);
    expect(UPLOAD_SCANNER_MAX_IMAGE_MP).toBe(25);
    expect(UPLOAD_SCANNER_MAX_IMAGE_PIXELS).toBe(25_000_000);

    // Start a tiny local mock clamd over loopback TCP
    const net = await import("node:net");
    const clamdServer = net.createServer(socket => {
      let buf = Buffer.alloc(0);
      let cmd = "";
      socket.on("data", chunk => {
        buf = Buffer.concat([buf, chunk]);
        if (!cmd) {
          const nul = buf.indexOf(0);
          if (nul < 0) return;
          cmd = buf.subarray(0, nul).toString("ascii");
          buf = buf.subarray(nul + 1);
          if (cmd === "zVERSION") {
            socket.write("ClamAV 1.4.2/27300/Mon Jan 1 00:00:00 2026\0");
            return;
          }
        }
        while (cmd === "zINSTREAM" && buf.length >= 4) {
          const len = buf.readUInt32BE(0);
          if (buf.length < len + 4) break;
          buf = buf.subarray(len + 4);
          if (len === 0) {
            socket.write("stream: OK\0");
            break;
          }
        }
      });
    });

    await new Promise<void>(resolve => clamdServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = clamdServer.address();
    if (!addr || typeof addr === "string") throw new Error("Mock clamd failed to bind");

    try {
      const scanner = createClamAvUploadScanner({
        host: "127.0.0.1",
        port: addr.port,
        timeoutMs: 15_000,
      });

      // 1) A real 9.6 MP (3200x3000) solid smartphone-sized PNG (> old 8 MP cap, <= 25 MP cap) MUST PASS!
      const png10Mp = new PNG({ width: 3200, height: 3000 });
      png10Mp.data.fill(240);
      const png10MpBytes = PNG.sync.write(png10Mp);
      const res10Mp = await scanner.scan({
        bytes: png10MpBytes,
        fileName: "iphone-classroom-10mp.png",
        declaredMimeType: "image/png",
      });
      expect(res10Mp).toMatchObject({ status: "clean", mimeType: "image/png" });

      // 2) An oversized >25 MP header (6000x5000 = 30 MP) MUST STILL BE REJECTED!
      const over25Mp = Buffer.from(png10MpBytes);
      over25Mp.writeUInt32BE(6000, 16);
      over25Mp.writeUInt32BE(5000, 20);
      const resOver = await scanner.scan({
        bytes: over25Mp,
        fileName: "bomb-30mp.png",
        declaredMimeType: "image/png",
      });
      expect(resOver).toMatchObject({ status: "rejected", reason: "invalid_image" });

      // 3) MIME mismatch (PNG magic bytes declared as image/jpeg) MUST STILL BE REJECTED!
      const resMismatch = await scanner.scan({
        bytes: png10MpBytes,
        fileName: "polyglot.jpg",
        declaredMimeType: "image/jpeg",
      });
      expect(resMismatch).toMatchObject({ status: "rejected", reason: "mime_mismatch" });
    } finally {
      await new Promise<void>(resolve => clamdServer.close(() => resolve()));
    }
  });

  it("creates an unref()'d periodic quarantine sweeper that never hangs process exit and stops cleanly", async () => {
    const errors: unknown[] = [];
    const sweeper = startUploadQuarantineSweeper({
      intervalMs: 60_000,
      registerOpportunistic: true,
      getStorage: async () => {
        throw new Error("no-storage-in-unit-test");
      },
      onError: err => errors.push(err),
    });
    try {
      // Must be unref()'d so Vitest / graceful shutdown never hangs!
      expect(sweeper.timer.hasRef()).toBe(false);
      const report = await sweeper.runOnce();
      expect(report).toEqual({ scopesSwept: 0, expired: 0, reconciled: 0, cleaned: 0 });
      expect(errors).toHaveLength(1);
    } finally {
      sweeper.stop();
    }
  });

  it("verifies opportunistic quota reclamation, failed-intent cleanup wiring, and reception lease > reception timeout (MAJOR-1)", async () => {
    const { UPLOAD_RECEPTION_LEASE_SECONDS } = await import("./upload-intent-db");
    expect(UPLOAD_RECEPTION_LEASE_SECONDS * 1000).toBeGreaterThan(UPLOAD_RECEPTION_TIMEOUT_MS);
    expect(UPLOAD_RECEPTION_LEASE_SECONDS).toBeGreaterThanOrEqual(150);

    const src = fs.readFileSync(path.resolve(import.meta.dirname, "upload-intent-db.ts"), "utf8");
    expect(src).toContain("opportunisticReclaimScopeInTx");
    expect(src).toContain("notifyOpportunisticQuarantineSweep");
    expect(src).toContain("listUploadScopesPendingMaintenance");
    expect(src).toContain("INTERVAL 150 SECOND");
  });
});

describe("v8.0-S1 Track B — Upgrade IDOR Rejection (LOG-27), Assignment PIN Hashing, Asset Usage OOM (P1-19) & Notification Fixes (P1-22)", () => {
  it("blocks upgrade.createOrder IDOR when sourceWorkIds belong to another user or non-member school, and allows owned works", async () => {
    // 1) Direct DB-layer ownership validator test via synthetic Drizzle handle
    const fakeDbForWorks = (
      workRows: Array<{ id: number; ownerType: string; ownerUserId: number | null; ownerOrganizationId: number | null }>,
      memberOrgIds: number[],
    ) => {
      let selectIndex = 0;
      const makeChain = () => ({
        from: () => makeChain(),
        innerJoin: () => makeChain(),
        where: async () => {
          selectIndex += 1;
          if (selectIndex === 1) return workRows;
          return memberOrgIds.map(organizationId => ({ organizationId }));
        },
      });
      return { select: () => makeChain() } as any;
    };

    // Attacker (user 99) tries to attach victim (user 42)'s personal work -> REJECTED!
    await expect(
      assertUpgradeSourceWorksAccessible(
        99,
        [501],
        fakeDbForWorks([{ id: 501, ownerType: "personal", ownerUserId: 42, ownerOrganizationId: null }], []),
      ),
    ).rejects.toBeInstanceOf(UpgradePermissionError);

    // Outsider (user 99) tries to attach School 10 work -> REJECTED!
    await expect(
      assertUpgradeSourceWorksAccessible(
        99,
        [601],
        fakeDbForWorks([{ id: 601, ownerType: "organization", ownerUserId: null, ownerOrganizationId: 10 }], [20]),
      ),
    ).rejects.toBeInstanceOf(UpgradePermissionError);

    // Non-existent / soft-deleted work ID -> REJECTED!
    await expect(
      assertUpgradeSourceWorksAccessible(42, [701, 702], fakeDbForWorks([{ id: 701, ownerType: "personal", ownerUserId: 42, ownerOrganizationId: null }], [])),
    ).rejects.toBeInstanceOf(UpgradePermissionError);

    // Legitimate owner + active school member -> ALLOWED!
    await expect(
      assertUpgradeSourceWorksAccessible(
        42,
        [501, 601],
        fakeDbForWorks(
          [
            { id: 501, ownerType: "personal", ownerUserId: 42, ownerOrganizationId: null },
            { id: 601, ownerType: "organization", ownerUserId: null, ownerOrganizationId: 10 },
          ],
          [10],
        ),
      ),
    ).resolves.toBeUndefined();

    // 2) Router-level IDOR test: upgrade.createOrder maps UpgradePermissionError -> TRPC FORBIDDEN
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-idor-upg-"));
    try {
      const store = new PersistentUpgradeOrderStore({ fallbackFilePath: path.join(tmpDir, "orders.json") });
      const router = createUpgradeRouter(store, {
        verifySourceWorkOwnership: async (uid, ids) => {
          if (uid !== 42 || ids.includes(999)) {
            throw new UpgradePermissionError("لا تملك صلاحية ربط أعمال تخص مستخدمًا آخر بطلب الترقية");
          }
        },
      });
      const attackerCaller = router.createCaller({
        user: { id: 99, name: "attacker", role: "user" } as any,
        req: { headers: {} } as any,
        res: {} as any,
      });

      await expect(
        attackerCaller.createOrder({
          schoolContext: "مدرسة الضحية",
          track: "pdf_design",
          templateLabel: "البطاقة التنظيمية",
          sourceWorkIds: [999],
          userConfirmed: true,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("hashes protected assignment letter share PINs with scrypt-v1 instead of storing plaintext (assignment-db.ts:1523)", async () => {
    const {
      AssignmentValidationError,
      resolveProtectedAssignmentPasswordHash,
    } = await import("./assignment-db");

    const src = fs.readFileSync(path.resolve(import.meta.dirname, "assignment-db.ts"), "utf8");
    expect(src).toContain("hashProtectedOutputPassword");
    expect(src).toContain("resolveProtectedAssignmentPasswordHash");
    expect(src).not.toContain("passwordHash: input.visibility === \"protected\" ? input.passwordHash!.trim() : null");

    // 1) Raw password passed via `password` OR legacy `passwordHash` is ALWAYS scrypt-v1 hashed
    const fromPassword = resolveProtectedAssignmentPasswordHash({
      visibility: "protected",
      password: "SchoolPin2026",
    });
    expect(fromPassword).toMatch(/^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    expect(fromPassword).not.toContain("SchoolPin2026");
    expect(verifyProtectedOutputPassword("SchoolPin2026", fromPassword!)).toBe(true);
    expect(verifyProtectedOutputPassword("WrongPin2026", fromPassword!)).toBe(false);

    const fromLegacyRaw = resolveProtectedAssignmentPasswordHash({
      visibility: "protected",
      passwordHash: "PlainPin99",
    });
    expect(fromLegacyRaw).toMatch(/^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    expect(verifyProtectedOutputPassword("PlainPin99", fromLegacyRaw!)).toBe(true);

    // 2) Already-hashed scrypt-v1 string passed via legacy `passwordHash` is preserved without double-hashing
    const preserved = resolveProtectedAssignmentPasswordHash({
      visibility: "protected",
      passwordHash: fromPassword!,
    });
    expect(preserved).toBe(fromPassword);

    // 3) Short (<6 char) PIN or missing password on protected visibility is rejected
    expect(() =>
      resolveProtectedAssignmentPasswordHash({ visibility: "protected", password: "1234" }),
    ).toThrow(AssignmentValidationError);
    expect(() =>
      resolveProtectedAssignmentPasswordHash({ visibility: "protected" }),
    ).toThrow(AssignmentValidationError);
    expect(resolveProtectedAssignmentPasswordHash({ visibility: "public" })).toBeNull();
  });

  it("fails closed in verifySourceWorksOwnedByUser when NODE_ENV=production and DB is unavailable (MINOR-2)", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const store = new PersistentUpgradeOrderStore();
      await expect(store.verifySourceWorksOwnedByUser(42, [101])).rejects.toBeInstanceOf(
        UpgradePermissionError,
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("eliminates snapshot blob loading and dead snapshotReferencesAsset helper from domain-db.ts (P1-19 / MINOR-3)", () => {
    const domainDbSource = fs.readFileSync(path.resolve(import.meta.dirname, "domain-db.ts"), "utf8");
    const fnStart = domainDbSource.indexOf("export async function getAssetUsageForUser");
    const fnEnd = domainDbSource.indexOf("export async function deleteAssetForUser");
    const body = domainDbSource.slice(fnStart, fnEnd);

    expect(body).not.toContain("select({ snapshot: workVersions.snapshot })");
    expect(body).toContain("select({ id: workVersions.id })");
    expect(body).toContain("JSON_CONTAINS");
    expect(body).toContain(".limit(ASSET_USAGE_VERSION_SCAN_LIMIT)");
    expect(domainDbSource).not.toContain("function snapshotReferencesAsset");
  });

  it("resolves share_grant deep-links and flushes due quiet-hours deferred reminders instead of black-holing them (P1-22)", async () => {
    expect(resolveNotificationTargetPath("share_grant", "42")).toBe("/evidence?shareGrantId=42");
    expect(resolveNotificationTargetPath("share_grant", null)).toBe("/evidence");

    resetNotificationRuntimeStateForTests();
    updateNotificationPreferencesForUser(505, {
      remindersEnabled: true,
      quietHoursEnabled: true,
      quietHoursStart: "22:00",
      quietHoursEnd: "07:00",
    });

    // Schedule at 23:30 Asia/Riyadh -> deferred until 07:00 next morning
    const lateNight = new Date("2026-12-27T23:30:00+03:00");
    const deferred = await scheduleContextualReminderForUser({
      userId: 505,
      dedupeKey: "quiet-test-505",
      title: "موعد اعتماد تقرير الأداء",
      body: "يرجى مراجعة التقرير",
      targetType: "work",
      targetId: "88",
      dueDateSourceLabel: "جدول المراجعة المدرسي",
      now: lateNight,
    });
    expect(deferred.status).toBe("deferred_quiet_hours");
    expect(deferred.deliverAfter).not.toBeNull();

    // Before 07:00 -> still deferred (0 promoted)
    const beforeMorning = await flushDueDeferredRemindersForUser(505, {
      now: new Date("2026-12-28T06:30:00+03:00"),
    });
    expect(beforeMorning.promoted).toBe(0);

    // At 07:05 -> automatically promoted from deferred_quiet_hours to delivered!
    const morningFlush = await flushDueDeferredRemindersForUser(505, {
      now: new Date("2026-12-28T07:05:00+03:00"),
    });
    expect(morningFlush.promoted).toBe(1);

    // Re-flushing is idempotent (0 promoted second time)
    const secondFlush = await flushDueDeferredRemindersForUser(505, {
      now: new Date("2026-12-28T07:10:00+03:00"),
    });
    expect(secondFlush.promoted).toBe(0);

    resetNotificationRuntimeStateForTests();
  });
});

describe("v8.0-S1 Track B — Unified 2026 AI Router (LOG-26 / LOG-31)", () => {
  it("enforces Paid-tier PDPL gate, explicit store:false privacy mode, and zero hardcoded API keys", () => {
    // Route table always disables server-side storage
    for (const cfg of Object.values(AI_2026_ROUTE_TABLE)) {
      expect(cfg.store).toBe(false);
    }

    const payload = buildInteractions2026Payload({
      taskClass: "structured_form",
      prompt: "أنشئ خطة درس في الرياضيات",
      systemInstruction: "التزم بالمنهج السعودي",
    });
    expect(payload.store).toBe(false);
    expect(payload.model).toBe("gemini-helium");
    expect(payload.generation_config.thinking_level).toBe("low");

    // Paid-tier enforcement
    expect(() => assertPdplPaidTier({ NODE_ENV: "production", SERS_GEMINI_TIER: "" } as NodeJS.ProcessEnv)).toThrow(
      AIProviderError,
    );
    expect(() => assertPdplPaidTier({ NODE_ENV: "test", SERS_GEMINI_TIER: "free" } as NodeJS.ProcessEnv)).toThrow(
      AIProviderError,
    );
    expect(() => assertPdplPaidTier({ NODE_ENV: "production", SERS_GEMINI_TIER: "paid" } as NodeJS.ProcessEnv)).not.toThrow();

    // Zero hardcoded Gemini/API keys in source
    for (const file of ["ai-router-2026.ts", "ai-provider-adapter.ts"]) {
      const src = fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8");
      expect(src).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    }
  });

  it("rejects MAX_TOKENS, SAFETY, RECITATION, and incomplete statuses in both ai-router-2026 and invokeGeminiProvider", async () => {
    expect(assertSafeGeminiFinishReason("STOP")).toBe("stop");
    expect(assertSafeGeminiFinishReason(undefined)).toBe("stop");
    for (const bad of ["MAX_TOKENS", "SAFETY", "RECITATION", "PROHIBITED_CONTENT", "INCOMPLETE", "FAILED"]) {
      expect(() => assertSafeGeminiFinishReason(bad)).toThrow(AIProviderError);
    }

    // invokeGeminiProvider MUST reject MAX_TOKENS instead of faking finish_reason: "stop"!
    await expect(
      invokeGeminiProvider({
        messages: [{ role: "user", content: "اختبار الاقتطاع" }],
        maxTokens: 128,
        signal: new AbortController().signal,
        env: { GEMINI_API_KEY: "SYNTHETIC_KEY_FINISH_TEST", SERS_GEMINI_TIER: "paid" } as NodeJS.ProcessEnv,
        clientFactory: () => ({
          models: {
            generateContent: async () => ({
              text: '{"partial": true',
              candidates: [{ finishReason: "MAX_TOKENS" }],
            }),
          },
        }),
      }),
    ).rejects.toMatchObject({ name: "AIProviderError", kind: "invalid_response" });

    // invokeAiRouter2026 MUST reject SAFETY / incomplete responses cleanly
    await expect(
      invokeAiRouter2026({
        taskClass: "fast_draft",
        prompt: "اختبار الحماية",
        signal: new AbortController().signal,
        env: { GEMINI_API_KEY: "SYNTHETIC_KEY_ROUTER_SAFETY", SERS_GEMINI_TIER: "paid" } as NodeJS.ProcessEnv,
        clientFactory: () => ({
          interactions: {
            create: async payload => {
              expect(payload.store).toBe(false);
              return { status: "incomplete", text: "نص مقطوع" };
            },
          },
        }),
      }),
    ).rejects.toMatchObject({ name: "AIProviderError", kind: "invalid_response" });
  });

  it("retries 429 and 503 with exponential backoff + jitter and recovers cleanly while never leaking keys", async () => {
    // Verify exponential growth with bounded jitter
    const d0 = computeExponentialBackoffMs(0, { baseDelayMs: 200, maxDelayMs: 4000, jitterRatio: 0.25, randomFn: () => 0.5 });
    const d1 = computeExponentialBackoffMs(1, { baseDelayMs: 200, maxDelayMs: 4000, jitterRatio: 0.25, randomFn: () => 0.5 });
    const d2 = computeExponentialBackoffMs(2, { baseDelayMs: 200, maxDelayMs: 4000, jitterRatio: 0.25, randomFn: () => 0.5 });
    expect(d0).toBe(200);
    expect(d1).toBe(400);
    expect(d2).toBe(800);

    const lowJitter = computeExponentialBackoffMs(1, { baseDelayMs: 200, jitterRatio: 0.25, randomFn: () => 0 });
    const highJitter = computeExponentialBackoffMs(1, { baseDelayMs: 200, jitterRatio: 0.25, randomFn: () => 1 });
    expect(lowJitter).toBe(300);
    expect(highJitter).toBe(500);

    let calls = 0;
    const retryDelays: number[] = [];
    const seenPayloads: Array<{ store: boolean; model: string }> = [];

    const result = await invokeAiRouter2026({
      taskClass: "fast_draft",
      prompt: "اكتب مقدمة تقرير مدرسي",
      signal: new AbortController().signal,
      env: {
        NODE_ENV: "production",
        SERS_GEMINI_TIER: "paid",
        GEMINI_API_KEY: "SYNTHETIC_NEVER_LEAK_PAID_KEY",
      } as NodeJS.ProcessEnv,
      retryPolicy: {
        maxRetries: 2,
        baseDelayMs: 100,
        jitterRatio: 0.2,
        randomFn: () => 0.5,
        sleepFn: async ms => {
          retryDelays.push(ms);
        },
      },
      clientFactory: () => ({
        interactions: {
          create: async payload => {
            calls += 1;
            seenPayloads.push({ store: payload.store, model: payload.model });
            if (calls === 1) throw { status: 429, message: "RESOURCE_EXHAUSTED" };
            if (calls === 2) throw { status: 503, message: "SERVICE_UNAVAILABLE" };
            return {
              id: "int_ok_1",
              status: "completed",
              outputs: [{ type: "text", text: "مقدمة تقرير تربوي متكاملة" }],
              usage: { total_input_tokens: 20, total_output_tokens: 15, total_tokens: 35 },
            };
          },
        },
      }),
    });

    expect(calls).toBe(3);
    expect(retryDelays).toEqual([100, 200]);
    expect(seenPayloads.every(p => p.store === false)).toBe(true);
    expect(result.storeDisabled).toBe(true);
    expect(result.choices[0]?.finish_reason).toBe("stop");
    expect(result.choices[0]?.message.content).toBe("مقدمة تقرير تربوي متكاملة");
  });

  it("aborts in-flight client.interactions.create immediately when signal fires (MAJOR-2)", async () => {
    const controller = new AbortController();
    const startMs = Date.now();

    const pending = invokeAiRouter2026({
      taskClass: "fast_draft",
      prompt: "اختبار الإلغاء أثناء التنفيذ",
      signal: controller.signal,
      env: {
        NODE_ENV: "production",
        SERS_GEMINI_TIER: "paid",
        GEMINI_API_KEY: "SYNTHETIC_ABORT_TEST_KEY",
      } as NodeJS.ProcessEnv,
      clientFactory: () => ({
        interactions: {
          create: () =>
            new Promise(() => {
              // Deliberately hangs forever unless Promise.race abort promise resolves/rejects
            }),
        },
      }),
    });

    setTimeout(() => controller.abort(), 30);

    await expect(pending).rejects.toMatchObject({
      name: "AIProviderError",
      kind: "timeout",
    });
    expect(Date.now() - startMs).toBeLessThan(2_000);
  });
});

describe("v8.0-S1 Track B — Transactional Email Service RTL Templates & Transports (S-08 / LOG-32)", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ["RESEND_API_KEY", "SERS_RESEND_API_KEY", "SERS_SMTP_HOST", "SERS_SMTP_PORT", "SERS_EMAIL_PROVIDER", "SERS_EMAIL_FROM"]) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("renders valid Arabic RTL HTML & text templates (password reset, school invite, receipt) and escapes unsafe HTML", () => {
    const reset = renderPasswordResetEmail({
      recipientName: "أ. <script>alert(1)</script>سارة",
      resetUrl: "https://sers.edu.sa/reset-password?token=abc123",
      expiresMinutes: 30,
    });
    expect(reset.dir).toBe("rtl");
    expect(reset.lang).toBe("ar");
    expect(reset.html).toContain('dir="rtl"');
    expect(reset.html).toContain('lang="ar"');
    expect(reset.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(reset.html).not.toContain("<script>");
    expect(reset.text).toContain("https://sers.edu.sa/reset-password?token=abc123");

    const invite = renderSchoolInviteEmail({
      recipientName: "أ. خالد الحربي",
      schoolName: "متوسطة الملك عبدالعزيز",
      inviterName: "مدير المدرسة",
      roleLabelAr: "معلم / عضو",
      inviteUrl: "https://sers.edu.sa/account?inviteToken=inv-123",
      expiresDays: 7,
    });
    expect(invite.html).toContain('dir="rtl"');
    expect(invite.html).toContain("متوسطة الملك عبدالعزيز");
    expect(invite.text).toContain("https://sers.edu.sa/account?inviteToken=inv-123");

    const receipt = renderOrderReceiptEmail({
      recipientName: "أ. نورة القحطاني",
      orderRef: "SERS-UPG-00042",
      templateLabel: "البطاقة التنظيمية المدرسية",
      schoolContext: "ابتدائية النور",
      trackLabelAr: "تصميم PDF مباشر",
      createdAtAr: "1448/05/12",
    });
    expect(receipt.html).toContain('dir="rtl"');
    expect(receipt.html).toContain("SERS-UPG-00042");
    expect(receipt.text).toContain("SERS-UPG-00042");
  });

  it("supports safe dev_log fallback without leaking tokens, mocked Resend API dispatch, and refuses non-loopback SMTP outside production", async () => {
    expect(resolveEmailTransportMode({} as NodeJS.ProcessEnv)).toBe("dev_log");

    const loggedEvents: Array<Record<string, unknown>> = [];
    const resetTpl = renderPasswordResetEmail({
      recipientName: "أ. فهد",
      resetUrl: "https://sers.edu.sa/reset-password?token=SUPER_SECRET_TOKEN_XYZ",
    });
    const devRes = await sendTransactionalEmail(
      {
        to: "fahad@school.edu.sa",
        subject: resetTpl.subject,
        html: resetTpl.html,
        text: resetTpl.text,
        template: "password_reset",
      },
      { env: {} as NodeJS.ProcessEnv, logger: ev => loggedEvents.push(ev) },
    );
    expect(devRes).toMatchObject({ delivered: true, transport: "dev_log", toDomain: "school.edu.sa" });
    expect(loggedEvents).toHaveLength(1);
    expect(JSON.stringify(loggedEvents[0])).not.toContain("SUPER_SECRET_TOKEN_XYZ");
    expect(JSON.stringify(loggedEvents[0])).not.toContain("fahad@school.edu.sa");

    // Mocked Resend transport
    const resendCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const resendRes = await sendTransactionalEmail(
      {
        to: "principal@school.edu.sa",
        subject: resetTpl.subject,
        html: resetTpl.html,
        text: resetTpl.text,
        template: "password_reset",
      },
      {
        env: {
          RESEND_API_KEY: "re_synthetic_test_key",
          SERS_EMAIL_FROM: "no-reply@sers.edu.sa",
        } as NodeJS.ProcessEnv,
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          resendCalls.push({
            url: String(url),
            body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
          });
          return new Response(JSON.stringify({ id: "re_msg_1001" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }) as typeof fetch,
      },
    );
    expect(resendRes).toMatchObject({ delivered: true, transport: "resend", messageId: "re_msg_1001" });
    expect(resendCalls).toHaveLength(1);
    expect(resendCalls[0]?.body.html).toContain('dir="rtl"');

    // Non-loopback SMTP refused outside production
    await expect(
      sendTransactionalEmail(
        {
          to: "teacher@school.edu.sa",
          subject: "اختبار",
          html: "<p>اختبار</p>",
          text: "اختبار",
        },
        {
          env: {
            NODE_ENV: "test",
            SERS_SMTP_HOST: "smtp.external.example",
            SERS_SMTP_PORT: "587",
          } as NodeJS.ProcessEnv,
        },
      ),
    ).rejects.toBeInstanceOf(EmailPolicyError);
  });
});

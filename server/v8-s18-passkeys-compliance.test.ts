import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomUUID,
} from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "../shared/const";
import {
  COMPLIANCE_PILLARS,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  PASSKEY_SUPPORTED_ALGS,
  SERS_COMPLIANCE_CONTROLS_CATALOG,
} from "../shared/v8-s18-national-scale-contracts";
import { auditLogs, users } from "../drizzle/schema";
import {
  complianceAttestations,
  userPasskeys,
  webauthnChallenges,
} from "../drizzle/v8-s18-national-scale";
import type { TrpcContext } from "./_core/context";
import { ENV } from "./_core/env";
import { getDb } from "./db";
import { appRouter } from "./routers";
import { buildCompliancePackHtml } from "./v8-s18-national-scale-router";
import {
  assertAllowedClientOrigin,
  resolvePasskeyRpContext,
} from "./v8-s18-passkeys-db";
import { createNationalScaleAdapters } from "./v8-s18-vector-cache-adapter";

const HAS_DB = Boolean(process.env.DATABASE_URL);

const TEST_ORIGIN = "http://localhost:3000";
const TEST_RP_ID = "localhost";

interface CapturedCookie {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

function makeCtx(options: {
  user: {
    id: number;
    openId: string;
    name: string;
    email: string;
    role: "user" | "admin";
  } | null;
  origin?: string;
}): { ctx: TrpcContext; cookies: CapturedCookie[] } {
  const cookies: CapturedCookie[] = [];
  const ctx: TrpcContext = {
    user: options.user
      ? {
          id: options.user.id,
          openId: options.user.openId,
          name: options.user.name,
          email: options.user.email,
          role: options.user.role,
          loginMethod: "standalone",
          signatureAssetId: null,
          signatureDataUrl: null,
          preferredVisualThemeId: null,
          preferredNumeralMode: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        }
      : null,
    req: {
      headers: {
        origin: options.origin ?? TEST_ORIGIN,
        host: "localhost:3000",
      },
      protocol: "http",
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as TrpcContext["req"],
    res: {
      cookie: (
        name: string,
        value: string,
        cookieOptions: Record<string, unknown>,
      ) => {
        cookies.push({ name, value, options: cookieOptions });
      },
    } as unknown as TrpcContext["res"],
  };
  return { ctx, cookies };
}

function buildAuthenticatorData(params: {
  rpId: string;
  flags?: number;
  signCount: number;
}): Buffer {
  const rpIdHash = createHash("sha256").update(params.rpId, "utf8").digest();
  const flagsBuf = Buffer.from([params.flags ?? 0x05]); // UP (0x01) + UV (0x04)
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32BE(params.signCount, 0);
  return Buffer.concat([rpIdHash, flagsBuf, countBuf]);
}

function buildClientDataJsonBase64Url(params: {
  type: "webauthn.create" | "webauthn.get";
  challenge: string;
  origin: string;
  crossOrigin?: boolean;
}): { raw: Buffer; base64Url: string } {
  const raw = Buffer.from(
    JSON.stringify({
      type: params.type,
      challenge: params.challenge,
      origin: params.origin,
      crossOrigin: params.crossOrigin ?? false,
    }),
    "utf8",
  );
  return { raw, base64Url: raw.toString("base64url") };
}

function signAssertionPayload(params: {
  privateKeyPem: string;
  authData: Buffer;
  rawClientDataJson: Buffer;
  dsaEncoding?: "der" | "ieee-p1363";
}): Buffer {
  const clientDataHash = createHash("sha256")
    .update(params.rawClientDataJson)
    .digest();
  const signedData = Buffer.concat([params.authData, clientDataHash]);
  const signer = createSign("SHA256");
  signer.update(signedData);
  signer.end();
  if (params.dsaEncoding) {
    return signer.sign({
      key: params.privateKeyPem,
      dsaEncoding: params.dsaEncoding,
    });
  }
  return signer.sign(params.privateKeyPem);
}

// ─── 1. Hermetic Contracts, Compliance Catalog & Production Origin Policy ───

describe("v8.3-S18 Contracts & 18-Control Saudi Compliance Catalog", () => {
  it("defines Passkey KS-15 constants and 18 concrete Saudi controls (7 PDPL, 7 NCA, 4 SAIP/MoE) anchored to real files", () => {
    expect(PASSKEY_CHALLENGE_TTL_SECONDS).toBe(300);
    expect(PASSKEY_SUPPORTED_ALGS).toEqual([-7, -257]);
    expect(COMPLIANCE_PILLARS).toEqual(["sdaia_pdpl", "nca_ecc", "saip_moe"]);
    expect(SERS_COMPLIANCE_CONTROLS_CATALOG).toHaveLength(18);

    const byPillar = {
      sdaia_pdpl: SERS_COMPLIANCE_CONTROLS_CATALOG.filter(
        c => c.pillar === "sdaia_pdpl",
      ),
      nca_ecc: SERS_COMPLIANCE_CONTROLS_CATALOG.filter(
        c => c.pillar === "nca_ecc",
      ),
      saip_moe: SERS_COMPLIANCE_CONTROLS_CATALOG.filter(
        c => c.pillar === "saip_moe",
      ),
    };
    expect(byPillar.sdaia_pdpl).toHaveLength(7);
    expect(byPillar.nca_ecc).toHaveLength(7);
    expect(byPillar.saip_moe).toHaveLength(4);

    const repoRoot = path.resolve(process.cwd());
    const forbiddenRegex = /قائد مدرسة|قائدة مدرسة|إبلاس|إي بلس/;

    for (const control of SERS_COMPLIANCE_CONTROLS_CATALOG) {
      const fullPath = path.join(repoRoot, control.evidenceAnchor);
      expect(
        fs.existsSync(fullPath),
        `Missing evidence anchor file: ${control.evidenceAnchor}`,
      ).toBe(true);
      expect(control.titleAr).not.toMatch(forbiddenRegex);
      expect(control.descriptionAr).not.toMatch(forbiddenRegex);
      if (control.ownerActionAr) {
        expect(control.ownerActionAr).not.toMatch(forbiddenRegex);
      }
    }
  });

  it("blocks localhost RP/origin spoofing when running in production with an HTTPS APP_PUBLIC_ORIGIN", () => {
    const prevIsProduction = ENV.isProduction;
    const prevAppPublicOrigin = ENV.appPublicOrigin;
    const prevProcessOrigin = process.env.APP_PUBLIC_ORIGIN;
    try {
      ENV.isProduction = true;
      ENV.appPublicOrigin = "https://sers.edu.sa";
      process.env.APP_PUBLIC_ORIGIN = "https://sers.edu.sa";

      const rp = resolvePasskeyRpContext("http://localhost:9999");
      expect(rp.rpId).toBe("sers.edu.sa");
      expect(rp.origin).toBe("https://sers.edu.sa");

      expect(() =>
        assertAllowedClientOrigin(
          "http://localhost:9999",
          "http://localhost:9999",
          "localhost",
        ),
      ).toThrow();

      expect(() =>
        assertAllowedClientOrigin(
          "https://sers.edu.sa",
          "https://sers.edu.sa",
          "sers.edu.sa",
        ),
      ).not.toThrow();
    } finally {
      ENV.isProduction = prevIsProduction;
      ENV.appPublicOrigin = prevAppPublicOrigin;
      if (prevProcessOrigin === undefined) {
        delete process.env.APP_PUBLIC_ORIGIN;
      } else {
        process.env.APP_PUBLIC_ORIGIN = prevProcessOrigin;
      }
    }
  });
});

// ─── 2. Live MySQL Passkeys (`KS-15`) & Compliance Pack Integration Suite ───

describe.skipIf(!HAS_DB)(
  "v8.3-S18 Live MySQL — Cryptographic WebAuthn Passkeys & Compliance Pack",
  () => {
  const runSuffix = randomUUID().slice(0, 8);
  const testOrgId = 980000 + Math.floor(Math.random() * 10000);
  const createdUserIds: number[] = [];

  let userA: {
    id: number;
    openId: string;
    name: string;
    email: string;
    role: "user";
  };
  let userB: {
    id: number;
    openId: string;
    name: string;
    email: string;
    role: "user";
  };
  let adminUser: {
    id: number;
    openId: string;
    name: string;
    email: string;
    role: "admin";
  };

  const ecKeyPair = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const rsaKeyPair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const ecCredentialId = `cred-ec-${runSuffix}`;
  const rsaCredentialId = `cred-rsa-${runSuffix}`;
  let registeredEcPasskeyId = 0;

  const savedEnv = {
    appId: ENV.appId,
    cookieSecret: ENV.cookieSecret,
    appPublicOrigin: ENV.appPublicOrigin,
  };

  beforeAll(async () => {
    if (!ENV.appId) ENV.appId = "sers-v8-s18-test";
    if (!ENV.cookieSecret || ENV.cookieSecret.length < 32) {
      ENV.cookieSecret =
        "sers-v8-s18-test-jwt-secret-key-0123456789-ABCDEFGHIJKLMN";
    }
    if (!ENV.appPublicOrigin) ENV.appPublicOrigin = TEST_ORIGIN;

    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL is required for live MySQL tests");

    const seedUsers = [
      {
        openId: `s18-user-a-${runSuffix}`,
        name: "المعلم خالد الشمري",
        email: `s18-a-${runSuffix}@sers.test`,
        role: "user" as const,
      },
      {
        openId: `s18-user-b-${runSuffix}`,
        name: "المعلمة نورة العتيبي",
        email: `s18-b-${runSuffix}@sers.test`,
        role: "user" as const,
      },
      {
        openId: `s18-admin-${runSuffix}`,
        name: "مدير المنصة التنفيذي",
        email: `s18-admin-${runSuffix}@sers.test`,
        role: "admin" as const,
      },
    ];

    const ids: number[] = [];
    for (const u of seedUsers) {
      const [inserted] = await db
        .insert(users)
        .values({
          openId: u.openId,
          name: u.name,
          email: u.email,
          loginMethod: "standalone",
          role: u.role,
        })
        .$returningId();
      ids.push(inserted.id);
      createdUserIds.push(inserted.id);
    }

    userA = { ...seedUsers[0], id: ids[0] };
    userB = { ...seedUsers[1], id: ids[1] };
    adminUser = { ...seedUsers[2], id: ids[2] };
  });

  afterAll(async () => {
    ENV.appId = savedEnv.appId;
    ENV.cookieSecret = savedEnv.cookieSecret;
    ENV.appPublicOrigin = savedEnv.appPublicOrigin;

    const db = await getDb();
    if (!db) return;
    await db
      .delete(complianceAttestations)
      .where(eq(complianceAttestations.organizationId, testOrgId));
    if (createdUserIds.length > 0) {
      await db
        .delete(auditLogs)
        .where(inArray(auditLogs.actorUserId, createdUserIds));
      await db
        .delete(webauthnChallenges)
        .where(inArray(webauthnChallenges.userId, createdUserIds));
      await db
        .delete(userPasskeys)
        .where(inArray(userPasskeys.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await db
      .delete(webauthnChallenges)
      .where(
        eq(
          webauthnChallenges.emailNormalized,
          `unknown-${runSuffix}@sers.test`,
        ),
      );
  });

  it("registers a real ECDSA P-256 passkey and rejects challenge replay, untrusted origins, and wrong rpIdHash", async () => {
    const callerA = appRouter.createCaller(makeCtx({ user: userA }).ctx)
      .nationalScale;

    // 1. Untrusted origin rejection
    const badOriginChallenge = await callerA.passkeys.beginRegistration();
    const badOriginClient = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: badOriginChallenge.challenge,
      origin: "https://evil-phishing.example.com",
    });
    const validAuthData = buildAuthenticatorData({
      rpId: badOriginChallenge.rpId,
      signCount: 1,
    });
    await expect(
      callerA.passkeys.finishRegistration({
        challenge: badOriginChallenge.challenge,
        credentialId: `cred-bad-origin-${runSuffix}`,
        publicKeySpkiPem: ecKeyPair.publicKey,
        coseAlgorithm: -7,
        clientDataJsonBase64Url: badOriginClient.base64Url,
        authenticatorDataBase64Url: validAuthData.toString("base64url"),
        transports: ["internal"],
        deviceLabelAr: "جهاز غير موثوق",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    // 2. Wrong rpIdHash rejection
    const badRpChallenge = await callerA.passkeys.beginRegistration();
    const goodClientForBadRp = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: badRpChallenge.challenge,
      origin: TEST_ORIGIN,
    });
    const wrongRpAuthData = buildAuthenticatorData({
      rpId: "attacker.example.com",
      signCount: 1,
    });
    await expect(
      callerA.passkeys.finishRegistration({
        challenge: badRpChallenge.challenge,
        credentialId: `cred-bad-rp-${runSuffix}`,
        publicKeySpkiPem: ecKeyPair.publicKey,
        coseAlgorithm: -7,
        clientDataJsonBase64Url: goodClientForBadRp.base64Url,
        authenticatorDataBase64Url: wrongRpAuthData.toString("base64url"),
        transports: ["internal"],
        deviceLabelAr: "نطاق غير مطابق",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    // 3. Valid ECDSA P-256 registration
    const regChallenge = await callerA.passkeys.beginRegistration({
      deviceLabelAr: "MacBook Touch ID",
    });
    expect(regChallenge.rpId).toBe(TEST_RP_ID);
    expect(regChallenge.timeoutMs).toBe(PASSKEY_CHALLENGE_TTL_SECONDS * 1000);
    expect(regChallenge.pubKeyCredParams).toEqual([
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 },
    ]);

    const regClientData = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: regChallenge.challenge,
      origin: TEST_ORIGIN,
    });
    const regAuthData = buildAuthenticatorData({
      rpId: regChallenge.rpId,
      signCount: 1,
    });

    const created = await callerA.passkeys.finishRegistration({
      challenge: regChallenge.challenge,
      credentialId: ecCredentialId,
      publicKeySpkiPem: ecKeyPair.publicKey,
      coseAlgorithm: -7,
      clientDataJsonBase64Url: regClientData.base64Url,
      authenticatorDataBase64Url: regAuthData.toString("base64url"),
      transports: ["internal", "hybrid"],
      deviceLabelAr: "مفتاح Touch ID للمعلم خالد",
      backedUp: true,
    });

    expect(created.id).toBeGreaterThan(0);
    expect(created.credentialId).toBe(ecCredentialId);
    expect(created.coseAlgorithm).toBe(-7);
    expect(created.signCount).toBe(1);
    expect(created.backedUp).toBe(true);
    expect(created.revokedAt).toBeNull();
    registeredEcPasskeyId = created.id;

    // 4. Single-use challenge replay MUST be rejected (409 CONFLICT)
    await expect(
      callerA.passkeys.finishRegistration({
        challenge: regChallenge.challenge,
        credentialId: `cred-replay-${runSuffix}`,
        publicKeySpkiPem: ecKeyPair.publicKey,
        coseAlgorithm: -7,
        clientDataJsonBase64Url: regClientData.base64Url,
        authenticatorDataBase64Url: regAuthData.toString("base64url"),
        transports: ["internal"],
        deviceLabelAr: "إعادة استخدام مرفوضة",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // 5. Cross-origin registration (clientData.crossOrigin === true) MUST be rejected (UNAUTHORIZED)
    const crossOriginChallenge = await callerA.passkeys.beginRegistration();
    const crossOriginClient = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: crossOriginChallenge.challenge,
      origin: TEST_ORIGIN,
      crossOrigin: true,
    });
    const crossOriginAuth = buildAuthenticatorData({
      rpId: crossOriginChallenge.rpId,
      signCount: 1,
    });
    await expect(
      callerA.passkeys.finishRegistration({
        challenge: crossOriginChallenge.challenge,
        credentialId: `cred-cross-origin-${runSuffix}`,
        publicKeySpkiPem: ecKeyPair.publicKey,
        coseAlgorithm: -7,
        clientDataJsonBase64Url: crossOriginClient.base64Url,
        authenticatorDataBase64Url: crossOriginAuth.toString("base64url"),
        transports: ["internal"],
        deviceLabelAr: "تسجيل عابر للنطاقات مرفوض",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    // 6. Expired challenge TTL MUST be rejected (UNAUTHORIZED)
    const expiredChallenge = await callerA.passkeys.beginRegistration();
    const db = await getDb();
    if (!db) throw new Error("DB unavailable");
    await db
      .update(webauthnChallenges)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(webauthnChallenges.challenge, expiredChallenge.challenge));
    const expiredClient = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: expiredChallenge.challenge,
      origin: TEST_ORIGIN,
    });
    const expiredAuth = buildAuthenticatorData({
      rpId: expiredChallenge.rpId,
      signCount: 1,
    });
    await expect(
      callerA.passkeys.finishRegistration({
        challenge: expiredChallenge.challenge,
        credentialId: `cred-expired-${runSuffix}`,
        publicKeySpkiPem: ecKeyPair.publicKey,
        coseAlgorithm: -7,
        clientDataJsonBase64Url: expiredClient.base64Url,
        authenticatorDataBase64Url: expiredAuth.toString("base64url"),
        transports: ["internal"],
        deviceLabelAr: "تحدٍ منتهي الصلاحية",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("verifies real ECDSA P-256 assertions (ASN.1 DER + IEEE P1363 64B), sets SERS session cookie, prevents user enumeration, and rejects replay / tampered signatures / cloned signCount", async () => {
    // 1. Unknown email returns empty allowCredentialIds without enumerating/throwing
    const anonEnum = makeCtx({ user: null });
    const enumResult = await appRouter
      .createCaller(anonEnum.ctx)
      .nationalScale.passkeys.beginAuthentication({
        email: `unknown-${runSuffix}@sers.test`,
      });
    expect(enumResult.allowCredentialIds).toEqual([]);
    expect(enumResult.challenge.length).toBeGreaterThan(20);

    // 2. Real ASN.1 DER ECDSA P-256 assertion (signCount = 2) -> sets session cookie
    const authCtx1 = makeCtx({ user: null });
    const anonCaller1 = appRouter.createCaller(authCtx1.ctx).nationalScale;
    const ch1 = await anonCaller1.passkeys.beginAuthentication({
      email: userA.email,
    });
    expect(ch1.allowCredentialIds).toContain(ecCredentialId);

    const clientData1 = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: ch1.challenge,
      origin: TEST_ORIGIN,
    });
    const authData1 = buildAuthenticatorData({
      rpId: ch1.rpId,
      signCount: 2,
    });
    const sigDer1 = signAssertionPayload({
      privateKeyPem: ecKeyPair.privateKey,
      authData: authData1,
      rawClientDataJson: clientData1.raw,
      dsaEncoding: "der",
    });

    const loginRes1 = await anonCaller1.passkeys.finishAuthentication({
      challenge: ch1.challenge,
      credentialId: ecCredentialId,
      clientDataJsonBase64Url: clientData1.base64Url,
      authenticatorDataBase64Url: authData1.toString("base64url"),
      signatureBase64Url: sigDer1.toString("base64url"),
    });
    expect(loginRes1.authenticated).toBe(true);
    expect(loginRes1.user.id).toBe(userA.id);
    expect(loginRes1.signCount).toBe(2);
    expect(authCtx1.cookies.some(c => c.name === COOKIE_NAME && c.value.length > 20)).toBe(
      true,
    );

    // 3. Replay of consumed authentication challenge -> CONFLICT
    await expect(
      anonCaller1.passkeys.finishAuthentication({
        challenge: ch1.challenge,
        credentialId: ecCredentialId,
        clientDataJsonBase64Url: clientData1.base64Url,
        authenticatorDataBase64Url: authData1.toString("base64url"),
        signatureBase64Url: sigDer1.toString("base64url"),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // 4. Real IEEE P1363 raw 64-byte WebCrypto ECDSA P-256 assertion (signCount = 3)
    const authCtx2 = makeCtx({ user: null });
    const anonCaller2 = appRouter.createCaller(authCtx2.ctx).nationalScale;
    const ch2 = await anonCaller2.passkeys.beginAuthentication({
      email: userA.email,
    });
    const clientData2 = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: ch2.challenge,
      origin: TEST_ORIGIN,
    });
    const authData2 = buildAuthenticatorData({
      rpId: ch2.rpId,
      signCount: 3,
    });
    const sigRaw64 = signAssertionPayload({
      privateKeyPem: ecKeyPair.privateKey,
      authData: authData2,
      rawClientDataJson: clientData2.raw,
      dsaEncoding: "ieee-p1363",
    });
    expect(sigRaw64.length).toBe(64);

    const loginRes2 = await anonCaller2.passkeys.finishAuthentication({
      challenge: ch2.challenge,
      credentialId: ecCredentialId,
      clientDataJsonBase64Url: clientData2.base64Url,
      authenticatorDataBase64Url: authData2.toString("base64url"),
      signatureBase64Url: sigRaw64.toString("base64url"),
    });
    expect(loginRes2.authenticated).toBe(true);
    expect(loginRes2.signCount).toBe(3);
    expect(authCtx2.cookies.some(c => c.name === COOKIE_NAME)).toBe(true);

    // 5. Tampered signature MUST be rejected (UNAUTHORIZED, zero cookie)
    const authCtxTampered = makeCtx({ user: null });
    const anonCallerTampered = appRouter.createCaller(
      authCtxTampered.ctx,
    ).nationalScale;
    const chTampered = await anonCallerTampered.passkeys.beginAuthentication({
      email: userA.email,
    });
    const clientDataTampered = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: chTampered.challenge,
      origin: TEST_ORIGIN,
    });
    const authDataTampered = buildAuthenticatorData({
      rpId: chTampered.rpId,
      signCount: 4,
    });
    const goodSigForTamper = signAssertionPayload({
      privateKeyPem: ecKeyPair.privateKey,
      authData: authDataTampered,
      rawClientDataJson: clientDataTampered.raw,
      dsaEncoding: "ieee-p1363",
    });
    const tamperedSig = Buffer.from(goodSigForTamper);
    tamperedSig[0] ^= 0xff;

    await expect(
      anonCallerTampered.passkeys.finishAuthentication({
        challenge: chTampered.challenge,
        credentialId: ecCredentialId,
        clientDataJsonBase64Url: clientDataTampered.base64Url,
        authenticatorDataBase64Url: authDataTampered.toString("base64url"),
        signatureBase64Url: tamperedSig.toString("base64url"),
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(authCtxTampered.cookies).toHaveLength(0);

    // 6. Cloned authenticator signCount rollback/stall (signCount=3 <= stored 3) MUST be rejected (UNAUTHORIZED)
    const authCtxClone = makeCtx({ user: null });
    const anonCallerClone = appRouter.createCaller(
      authCtxClone.ctx,
    ).nationalScale;
    const chClone = await anonCallerClone.passkeys.beginAuthentication({
      email: userA.email,
    });
    const clientDataClone = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: chClone.challenge,
      origin: TEST_ORIGIN,
    });
    const authDataClone = buildAuthenticatorData({
      rpId: chClone.rpId,
      signCount: 3, // NOT greater than stored signCount=3!
    });
    const validSigClone = signAssertionPayload({
      privateKeyPem: ecKeyPair.privateKey,
      authData: authDataClone,
      rawClientDataJson: clientDataClone.raw,
      dsaEncoding: "der",
    });

    await expect(
      anonCallerClone.passkeys.finishAuthentication({
        challenge: chClone.challenge,
        credentialId: ecCredentialId,
        clientDataJsonBase64Url: clientDataClone.base64Url,
        authenticatorDataBase64Url: authDataClone.toString("base64url"),
        signatureBase64Url: validSigClone.toString("base64url"),
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(authCtxClone.cookies).toHaveLength(0);
  });

  it("supports RS256 (-257) passkey registration & authentication, enforces zero cross-user IDOR, and blocks revoked passkeys", async () => {
    const callerA = appRouter.createCaller(makeCtx({ user: userA }).ctx)
      .nationalScale;
    const callerB = appRouter.createCaller(makeCtx({ user: userB }).ctx)
      .nationalScale;

    // Register real RSA-2048 RS256 passkey for User A
    const chRsaReg = await callerA.passkeys.beginRegistration();
    const rsaRegClient = buildClientDataJsonBase64Url({
      type: "webauthn.create",
      challenge: chRsaReg.challenge,
      origin: TEST_ORIGIN,
    });
    const rsaRegAuth = buildAuthenticatorData({
      rpId: chRsaReg.rpId,
      signCount: 1,
    });
    const rsaCreated = await callerA.passkeys.finishRegistration({
      challenge: chRsaReg.challenge,
      credentialId: rsaCredentialId,
      publicKeySpkiPem: rsaKeyPair.publicKey,
      coseAlgorithm: -257,
      clientDataJsonBase64Url: rsaRegClient.base64Url,
      authenticatorDataBase64Url: rsaRegAuth.toString("base64url"),
      transports: ["usb"],
      deviceLabelAr: "مفتاح أمان USB RSA",
    });
    expect(rsaCreated.coseAlgorithm).toBe(-257);

    // Authenticate with RSA-2048 RS256 passkey
    const rsaAuthCtx = makeCtx({ user: null });
    const anonRsa = appRouter.createCaller(rsaAuthCtx.ctx).nationalScale;
    const chRsaAuth = await anonRsa.passkeys.beginAuthentication({
      email: userA.email,
    });
    const rsaAuthClient = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: chRsaAuth.challenge,
      origin: TEST_ORIGIN,
    });
    const rsaAuthData = buildAuthenticatorData({
      rpId: chRsaAuth.rpId,
      signCount: 2,
    });
    const rsaSig = signAssertionPayload({
      privateKeyPem: rsaKeyPair.privateKey,
      authData: rsaAuthData,
      rawClientDataJson: rsaAuthClient.raw,
    });
    const rsaLogin = await anonRsa.passkeys.finishAuthentication({
      challenge: chRsaAuth.challenge,
      credentialId: rsaCredentialId,
      clientDataJsonBase64Url: rsaAuthClient.base64Url,
      authenticatorDataBase64Url: rsaAuthData.toString("base64url"),
      signatureBase64Url: rsaSig.toString("base64url"),
    });
    expect(rsaLogin.authenticated).toBe(true);
    expect(rsaLogin.user.id).toBe(userA.id);

    // Cross-user IDOR isolation: User B cannot see or revoke User A's passkeys
    const listB = await callerB.passkeys.list();
    expect(listB).toHaveLength(0);
    await expect(
      callerB.passkeys.revoke({ passkeyId: registeredEcPasskeyId }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // User A revokes own EC passkey -> revoked passkey rejected on login
    const revokedRes = await callerA.passkeys.revoke({
      passkeyId: registeredEcPasskeyId,
    });
    expect(revokedRes.revoked).toBe(true);

    const revokedCtx = makeCtx({ user: null });
    const anonRevoked = appRouter.createCaller(revokedCtx.ctx).nationalScale;
    const chAfterRevoke = await anonRevoked.passkeys.beginAuthentication({
      email: userA.email,
    });
    expect(chAfterRevoke.allowCredentialIds).not.toContain(ecCredentialId);

    const revokedClient = buildClientDataJsonBase64Url({
      type: "webauthn.get",
      challenge: chAfterRevoke.challenge,
      origin: TEST_ORIGIN,
    });
    const revokedAuthData = buildAuthenticatorData({
      rpId: chAfterRevoke.rpId,
      signCount: 10,
    });
    const revokedSig = signAssertionPayload({
      privateKeyPem: ecKeyPair.privateKey,
      authData: revokedAuthData,
      rawClientDataJson: revokedClient.raw,
      dsaEncoding: "der",
    });
    await expect(
      anonRevoked.passkeys.finishAuthentication({
        challenge: chAfterRevoke.challenge,
        credentialId: ecCredentialId,
        clientDataJsonBase64Url: revokedClient.base64Url,
        authenticatorDataBase64Url: revokedAuthData.toString("base64url"),
        signatureBase64Url: revokedSig.toString("base64url"),
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("gates nationalScale.scale & compliance to admins, persists attestations in MySQL, and exports a real commercial %PDF- Compliance Pack", async () => {
    const callerUser = appRouter.createCaller(makeCtx({ user: userA }).ctx)
      .nationalScale;
    const callerAdmin = appRouter.createCaller(makeCtx({ user: adminUser }).ctx)
      .nationalScale;

    // Non-admin MUST be rejected with FORBIDDEN
    await expect(callerUser.scale.getAdapterStatus()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(callerUser.compliance.getSummary()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      callerUser.compliance.updateAttestation({
        organizationId: testOrgId,
        controlId: "PDPL-06",
        status: "in_review",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Admin gets live adapter status
    const adapterStatus = await callerAdmin.scale.getAdapterStatus();
    expect(adapterStatus.vectorHealthy).toBe(true);
    expect(adapterStatus.cacheHealthy).toBe(true);
    expect(["qdrant", "mysql_hybrid_fallback"]).toContain(
      adapterStatus.vectorBackend,
    );
    expect(["redis", "memory_lru_fallback"]).toContain(
      adapterStatus.cacheBackend,
    );

    // Admin reads 18-control compliance summary & updates attestation
    const before = await callerAdmin.compliance.getSummary({
      organizationId: testOrgId,
    });
    expect(before.totalControls).toBe(18);
    expect(before.pillars).toHaveLength(3);

    const updated = await callerAdmin.compliance.updateAttestation({
      organizationId: testOrgId,
      controlId: "SAIP-03",
      status: "verified",
      evidenceRef: "server/v8-zatca-adapter.ts#L1",
      notesAr: "تم التحقق من توليد رمز QR وفق معيار ZATCA المرحلتين 1 و 2.",
    });
    expect(updated.status).toBe("verified");
    expect(updated.updatedByUserId).toBe(adminUser.id);
    expect(updated.notesAr).toContain("ZATCA");

    const after = await callerAdmin.compliance.getSummary({
      organizationId: testOrgId,
      pillar: "saip_moe",
    });
    expect(after.controls).toHaveLength(4);
    expect(after.controls.find(c => c.controlId === "SAIP-03")?.status).toBe(
      "verified",
    );

    // Verify commercial HTML builder enforces independent identity (no ministry logo, zero forbidden copy)
    const html = buildCompliancePackHtml({
      entityNameAr: "منصة سيرس التعليمية (SERS)",
      generatedAtIso: new Date().toISOString(),
      summary: before,
      adapterStatus: await createNationalScaleAdapters().getStatus(),
    });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("SERS-COMP-PACK-V83");
    expect(html).not.toMatch(/قائد مدرسة|قائدة مدرسة|إبلاس|إي بلس/);

    // Admin exports real Chromium RTL PDF (`%PDF-`)
    const pdfExport = await callerAdmin.compliance.exportCompliancePackPdf({
      organizationId: testOrgId,
      entityNameAr: "منصة سيرس التعليمية — حزمة الامتثال الوطني",
    });
    expect(pdfExport.mimeType).toBe("application/pdf");
    expect(pdfExport.fileName).toMatch(/^sers-compliance-pack-\d{4}-\d{2}-\d{2}\.pdf$/);
    const pdfBytes = Buffer.from(pdfExport.base64, "base64");
    expect(pdfBytes.byteLength).toBe(pdfExport.byteLength);
    expect(pdfBytes.byteLength).toBeGreaterThan(5_000);
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  }, 45_000);
});

import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import capacitorConfig from "../capacitor.config";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import { userByogKeys } from "../drizzle/sers-play";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import {
  DEFAULT_PDF_QUEUE_MAX_CONCURRENT,
  DEFAULT_PDF_QUEUE_MAX_QUEUE_SIZE,
  DEFAULT_PDF_QUEUE_TIMEOUT_MS,
  getPdfQueueStats,
  PdfQueueCancelledError,
  PdfQueueDrainingError,
  PdfQueueOverloadedError,
  PdfQueueTimeoutError,
  PdfRenderQueue,
  sersPdfQueue,
} from "./v8-pdf-queue";
import {
  buildByogScopeKey,
  ByogVaultTamperError,
  decryptByogApiKey,
  encryptByogApiKey,
  maskByogApiKey,
  PLATFORM_INFRA_AUDIT_ACTIONS,
  platformInfraRouter,
  resolveByogGeminiKey,
} from "./v8-platform-infra-router";
import {
  computeSha256Hex,
  createSovereignStorageClient,
  DEFAULT_SOVEREIGN_REGION,
  getSovereignStoragePublicStatus,
  sanitizeSovereignObjectKey,
  signS3RequestSigV4,
  SovereignStorageChecksumError,
  SovereignStorageConfigurationError,
  SovereignStorageNotFoundError,
  SovereignStoragePathTraversalError,
} from "./v8-sovereign-s3-storage";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" },
  ip = "10.14.0.10",
): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s14-infra-${user.id}`,
      name: user.name,
      email: `s14-infra-${user.id}@sers.test`,
      loginMethod: "standalone",
      role: user.role ?? "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as TrpcContext["user"],
    req: {
      ip,
      protocol: "https",
      headers: { host: "app.sers.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

// ─── 1. Sovereign Saudi S3 Storage Adapter (`O006`) ──────────────────────────

describe("v8.2-S14 O006 — Sovereign Saudi S3 Storage Adapter", () => {
  it("produces exact AWS SigV4 canonical signature for official reference vector and Saudi me-central2 requests", () => {
    // Official AWS S3 SigV4 GET Object reference vector
    const refAccessKeyId = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const refSigned = signS3RequestSigV4({
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      region: "us-east-1",
      accessKeyId: refAccessKeyId,
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      headers: { range: "bytes=0-9" },
      payload: "",
      timestamp: new Date("2013-05-24T00:00:00Z"),
    });

    expect(refSigned.amzDate).toBe("20130524T000000Z");
    expect(refSigned.credentialScope).toBe("20130524/us-east-1/s3/aws4_request");
    expect(refSigned.signedHeaders).toBe("host;range;x-amz-content-sha256;x-amz-date");
    expect(refSigned.signature).toBe(
      "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    expect(refSigned.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${refAccessKeyId}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`,
    );

    // Saudi Dammam sovereign me-central2 PUT request
    const payload = Buffer.from("شاهد أداء مدرسي سيادي", "utf8");
    const saudiSigned = signS3RequestSigV4({
      method: "PUT",
      url: "https://s3.me-central2.sa-sovereign.example/sers-prod/evidence/org-1/doc.pdf",
      region: "me-central2",
      accessKeyId: "SERS_TEST_KEY_ID",
      secretAccessKey: "SERS_TEST_SECRET_KEY_VALUE_123456",
      headers: { "content-type": "application/pdf" },
      payload,
      timestamp: new Date("2026-12-28T10:30:00Z"),
    });

    expect(saudiSigned.credentialScope).toBe("20261228/me-central2/s3/aws4_request");
    expect(saudiSigned.payloadSha256).toBe(computeSha256Hex(payload));
    expect(saudiSigned.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(saudiSigned.headers["x-amz-date"]).toBe("20261228T103000Z");
    expect(saudiSigned.headers["authorization"]).toContain(
      "Credential=SERS_TEST_KEY_ID/20261228/me-central2/s3/aws4_request",
    );
  });

  it("blocks every path-traversal, null-byte, leading-slash, and encoded traversal key", async () => {
    const maliciousKeys = [
      "",
      "   ",
      "../etc/passwd",
      "org-1/../../etc/shadow",
      "/etc/passwd",
      "evidence\\secret.pdf",
      "evidence/null\0byte.pdf",
      "evidence/a//b.pdf",
      "evidence/%2e%2e/secret.pdf",
      "evidence/%2fsecret.pdf",
      "evidence/%5csecret.pdf",
      "evidence/%00secret.pdf",
      "C:windows/system32/cmd.exe",
      "evidence/./file.pdf",
      "evidence/trailing/",
      "evidence/bad space.pdf",
      `${"a".repeat(513)}.pdf`,
    ];

    const client = createSovereignStorageClient({
      env: { NODE_ENV: "test", SERS_LOCAL_STORAGE_DIR: os.tmpdir() },
    });

    for (const badKey of maliciousKeys) {
      expect(() => sanitizeSovereignObjectKey(badKey)).toThrow(
        SovereignStoragePathTraversalError,
      );
      await expect(
        client.putObject({ key: badKey, body: "test" }),
      ).rejects.toThrow(SovereignStoragePathTraversalError);
      await expect(client.getObject({ key: badKey })).rejects.toThrow(
        SovereignStoragePathTraversalError,
      );
      await expect(client.deleteObject(badKey)).rejects.toThrow(
        SovereignStoragePathTraversalError,
      );
      expect(() => client.createPresignedGetUrl(badKey)).toThrow(
        SovereignStoragePathTraversalError,
      );
    }

    expect(sanitizeSovereignObjectKey("orgs/42/evidence/d007_report-1448.pdf")).toBe(
      "orgs/42/evidence/d007_report-1448.pdf",
    );
  });

  it("falls back seamlessly to isolated local private storage when SERS_S3_BUCKET is unset, verifies SHA-256, and detects tampering", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sers-s14-storage-"));
    try {
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: "test",
        SERS_LOCAL_STORAGE_DIR: tmpDir,
      };
      const status = getSovereignStoragePublicStatus(env);
      expect(status.driver).toBe("local_disk");
      expect(status.region).toBe(DEFAULT_SOVEREIGN_REGION);
      expect(status.bucketConfigured).toBe(false);
      expect(status.endpointHost).toBe("local-private-disk");
      expect(JSON.stringify(status)).not.toContain(tmpDir);

      const client = createSovereignStorageClient({ env });
      const payload = Buffer.from("%PDF-1.4\nSERS Sovereign Storage Test\n", "utf8");
      const expectedSha = computeSha256Hex(payload);

      const putRes = await client.putObject({
        key: "orgs/7/reports/s14-check.pdf",
        body: payload,
        contentType: "application/pdf",
        expectedSha256: expectedSha,
      });
      expect(putRes.driver).toBe("local_disk");
      expect(putRes.sha256).toBe(expectedSha);
      expect(putRes.sizeBytes).toBe(payload.byteLength);

      const getRes = await client.getObject({
        key: "orgs/7/reports/s14-check.pdf",
      });
      expect(getRes.driver).toBe("local_disk");
      expect(getRes.checksumVerified).toBe(true);
      expect(getRes.body.equals(payload)).toBe(true);
      expect(getRes.contentType).toBe("application/pdf");

      // Local presigned URL validates cleanly and never exposes absolute disk path
      const presigned = client.createPresignedGetUrl("orgs/7/reports/s14-check.pdf", 300);
      expect(presigned.driver).toBe("local_disk");
      expect(presigned.url).toContain("sers-local://objects/");
      expect(presigned.url).not.toContain(tmpDir);
      expect(client.verifyLocalPresignedUrl(presigned.url)).toEqual({
        valid: true,
        key: "orgs/7/reports/s14-check.pdf",
      });
      expect(client.verifyLocalPresignedUrl(`${presigned.url}tampered`)).toEqual({
        valid: false,
      });

      // Corrupt the stored file on disk -> SHA-256 verification MUST fail closed
      const diskPath = path.join(tmpDir, "objects", "orgs", "7", "reports", "s14-check.pdf");
      await writeFile(diskPath, Buffer.from("CORRUPTED_BYTES", "utf8"));
      await expect(
        client.getObject({ key: "orgs/7/reports/s14-check.pdf" }),
      ).rejects.toThrow(SovereignStorageChecksumError);

      // Delete object -> subsequent GET returns NotFound
      const delRes = await client.deleteObject("orgs/7/reports/s14-check.pdf");
      expect(delRes.deleted).toBe(true);
      await expect(
        client.getObject({ key: "orgs/7/reports/s14-check.pdf" }),
      ).rejects.toThrow(SovereignStorageNotFoundError);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed for local presigned URLs in production when SERS_STORAGE_SIGNING_SECRET and JWT_SECRET are unset", () => {
    const prodClientNoSecret = createSovereignStorageClient({
      env: { NODE_ENV: "production", SERS_LOCAL_STORAGE_DIR: os.tmpdir() },
    });
    expect(() => prodClientNoSecret.createPresignedGetUrl("orgs/7/reports/secret.pdf", 300)).toThrow(
      SovereignStorageConfigurationError,
    );
    expect(
      prodClientNoSecret.verifyLocalPresignedUrl(
        "sers-local://objects/orgs/7/reports/secret.pdf?expires=4102444800&sig=deadbeef",
      ),
    ).toEqual({ valid: false });

    const prodClientWithJwt = createSovereignStorageClient({
      env: {
        NODE_ENV: "production",
        SERS_LOCAL_STORAGE_DIR: os.tmpdir(),
        SERS_STORAGE_SIGNING_SECRET: "",
        JWT_SECRET: "prod-jwt-signing-secret-32-chars-minimum",
      },
    });
    const signed = prodClientWithJwt.createPresignedGetUrl("orgs/7/reports/secret.pdf", 300);
    expect(prodClientWithJwt.verifyLocalPresignedUrl(signed.url)).toEqual({
      valid: true,
      key: "orgs/7/reports/secret.pdf",
    });
  });

  it("executes S3-compatible PUT/GET/DELETE and presigned GET against Saudi me-central2 with SHA-256 verification", async () => {
    const store = new Map<string, { body: Buffer; headers: Record<string, string> }>();
    const observedMethods: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      observedMethods.push(method);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers["authorization"]).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIA_SAUDI_TEST\/\d{8}\/me-central2\/s3\/aws4_request/,
      );

      if (method === "PUT") {
        const bodyBuf = Buffer.from(init?.body as Uint8Array);
        store.set(url, { body: bodyBuf, headers });
        return new Response(null, {
          status: 200,
          headers: { etag: `"${computeSha256Hex(bodyBuf).slice(0, 32)}"` },
        });
      }
      if (method === "GET") {
        const entry = store.get(url);
        if (!entry) return new Response("Not Found", { status: 404 });
        return new Response(new Uint8Array(entry.body), {
          status: 200,
          headers: {
            "content-type": entry.headers["content-type"] ?? "application/octet-stream",
            "x-amz-meta-sha256": entry.headers["x-amz-meta-sha256"] ?? "",
          },
        });
      }
      if (method === "DELETE") {
        const existed = store.delete(url);
        return new Response(null, { status: existed ? 204 : 404 });
      }
      return new Response("Method Not Allowed", { status: 405 });
    };

    const env: NodeJS.ProcessEnv = {
      SERS_S3_BUCKET: "sers-saudi-vault",
      SERS_S3_REGION: "me-central2",
      SERS_S3_ENDPOINT: "https://s3.me-central2.sa-cloud.example",
      SERS_S3_ACCESS_KEY_ID: "AKIA_SAUDI_TEST",
      SERS_S3_SECRET_ACCESS_KEY: "super-secret-saudi-s3-key-never-leaked",
    };

    const pubStatus = getSovereignStoragePublicStatus(env);
    expect(pubStatus.driver).toBe("sovereign_s3");
    expect(pubStatus.region).toBe("me-central2");
    expect(pubStatus.endpointHost).toBe("s3.me-central2.sa-cloud.example");
    expect(pubStatus.bucketConfigured).toBe(true);
    expect(JSON.stringify(pubStatus)).not.toContain("AKIA_SAUDI_TEST");
    expect(JSON.stringify(pubStatus)).not.toContain("super-secret-saudi-s3-key");

    const client = createSovereignStorageClient({ env, fetchImpl: mockFetch });
    const data = Buffer.from("SERS S3 Sovereign Object Payload", "utf8");
    const put = await client.putObject({
      key: "schools/10/certs/cert-1.pdf",
      body: data,
      contentType: "application/pdf",
    });
    expect(put.driver).toBe("sovereign_s3");
    expect(put.region).toBe("me-central2");

    const got = await client.getObject({ key: "schools/10/certs/cert-1.pdf" });
    expect(got.checksumVerified).toBe(true);
    expect(got.body.equals(data)).toBe(true);

    // Wrong expectedSha256 MUST trigger SovereignStorageChecksumError
    await expect(
      client.getObject({
        key: "schools/10/certs/cert-1.pdf",
        expectedSha256: "0".repeat(64),
      }),
    ).rejects.toThrow(SovereignStorageChecksumError);

    const presigned = client.createPresignedGetUrl(
      "schools/10/certs/cert-1.pdf",
      600,
      new Date("2026-12-28T12:00:00Z"),
    );
    expect(presigned.driver).toBe("sovereign_s3");
    const parsedPresigned = new URL(presigned.url);
    expect(parsedPresigned.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsedPresigned.searchParams.get("X-Amz-Credential")).toBe(
      "AKIA_SAUDI_TEST/20261228/me-central2/s3/aws4_request",
    );
    expect(parsedPresigned.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(parsedPresigned.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(presigned.url).not.toContain("super-secret-saudi-s3-key");

    const del = await client.deleteObject("schools/10/certs/cert-1.pdf");
    expect(del.deleted).toBe(true);
    expect(observedMethods).toEqual(["PUT", "GET", "GET", "DELETE"]);
  });
});

// ─── 2. Bounded Anti-OOM PDF Render Queue ────────────────────────────────────

describe("v8.2-S14 — Bounded Anti-OOM PDF Render Queue", () => {
  it("configures singleton sersPdfQueue with maxConcurrent=2, maxQueueSize=24, timeout=25000ms and live heap telemetry", () => {
    expect(sersPdfQueue.maxConcurrent).toBe(DEFAULT_PDF_QUEUE_MAX_CONCURRENT);
    expect(sersPdfQueue.maxConcurrent).toBe(2);
    expect(sersPdfQueue.maxQueueSize).toBe(DEFAULT_PDF_QUEUE_MAX_QUEUE_SIZE);
    expect(sersPdfQueue.maxQueueSize).toBe(24);
    expect(sersPdfQueue.defaultTimeoutMs).toBe(DEFAULT_PDF_QUEUE_TIMEOUT_MS);
    expect(sersPdfQueue.defaultTimeoutMs).toBe(25_000);

    const stats = getPdfQueueStats();
    expect(stats.maxConcurrent).toBe(2);
    expect(stats.maxQueueSize).toBe(24);
    expect(stats.heapUsedMb).toBeGreaterThan(0);
    expect(stats.rssMb).toBeGreaterThan(0);
    expect(["healthy", "busy", "overloaded"]).toContain(stats.healthStatus);
  });

  it("enforces maxConcurrent <= 2 strictly across burst load and completes every job", async () => {
    const queue = new PdfRenderQueue({
      maxConcurrent: 2,
      maxQueueSize: 24,
      timeoutMs: 5_000,
    });

    let currentActive = 0;
    let peakActive = 0;

    const jobs = Array.from({ length: 12 }, (_, idx) =>
      queue.enqueue(async () => {
        currentActive += 1;
        peakActive = Math.max(peakActive, currentActive);
        expect(currentActive).toBeLessThanOrEqual(2);
        await new Promise(resolve => setTimeout(resolve, 15));
        currentActive -= 1;
        return `pdf-ok-${idx}`;
      }),
    );

    const results = await Promise.all(jobs);
    expect(results).toHaveLength(12);
    expect(peakActive).toBe(2);

    const stats = queue.getStats();
    expect(stats.active).toBe(0);
    expect(stats.pending).toBe(0);
    expect(stats.completed).toBe(12);
    expect(stats.rejected).toBe(0);
  });

  it("rejects overflow beyond maxConcurrent + maxQueueSize (2 + 24 = 26) with PDF_QUEUE_OVERLOADED backpressure", async () => {
    const queue = new PdfRenderQueue({
      maxConcurrent: 2,
      maxQueueSize: 24,
      timeoutMs: 5_000,
    });

    const releaseHandles: Array<() => void> = [];
    const acceptedPromises: Array<Promise<string>> = [];

    // Fill 2 active + 24 queued = 26 slots
    for (let i = 0; i < 26; i += 1) {
      acceptedPromises.push(
        queue.enqueue(
          () =>
            new Promise<string>(resolve => {
              releaseHandles.push(() => resolve(`done-${i}`));
            }),
        ),
      );
    }

    const busyStats = queue.getStats();
    expect(busyStats.active).toBe(2);
    expect(busyStats.pending).toBe(24);
    expect(busyStats.healthStatus).toBe("overloaded");

    // 27th job MUST immediately reject with PDF_QUEUE_OVERLOADED
    await expect(queue.enqueue(async () => "overflow")).rejects.toMatchObject({
      name: "PdfQueueOverloadedError",
      code: "PDF_QUEUE_OVERLOADED",
      statusCode: 503,
    });
    await expect(queue.enqueue(async () => "overflow-2")).rejects.toThrow(
      PdfQueueOverloadedError,
    );
    expect(queue.getStats().rejected).toBe(2);

    // Cancel pending & release active to settle cleanly
    const cancelledCount = queue.cancelPending();
    expect(cancelledCount).toBe(24);
    for (const release of releaseHandles) {
      release();
    }

    const settled = await Promise.allSettled(acceptedPromises);
    expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(2);
    expect(settled.filter(r => r.status === "rejected")).toHaveLength(24);
    expect(queue.getStats().active).toBe(0);
    expect(queue.getStats().pending).toBe(0);
  });

  it("recovers execution slots after per-job timeout and supports graceful drain/cancellation", async () => {
    const queue = new PdfRenderQueue({
      maxConcurrent: 2,
      maxQueueSize: 4,
      timeoutMs: 60,
    });

    const abortedSignals: boolean[] = [];

    // Enqueue 2 completely stuck jobs that never resolve
    const hung1 = queue.enqueue(
      ({ signal }) =>
        new Promise<string>(() => {
          signal.addEventListener("abort", () => {
            abortedSignals.push(true);
          });
        }),
    );
    const hung2 = queue.enqueue(
      ({ signal }) =>
        new Promise<string>(() => {
          signal.addEventListener("abort", () => {
            abortedSignals.push(true);
          });
        }),
    );

    await expect(hung1).rejects.toThrow(PdfQueueTimeoutError);
    await expect(hung2).rejects.toThrow(PdfQueueTimeoutError);
    expect(abortedSignals).toHaveLength(2);
    expect(queue.getStats().timedOut).toBe(2);
    expect(queue.getStats().active).toBe(0);

    // Queue MUST have recovered both slots so subsequent jobs succeed immediately
    const recovered = await queue.enqueue(async () => "recovered-pdf");
    expect(recovered).toBe("recovered-pdf");

    // Graceful drain with pending cancellation
    let releaseRunning!: () => void;
    const running = queue.enqueue(
      () =>
        new Promise<string>(resolve => {
          releaseRunning = () => resolve("finished-during-drain");
        }),
      { timeoutMs: 2_000 },
    );
    const running2 = queue.enqueue(
      () => new Promise<string>(resolve => setTimeout(() => resolve("r2"), 20)),
      { timeoutMs: 2_000 },
    );
    const queuedPending = queue.enqueue(async () => "should-cancel", {
      timeoutMs: 2_000,
    });

    const drainPromise = queue.drain({ cancelPending: true, timeoutMs: 2_000 });
    await expect(queue.enqueue(async () => "during-drain")).rejects.toThrow(
      PdfQueueDrainingError,
    );
    await expect(queuedPending).rejects.toThrow(PdfQueueCancelledError);

    releaseRunning();
    expect(await running).toBe("finished-during-drain");
    expect(await running2).toBe("r2");

    const drainResult = await drainPromise;
    expect(drainResult).toEqual({
      drained: true,
      cancelledPending: 1,
      remainingActive: 0,
    });

    queue.reopen();
    expect(await queue.enqueue(async () => "after-reopen")).toBe("after-reopen");
  });
});

// ─── 3. BYOG AES-256-GCM Crypto & C-10 Capacitor Mobile Config ──────────────

describe("v8.2-S14 — BYOG AES-256-GCM Vault Crypto & C-10 Capacitor Config", () => {
  it("encrypts/decrypts BYOG keys with per-scope HKDF + AAD and fails closed on any tamper or cross-scope swap", () => {
    const sampleKey = ["TEST", "GEMINI", "BYOG", "SECRET", "TOKEN", "9xQ2"].join("-");
    const scopeKey = buildByogScopeKey({ scopeType: "user", userId: 101 });

    const env1 = encryptByogApiKey({
      scopeType: "user",
      scopeKey,
      apiKey: sampleKey,
    });
    const env2 = encryptByogApiKey({
      scopeType: "user",
      scopeKey,
      apiKey: sampleKey,
    });

    // Random 12-byte IV guarantees distinct ciphertexts for identical keys
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.encryptedKeyBlob).not.toBe(env2.encryptedKeyBlob);
    expect(env1.encryptedKeyBlob).not.toContain(sampleKey);
    expect(env1.keyLast4Mask).toBe("TEST••••9xQ2");
    expect(maskByogApiKey(sampleKey)).toBe("TEST••••9xQ2");
    expect(env1.keyLast4Mask).not.toContain("GEMINI");

    const decrypted = decryptByogApiKey({
      scopeType: "user",
      scopeKey,
      encryptedKeyBlob: env1.encryptedKeyBlob,
      iv: env1.iv,
      authTag: env1.authTag,
      keyVersion: env1.keyVersion,
    });
    expect(decrypted).toBe(sampleKey);

    // 1. Tamper ciphertext
    const tamperedCipher = Buffer.from(env1.encryptedKeyBlob, "base64");
    tamperedCipher[0] ^= 0xff;
    expect(() =>
      decryptByogApiKey({
        scopeType: "user",
        scopeKey,
        encryptedKeyBlob: tamperedCipher.toString("base64"),
        iv: env1.iv,
        authTag: env1.authTag,
        keyVersion: env1.keyVersion,
      }),
    ).toThrow(ByogVaultTamperError);

    // 2. Tamper authTag
    const tamperedTag = Buffer.from(env1.authTag, "base64");
    tamperedTag[0] ^= 0x01;
    expect(() =>
      decryptByogApiKey({
        scopeType: "user",
        scopeKey,
        encryptedKeyBlob: env1.encryptedKeyBlob,
        iv: env1.iv,
        authTag: tamperedTag.toString("base64"),
        keyVersion: env1.keyVersion,
      }),
    ).toThrow(ByogVaultTamperError);

    // 3. Cross-user / cross-scope replay MUST fail closed (HKDF + AAD mismatch)
    expect(() =>
      decryptByogApiKey({
        scopeType: "user",
        scopeKey: buildByogScopeKey({ scopeType: "user", userId: 202 }),
        encryptedKeyBlob: env1.encryptedKeyBlob,
        iv: env1.iv,
        authTag: env1.authTag,
        keyVersion: env1.keyVersion,
      }),
    ).toThrow(ByogVaultTamperError);

    expect(() =>
      decryptByogApiKey({
        scopeType: "organization",
        scopeKey,
        encryptedKeyBlob: env1.encryptedKeyBlob,
        iv: env1.iv,
        authTag: env1.authTag,
        keyVersion: env1.keyVersion,
      }),
    ).toThrow(ByogVaultTamperError);
  });

  it("validates C-10 capacitor.config.ts and docs/v8/CAPACITOR_MOBILE_GUIDE.md with zero forbidden terminology", async () => {
    expect(capacitorConfig.appId).toBe("sa.sers.app");
    expect(capacitorConfig.webDir).toBe("dist/public");
    expect(capacitorConfig.backgroundColor).toBe("#063330");
    expect(capacitorConfig.server?.androidScheme).toBe("https");
    expect(capacitorConfig.server?.iosScheme).toBe("https");
    expect(capacitorConfig.server?.cleartext).toBe(false);
    expect(capacitorConfig.android?.allowMixedContent).toBe(false);
    expect(capacitorConfig.server?.allowNavigation).toContain("phet.colorado.edu");

    const guidePath = path.join(REPO_ROOT, "docs", "v8", "CAPACITOR_MOBILE_GUIDE.md");
    const guideText = await readFile(guidePath, "utf8");
    expect(guideText).toContain("dist/public");
    expect(guideText).toContain("iOS");
    expect(guideText).toContain("Android");
    expect(guideText).toContain("PDPL");
    expect(guideText).not.toContain(["قائد", "مدرسة"].join(" "));
    expect(guideText).not.toContain(["إب", "لاس"].join(""));
    expect(guideText).not.toContain(["إي", "بلس"].join(" "));
  });
});

// ─── 4. Live MySQL 8.4 `sers_qa` Integration (platformInfraRouter + BYOG) ───

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S14 Live MySQL 8.4 — platformInfraRouter & BYOG Key Vault",
  () => {
    const suffix = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let ownerAId = 0;
    let principalAId = 0;
    let teacherAId = 0;
    let ownerBId = 0;
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("Live MySQL 8.4 sers_qa database required");

      const insertUser = async (tag: string, name: string) => {
        const [res] = await db.insert(users).values({
          openId: `s14-infra-${tag}-${suffix}`,
          name,
          email: `s14-infra-${tag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(res.insertId);
        createdUserIds.push(id);
        return id;
      };

      ownerAId = await insertUser("ownerA", "مالك المدرسة أ");
      principalAId = await insertUser("principalA", "مدير المدرسة أ");
      teacherAId = await insertUser("teacherA", "معلم المدرسة أ");
      ownerBId = await insertUser("ownerB", "مالك المدرسة ب");

      const [resOrgA] = await db.insert(organizations).values({
        name: `مدرسة الدرعية التقنية أ ${suffix}`,
        slug: `s14-infra-org-a-${suffix}`,
        type: "school",
        status: "active",
        ownerUserId: ownerAId,
      });
      orgAId = Number(resOrgA.insertId);
      createdOrgIds.push(orgAId);

      const [resOrgB] = await db.insert(organizations).values({
        name: `مدرسة الدرعية التقنية ب ${suffix}`,
        slug: `s14-infra-org-b-${suffix}`,
        type: "school",
        status: "active",
        ownerUserId: ownerBId,
      });
      orgBId = Number(resOrgB.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: ownerAId, role: "owner", status: "active" },
        { organizationId: orgAId, userId: principalAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: teacherAId, role: "member", status: "active" },
        { organizationId: orgBId, userId: ownerBId, role: "owner", status: "active" },
      ]);

      await db.insert(workAssignments).values({
        organizationId: orgAId,
        assigneeUserId: principalAId,
        issuerUserId: ownerAId,
        rolePackId: "principal",
        title: "مدير المدرسة",
        status: "active",
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 86_400_000),
      });
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      if (createdUserIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds))
          .catch(() => undefined);
      }
      if (createdOrgIds.length > 0) {
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds))
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
    });

    it("serves storage.getStatus and pdfQueue.getStats with safe telemetry and zero secrets", async () => {
      const caller = platformInfraRouter.createCaller(
        makeCtx({ id: teacherAId, name: "معلم المدرسة أ" }),
      );

      const storageStatus = await caller.storage.getStatus();
      expect(["sovereign_s3", "local_disk"]).toContain(storageStatus.driver);
      expect(storageStatus.region).toBeTruthy();
      expect(storageStatus.endpointHost).toBeTruthy();
      expect(typeof storageStatus.bucketConfigured).toBe("boolean");

      const pdfStats = await caller.pdfQueue.getStats();
      expect(pdfStats.maxConcurrent).toBe(2);
      expect(pdfStats.maxQueueSize).toBe(24);
      expect(pdfStats.heapUsedMb).toBeGreaterThan(0);
      expect(pdfStats.rssMb).toBeGreaterThan(0);
    });

    it("stores personal user BYOG key encrypted in MySQL 8.4, never returns plaintext, logs audit_logs, resolves internally, and revokes cleanly", async () => {
      const db = (await getDb())!;
      const caller = platformInfraRouter.createCaller(
        makeCtx({ id: teacherAId, name: "معلم المدرسة أ" }),
      );
      const rawPersonalKey = `GMNI-USER-S14-${suffix}-9xQ2`;

      const initial = await caller.byog.getStatus({ scopeType: "user" });
      expect(initial.configured).toBe(false);
      expect(initial.keyLast4Mask).toBeNull();

      const saved = await caller.byog.saveKey({
        scopeType: "user",
        apiKey: rawPersonalKey,
        label: "مفتاحي الشخصي للتجارب",
      });
      expect(saved.ok).toBe(true);
      expect(saved.keyLast4Mask).toBe("GMNI••••9xQ2");
      expect(JSON.stringify(saved)).not.toContain(rawPersonalKey);

      const afterSaveStatus = await caller.byog.getStatus({ scopeType: "user" });
      expect(afterSaveStatus.configured).toBe(true);
      expect(afterSaveStatus.isActive).toBe(true);
      expect(afterSaveStatus.keyLast4Mask).toBe("GMNI••••9xQ2");
      expect(JSON.stringify(afterSaveStatus)).not.toContain(rawPersonalKey);

      // Verify raw DB row stores ONLY ciphertext (zero plaintext)
      const scopeKey = buildByogScopeKey({ scopeType: "user", userId: teacherAId });
      const [dbRow] = await db
        .select()
        .from(userByogKeys)
        .where(eq(userByogKeys.scopeKey, scopeKey))
        .limit(1);
      expect(dbRow).toBeDefined();
      expect(dbRow!.encryptedKeyBlob).not.toContain(rawPersonalKey);
      expect(dbRow!.keyLast4Mask).toBe("GMNI••••9xQ2");

      // Verify audit_logs recorded save with ZERO plaintext
      const [saveAudit] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorUserId, teacherAId),
            eq(auditLogs.action, PLATFORM_INFRA_AUDIT_ACTIONS.byogKeySaved),
            eq(auditLogs.resourceId, scopeKey),
          ),
        )
        .orderBy(desc(auditLogs.id))
        .limit(1);
      expect(saveAudit).toBeDefined();
      expect(JSON.stringify(saveAudit)).not.toContain(rawPersonalKey);

      // Internal server resolver decrypts the exact key
      const resolved = await resolveByogGeminiKey(db, { userId: teacherAId });
      expect(resolved?.apiKey).toBe(rawPersonalKey);
      expect(resolved?.source).toBe("user");

      // Revoke crypto-shreds row & stops internal resolution
      const revoked = await caller.byog.revokeKey({ scopeType: "user" });
      expect(revoked.ok).toBe(true);
      expect(revoked.revoked).toBe(true);

      const afterRevokeStatus = await caller.byog.getStatus({ scopeType: "user" });
      expect(afterRevokeStatus.configured).toBe(false);
      expect(afterRevokeStatus.keyLast4Mask).toBeNull();

      const resolvedAfterRevoke = await resolveByogGeminiKey(db, {
        userId: teacherAId,
      });
      expect(resolvedAfterRevoke).toBeNull();

      const [shreddedRow] = await db
        .select()
        .from(userByogKeys)
        .where(eq(userByogKeys.scopeKey, scopeKey))
        .limit(1);
      expect(shreddedRow?.isActive).toBe(false);
      expect(shreddedRow?.encryptedKeyBlob).toBe("REVOKED");
    });

    it("enforces org-admin & active-principal RBAC on organization BYOG scope and blocks non-admin & cross-org with FORBIDDEN", async () => {
      const db = (await getDb())!;
      const ownerACaller = platformInfraRouter.createCaller(
        makeCtx({ id: ownerAId, name: "مالك المدرسة أ" }),
      );
      const principalACaller = platformInfraRouter.createCaller(
        makeCtx({ id: principalAId, name: "مدير المدرسة أ" }),
      );
      const teacherACaller = platformInfraRouter.createCaller(
        makeCtx({ id: teacherAId, name: "معلم المدرسة أ" }),
      );
      const ownerBCaller = platformInfraRouter.createCaller(
        makeCtx({ id: ownerBId, name: "مالك المدرسة ب" }),
      );

      const orgKey = `GMNI-ORGA-S14-${suffix}-7kM4`;

      // Non-admin regular teacher in Org A -> FORBIDDEN on status, save, revoke
      await expect(
        teacherACaller.byog.getStatus({
          scopeType: "organization",
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        teacherACaller.byog.saveKey({
          scopeType: "organization",
          organizationId: orgAId,
          apiKey: orgKey,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        teacherACaller.byog.revokeKey({
          scopeType: "organization",
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org admin (Org B owner) -> FORBIDDEN on Org A
      await expect(
        ownerBCaller.byog.getStatus({
          scopeType: "organization",
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        ownerBCaller.byog.saveKey({
          scopeType: "organization",
          organizationId: orgAId,
          apiKey: orgKey,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        ownerBCaller.byog.revokeKey({
          scopeType: "organization",
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Org A owner saves org-wide key -> ALLOWED & never leaks plaintext
      const orgSaved = await ownerACaller.byog.saveKey({
        scopeType: "organization",
        organizationId: orgAId,
        apiKey: orgKey,
        label: "مفتاح المدرسة الرئيسي",
      });
      expect(orgSaved.ok).toBe(true);
      expect(orgSaved.keyLast4Mask).toBe("GMNI••••7kM4");
      expect(JSON.stringify(orgSaved)).not.toContain(orgKey);

      // Active principal (`مدير المدرسة`) in Org A can view status -> ALLOWED
      const principalStatus = await principalACaller.byog.getStatus({
        scopeType: "organization",
        organizationId: orgAId,
      });
      expect(principalStatus.configured).toBe(true);
      expect(principalStatus.canManageOrgScope).toBe(true);
      expect(principalStatus.keyLast4Mask).toBe("GMNI••••7kM4");
      expect(JSON.stringify(principalStatus)).not.toContain(orgKey);

      // Internal resolver falls back to org key for teacher in Org A (who revoked personal key)
      const resolvedForTeacher = await resolveByogGeminiKey(db, {
        userId: teacherAId,
        organizationId: orgAId,
      });
      expect(resolvedForTeacher?.apiKey).toBe(orgKey);
      expect(resolvedForTeacher?.source).toBe("organization");

      // Active principal revokes org key -> ALLOWED
      const principalRevoke = await principalACaller.byog.revokeKey({
        scopeType: "organization",
        organizationId: orgAId,
      });
      expect(principalRevoke.ok).toBe(true);
      expect(principalRevoke.revoked).toBe(true);

      expect(
        await resolveByogGeminiKey(db, {
          userId: teacherAId,
          organizationId: orgAId,
        }),
      ).toBeNull();
    });
  },
);

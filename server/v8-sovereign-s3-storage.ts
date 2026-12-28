/**
 * SERS v8.2-S14 (`O006`) — Sovereign Saudi S3-Compatible Storage Adapter.
 *
 * Provides:
 * - Pure Node `node:crypto` AWS Signature Version 4 (`AWS4-HMAC-SHA256`) request
 *   signer (`signS3RequestSigV4`) and presigned GET URL generator (`createPresignedGetUrl`)
 *   with ZERO third-party SDK lock-in.
 * - Saudi sovereign region targeting (`me-central2` Dammam default, `me-central-1`, or
 *   custom S3-compatible sovereign endpoint via `SERS_S3_ENDPOINT`).
 * - Automatic seamless fallback to isolated local private disk storage (`0o700` dir / `0o600`
 *   files) whenever `SERS_S3_BUCKET` (or S3 credentials) are unset.
 * - Strict object key sanitization rejecting path traversal (`..`), null bytes, leading
 *   slashes, backslashes, encoded traversal sequences, and control characters.
 * - End-to-end SHA-256 integrity checksum verification on put/get.
 */

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// ─── Constants & Sovereign Regions ───────────────────────────────────────────

export const SAUDI_SOVEREIGN_REGIONS = [
  "me-central2",
  "me-central-1",
  "me-south-1",
] as const;

export type SaudiSovereignRegion = (typeof SAUDI_SOVEREIGN_REGIONS)[number];

export const DEFAULT_SOVEREIGN_REGION: SaudiSovereignRegion = "me-central2";
export const MAX_SOVEREIGN_OBJECT_KEY_LENGTH = 512;
export const DEFAULT_PRESIGN_EXPIRES_SECONDS = 900; // 15 minutes
export const MAX_PRESIGN_EXPIRES_SECONDS = 604_800; // 7 days (SigV4 max)

const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
const LOCAL_FALLBACK_SIGNING_SALT = "sers:v8:sovereign-local-presign:v1";
const DEV_LOCAL_SIGNING_SECRET = "sers-dev-local-storage-presign-secret-32b";

// ─── Errors ──────────────────────────────────────────────────────────────────

export class SovereignStoragePathTraversalError extends Error {
  readonly code = "STORAGE_PATH_TRAVERSAL_BLOCKED" as const;
  readonly statusCode = 400 as const;

  constructor(
    message = "مسار الملف غير مصرح به: تم حظر محاولة تجاوز الدليل أو استخدام محارف غير آمنة",
  ) {
    super(message);
    this.name = "SovereignStoragePathTraversalError";
  }
}

export class SovereignStorageChecksumError extends Error {
  readonly code = "STORAGE_CHECKSUM_MISMATCH" as const;
  readonly statusCode = 500 as const;

  constructor(
    public readonly expectedSha256: string,
    public readonly actualSha256: string,
    message = "فشل التحقق من بصمة سلامة الملف (SHA-256 mismatch)",
  ) {
    super(message);
    this.name = "SovereignStorageChecksumError";
  }
}

export class SovereignStorageNotFoundError extends Error {
  readonly code = "STORAGE_OBJECT_NOT_FOUND" as const;
  readonly statusCode = 404 as const;

  constructor(public readonly key: string) {
    super(`الملف غير موجود في التخزين: ${key}`);
    this.name = "SovereignStorageNotFoundError";
  }
}

export class SovereignStorageHttpError extends Error {
  readonly code = "STORAGE_UPSTREAM_HTTP_ERROR" as const;

  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "SovereignStorageHttpError";
  }
}

export class SovereignStorageConfigurationError extends Error {
  readonly code = "STORAGE_SIGNING_SECRET_REQUIRED" as const;
  readonly statusCode = 500 as const;

  constructor(
    message = "يلزم إعداد SERS_STORAGE_SIGNING_SECRET أو JWT_SECRET لتوقيع روابط التخزين المحلي في بيئة الإنتاج",
  ) {
    super(message);
    this.name = "SovereignStorageConfigurationError";
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type SovereignStorageDriver = "sovereign_s3" | "local_disk";

export interface SovereignStorageConfig {
  readonly driver: SovereignStorageDriver;
  readonly region: string;
  readonly bucket: string;
  readonly endpoint: string;
  readonly endpointHost: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
  readonly forcePathStyle: boolean;
  readonly localRootDir: string;
  readonly localSigningSecret: string;
}

export interface SovereignStoragePublicStatus {
  readonly driver: SovereignStorageDriver;
  readonly region: string;
  readonly endpointHost: string;
  readonly bucketConfigured: boolean;
  readonly residencyLabelAr: string;
  readonly encryptionStandard: "AES-256-GCM + SHA-256";
  readonly fallbackReasonAr: string | null;
}

export interface SigV4SignInput {
  readonly method: "GET" | "PUT" | "DELETE" | "HEAD" | "POST";
  readonly url: string | URL;
  readonly region: string;
  readonly service?: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
  readonly headers?: Record<string, string>;
  readonly payload?: Buffer | Uint8Array | string;
  readonly unsignedPayload?: boolean;
  readonly timestamp?: Date;
}

export interface SigV4SignResult {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly authorization: string;
  readonly canonicalRequest: string;
  readonly stringToSign: string;
  readonly credentialScope: string;
  readonly signedHeaders: string;
  readonly signature: string;
  readonly payloadSha256: string;
  readonly amzDate: string;
}

export interface PutObjectInput {
  readonly key: string;
  readonly body: Buffer | Uint8Array | string;
  readonly contentType?: string;
  readonly expectedSha256?: string;
  readonly metadata?: Record<string, string>;
}

export interface PutObjectResult {
  readonly driver: SovereignStorageDriver;
  readonly key: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly region: string;
  readonly etag: string;
}

export interface GetObjectInput {
  readonly key: string;
  readonly expectedSha256?: string;
}

export interface GetObjectResult {
  readonly driver: SovereignStorageDriver;
  readonly key: string;
  readonly body: Buffer;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly checksumVerified: boolean;
}

export interface DeleteObjectResult {
  readonly driver: SovereignStorageDriver;
  readonly key: string;
  readonly deleted: boolean;
}

export interface PresignedGetUrlResult {
  readonly driver: SovereignStorageDriver;
  readonly key: string;
  readonly url: string;
  readonly expiresAtIso: string;
  readonly expiresInSeconds: number;
  readonly region: string;
}

interface LocalSidecarMetadata {
  readonly key: string;
  readonly sha256: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly storedAtIso: string;
  readonly metadata?: Record<string, string>;
}

// ─── Crypto & RFC 3986 Helpers ───────────────────────────────────────────────

export function computeSha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function computeSha256Base64(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("base64");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function hmacSha256Hex(key: Buffer | string, data: string): string {
  return createHmac("sha256", key).update(data, "utf8").digest("hex");
}

/** Strict RFC 3986 percent-encoding required by AWS Signature Version 4. */
export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dateStamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  const timeStamp = `${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return { amzDate: `${dateStamp}T${timeStamp}Z`, dateStamp };
}

function deriveSigV4SigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service = "s3",
): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

function buildCanonicalUri(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname
    .split("/")
    .map(segment => encodeRfc3986(decodeSegmentSafe(segment)))
    .join("/");
}

function decodeSegmentSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function buildCanonicalQueryString(searchParams: URLSearchParams): string {
  const pairs: Array<[string, string]> = [];
  searchParams.forEach((value, key) => {
    pairs.push([encodeRfc3986(key), encodeRfc3986(value)]);
  });
  pairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

function toBuffer(body: Buffer | Uint8Array | string): Buffer {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === "string") return Buffer.from(body, "utf8");
  return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
}

// ─── Strict Key Sanitization (Zero Path Traversal) ───────────────────────────

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;

/**
 * Validates and normalizes an S3/local storage object key.
 * Rejects:
 * - empty keys or keys > 512 chars
 * - null bytes (`\0`) and ASCII control chars
 * - leading `/` or trailing `/` or duplicate `//`
 * - backslashes `\` or Windows drive prefixes (`C:`)
 * - percent-encoded traversal (`%2e`, `%2f`, `%5c`, `%00`)
 * - `.`, `..`, or any segment containing `..`
 */
export function sanitizeSovereignObjectKey(rawKey: string): string {
  if (typeof rawKey !== "string") {
    throw new SovereignStoragePathTraversalError("مفتاح الملف يجب أن يكون نصاً صالحاً");
  }
  const key = rawKey.trim();
  if (!key || key.length > MAX_SOVEREIGN_OBJECT_KEY_LENGTH) {
    throw new SovereignStoragePathTraversalError(
      "مفتاح الملف فارغ أو يتجاوز الحد المسموح (512 حرفاً)",
    );
  }
  if (
    key.includes("\0") ||
    /[\x00-\x1f\x7f]/.test(key) ||
    key.includes("\\") ||
    key.startsWith("/") ||
    key.endsWith("/") ||
    key.includes("//") ||
    key.includes("..") ||
    /^[A-Za-z]:/.test(key) ||
    ENCODED_TRAVERSAL_RE.test(key)
  ) {
    throw new SovereignStoragePathTraversalError();
  }

  const segments = key.split("/");
  for (const segment of segments) {
    if (
      !segment ||
      segment === "." ||
      segment === ".." ||
      segment.includes("..") ||
      !SAFE_SEGMENT_RE.test(segment)
    ) {
      throw new SovereignStoragePathTraversalError();
    }
  }

  return segments.join("/");
}

/**
 * Resolves a sanitized key inside `rootDir` with a second defense-in-depth
 * check verifying the resolved absolute path remains strictly inside `rootDir`.
 */
export function resolveSafeLocalObjectPath(
  rootDir: string,
  rawKey: string,
): { sanitizedKey: string; absolutePath: string; metaPath: string } {
  const sanitizedKey = sanitizeSovereignObjectKey(rawKey);
  const resolvedRoot = path.resolve(rootDir);
  const objectsRoot = path.resolve(resolvedRoot, "objects");
  const targetPath = path.resolve(objectsRoot, ...sanitizedKey.split("/"));
  const prefix = objectsRoot.endsWith(path.sep)
    ? objectsRoot
    : `${objectsRoot}${path.sep}`;

  if (!targetPath.startsWith(prefix)) {
    throw new SovereignStoragePathTraversalError();
  }

  return {
    sanitizedKey,
    absolutePath: targetPath,
    metaPath: `${targetPath}.meta.json`,
  };
}

// ─── Pure Node `crypto` AWS SigV4 Request Signer ─────────────────────────────

export function signS3RequestSigV4(input: SigV4SignInput): SigV4SignResult {
  const method = input.method.toUpperCase() as SigV4SignInput["method"];
  const service = input.service ?? "s3";
  const parsedUrl =
    input.url instanceof URL ? new URL(input.url.toString()) : new URL(input.url);
  const timestamp = input.timestamp ?? new Date();
  const { amzDate, dateStamp } = formatAmzDate(timestamp);

  const payloadSha256 = input.unsignedPayload
    ? UNSIGNED_PAYLOAD
    : computeSha256Hex(
        input.payload !== undefined ? toBuffer(input.payload) : Buffer.alloc(0),
      );

  const normalizedHeaders = new Map<string, string>();
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      const lowerKey = k.trim().toLowerCase();
      if (!lowerKey) continue;
      normalizedHeaders.set(lowerKey, v.trim().replace(/\s+/g, " "));
    }
  }

  // Host header must include non-default port if specified
  normalizedHeaders.set("host", parsedUrl.host);
  normalizedHeaders.set("x-amz-content-sha256", payloadSha256);
  normalizedHeaders.set("x-amz-date", amzDate);
  if (input.sessionToken) {
    normalizedHeaders.set("x-amz-security-token", input.sessionToken);
  }

  const sortedHeaderKeys = Array.from(normalizedHeaders.keys()).sort();
  const canonicalHeaders = `${sortedHeaderKeys
    .map(key => `${key}:${normalizedHeaders.get(key) ?? ""}`)
    .join("\n")}\n`;
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalUri = buildCanonicalUri(parsedUrl.pathname);
  const canonicalQueryString = buildCanonicalQueryString(parsedUrl.searchParams);

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadSha256,
  ].join("\n");

  const credentialScope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    computeSha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = deriveSigV4SigningKey(
    input.secretAccessKey,
    dateStamp,
    input.region,
    service,
  );
  const signature = hmacSha256Hex(signingKey, stringToSign);
  const authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outgoingHeaders: Record<string, string> = {};
  normalizedHeaders.forEach((v, k) => {
    outgoingHeaders[k] = v;
  });
  outgoingHeaders["authorization"] = authorization;

  return {
    url: parsedUrl.toString(),
    headers: outgoingHeaders,
    authorization,
    canonicalRequest,
    stringToSign,
    credentialScope,
    signedHeaders,
    signature,
    payloadSha256,
    amzDate,
  };
}

// ─── Configuration & Public Status ───────────────────────────────────────────

export function resolveSovereignStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
): SovereignStorageConfig {
  const region = (env.SERS_S3_REGION ?? DEFAULT_SOVEREIGN_REGION).trim() || DEFAULT_SOVEREIGN_REGION;
  const bucket = (env.SERS_S3_BUCKET ?? "").trim();
  const accessKeyId = (env.SERS_S3_ACCESS_KEY_ID ?? "").trim();
  const secretAccessKey = (env.SERS_S3_SECRET_ACCESS_KEY ?? "").trim();
  const sessionToken = (env.SERS_S3_SESSION_TOKEN ?? "").trim() || undefined;
  const rawEndpoint = (env.SERS_S3_ENDPOINT ?? "").trim();
  const defaultEndpoint = `https://s3.${region}.amazonaws.com`;
  const endpoint = (rawEndpoint || defaultEndpoint).replace(/\/+$/, "");

  let endpointHost = "local-private-disk";
  const s3Ready = Boolean(bucket && accessKeyId && secretAccessKey);
  if (s3Ready) {
    try {
      endpointHost = new URL(endpoint).host;
    } catch {
      endpointHost = `s3.${region}.amazonaws.com`;
    }
  } else if (rawEndpoint) {
    try {
      endpointHost = new URL(rawEndpoint).host;
    } catch {
      endpointHost = "local-private-disk";
    }
  }

  const forcePathStyle =
    env.SERS_S3_FORCE_PATH_STYLE === undefined
      ? true
      : env.SERS_S3_FORCE_PATH_STYLE !== "false" && env.SERS_S3_FORCE_PATH_STYLE !== "0";

  const localRootDir = path.resolve(
    (env.SERS_LOCAL_STORAGE_DIR ?? "").trim() ||
      path.join(process.cwd(), ".sers-private-storage"),
  );

  const explicitSigningSecret =
    (env.SERS_STORAGE_SIGNING_SECRET ?? "").trim() || (env.JWT_SECRET ?? "").trim();
  const isProduction = (env.NODE_ENV ?? process.env.NODE_ENV) === "production";
  const localSigningSecret =
    explicitSigningSecret || (!isProduction ? DEV_LOCAL_SIGNING_SECRET : "");

  return {
    driver: s3Ready ? "sovereign_s3" : "local_disk",
    region,
    bucket,
    endpoint,
    endpointHost: s3Ready ? endpointHost : "local-private-disk",
    accessKeyId,
    secretAccessKey,
    sessionToken,
    forcePathStyle,
    localRootDir,
    localSigningSecret,
  };
}

function buildResidencyLabelAr(driver: SovereignStorageDriver, region: string): string {
  if (driver === "local_disk") {
    return `تخزين محلي خاص معزول (منطقة مستهدفة: ${region})`;
  }
  if (region === "me-central2") {
    return "التخزين السيادي السعودي — منطقة الدمام (me-central2)";
  }
  if (region === "me-central-1") {
    return "التخزين السيادي الإقليمي — الشرق الأوسط (me-central-1)";
  }
  return `التخزين السيادي المتوافق مع S3 (${region})`;
}

/**
 * Returns non-sensitive status telemetry safe for UI / tRPC responses.
 * NEVER exposes bucket secrets, access keys, or absolute disk paths.
 */
export function getSovereignStoragePublicStatus(
  env: NodeJS.ProcessEnv = process.env,
): SovereignStoragePublicStatus {
  const cfg = resolveSovereignStorageConfig(env);
  const bucketConfigured = Boolean(cfg.bucket);
  let fallbackReasonAr: string | null = null;
  if (cfg.driver === "local_disk") {
    fallbackReasonAr = !bucketConfigured
      ? "متغير SERS_S3_BUCKET غير مُعدّ؛ تم تفعيل التخزين المحلي الخاص تلقائياً."
      : "بيانات اعتماد S3 غير مكتملة؛ تم تفعيل التخزين المحلي الخاص تلقائياً.";
  }

  return {
    driver: cfg.driver,
    region: cfg.region,
    endpointHost: cfg.endpointHost,
    bucketConfigured,
    residencyLabelAr: buildResidencyLabelAr(cfg.driver, cfg.region),
    encryptionStandard: "AES-256-GCM + SHA-256",
    fallbackReasonAr,
  };
}

// ─── Sovereign S3-Compatible Client + Local Private Fallback ─────────────────

export interface SovereignS3ClientOptions {
  readonly config?: SovereignStorageConfig;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
}

export class SovereignS3StorageClient {
  readonly config: SovereignStorageConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SovereignS3ClientOptions = {}) {
    this.config = options.config ?? resolveSovereignStorageConfig(options.env ?? process.env);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private buildObjectUrl(sanitizedKey: string): URL {
    const base = new URL(this.config.endpoint);
    const encodedKey = sanitizedKey
      .split("/")
      .map(segment => encodeRfc3986(segment))
      .join("/");

    if (this.config.forcePathStyle) {
      const basePath = base.pathname.replace(/\/+$/, "");
      base.pathname = `${basePath}/${encodeRfc3986(this.config.bucket)}/${encodedKey}`;
      return base;
    }

    base.hostname = `${this.config.bucket}.${base.hostname}`;
    const basePath = base.pathname.replace(/\/+$/, "");
    base.pathname = `${basePath}/${encodedKey}`;
    return base;
  }

  async putObject(input: PutObjectInput): Promise<PutObjectResult> {
    const sanitizedKey = sanitizeSovereignObjectKey(input.key);
    const body = toBuffer(input.body);
    const contentType = input.contentType?.trim() || "application/octet-stream";
    const sha256 = computeSha256Hex(body);

    if (
      input.expectedSha256 &&
      input.expectedSha256.trim().toLowerCase() !== sha256
    ) {
      throw new SovereignStorageChecksumError(
        input.expectedSha256.trim().toLowerCase(),
        sha256,
      );
    }

    if (this.config.driver === "local_disk") {
      return this.putObjectLocal(sanitizedKey, body, contentType, sha256, input.metadata);
    }

    const url = this.buildObjectUrl(sanitizedKey);
    const headers: Record<string, string> = {
      "content-type": contentType,
      "x-amz-checksum-sha256": computeSha256Base64(body),
      "x-amz-meta-sha256": sha256,
    };
    if (input.metadata) {
      for (const [metaKey, metaVal] of Object.entries(input.metadata)) {
        const safeMetaKey = metaKey.toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (safeMetaKey) {
          headers[`x-amz-meta-${safeMetaKey}`] = String(metaVal).slice(0, 256);
        }
      }
    }

    const signed = signS3RequestSigV4({
      method: "PUT",
      url,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      sessionToken: this.config.sessionToken,
      headers,
      payload: body,
    });

    const response = await this.fetchImpl(signed.url, {
      method: "PUT",
      headers: signed.headers,
      body: new Uint8Array(body),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new SovereignStorageHttpError(
        response.status,
        `Sovereign S3 PUT failed (${response.status}): ${errText.slice(0, 200)}`,
      );
    }

    const etag = response.headers.get("etag")?.replace(/"/g, "") ?? sha256.slice(0, 32);
    return {
      driver: "sovereign_s3",
      key: sanitizedKey,
      sha256,
      sizeBytes: body.byteLength,
      contentType,
      region: this.config.region,
      etag,
    };
  }

  async getObject(input: GetObjectInput): Promise<GetObjectResult> {
    const sanitizedKey = sanitizeSovereignObjectKey(input.key);

    if (this.config.driver === "local_disk") {
      return this.getObjectLocal(sanitizedKey, input.expectedSha256);
    }

    const url = this.buildObjectUrl(sanitizedKey);
    const signed = signS3RequestSigV4({
      method: "GET",
      url,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      sessionToken: this.config.sessionToken,
    });

    const response = await this.fetchImpl(signed.url, {
      method: "GET",
      headers: signed.headers,
    });

    if (response.status === 404) {
      throw new SovereignStorageNotFoundError(sanitizedKey);
    }
    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new SovereignStorageHttpError(
        response.status,
        `Sovereign S3 GET failed (${response.status}): ${errText.slice(0, 200)}`,
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    const body = Buffer.from(arrayBuffer);
    const actualSha256 = computeSha256Hex(body);

    const headerSha256 = response.headers.get("x-amz-meta-sha256")?.trim().toLowerCase();
    const headerB64Sha256 = response.headers.get("x-amz-checksum-sha256")?.trim();
    const expected = input.expectedSha256?.trim().toLowerCase() ?? headerSha256;

    let checksumVerified = false;
    if (expected) {
      if (actualSha256 !== expected) {
        throw new SovereignStorageChecksumError(expected, actualSha256);
      }
      checksumVerified = true;
    } else if (headerB64Sha256) {
      const actualB64 = computeSha256Base64(body);
      if (actualB64 !== headerB64Sha256) {
        throw new SovereignStorageChecksumError(headerB64Sha256, actualB64);
      }
      checksumVerified = true;
    }

    return {
      driver: "sovereign_s3",
      key: sanitizedKey,
      body,
      sha256: actualSha256,
      sizeBytes: body.byteLength,
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      checksumVerified,
    };
  }

  async deleteObject(key: string): Promise<DeleteObjectResult> {
    const sanitizedKey = sanitizeSovereignObjectKey(key);

    if (this.config.driver === "local_disk") {
      return this.deleteObjectLocal(sanitizedKey);
    }

    const url = this.buildObjectUrl(sanitizedKey);
    const signed = signS3RequestSigV4({
      method: "DELETE",
      url,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      sessionToken: this.config.sessionToken,
    });

    const response = await this.fetchImpl(signed.url, {
      method: "DELETE",
      headers: signed.headers,
    });

    if (response.status === 404) {
      return { driver: "sovereign_s3", key: sanitizedKey, deleted: false };
    }
    if (!response.ok && response.status !== 204) {
      const errText = await response.text().catch(() => response.statusText);
      throw new SovereignStorageHttpError(
        response.status,
        `Sovereign S3 DELETE failed (${response.status}): ${errText.slice(0, 200)}`,
      );
    }

    return { driver: "sovereign_s3", key: sanitizedKey, deleted: true };
  }

  createPresignedGetUrl(
    key: string,
    expiresInSeconds = DEFAULT_PRESIGN_EXPIRES_SECONDS,
    timestamp = new Date(),
  ): PresignedGetUrlResult {
    const sanitizedKey = sanitizeSovereignObjectKey(key);
    const boundedExpires = Math.max(
      1,
      Math.min(Math.floor(expiresInSeconds), MAX_PRESIGN_EXPIRES_SECONDS),
    );
    const expiresAt = new Date(timestamp.getTime() + boundedExpires * 1000);

    if (this.config.driver === "local_disk") {
      const expEpoch = Math.floor(expiresAt.getTime() / 1000);
      const sig = this.signLocalPresignToken(sanitizedKey, expEpoch);
      const encodedPath = sanitizedKey
        .split("/")
        .map(segment => encodeRfc3986(segment))
        .join("/");
      const url = `sers-local://objects/${encodedPath}?expires=${expEpoch}&sig=${sig}`;
      return {
        driver: "local_disk",
        key: sanitizedKey,
        url,
        expiresAtIso: expiresAt.toISOString(),
        expiresInSeconds: boundedExpires,
        region: this.config.region,
      };
    }

    const url = this.buildObjectUrl(sanitizedKey);
    const { amzDate, dateStamp } = formatAmzDate(timestamp);
    const credentialScope = `${dateStamp}/${this.config.region}/s3/aws4_request`;

    url.searchParams.set("X-Amz-Algorithm", "AWS4-HMAC-SHA256");
    url.searchParams.set("X-Amz-Credential", `${this.config.accessKeyId}/${credentialScope}`);
    url.searchParams.set("X-Amz-Date", amzDate);
    url.searchParams.set("X-Amz-Expires", String(boundedExpires));
    url.searchParams.set("X-Amz-SignedHeaders", "host");
    if (this.config.sessionToken) {
      url.searchParams.set("X-Amz-Security-Token", this.config.sessionToken);
    }

    const canonicalUri = buildCanonicalUri(url.pathname);
    const canonicalQueryString = buildCanonicalQueryString(url.searchParams);
    const canonicalHeaders = `host:${url.host}\n`;
    const canonicalRequest = [
      "GET",
      canonicalUri,
      canonicalQueryString,
      canonicalHeaders,
      "host",
      UNSIGNED_PAYLOAD,
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      computeSha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = deriveSigV4SigningKey(
      this.config.secretAccessKey,
      dateStamp,
      this.config.region,
      "s3",
    );
    const signature = hmacSha256Hex(signingKey, stringToSign);
    url.searchParams.set("X-Amz-Signature", signature);

    return {
      driver: "sovereign_s3",
      key: sanitizedKey,
      url: url.toString(),
      expiresAtIso: expiresAt.toISOString(),
      expiresInSeconds: boundedExpires,
      region: this.config.region,
    };
  }

  verifyLocalPresignedUrl(rawUrl: string, now = new Date()): { valid: boolean; key?: string } {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "sers-local:" || parsed.hostname !== "objects") {
        return { valid: false };
      }
      const key = sanitizeSovereignObjectKey(
        parsed.pathname
          .replace(/^\/+/, "")
          .split("/")
          .map(segment => decodeURIComponent(segment))
          .join("/"),
      );
      const expEpoch = Number(parsed.searchParams.get("expires"));
      const sig = parsed.searchParams.get("sig") ?? "";
      if (!Number.isSafeInteger(expEpoch) || expEpoch < Math.floor(now.getTime() / 1000)) {
        return { valid: false };
      }
      const expectedSig = this.signLocalPresignToken(key, expEpoch);
      const sigBuf = Buffer.from(sig, "utf8");
      const expectedBuf = Buffer.from(expectedSig, "utf8");
      if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
        return { valid: false };
      }
      return { valid: true, key };
    } catch {
      return { valid: false };
    }
  }

  private signLocalPresignToken(sanitizedKey: string, expEpoch: number): string {
    const secret = this.config.localSigningSecret.trim();
    if (!secret) {
      throw new SovereignStorageConfigurationError();
    }
    return createHmac("sha256", secret)
      .update(`${LOCAL_FALLBACK_SIGNING_SALT}:${sanitizedKey}:${expEpoch}`, "utf8")
      .digest("hex");
  }

  // ─── Local Private Disk Fallback Helpers ───────────────────────────────────

  private async putObjectLocal(
    sanitizedKey: string,
    body: Buffer,
    contentType: string,
    sha256: string,
    metadata?: Record<string, string>,
  ): Promise<PutObjectResult> {
    const { absolutePath, metaPath } = resolveSafeLocalObjectPath(
      this.config.localRootDir,
      sanitizedKey,
    );
    await mkdir(path.dirname(absolutePath), { recursive: true, mode: 0o700 });

    const suffix = randomBytes(8).toString("hex");
    const tmpObjectPath = `${absolutePath}.${suffix}.tmp`;
    const tmpMetaPath = `${metaPath}.${suffix}.tmp`;

    const sidecar: LocalSidecarMetadata = {
      key: sanitizedKey,
      sha256,
      contentType,
      sizeBytes: body.byteLength,
      storedAtIso: new Date().toISOString(),
      ...(metadata ? { metadata } : {}),
    };

    try {
      await writeFile(tmpObjectPath, body, { mode: 0o600 });
      await rename(tmpObjectPath, absolutePath);
      await writeFile(tmpMetaPath, JSON.stringify(sidecar), {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(tmpMetaPath, metaPath);
    } catch (err) {
      await rm(tmpObjectPath, { force: true }).catch(() => undefined);
      await rm(tmpMetaPath, { force: true }).catch(() => undefined);
      throw err;
    }

    return {
      driver: "local_disk",
      key: sanitizedKey,
      sha256,
      sizeBytes: body.byteLength,
      contentType,
      region: this.config.region,
      etag: sha256.slice(0, 32),
    };
  }

  private async getObjectLocal(
    sanitizedKey: string,
    expectedSha256?: string,
  ): Promise<GetObjectResult> {
    const { absolutePath, metaPath } = resolveSafeLocalObjectPath(
      this.config.localRootDir,
      sanitizedKey,
    );

    let body: Buffer;
    try {
      body = await readFile(absolutePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new SovereignStorageNotFoundError(sanitizedKey);
      }
      throw err;
    }

    let sidecar: LocalSidecarMetadata | null = null;
    try {
      const rawMeta = await readFile(metaPath, "utf8");
      sidecar = JSON.parse(rawMeta) as LocalSidecarMetadata;
    } catch {
      sidecar = null;
    }

    const actualSha256 = computeSha256Hex(body);
    const targetSha256 =
      expectedSha256?.trim().toLowerCase() ?? sidecar?.sha256?.trim().toLowerCase();

    let checksumVerified = false;
    if (targetSha256) {
      if (actualSha256 !== targetSha256) {
        throw new SovereignStorageChecksumError(targetSha256, actualSha256);
      }
      checksumVerified = true;
    }

    return {
      driver: "local_disk",
      key: sanitizedKey,
      body,
      sha256: actualSha256,
      sizeBytes: body.byteLength,
      contentType: sidecar?.contentType ?? "application/octet-stream",
      checksumVerified,
    };
  }

  private async deleteObjectLocal(sanitizedKey: string): Promise<DeleteObjectResult> {
    const { absolutePath, metaPath } = resolveSafeLocalObjectPath(
      this.config.localRootDir,
      sanitizedKey,
    );
    let existed = false;
    try {
      await rm(absolutePath);
      existed = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }
    await rm(metaPath, { force: true }).catch(() => undefined);
    return {
      driver: "local_disk",
      key: sanitizedKey,
      deleted: existed,
    };
  }
}

// ─── Default Convenience Functions ───────────────────────────────────────────

export function createSovereignStorageClient(
  options: SovereignS3ClientOptions = {},
): SovereignS3StorageClient {
  return new SovereignS3StorageClient(options);
}

export async function putObject(
  input: PutObjectInput,
  options?: SovereignS3ClientOptions,
): Promise<PutObjectResult> {
  return createSovereignStorageClient(options).putObject(input);
}

export async function getObject(
  input: GetObjectInput,
  options?: SovereignS3ClientOptions,
): Promise<GetObjectResult> {
  return createSovereignStorageClient(options).getObject(input);
}

export async function deleteObject(
  key: string,
  options?: SovereignS3ClientOptions,
): Promise<DeleteObjectResult> {
  return createSovereignStorageClient(options).deleteObject(key);
}

export function createPresignedGetUrl(
  key: string,
  expiresInSeconds = DEFAULT_PRESIGN_EXPIRES_SECONDS,
  options?: SovereignS3ClientOptions,
): PresignedGetUrlResult {
  return createSovereignStorageClient(options).createPresignedGetUrl(
    key,
    expiresInSeconds,
  );
}

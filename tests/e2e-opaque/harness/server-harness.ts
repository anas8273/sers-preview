import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import express, { type Express, type Request, type Response } from "express";
import JSZip from "jszip";
import mysql from "mysql2/promise";
import superjson from "superjson";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../../../server/root-router";
import { registerHttpSecurity } from "../../../server/_core/http-security";
import { registerRuntimeObservability } from "../../../server/runtime-observability";
import { registerEvidenceHttpRoutes } from "../../../server/evidence-http-routes";
import { registerPrivateOutputRoutes } from "../../../server/output-artifact-storage";
import { closeBrowser as closePdfRendererBrowser, renderHtmlToPdf } from "../../../server/pdf-renderer";
import { validateDocxStructure } from "../../../scripts/output-acceptance-helpers";
import { MAX_PDF_IMPORT_BASE64_CHARS } from "../../../server/pdf-import-reader";
import { SUPPORTED_EVIDENCE_MIME_TYPES } from "../../../server/upload-runtime";
import { assertDisposableMySQL, resolveDisposableMySQLPort } from "../../fixtures/assert-disposable-mysql";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../../../shared/saudi-standards-packs";
import { REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../../../shared/report-projection";
import {
  computeSelfEvaluationSummary,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_LEVELS,
  SELF_EVALUATION_STANDARDS,
  type SelfEvaluationDomainKey,
  type SelfEvaluationDraftData,
} from "../../../shared/self-evaluation";
import {
  SCHOOL_A,
  SCHOOL_B,
  SYNTHETIC_ACCOUNTS,
  type SyntheticAccount,
} from "./synthetic-universe";

const AUTH_HARNESS_MODULE = "../../fixtures/auth-http-harness";
const AI_HARNESS_MODULE = "../../fixtures/ai-http-harness";

export async function startAuthHarness() {
  const mod = (await import(AUTH_HARNESS_MODULE)) as { startAuthHarness: () => Promise<any> };
  return mod.startAuthHarness();
}

export async function startAiHarness(options: { env?: Record<string, string> } = {}) {
  const mod = (await import(AI_HARNESS_MODULE)) as { startAiHarness: (opts?: { env?: Record<string, string> }) => Promise<any> };
  return mod.startAiHarness(options);
}

export function sessionCookie(response: globalThis.Response): string | undefined {
  return response.headers.getSetCookie().find(value => value.startsWith("app_session_id="))?.split(";", 1)[0];
}

export async function authRpc(
  base: string,
  procedure: string,
  cookie?: string,
  input?: unknown,
  method: "GET" | "POST" = "GET",
) {
  const url = new URL(`/api/trpc/${procedure}`, base);
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (method === "GET" && input !== undefined) url.searchParams.set("input", JSON.stringify({ json: input }));
  if (method === "POST") {
    headers["content-type"] = "application/json";
    headers.origin = base;
  }
  const response = await fetch(url, {
    method,
    headers,
    ...(method === "POST" ? { body: JSON.stringify({ json: input ?? null }) } : {}),
  });
  const body = (await response.json()) as any;
  return { response, body, data: body?.result?.data?.json };
}

export const OPAQUE_SESSION_COOKIE = "sers_opaque_session";

export type OpaqueServerMode = "local" | "mysql";

export interface MysqlProbeResult {
  listening: boolean;
  host: string;
  port: number;
  error?: string;
}

export interface OpaqueServerOptions {
  mode?: OpaqueServerMode;
  distDir?: string;
  defaultAccountId?: string | null;
  seedMysqlAccounts?: boolean;
  customTrpcHandlers?: Record<string, (input: unknown, account: SyntheticAccount | null) => Promise<unknown> | unknown>;
}

export interface OpaqueServerHandle {
  mode: OpaqueServerMode;
  baseUrl: string;
  cookieName: string;
  cookieForAccount: (accountId: string) => string;
  setReadyOverride: (ready: boolean | null) => void;
  injectTrpcErrorOnce: (procedurePath: string, statusCode: number, message?: string) => void;
  close: () => Promise<void>;
}

export interface TrpcCallOptions {
  method?: "GET" | "POST";
  cookie?: string;
  headers?: Record<string, string>;
}

export interface TrpcCallResult<T = unknown> {
  status: number;
  ok: boolean;
  data: T | undefined;
  error:
    | {
        code?: string;
        message?: string;
        httpStatus?: number;
        raw: unknown;
      }
    | undefined;
  rawBody: unknown;
  headers: Headers;
}

export interface HttpCallResult {
  status: number;
  ok: boolean;
  headers: Headers;
  bodyBuffer: Buffer;
  bodyText: string;
  json: <T = unknown>() => T | undefined;
}

export interface TargetProcedureProbeResult {
  exists: boolean;
  registeredInRouter: boolean;
  localUnimplemented: boolean;
  serverError: boolean;
  status: number;
  code?: string;
  body: unknown;
  data?: unknown;
}

export async function probeMysqlListening(
  host = "127.0.0.1",
  port = resolveDisposableMySQLPort(),
  timeoutMs = 1500,
): Promise<MysqlProbeResult> {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (result: MysqlProbeResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish({ listening: true, host, port }));
    socket.once("timeout", () => finish({ listening: false, host, port, error: "ETIMEDOUT" }));
    socket.once("error", err => {
      const code = (err as NodeJS.ErrnoException)?.code;
      finish({ listening: false, host, port, error: code || err.message });
    });
  });
}

function parseCookieHeader(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, decodeURIComponent(val));
  }
  return map;
}

function getRegisteredProcedures(): Set<string> {
  const def = (appRouter as unknown as { _def?: { procedures?: Record<string, unknown> } })._def;
  return new Set(Object.keys(def?.procedures ?? {}));
}

function okSuperjson(data: unknown) {
  return { result: { data: superjson.serialize(data) } };
}

const HTTP_STATUS_BY_TRPC_CODE: Record<string, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_SUPPORTED: 405,
  TIMEOUT: 408,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNPROCESSABLE_CONTENT: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  NOT_IMPLEMENTED: 501,
};

const TRPC_JSON_CODE_BY_NAME: Record<string, number> = {
  BAD_REQUEST: -32600,
  UNAUTHORIZED: -32001,
  FORBIDDEN: -32003,
  NOT_FOUND: -32004,
  METHOD_NOT_SUPPORTED: -32005,
  TIMEOUT: -32008,
  CONFLICT: -32009,
  PRECONDITION_FAILED: -32012,
  PAYLOAD_TOO_LARGE: -32013,
  UNSUPPORTED_MEDIA_TYPE: -32015,
  UNPROCESSABLE_CONTENT: -32022,
  TOO_MANY_REQUESTS: -32029,
  INTERNAL_SERVER_ERROR: -32603,
  NOT_IMPLEMENTED: -32000,
};

function trpcErrorEnvelope(procPath: string, code: string, message: string, httpStatus?: number) {
  const status = httpStatus ?? HTTP_STATUS_BY_TRPC_CODE[code] ?? 500;
  const jsonCode = TRPC_JSON_CODE_BY_NAME[code] ?? -32603;
  return {
    status,
    payload: {
      error: superjson.serialize({
        message,
        code: jsonCode,
        data: {
          code,
          httpStatus: status,
          path: procPath,
        },
      }),
    },
  };
}

class LocalTrpcHttpError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus?: number) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus ?? HTTP_STATUS_BY_TRPC_CODE[code] ?? 500;
  }
}

function serializedSize(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function assertSafeExportHtml(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LocalTrpcHttpError("BAD_REQUEST", "Missing html content", 400);
  }
  if (Buffer.byteLength(value, "utf8") > 2_500_000) {
    throw new LocalTrpcHttpError("PAYLOAD_TOO_LARGE", "HTML exceeds the size limit", 413);
  }
  const activeContent =
    /<\s*(script|iframe|object|embed|applet|base)\b|javascript\s*:|on[a-z]+\s*=|<\s*meta\b[^>]*http-equiv\s*=|<\s*link\b/i;
  if (activeContent.test(value)) {
    throw new LocalTrpcHttpError("BAD_REQUEST", "Active or externally linked HTML is not allowed", 400);
  }
  return value;
}

export function resolveOrgKey(orgId: number): string | null {
  if (orgId === SCHOOL_A.id) return SCHOOL_A.key;
  if (orgId === SCHOOL_B.id) return SCHOOL_B.key;
  return null;
}

function resolveAccountFromRequest(req: Request, defaultAccountId: string | null): SyntheticAccount | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const raw = cookies.get(OPAQUE_SESSION_COOKIE);
  if (raw) {
    if (raw === "U-ANON" || raw === "anonymous") return null;
    return SYNTHETIC_ACCOUNTS[raw] ?? null;
  }
  if (defaultAccountId && defaultAccountId !== "U-ANON") {
    return SYNTHETIC_ACCOUNTS[defaultAccountId] ?? null;
  }
  return null;
}

export const OPAQUE_COMMERCE_WEBHOOK_SECRET = "sers-opaque-e2e-sandbox-webhook-secret";

export function signSandboxWebhookInput(productId: number, idempotencyKey: string, rawPayload?: string): string {
  const secret = process.env.SERS_COMMERCE_WEBHOOK_SECRET || OPAQUE_COMMERCE_WEBHOOK_SECRET;
  const payload = rawPayload ?? `${productId}:${idempotencyKey}`;
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

function accountToUserRecord(acc: SyntheticAccount) {
  return {
    id: acc.userId,
    openId: acc.openId,
    name: acc.name,
    email: acc.email,
    loginMethod: "email",
    role: acc.roleCode === "PLT-ADM" || acc.roleCode === "CM" ? ("admin" as const) : ("user" as const),
    createdAt: new Date("2026-08-20T00:00:00Z"),
    updatedAt: new Date("2026-08-20T00:00:00Z"),
    lastSignedIn: new Date("2026-08-20T00:00:00Z"),
  };
}

function createLocalServerApp(options: OpaqueServerOptions, baseUrlRef: { value: string }) {
  const app = express();
  app.disable("x-powered-by");

  const registeredProcedures = getRegisteredProcedures();
  const defaultAccountId = options.defaultAccountId ?? null;
  let readyOverride: boolean | null = null;
  const onceErrorInjections = new Map<string, { statusCode: number; message: string }>();

  const programTemplate = REPORT_TEMPLATE_DEFINITIONS["program-report"];
  let nextWorkId = 100;
  let nextAssetId = 200;
  let nextVersionId = 300;
  let nextReviewId = 500;
  let nextOutputId = 600;
  let nextYearId = 2000;

  const works = new Map<number, Record<string, any>>();
  const drafts = new Map<number, Record<string, any>>();
  const templateHistories = new Map<number, Array<Record<string, any>>>();
  const versions = new Map<number, Record<string, any>>();
  const reviews = new Map<number, Record<string, any>>();
  const outputs = new Map<number, Record<string, any>>();
  const outputByToken = new Map<string, number>();
  const outputRateLimits = new Map<string, number>();
  const assets = new Map<number, Record<string, any>>();
  const assetWorkLinks = new Set<string>(); // `${workId}:${assetId}:${role}`
  const standardLinks = new Map<number, Set<number>>(); // assetId -> Set<standardVersionId>
  const uploadIntents = new Map<string, { id: string; userId: number; revision: number; status: string; fileName: string; mimeType: string; bytes?: Buffer }>();
  const legacyPortfolios = new Map<number, Record<string, any>>();
  const legacyShares = new Map<string, { token: string; portfolioId: number; active: boolean }>();
  let nextMembershipId = 900;
  const dynamicMemberships = new Map<
    string,
    { id: number; organizationId: number; userId: number; role: string; status: string; invitationAccepted: boolean }
  >();

  const isOrgMember = (u: SyntheticAccount, orgId: number): boolean => {
    const targetSchoolKey = resolveOrgKey(orgId);
    if (!targetSchoolKey) return false;
    const dyn = dynamicMemberships.get(`${orgId}:${u.userId}`);
    if (dyn) return dyn.status === "active";
    return u.schoolKey === targetSchoolKey;
  };

  const assertOrgMembership = (u: SyntheticAccount, orgId: number): string => {
    const targetSchoolKey = resolveOrgKey(orgId);
    if (!targetSchoolKey || !isOrgMember(u, orgId)) {
      throw new LocalTrpcHttpError("FORBIDDEN", "Not a member of this organization", 403);
    }
    return targetSchoolKey;
  };

  const assertWorkAccess = (w: Record<string, any> | undefined, u: SyntheticAccount) => {
    if (!w) throw new LocalTrpcHttpError("NOT_FOUND", "Work item not found", 404);
    if (w.ownerType === "personal" && w.ownerUserId !== u.userId) {
      throw new LocalTrpcHttpError("NOT_FOUND", "Work item not found", 404);
    }
    if (w.ownerType === "organization") {
      if (typeof w.ownerOrganizationId !== "number" || !isOrgMember(u, w.ownerOrganizationId)) {
        throw new LocalTrpcHttpError("FORBIDDEN", "Forbidden", 403);
      }
    }
    return w;
  };

  const assertAssetAccess = (a: Record<string, any> | undefined, u: SyntheticAccount) => {
    if (!a) throw new LocalTrpcHttpError("NOT_FOUND", "Asset not found", 404);
    if (a.ownerType === "personal" && a.ownerUserId !== u.userId) {
      throw new LocalTrpcHttpError("NOT_FOUND", "Asset not found", 404);
    }
    if (a.ownerType === "organization") {
      if (typeof a.ownerOrganizationId !== "number" || !isOrgMember(u, a.ownerOrganizationId)) {
        throw new LocalTrpcHttpError("FORBIDDEN", "Forbidden", 403);
      }
    }
    return a;
  };

  // Seed School A baseline records
  const schoolWorkId = 10;
  works.set(schoolWorkId, {
    id: schoolWorkId,
    creatorUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
    title: "تقرير ورشة القراءة — مدرسة السهل التجريبية",
    type: "report",
    ownerType: "organization",
    ownerUserId: null,
    ownerOrganizationId: SCHOOL_A.id,
    status: "draft",
    currentVersionNumber: 1,
    academicYearId: SCHOOL_A.years[0]!.id,
    academicTermId: SCHOOL_A.years[0]!.terms[0]!.id,
    academicContext: {
      yearId: SCHOOL_A.years[0]!.id,
      yearLabel: SCHOOL_A.years[0]!.label,
      yearStartsOn: SCHOOL_A.years[0]!.startsOn,
      yearEndsOn: SCHOOL_A.years[0]!.endsOn,
      termId: SCHOOL_A.years[0]!.terms[0]!.id,
      termLabel: SCHOOL_A.years[0]!.terms[0]!.label,
      termStartsOn: SCHOOL_A.years[0]!.startsOn,
      termEndsOn: SCHOOL_A.years[0]!.endsOn,
    },
    metadata: null,
  });

  drafts.set(schoolWorkId, {
    schemaVersion: REPORT_SCHEMA_VERSION,
    revision: 1,
    templateId: "program-report",
    templateVersionId: `${programTemplate.id}@${programTemplate.version}`,
    themeId: "formal",
    fontFamily: "Cairo",
    fields: { summary: "ملخص تنفيذي لورشة القراءة" },
    fieldDefinitions: programTemplate.fields,
    evidenceAssetIds: [90],
    updatedAt: new Date().toISOString(),
  });

  assets.set(90, {
    id: 90,
    title: "صورة مبادرة القراءة",
    kind: "file",
    ownerType: "organization",
    ownerUserId: null,
    ownerOrganizationId: SCHOOL_A.id,
    mimeType: "image/png",
    fileSize: 4096,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    externalUrl: null,
    metadata: null,
  });
  assetWorkLinks.add(`${schoolWorkId}:90:evidence`);

  let nextSelfEvalId = 301;
  let selfEvalSeq = 0;
  interface LocalSelfEvalRecord {
    id: number;
    title: string;
    ownerType: "personal" | "organization";
    ownerUserId: number | null;
    ownerOrganizationId: number | null;
    schoolKey: string | null;
    updatedSeq: number;
    draft: SelfEvaluationDraftData;
  }
  const selfEvalCycles = new Map<number, LocalSelfEvalRecord>();

  const getEditableSelfEvalDomain = (
    draft: SelfEvaluationDraftData,
    userId: number,
    canManageCommittee: boolean,
  ): "all" | SelfEvaluationDomainKey | null => {
    if (canManageCommittee) return "all";
    return draft.committeeMembers.find(member => member.userId === userId)?.assignedDomainKey ?? null;
  };

  const assertSelfEvalContributionInDomain = (
    domain: SelfEvaluationDomainKey,
    current: SelfEvaluationDraftData,
    next: SelfEvaluationDraftData,
  ) => {
    const outsideKeys = SELF_EVALUATION_INDICATORS.filter(ind => ind.domainKey !== domain).map(ind => ind.key);
    const outside = new Set(outsideKeys);
    const outsideActions = (draft: SelfEvaluationDraftData) =>
      draft.improvementActions
        .filter(action => outside.has(action.indicatorKey))
        .sort((a, b) => a.id.localeCompare(b.id));
    if (
      current.executiveSummary !== next.executiveSummary ||
      outsideKeys.some(key => !isDeepStrictEqual(current.assessments[key], next.assessments[key])) ||
      !isDeepStrictEqual(outsideActions(current), outsideActions(next))
    ) {
      throw new LocalTrpcHttpError(
        "FORBIDDEN",
        "تقتصر مساهمتك على المؤشرات وإجراءات التحسين في المجال المسند إليك",
        403,
      );
    }
  };

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.get("/healthz", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: "ok" });
  });

  app.get("/readyz", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (readyOverride === false) {
      res.status(503).json({ status: "unavailable", reason: "worker_heartbeat_stale" });
      return;
    }
    res.status(200).json({ status: "ready" });
  });

  app.use(express.json({ limit: "16mb" }));

  // Evidence upload PUT route (matches server/evidence-http-routes.ts checks)
  app.put("/api/evidence/uploads/:id", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.get("sec-fetch-site") === "cross-site") {
      res.status(403).json({ error: "طلب غير مسموح" });
      return;
    }
    if (req.get("content-type")?.split(";")[0].trim() !== "application/octet-stream" || req.get("content-encoding")) {
      res.status(415).json({ error: "أرسل الملف بصيغته الأصلية" });
      return;
    }
    const account = resolveAccountFromRequest(req, defaultAccountId);
    if (!account) {
      res.status(401).json({ error: "يلزم تسجيل الدخول" });
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const maxBytes = 16 * 1024 * 1024;
    let oversized = false;

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        oversized = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (oversized) {
        res.status(413).json({ error: "يتجاوز الملف الحد الأقصى 16 MiB" });
        return;
      }
      const bytes = Buffer.concat(chunks);
      const asAscii = bytes.toString("latin1");
      if (asAscii.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") || asAscii.startsWith("MZ")) {
        res.status(422).json({ error: "تم رفض الملف من الفاحص الأمني", status: "rejected" });
        return;
      }
      const intent = uploadIntents.get(req.params.id);
      if (!intent) {
        res.status(404).json({ error: "طلب الرفع غير متاح" });
        return;
      }
      intent.bytes = bytes;
      intent.status = "ready";
      res.json({ id: intent.id, revision: intent.revision + 1, status: "ready", bytes: bytes.length });
    });
  });

  app.get("/api/evidence/assets/:id/download", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    const account = resolveAccountFromRequest(req, defaultAccountId);
    if (!account) {
      res.status(401).json({ error: "يلزم تسجيل الدخول" });
      return;
    }
    const id = Number(req.params.id);
    const asset = assets.get(id);
    try {
      assertAssetAccess(asset, account);
    } catch {
      res.status(404).json({ error: "الشاهد غير متاح" });
      return;
    }
    res.setHeader("Content-Type", asset!.mimeType || "application/octet-stream");
    res.send(asset!.bytes ?? Buffer.from("synthetic-asset"));
  });

  app.get("/api/work-outputs/:id/download", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const account = resolveAccountFromRequest(req, defaultAccountId);
    if (!account) {
      res.status(401).end();
      return;
    }
    const out = outputs.get(Number(req.params.id));
    if (!out || out.revokedAt || !out.bytes) {
      res.status(404).end();
      return;
    }
    try {
      assertWorkAccess(works.get(out.workId), account);
    } catch {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", out.mimeType);
    res.send(out.bytes);
  });

  app.post("/api/export-pdf", async (req, res) => {
    const account = resolveAccountFromRequest(req, defaultAccountId);
    if (!account) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      if (serializedSize(req.body) > 3_000_000) {
        res.status(413).json({ error: "PDF request exceeds the size limit" });
        return;
      }
      const html = assertSafeExportHtml(req.body?.html);
      const pdfBuffer = await renderHtmlToPdf(html, {
        format: "A4",
        printBackground: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
        embedOnlyFonts: true,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Cache-Control", "no-store");
      res.send(pdfBuffer);
    } catch (err: any) {
      const status = err?.httpStatus ?? err?.statusCode ?? 500;
      res.status(status).json({ error: err?.message ?? "PDF generation failed" });
    }
  });

  app.post("/api/export-docx", async (req, res) => {
    const account = resolveAccountFromRequest(req, defaultAccountId);
    if (!account) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      if (serializedSize(req.body) > 16_000_000) {
        res.status(413).json({ error: "DOCX request exceeds the size limit" });
        return;
      }
      const { data, html: rawHtml, imageBase64, width, height } = req.body ?? {};
      let docxBuffer: Buffer;
      if (rawHtml) {
        const html = assertSafeExportHtml(rawHtml);
        const { renderHtmlToDocxPuppeteer } = await import("../../../server/pdf-renderer");
        docxBuffer = await renderHtmlToDocxPuppeteer(html);
      } else if (imageBase64) {
        const { renderImageToDocx, validateDocxImageInput } = await import("../../../server/docx-renderer");
        validateDocxImageInput(imageBase64, width, height);
        docxBuffer = await renderImageToDocx(imageBase64, width, height);
      } else if (data) {
        const { renderStructuredDocx, validateStructuredDocxData } = await import("../../../server/docx-renderer");
        const validated = validateStructuredDocxData(data);
        docxBuffer = await renderStructuredDocx(validated);
      } else {
        res.status(400).json({ error: "Missing data, imageBase64, or html content" });
        return;
      }
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Cache-Control", "no-store");
      res.send(docxBuffer);
    } catch (err: any) {
      const status = err?.httpStatus ?? err?.statusCode ?? 500;
      res.status(status).json({ error: err?.message ?? "DOCX generation failed" });
    }
  });

  const handleProcedure = async (procPath: string, input: any, account: SyntheticAccount | null, req: Request) => {
    if (options.customTrpcHandlers?.[procPath]) {
      return options.customTrpcHandlers[procPath](input, account);
    }

    const injected = onceErrorInjections.get(procPath);
    if (injected) {
      onceErrorInjections.delete(procPath);
      throw new LocalTrpcHttpError("INTERNAL_SERVER_ERROR", injected.message, injected.statusCode);
    }

    if (!registeredProcedures.has(procPath)) {
      throw new LocalTrpcHttpError("NOT_FOUND", `No procedure found on path "${procPath}"`, 404);
    }

    const requireUser = () => {
      if (!account) throw new LocalTrpcHttpError("UNAUTHORIZED", "Please login (10001)", 401);
      return account;
    };

    switch (procPath) {
      case "system.health":
        return { ok: true };
      case "aiAccess.status":
        return { enabled: false, mode: "disabled" };
      case "auth.me":
        return account ? accountToUserRecord(account) : null;
      case "auth.browserStorageKey": {
        const u = requireUser();
        const key = createHash("sha256").update(`key:${u.openId}`).digest("hex");
        const scope = createHash("sha256").update(`scope:${u.openId}`).digest("hex");
        return { key, scope };
      }
      case "auth.logout":
        return { success: true };

      case "account.overview": {
        const u = requireUser();
        const baseSchools = u.schoolKey === SCHOOL_A.key
          ? [{ id: SCHOOL_A.id, name: SCHOOL_A.name, role: u.orgRole ?? "member", status: "active", membershipId: 1 }]
          : u.schoolKey === SCHOOL_B.key
            ? [{ id: SCHOOL_B.id, name: SCHOOL_B.name, role: u.orgRole ?? "member", status: "active", membershipId: 2 }]
            : [];
        const extraSchools = Array.from(dynamicMemberships.values())
          .filter(m => m.userId === u.userId && (m.status === "active" || m.status === "invited"))
          .map(m => ({
            id: m.organizationId,
            name: m.organizationId === SCHOOL_B.id ? SCHOOL_B.name : SCHOOL_A.name,
            role: m.role,
            status: m.status,
            membershipId: m.id,
          }));
        return {
          user: { id: u.userId, name: u.name, email: u.email },
          schools: [...baseSchools, ...extraSchools],
        };
      }
      case "account.members": {
        const u = requireUser();
        const targetOrgId = input?.organizationId ?? SCHOOL_A.id;
        const targetSchoolKey = assertOrgMembership(u, targetOrgId);
        const baseMembers = Object.values(SYNTHETIC_ACCOUNTS)
          .filter(a => a.schoolKey === targetSchoolKey)
          .map(a => ({
            id: a.userId,
            userId: a.userId,
            name: a.name,
            role: a.orgRole ?? "member",
            status: "active",
            invitationAccepted: true,
          }));
        const extraMembers = Array.from(dynamicMemberships.values())
          .filter(m => m.organizationId === targetOrgId)
          .map(m => {
            const acc = Object.values(SYNTHETIC_ACCOUNTS).find(a => a.userId === m.userId);
            return {
              id: m.id,
              userId: m.userId,
              name: acc?.name ?? `User ${m.userId}`,
              role: m.role,
              status: m.status,
              invitationAccepted: m.invitationAccepted,
            };
          });
        return [...baseMembers, ...extraMembers];
      }
      case "account.inviteMember": {
        const u = requireUser();
        if (input?.role && !["owner", "admin", "reviewer", "member"].includes(input.role)) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "INVALID_ROLE", 400);
        }
        if (u.orgRole !== "owner" && u.orgRole !== "admin") {
          throw new LocalTrpcHttpError("FORBIDDEN", "Only owner/admin can invite members", 403);
        }
        const orgId = input?.organizationId ?? SCHOOL_A.id;
        assertOrgMembership(u, orgId);
        const targetUserId = Number(input?.targetUserId);
        if (Number.isInteger(targetUserId) && targetUserId > 0) {
          const key = `${orgId}:${targetUserId}`;
          const existing = dynamicMemberships.get(key);
          if (existing && (existing.status === "active" || existing.status === "invited")) {
            throw new LocalTrpcHttpError("CONFLICT", "هذا الحساب لديه عضوية أو دعوة مسجلة؛ استخدم إدارة العضوية", 409);
          }
          const membershipId = existing?.id ?? nextMembershipId++;
          dynamicMemberships.set(key, {
            id: membershipId,
            organizationId: orgId,
            userId: targetUserId,
            role: input?.role ?? "member",
            status: "invited",
            invitationAccepted: false,
          });
          return { id: membershipId, status: "invited" as const };
        }
        return { success: true };
      }
      case "account.acceptInvitation": {
        const u = requireUser();
        const orgId = Number(input?.organizationId);
        const key = `${orgId}:${u.userId}`;
        const inv = dynamicMemberships.get(key);
        if (!inv || (inv.status !== "invited" && inv.status !== "active")) {
          throw new LocalTrpcHttpError("FORBIDDEN", "العملية غير متاحة لهذا الحساب أو المدرسة", 403);
        }
        inv.status = "active";
        inv.invitationAccepted = true;
        return { id: inv.id, status: "active" as const };
      }
      case "account.setMember": {
        const u = requireUser();
        if (u.orgRole !== "owner" && u.orgRole !== "admin") {
          throw new LocalTrpcHttpError("FORBIDDEN", "العملية غير متاحة لهذا الحساب أو المدرسة", 403);
        }
        const orgId = Number(input?.organizationId);
        assertOrgMembership(u, orgId);
        const membershipId = Number(input?.membershipId);
        const target = Array.from(dynamicMemberships.values()).find(
          m => m.id === membershipId && m.organizationId === orgId,
        );
        if (!target) {
          throw new LocalTrpcHttpError("FORBIDDEN", "العملية غير متاحة لهذا الحساب أو المدرسة", 403);
        }
        if ((!target.invitationAccepted || target.status === "invited") && input?.status === "active") {
          throw new LocalTrpcHttpError("CONFLICT", "يجب أن يقبل صاحب الحساب الدعوة بنفسه", 409);
        }
        target.role = input?.role ?? target.role;
        target.status = input?.status ?? target.status;
        return { id: target.id, role: target.role, status: target.status };
      }
      case "account.academicYears": {
        requireUser();
        return SCHOOL_A.years.map(y => ({
          id: y.id,
          label: y.label,
          ownerUserId: null,
          organizationId: SCHOOL_A.id,
          startsOn: y.startsOn,
          endsOn: y.endsOn,
          terms: y.terms.map(t => ({ ...t, startsOn: y.startsOn, endsOn: y.endsOn })),
        }));
      }
      case "account.createAcademicYear": {
        requireUser();
        const id = nextYearId++;
        return { id, label: input.label, startsOn: input.startsOn, endsOn: input.endsOn };
      }
      case "account.exportMyData": {
        const u = requireUser();
        return {
          schemaVersion: 1,
          exportedAt: new Date().toISOString(),
          scopePolicy: "personal_owned_only",
          user: { id: u.userId, name: u.name, email: u.email, createdAt: "2026-08-20T00:00:00.000Z" },
          schoolMemberships: u.schoolKey
            ? [{ organizationId: u.schoolKey === SCHOOL_A.key ? SCHOOL_A.id : SCHOOL_B.id, organizationName: u.schoolKey === SCHOOL_A.key ? SCHOOL_A.name : SCHOOL_B.name, role: u.orgRole, status: "active" }]
            : [],
          personalAcademicYears: [],
          personalWorks: Array.from(works.values()).filter(w => w.ownerType === "personal" && w.ownerUserId === u.userId),
          personalAssets: Array.from(assets.values()).filter(a => a.ownerType === "personal" && a.ownerUserId === u.userId),
        };
      }

      case "domain.organization.listMine": {
        const u = requireUser();
        const orgs: Array<{ id: number; name: string; role: string }> = [];
        if (isOrgMember(u, SCHOOL_A.id)) {
          orgs.push({
            id: SCHOOL_A.id,
            name: SCHOOL_A.name,
            role: dynamicMemberships.get(`${SCHOOL_A.id}:${u.userId}`)?.role ?? u.orgRole ?? "member",
          });
        }
        if (isOrgMember(u, SCHOOL_B.id)) {
          orgs.push({
            id: SCHOOL_B.id,
            name: SCHOOL_B.name,
            role: dynamicMemberships.get(`${SCHOOL_B.id}:${u.userId}`)?.role ?? u.orgRole ?? "member",
          });
        }
        return orgs;
      }

      case "domain.work.list": {
        const u = requireUser();
        return Array.from(works.values()).filter(w => {
          if (w.ownerType === "personal") return w.ownerUserId === u.userId;
          if (w.ownerType === "organization" && typeof w.ownerOrganizationId === "number") {
            return isOrgMember(u, w.ownerOrganizationId);
          }
          return false;
        });
      }
      case "domain.work.get": {
        const u = requireUser();
        const w = assertWorkAccess(works.get(input?.id), u);
        return w;
      }
      case "domain.work.update": {
        const u = requireUser();
        const w = assertWorkAccess(works.get(input?.id), u);
        if (typeof input?.title === "string" && input.title.trim()) w.title = input.title.trim();
        if (input?.academicYearId !== undefined) w.academicYearId = input.academicYearId;
        if (input?.academicTermId !== undefined) w.academicTermId = input.academicTermId;
        return w;
      }
      case "domain.work.create": {
        const u = requireUser();
        const orgId = input.ownerType === "organization" ? (input.organizationId ?? SCHOOL_A.id) : null;
        if (orgId !== null) {
          assertOrgMembership(u, orgId);
        }
        const id = nextWorkId++;
        const created = {
          id,
          creatorUserId: u.userId,
          title: input.title,
          type: input.type,
          ownerType: input.ownerType,
          ownerUserId: input.ownerType === "personal" ? u.userId : null,
          ownerOrganizationId: orgId,
          status: "draft",
          currentVersionNumber: 0,
          academicYearId: input.academicYearId ?? null,
          academicTermId: input.academicTermId ?? null,
          academicContext: null,
          metadata: null,
          assets: [],
        };
        works.set(id, created);
        if (input.type === "report") {
          drafts.set(id, {
            schemaVersion: REPORT_SCHEMA_VERSION,
            revision: 1,
            templateId: "program-report",
            templateVersionId: `${programTemplate.id}@${programTemplate.version}`,
            themeId: "formal",
            fontFamily: "Cairo",
            fields: {},
            fieldDefinitions: programTemplate.fields,
            evidenceAssetIds: [],
            updatedAt: new Date().toISOString(),
          });
        }
        return created;
      }
      case "domain.work.copyToPersonal": {
        const u = requireUser();
        const src = assertWorkAccess(works.get(input?.id), u);
        const id = nextWorkId++;
        const copy = {
          ...src,
          id,
          creatorUserId: u.userId,
          title: `${src.title} (نسخة شخصية)`,
          ownerType: "personal",
          ownerUserId: u.userId,
          ownerOrganizationId: null,
          status: "draft",
          currentVersionNumber: 0,
          assets: [],
          metadata: null,
        };
        works.set(id, copy);
        if (src.type === "report" && drafts.has(src.id)) {
          const srcDraft = drafts.get(src.id)!;
          drafts.set(id, {
            ...structuredClone(srcDraft),
            revision: 1,
            evidenceAssetIds: [],
            updatedAt: new Date().toISOString(),
          });
        }
        return copy;
      }

      case "domain.reportDraft.get": {
        const u = requireUser();
        const w = assertWorkAccess(works.get(input?.workItemId), u);
        const d = drafts.get(input?.workItemId);
        if (!d) throw new LocalTrpcHttpError("NOT_FOUND", "Report draft not found", 404);
        return {
          work: w,
          draft: d,
          templateHistory: templateHistories.get(w.id) ?? [],
        };
      }
      case "domain.reportDraft.save": {
        const u = requireUser();
        assertWorkAccess(works.get(input?.workItemId), u);
        const d = drafts.get(input?.workItemId);
        if (!d) throw new LocalTrpcHttpError("NOT_FOUND", "Report draft not found", 404);
        if (input.expectedRevision !== d.revision) {
          throw new LocalTrpcHttpError("CONFLICT", "ReportDraftConflictError: تم تحديث المسودة من جلسة أخرى", 409);
        }
        const nextDraft = {
          ...d,
          revision: d.revision + 1,
          templateId: input.templateId ?? d.templateId,
          themeId: input.themeId ?? d.themeId,
          fontFamily: input.fontFamily ?? d.fontFamily,
          fields: input.fields ?? d.fields,
          reportIdentity: input.reportIdentity ?? d.reportIdentity,
          evidenceAssetIds: input.evidenceAssetIds ?? d.evidenceAssetIds,
          updatedAt: new Date().toISOString(),
        };
        drafts.set(input.workItemId, nextDraft);
        return { draft: nextDraft };
      }
      case "domain.reportDraft.createVersion": {
        const u = requireUser();
        const w = assertWorkAccess(works.get(input?.workItemId), u);
        const d = drafts.get(input?.workItemId);
        if (!d) throw new LocalTrpcHttpError("NOT_FOUND", "Report draft not found", 404);
        if (input.expectedRevision !== d.revision) {
          throw new LocalTrpcHttpError("CONFLICT", "ReportDraftConflictError", 409);
        }
        const versionId = nextVersionId++;
        const versionNumber = (w.currentVersionNumber ?? 0) + 1;
        w.currentVersionNumber = versionNumber;
        d.revision += 1;
        const snap = {
          kind: "report",
          work: { id: w.id, title: w.title },
          reportDraft: structuredClone(d),
          assets: (d.evidenceAssetIds ?? []).map((id: number) => assets.get(id)).filter(Boolean),
          capturedAt: new Date().toISOString(),
        };
        const ver = {
          id: versionId,
          workId: w.id,
          versionNumber,
          reason: input.reason ?? null,
          createdByUserId: u.userId,
          snapshot: snap,
          createdAt: new Date().toISOString(),
        };
        versions.set(versionId, ver);
        return { version: ver, draft: d };
      }

      case "domain.standards.list": {
        requireUser();
        return OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-performance-11").map((item, idx) => ({
          id: 401 + idx,
          standardKey: item.standardKey,
          version: item.version,
          title: item.title,
          weightPercent: item.weightPercent ?? null,
        }));
      }
      case "domain.standards.coverageMatrix": {
        requireUser();
        const packId = input?.packId || "saudi-teacher-performance-11";
        const items = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === packId);
        const rows = items.map((item, idx) => {
          const svId = 401 + idx;
          let linked = false;
          for (const set of Array.from(standardLinks.values())) {
            if (set.has(svId)) {
              linked = true;
              break;
            }
          }
          return {
            standardVersionId: svId,
            standardKey: item.standardKey,
            version: item.version,
            title: item.title,
            packId: item.packId,
            domainLabel: item.domainLabel,
            weightPercent: item.weightPercent ?? null,
            status: linked ? ("file_linked" as const) : ("missing" as const),
            linkedAssets: [],
          };
        });
        const covered = rows.filter(r => r.status !== "missing").length;
        return {
          packId,
          totalStandards: rows.length,
          coveredStandards: covered,
          standardsWithFile: covered,
          coveragePercent: rows.length ? Math.round((covered / rows.length) * 100) : 0,
          weightedCoveragePercent: null,
          rows,
        };
      }
      case "domain.standards.linkAsset": {
        const u = requireUser();
        assertAssetAccess(assets.get(input?.assetId), u);
        const set = standardLinks.get(input.assetId) ?? new Set<number>();
        set.add(input.standardVersionId);
        standardLinks.set(input.assetId, set);
        return { success: true };
      }

      case "domain.asset.list": {
        const u = requireUser();
        return Array.from(assets.values()).filter(a => {
          if (a.ownerType === "personal") return a.ownerUserId === u.userId;
          if (a.ownerType === "organization" && typeof a.ownerOrganizationId === "number") {
            return isOrgMember(u, a.ownerOrganizationId);
          }
          return false;
        });
      }
      case "domain.asset.createReference": {
        const u = requireUser();
        if (input.kind === "link" && typeof input.externalUrl === "string" && /^(javascript|data):/i.test(input.externalUrl.trim())) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "رابط غير صالح", 400);
        }
        const orgId = input.ownerType === "organization" ? (input.organizationId ?? SCHOOL_A.id) : null;
        if (orgId !== null) {
          assertOrgMembership(u, orgId);
        }
        const id = nextAssetId++;
        const asset = {
          id,
          title: input.title,
          kind: input.kind,
          ownerType: input.ownerType,
          ownerUserId: input.ownerType === "personal" ? u.userId : null,
          ownerOrganizationId: orgId,
          mimeType: null,
          fileSize: null,
          externalUrl: input.externalUrl ?? null,
          metadata: input.text ? { text: input.text } : null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        assets.set(id, asset);
        return asset;
      }
      case "domain.asset.linkToWork": {
        const u = requireUser();
        const w = assertWorkAccess(works.get(input?.workItemId), u);
        const a = assertAssetAccess(assets.get(input?.assetId), u);
        if (
          w.ownerType !== a.ownerType ||
          w.ownerOrganizationId !== a.ownerOrganizationId ||
          w.ownerUserId !== a.ownerUserId
        ) {
          throw new LocalTrpcHttpError("FORBIDDEN", "Forbidden: work and asset belong to different scopes", 403);
        }
        const role = String(input?.role ?? "supporting_material");
        const caption = typeof input?.caption === "string" ? input.caption.trim() : "";
        if (role === "execution_proof" && !caption) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "أدخل وصفًا أو مسوغًا يوضح صلة شاهد التنفيذ بالعمل", 400);
        }
        if (input?.observedAt) {
          const dt = new Date(input.observedAt);
          if (Number.isNaN(dt.getTime()) || dt.getTime() > Date.now()) {
            throw new LocalTrpcHttpError("BAD_REQUEST", "لا يجوز أن يكون تاريخ الملاحظة أو التنفيذ في المستقبل", 400);
          }
        }
        assetWorkLinks.add(`${w.id}:${a.id}:${role}`);
        return { success: true };
      }
      case "domain.asset.usage": {
        const u = requireUser();
        const a = assertAssetAccess(assets.get(input?.id), u);
        const activeLinks = Array.from(assetWorkLinks)
          .filter(k => k.split(":")[1] === String(a.id))
          .map(k => {
            const [wId, , role] = k.split(":");
            return { workItemId: Number(wId), role };
          });
        return { assetId: a.id, activeLinks, historicalVersionCount: 0 };
      }
      case "domain.asset.delete": {
        const u = requireUser();
        const a = assertAssetAccess(assets.get(input?.id), u);
        const active = Array.from(assetWorkLinks).filter(k => k.split(":")[1] === String(a.id));
        if (active.length > 0 && !input.unlinkActive) {
          throw new LocalTrpcHttpError("CONFLICT", "AssetDeleteConflictError: الشاهد مرتبط بأعمال نشطة", 409);
        }
        assets.delete(a.id);
        return { success: true };
      }

      case "domain.review.request": {
        const u = requireUser();
        const ver = versions.get(input.workVersionId);
        if (!ver) throw new LocalTrpcHttpError("NOT_FOUND", "WorkVersion not found", 404);
        assertWorkAccess(works.get(ver.workId), u);
        if (input.reviewerUserId === u.userId || input.reviewerUserId === ver.createdByUserId) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "BR01: لا يجوز للمعدّ مراجعة أو اعتماد نسخته بنفسه", 400);
        }
        const id = nextReviewId++;
        const rev = {
          id,
          workVersionId: ver.id,
          versionNumber: ver.versionNumber,
          workId: ver.workId,
          requestedByUserId: u.userId,
          versionCreatedByUserId: ver.createdByUserId,
          reviewerUserId: input.reviewerUserId,
          status: "pending",
          comments: [],
          updatedAt: new Date().toISOString(),
        };
        reviews.set(id, rev);
        return rev;
      }
      case "domain.review.decide": {
        const u = requireUser();
        const rev = reviews.get(input.reviewId);
        if (!rev) throw new LocalTrpcHttpError("NOT_FOUND", "Review not found", 404);
        assertWorkAccess(works.get(rev.workId), u);
        if (u.userId === rev.versionCreatedByUserId || u.userId === rev.requestedByUserId) {
          throw new LocalTrpcHttpError("FORBIDDEN", "BR01: المعدّ لا يعتمد نفسه", 403);
        }
        if (rev.status !== "pending") {
          throw new LocalTrpcHttpError("CONFLICT", "ReviewConflictError: تم حسم المراجعة مسبقاً", 409);
        }
        rev.status = input.decision;
        rev.decidedAt = new Date().toISOString();
        return rev;
      }
      case "domain.review.reassign": {
        const u = requireUser();
        const rev = reviews.get(input.reviewId);
        if (!rev) throw new LocalTrpcHttpError("NOT_FOUND", "Review not found", 404);
        assertWorkAccess(works.get(rev.workId), u);
        if (input.reviewerUserId === rev.versionCreatedByUserId) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "BR01: لا يمكن تحويل المراجعة لمنشئ النسخة", 400);
        }
        if (rev.status !== "pending") {
          throw new LocalTrpcHttpError("CONFLICT", "ReviewConflictError", 409);
        }
        rev.reviewerUserId = input.reviewerUserId;
        return rev;
      }
      case "domain.review.list": {
        const u = requireUser();
        return Array.from(reviews.values()).filter(rev => {
          try {
            assertWorkAccess(works.get(rev.workId), u);
            return true;
          } catch {
            return false;
          }
        });
      }
      case "domain.review.get": {
        const u = requireUser();
        const rev = reviews.get(input.id);
        if (!rev) throw new LocalTrpcHttpError("NOT_FOUND", "Review not found", 404);
        assertWorkAccess(works.get(rev.workId), u);
        return rev;
      }

      case "domain.output.listForWork": {
        const u = requireUser();
        assertWorkAccess(works.get(input?.workItemId), u);
        return Array.from(outputs.values())
          .filter(o => o.workId === input?.workItemId)
          .map(o => ({
            id: o.id,
            workVersionId: o.workVersionId,
            versionNumber: o.versionNumber,
            type: o.type,
            visibility: o.visibility,
            revokedAt: o.revokedAt,
            expiresAt: o.expiresAt,
            token: o.token,
          }));
      }
      case "domain.output.create":
      case "shareOutput.create": {
        const u = requireUser();
        const ver = versions.get(input.workVersionId);
        if (!ver) throw new LocalTrpcHttpError("NOT_FOUND", "WorkVersion not found", 404);
        assertWorkAccess(works.get(ver.workId), u);
        const id = nextOutputId++;
        const token = randomBytes(24).toString("base64url");
        const out = {
          id,
          workVersionId: ver.id,
          workId: ver.workId,
          versionNumber: ver.versionNumber,
          type: input.type,
          visibility: input.visibility,
          password: input.password ?? null,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          revokedAt: null,
          token,
          snapshot: ver.snapshot,
        };
        outputs.set(id, out);
        outputByToken.set(token, id);
        return { id, token, url: `${baseUrlRef.value}/output/${token}` };
      }
      case "domain.output.revoke": {
        const u = requireUser();
        const out = outputs.get(input.id);
        if (!out) throw new LocalTrpcHttpError("NOT_FOUND", "Output not found", 404);
        assertWorkAccess(works.get(out.workId), u);
        out.revokedAt = new Date();
        return { success: true };
      }
      case "publicOutput.resolve": {
        const key = `${req.ip ?? "127.0.0.1"}:${input?.token ?? ""}`;
        const count = (outputRateLimits.get(key) ?? 0) + 1;
        outputRateLimits.set(key, count);
        if (count > 25) {
          throw new LocalTrpcHttpError("TOO_MANY_REQUESTS", "تم تجاوز عدد المحاولات المسموح.", 429);
        }
        const outId = outputByToken.get(input?.token);
        const out = outId ? outputs.get(outId) : undefined;
        if (!out || out.revokedAt || (out.expiresAt && out.expiresAt.getTime() <= Date.now())) {
          throw new LocalTrpcHttpError("NOT_FOUND", "المخرج غير متاح أو انتهت صلاحيته.", 404);
        }
        if (out.visibility === "protected" || out.password) {
          if (!input?.password) {
            throw new LocalTrpcHttpError("UNAUTHORIZED", "هذا المخرج محمي بكلمة مرور.", 401);
          }
          if (input.password !== out.password) {
            throw new LocalTrpcHttpError("UNAUTHORIZED", "كلمة المرور غير صحيحة.", 401);
          }
        }
        return {
          workVersionId: out.workVersionId,
          versionNumber: out.versionNumber,
          snapshot: out.snapshot,
          type: out.type,
        };
      }

      case "domain.selfEvaluation.framework":
        return {
          frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
          meta: SELF_EVALUATION_FRAMEWORK_META,
          domains: SELF_EVALUATION_DOMAINS,
          standards: SELF_EVALUATION_STANDARDS,
          indicators: SELF_EVALUATION_INDICATORS,
          levels: SELF_EVALUATION_LEVELS,
        };
      case "domain.selfEvaluation.listCycles": {
        const u = requireUser();
        return Array.from(selfEvalCycles.values())
          .filter(c => {
            if (c.ownerType === "personal") return c.ownerUserId === u.userId;
            return Boolean(u.schoolKey && c.schoolKey === u.schoolKey);
          })
          .sort((a, b) => b.updatedSeq - a.updatedSeq)
          .map(c => ({
            id: c.id,
            title: c.title,
            ownerType: c.ownerType,
            ownerOrganizationId: c.ownerOrganizationId,
            summary: computeSelfEvaluationSummary(c.draft),
          }));
      }
      case "domain.selfEvaluation.createCycle": {
        const u = requireUser();
        const ownerType = input?.ownerType === "personal" ? "personal" : "organization";
        const orgId = ownerType === "organization" ? (input?.organizationId ?? SCHOOL_A.id) : null;
        const schoolKey =
          ownerType === "organization"
            ? orgId === SCHOOL_B.id
              ? SCHOOL_B.key
              : orgId === SCHOOL_A.id
                ? SCHOOL_A.key
                : null
            : null;
        if (ownerType === "organization") {
          const canManage = u.orgRole === "owner" || u.orgRole === "admin";
          if (!schoolKey || u.schoolKey !== schoolKey || !canManage) {
            throw new LocalTrpcHttpError("FORBIDDEN", "لا تملك صلاحية إنشاء دورة تقويم ذاتي في هذه المساحة", 403);
          }
        }
        const category = input.schoolCategory ?? "government";
        const initialDraft = normalizeSelfEvaluationDraft({
          revision: 1,
          schoolCategory: category,
          executiveSummary: "",
          assessments: {},
          improvementActions: [],
        });
        const id = nextSelfEvalId++;
        const record: LocalSelfEvalRecord = {
          id,
          title: input.title,
          ownerType,
          ownerUserId: ownerType === "personal" ? u.userId : null,
          ownerOrganizationId: orgId,
          schoolKey,
          updatedSeq: ++selfEvalSeq,
          draft: initialDraft,
        };
        selfEvalCycles.set(id, record);
        const summary = computeSelfEvaluationSummary(initialDraft);
        return {
          work: { id, title: input.title, status: "draft", ownerType },
          draft: initialDraft,
          summary,
        };
      }
      case "domain.selfEvaluation.saveCycle": {
        const u = requireUser();
        if (typeof input?.executiveSummary === "undefined" || !input?.assessments) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "بيانات التقييم غير مكتملة", 400);
        }
        const record =
          (typeof input?.workItemId === "number" ? selfEvalCycles.get(input.workItemId) : undefined) ??
          Array.from(selfEvalCycles.values()).at(-1);
        if (!record) {
          throw new LocalTrpcHttpError("FORBIDDEN", "لا تملك صلاحية الوصول إلى دورة التقويم الذاتي", 403);
        }
        if (record.ownerType === "personal") {
          if (record.ownerUserId !== u.userId) {
            throw new LocalTrpcHttpError("FORBIDDEN", "لا تملك صلاحية الوصول إلى دورة التقويم الذاتي", 403);
          }
        } else if (!u.schoolKey || record.schoolKey !== u.schoolKey) {
          throw new LocalTrpcHttpError("FORBIDDEN", "لا تملك صلاحية الوصول إلى دورة التقويم الذاتي", 403);
        }

        const current = record.draft;
        const canManageCommittee =
          record.ownerType === "personal" || u.orgRole === "owner" || u.orgRole === "admin";
        const editableDomain = getEditableSelfEvalDomain(current, u.userId, canManageCommittee);
        if (editableDomain === null) {
          throw new LocalTrpcHttpError("FORBIDDEN", "لا تملك صلاحية الوصول إلى دورة التقويم الذاتي", 403);
        }
        if (typeof input?.expectedRevision === "number" && current.revision !== input.expectedRevision) {
          throw new LocalTrpcHttpError(
            "CONFLICT",
            "تغيرت دورة التقويم الذاتي في جلسة أخرى؛ حدّث الصفحة قبل الحفظ",
            409,
          );
        }
        if (!canManageCommittee && input.schoolCategory && input.schoolCategory !== current.schoolCategory) {
          throw new LocalTrpcHttpError(
            "FORBIDDEN",
            "تغيير تصنيف المدرسة متاح لمالك المدرسة أو مديرها فقط",
            403,
          );
        }

        const effectiveCommittee = canManageCommittee
          ? (input.committeeMembers ?? current.committeeMembers)
          : current.committeeMembers;

        let validated: SelfEvaluationDraftData;
        try {
          validated = normalizeSelfEvaluationDraft(
            {
              schemaVersion: 2,
              frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
              schoolCategory: canManageCommittee
                ? (input.schoolCategory ?? current.schoolCategory)
                : current.schoolCategory,
              revision: current.revision + 1,
              executiveSummary: input.executiveSummary,
              committeeMembers: effectiveCommittee,
              assessments: input.assessments,
              improvementActions: input.improvementActions ?? [],
              updatedAt: new Date().toISOString(),
            },
            { strictValidation: true },
          );
        } catch (err: any) {
          throw new LocalTrpcHttpError("BAD_REQUEST", err?.message ?? "بيانات التقييم غير صالحة", 400);
        }

        if (editableDomain !== "all") {
          assertSelfEvalContributionInDomain(editableDomain, current, validated);
        }

        record.draft = validated;
        record.updatedSeq = ++selfEvalSeq;
        const summary = computeSelfEvaluationSummary(validated);
        return { draft: validated, summary };
      }

      case "domain.docx.validateUpload": {
        requireUser();
        const fileName = String(input?.fileName ?? "").trim();
        const base64Input = String(input?.base64 ?? "");
        if (fileName.length < 1 || fileName.length > 255 || !fileName.toLowerCase().endsWith(".docx")) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "يجب أن يكون الملف المرفق بصيغة DOCX", 400);
        }
        if (base64Input.length < 1 || base64Input.length > MAX_PDF_IMPORT_BASE64_CHARS || !base64Input.trim()) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "حجم ملف Word غير صالح أو يتجاوز الحد المسموح (16 ميغابايت)", 400);
        }
        const rawB64 = base64Input.includes(",") ? base64Input.slice(base64Input.indexOf(",") + 1) : base64Input;
        const cleaned = rawB64.replace(/\s+/g, "");
        if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "محتوى Base64 غير صالح لملف Word", 400);
        }
        const bytes = Buffer.from(cleaned, "base64");
        if (bytes.byteLength === 0 || bytes.byteLength > 16 * 1024 * 1024) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "حجم ملف Word غير صالح", 400);
        }
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
        } catch {
          throw new LocalTrpcHttpError("BAD_REQUEST", "ملف Word تالف أو ليس أرشيف DOCX صالحًا", 400);
        }
        if (Object.keys(zip.files).some(name => /vbaProject\.bin$/i.test(name))) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "يُمنع رفع ملفات Word التي تحتوي على وحدات ماكرو (vbaProject.bin)", 400);
        }
        for (const reqPart of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"]) {
          const entry = zip.files[reqPart];
          if (!entry || entry.dir) {
            throw new LocalTrpcHttpError("BAD_REQUEST", `الجزء المطلوب مفقود: ${reqPart}`, 400);
          }
        }
        const structure = await validateDocxStructure(bytes);
        if (structure.malformedParts.length > 0) {
          throw new LocalTrpcHttpError("BAD_REQUEST", `يحتوي ملف Word على أجزاء XML تالفة أو غير صالحة: ${structure.malformedParts.join(", ")}`, 400);
        }
        if (structure.hasVbaMacro) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "يُمنع رفع ملفات Word التي تحتوي على وحدات ماكرو (vbaProject.bin)", 400);
        }
        if (structure.missingParts.length > 0) {
          throw new LocalTrpcHttpError("BAD_REQUEST", `ملف DOCX غير مكتمل؛ الأجزاء المطلوبة مفقودة: ${structure.missingParts.join(", ")}`, 400);
        }
        if (structure.brokenRels.length > 0 || structure.externalRels.length > 0) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "يحتوي ملف Word على علاقات داخلية معطلة أو روابط خارجية غير مسموحة", 400);
        }
        return {
          valid: true as const,
          fileName,
          hasVbaMacro: false as const,
          partsCount: Object.keys(zip.files).length,
        };
      }

      case "domain.commerce.status":
        requireUser();
        return { sandboxEnabled: false, livePaymentsAllowed: false, mode: "display_only" as const };
      case "domain.commerce.listProducts":
        requireUser();
        return [];
      case "domain.commerce.myEntitlements":
        requireUser();
        return [];
      case "domain.commerce.sandboxPurchase":
        requireUser();
        throw new LocalTrpcHttpError(
          "PRECONDITION_FAILED",
          "LIVE_PAYMENTS_DISABLED_O001: المتجر في وضع العرض فقط؛ الشراء التجريبي معطل.",
          412,
        );

      case "evidenceUpload.capabilities":
        requireUser();
        return { enabled: false, maxBytes: 16 * 1024 * 1024 };
      case "evidenceUpload.begin": {
        const u = requireUser();
        const mimeType = String(input?.mimeType ?? "");
        if (!SUPPORTED_EVIDENCE_MIME_TYPES.includes(mimeType as (typeof SUPPORTED_EVIDENCE_MIME_TYPES)[number])) {
          throw new LocalTrpcHttpError("BAD_REQUEST", "نوع الملف غير مدعوم", 400);
        }
        const bytesCount = input?.expectedBytes ?? input?.fileSize;
        if (typeof bytesCount === "number" && bytesCount > 16 * 1024 * 1024) {
          throw new LocalTrpcHttpError("PAYLOAD_TOO_LARGE", "يتجاوز الملف الحد الأقصى 16 MiB", 413);
        }
        const id = randomBytes(16).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
        const intent = {
          id,
          userId: u.userId,
          revision: 0,
          status: "pending",
          fileName: String(input?.fileName ?? "evidence.png"),
          mimeType,
        };
        uploadIntents.set(id, intent);
        return { id, uploadId: id, state: "issued", revision: 0, uploadUrl: `${baseUrlRef.value}/api/evidence/uploads/${id}?revision=0` };
      }

      case "portfolio.create": {
        const u = requireUser();
        const id = nextWorkId++;
        legacyPortfolios.set(id, { ...input, id, userId: u.userId });
        return { id };
      }
      case "portfolio.update": {
        requireUser();
        const existing = legacyPortfolios.get(input?.id) ?? {};
        legacyPortfolios.set(input.id, { ...existing, ...input });
        return { success: true };
      }
      case "share.create": {
        requireUser();
        const token = `share-${randomBytes(8).toString("hex")}`;
        legacyShares.set(token, { token, portfolioId: input.portfolioId, active: true });
        return { token };
      }
      case "share.view": {
        const share = legacyShares.get(input?.token);
        if (!share || !share.active) {
          return { portfolio: null, files: [], error: "NOT_FOUND" };
        }
        return { portfolio: legacyPortfolios.get(share.portfolioId) ?? null, files: [], error: null };
      }

      default:
        throw new LocalTrpcHttpError(
          "NOT_IMPLEMENTED",
          `LOCAL_HARNESS_UNIMPLEMENTED: Local adapter does not implement ${procPath}`,
          501,
        );
    }
  };

  app.all("/api/trpc/:paths", async (req, res) => {
    const paths = req.params.paths.split(",");
    const batched = req.query.batch === "1";
    const account = resolveAccountFromRequest(req, defaultAccountId);
    let rawInputs: any = null;
    try {
      rawInputs = req.method === "POST" ? req.body : JSON.parse(String(req.query.input ?? "null"));
    } catch {
      rawInputs = null;
    }

    const results: Array<{ status: number; body: unknown }> = [];
    for (const [index, procPath] of Array.from(paths.entries())) {
      const serialized = batched ? rawInputs?.[index] : rawInputs;
      const input = serialized ? superjson.deserialize(serialized) : undefined;
      try {
        const out = await handleProcedure(procPath, input, account, req);
        results.push({ status: 200, body: okSuperjson(out) });
      } catch (err) {
        if (err instanceof LocalTrpcHttpError) {
          const env = trpcErrorEnvelope(procPath, err.code, err.message, err.httpStatus);
          results.push({ status: env.status, body: env.payload });
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          const env = trpcErrorEnvelope(procPath, "INTERNAL_SERVER_ERROR", msg, 500);
          results.push({ status: env.status, body: env.payload });
        }
      }
    }

    if (batched) {
      res.status(200).json(results.map(r => r.body));
    } else {
      const single = results[0]!;
      res.status(single.status).json(single.body);
    }
  });

  const distDir = path.resolve(options.distDir ?? "dist/public");
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });

  return {
    app,
    setReadyOverride: (ready: boolean | null) => {
      readyOverride = ready;
    },
    injectTrpcErrorOnce: (procedurePath: string, statusCode: number, message = "Injected synthetic error") => {
      onceErrorInjections.set(procedurePath, { statusCode, message });
    },
  };
}

async function seedSyntheticMysqlUniverse(): Promise<Map<string, any>> {
  const { getDb, seedDefaultTemplates } = await import("../../../server/db");
  const { seedOfficialStandardsPacks } = await import("../../../server/standards-db");
  const { users, auditLogs } = await import("../../../drizzle/schema");
  const {
    academicTerms,
    academicYears,
    assets,
    memberships,
    organizations,
    products,
    workAssetLinks,
    workItems,
    workVersions,
  } = await import("../../../drizzle/domain-core");
  const { workAssignments } = await import("../../../drizzle/school-modules");
  const { eq, and } = await import("drizzle-orm");

  const db = await getDb();
  assert(db, "Disposable MySQL database handle unavailable");

  await seedDefaultTemplates();
  await seedOfficialStandardsPacks("all");

  const upsertOrg = async (school: typeof SCHOOL_A) => {
    const desiredSettings = {
      studentCount: school.studentCount,
      educationOffice: school.educationOffice,
      category: school.category,
    };
    const existing = await db.select().from(organizations).where(eq(organizations.id, school.id)).limit(1);
    if (existing[0]) {
      await db
        .update(organizations)
        .set({ name: school.name, status: "active", settings: desiredSettings })
        .where(eq(organizations.id, existing[0].id));
      const [updated] = await db.select().from(organizations).where(eq(organizations.id, existing[0].id)).limit(1);
      assert(updated);
      return updated;
    }
    const existingByName = await db.select().from(organizations).where(eq(organizations.name, school.name)).limit(1);
    if (existingByName[0]) {
      await db
        .update(organizations)
        .set({ status: "active", settings: desiredSettings })
        .where(eq(organizations.id, existingByName[0].id));
      const [updated] = await db.select().from(organizations).where(eq(organizations.id, existingByName[0].id)).limit(1);
      assert(updated);
      return updated;
    }
    await db.insert(organizations).values({
      id: school.id,
      name: school.name,
      status: "active",
      settings: desiredSettings,
    });
    const [created] = await db.select().from(organizations).where(eq(organizations.id, school.id)).limit(1);
    assert(created);
    return created;
  };

  const orgA = await upsertOrg(SCHOOL_A);
  const orgB = await upsertOrg(SCHOOL_B);

  for (const school of [SCHOOL_A, SCHOOL_B]) {
    const targetOrgId = school.id === SCHOOL_A.id ? orgA.id : orgB.id;
    for (const yr of school.years) {
      const [existingYear] = await db
        .select()
        .from(academicYears)
        .where(eq(academicYears.id, yr.id))
        .limit(1);
      if (!existingYear) {
        await db.insert(academicYears).values({
          id: yr.id,
          scopeKey: `organization:${targetOrgId}`,
          ownerUserId: null,
          organizationId: targetOrgId,
          label: yr.label,
          startsOn: yr.startsOn,
          endsOn: yr.endsOn,
        });
      }
      for (const term of yr.terms) {
        const [existingTerm] = await db
          .select()
          .from(academicTerms)
          .where(eq(academicTerms.id, term.id))
          .limit(1);
        if (!existingTerm) {
          const termStartsOn = term.ordinal === 1 ? yr.startsOn : `${yr.endsOn.slice(0, 4)}-01-15`;
          const termEndsOn = yr.terms.length === 1 || term.ordinal === yr.terms.length ? yr.endsOn : `${yr.startsOn.slice(0, 4)}-12-30`;
          await db.insert(academicTerms).values({
            id: term.id,
            academicYearId: yr.id,
            label: term.label,
            ordinal: term.ordinal,
            startsOn: termStartsOn,
            endsOn: termEndsOn,
          });
        }
      }
    }
  }

  const userRowsByAccountKey = new Map<string, any>();

  for (const acc of Object.values(SYNTHETIC_ACCOUNTS)) {
    const existing = await db.select().from(users).where(eq(users.openId, acc.openId)).limit(1);
    let userRow = existing[0];
    if (!userRow) {
      const [existingById] = await db.select().from(users).where(eq(users.id, acc.userId)).limit(1);
      if (!existingById) {
        await db.insert(users).values({
          id: acc.userId,
          openId: acc.openId,
          name: acc.name,
          email: acc.email,
          loginMethod: "email",
          role: acc.roleCode === "PLT-ADM" || acc.roleCode === "CM" ? "admin" : "user",
        });
        const [fetched] = await db.select().from(users).where(eq(users.id, acc.userId)).limit(1);
        userRow = fetched;
      } else {
        const [inserted] = await db.insert(users).values({
          openId: acc.openId,
          name: acc.name,
          email: acc.email,
          loginMethod: "email",
          role: acc.roleCode === "PLT-ADM" || acc.roleCode === "CM" ? "admin" : "user",
        });
        const [fetched] = await db.select().from(users).where(eq(users.id, Number(inserted.insertId)));
        userRow = fetched;
      }
    }
    assert(userRow);
    userRowsByAccountKey.set(acc.id, userRow);

    if (acc.schoolKey && acc.orgRole) {
      const orgId = acc.schoolKey === SCHOOL_A.key ? orgA.id : orgB.id;
      const existingMem = await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userRow.id)))
        .limit(1);
      if (!existingMem[0]) {
        await db.insert(memberships).values({
          organizationId: orgId,
          userId: userRow.id,
          role: acc.orgRole,
          status: "active",
          invitationAccepted: true,
        });
      }
    }
  }

  const uTch1 = userRowsByAccountKey.get("U-TCH1");
  const uPrin = userRowsByAccountKey.get("U-PRIN");
  assert(uTch1 && uPrin);

  const [existingWork10] = await db.select().from(workItems).where(eq(workItems.id, 10)).limit(1);
  if (!existingWork10) {
    await db.insert(workItems).values({
      id: 10,
      creatorUserId: uTch1.id,
      ownerType: "organization",
      ownerOrganizationId: orgA.id,
      ownerUserId: null,
      type: "report",
      title: "تقرير مرجعي 10",
      status: "draft",
      currentVersionNumber: 1,
      academicYearId: SCHOOL_A.years[0]!.id,
      academicTermId: SCHOOL_A.years[0]!.terms[0]!.id,
    });
  }

  const [existingAsset90] = await db.select().from(assets).where(eq(assets.id, 90)).limit(1);
  if (!existingAsset90) {
    await db.insert(assets).values({
      id: 90,
      creatorUserId: uTch1.id,
      ownerType: "organization",
      ownerOrganizationId: orgA.id,
      ownerUserId: null,
      kind: "link",
      title: "شاهد مبادرة القراءة 90",
      externalUrl: "https://example.invalid/asset-90",
      metadata: { seed: "synthetic-e2e-90" },
    });
  }

  const [existingWork10Version1] = await db
    .select()
    .from(workVersions)
    .where(and(eq(workVersions.workItemId, 10), eq(workVersions.versionNumber, 1)))
    .limit(1);
  if (!existingWork10Version1) {
    await db.insert(workVersions).values({
      workItemId: 10,
      versionNumber: 1,
      reason: "نسخة مرجعية اصطناعية أولى",
      createdByUserId: uTch1.id,
      snapshot: {
        schemaVersion: 2,
        kind: "report",
        work: {
          id: 10,
          title: "تقرير مرجعي 10",
          type: "report",
          ownerType: "organization",
          ownerUserId: null,
          ownerOrganizationId: orgA.id,
        },
        reportDraft: {
          schemaVersion: 2,
          revision: 1,
          templateId: "program-report",
          templateVersionId: "program-report@1",
          themeId: "formal",
          fontFamily: "Cairo",
          fields: { summary: "تقرير مرجعي 10 لمدرسة السهل التجريبية" },
          fieldDefinitions: [],
          evidenceAssetIds: [90],
        },
        assets: [
          {
            id: 90,
            title: "شاهد مبادرة القراءة 90",
            kind: "link",
            role: "supporting_material",
          },
        ],
        capturedAt: "2026-10-01T00:00:00.000Z",
      },
    });
  }

  const [existingWork10Asset90Link] = await db
    .select()
    .from(workAssetLinks)
    .where(and(eq(workAssetLinks.workItemId, 10), eq(workAssetLinks.assetId, 90)))
    .limit(1);
  if (!existingWork10Asset90Link) {
    await db.insert(workAssetLinks).values({
      workItemId: 10,
      assetId: 90,
      role: "supporting_material",
      caption: "شاهد مرتبط بالعمل المرجعي 10",
      verificationStatus: "pending_review",
    });
  }

  const [existingProd1] = await db.select().from(products).where(eq(products.id, 1)).limit(1);
  if (!existingProd1) {
    await db.insert(products).values({
      id: 1,
      name: "قالب مرخص للتحضير والتقارير",
      productType: "template",
      priceMinor: 0,
      currency: "SAR",
      isActive: true,
      licenseKey: "template-licensed-1",
    });
  }

  const assignmentSeeds: Array<{ accountId: string; rolePackId: string; decisionRef: string }> = [
    { accountId: "U-TCH2", rolePackId: "gifted-coordinator", decisionRef: "DEC-1448-12" },
    { accountId: "U-TCH2", rolePackId: "teacher-distinguished", decisionRef: "DEC-1448-13" },
    { accountId: "U-DEP-AC", rolePackId: "deputy-academic", decisionRef: "DEC-1448-01" },
    { accountId: "U-DEP-ST", rolePackId: "deputy-student", decisionRef: "DEC-1448-02" },
    { accountId: "U-DEP-SC", rolePackId: "deputy-school", decisionRef: "DEC-1448-03" },
    { accountId: "U-CSL", rolePackId: "counselor-student", decisionRef: "DEC-1448-04" },
    { accountId: "U-HLT", rolePackId: "counselor-health", decisionRef: "DEC-1448-05" },
    { accountId: "U-ACT", rolePackId: "activity-leader", decisionRef: "DEC-1448-06" },
    { accountId: "U-KG", rolePackId: "kindergarten-teacher", decisionRef: "DEC-1448-07" },
    { accountId: "U-SPED", rolePackId: "special-ed-teacher", decisionRef: "DEC-1448-08" },
    { accountId: "U-ADM", rolePackId: "admin-assistant", decisionRef: "DEC-1448-09" },
    { accountId: "U-LAB", rolePackId: "lab-technician", decisionRef: "DEC-1448-10" },
    { accountId: "U-LRC", rolePackId: "lrc-librarian", decisionRef: "DEC-1448-11" },
  ];

  for (const seed of assignmentSeeds) {
    const assignee = userRowsByAccountKey.get(seed.accountId);
    if (!assignee) continue;
    const [existingAssign] = await db
      .select()
      .from(workAssignments)
      .where(
        and(
          eq(workAssignments.organizationId, orgA.id),
          eq(workAssignments.assigneeUserId, assignee.id),
          eq(workAssignments.rolePackId, seed.rolePackId),
          eq(workAssignments.status, "active"),
        ),
      )
      .limit(1);
    if (!existingAssign) {
      await db.insert(workAssignments).values({
        organizationId: orgA.id,
        assigneeUserId: assignee.id,
        issuerUserId: uPrin.id,
        academicYearId: SCHOOL_A.years[0]!.id,
        academicTermId: SCHOOL_A.years[0]!.terms[0]!.id,
        rolePackId: seed.rolePackId,
        title: `تكليف ${seed.rolePackId}`,
        scopeJson: null,
        decisionRef: seed.decisionRef,
        startsAt: new Date("2026-08-20T00:00:00Z"),
        endsAt: new Date("2027-06-30T23:59:59Z"),
        status: "active",
      });
    }
  }

  const [existingFailedJob] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(eq(auditLogs.resourceType, "failed_job"), eq(auditLogs.resourceId, "job-fail-1")))
    .limit(1);
  if (!existingFailedJob) {
    await db.insert(auditLogs).values({
      actorUserId: uTch1.id,
      action: "render_job_failed",
      resourceType: "failed_job",
      resourceId: "job-fail-1",
      metadata: {
        stage: "worker_render_pipeline",
        errorCode: "RENDER_FRAME_TIMEOUT",
        error: `Render timeout for ${SCHOOL_A.name} student STU-01 while exporting document`,
      },
    });
  }

  return userRowsByAccountKey;
}

export async function startOpaqueServer(options: OpaqueServerOptions = {}): Promise<OpaqueServerHandle> {
  if (process.env.NODE_ENV !== "production") {
    if (process.env.SERS_COMMERCE_SANDBOX === undefined) {
      process.env.SERS_COMMERCE_SANDBOX = "1";
    }
    if (!process.env.SERS_COMMERCE_WEBHOOK_SECRET) {
      process.env.SERS_COMMERCE_WEBHOOK_SECRET = OPAQUE_COMMERCE_WEBHOOK_SECRET;
    }
  }
  const mode: OpaqueServerMode =
    options.mode ?? (process.env.SERS_E2E_SERVER_MODE === "mysql" ? "mysql" : "local");

  if (mode === "local") {
    const baseUrlRef = { value: "" };
    const local = createLocalServerApp(options, baseUrlRef);
    const server = local.app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const addr = server.address();
    assert(addr && typeof addr !== "string", "Expected ephemeral TCP address");
    baseUrlRef.value = `http://127.0.0.1:${addr.port}`;

    return {
      mode: "local",
      baseUrl: baseUrlRef.value,
      cookieName: OPAQUE_SESSION_COOKIE,
      cookieForAccount: (accountId: string) => `${OPAQUE_SESSION_COOKIE}=${encodeURIComponent(accountId)}`,
      setReadyOverride: local.setReadyOverride,
      injectTrpcErrorOnce: local.injectTrpcErrorOnce,
      close: async () => {
        server.closeAllConnections?.();
        await new Promise<void>(done => server.close(() => done()));
        await closePdfRendererBrowser().catch(() => undefined);
      },
    };
  }

  // MySQL mode: enforce disposable local MySQL contract strictly
  assertDisposableMySQL();
  const guard = await mysql.createConnection(process.env.DATABASE_URL!);
  try {
    const [rows] = await guard.query("SELECT DATABASE() AS name, VERSION() AS version");
    const identity = (rows as Array<{ name: string; version: string }>)[0];
    assert.equal(identity?.name, "sers_test", "Refusing non-test MySQL database");
    assert.match(identity?.version ?? "", /^8\.4\./, "Expected MySQL 8.4.x disposable instance");
  } finally {
    await guard.end();
  }

  const userRows = options.seedMysqlAccounts === false ? new Map<string, any>() : await seedSyntheticMysqlUniverse();

  const app: Express = express();
  let readyOverride: boolean | null = null;
  const onceErrorInjections = new Map<string, { statusCode: number; message: string }>();

  const authenticate = async (req: Request) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const raw = cookies.get(OPAQUE_SESSION_COOKIE) ?? options.defaultAccountId ?? null;
    if (!raw || raw === "U-ANON" || raw === "anonymous") return null;
    const cached = userRows.get(raw);
    if (cached) return cached;
    const account = SYNTHETIC_ACCOUNTS[raw];
    if (!account) return null;
    const { getDb } = await import("../../../server/db");
    const { users, auditLogs } = await import("../../../drizzle/schema");
    const { eq } = await import("drizzle-orm");
    const db = await getDb();
    if (!db) return null;
    const [row] = await db.select().from(users).where(eq(users.openId, account.openId)).limit(1);
    if (row) userRows.set(raw, row);
    return row ?? null;
  };

  registerHttpSecurity(app, { proxies: "" });
  app.use((req, res, next) => {
    if (readyOverride === false && req.path === "/readyz") {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({ status: "unavailable", reason: "worker_heartbeat_stale" });
      return;
    }
    next();
  });
  registerRuntimeObservability(app);
  registerEvidenceHttpRoutes(app, { authenticate });
  registerPrivateOutputRoutes(app, authenticate);

  app.use(express.json({ limit: "16mb" }));
  app.use("/api/trpc", (req, res, next) => {
    const rawPath = decodeURIComponent(req.path.replace(/^\/+/, ""));
    const paths = rawPath ? rawPath.split(",") : [];
    const matched = new Map<number, ReturnType<typeof trpcErrorEnvelope>>();
    for (const [idx, procPath] of paths.entries()) {
      const injected = onceErrorInjections.get(procPath);
      if (injected) {
        onceErrorInjections.delete(procPath);
        matched.set(idx, trpcErrorEnvelope(procPath, "INTERNAL_SERVER_ERROR", injected.message, injected.statusCode));
      }
    }
    if (matched.size === 0) {
      next();
      return;
    }
    const batched = req.query.batch === "1" || paths.length > 1;
    if (!batched) {
      const env = matched.values().next().value!;
      res.status(env.status).json(env.payload);
      return;
    }
    if (matched.size === paths.length) {
      res.status(200).json(paths.map((_, idx) => matched.get(idx)!.payload));
      return;
    }

    const chunks: Buffer[] = [];
    const origWriteHead = res.writeHead.bind(res);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    (res as any).writeHead = (_statusCode: number, statusMessage?: any, headers?: any) => {
      const hdrs = typeof statusMessage === "object" && statusMessage !== null ? statusMessage : headers;
      if (hdrs && typeof hdrs === "object") {
        for (const [k, v] of Object.entries(hdrs)) {
          if (k.toLowerCase() !== "content-length" && v !== undefined) {
            res.setHeader(k, v as any);
          }
        }
      }
      return res;
    };
    (res as any).write = (chunk: any, encoding?: any, cb?: any) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8"));
      }
      if (typeof encoding === "function") encoding();
      else if (typeof cb === "function") cb();
      return true;
    };
    (res as any).end = (chunk?: any, encoding?: any, cb?: any) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8"));
      }
      let outBuf: Buffer;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (Array.isArray(parsed)) {
          const nextArr = parsed.map((item, idx) => (matched.has(idx) ? matched.get(idx)!.payload : item));
          outBuf = Buffer.from(JSON.stringify(nextArr), "utf8");
        } else {
          const first = matched.values().next().value!;
          outBuf = Buffer.from(JSON.stringify(first.payload), "utf8");
        }
      } catch {
        const fallback = paths.map((_, idx) =>
          matched.get(idx)?.payload ?? trpcErrorEnvelope(paths[idx]!, "INTERNAL_SERVER_ERROR", "Injected batch error", 500).payload,
        );
        outBuf = Buffer.from(JSON.stringify(fallback), "utf8");
      }
      (res as any).writeHead = origWriteHead;
      (res as any).write = origWrite;
      (res as any).end = origEnd;
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Length", String(outBuf.byteLength));
      return origEnd(outBuf, typeof encoding === "function" ? encoding : cb);
    };
    next();
  });
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext: async ({ req, res }) => ({
        req,
        res,
        user: await authenticate(req),
      }),
    }),
  );

  app.post("/api/export-pdf", async (req, res) => {
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      const html = assertSafeExportHtml(req.body?.html);
      const pdfBuffer = await renderHtmlToPdf(html, {
        format: "A4",
        printBackground: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
        embedOnlyFonts: true,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Cache-Control", "no-store");
      res.send(pdfBuffer);
    } catch (err: any) {
      const status = err?.httpStatus ?? err?.statusCode ?? 500;
      res.status(status).json({ error: err?.message ?? "PDF generation failed" });
    }
  });

  app.post("/api/export-docx", async (req, res) => {
    const user = await authenticate(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      const { data, html: rawHtml, imageBase64, width, height } = req.body ?? {};
      let docxBuffer: Buffer;
      if (rawHtml) {
        const html = assertSafeExportHtml(rawHtml);
        const { renderHtmlToDocxPuppeteer } = await import("../../../server/pdf-renderer");
        docxBuffer = await renderHtmlToDocxPuppeteer(html);
      } else if (imageBase64) {
        const { renderImageToDocx, validateDocxImageInput } = await import("../../../server/docx-renderer");
        validateDocxImageInput(imageBase64, width, height);
        docxBuffer = await renderImageToDocx(imageBase64, width, height);
      } else if (data) {
        const { renderStructuredDocx, validateStructuredDocxData } = await import("../../../server/docx-renderer");
        const validated = validateStructuredDocxData(data);
        docxBuffer = await renderStructuredDocx(validated);
      } else {
        res.status(400).json({ error: "Missing data, imageBase64, or html content" });
        return;
      }
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Cache-Control", "no-store");
      res.send(docxBuffer);
    } catch (err: any) {
      const status = err?.httpStatus ?? err?.statusCode ?? 500;
      res.status(status).json({ error: err?.message ?? "DOCX generation failed" });
    }
  });

  const distDir = path.resolve(options.distDir ?? "dist/public");
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const addr = server.address();
  assert(addr && typeof addr !== "string", "Expected ephemeral TCP address");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    mode: "mysql",
    baseUrl,
    cookieName: OPAQUE_SESSION_COOKIE,
    cookieForAccount: (accountId: string) => `${OPAQUE_SESSION_COOKIE}=${encodeURIComponent(accountId)}`,
    setReadyOverride: (ready: boolean | null) => {
      readyOverride = ready;
    },
    injectTrpcErrorOnce: (procedurePath: string, statusCode: number, message = "Injected synthetic error") => {
      onceErrorInjections.set(procedurePath, { statusCode, message });
    },
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>(done => server.close(() => done()));
      await closePdfRendererBrowser().catch(() => undefined);
      const { closeDbPool } = await import("../../../server/db");
      await closeDbPool().catch(() => undefined);
    },
  };
}

export async function trpcCall<T = unknown>(
  baseUrl: string,
  procPath: string,
  input?: unknown,
  options: TrpcCallOptions = {},
): Promise<TrpcCallResult<T>> {
  const method = options.method ?? "POST";
  const url = new URL(`/api/trpc/${procPath}`, baseUrl);
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  if (options.cookie) {
    headers.cookie = options.cookie;
  }

  let body: string | undefined;
  if (method === "GET") {
    if (input !== undefined) {
      url.searchParams.set("input", JSON.stringify(superjson.serialize(input)));
    }
  } else {
    headers["content-type"] = "application/json";
    headers.origin = new URL(baseUrl).origin;
    body = JSON.stringify(superjson.serialize(input ?? null));
  }

  const response = await fetch(url, { method, headers, body });
  const text = await response.text();
  let rawBody: unknown = text;
  try {
    rawBody = text ? JSON.parse(text) : undefined;
  } catch {
    // Preserve raw text when response is non-JSON.
  }

  const envelope = Array.isArray(rawBody) ? rawBody[0] : rawBody;
  let data: T | undefined;
  let error: TrpcCallResult<T>["error"];

  if (envelope && typeof envelope === "object") {
    const rec = envelope as Record<string, any>;
    if (rec.result && "data" in rec.result) {
      try {
        data = superjson.deserialize(rec.result.data) as T;
      } catch {
        data = rec.result.data as T;
      }
    }
    if (rec.error) {
      let errObj = rec.error;
      try {
        if ("json" in errObj) errObj = superjson.deserialize(errObj);
      } catch {
        // Keep raw error object.
      }
      error = {
        code: errObj?.data?.code,
        message: errObj?.message,
        httpStatus: errObj?.data?.httpStatus ?? response.status,
        raw: rec.error,
      };
    }
  }

  return {
    status: response.status,
    ok: response.ok && !error,
    data,
    error,
    rawBody,
    headers: response.headers,
  };
}

export async function httpCall(baseUrl: string, targetPath: string, init: RequestInit = {}): Promise<HttpCallResult> {
  const url = new URL(targetPath, baseUrl);
  const response = await fetch(url, init);
  const bodyBuffer = Buffer.from(await response.arrayBuffer());
  const bodyText = bodyBuffer.toString("utf8");
  return {
    status: response.status,
    ok: response.ok,
    headers: response.headers,
    bodyBuffer,
    bodyText,
    json: <T = unknown>() => {
      try {
        return JSON.parse(bodyText) as T;
      } catch {
        return undefined;
      }
    },
  };
}

export async function probeTargetProcedure(
  baseUrl: string,
  procPath: string,
  input?: unknown,
  cookie?: string,
  method: "AUTO" | "GET" | "POST" = "AUTO",
): Promise<TargetProcedureProbeResult> {
  const firstMethod: "GET" | "POST" = method === "GET" ? "GET" : "POST";
  let res = await trpcCall(baseUrl, procPath, input, { method: firstMethod, cookie });

  if (method === "AUTO" && (res.status === 405 || res.error?.code === "METHOD_NOT_SUPPORTED")) {
    res = await trpcCall(baseUrl, procPath, input, { method: "GET", cookie });
  }

  const isMissingProcedure =
    res.status === 404 &&
    (!res.error ||
      (typeof res.error?.message === "string" && res.error.message.includes("No procedure found on path")));

  const localUnimplemented =
    res.status === 501 ||
    res.error?.code === "NOT_IMPLEMENTED" ||
    (typeof res.error?.message === "string" && res.error.message.includes("LOCAL_HARNESS_UNIMPLEMENTED"));

  const serverError = res.status >= 500 && !localUnimplemented;

  if (serverError) {
    throw new assert.AssertionError({
      message: `Target procedure "${procPath}" crashed with HTTP ${res.status}: ${res.error?.message ?? "Internal Server Error"}`,
    });
  }

  return {
    exists: !isMissingProcedure && !localUnimplemented,
    registeredInRouter: !isMissingProcedure,
    localUnimplemented,
    serverError,
    status: res.status,
    code: res.error?.code,
    body: res.rawBody,
    data: res.data,
  };
}

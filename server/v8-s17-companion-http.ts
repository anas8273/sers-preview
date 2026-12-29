/**
 * SERS v8.3-S17 — Browser Companion Bridge HTTP Router (`/api/companion/*`)
 *
 * 7 Authenticated Bearer-Token Endpoints (Zero Cookies / Zero Portal Credentials):
 * 1. GET  /api/companion/status
 * 2. GET  /api/companion/selector-pack
 * 3. POST /api/companion/evidence-capture   (6 MB JSON limit, scope: evidence_capture)
 * 4. POST /api/companion/kpi-sync           (256 KB JSON limit, scope: kpi_sync)
 * 5. POST /api/companion/hadori-sync        (256 KB JSON limit, scope: hadori_waiting)
 * 6. POST /api/companion/prefill-audit      (256 KB JSON limit, scope: assisted_prefill)
 * 7. POST /api/companion/canary-alert       (256 KB JSON limit, any active Companion token)
 */

import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { z } from "zod";
import {
  COMPANION_POLICY_SUMMARY,
  COMPANION_PORTALS,
  findForbiddenCredentialKeys,
  scanPayloadForUnredactedSaudiPii,
  type CompanionDeviceTokenDto,
  type CompanionPortal,
  type CompanionScope,
} from "../shared/v8-s17-companion-contracts";
import type { CompanionDeviceTokenRow } from "../drizzle/v8-s17-companion";
import { ENV } from "./_core/env";
import { boundedJsonBodyParser } from "./_core/http-body-admission";
import {
  authenticateCompanionBearerToken,
  CompanionHttpError,
  getActiveSelectorPack,
  recordCompanionCanaryAlert,
  recordCompanionEvidenceCapture,
  recordCompanionHadoriSync,
  recordCompanionKpiSync,
  recordCompanionPrefillAudit,
  rejectCompanionPiiPayload,
  tokenHasScope,
} from "./v8-s17-companion-db";

const COMPANION_STANDARD_JSON_LIMIT_BYTES = 256 * 1024;
const COMPANION_EVIDENCE_JSON_LIMIT_BYTES = 6 * 1024 * 1024;

type CompanionAuthedRequest = Request & {
  companionTokenRow?: CompanionDeviceTokenRow;
  companionTokenDto?: CompanionDeviceTokenDto;
};

const portalSchema = z.enum(COMPANION_PORTALS);

const evidenceCaptureSchema = z.object({
  portal: portalSchema,
  idempotencyKey: z.string().trim().min(4).max(128),
  titleAr: z.string().trim().min(2).max(255),
  imageDataUrl: z.string().min(32),
  piiRedactedConfirmed: z.literal(true),
  piiRedactedCount: z.number().int().min(0).max(10_000).optional(),
  schoolMinistryCode: z.string().trim().max(32).nullable().optional(),
  standardKeys: z.array(z.string().trim().min(2).max(128)).max(5).optional(),
  notesAr: z.string().trim().max(500).optional(),
});

const kpiSyncSchema = z.object({
  portal: portalSchema,
  idempotencyKey: z.string().trim().min(4).max(128),
  schoolMinistryCode: z.string().trim().max(32).nullable().optional(),
  periodLabelAr: z.string().trim().max(80).optional(),
  metrics: z
    .record(
      z.string().min(1).max(64),
      z.union([z.number(), z.string().max(120), z.boolean()]),
    )
    .refine(obj => Object.keys(obj).length > 0 && Object.keys(obj).length <= 64, {
      message: "يجب تضمين مؤشر واحد على الأقل وبحد أقصى 64 مؤشراً.",
    }),
  itemCount: z.number().int().min(0).max(100_000).optional(),
  piiRedactedCount: z.number().int().min(0).max(100_000).optional(),
  summaryAr: z.string().trim().max(255).optional(),
});

const maskedStaffAbsenceSchema = z.object({
  staffRef: z.string().trim().min(3).max(24),
  status: z.enum(["absent", "late", "excused_permission"]),
  lateMinutes: z.number().int().min(0).max(480).optional(),
  permissionRef: z.string().trim().max(48).nullable().optional(),
});

const hadoriSyncSchema = z.object({
  portal: z.enum(["hadori", "faris"]).optional(),
  idempotencyKey: z.string().trim().min(4).max(128),
  schoolMinistryCode: z.string().trim().max(32).nullable().optional(),
  dateIso: z.string().trim().max(32).optional(),
  absentCount: z.number().int().min(0).max(5_000),
  lateCount: z.number().int().min(0).max(5_000),
  approvedPermissionsCount: z.number().int().min(0).max(5_000),
  waitingSlotsSuggested: z.number().int().min(0).max(5_000),
  maskedStaffRefs: z.array(maskedStaffAbsenceSchema).max(250).optional(),
  piiRedactedCount: z.number().int().min(0).max(100_000).optional(),
  summaryAr: z.string().trim().max(255).optional(),
});

const prefillAuditSchema = z.object({
  portal: portalSchema,
  idempotencyKey: z.string().trim().min(4).max(128),
  schoolMinistryCode: z.string().trim().max(32).nullable().optional(),
  neverAutoClickSave: z.literal(true),
  humanConfirmed: z.literal(true),
  matchedCount: z.number().int().min(0).max(10_000),
  unmatchedCount: z.number().int().min(0).max(10_000),
  blankCellsSkipped: z.number().int().min(0).max(10_000),
  maxScoreMismatchCount: z.number().int().min(0).max(10_000).optional(),
  summaryAr: z.string().trim().max(255).optional(),
});

const canaryAlertSchema = z.object({
  portal: portalSchema,
  idempotencyKey: z.string().trim().min(4).max(128),
  selectorPackVersion: z.string().trim().min(1).max(32),
  canaryScore: z.number().min(0).max(1),
  failedAnchors: z.array(z.string().trim().min(1).max(80)).max(20),
  schoolMinistryCode: z.string().trim().max(32).nullable().optional(),
  pagePath: z.string().trim().max(120).optional(),
  summaryAr: z.string().trim().max(255).optional(),
});

// ─── Origin & Security Middleware ───────────────────────────────────────────

function isAllowedCompanionOrigin(originHeader: string): boolean {
  const trimmed = originHeader.trim();
  if (
    trimmed.startsWith("chrome-extension://") ||
    trimmed.startsWith("extension://") ||
    trimmed.startsWith("moz-extension://") ||
    trimmed.startsWith("safari-web-extension://")
  ) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    const canonicalAppOrigin = ENV.appPublicOrigin
      ? new URL(ENV.appPublicOrigin).origin
      : null;
    if (canonicalAppOrigin && parsed.origin === canonicalAppOrigin) {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === "https:" &&
      (host === "sers.sa" || host.endsWith(".sers.sa") || host === "sers.edu.sa" || host.endsWith(".sers.edu.sa"))
    ) {
      return true;
    }
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (host === "localhost" || host === "127.0.0.1" || host === "::1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function companionSecurityAndCorsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'",
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.vary("Origin");
  res.vary("Authorization");

  const origin =
    typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
  if (origin.length > 0) {
    if (!isAllowedCompanionOrigin(origin)) {
      res.status(403).json({
        ok: false,
        error: "FORBIDDEN_ORIGIN",
        message: "المصدر غير مصرح له بالوصول إلى واجهة جسر سيرس المرافق.",
      });
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-Idempotency-Key, X-Sers-Companion-Version",
    );
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  next();
}

// ─── Zero-Credential Firewall Middleware ────────────────────────────────────

function rejectForbiddenCredentialFieldsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const offendingBodyKeys = findForbiddenCredentialKeys(req.body);
  const offendingQueryKeys = findForbiddenCredentialKeys(req.query);
  const offendingKeys = Array.from(
    new Set([...offendingBodyKeys, ...offendingQueryKeys]),
  );

  if (offendingKeys.length > 0) {
    res.status(400).json({
      ok: false,
      error: "FORBIDDEN_CREDENTIAL_FIELDS",
      message:
        "يُمنع منعاً باتاً إرسال كلمات المرور أو رموز التحقق أو ملفات الجلسة إلى جسر سيرس المرافق.",
      offendingKeys,
    });
    return;
  }
  next();
}

// ─── Bearer Token & Scope Middleware ────────────────────────────────────────

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function requireCompanionAuth(requiredScope?: CompanionScope): RequestHandler {
  return async (
    req: CompanionAuthedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const rawToken = extractBearerToken(req);
      if (!rawToken) {
        res.status(401).json({
          ok: false,
          error: "TOKEN_MISSING",
          message: "رمز الربط (Bearer token) مطلوب للوصول إلى واجهة الجسر المرافق.",
        });
        return;
      }

      const auth = await authenticateCompanionBearerToken(rawToken);
      if (!auth.ok) {
        const messageByReason: Readonly<Record<typeof auth.reason, string>> = {
          missing_or_malformed: "صيغة رمز الربط غير صالحة.",
          not_found: "رمز الربط غير صالح.",
          revoked: "تم إلغاء رمز الربط هذا ولا يمكن استخدامه.",
          expired: "انتهت صلاحية رمز الربط. يرجى إصدار رمز جديد من حسابك.",
          org_membership_inactive:
            "عضوية المؤسسة المرتبطة بهذا الرمز غير نشطة.",
        };
        res.status(401).json({
          ok: false,
          error: `TOKEN_${auth.reason.toUpperCase()}`,
          message: messageByReason[auth.reason],
        });
        return;
      }

      if (requiredScope && !tokenHasScope(auth.dto, requiredScope)) {
        res.status(403).json({
          ok: false,
          error: "INSUFFICIENT_SCOPE",
          requiredScope,
          message: `رمز الربط لا يملك الصلاحية المطلوبة (${requiredScope}).`,
        });
        return;
      }

      req.companionTokenRow = auth.row;
      req.companionTokenDto = auth.dto;
      next();
    } catch (error) {
      handleCompanionHttpError(res, error);
    }
  };
}

function extractRawPortalOrFallback(
  body: unknown,
  fallback: CompanionPortal = "noor",
): CompanionPortal {
  if (body && typeof body === "object" && "portal" in body) {
    const candidate = (body as { portal?: unknown }).portal;
    if (
      typeof candidate === "string" &&
      (COMPANION_PORTALS as readonly string[]).includes(candidate)
    ) {
      return candidate as CompanionPortal;
    }
  }
  return fallback;
}

function extractRawIdempotencyKeyOrFallback(body: unknown): string {
  if (body && typeof body === "object" && "idempotencyKey" in body) {
    const candidate = (body as { idempotencyKey?: unknown }).idempotencyKey;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim().slice(0, 128);
    }
  }
  return `raw-${Date.now()}`;
}

function extractRawSchoolCode(body: unknown): string | null {
  if (body && typeof body === "object" && "schoolMinistryCode" in body) {
    const candidate = (body as { schoolMinistryCode?: unknown })
      .schoolMinistryCode;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim().slice(0, 32);
    }
  }
  return null;
}

function handleCompanionHttpError(res: Response, error: unknown): void {
  if (res.headersSent) return;
  if (error instanceof CompanionHttpError) {
    res.status(error.statusCode).json({
      ok: false,
      error: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({
      ok: false,
      error: "VALIDATION_ERROR",
      message: "بيانات الطلب غير مكتملة أو غير صالحة.",
      issues: error.issues.map(issue => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }
  res.status(500).json({
    ok: false,
    error: "COMPANION_INTERNAL_ERROR",
    message: "حدث خطأ داخلي أثناء معالجة طلب الجسر المرافق.",
  });
}

// ─── Router Factory ─────────────────────────────────────────────────────────

export function createCompanionHttpRouter(): express.Router {
  const router = express.Router();
  const standardJsonParser = boundedJsonBodyParser(
    COMPANION_STANDARD_JSON_LIMIT_BYTES,
  );
  const evidenceJsonParser = boundedJsonBodyParser(
    COMPANION_EVIDENCE_JSON_LIMIT_BYTES,
  );

  router.use(companionSecurityAndCorsMiddleware);

  // 1. GET /api/companion/status
  router.get(
    "/status",
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth(),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        const pack = await getActiveSelectorPack();
        res.status(200).json({
          ok: true,
          token: req.companionTokenDto,
          selectorPackVersion: pack.version,
          serverTimeIso: new Date().toISOString(),
          policy: COMPANION_POLICY_SUMMARY,
        });
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 2. GET /api/companion/selector-pack
  router.get(
    "/selector-pack",
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth(),
    async (_req: CompanionAuthedRequest, res: Response) => {
      try {
        const selectorPack = await getActiveSelectorPack();
        res.status(200).json({
          ok: true,
          selectorPack,
        });
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 3. POST /api/companion/evidence-capture (6 MB JSON body limit)
  router.post(
    "/evidence-capture",
    evidenceJsonParser,
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth("evidence_capture"),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        if (
          !req.body ||
          typeof req.body !== "object" ||
          (req.body as { piiRedactedConfirmed?: unknown })
            .piiRedactedConfirmed !== true
        ) {
          throw new CompanionHttpError(
            400,
            "PII_REDACTION_CONFIRMATION_REQUIRED",
            "يجب تأكيد طمس البيانات الشخصية محلياً (piiRedactedConfirmed: true) قبل إرسال الشاهد.",
          );
        }
        const parsed = evidenceCaptureSchema.parse(req.body);
        const result = await recordCompanionEvidenceCapture({
          token: req.companionTokenRow!,
          input: parsed,
        });
        res.status(200).json(result);
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 4. POST /api/companion/kpi-sync (256 KB limit + Saudi PII Firewall -> 422)
  router.post(
    "/kpi-sync",
    standardJsonParser,
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth("kpi_sync"),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        // Pre-Zod raw PII scan so unknown PII keys (e.g. `studentName`, `اسم الطالب`) are caught & logged before Zod strips them
        const rawPiiScan = scanPayloadForUnredactedSaudiPii(req.body);
        if (rawPiiScan.detected) {
          await rejectCompanionPiiPayload({
            token: req.companionTokenRow!,
            portal: extractRawPortalOrFallback(req.body, "noor"),
            actionKind: "kpi_sync",
            idempotencyKey: extractRawIdempotencyKeyOrFallback(req.body),
            schoolMinistryCode: extractRawSchoolCode(req.body),
            reasons: rawPiiScan.reasons,
            detectedCount: rawPiiScan.count,
          });
        }
        const parsed = kpiSyncSchema.parse(req.body);
        const result = await recordCompanionKpiSync({
          token: req.companionTokenRow!,
          input: parsed,
        });
        res.status(200).json(result);
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 5. POST /api/companion/hadori-sync (256 KB limit, scope: hadori_waiting)
  router.post(
    "/hadori-sync",
    standardJsonParser,
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth("hadori_waiting"),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        const rawPiiScan = scanPayloadForUnredactedSaudiPii(req.body);
        if (rawPiiScan.detected) {
          const rawPortal = extractRawPortalOrFallback(req.body, "hadori");
          await rejectCompanionPiiPayload({
            token: req.companionTokenRow!,
            portal: rawPortal === "faris" ? "faris" : "hadori",
            actionKind: "hadori_attendance",
            idempotencyKey: extractRawIdempotencyKeyOrFallback(req.body),
            schoolMinistryCode: extractRawSchoolCode(req.body),
            reasons: rawPiiScan.reasons,
            detectedCount: rawPiiScan.count,
          });
        }
        const parsed = hadoriSyncSchema.parse(req.body);
        const result = await recordCompanionHadoriSync({
          token: req.companionTokenRow!,
          input: parsed,
        });
        res.status(200).json(result);
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 6. POST /api/companion/prefill-audit (256 KB limit, scope: assisted_prefill)
  router.post(
    "/prefill-audit",
    standardJsonParser,
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth("assisted_prefill"),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        if (
          !req.body ||
          typeof req.body !== "object" ||
          (req.body as { neverAutoClickSave?: unknown }).neverAutoClickSave !==
            true ||
          (req.body as { humanConfirmed?: unknown }).humanConfirmed !== true
        ) {
          throw new CompanionHttpError(
            400,
            "ASSISTED_PREFILL_SAFETY_VIOLATION",
            "يتطلب توثيق التعبئة المساعدة تأكيد neverAutoClickSave: true و humanConfirmed: true بشكل إلزامي.",
          );
        }
        const rawPiiScan = scanPayloadForUnredactedSaudiPii(req.body);
        if (rawPiiScan.detected) {
          await rejectCompanionPiiPayload({
            token: req.companionTokenRow!,
            portal: extractRawPortalOrFallback(req.body, "noor"),
            actionKind: "assisted_prefill_audit",
            idempotencyKey: extractRawIdempotencyKeyOrFallback(req.body),
            schoolMinistryCode: extractRawSchoolCode(req.body),
            reasons: rawPiiScan.reasons,
            detectedCount: rawPiiScan.count,
          });
        }
        const parsed = prefillAuditSchema.parse(req.body);
        const result = await recordCompanionPrefillAudit({
          token: req.companionTokenRow!,
          input: parsed,
        });
        res.status(200).json(result);
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  // 7. POST /api/companion/canary-alert (256 KB limit, any active Companion token)
  router.post(
    "/canary-alert",
    standardJsonParser,
    rejectForbiddenCredentialFieldsMiddleware,
    requireCompanionAuth(),
    async (req: CompanionAuthedRequest, res: Response) => {
      try {
        const rawPiiScan = scanPayloadForUnredactedSaudiPii(req.body);
        if (rawPiiScan.detected) {
          await rejectCompanionPiiPayload({
            token: req.companionTokenRow!,
            portal: extractRawPortalOrFallback(req.body, "noor"),
            actionKind: "canary_telemetry",
            idempotencyKey: extractRawIdempotencyKeyOrFallback(req.body),
            schoolMinistryCode: extractRawSchoolCode(req.body),
            reasons: rawPiiScan.reasons,
            detectedCount: rawPiiScan.count,
          });
        }
        const parsed = canaryAlertSchema.parse(req.body);
        const result = await recordCompanionCanaryAlert({
          token: req.companionTokenRow!,
          input: parsed,
        });
        res.status(200).json(result);
      } catch (error) {
        handleCompanionHttpError(res, error);
      }
    },
  );

  return router;
}

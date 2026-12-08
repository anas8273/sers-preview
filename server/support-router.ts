import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { organizations } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import { uploadIntents } from "../drizzle/upload-intents";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { sanitizeStudentPiiText } from "./share-grant-db";

const FAILED_JOB_ACTIONS = [
  "worker_job_failed",
  "render_job_failed",
  "upload_job_failed",
  "job_failed",
] as const;

const SENSITIVE_PATTERNS: RegExp[] = [
  /(?:Set-Cookie|Cookie)\s*:\s*[^\r\n|]+/gi,
  /(?:mysql|mysqls|postgres|postgresql|redis|rediss|mongodb|mongodb\+srv):\/\/[^\s"'`|<>]+/gi,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(?:sk|pk)_(?:live|test)_[0-9A-Za-z_-]{8,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|github_pat)_[0-9A-Za-z_]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bSTU-\d+\b/gi,
  /\bOFOQ-\d+\b/gi,
  /\bKG-\d+\b/gi,
  /\bSP-\d+\b/gi,
  /\bEI-\d+\b/gi,
  /\b[12]\d{9}\b/g,
  /\b(?:\+?\d[\d\s\-]{7,}\d)\b/g,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
];

export function redactSupportOutput(raw: string, schoolNames: string[] = []): string {
  let out = sanitizeStudentPiiText(raw).sanitized;
  for (const rx of SENSITIVE_PATTERNS) {
    out = out.replace(rx, "[معلومات محجوبة]");
  }
  for (const name of schoolNames) {
    const clean = name.trim();
    if (clean.length >= 2) {
      out = out.split(clean).join("[مدرسة محجوبة]");
    }
  }
  return out;
}

export async function inspectFailedJobForAdmin(
  actor: { id: number; role?: string | null },
  input: { jobId: string },
) {
  if (actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "يتطلب فحص وظائف الدعم الفني صلاحية مدير المنصة (admin)",
    });
  }

  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة",
    });
  }

  const orgs = await db.select({ name: organizations.name }).from(organizations);
  const schoolNames: string[] = [];
  for (const o of orgs) {
    if (o.name) schoolNames.push(o.name);
  }

  const [intent] = await db
    .select()
    .from(uploadIntents)
    .where(
      and(
        or(eq(uploadIntents.id, input.jobId), eq(uploadIntents.objectKey, input.jobId)),
        inArray(uploadIntents.state, ["rejected", "quarantined", "expired"]),
      ),
    )
    .limit(1);

  const [auditRow] = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.resourceId, input.jobId),
        or(
          eq(auditLogs.resourceType, "failed_job"),
          inArray(auditLogs.action, [...FAILED_JOB_ACTIONS]),
        ),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(1);

  if (!intent && !auditRow) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "لم يُعثر على سجل فشل للمهمة المطلوبة",
    });
  }

  let status: "failed" | "quarantined" | "rejected";
  let stage: string;
  let errorCode: string;
  let technicalError: string;
  let timestamp: string;

  if (intent) {
    status = intent.state === "quarantined" ? "quarantined" : intent.state === "rejected" ? "rejected" : "failed";
    stage = "upload_verification_scan";
    errorCode = intent.errorCode ?? `UPLOAD_${intent.state.toUpperCase()}`;
    technicalError = `Upload pipeline state=${intent.state} code=${errorCode}`;
    timestamp = (intent.updatedAt ?? intent.createdAt).toISOString();
  } else {
    const meta =
      auditRow!.metadata && typeof auditRow!.metadata === "object"
        ? (auditRow!.metadata as Record<string, unknown>)
        : {};
    const metaStatus = typeof meta.status === "string" ? meta.status : undefined;
    status =
      metaStatus === "quarantined" || metaStatus === "rejected" || metaStatus === "failed"
        ? metaStatus
        : "failed";
    stage = typeof meta.stage === "string" && meta.stage.trim() ? meta.stage.trim() : auditRow!.resourceType;
    errorCode =
      typeof meta.errorCode === "string" && meta.errorCode.trim()
        ? meta.errorCode.trim()
        : auditRow!.action;
    technicalError =
      typeof meta.error === "string" && meta.error.trim()
        ? meta.error.trim()
        : typeof meta.technicalError === "string" && meta.technicalError.trim()
          ? meta.technicalError.trim()
          : `${auditRow!.resourceType}:${auditRow!.action}`;
    timestamp = auditRow!.createdAt.toISOString();
  }

  return {
    jobId: input.jobId,
    status,
    stage: redactSupportOutput(stage, schoolNames),
    errorCode: redactSupportOutput(errorCode, schoolNames),
    technicalError: redactSupportOutput(technicalError, schoolNames),
    timestamp,
    redacted: true as const,
  };
}

export const supportRouter = router({
  inspectFailedJob: protectedProcedure
    .input(z.object({ jobId: z.string().trim().min(1).max(128) }).strict())
    .query(({ ctx, input }) => inspectFailedJobForAdmin(ctx.user, input)),
});

export type SupportRouter = typeof supportRouter;

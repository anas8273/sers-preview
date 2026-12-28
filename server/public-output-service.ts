import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { memberships, organizations, outputs, reviews, workItems, workVersions } from "../drizzle/domain-core";
import { surveyPolls, surveyResponses } from "../drizzle/school-modules";
import { getDb } from "./db";
import { verifyProtectedOutputPassword } from "./output-password";
import { projectReportDocument, type ReportProjectionAsset } from "../shared/report-projection";
import { reportInstitution } from "../shared/report-appearance";
import type { ModuleRecordFrozenSnapshot } from "../shared/school-modules-contracts";
import { coerceDiagPairSnapshot } from "../shared/m7a-diagnostics-contracts";
import { sanitizeReportSchoolLogo } from "./work-version-report-assets";
import {
  computeWorkVersionDigest,
  redactReportSnapshotForRecipient,
  stripPromotionalLinksAndSalesQr,
} from "./work-version-report-renderer";
import {
  formatScanStatusAr,
  formatVerificationStatusAr,
  formatWorkAssetRoleAr,
  normalizeWorkAssetRole,
  type AssetScanStatus,
  type AssetVerificationStatus,
} from "../shared/evidence-readiness";

export class PublicOutputNotFoundError extends Error {
  constructor() {
    super("Public output is unavailable");
    this.name = "PublicOutputNotFoundError";
  }
}

export class PublicOutputPasswordRequiredError extends Error {
  constructor() {
    super("Protected output password is required");
    this.name = "PublicOutputPasswordRequiredError";
  }
}

export class PublicOutputPasswordInvalidError extends Error {
  constructor() {
    super("Protected output password is invalid");
    this.name = "PublicOutputPasswordInvalidError";
  }
}

export class ShareTokenCollisionError extends Error {
  constructor(message = "لا يمكن إعادة استخدام رمز أو رابط مشاركة واحد عبر مستندات مختلفة") {
    super(message);
    this.name = "ShareTokenCollisionError";
  }
}

/**
 * R74-R06: Resolves the configured HTTPS verification base origin (`SERS_PUBLIC_VERIFICATION_ORIGIN`
 * or `APP_PUBLIC_ORIGIN`) for authorized test hosts, explicitly reporting when running on a
 * loopback-only local environment so field 2nd-device checks are documented honestly.
 */
export function resolveVerificationBaseOrigin(
  overrideOrigin?: string | null,
): { origin: string; isAuthorizedExternalHttps: boolean; loopbackOnlyBoundary: boolean } {
  const candidates = [
    overrideOrigin,
    process.env.SERS_PUBLIC_VERIFICATION_ORIGIN,
    process.env.APP_PUBLIC_ORIGIN,
  ];
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase();
      const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
      if (parsed.protocol === "https:" && !isLoopback && !host.endsWith(".local")) {
        return {
          origin: parsed.origin,
          isAuthorizedExternalHttps: true,
          loopbackOnlyBoundary: false,
        };
      }
      if (parsed.protocol === "https:" && isLoopback) {
        return {
          origin: parsed.origin,
          isAuthorizedExternalHttps: false,
          loopbackOnlyBoundary: true,
        };
      }
    } catch {
      continue;
    }
  }
  return {
    origin: "https://127.0.0.1:3122",
    isAuthorizedExternalHttps: false,
    loopbackOnlyBoundary: true,
  };
}

/**
 * R74-R06: Redacts live `/output/<token>` bearer tokens from log strings and diagnostic samples,
 * replacing them with deterministic SHA-256 prefixes so audit trails remain verifiable without leaking live tokens.
 */
export function redactVerificationTokensFromLog(rawText: string): string {
  return String(rawText ?? "").replace(
    /(\/output\/)([A-Za-z0-9_-]{16,128})/g,
    (_m, prefix: string, token: string) => {
      const digest = createHash("sha256").update(token, "utf8").digest("hex").slice(0, 12);
      return `${prefix}[REDACTED_SHA256:${digest}]`;
    },
  );
}

/**
 * Verifies that a set of independent exported documents carry distinct share URLs / tokens
 * and returns ONLY SHA-256 digests (never raw bearer tokens) for auditability (A21/V13/F09/B5).
 */
export function assertDistinctDocumentShareReferences(
  docs: Array<{ documentId: string; shareUrl: string }>,
): Array<{ documentId: string; urlDigestSha256: string }> {
  const seen = new Map<string, string>();
  const digests: Array<{ documentId: string; urlDigestSha256: string }> = [];
  for (const doc of docs) {
    let parsed: URL;
    try {
      parsed = new URL(doc.shareUrl.trim());
    } catch {
      throw new ShareTokenCollisionError(`رابط المشاركة غير صالح للمستند (${doc.documentId})`);
    }
    if (parsed.protocol !== "https:" || !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(parsed.pathname)) {
      throw new ShareTokenCollisionError(`رابط المشاركة خارج النطاق المعتمد للمستند (${doc.documentId})`);
    }
    const normalized = parsed.href;
    const digest = createHash("sha256").update(normalized, "utf8").digest("hex");
    const existingDoc = seen.get(digest);
    if (existingDoc && existingDoc !== doc.documentId) {
      throw new ShareTokenCollisionError(
        `تطابق غير مسموح لرابط المشاركة بين المستندين (${existingDoc}) و(${doc.documentId})`,
      );
    }
    seen.set(digest, doc.documentId);
    digests.push({ documentId: doc.documentId, urlDigestSha256: digest });
  }
  return digests;
}

type ReportAssetSnapshot = ReportProjectionAsset & {
  title?: string;
  kind?: string;
  role?: string;
  caption?: string | null;
};

type ReportSnapshot = {
  kind?: string;
  work?: { title?: string };
  reportDraft?: {
    templateId?: string;
    fields?: Record<string, unknown>;
    reportIdentity?: unknown;
    evidenceAssetIds?: unknown[];
    updatedAt?: string;
  };
  assets?: ReportAssetSnapshot[];
  capturedAt?: string;
};

export function projectModuleRecordSnapshot(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const snapshot = value as Partial<ModuleRecordFrozenSnapshot>;
  if (snapshot.kind !== "module_record" || !snapshot.work) {
    return undefined;
  }

  const fields: Array<{ key: string; label: string; type: "text" | "textarea" | "number" | "date" | "select" | "list"; value: string | number | string[] }> = [];
  if (snapshot.denominatorSummary) {
    fields.push({
      key: "denominatorSummary",
      label: snapshot.denominatorSummary.label,
      type: "text",
      value: `${snapshot.denominatorSummary.badge}${snapshot.denominatorSummary.percent !== null ? ` (${snapshot.denominatorSummary.percent}%)` : ""}`,
    });
  }
  for (let i = 0; i < (snapshot.sections ?? []).length; i++) {
    const sec = snapshot.sections![i]!;
    const lines = [...(sec.paragraphs ?? []), ...(sec.items ?? [])];
    if (lines.length > 0) {
      fields.push({
        key: `section_${i}`,
        label: sec.title,
        type: "textarea",
        value: lines.join("\n"),
      });
    }
  }
  for (let i = 0; i < (snapshot.tables ?? []).length; i++) {
    const tbl = snapshot.tables![i]!;
    const lines = tbl.rows.map(r => tbl.headers.map((h, idx) => `${h}: ${r[idx] ?? "—"}`).join(" · "));
    if (lines.length > 0) {
      fields.push({
        key: `table_${i}`,
        label: tbl.title,
        type: "list",
        value: lines,
      });
    }
  }

  const rawInstitution = reportInstitution(snapshot.reportIdentity);
  let sanitizedSchoolLogo = "";
  if (rawInstitution.schoolLogo) {
    try {
      sanitizedSchoolLogo = sanitizeReportSchoolLogo(rawInstitution.schoolLogo).bytes.toString("base64");
    } catch {
      sanitizedSchoolLogo = "";
    }
  }
  const institutionVisible = Boolean(
    rawInstitution.schoolName
    || rawInstitution.ministryLogo
    || sanitizedSchoolLogo
    || rawInstitution.signers.length > 0,
  );
  const institution = institutionVisible
    ? {
        schoolName: rawInstitution.schoolName,
        ministryLogo: rawInstitution.ministryLogo,
        ...(sanitizedSchoolLogo ? { schoolLogo: sanitizedSchoolLogo } : {}),
        signers: rawInstitution.signers,
        visible: true as const,
      }
    : undefined;

  return {
    title: typeof snapshot.work.title === "string" && snapshot.work.title.trim()
      ? snapshot.work.title.trim()
      : snapshot.moduleTitleAr || "سجل مدرسي",
    schemaVersion: 2 as const,
    templateLabel: snapshot.moduleTitleAr || snapshot.moduleCode || "سجل مدرسي",
    capturedAt: typeof snapshot.capturedAt === "string" ? snapshot.capturedAt : undefined,
    fields,
    evidence: [],
    ...(institution ? { institution } : {}),
  };
}

function parseMaybeJsonSnapshot(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function projectReportSnapshot(value: unknown) {
  const parsed = parseMaybeJsonSnapshot(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const rawSnapshot = parsed as ReportSnapshot & {
    reissueMetadata?: {
      predecessorRevoked?: boolean;
      predecessorVersionNumber?: number;
      reasonAr?: string;
    };
  };
  if (rawSnapshot.kind === "module_record") {
    return projectModuleRecordSnapshot(parsed);
  }
  const coercedDiagPair = coerceDiagPairSnapshot(parsed);
  if (coercedDiagPair) {
    return projectModuleRecordSnapshot(coercedDiagPair);
  }
  // Always apply recipient redaction before exposing through public output routes (V10).
  const snapshot = redactReportSnapshotForRecipient(rawSnapshot) as ReportSnapshot & {
    reissueMetadata?: {
      predecessorRevoked?: boolean;
      predecessorVersionNumber?: number;
      reasonAr?: string;
    };
  };
  if (snapshot.kind !== "report" || !snapshot.work || !snapshot.reportDraft) {
    return undefined;
  }

  let model;
  try {
    model = projectReportDocument({ reportDraft: snapshot.reportDraft, assets: snapshot.assets });
  } catch {
    // A malformed historical snapshot is not exposed through a public token.
    return undefined;
  }

  const selectedOrder = Array.isArray(snapshot.reportDraft.evidenceAssetIds)
    ? snapshot.reportDraft.evidenceAssetIds.filter((id): id is number => Number.isInteger(id) && Number(id) > 0)
    : [];
  const snapshotAssetById = new Map(
    (Array.isArray(snapshot.assets) ? snapshot.assets : [])
      .filter((asset): asset is ReportAssetSnapshot & { id: number } => Boolean(asset && typeof asset.id === "number"))
      .map(asset => [asset.id, asset]),
  );
  const seenSnapshotAssetIds = new Set<number>();
  const evidence = selectedOrder
    .filter(id => {
      if (seenSnapshotAssetIds.has(id)) return false;
      seenSnapshotAssetIds.add(id);
      return snapshotAssetById.has(id);
    })
    .map(id => snapshotAssetById.get(id)!)
    .map(asset => {
      const normalizedRole = normalizeWorkAssetRole(asset.role);
      const scanStatus: AssetScanStatus =
        asset.scanStatus ?? (asset.kind === "file" ? "pending" : "not_applicable");
      const verificationStatus: AssetVerificationStatus =
        asset.verificationStatus ?? "pending_review";
      const verifiedByName =
        typeof asset.verifiedByName === "string" && asset.verifiedByName.trim()
          ? asset.verifiedByName.trim()
          : undefined;
      const verifiedAt =
        typeof asset.verifiedAt === "string" && asset.verifiedAt.trim()
          ? asset.verifiedAt.trim()
          : undefined;
      const observedAt =
        typeof asset.observedAt === "string" && asset.observedAt.trim()
          ? asset.observedAt.trim()
          : undefined;
      const verificationNote =
        typeof asset.verificationNote === "string" && asset.verificationNote.trim()
          ? asset.verificationNote.trim()
          : undefined;
      return {
        title: typeof asset.title === "string" && asset.title.trim() ? asset.title.trim() : "شاهد",
        kind: typeof asset.kind === "string" ? asset.kind : "asset",
        role: normalizedRole,
        roleLabel: formatWorkAssetRoleAr(normalizedRole),
        caption: typeof asset.caption === "string" && asset.caption.trim() ? asset.caption.trim() : undefined,
        observedAt,
        scanStatus,
        scanStatusLabel: formatScanStatusAr(scanStatus, asset.kind),
        verificationStatus,
        verificationStatusLabel: formatVerificationStatusAr(verificationStatus, verifiedByName),
        verifiedByName,
        verifiedAt,
        verificationNote,
      };
    });

  const rawInstitution = model.identity;
  let sanitizedSchoolLogo = "";
  if (rawInstitution.schoolLogo) {
    try {
      sanitizedSchoolLogo = sanitizeReportSchoolLogo(rawInstitution.schoolLogo).bytes.toString("base64");
    } catch {
      sanitizedSchoolLogo = "";
    }
  }
  const institutionVisible = Boolean(
    rawInstitution.schoolName
    || rawInstitution.ministryLogo
    || sanitizedSchoolLogo
    || rawInstitution.signers.length > 0,
  );
  const institution = institutionVisible
    ? {
        schoolName: rawInstitution.schoolName,
        ministryLogo: rawInstitution.ministryLogo,
        ...(sanitizedSchoolLogo ? { schoolLogo: sanitizedSchoolLogo } : {}),
        signers: rawInstitution.signers,
        visible: true as const,
      }
    : undefined;

  return {
    title: typeof snapshot.work.title === "string" && snapshot.work.title.trim()
      ? snapshot.work.title.trim()
      : "تقرير",
    schemaVersion: model.schemaVersion,
    templateLabel: model.template.label,
    capturedAt: typeof snapshot.capturedAt === "string"
      ? snapshot.capturedAt
      : typeof snapshot.reportDraft.updatedAt === "string"
        ? snapshot.reportDraft.updatedAt
        : undefined,
    fields: model.fields.map(field => ({ key: field.key, label: field.label, type: field.type, value: field.value })),
    evidence,
    ...(institution ? { institution } : {}),
  };
}

type PortfolioSnapshot = {
  kind?: string;
  work?: { title?: string };
  portfolioDraft?: {
    introduction?: string;
    entries?: Array<{
      id?: string;
      sectionTitle?: string;
      kind?: string;
      refId?: number;
      note?: string;
    }>;
    updatedAt?: string;
  };
  resolvedReferences?: Array<{
    id?: string;
    sectionTitle?: string;
    kind?: string;
    title?: string;
    note?: string;
    status?: string;
    assetKind?: string;
  }>;
  capturedAt?: string;
};

/**
 * Projects a frozen portfolio WorkVersion snapshot for selective read sharing (`ShareGrant`).
 * Strictly filters items to `selectedItemIds` when provided and strips all internal identifiers,
 * contact details, and unselected portfolio entries.
 */
export function projectPortfolioSnapshot(
  value: unknown,
  selectedItemIds?: readonly string[] | null,
) {
  if (!value || typeof value !== "object") return undefined;
  const snapshot = value as PortfolioSnapshot;
  if (snapshot.kind !== "portfolio" || !snapshot.work || !snapshot.portfolioDraft) {
    return undefined;
  }

  const filterSet =
    Array.isArray(selectedItemIds) && selectedItemIds.length > 0
      ? new Set(selectedItemIds)
      : null;

  const sourceRefs = Array.isArray(snapshot.resolvedReferences)
    ? snapshot.resolvedReferences
    : Array.isArray(snapshot.portfolioDraft.entries)
      ? snapshot.portfolioDraft.entries.map(e => ({
          id: e.id,
          sectionTitle: e.sectionTitle,
          kind: e.kind,
          title: e.sectionTitle,
          note: e.note,
        }))
      : [];

  const items = sourceRefs
    .filter(item => {
      if (!item || typeof item !== "object") return false;
      if (!filterSet) return true;
      return typeof item.id === "string" && filterSet.has(item.id);
    })
    .map(item => ({
      id: typeof item.id === "string" ? item.id : "",
      sectionTitle:
        typeof item.sectionTitle === "string" && item.sectionTitle.trim()
          ? item.sectionTitle.trim()
          : "قسم",
      kind: item.kind === "work" ? ("work" as const) : ("asset" as const),
      title:
        typeof item.title === "string" && item.title.trim()
          ? item.title.trim()
          : "بند ملف إنجاز",
      note:
        typeof item.note === "string" && item.note.trim()
          ? stripPromotionalLinksAndSalesQr(item.note).trim() || undefined
          : undefined,
    }));

  if (filterSet && items.length === 0) {
    return undefined;
  }

  const rawIntroduction =
    typeof snapshot.portfolioDraft.introduction === "string"
      ? stripPromotionalLinksAndSalesQr(snapshot.portfolioDraft.introduction).trim()
      : "";

  return {
    kind: "portfolio" as const,
    title:
      typeof snapshot.work.title === "string" && snapshot.work.title.trim()
        ? snapshot.work.title.trim()
        : "ملف إنجاز",
    selective: Boolean(filterSet),
    // P1-03 FIX: Always preserve the portfolio introduction (personal profile, certificates,
    // achievements, goals, reflection) even when selectedItemIds filters specific evidence items.
    introduction: rawIntroduction || undefined,
    items,
    capturedAt:
      typeof snapshot.capturedAt === "string"
        ? snapshot.capturedAt
        : typeof snapshot.portfolioDraft.updatedAt === "string"
          ? snapshot.portfolioDraft.updatedAt
          : undefined,
  };
}

export async function resolvePublicOutput(token: string, password?: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [row] = await db
    .select({ output: outputs, version: workVersions, work: workItems })
    .from(outputs)
    .innerJoin(workVersions, eq(outputs.workVersionId, workVersions.id))
    .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
    .where(and(eq(outputs.token, token), isNull(workItems.deletedAt)))
    .limit(1);

  if (!row) throw new PublicOutputNotFoundError();
  if (row.output.type !== "link" && row.output.type !== "qr") throw new PublicOutputNotFoundError();
  if (row.output.visibility !== "public" && row.output.visibility !== "protected") {
    throw new PublicOutputNotFoundError();
  }
  if (row.output.revokedAt) throw new PublicOutputNotFoundError();
  if (row.output.expiresAt && row.output.expiresAt.getTime() <= Date.now()) {
    throw new PublicOutputNotFoundError();
  }

  const [approvedReview] = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.workVersionId, row.version.id), eq(reviews.status, "approved")))
    .limit(1);
  if (!approvedReview) throw new PublicOutputNotFoundError();

  if (row.output.visibility === "protected") {
    if (!password) throw new PublicOutputPasswordRequiredError();
    if (!row.output.passwordHash || !verifyProtectedOutputPassword(password, row.output.passwordHash)) {
      throw new PublicOutputPasswordInvalidError();
    }
  }

  const parsedSnapshot = parseMaybeJsonSnapshot(row.version.snapshot);
  const report = projectReportSnapshot(parsedSnapshot);
  if (!report) throw new PublicOutputNotFoundError();
  const digestFull = computeWorkVersionDigest(parsedSnapshot, row.version.versionNumber);
  const rawMeta =
    parsedSnapshot && typeof parsedSnapshot === "object" && !Array.isArray(parsedSnapshot)
      ? (parsedSnapshot as {
          reissueMetadata?: {
            predecessorRevoked?: boolean;
            predecessorVersionNumber?: number;
            reasonAr?: string;
          };
        }).reissueMetadata
      : undefined;
  const reissueNoticeAr = rawMeta?.predecessorRevoked
    ? `تم إبطال النسخة السابقة${rawMeta.predecessorVersionNumber ? ` (نسخة ${rawMeta.predecessorVersionNumber})` : ""} وإصدار هذه النسخة البديلة المعتمدة.${rawMeta.reasonAr ? ` (${rawMeta.reasonAr})` : ""}`
    : undefined;

  return {
    type: row.output.type,
    visibility: row.output.visibility,
    expiresAt: row.output.expiresAt,
    versionNumber: row.version.versionNumber,
    documentIdentity: {
      outputId: row.output.id,
      workId: row.work.id,
      workType: row.work.type,
      title: row.work.title,
      versionId: row.version.id,
      versionNumber: row.version.versionNumber,
      schoolName: report.institution?.schoolName ?? null,
    },
    integrity: {
      versionId: row.version.id,
      versionNumber: row.version.versionNumber,
      digestShort: digestFull.slice(0, 12).toUpperCase(),
      capturedAt: report.capturedAt ?? null,
      immutableServerCopy: true as const,
      localEditsUncertifiedNoticeAr:
        "يتحقق هذا الرابط ورمز الاستجابة السريعة من النسخة الخادمية الأصلية الثابتة فقط، ولا يصادق على أي تعديلات محلية أُجريت على ملف Word بعد التنزيل.",
      ...(reissueNoticeAr ? { reissueNoticeAr } : {}),
    },
    report,
  };
}

// ============================================================================
// V13 — Independent Per-Criterion / Per-Recipient ShareGrant Engine
// ============================================================================

export interface CriterionShareGrantRecord {
  grantId: string;
  token: string;
  workItemId: number;
  workVersionId: number;
  versionNumber: number;
  criterionId: string;
  recipientLabel: string;
  rationale: string;
  selectedItemIds: string[];
  snapshot: unknown;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface CriterionShareGrantResolvedView {
  grantId: string;
  versionId: number;
  versionNumber: number;
  digestShort: string;
  criterionId: string;
  recipientLabel: string;
  rationale: string;
  immutableServerCopy: true;
  localEditsUncertifiedNoticeAr: string;
  directoryExposed: false;
  privateNotesStripped: true;
  portfolio?: ReturnType<typeof projectPortfolioSnapshot>;
  report?: ReturnType<typeof projectReportSnapshot>;
}

const PRIVATE_SHARE_NOTE_RE =
  /(?:private|internal|secret|answerKey|teacherKey|reviewerNote|reviewerPrivate|comment|footnote|metadata|ownerEmail|ownerPhone|ownerUserId|storageKey|externalUrl)/i;

function scrubPortfolioText(value: unknown, markers: readonly string[]): string {
  if (typeof value !== "string") return "";
  let out = stripPromotionalLinksAndSalesQr(value);
  for (const m of markers) {
    if (m) out = out.split(m).join("");
  }
  return out.trim();
}

function stripPrivatePortfolioFields(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const rawObj = snapshot as Record<string, unknown>;
  if (rawObj.kind === "report") {
    return redactReportSnapshotForRecipient(snapshot);
  }
  const clone = structuredClone(snapshot) as Record<string, unknown>;
  const rawRedaction =
    clone.redaction && typeof clone.redaction === "object"
      ? (clone.redaction as { redactMarkers?: unknown })
      : undefined;
  const markers = Array.isArray(rawRedaction?.redactMarkers)
    ? rawRedaction!.redactMarkers.filter((m): m is string => typeof m === "string" && m.length > 0)
    : [];
  delete clone.redaction;

  for (const key of Object.keys(clone)) {
    if (PRIVATE_SHARE_NOTE_RE.test(key)) delete clone[key];
  }
  if (clone.work && typeof clone.work === "object") {
    const workObj = clone.work as Record<string, unknown>;
    if (typeof workObj.title === "string") {
      workObj.title = scrubPortfolioText(workObj.title, markers);
    }
    for (const key of Object.keys(workObj)) {
      if (PRIVATE_SHARE_NOTE_RE.test(key)) delete workObj[key];
    }
  }
  if (clone.portfolioDraft && typeof clone.portfolioDraft === "object") {
    const draft = clone.portfolioDraft as Record<string, unknown>;
    if (typeof draft.introduction === "string") {
      draft.introduction = scrubPortfolioText(draft.introduction, markers);
    }
    for (const key of Object.keys(draft)) {
      if (PRIVATE_SHARE_NOTE_RE.test(key)) delete draft[key];
    }
    if (Array.isArray(draft.entries)) {
      draft.entries = draft.entries.map((entry: any) => {
        if (!entry || typeof entry !== "object") return entry;
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(entry)) {
          if (PRIVATE_SHARE_NOTE_RE.test(k)) continue;
          clean[k] = typeof v === "string" ? scrubPortfolioText(v, markers) : v;
        }
        return clean;
      });
    }
  }
  if (Array.isArray(clone.resolvedReferences)) {
    clone.resolvedReferences = clone.resolvedReferences
      .filter((ref: any) => ref && ref.isPrivate !== true && ref.excludedFromShare !== true)
      .map((ref: any) => {
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(ref)) {
          if (PRIVATE_SHARE_NOTE_RE.test(k)) continue;
          clean[k] = typeof v === "string" ? scrubPortfolioText(v, markers) : v;
        }
        return clean;
      });
  }
  return clone;
}

/**
 * Resolves a single criterion-scoped share grant independently (V13).
 * - Revoking Grant 1 denies ONLY Grant 1 while keeping Grant 2 working.
 * - Never exposes school-wide directory, private reviewer notes, or unselected items.
 */
export function resolveCriterionShareGrant(
  grant: CriterionShareGrantRecord | undefined,
  nowMs = Date.now(),
): CriterionShareGrantResolvedView {
  if (!grant) throw new PublicOutputNotFoundError();
  if (grant.revokedAt) throw new PublicOutputNotFoundError();
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= nowMs) {
    throw new PublicOutputNotFoundError();
  }

  const sanitizedSnapshot = stripPrivatePortfolioFields(grant.snapshot);
  const digestShort = computeWorkVersionDigest(sanitizedSnapshot, grant.versionNumber)
    .slice(0, 12)
    .toUpperCase();

  const portfolio = projectPortfolioSnapshot(sanitizedSnapshot, grant.selectedItemIds);
  const report = !portfolio ? projectReportSnapshot(sanitizedSnapshot) : undefined;
  if (!portfolio && !report) {
    throw new PublicOutputNotFoundError();
  }

  return {
    grantId: grant.grantId,
    versionId: grant.workVersionId,
    versionNumber: grant.versionNumber,
    digestShort,
    criterionId: grant.criterionId,
    recipientLabel: grant.recipientLabel,
    rationale: grant.rationale,
    immutableServerCopy: true,
    localEditsUncertifiedNoticeAr:
      "يتحقق هذا الرابط ورمز الاستجابة السريعة من النسخة الخادمية الأصلية الثابتة فقط، ولا يصادق على أي تعديلات محلية أُجريت على ملف Word بعد التنزيل.",
    directoryExposed: false,
    privateNotesStripped: true,
    ...(portfolio ? { portfolio } : {}),
    ...(report ? { report } : {}),
  };
}

export class CriterionShareGrantRegistry {
  private readonly grantsByToken = new Map<string, CriterionShareGrantRecord>();

  issue(input: Omit<CriterionShareGrantRecord, "revokedAt">): CriterionShareGrantRecord {
    const existing = this.grantsByToken.get(input.token);
    if (
      existing &&
      (existing.workItemId !== input.workItemId ||
        existing.workVersionId !== input.workVersionId ||
        existing.criterionId !== input.criterionId)
    ) {
      throw new ShareTokenCollisionError();
    }
    const record: CriterionShareGrantRecord = { ...input, revokedAt: null };
    this.grantsByToken.set(record.token, record);
    return record;
  }

  revoke(token: string, revokedAt = new Date().toISOString()): boolean {
    const existing = this.grantsByToken.get(token);
    if (!existing) return false;
    existing.revokedAt = revokedAt;
    return true;
  }

  listByWorkItem(workItemId: number): CriterionShareGrantRecord[] {
    return Array.from(this.grantsByToken.values()).filter(g => g.workItemId === workItemId);
  }

  resolve(token: string, nowMs = Date.now()): CriterionShareGrantResolvedView {
    return resolveCriterionShareGrant(this.grantsByToken.get(token), nowMs);
  }
}

/**
 * Durable file-backed CriterionShareGrantStore (V13 / F09):
 * Persists independent per-criterion share grants atomically across server restarts
 * when running without a dedicated criterion_share_grants table, while preserving exact
 * single-grant revocation semantics (revoking Grant 1 denies ONLY Grant 1).
 */
export class PersistentCriterionShareGrantStore {
  constructor(private readonly filePath: string) {}

  private loadAllSync(): Record<string, CriterionShareGrantRecord> {
    try {
      if (!existsSync(this.filePath)) return {};
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
      return parsed && typeof parsed === "object" ? (parsed as Record<string, CriterionShareGrantRecord>) : {};
    } catch {
      return {};
    }
  }

  private saveAllSync(data: Record<string, CriterionShareGrantRecord>): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  issue(input: Omit<CriterionShareGrantRecord, "revokedAt">): CriterionShareGrantRecord {
    const all = this.loadAllSync();
    const existing = all[input.token];
    if (
      existing &&
      (existing.workItemId !== input.workItemId ||
        existing.workVersionId !== input.workVersionId ||
        existing.criterionId !== input.criterionId)
    ) {
      throw new ShareTokenCollisionError();
    }
    const record: CriterionShareGrantRecord = { ...input, revokedAt: null };
    all[record.token] = record;
    this.saveAllSync(all);
    return record;
  }

  revoke(token: string, revokedAt = new Date().toISOString()): boolean {
    const all = this.loadAllSync();
    const existing = all[token];
    if (!existing) return false;
    existing.revokedAt = revokedAt;
    this.saveAllSync(all);
    return true;
  }

  revokeByGrantId(grantId: string, revokedAt = new Date().toISOString()): boolean {
    const all = this.loadAllSync();
    const entry = Object.values(all).find(g => g.grantId === grantId);
    if (!entry) return false;
    entry.revokedAt = revokedAt;
    this.saveAllSync(all);
    return true;
  }

  listByWorkItem(workItemId: number): CriterionShareGrantRecord[] {
    const all = this.loadAllSync();
    return Object.values(all).filter(g => g.workItemId === workItemId);
  }

  resolve(token: string, nowMs = Date.now()): CriterionShareGrantResolvedView {
    const all = this.loadAllSync();
    return resolveCriterionShareGrant(all[token], nowMs);
  }
}

// ============================================================================
// KS-15 — No-Account Student Exam Access Token (Short Code + Expiry + Attempt Cap + Zero PII)
// ============================================================================

const STUDENT_EXAM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 unambiguous chars (no 0/O/1/I/L)
const STUDENT_EXAM_CODE_RAW_LENGTH = 8;
const MIN_EXAM_TOKEN_TTL_MINUTES = 5;
const MAX_EXAM_TOKEN_TTL_MINUTES = 7 * 24 * 60; // 7 days
const MAX_ATTEMPTS_PER_STUDENT_CAP = 5;
const MAX_TOTAL_ATTEMPTS_CAP = 2000;

const ARABIC_INDIC_DIGITS_MAP: Readonly<Record<string, string>> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

export class StudentExamTokenValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudentExamTokenValidationError";
  }
}

export function normalizeStudentExamCode(rawCode: string): string {
  const converted = String(rawCode ?? "")
    .normalize("NFKC")
    .replace(/[٠-٩۰-۹]/g, ch => ARABIC_INDIC_DIGITS_MAP[ch] ?? ch)
    .toUpperCase()
    .replace(/[\s\-_]+/g, "");
  return converted;
}

export function formatStudentExamCodeFriendly(normalizedCode: string): string {
  const clean = normalizeStudentExamCode(normalizedCode);
  if (clean.length !== STUDENT_EXAM_CODE_RAW_LENGTH) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

function hashOpaqueKey(prefix: string, raw: string): string {
  return createHash("sha256").update(`${prefix}:${raw}`, "utf8").digest("hex");
}

function generateShortFriendlyCode(): string {
  const bytes = randomBytes(STUDENT_EXAM_CODE_RAW_LENGTH);
  let raw = "";
  for (let i = 0; i < STUDENT_EXAM_CODE_RAW_LENGTH; i += 1) {
    raw += STUDENT_EXAM_CODE_ALPHABET[bytes[i]! % STUDENT_EXAM_CODE_ALPHABET.length]!;
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export interface StudentExamAccessRecord {
  codeHash: string;
  codeMasked: string;
  examToken: string;
  examId?: number;
  issuerUserId: number;
  title: string;
  createdAtMs: number;
  expiresAtMs: number;
  maxAttemptsPerStudent: number;
  maxTotalAttempts: number;
  totalAttemptsUsed: number;
  attemptsByStudentHash: Map<string, number>;
  revokedAtMs: number | null;
}

export interface IssuedStudentExamAccessCode {
  code: string;
  codeMasked: string;
  codeHash: string;
  examToken: string;
  title: string;
  expiresAt: string;
  maxAttemptsPerStudent: number;
  maxTotalAttempts: number;
  noAccountRequired: true;
  studentPiiExposed: false;
}

export interface StudentExamAccessValidationResult {
  valid: boolean;
  reason?:
    | "invalid_format"
    | "not_found"
    | "revoked"
    | "expired"
    | "attempt_cap_reached"
    | "total_cap_reached";
  messageAr: string;
  examToken?: string;
  title?: string;
  codeMasked?: string;
  expiresAt?: string;
  attemptsUsedForStudent?: number;
  remainingAttemptsForStudent?: number;
  maxAttemptsPerStudent?: number;
  noAccountRequired: true;
  studentPiiExposed: false;
}

export class StudentExamTokenAccessError extends Error {
  readonly statusCode = 403 as const;
  readonly code = "FORBIDDEN" as const;

  constructor(message = "لا تملك صلاحية إصدار رمز دخول لاختبار مملوك لمعلم آخر") {
    super(message);
    this.name = "StudentExamTokenAccessError";
  }
}

export class StudentExamAccessTokenStore {
  private readonly recordsByCodeHash = new Map<string, StudentExamAccessRecord>();
  private readonly ownerByExamToken = new Map<string, number>();

  issue(input: {
    examToken: string;
    examId?: number;
    issuerUserId: number;
    isAdmin?: boolean;
    title: string;
    expiresInMinutes?: number;
    maxAttemptsPerStudent?: number;
    maxTotalAttempts?: number;
    nowMs?: number;
  }): IssuedStudentExamAccessCode {
    const examToken = input.examToken.trim();
    if (examToken.length < 12 || examToken.length > 128) {
      throw new StudentExamTokenValidationError("رمز الاختبار المرتبط غير صالح");
    }
    const existingOwner = this.ownerByExamToken.get(examToken);
    if (existingOwner !== undefined && existingOwner !== input.issuerUserId && !input.isAdmin) {
      throw new StudentExamTokenAccessError();
    }
    const title = input.title.trim().slice(0, 200);
    if (!title) {
      throw new StudentExamTokenValidationError("عنوان الاختبار مطلوب لإصدار رمز دخول الطلاب");
    }

    const ttlMinutes = Math.min(
      MAX_EXAM_TOKEN_TTL_MINUTES,
      Math.max(MIN_EXAM_TOKEN_TTL_MINUTES, Math.round(input.expiresInMinutes ?? 120)),
    );
    const maxAttemptsPerStudent = Math.min(
      MAX_ATTEMPTS_PER_STUDENT_CAP,
      Math.max(1, Math.round(input.maxAttemptsPerStudent ?? 1)),
    );
    const maxTotalAttempts = Math.min(
      MAX_TOTAL_ATTEMPTS_CAP,
      Math.max(1, Math.round(input.maxTotalAttempts ?? 200)),
    );

    const nowMs = input.nowMs ?? Date.now();
    const expiresAtMs = nowMs + ttlMinutes * 60_000;

    let code = generateShortFriendlyCode();
    let normalized = normalizeStudentExamCode(code);
    let codeHash = hashOpaqueKey("sers-ks15-code", normalized);
    let guard = 0;
    while (this.recordsByCodeHash.has(codeHash) && guard < 10) {
      code = generateShortFriendlyCode();
      normalized = normalizeStudentExamCode(code);
      codeHash = hashOpaqueKey("sers-ks15-code", normalized);
      guard += 1;
    }

    const codeMasked = `${normalized.slice(0, 4)}-****`;
    const record: StudentExamAccessRecord = {
      codeHash,
      codeMasked,
      examToken,
      examId: input.examId,
      issuerUserId: input.issuerUserId,
      title,
      createdAtMs: nowMs,
      expiresAtMs,
      maxAttemptsPerStudent,
      maxTotalAttempts,
      totalAttemptsUsed: 0,
      attemptsByStudentHash: new Map(),
      revokedAtMs: null,
    };

    this.recordsByCodeHash.set(codeHash, record);
    if (existingOwner === undefined) {
      this.ownerByExamToken.set(examToken, input.issuerUserId);
    }
    return {
      code,
      codeMasked,
      codeHash,
      examToken,
      title,
      expiresAt: new Date(expiresAtMs).toISOString(),
      maxAttemptsPerStudent,
      maxTotalAttempts,
      noAccountRequired: true,
      studentPiiExposed: false,
    };
  }

  validate(input: {
    code: string;
    studentSessionKey?: string;
    nowMs?: number;
  }): StudentExamAccessValidationResult {
    const normalized = normalizeStudentExamCode(input.code);
    if (
      normalized.length !== STUDENT_EXAM_CODE_RAW_LENGTH ||
      !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(normalized)
    ) {
      return {
        valid: false,
        reason: "invalid_format",
        messageAr: "صيغة رمز دخول الاختبار غير صحيحة (مثال: ABCD-2345).",
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }

    const codeHash = hashOpaqueKey("sers-ks15-code", normalized);
    const record = this.recordsByCodeHash.get(codeHash);
    if (!record) {
      return {
        valid: false,
        reason: "not_found",
        messageAr: "رمز دخول الاختبار غير صالح أو غير موجود.",
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }
    if (record.revokedAtMs !== null) {
      return {
        valid: false,
        reason: "revoked",
        messageAr: "تم إيقاف رمز دخول الاختبار من قبل المعلم.",
        codeMasked: record.codeMasked,
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }

    const nowMs = input.nowMs ?? Date.now();
    if (nowMs >= record.expiresAtMs) {
      return {
        valid: false,
        reason: "expired",
        messageAr: "انتهت صلاحية رمز دخول الاختبار.",
        codeMasked: record.codeMasked,
        expiresAt: new Date(record.expiresAtMs).toISOString(),
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }

    if (record.totalAttemptsUsed >= record.maxTotalAttempts) {
      return {
        valid: false,
        reason: "total_cap_reached",
        messageAr: "بلغ رمز الاختبار الحد الأقصى المسموح به للمحاولات.",
        codeMasked: record.codeMasked,
        expiresAt: new Date(record.expiresAtMs).toISOString(),
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }

    const studentHash = input.studentSessionKey?.trim()
      ? hashOpaqueKey(`sers-ks15-student:${codeHash}`, input.studentSessionKey.trim())
      : null;
    const attemptsUsedForStudent = studentHash
      ? (record.attemptsByStudentHash.get(studentHash) ?? 0)
      : 0;

    if (studentHash && attemptsUsedForStudent >= record.maxAttemptsPerStudent) {
      return {
        valid: false,
        reason: "attempt_cap_reached",
        messageAr: "تم استنفاد الحد الأقصى لمحاولات الدخول لهذا الاختبار.",
        codeMasked: record.codeMasked,
        expiresAt: new Date(record.expiresAtMs).toISOString(),
        attemptsUsedForStudent,
        remainingAttemptsForStudent: 0,
        maxAttemptsPerStudent: record.maxAttemptsPerStudent,
        noAccountRequired: true,
        studentPiiExposed: false,
      };
    }

    return {
      valid: true,
      messageAr: "رمز الدخول صالح — يمكنك بدء الاختبار بدون إنشاء حساب.",
      examToken: record.examToken,
      title: record.title,
      codeMasked: record.codeMasked,
      expiresAt: new Date(record.expiresAtMs).toISOString(),
      attemptsUsedForStudent,
      remainingAttemptsForStudent: Math.max(0, record.maxAttemptsPerStudent - attemptsUsedForStudent),
      maxAttemptsPerStudent: record.maxAttemptsPerStudent,
      noAccountRequired: true,
      studentPiiExposed: false,
    };
  }

  consumeAttempt(input: {
    code: string;
    studentSessionKey: string;
    nowMs?: number;
  }): StudentExamAccessValidationResult {
    const cleanKey = input.studentSessionKey.trim();
    if (cleanKey.length < 4) {
      throw new StudentExamTokenValidationError("يلزم رمز جلسة/جهاز مؤقت للطالب بدون بيانات شخصية");
    }
    const validation = this.validate({
      code: input.code,
      studentSessionKey: cleanKey,
      nowMs: input.nowMs,
    });
    if (!validation.valid) return validation;

    const normalized = normalizeStudentExamCode(input.code);
    const codeHash = hashOpaqueKey("sers-ks15-code", normalized);
    const record = this.recordsByCodeHash.get(codeHash)!;
    const studentHash = hashOpaqueKey(`sers-ks15-student:${codeHash}`, cleanKey);
    const nextStudentAttempts = (record.attemptsByStudentHash.get(studentHash) ?? 0) + 1;

    record.attemptsByStudentHash.set(studentHash, nextStudentAttempts);
    record.totalAttemptsUsed += 1;

    return {
      valid: true,
      messageAr: "تم تسجيل محاولة الدخول بنجاح بدون حساب طالب.",
      examToken: record.examToken,
      title: record.title,
      codeMasked: record.codeMasked,
      expiresAt: new Date(record.expiresAtMs).toISOString(),
      attemptsUsedForStudent: nextStudentAttempts,
      remainingAttemptsForStudent: Math.max(0, record.maxAttemptsPerStudent - nextStudentAttempts),
      maxAttemptsPerStudent: record.maxAttemptsPerStudent,
      noAccountRequired: true,
      studentPiiExposed: false,
    };
  }

  revoke(input: { code?: string; codeHash?: string; issuerUserId?: number }): boolean {
    const targetHash = input.codeHash
      ? input.codeHash.trim()
      : input.code
        ? hashOpaqueKey("sers-ks15-code", normalizeStudentExamCode(input.code))
        : "";
    if (!targetHash) return false;
    const record = this.recordsByCodeHash.get(targetHash);
    if (!record) return false;
    if (input.issuerUserId !== undefined && record.issuerUserId !== input.issuerUserId) {
      return false;
    }
    record.revokedAtMs = Date.now();
    return true;
  }
}

export const liveStudentExamTokenStore = new StudentExamAccessTokenStore();

export function generateStudentExamAccessCode(
  input: Parameters<StudentExamAccessTokenStore["issue"]>[0],
  store: StudentExamAccessTokenStore = liveStudentExamTokenStore,
): IssuedStudentExamAccessCode {
  return store.issue(input);
}

export function validateStudentExamAccessCode(
  input: Parameters<StudentExamAccessTokenStore["validate"]>[0],
  store: StudentExamAccessTokenStore = liveStudentExamTokenStore,
): StudentExamAccessValidationResult {
  return store.validate(input);
}

export function consumeStudentExamAttempt(
  input: Parameters<StudentExamAccessTokenStore["consumeAttempt"]>[0],
  store: StudentExamAccessTokenStore = liveStudentExamTokenStore,
): StudentExamAccessValidationResult {
  return store.consumeAttempt(input);
}

// ============================================================================
// LOG-24 / Wave 2 N1 — Public Anonymous Survey Submission Guard (Parents / Students)
// ============================================================================

export class PublicSurveyNotFoundError extends Error {
  constructor(message = "رابط الاستبانة العامة غير صالح أو منتهي الصلاحية") {
    super(message);
    this.name = "PublicSurveyNotFoundError";
  }
}

export class PublicSurveyConflictError extends Error {
  constructor(message = "تم تسجيل استجابتك لهذه الاستبانة مسبقًا") {
    super(message);
    this.name = "PublicSurveyConflictError";
  }
}

export class PublicSurveyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicSurveyValidationError";
  }
}

export class PublicSurveyAccessError extends Error {
  readonly statusCode = 403 as const;
  readonly code = "FORBIDDEN" as const;

  constructor(message = "لا تملك صلاحية إدارة رابط هذه الاستبانة") {
    super(message);
    this.name = "PublicSurveyAccessError";
  }
}

const SURVEY_PII_KEY_RE =
  /(?:email|phone|mobile|nationalId|identity|studentName|parentName|guardianPhone|guardianName|address|ipAddress)/i;

export function sanitizeAnonymousSurveyAnswers(
  answers: Record<string, unknown>,
  isAnonymous: boolean,
): { sanitized: Record<string, unknown>; strippedPiiKeys: string[] } {
  const sanitized: Record<string, unknown> = {};
  const strippedPiiKeys: string[] = [];
  for (const [key, val] of Object.entries(answers ?? {})) {
    if (isAnonymous && SURVEY_PII_KEY_RE.test(key)) {
      strippedPiiKeys.push(key);
      continue;
    }
    if (typeof val === "string") {
      sanitized[key] = stripPromotionalLinksAndSalesQr(val).trim().slice(0, 1000);
    } else if (typeof val === "number" && Number.isFinite(val)) {
      sanitized[key] = val;
    } else if (typeof val === "boolean") {
      sanitized[key] = val;
    } else if (Array.isArray(val)) {
      sanitized[key] = val.slice(0, 20).map(item =>
        typeof item === "string" ? item.trim().slice(0, 200) : item,
      );
    }
  }
  return { sanitized, strippedPiiKeys };
}

export interface PublicSurveyGrantRecord {
  tokenHash: string;
  pollId: number;
  organizationId: number;
  title: string;
  purpose: string | null;
  targetAudience: string | null;
  isAnonymous: boolean;
  status: "draft" | "published_open" | "closed_analyzed" | "archived";
  questions: Array<Record<string, unknown>>;
  createdByUserId: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
  submittedRespondentHashes: Set<string>;
  responseCount: number;
  /** True ONLY when organization membership & survey_polls ownership were verified against MySQL. */
  verifiedInDb: boolean;
}

async function hasActiveSurveyOrgRole(
  userId: number,
  organizationId: number,
  roles: readonly ("owner" | "admin" | "reviewer" | "member")[],
): Promise<{ role: "owner" | "admin" | "reviewer" | "member" } | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        inArray(memberships.role, roles as ("owner" | "admin" | "reviewer" | "member")[]),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  return row ? { role: row.role } : null;
}

export class PublicSurveyTokenStore {
  private readonly grantsByTokenHash = new Map<string, PublicSurveyGrantRecord>();
  private readonly ownerByPollKey = new Map<string, number>();

  issue(input: {
    pollId: number;
    organizationId: number;
    title: string;
    purpose?: string | null;
    targetAudience?: string | null;
    isAnonymous?: boolean;
    status?: PublicSurveyGrantRecord["status"];
    questions?: Array<Record<string, unknown>>;
    createdByUserId: number;
    isAdmin?: boolean;
    verifiedInDb?: boolean;
    expiresInDays?: number;
    token?: string;
    nowMs?: number;
  }): { token: string; tokenHash: string; expiresAt: string; pollId: number } {
    const status = input.status ?? "published_open";
    if (status !== "published_open") {
      throw new PublicSurveyValidationError("يجب نشر الاستبانة بحالة مفتوحة قبل إصدار رابط استجابة عام");
    }
    const pollKey = `${input.organizationId}:${input.pollId}`;
    const priorOwner = this.ownerByPollKey.get(pollKey);
    if (priorOwner !== undefined && priorOwner !== input.createdByUserId && !input.isAdmin && !input.verifiedInDb) {
      throw new PublicSurveyAccessError(
        "لا تملك صلاحية إصدار رابط عام لاستبانة مملوكة لمستخدم أو مدرسة أخرى",
      );
    }

    const token = input.token?.trim() || `surv_${randomBytes(18).toString("base64url")}`;
    const tokenHash = hashOpaqueKey("sers-public-survey", token);
    const days = Math.min(90, Math.max(1, Math.round(input.expiresInDays ?? 14)));
    const nowMs = input.nowMs ?? Date.now();
    const expiresAtMs = nowMs + days * 24 * 60 * 60 * 1000;

    this.grantsByTokenHash.set(tokenHash, {
      tokenHash,
      pollId: input.pollId,
      organizationId: input.organizationId,
      title: input.title.trim().slice(0, 255),
      purpose: input.purpose?.trim().slice(0, 500) ?? null,
      targetAudience: input.targetAudience?.trim().slice(0, 255) ?? null,
      isAnonymous: input.isAnonymous ?? true,
      status,
      questions: Array.isArray(input.questions) ? input.questions.slice(0, 100) : [],
      createdByUserId: input.createdByUserId,
      expiresAtMs,
      revokedAtMs: null,
      submittedRespondentHashes: new Set(),
      responseCount: 0,
      verifiedInDb: Boolean(input.verifiedInDb),
    });
    if (priorOwner === undefined) {
      this.ownerByPollKey.set(pollKey, input.createdByUserId);
    }

    return {
      token,
      tokenHash,
      expiresAt: new Date(expiresAtMs).toISOString(),
      pollId: input.pollId,
    };
  }

  getRecordRaw(token: string): PublicSurveyGrantRecord | undefined {
    const clean = token.trim();
    if (!clean) return undefined;
    return this.grantsByTokenHash.get(hashOpaqueKey("sers-public-survey", clean));
  }

  getActive(token: string, nowMs = Date.now()): PublicSurveyGrantRecord | undefined {
    const record = this.getRecordRaw(token);
    if (!record) return undefined;
    if (record.revokedAtMs !== null) return undefined;
    if (record.status !== "published_open") return undefined;
    if (nowMs >= record.expiresAtMs) return undefined;
    return record;
  }

  revoke(
    token: string,
    actor?: { userId: number; isAdmin?: boolean; allowOrgAdmin?: boolean },
  ): boolean {
    const record = this.getRecordRaw(token);
    if (!record) return false;
    if (actor) {
      const isCreator = record.createdByUserId === actor.userId;
      if (!isCreator && !actor.isAdmin && !actor.allowOrgAdmin) {
        throw new PublicSurveyAccessError(
          "لا تملك صلاحية إيقاف رابط استبانة صادر من مستخدم أو مدرسة أخرى",
        );
      }
    }
    record.revokedAtMs = Date.now();
    return true;
  }
}

export const livePublicSurveyTokenStore = new PublicSurveyTokenStore();

/**
 * Authorized public survey token issuance (Blocker 4):
 * - When DB is connected (and ALWAYS in production): verifies active school membership
 *   in `organizationId` + verifies `survey_polls.id === pollId` belongs to `organizationId`,
 *   is `published_open`, and actor is org owner/admin or poll creator.
 * - Uses authoritative DB poll metadata and sets `verifiedInDb = true` before enabling DB response writes.
 */
export async function issuePublicSurveyTokenAuthorized(
  actorUserId: number,
  actorRole: string | undefined,
  input: {
    pollId: number;
    organizationId: number;
    title: string;
    purpose?: string | null;
    targetAudience?: string | null;
    isAnonymous?: boolean;
    questions?: Array<Record<string, unknown>>;
    expiresInDays?: number;
  },
  store: PublicSurveyTokenStore = livePublicSurveyTokenStore,
) {
  const isAdmin = actorRole === "admin";
  const db = await getDb();

  if (db) {
    const membership = isAdmin
      ? { role: "owner" as const }
      : await hasActiveSurveyOrgRole(actorUserId, input.organizationId, ["owner", "admin", "member"]);
    if (!membership) {
      throw new PublicSurveyAccessError(
        "لا تملك عضوية نشطة مخوّلة في هذه المدرسة لإصدار رابط استبانة عام",
      );
    }

    const [pollRow] = await db
      .select()
      .from(surveyPolls)
      .where(
        and(
          eq(surveyPolls.id, input.pollId),
          eq(surveyPolls.organizationId, input.organizationId),
        ),
      )
      .limit(1);
    if (!pollRow) {
      throw new PublicSurveyNotFoundError("الاستبانة غير موجودة ضمن هذه المدرسة");
    }
    if (
      !isAdmin &&
      membership.role !== "owner" &&
      membership.role !== "admin" &&
      pollRow.creatorUserId !== actorUserId
    ) {
      throw new PublicSurveyAccessError("لا تملك صلاحية إصدار رابط عام لاستبانة أنشأها مستخدم آخر");
    }
    if (pollRow.status !== "published_open") {
      throw new PublicSurveyValidationError("يجب نشر الاستبانة بحالة مفتوحة قبل إصدار رابط استجابة عام");
    }

    return store.issue({
      pollId: pollRow.id,
      organizationId: pollRow.organizationId,
      title: pollRow.title,
      purpose: pollRow.purpose,
      targetAudience: pollRow.targetAudience,
      isAnonymous: pollRow.isAnonymous,
      status: pollRow.status,
      questions: Array.isArray(pollRow.questionsJson) ? pollRow.questionsJson : [],
      createdByUserId: actorUserId,
      isAdmin,
      verifiedInDb: true,
      expiresInDays: input.expiresInDays,
    });
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Database not available");
  }

  // Non-production unit-test fallback (strictly in-memory: verifiedInDb = false so it never mutates MySQL).
  return store.issue({
    pollId: input.pollId,
    organizationId: input.organizationId,
    title: input.title,
    purpose: input.purpose ?? null,
    targetAudience: input.targetAudience ?? null,
    isAnonymous: input.isAnonymous ?? true,
    status: "published_open",
    questions: input.questions ?? [],
    createdByUserId: actorUserId,
    isAdmin,
    verifiedInDb: false,
    expiresInDays: input.expiresInDays,
  });
}

/**
 * Authorized public survey token revocation (Blocker 4):
 * Only the token issuer, an active owner/admin of the survey's school, or a platform admin may revoke.
 */
export async function revokePublicSurveyTokenAuthorized(
  actorUserId: number,
  actorRole: string | undefined,
  token: string,
  store: PublicSurveyTokenStore = livePublicSurveyTokenStore,
): Promise<{ revoked: true }> {
  const record = store.getRecordRaw(token);
  if (!record) {
    throw new PublicSurveyNotFoundError("رابط الاستبانة غير موجود");
  }
  const isAdmin = actorRole === "admin";
  const isCreator = record.createdByUserId === actorUserId;
  const allowOrgAdmin =
    !isCreator && !isAdmin
      ? Boolean(await hasActiveSurveyOrgRole(actorUserId, record.organizationId, ["owner", "admin"]))
      : false;

  const revoked = store.revoke(token, {
    userId: actorUserId,
    isAdmin,
    allowOrgAdmin,
  });
  if (!revoked) {
    throw new PublicSurveyNotFoundError("رابط الاستبانة غير موجود");
  }
  return { revoked: true };
}

export function getPublicSurveyView(
  token: string,
  store: PublicSurveyTokenStore = livePublicSurveyTokenStore,
  nowMs = Date.now(),
) {
  const grant = store.getActive(token, nowMs);
  if (!grant) {
    throw new PublicSurveyNotFoundError();
  }
  return {
    pollId: grant.pollId,
    title: grant.title,
    purpose: grant.purpose,
    targetAudience: grant.targetAudience,
    isAnonymous: grant.isAnonymous,
    questions: grant.questions,
    expiresAt: new Date(grant.expiresAtMs).toISOString(),
    loginRequired: false as const,
  };
}

export async function validateAndRecordPublicSurveySubmission(
  input: {
    token: string;
    respondentNonce: string;
    score?: number;
    answers: Record<string, unknown>;
    nowMs?: number;
  },
  store: PublicSurveyTokenStore = livePublicSurveyTokenStore,
): Promise<{
  accepted: true;
  pollId: number;
  anonymous: boolean;
  loginRequired: false;
  strippedPiiKeys: string[];
  responseCount: number;
}> {
  const grant = store.getActive(input.token, input.nowMs ?? Date.now());
  if (!grant) {
    throw new PublicSurveyNotFoundError();
  }
  const cleanNonce = input.respondentNonce.trim();
  if (cleanNonce.length < 8 || cleanNonce.length > 128) {
    throw new PublicSurveyValidationError("رمز جلسة الاستجابة غير صالح");
  }
  if (
    input.score !== undefined &&
    (!Number.isFinite(input.score) || input.score < 0 || input.score > 100)
  ) {
    throw new PublicSurveyValidationError("درجة التقييم يجب أن تكون بين 0 و100");
  }

  const respondentHash = hashOpaqueKey(`sers-survey-resp:${grant.pollId}`, cleanNonce);
  if (grant.submittedRespondentHashes.has(respondentHash)) {
    throw new PublicSurveyConflictError();
  }

  const { sanitized, strippedPiiKeys } = sanitizeAnonymousSurveyAnswers(
    input.answers,
    grant.isAnonymous,
  );

  // Persist into MySQL `survey_responses` ONLY for DB-verified grants so unverified unit grants never write to MySQL.
  if (grant.verifiedInDb) {
    const db = await getDb();
    if (db) {
      const [pollRow] = await db
        .select({ id: surveyPolls.id, organizationId: surveyPolls.organizationId, status: surveyPolls.status })
        .from(surveyPolls)
        .where(
          and(
            eq(surveyPolls.id, grant.pollId),
            eq(surveyPolls.organizationId, grant.organizationId),
          ),
        )
        .limit(1);
      if (!pollRow || pollRow.status !== "published_open") {
        throw new PublicSurveyNotFoundError("تم إغلاق هذه الاستبانة ولا تقبل استجابات جديدة");
      }
      const [existingResp] = await db
        .select({ id: surveyResponses.id })
        .from(surveyResponses)
        .where(
          and(
            eq(surveyResponses.pollId, pollRow.id),
            eq(surveyResponses.respondentHash, respondentHash),
          ),
        )
        .limit(1);
      if (existingResp) {
        throw new PublicSurveyConflictError();
      }
      await db.insert(surveyResponses).values({
        pollId: pollRow.id,
        organizationId: pollRow.organizationId,
        respondentHash,
        idempotencyKey: `pub:${respondentHash.slice(0, 32)}`,
        score: input.score !== undefined ? Math.round(input.score) : null,
        isComplete: true,
        isDuplicate: false,
        answersJson: sanitized,
      });
    }
  }

  grant.submittedRespondentHashes.add(respondentHash);
  grant.responseCount += 1;

  return {
    accepted: true,
    pollId: grant.pollId,
    anonymous: grant.isAnonymous,
    loginRequired: false,
    strippedPiiKeys,
    responseCount: grant.responseCount,
  };
}


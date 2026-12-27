import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { outputs, reviews, workItems, workVersions } from "../drizzle/domain-core";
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
          ? item.note.trim()
          : undefined,
    }));

  if (filterSet && items.length === 0) {
    return undefined;
  }

  return {
    kind: "portfolio" as const,
    title:
      typeof snapshot.work.title === "string" && snapshot.work.title.trim()
        ? snapshot.work.title.trim()
        : "ملف إنجاز",
    selective: Boolean(filterSet),
    // Never expose full portfolio introduction when sharing only selected items,
    // because introduction may reference private school context or contact info.
    introduction: filterSet
      ? undefined
      : typeof snapshot.portfolioDraft.introduction === "string" && snapshot.portfolioDraft.introduction.trim()
        ? snapshot.portfolioDraft.introduction.trim()
        : undefined,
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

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

export function projectReportSnapshot(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const snapshot = value as ReportSnapshot;
  if (snapshot.kind === "module_record") {
    return projectModuleRecordSnapshot(value);
  }
  const coercedDiagPair = coerceDiagPairSnapshot(value);
  if (coercedDiagPair) {
    return projectModuleRecordSnapshot(coercedDiagPair);
  }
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

  const report = projectReportSnapshot(row.version.snapshot);
  if (!report) throw new PublicOutputNotFoundError();
  return {
    type: row.output.type,
    visibility: row.output.visibility,
    expiresAt: row.output.expiresAt,
    versionNumber: row.version.versionNumber,
    report,
  };
}

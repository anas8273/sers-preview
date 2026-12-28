import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { memberships, organizations, outputs } from "../drizzle/domain-core";
import { certItems } from "../drizzle/school-modules";
import { auditLogs } from "../drizzle/schema";
import { getDb } from "./db";
import {
  renderStandaloneCertificateDocx,
} from "./work-version-docx-renderer";
import {
  renderStandaloneCertificateHtml,
} from "./work-version-report-renderer";

export interface CertificateDraftState {
  certificateId: string;
  certificateNumber: string;
  title: string;
  recipientName: string;
  recipientRole?: string;
  reason: string;
  issuedDate: string;
  authorityName: string;
  authorityTitle: string;
  schoolName: string;
  status: "draft" | "issued";
  versionNumber: number;
  signatureApproved: boolean;
  approvedByName?: string;
  verificationUrl?: string;
  verificationTokenDigest?: string;
  priorSignatureDroppedNoticeAr?: string;
  revokedTokens: string[];
}

export interface CertificateBatchRecipientRow {
  rowNumber: number;
  recipientName: string;
  recipientRole?: string;
  certificateNumber: string;
  reason: string;
  issuedDate: string;
  title?: string;
}

export interface CertificateBatchIssuedItem {
  rowKey: string;
  rowNumber: number;
  recipientName: string;
  certificateNumber: string;
  issuedDate: string;
  reason: string;
  authorityName: string;
  authorityTitle: string;
  verificationUrl: string;
  verificationTokenDigest: string;
  html: string;
  docxBuffer: Buffer;
}

export interface CertificateBatchFailureItem {
  rowKey: string;
  rowNumber: number;
  recipientName: string;
  reasonAr: string;
}

export interface CertificateBatchCheckpoint {
  batchId: string;
  issuedByRowKey: Record<string, Omit<CertificateBatchIssuedItem, "html" | "docxBuffer">>;
  failedRows: CertificateBatchFailureItem[];
  completed: boolean;
}

export class CertificateLifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CertificateLifecycleError";
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeRecipientKey(row: CertificateBatchRecipientRow): string {
  const normName = row.recipientName.normalize("NFKC").replace(/\s+/g, " ").trim();
  const normNum = row.certificateNumber.normalize("NFKC").replace(/\s+/g, " ").trim();
  return sha256Hex(`${normName}||${normNum}`).slice(0, 24);
}

export function buildCertificateSnapshotFromDraft(draft: CertificateDraftState) {
  const lines = [
    `المستفيد: ${draft.recipientName.trim()}${draft.recipientRole?.trim() ? ` (${draft.recipientRole.trim()})` : ""}`,
    draft.reason.trim(),
    `رقم الشهادة: ${draft.certificateNumber.trim()} · تاريخ الإصدار: ${draft.issuedDate.trim()}`,
    `الجهة المصدرة: ${draft.schoolName.trim()} — ${draft.authorityTitle.trim()}: ${draft.authorityName.trim()}`,
  ].filter(Boolean);

  return {
    schemaVersion: 1,
    kind: "module_record" as const,
    moduleCode: "CERT-BATCH",
    moduleTitleAr: draft.title.trim() || "شهادة شكر وتقدير",
    work: {
      id: 1,
      title: `${draft.title.trim() || "شهادة شكر وتقدير"} — ${draft.recipientName.trim()}`,
      ownerType: "organization" as const,
      ownerOrganizationId: 1,
    },
    reportIdentity: {
      version: "1" as const,
      schoolName: draft.schoolName.trim(),
      schoolPrincipal: draft.authorityName.trim(),
    },
    sections: [
      {
        title: draft.title.trim() || "شهادة شكر وتقدير",
        paragraphs: lines,
      },
    ],
    capturedAt: /^\d{4}-\d{2}-\d{2}/.test(draft.issuedDate.trim())
      ? `${draft.issuedDate.trim().slice(0, 10)}T08:00:00Z`
      : "2026-12-24T08:00:00Z",
    ...(draft.status === "issued" && draft.verificationUrl
      ? {
          shareReference: {
            url: draft.verificationUrl,
            label: "رمز التحقق المعتمد للشهادة",
          },
        }
      : {}),
  };
}

/**
 * R74-R07: Exporting a certificate draft produces editable preview/draft artifacts
 * and NEVER converts a draft into an approved/issued certificate (`export != approval`).
 */
export async function exportCertificateDocument(draft: CertificateDraftState): Promise<{
  stateAfterExport: CertificateDraftState;
  certificateStatus: "draft" | "issued";
  html: string;
  docxBuffer: Buffer;
  containsVerificationQr: boolean;
}> {
  const status = draft.status === "issued" && draft.signatureApproved ? "issued" : "draft";
  const snapshot = buildCertificateSnapshotFromDraft({
    ...draft,
    status,
  });
  const html = renderStandaloneCertificateHtml(snapshot, draft.versionNumber, {
    certificateMode: true,
    certificateStatus: status,
  });
  const docxBuffer = await renderStandaloneCertificateDocx(snapshot, draft.versionNumber, {
    certificateMode: true,
    certificateStatus: status,
  });
  return {
    stateAfterExport: { ...draft },
    certificateStatus: status,
    html,
    docxBuffer,
    containsVerificationQr: status === "issued" && Boolean(draft.verificationUrl),
  };
}

/**
 * Explicitly approves & issues a single certificate with authority validation and a unique token.
 */
export function issueSingleCertificate(
  draft: CertificateDraftState,
  options: {
    approverName: string;
    approverHasAuthority: boolean;
    baseOrigin: string;
    token?: string;
  },
): { issued: CertificateDraftState; rawToken: string } {
  if (!options.approverHasAuthority) {
    throw new CertificateLifecycleError("لا يملك هذا الحساب صلاحية اعتماد وإصدار الشهادات الرسمية.");
  }
  if (!draft.recipientName.trim() || !draft.reason.trim() || !draft.certificateNumber.trim() || !draft.issuedDate.trim()) {
    throw new CertificateLifecycleError("يلزم استكمال اسم المستفيد ورقم الشهادة والتاريخ وسبب التكريم قبل الإصدار.");
  }
  const rawToken = options.token ?? `cert_${randomBytes(16).toString("hex")}`;
  const origin = options.baseOrigin.replace(/\/+$/, "");
  const verificationUrl = `${origin}/output/${rawToken}`;
  const issued: CertificateDraftState = {
    ...draft,
    status: "issued",
    signatureApproved: true,
    approvedByName: options.approverName.trim() || draft.authorityName,
    verificationUrl,
    verificationTokenDigest: sha256Hex(rawToken),
    priorSignatureDroppedNoticeAr: undefined,
  };
  return { issued, rawToken };
}

/**
 * R74-R07: Editing ANY substantive field of an already-issued certificate IMMEDIATELY drops
 * the prior signature and revokes its prior verification link until explicitly re-issued.
 */
export function editCertificateAfterIssue(
  current: CertificateDraftState,
  patch: Partial<
    Pick<
      CertificateDraftState,
      | "title"
      | "recipientName"
      | "recipientRole"
      | "reason"
      | "issuedDate"
      | "certificateNumber"
      | "authorityName"
      | "authorityTitle"
      | "schoolName"
    >
  >,
): CertificateDraftState {
  const substantiveChanged = Object.entries(patch).some(([k, v]) => {
    if (v === undefined) return false;
    return String((current as unknown as Record<string, unknown>)[k] ?? "") !== String(v);
  });
  if (!substantiveChanged) return current;

  const wasIssued = current.status === "issued" || current.signatureApproved;
  const revokedTokens = [...current.revokedTokens];
  if (wasIssued && current.verificationTokenDigest) {
    revokedTokens.push(current.verificationTokenDigest);
  }

  return {
    ...current,
    ...patch,
    versionNumber: wasIssued ? current.versionNumber + 1 : current.versionNumber,
    status: "draft",
    signatureApproved: false,
    approvedByName: undefined,
    verificationUrl: undefined,
    verificationTokenDigest: undefined,
    revokedTokens,
    priorSignatureDroppedNoticeAr: wasIssued
      ? "تم تعديل بيانات الشهادة بعد الإصدار — أُسقط التوقيع السابق وأُبطل رمز التحقق السابق تلقائيًا حتى تُعتمد وتُصدر النسخة الجديدة."
      : current.priorSignatureDroppedNoticeAr,
  };
}

/**
 * Validates batch rows for duplicate recipient names (unless explicitly differentiated by distinct
 * certificateNumber + recipientRole), blank required fields, and long Arabic name integrity.
 */
export function validateCertificateBatchRows(rows: ReadonlyArray<CertificateBatchRecipientRow>): {
  valid: boolean;
  duplicateNameWarnings: Array<{ rowNumber: number; recipientName: string; duplicateOfRow: number; distinctByNumberAndRole: boolean }>;
  blockingErrors: Array<{ rowNumber: number; reasonAr: string }>;
} {
  const blockingErrors: Array<{ rowNumber: number; reasonAr: string }> = [];
  const duplicateNameWarnings: Array<{
    rowNumber: number;
    recipientName: string;
    duplicateOfRow: number;
    distinctByNumberAndRole: boolean;
  }> = [];

  const seenCertNumbers = new Map<string, number>();
  const seenNames = new Map<string, { rowNumber: number; role: string; certNumber: string }>();

  for (const row of rows) {
    const name = row.recipientName.normalize("NFKC").replace(/\s+/g, " ").trim();
    const certNum = row.certificateNumber.normalize("NFKC").replace(/\s+/g, " ").trim();
    const role = (row.recipientRole ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
    if (!name) {
      blockingErrors.push({ rowNumber: row.rowNumber, reasonAr: `الصف ${row.rowNumber}: اسم المستفيد مطلوب.` });
      continue;
    }
    if (!certNum) {
      blockingErrors.push({ rowNumber: row.rowNumber, reasonAr: `الصف ${row.rowNumber}: رقم الشهادة مطلوب.` });
    } else if (seenCertNumbers.has(certNum)) {
      blockingErrors.push({
        rowNumber: row.rowNumber,
        reasonAr: `الصف ${row.rowNumber}: رقم الشهادة (${certNum}) مكرر مع الصف ${seenCertNumbers.get(certNum)}.`,
      });
    } else {
      seenCertNumbers.set(certNum, row.rowNumber);
    }
    if (!row.reason.trim()) {
      blockingErrors.push({ rowNumber: row.rowNumber, reasonAr: `الصف ${row.rowNumber}: سبب ومناسبة الشهادة مطلوب.` });
    }
    if (!row.issuedDate.trim()) {
      blockingErrors.push({ rowNumber: row.rowNumber, reasonAr: `الصف ${row.rowNumber}: تاريخ الإصدار مطلوب.` });
    }

    const prev = seenNames.get(name);
    if (prev) {
      const distinctByNumberAndRole = Boolean(certNum && certNum !== prev.certNumber && role && role !== prev.role);
      duplicateNameWarnings.push({
        rowNumber: row.rowNumber,
        recipientName: name,
        duplicateOfRow: prev.rowNumber,
        distinctByNumberAndRole,
      });
      if (!distinctByNumberAndRole) {
        blockingErrors.push({
          rowNumber: row.rowNumber,
          reasonAr: `الصف ${row.rowNumber}: تكرار اسم المستفيد «${name}» مع الصف ${prev.rowNumber} دون تمييز واضح بالصفة ورقم الشهادة.`,
        });
      }
    } else {
      seenNames.set(name, { rowNumber: row.rowNumber, role, certNumber: certNum });
    }
  }

  return {
    valid: blockingErrors.length === 0,
    duplicateNameWarnings,
    blockingErrors,
  };
}

/**
 * R74-R07: Resumable batch certificate issuance with idempotent per-recipient checkpoints.
 * If a recipient fails mid-batch, resuming skips already-issued rows and completes ONLY
 * the remaining/failed rows with ZERO duplicates.
 */
export async function runResumableCertificateBatch(input: {
  batchId: string;
  schoolName: string;
  authorityName: string;
  authorityTitle: string;
  approverHasAuthority: boolean;
  baseOrigin: string;
  rows: ReadonlyArray<CertificateBatchRecipientRow>;
  priorCheckpoint?: CertificateBatchCheckpoint;
  /** Optional fault-injection hook for testing partial failure + resume without duplicates. */
  shouldFailRow?: (row: CertificateBatchRecipientRow) => string | null;
}): Promise<{
  checkpoint: CertificateBatchCheckpoint;
  newlyIssued: CertificateBatchIssuedItem[];
  skippedAlreadyIssuedCount: number;
  failedRows: CertificateBatchFailureItem[];
  totalIssuedInBatch: number;
}> {
  if (!input.approverHasAuthority) {
    throw new CertificateLifecycleError("لا يملك هذا الحساب صلاحية إصدار دفعة شهادات رسمية.");
  }
  const validation = validateCertificateBatchRows(input.rows);
  if (!validation.valid) {
    throw new CertificateLifecycleError(validation.blockingErrors.map(e => e.reasonAr).join(" | "));
  }

  const issuedByRowKey: CertificateBatchCheckpoint["issuedByRowKey"] = {
    ...(input.priorCheckpoint?.issuedByRowKey ?? {}),
  };
  const newlyIssued: CertificateBatchIssuedItem[] = [];
  const failedRows: CertificateBatchFailureItem[] = [];
  let skippedAlreadyIssuedCount = 0;

  for (const row of input.rows) {
    const rowKey = normalizeRecipientKey(row);
    if (issuedByRowKey[rowKey]) {
      skippedAlreadyIssuedCount += 1;
      continue;
    }

    const injectedFailure = input.shouldFailRow?.(row);
    if (injectedFailure) {
      failedRows.push({
        rowKey,
        rowNumber: row.rowNumber,
        recipientName: row.recipientName,
        reasonAr: injectedFailure,
      });
      continue;
    }

    const draft: CertificateDraftState = {
      certificateId: `${input.batchId}-${row.rowNumber}`,
      certificateNumber: row.certificateNumber,
      title: row.title?.trim() || "شهادة شكر وتقدير",
      recipientName: row.recipientName,
      recipientRole: row.recipientRole,
      reason: row.reason,
      issuedDate: row.issuedDate,
      authorityName: input.authorityName,
      authorityTitle: input.authorityTitle,
      schoolName: input.schoolName,
      status: "draft",
      versionNumber: 1,
      signatureApproved: false,
      revokedTokens: [],
    };
    const { issued } = issueSingleCertificate(draft, {
      approverName: input.authorityName,
      approverHasAuthority: true,
      baseOrigin: input.baseOrigin,
    });
    const rendered = await exportCertificateDocument(issued);
    const issuedItem: CertificateBatchIssuedItem = {
      rowKey,
      rowNumber: row.rowNumber,
      recipientName: row.recipientName,
      certificateNumber: row.certificateNumber,
      issuedDate: row.issuedDate,
      reason: row.reason,
      authorityName: input.authorityName,
      authorityTitle: input.authorityTitle,
      verificationUrl: issued.verificationUrl!,
      verificationTokenDigest: issued.verificationTokenDigest!,
      html: rendered.html,
      docxBuffer: rendered.docxBuffer,
    };
    const { html: _h, docxBuffer: _d, ...metaOnly } = issuedItem;
    issuedByRowKey[rowKey] = metaOnly;
    newlyIssued.push(issuedItem);
  }

  const checkpoint: CertificateBatchCheckpoint = {
    batchId: input.batchId,
    issuedByRowKey,
    failedRows,
    completed: failedRows.length === 0 && Object.keys(issuedByRowKey).length === input.rows.length,
  };

  return {
    checkpoint,
    newlyIssued,
    skippedAlreadyIssuedCount,
    failedRows,
    totalIssuedInBatch: Object.keys(issuedByRowKey).length,
  };
}

// ============================================================================
// LOG-22 — Live Certificate Verification, Revocation & Reissue Lifecycle
// ============================================================================

export type CertificateVerificationStatus =
  | "valid"
  | "revoked"
  | "superseded"
  | "expired"
  | "not_found";

export class CertificateAuthorizationError extends Error {
  readonly statusCode = 403 as const;
  readonly code = "FORBIDDEN" as const;

  constructor(message = "لا تملك صلاحية تعديل أو إبطال هذه الشهادة") {
    super(message);
    this.name = "CertificateAuthorizationError";
  }
}

export class CertificateNotFoundError extends Error {
  readonly statusCode = 404 as const;
  readonly code = "NOT_FOUND" as const;

  constructor(message = "لم يتم العثور على الشهادة المطلوبة") {
    super(message);
    this.name = "CertificateNotFoundError";
  }
}

export interface CertificateVerificationRecord {
  certificateId: string;
  certificateNumber: string;
  versionNumber: number;
  title: string;
  recipientName: string;
  recipientRole?: string;
  reason: string;
  issuedDate: string;
  schoolName: string;
  authorityName: string;
  authorityTitle: string;
  approvedByName: string;
  verificationCode12: string;
  tokenDigest: string;
  status: "issued" | "revoked" | "superseded";
  issuedAt: string;
  revokedAt?: string;
  revokedReasonAr?: string;
  supersededByCertificateId?: string;
  supersededByVersionNumber?: number;
  issuerUserId?: number;
  organizationId?: number | null;
  /** Authoritative server-owned draft state so reissue never trusts client-supplied digests/revokedTokens. */
  draftSnapshot?: CertificateDraftState;
}

export interface CertificateVerificationResult {
  valid: boolean;
  status: CertificateVerificationStatus;
  httpStatus: 200 | 404 | 410;
  messageAr: string;
  certificate?: {
    certificateId: string;
    certificateNumber: string;
    versionNumber: number;
    title: string;
    recipientName: string;
    recipientRole?: string;
    reason: string;
    issuedDate: string;
    schoolName: string;
    authorityName: string;
    authorityTitle: string;
    approvedByName: string;
    verificationCode12: string;
    issuedAt: string;
    revokedAt?: string;
    revokedReasonAr?: string;
  };
}

export function generateVerificationCode12(tokenDigestHex: string): string {
  return tokenDigestHex.slice(0, 12).toUpperCase();
}

async function hasActiveOrgAdminAccess(userId: number, organizationId: number): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    const [row] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
          eq(memberships.status, "active"),
          inArray(memberships.role, ["owner", "admin"]),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    return Boolean(row);
  } catch {
    return false;
  }
}

export class CertificateLifecycleRegistry {
  private readonly recordsByDigest = new Map<string, CertificateVerificationRecord>();
  private readonly latestDigestByCertId = new Map<string, string>();
  private readonly digestByCode12 = new Map<string, string>();

  getLatestByCertificateId(certificateId: string): CertificateVerificationRecord | undefined {
    const digest = this.latestDigestByCertId.get(certificateId.trim());
    return digest ? this.recordsByDigest.get(digest) : undefined;
  }

  registerIssued(
    issued: CertificateDraftState,
    rawToken: string,
    issuerUserId?: number,
    options?: { isAdmin?: boolean; organizationId?: number | null },
  ): CertificateVerificationRecord {
    const isAdmin = Boolean(options?.isAdmin);
    const existingLatest = this.getLatestByCertificateId(issued.certificateId);
    if (
      existingLatest &&
      !isAdmin &&
      existingLatest.issuerUserId !== undefined &&
      existingLatest.issuerUserId !== issuerUserId
    ) {
      throw new CertificateAuthorizationError(
        "لا تملك صلاحية استبدال أو إعادة إصدار شهادة صادرة من مستخدم آخر",
      );
    }

    // Validate ownership of EVERY digest in revokedTokens BEFORE mutating any record!
    for (const oldDigest of issued.revokedTokens) {
      const prior = this.recordsByDigest.get(oldDigest);
      if (
        prior &&
        !isAdmin &&
        prior.issuerUserId !== undefined &&
        prior.issuerUserId !== issuerUserId
      ) {
        throw new CertificateAuthorizationError(
          "لا تملك صلاحية إبطال أو استبدال شهادة مملوكة لمصدر آخر",
        );
      }
    }

    const tokenDigest = issued.verificationTokenDigest ?? sha256Hex(rawToken);
    const verificationCode12 = generateVerificationCode12(tokenDigest);
    const record: CertificateVerificationRecord = {
      certificateId: issued.certificateId,
      certificateNumber: issued.certificateNumber,
      versionNumber: issued.versionNumber,
      title: issued.title,
      recipientName: issued.recipientName,
      recipientRole: issued.recipientRole,
      reason: issued.reason,
      issuedDate: issued.issuedDate,
      schoolName: issued.schoolName,
      authorityName: issued.authorityName,
      authorityTitle: issued.authorityTitle,
      approvedByName: issued.approvedByName ?? issued.authorityName,
      verificationCode12,
      tokenDigest,
      status: "issued",
      issuedAt: new Date().toISOString(),
      issuerUserId,
      organizationId: options?.organizationId ?? existingLatest?.organizationId ?? null,
      draftSnapshot: {
        ...issued,
        verificationTokenDigest: tokenDigest,
        revokedTokens: [...issued.revokedTokens],
      },
    };

    for (const oldDigest of issued.revokedTokens) {
      const prior = this.recordsByDigest.get(oldDigest);
      if (prior && prior.status === "issued") {
        prior.status = "superseded";
        prior.revokedAt = new Date().toISOString();
        prior.revokedReasonAr = "تم إبطال هذه النسخة بعد تعديل وإعادة إصدار الشهادة";
        prior.supersededByCertificateId = issued.certificateId;
        prior.supersededByVersionNumber = issued.versionNumber;
      }
    }

    this.recordsByDigest.set(tokenDigest, record);
    this.latestDigestByCertId.set(issued.certificateId, tokenDigest);
    this.digestByCode12.set(verificationCode12, tokenDigest);
    return record;
  }

  getByTokenOrCode(tokenOrCode: string): CertificateVerificationRecord | undefined {
    const trimmed = tokenOrCode.trim();
    if (!trimmed) return undefined;
    const byDigest = this.recordsByDigest.get(sha256Hex(trimmed));
    if (byDigest) return byDigest;
    const upper = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const digestFromCode = this.digestByCode12.get(upper);
    return digestFromCode ? this.recordsByDigest.get(digestFromCode) : undefined;
  }

  findForAction(input: { token?: string; certificateId?: string }): CertificateVerificationRecord | undefined {
    if (input.token) {
      return this.getByTokenOrCode(input.token);
    }
    if (input.certificateId) {
      return this.getLatestByCertificateId(input.certificateId);
    }
    return undefined;
  }

  revoke(input: {
    token?: string;
    certificateId?: string;
    reasonAr?: string;
    asSuperseded?: boolean;
    actorUserId?: number;
    isAdmin?: boolean;
    allowOrgAdmin?: boolean;
  }): CertificateVerificationRecord | undefined {
    const record = this.findForAction(input);
    if (!record) return undefined;

    if (input.actorUserId !== undefined) {
      const isIssuer =
        record.issuerUserId !== undefined && record.issuerUserId === input.actorUserId;
      if (!isIssuer && !input.isAdmin && !input.allowOrgAdmin) {
        throw new CertificateAuthorizationError(
          "لا تملك صلاحية إبطال شهادة صادرة من مستخدم أو مدرسة أخرى",
        );
      }
    }

    if (record.status === "issued") {
      record.status = input.asSuperseded ? "superseded" : "revoked";
      record.revokedAt = new Date().toISOString();
      record.revokedReasonAr =
        input.reasonAr?.trim() ||
        (input.asSuperseded
          ? "تم إبطال هذه الشهادة واستبدالها بنسخة مُعاد إصدارها"
          : "تم إبطال الشهادة من الجهة المصدرة");
    }
    return record;
  }

  verify(tokenOrCode: string): CertificateVerificationResult {
    const record = this.getByTokenOrCode(tokenOrCode);
    if (!record) {
      return {
        valid: false,
        status: "not_found",
        httpStatus: 404,
        messageAr: "رمز التحقق غير موجود أو غير صالح.",
      };
    }
    const safeCert = {
      certificateId: record.certificateId,
      certificateNumber: record.certificateNumber,
      versionNumber: record.versionNumber,
      title: record.title,
      recipientName: record.recipientName,
      recipientRole: record.recipientRole,
      reason: record.reason,
      issuedDate: record.issuedDate,
      schoolName: record.schoolName,
      authorityName: record.authorityName,
      authorityTitle: record.authorityTitle,
      approvedByName: record.approvedByName,
      verificationCode12: record.verificationCode12,
      issuedAt: record.issuedAt,
      revokedAt: record.revokedAt,
      revokedReasonAr: record.revokedReasonAr,
    };
    if (record.status === "superseded") {
      return {
        valid: false,
        status: "superseded",
        httpStatus: 410,
        messageAr:
          "شهادة مُعدَّلة/مُبطلة — تم إبطال هذه النسخة بعد تعديل بياناتها وإصدار نسخة محدثة.",
        certificate: safeCert,
      };
    }
    if (record.status === "revoked") {
      return {
        valid: false,
        status: "revoked",
        httpStatus: 410,
        messageAr: record.revokedReasonAr || "تم إبطال هذه الشهادة ولا تعد صالحة.",
        certificate: safeCert,
      };
    }
    return {
      valid: true,
      status: "valid",
      httpStatus: 200,
      messageAr: "شهادة رسمية معتمدة وسارية.",
      certificate: safeCert,
    };
  }
}

export const liveCertificateRegistry = new CertificateLifecycleRegistry();

export async function verifyCertificateByToken(
  tokenOrCode: string,
  registry: CertificateLifecycleRegistry = liveCertificateRegistry,
): Promise<CertificateVerificationResult> {
  const fromRegistry = registry.verify(tokenOrCode);
  if (fromRegistry.status !== "not_found") {
    return fromRegistry;
  }

  const trimmed = tokenOrCode.trim();
  if (!trimmed) {
    return fromRegistry;
  }

  // Fallback: inspect persisted `cert_items` + `outputs` in MySQL when DB is configured.
  try {
    const db = await getDb();
    if (!db) return fromRegistry;
    const [row] = await db
      .select({
        item: certItems,
        output: outputs,
      })
      .from(certItems)
      .innerJoin(outputs, eq(certItems.outputId, outputs.id))
      .where(eq(certItems.outputToken, trimmed))
      .limit(1);

    if (!row) return fromRegistry;
    const verificationCode12 = generateVerificationCode12(sha256Hex(row.item.outputToken));
    if (row.output.revokedAt) {
      return {
        valid: false,
        status: "revoked",
        httpStatus: 410,
        messageAr: "تم إبطال هذه الشهادة من الجهة المصدرة.",
        certificate: {
          certificateId: `cert-item-${row.item.id}`,
          certificateNumber: String(row.item.id),
          versionNumber: 1,
          title: row.item.certTitle,
          recipientName: row.item.recipientName,
          reason: row.item.certTitle,
          issuedDate: row.item.issuedDate ?? row.item.createdAt.toISOString().slice(0, 10),
          schoolName: "المدرسة المصدرة",
          authorityName: "إدارة المدرسة",
          authorityTitle: "مدير المدرسة",
          approvedByName: "إدارة المدرسة",
          verificationCode12,
          issuedAt: row.item.createdAt.toISOString(),
          revokedAt: row.output.revokedAt.toISOString(),
        },
      };
    }
    if (row.output.expiresAt && row.output.expiresAt.getTime() <= Date.now()) {
      return {
        valid: false,
        status: "expired",
        httpStatus: 410,
        messageAr: "انتهت صلاحية رابط التحقق لهذه الشهادة.",
      };
    }
    return {
      valid: true,
      status: "valid",
      httpStatus: 200,
      messageAr: "شهادة رسمية معتمدة وسارية.",
      certificate: {
        certificateId: `cert-item-${row.item.id}`,
        certificateNumber: String(row.item.id),
        versionNumber: 1,
        title: row.item.certTitle,
        recipientName: row.item.recipientName,
        reason: row.item.certTitle,
        issuedDate: row.item.issuedDate ?? row.item.createdAt.toISOString().slice(0, 10),
        schoolName: "المدرسة المصدرة",
        authorityName: "إدارة المدرسة",
        authorityTitle: "مدير المدرسة",
        approvedByName: "إدارة المدرسة",
        verificationCode12,
        issuedAt: row.item.createdAt.toISOString(),
      },
    };
  } catch {
    return fromRegistry;
  }
}

export async function revokeIssuedCertificate(
  input: {
    token?: string;
    certificateId?: string;
    reasonAr?: string;
    actorUserId: number;
    actorRole?: string;
  },
  registry: CertificateLifecycleRegistry = liveCertificateRegistry,
): Promise<{ revoked: boolean; status: "revoked" | "not_found"; revokedAt: string | null }> {
  const isAdmin = input.actorRole === "admin";
  const existingRecord = registry.findForAction({
    token: input.token,
    certificateId: input.certificateId,
  });

  let allowOrgAdmin = false;
  if (
    existingRecord &&
    !isAdmin &&
    existingRecord.issuerUserId !== input.actorUserId &&
    existingRecord.organizationId
  ) {
    allowOrgAdmin = await hasActiveOrgAdminAccess(
      input.actorUserId,
      existingRecord.organizationId,
    );
  }

  // Throws CertificateAuthorizationError (403) if caller is neither issuer, admin, nor org admin!
  const revokedRecord = registry.revoke({
    token: input.token,
    certificateId: input.certificateId,
    reasonAr: input.reasonAr,
    actorUserId: input.actorUserId,
    isAdmin,
    allowOrgAdmin,
  });

  let dbRevoked = false;
  if (input.token?.trim()) {
    const db = await getDb();
    if (db) {
      const [row] = await db
        .select({ item: certItems, output: outputs })
        .from(certItems)
        .innerJoin(outputs, eq(certItems.outputId, outputs.id))
        .where(eq(certItems.outputToken, input.token.trim()))
        .limit(1);
      if (row) {
        const authorizedDb =
          isAdmin ||
          row.output.createdByUserId === input.actorUserId ||
          (await hasActiveOrgAdminAccess(input.actorUserId, row.item.organizationId));
        if (!authorizedDb) {
          throw new CertificateAuthorizationError(
            "لا تملك صلاحية إبطال شهادة مملوكة لمدرسة أو مستخدم آخر",
          );
        }
        if (!row.output.revokedAt) {
          await db
            .update(outputs)
            .set({ revokedAt: new Date() })
            .where(eq(outputs.id, row.output.id));
          await db.insert(auditLogs).values({
            actorUserId: input.actorUserId,
            action: "certificate.revoked",
            resourceType: "output",
            resourceId: String(row.output.id),
            metadata: {
              certItemId: row.item.id,
              reasonAr: input.reasonAr?.trim() || "إبطال شهادة",
            },
          });
          dbRevoked = true;
        }
      }
    }
  }

  if (revokedRecord || dbRevoked) {
    return {
      revoked: true,
      status: "revoked",
      revokedAt: revokedRecord?.revokedAt ?? new Date().toISOString(),
    };
  }
  return { revoked: false, status: "not_found", revokedAt: null };
}

export function reissueIssuedCertificate(
  input: {
    current: CertificateDraftState;
    patch: Parameters<typeof editCertificateAfterIssue>[1];
    approverName: string;
    approverHasAuthority: boolean;
    baseOrigin: string;
    actorUserId?: number;
    actorRole?: string;
    newToken?: string;
  },
  registry: CertificateLifecycleRegistry = liveCertificateRegistry,
): {
  reissued: CertificateDraftState;
  rawToken: string;
  verificationRecord: CertificateVerificationRecord;
  previousTokenRevoked: boolean;
} {
  const isAdmin = input.actorRole === "admin";
  const existing = registry.getLatestByCertificateId(input.current.certificateId);
  if (
    existing &&
    !isAdmin &&
    input.actorUserId !== undefined &&
    existing.issuerUserId !== undefined &&
    existing.issuerUserId !== input.actorUserId
  ) {
    throw new CertificateAuthorizationError(
      "لا تملك صلاحية إعادة إصدار شهادة صادرة من مستخدم أو مدرسة أخرى",
    );
  }

  // Prefer authoritative stored snapshot when present so client cannot inject foreign revokedTokens.
  const authoritativeCurrent: CertificateDraftState = existing?.draftSnapshot
    ? {
        ...existing.draftSnapshot,
        revokedTokens: [...existing.draftSnapshot.revokedTokens],
      }
    : input.current;

  const editedDraft = editCertificateAfterIssue(authoritativeCurrent, input.patch);
  const { issued, rawToken } = issueSingleCertificate(editedDraft, {
    approverName: input.approverName,
    approverHasAuthority: input.approverHasAuthority,
    baseOrigin: input.baseOrigin,
    token: input.newToken,
  });
  const verificationRecord = registry.registerIssued(
    issued,
    rawToken,
    input.actorUserId,
    { isAdmin, organizationId: existing?.organizationId ?? null },
  );
  return {
    reissued: issued,
    rawToken,
    verificationRecord,
    previousTokenRevoked:
      issued.revokedTokens.length > authoritativeCurrent.revokedTokens.length,
  };
}

/**
 * Authoritative tRPC reissue entrypoint (Blocker 3):
 * Looks up the certificate strictly from server-owned `registry` state by `certificateId` or `token`,
 * verifies issuer / org-admin / admin authorization, and NEVER trusts client-supplied `revokedTokens`
 * or `verificationTokenDigest`.
 */
export async function reissueIssuedCertificateAuthorized(
  input: {
    certificateId?: string;
    token?: string;
    patch: Parameters<typeof editCertificateAfterIssue>[1];
    approverName: string;
    approverHasAuthority: boolean;
    baseOrigin: string;
    actorUserId: number;
    actorRole?: string;
  },
  registry: CertificateLifecycleRegistry = liveCertificateRegistry,
) {
  const isAdmin = input.actorRole === "admin";
  const existing = registry.findForAction({
    certificateId: input.certificateId,
    token: input.token,
  });
  if (!existing || !existing.draftSnapshot) {
    throw new CertificateNotFoundError("لم يتم العثور على الشهادة المسجلة لإعادة إصدارها");
  }
  const isIssuer =
    existing.issuerUserId !== undefined && existing.issuerUserId === input.actorUserId;
  const isOrgAdmin =
    !isIssuer && !isAdmin && existing.organizationId
      ? await hasActiveOrgAdminAccess(input.actorUserId, existing.organizationId)
      : false;
  if (!isIssuer && !isAdmin && !isOrgAdmin) {
    throw new CertificateAuthorizationError(
      "لا تملك صلاحية إعادة إصدار شهادة صادرة من مستخدم أو مدرسة أخرى",
    );
  }
  return reissueIssuedCertificate(
    {
      current: existing.draftSnapshot,
      patch: input.patch,
      approverName: input.approverName,
      approverHasAuthority: input.approverHasAuthority,
      baseOrigin: input.baseOrigin,
      actorUserId: existing.issuerUserId ?? input.actorUserId,
      actorRole: isAdmin || isOrgAdmin ? "admin" : input.actorRole,
    },
    registry,
  );
}



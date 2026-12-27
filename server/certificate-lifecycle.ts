import { createHash, randomBytes } from "node:crypto";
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

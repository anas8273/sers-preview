import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

const execFileAsync = promisify(execFile);
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import { upgradeOrders, UPGRADE_ORDERS_CREATE_TABLE_SQL } from "../drizzle/upgrade-orders";
import { getDb } from "./db";
import {
  renderReportWorkVersionHtml,
  stripPromotionalLinksAndSalesQr,
  type ReportLayoutMasterId,
} from "./work-version-report-renderer";

export interface UpgradePermittedDesign {
  designId: string;
  labelAr: string;
  layoutMaster: ReportLayoutMasterId;
  descriptionAr: string;
  supportsDirectPdf: true;
  supportsHybridGoogleSites: true;
  commercialPromoStripped: true;
}

export const UPGRADE_PERMITTED_DESIGNS: readonly UpgradePermittedDesign[] = [
  {
    designId: "upg-moe-card",
    labelAr: "البطاقة التنظيمية المدرسية",
    layoutMaster: "official-moe-card",
    descriptionAr: "تخطيط مدرسي منظم ببطاقات مؤطرة وهوية مدرسية مخصّصة دون انتحال شعار حكومي",
    supportsDirectPdf: true,
    supportsHybridGoogleSites: true,
    commercialPromoStripped: true,
  },
  {
    designId: "upg-executive",
    labelAr: "التقرير التنفيذي مع فهرس وملخص",
    layoutMaster: "narrative-executive",
    descriptionAr: "ملخص تنفيذي وفهرس محتويات واضح للمشرفين والقيادة",
    supportsDirectPdf: true,
    supportsHybridGoogleSites: true,
    commercialPromoStripped: true,
  },
  {
    designId: "upg-portfolio-grid",
    labelAr: "شبكة ملف الإنجاز والشواهد",
    layoutMaster: "portfolio-grid",
    descriptionAr: "عرض منظم للشواهد المصورة في شبكة ثنائية دون قص للزوايا",
    supportsDirectPdf: true,
    supportsHybridGoogleSites: true,
    commercialPromoStripped: true,
  },
  {
    designId: "upg-low-ink",
    labelAr: "نسخة الطباعة الاقتصادية (Low-Ink)",
    layoutMaster: "low-ink-print",
    descriptionAr: "خلفية بيضاء وتباين عالٍ للطباعة المدرسية المباشرة",
    supportsDirectPdf: true,
    supportsHybridGoogleSites: true,
    commercialPromoStripped: true,
  },
  {
    designId: "upg-formal-frame",
    labelAr: "الإطار الرسمي للترقية",
    layoutMaster: "upgrade-formal-frame",
    descriptionAr: "إطار مزدوج رسمي مع تنقية تلقائية لأي روابط ترويجية",
    supportsDirectPdf: true,
    supportsHybridGoogleSites: true,
    commercialPromoStripped: true,
  },
] as const;

/**
 * End-to-end upgrade design preview & field/image/QR substitution (F10 + A33).
 * Validates permitted design selection, substitutes customer data cleanly,
 * strips promotional links, and produces realistic HTML ready for direct PDF conversion.
 */
export function prepareUpgradeDesignPreview(input: {
  designId: string;
  title: string;
  schoolName: string;
  ownerName: string;
  principalName?: string;
  summary: string;
  photos?: Array<{ id: number; title: string; pngBase64: string; width: number; height: number }>;
  qrUrl?: string;
  qrLabel?: string;
  versionNumber?: number;
}): {
  design: UpgradePermittedDesign;
  previewHtml: string;
  substitutedFieldsCount: number;
  substitutedPhotosCount: number;
  verifiedQrUrl: string | null;
  readyForDirectPdf: true;
} {
  const design = UPGRADE_PERMITTED_DESIGNS.find(d => d.designId === input.designId);
  if (!design) {
    throw new UpgradeValidationError("التصميم المختار غير مدرج ضمن تصاميم الترقية المصرح بها", "UNPERMITTED_DESIGN");
  }
  const cleanTitle = stripPromotionalLinksAndSalesQr(input.title.trim());
  const cleanSummary = stripPromotionalLinksAndSalesQr(input.summary.trim());
  if (!cleanTitle || !cleanSummary) {
    throw new UpgradeValidationError("العنوان والملخص مطلوبان لمعاينة تصميم الترقية");
  }
  const photos = input.photos ?? [];
  const assets = photos.map(p => ({
    id: p.id,
    title: stripPromotionalLinksAndSalesQr(p.title),
    frozen: {
      referenceVersion: `upgrade-preview-${p.id}`,
      digest: createHash("sha256").update(p.pngBase64).digest("hex"),
      bytes: Buffer.from(p.pngBase64, "base64").byteLength,
      contentType: "image/png" as const,
      sourceAssetId: p.id,
      sourceUploadIntentId: `upgrade-intent-${p.id}`,
      preview: {
        mimeType: "image/png" as const,
        dataBase64: p.pngBase64,
        width: p.width,
        height: p.height,
      },
    },
  }));
  const snapshot = {
    kind: "report",
    work: { title: cleanTitle },
    capturedAt: new Date().toISOString(),
    ...(input.qrUrl
      ? { shareReference: { url: input.qrUrl, label: input.qrLabel ?? "رمز التحقق المعتمد" } }
      : {}),
    reportDraft: {
      fontFamily: "Cairo",
      layoutMaster: design.layoutMaster,
      fields: {
        summary: cleanSummary,
      },
      evidenceAssetIds: photos.map(p => p.id),
      reportIdentity: {
        version: "1" as const,
        schoolName: stripPromotionalLinksAndSalesQr(input.schoolName.trim()),
        reportPreparer: stripPromotionalLinksAndSalesQr(input.ownerName.trim()),
        ...(input.principalName?.trim()
          ? { schoolPrincipal: stripPromotionalLinksAndSalesQr(input.principalName.trim()) }
          : {}),
      },
    },
    assets,
  };
  const previewHtml = renderReportWorkVersionHtml(snapshot, input.versionNumber ?? 1, {
    layoutMaster: design.layoutMaster,
    audience: "recipient",
  });
  return {
    design,
    previewHtml,
    substitutedFieldsCount: 3 + (input.principalName?.trim() ? 1 : 0),
    substitutedPhotosCount: photos.length,
    verifiedQrUrl: input.qrUrl ?? null,
    readyForDirectPdf: true,
  };
}

/**
 * Bounded Private Upgrade Service & Customer Drive Binding Engine (A34, V12).
 *
 * Google Sites API is deprecated for New Google Sites authoring; therefore:
 * - Track 1 (`pdf_design`): automated PDF package preparation + staff QA + owner proof approval.
 * - Track 2 (`hybrid_google_sites`): idempotent folder organization in the customer's own Google Drive
 *   (strictly bound to immutable OIDC `iss|sub`) + manual human Google Sites assembly + owner-only proof approval
 *   + explicit post-delivery access cleanup.
 * - Personal manual download ALWAYS works even when zero Google Drive account is connected.
 */

export type UpgradeOrderTrack = "pdf_design" | "hybrid_google_sites";

export type UpgradeOrderStatus =
  | "draft_confirmed"
  | "awaiting_drive_binding"
  | "drive_synced"
  | "queued_staff"
  | "assigned"
  | "missing_info_requested"
  | "sites_assembly_in_progress"
  | "proof_ready_for_owner"
  | "approved_by_owner"
  | "delivered"
  | "access_cleaned_up";

export type UpgradeDriveProvisioningMode = "planned_local" | "provisioned_live_drive";

export type UpgradeDriveProvisioningStatus =
  | "not_started"
  | "planned_local_only"
  | "provisioned_live_drive";

export const GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR =
  "واجهة Google Sites الجديدة لا تدعم الإنشاء أو النشر الآلي عبر API؛ يقتصر التكامل الآلي على تهيئة مجلدات Google Drive المأذونة فقط، بينما يُنفَّذ تجميع الموقع ونشره يدويًا بواسطة المختص بعد اعتماد صاحب الطلب.";

export interface CustomerDriveBinding {
  customerId: string;
  schoolContext: string;
  orderId: string;
  /** Immutable OIDC identity tuple (`${iss}|${sub}`), never mutable email alone */
  oauthIssuerSubject: string;
  driveRootId: string;
  boundAt: string;
  /** Explicitly separates local DB plans from verified live Google Drive API provisioning (R7.3 J6). */
  provisioningMode?: UpgradeDriveProvisioningMode;
  /** Tracks active binding vs partial/full revocation for honest in-app reconnect & resume (R74-S04). */
  accessState?: "bound" | "partially_revoked" | "revoked";
  revokedFolderPaths?: string[];
  verifiedOwnerOnly?: boolean;
  verifiedNonOwnerCount?: number | null;
  verifiedAt?: string | null;
}

export interface UpgradeDriveFolderNode {
  path: string;
  folderId: string;
  fileHashes: string[];
  provisioningMode?: UpgradeDriveProvisioningMode;
  verifiedByDriveReadback?: boolean;
}

export interface UpgradeStatusHistoryEntry {
  status: UpgradeOrderStatus;
  actorId: string;
  noteAr: string;
  at: string;
}

export interface UpgradeProofSubmission {
  proofId: string;
  previewReference: string;
  submittedByStaffId: string;
  submittedAt: string;
  approvedByOwnerId: string | null;
  approvedAt: string | null;
}

export interface UpgradeOrderRecord {
  orderId: string;
  orderRef: string;
  customerId: string;
  schoolContext: string;
  track: UpgradeOrderTrack;
  templateLabel: string;
  userConfirmedNoRetyping: boolean;
  sourceWorkIds: number[];
  status: UpgradeOrderStatus;
  assignedStaffId: string | null;
  missingInfoRequests: Array<{ id: string; messageAr: string; requestedAt: string; resolvedAt: string | null }>;
  driveProvisioningStatus?: UpgradeDriveProvisioningStatus;
  driveBinding: CustomerDriveBinding | null;
  driveTree: UpgradeDriveFolderNode[];
  reconcileKeys: string[];
  lastDriveErrorCode?: string | null;
  lastDriveErrorAr?: string | null;
  manualSitesChecklist: {
    required: boolean;
    automationSupported?: false;
    humanCompletionRequired?: boolean;
    boundaryNoticeAr?: string;
    startedAt: string | null;
    completedAt: string | null;
    publishedSiteUrl: string | null;
  };
  proof: UpgradeProofSubmission | null;
  accessCleanup: {
    staffAccessRevokedAt: string | null;
    confirmedByActorId: string | null;
    cleanedUp: boolean;
  };
  statusHistory: UpgradeStatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export class UpgradeValidationError extends Error {
  readonly code: string;
  constructor(message: string, code = "UPGRADE_VALIDATION_ERROR") {
    super(message);
    this.name = "UpgradeValidationError";
    this.code = code;
  }
}

export class UpgradePermissionError extends Error {
  readonly code: string;
  constructor(message: string, code = "UPGRADE_FORBIDDEN") {
    super(message);
    this.name = "UpgradePermissionError";
    this.code = code;
  }
}

export class UpgradeDriveIdentityMismatchError extends Error {
  readonly code = "DRIVE_IDENTITY_MISMATCH" as const;
  readonly expectedIssuerSubject: string;
  readonly receivedIssuerSubject: string;
  readonly recoveryActionsAr: string[];

  constructor(expectedIssuerSubject: string, receivedIssuerSubject: string) {
    super(
      "DRIVE_IDENTITY_MISMATCH: حساب Google المتصل حاليًا يختلف عن الحساب المرتبط بالطلب الأصلي. تم إيقاف النقل فورًا لمنع الكتابة في حساب آخر أو إنشاء طلب مكرر.",
    );
    this.name = "UpgradeDriveIdentityMismatchError";
    this.expectedIssuerSubject = expectedIssuerSubject;
    this.receivedIssuerSubject = receivedIssuerSubject;
    this.recoveryActionsAr = [
      "سجّل الدخول بحساب Google الأصلي المرتبط بالطلب لاستئناف المزامنة في نفس المجلد.",
      "أو اطلب إعادة تعيين ربط Drive صراحةً بعد مراجعة صاحب الطلب.",
      "يمكنك متابعة التنزيل الشخصي اليدوي في أي وقت دون ربط Google Drive.",
    ];
  }
}

export class UpgradeDriveRecoveryError extends Error {
  readonly code: "DRIVE_QUOTA_EXCEEDED" | "DRIVE_ROOT_DELETED" | "DRIVE_PERMISSION_LOST";
  readonly recoveryActionAr: string;
  constructor(
    code: "DRIVE_QUOTA_EXCEEDED" | "DRIVE_ROOT_DELETED" | "DRIVE_PERMISSION_LOST",
    message: string,
    recoveryActionAr: string,
  ) {
    super(message);
    this.name = "UpgradeDriveRecoveryError";
    this.code = code;
    this.recoveryActionAr = recoveryActionAr;
  }
}

export interface UpgradeWhatsAppDraft {
  orderRef: string;
  templateLabel: string;
  messageText: string;
  waMeUrl: string;
  autoDispatched: false;
  userInitiatedOnly: true;
}

/**
 * Prepares a concise WhatsApp draft containing ONLY order reference and template label (A34).
 * Never includes private content, student names, or auto-dispatches messages.
 */
export function buildUpgradeWhatsAppDraft(input: {
  orderRef: string;
  templateLabel: string;
  supportPhoneE164?: string;
  customNoteAr?: string;
}): UpgradeWhatsAppDraft {
  const orderRef = input.orderRef.trim();
  const templateLabel = input.templateLabel.trim();
  if (!orderRef || !templateLabel) {
    throw new UpgradeValidationError("مرجع الطلب واسم القالب مطلوبان لإعداد مسودة واتساب");
  }
  const cleanNote = input.customNoteAr ? stripPromotionalLinksAndSalesQr(input.customNoteAr.trim()).slice(0, 240) : "";
  const messageText = cleanNote
    ? `مرجع الطلب: ${orderRef} | القالب: ${templateLabel} | ملاحظة: ${cleanNote}`
    : `مرجع الطلب: ${orderRef} | القالب: ${templateLabel}`;
  const digits = (input.supportPhoneE164 ?? "").replace(/[^\d]/g, "");
  const encoded = encodeURIComponent(messageText);
  const waMeUrl = digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;

  return {
    orderRef,
    templateLabel,
    messageText,
    waMeUrl,
    autoDispatched: false,
    userInitiatedOnly: true,
  };
}

export function buildCanonicalUpgradeDriveFolders(orderRef: string, sourceWorkIds: readonly number[] = []): Array<{
  path: string;
  fileDigests: string[];
}> {
  const cleanRef = orderRef.replace(/[^A-Za-z0-9_-]/g, "").trim() || "SERS-UPG";
  const digestSeed = sourceWorkIds.length > 0 ? sourceWorkIds.map(id => `work:${id}`) : [];
  return [
    { path: `${cleanRef}/01-الملف-المعتمد`, fileDigests: digestSeed.slice(0, 1) },
    { path: `${cleanRef}/02-الشواهد-والمرفقات`, fileDigests: digestSeed },
    { path: `${cleanRef}/03-نسخ-التصدير-PDF-DOCX`, fileDigests: [] },
    { path: `${cleanRef}/04-بروفة-المراجعة-للمالك`, fileDigests: [] },
  ];
}

/**
 * Manual personal download package works completely independently with zero Drive connected (A34/V12).
 */
export function prepareManualPersonalDownloadPackage(order: UpgradeOrderRecord): {
  orderId: string;
  orderRef: string;
  driveConnected: boolean;
  downloadAvailable: true;
  includedWorkIds: number[];
  noticeAr: string;
} {
  return {
    orderId: order.orderId,
    orderRef: order.orderRef,
    driveConnected: Boolean(order.driveBinding),
    downloadAvailable: true,
    includedWorkIds: [...order.sourceWorkIds],
    noticeAr:
      "التنزيل الشخصي اليدوي متاح مباشرة لبياناتك المعتمدة دون اشتراط ربط Google Drive.",
  };
}

export interface UpgradeOrderServiceOptions {
  /** Optional durable JSON store path so orders survive process restarts in isolated/file-backed mode. */
  storageFilePath?: string;
}

export class UpgradeOrderService {
  private readonly orders = new Map<string, UpgradeOrderRecord>();
  private seq = 0;
  private readonly storageFilePath?: string;

  constructor(options?: UpgradeOrderServiceOptions) {
    this.storageFilePath = options?.storageFilePath;
    if (this.storageFilePath) {
      this.reloadFromDisk();
    }
  }

  private reloadFromDisk(): void {
    if (!this.storageFilePath || !existsSync(this.storageFilePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.storageFilePath, "utf8")) as {
        seq?: number;
        orders?: UpgradeOrderRecord[];
      };
      this.orders.clear();
      const rows = Array.isArray(parsed?.orders) ? parsed.orders : [];
      let maxSeq = typeof parsed?.seq === "number" && Number.isSafeInteger(parsed.seq) ? parsed.seq : 0;
      for (const row of rows) {
        if (!row?.orderId) continue;
        this.orders.set(row.orderId, structuredClone(row));
        const numMatch = /^upg-(\d+)$/.exec(row.orderId);
        if (numMatch) {
          maxSeq = Math.max(maxSeq, Number(numMatch[1]));
        }
      }
      this.seq = maxSeq;
    } catch {
      // Corrupt or unreadable file is ignored safely rather than crashing startup.
    }
  }

  private persistToDisk(): void {
    if (!this.storageFilePath) return;
    mkdirSync(path.dirname(this.storageFilePath), { recursive: true });
    const payload = JSON.stringify(
      {
        version: 1,
        seq: this.seq,
        orders: Array.from(this.orders.values()),
      },
      null,
      2,
    );
    const tmpPath = `${this.storageFilePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, payload, "utf8");
    renameSync(tmpPath, this.storageFilePath);
  }

  /** Hydrate a pre-existing record (used by DB-backed persistence wrapper). */
  hydrateOrder(record: UpgradeOrderRecord): void {
    this.orders.set(record.orderId, structuredClone(record));
    const numMatch = /^upg-(\d+)$/.exec(record.orderId);
    if (numMatch) {
      this.seq = Math.max(this.seq, Number(numMatch[1]));
    }
  }

  createOrder(input: {
    customerId: string;
    schoolContext: string;
    track: UpgradeOrderTrack;
    templateLabel: string;
    sourceWorkIds: number[];
    userConfirmed: boolean;
    nowIso?: string;
  }): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    if (!input.userConfirmed) {
      throw new UpgradeValidationError(
        "يلزم تأكيد المستخدم الصريح قبل إنشاء طلب الترقية دون إعادة إدخال البيانات",
      );
    }
    if (!input.customerId.trim() || !input.schoolContext.trim() || !input.templateLabel.trim()) {
      throw new UpgradeValidationError("معرّف المستفيد وسياق المدرسة والقالب مطلوبة لإنشاء الطلب");
    }
    if (!Array.isArray(input.sourceWorkIds) || input.sourceWorkIds.length === 0) {
      throw new UpgradeValidationError("اربط عملاً واحدًا معتمدًا على الأقل دون إعادة كتابة المحتوى");
    }

    this.seq += 1;
    const now = input.nowIso ?? new Date().toISOString();
    const orderId = `upg-${this.seq}`;
    const orderRef = `SERS-UPG-${String(this.seq).padStart(5, "0")}`;
    const initialStatus: UpgradeOrderStatus =
      input.track === "hybrid_google_sites" ? "awaiting_drive_binding" : "queued_staff";

    const record: UpgradeOrderRecord = {
      orderId,
      orderRef,
      customerId: input.customerId.trim(),
      schoolContext: input.schoolContext.trim(),
      track: input.track,
      templateLabel: input.templateLabel.trim(),
      userConfirmedNoRetyping: true,
      sourceWorkIds: Array.from(new Set(input.sourceWorkIds)),
      status: initialStatus,
      assignedStaffId: null,
      missingInfoRequests: [],
      driveProvisioningStatus: "not_started",
      driveBinding: null,
      driveTree: [],
      reconcileKeys: [],
      lastDriveErrorCode: null,
      lastDriveErrorAr: null,
      manualSitesChecklist: {
        required: input.track === "hybrid_google_sites",
        automationSupported: false,
        humanCompletionRequired: input.track === "hybrid_google_sites",
        boundaryNoticeAr: GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR,
        startedAt: null,
        completedAt: null,
        publishedSiteUrl: null,
      },
      proof: null,
      accessCleanup: {
        staffAccessRevokedAt: null,
        confirmedByActorId: null,
        cleanedUp: false,
      },
      statusHistory: [
        {
          status: "draft_confirmed",
          actorId: input.customerId.trim(),
          noteAr: `تأكيد طلب (${input.track === "hybrid_google_sites" ? "موقع Google Sites هجين" : "تصميم PDF"}) دون إعادة كتابة`,
          at: now,
        },
        {
          status: initialStatus,
          actorId: input.customerId.trim(),
          noteAr:
            initialStatus === "awaiting_drive_binding"
              ? "بانتظار ربط حساب Google Drive الخاص بالمستفيد"
              : "أُضيف الطلب إلى قائمة انتظار فريق التصميم",
          at: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    this.orders.set(orderId, record);
    this.persistToDisk();
    return structuredClone(record);
  }

  getOrder(orderId: string): UpgradeOrderRecord | undefined {
    if (this.storageFilePath) this.reloadFromDisk();
    const found = this.orders.get(orderId);
    return found ? structuredClone(found) : undefined;
  }

  listOrders(): UpgradeOrderRecord[] {
    if (this.storageFilePath) this.reloadFromDisk();
    return Array.from(this.orders.values()).map(o => structuredClone(o));
  }

  listOrdersByCustomer(customerId: string): UpgradeOrderRecord[] {
    const clean = customerId.trim();
    return this.listOrders().filter(o => o.customerId === clean);
  }

  /**
   * Binds or reconnects the customer's Google Drive identity & reconciles a single
   * idempotent folder tree (V12).
   * - Rejects mid-transfer reconnection under ANY different `oauthIssuerSubject` with ZERO writes/duplicates!
   * - Handles quota exhaustion, deleted Drive root folder, and double-click retries safely.
   */
  bindAndReconcileCustomerDrive(
    orderId: string,
    input: {
      actorCustomerId: string;
      oauthIssuerSubject: string;
      driveRootId: string;
      idempotencyKey: string;
      folders: Array<{
        path: string;
        fileDigests: string[];
        liveDriveFolderId?: string;
        verifiedByDriveReadback?: boolean;
      }>;
      provisioningMode?: UpgradeDriveProvisioningMode;
      verifiedOwnerOnly?: boolean;
      verifiedNonOwnerCount?: number;
      simulateQuotaExceeded?: boolean;
      simulatePermissionLost?: boolean;
      rootFolderExists?: boolean;
      recreateDeletedRoot?: boolean;
      nowIso?: string;
    },
  ): {
    order: UpgradeOrderRecord;
    idempotentReplay: boolean;
    reconciledFolderCount: number;
    recreatedRoot: boolean;
    provisioningMode: UpgradeDriveProvisioningMode;
  } {
    const record = this.orders.get(orderId);
    if (!record) {
      throw new UpgradeValidationError("طلب الترقية غير موجود", "ORDER_NOT_FOUND");
    }
    if (record.customerId !== input.actorCustomerId.trim()) {
      throw new UpgradePermissionError("فقط صاحب الطلب يمكنه ربط حساب Google Drive الخاص به");
    }
    const incomingSub = input.oauthIssuerSubject.trim();
    if (!incomingSub || !incomingSub.includes("|")) {
      throw new UpgradeValidationError("معرّف هوية OIDC (iss|sub) غير صالح");
    }

    // CRITICAL V12 GUARD: Mid-transfer reconnection under a DIFFERENT Google identity MUST STOP immediately!
    if (record.driveBinding && record.driveBinding.oauthIssuerSubject !== incomingSub) {
      throw new UpgradeDriveIdentityMismatchError(
        record.driveBinding.oauthIssuerSubject,
        incomingSub,
      );
    }

    if (input.simulatePermissionLost) {
      throw new UpgradeDriveRecoveryError(
        "DRIVE_PERMISSION_LOST",
        "انقطع إذن الوصول إلى مجلد Google Drive التجريبي مؤقتًا؛ تم إيقاف النقل دون إنشاء طلب مكرر أو مجلد إضافي.",
        "أعد تفويض نفس حساب Google الأصلي ثم استأنف المزامنة بنفس مفتاح الاستئناف.",
      );
    }

    if (input.simulateQuotaExceeded) {
      throw new UpgradeDriveRecoveryError(
        "DRIVE_QUOTA_EXCEEDED",
        "توقف النقل بسبب امتلاء مساحة Google Drive للمستفيد دون إنشاء ملفات ناقصة أو مكررة.",
        "فرّغ مساحة في Google Drive ثم أعد المحاولة بنفس الحساب، أو استخدم التنزيل الشخصي اليدوي.",
      );
    }

    const effectiveMode: UpgradeDriveProvisioningMode =
      input.provisioningMode ?? "planned_local";

    if (effectiveMode === "provisioned_live_drive") {
      if (input.verifiedOwnerOnly !== true || (input.verifiedNonOwnerCount ?? 0) > 0) {
        throw new UpgradeValidationError(
          "لا يمكن اعتماد التهيئة الحقيقية لمجلدات Google Drive قبل التحقق من أن صلاحيات مجلد الجذر مقتصرة على المالك فقط (nonOwner === 0).",
          "LIVE_DRIVE_OWNER_CHECK_REQUIRED",
        );
      }
    }

    const isUpgradingFromPlannedToLive =
      effectiveMode === "provisioned_live_drive" &&
      record.driveProvisioningStatus !== "provisioned_live_drive";

    let recreatedRoot = false;
    let effectiveRootId = isUpgradingFromPlannedToLive
      ? input.driveRootId.trim()
      : (record.driveBinding?.driveRootId ?? input.driveRootId.trim());
    if (!effectiveRootId) {
      throw new UpgradeValidationError("معرّف مجلد الجذر في Drive مطلوب");
    }
    if (effectiveMode === "provisioned_live_drive" && /^(?:drv-|sim-|fake-)/i.test(effectiveRootId)) {
      throw new UpgradeValidationError(
        "معرّف مجلد الجذر الممرّر محلي/محاكى ولا يجوز تسجيله كتهيئة حقيقية في Google Drive.",
        "LIVE_DRIVE_SYNTHETIC_ROOT_REJECTED",
      );
    }

    if (input.rootFolderExists === false) {
      if (!input.recreateDeletedRoot) {
        throw new UpgradeDriveRecoveryError(
          "DRIVE_ROOT_DELETED",
          "مجلد الطلب المرتبط في Google Drive محذوف أو لم يعد متاحًا.",
          "أكّد إعادة إنشاء مجلد واحد جديد ضمن نفس الحساب الأصلي أو استخدم التنزيل الشخصي اليدوي.",
        );
      }
      effectiveRootId = `${input.driveRootId.trim()}-recovered`;
      recreatedRoot = true;
    }

    const now = input.nowIso ?? new Date().toISOString();

    if (!record.driveBinding) {
      record.driveBinding = {
        customerId: record.customerId,
        schoolContext: record.schoolContext,
        orderId: record.orderId,
        oauthIssuerSubject: incomingSub,
        driveRootId: effectiveRootId,
        boundAt: now,
        provisioningMode: effectiveMode,
        accessState: "bound",
        revokedFolderPaths: [],
        verifiedOwnerOnly: effectiveMode === "provisioned_live_drive" ? true : false,
        verifiedNonOwnerCount:
          effectiveMode === "provisioned_live_drive"
            ? (input.verifiedNonOwnerCount ?? 0)
            : null,
        verifiedAt: effectiveMode === "provisioned_live_drive" ? now : null,
      };
    } else if (recreatedRoot || isUpgradingFromPlannedToLive || record.driveBinding.accessState !== "bound") {
      record.driveBinding = {
        ...record.driveBinding,
        driveRootId: isUpgradingFromPlannedToLive ? input.driveRootId.trim() : effectiveRootId,
        provisioningMode: effectiveMode,
        accessState: "bound",
        revokedFolderPaths: [],
        verifiedOwnerOnly:
          effectiveMode === "provisioned_live_drive"
            ? true
            : record.driveBinding.verifiedOwnerOnly,
        verifiedNonOwnerCount:
          effectiveMode === "provisioned_live_drive"
            ? (input.verifiedNonOwnerCount ?? 0)
            : record.driveBinding.verifiedNonOwnerCount,
        verifiedAt:
          effectiveMode === "provisioned_live_drive"
            ? now
            : record.driveBinding.verifiedAt,
      };
      effectiveRootId = record.driveBinding.driveRootId;
    }

    // Idempotent double-click / retry guard
    const idemKey = input.idempotencyKey.trim();
    if (
      idemKey &&
      record.reconcileKeys.includes(idemKey) &&
      !recreatedRoot &&
      !isUpgradingFromPlannedToLive &&
      record.status !== "awaiting_drive_binding"
    ) {
      return {
        order: structuredClone(record),
        idempotentReplay: true,
        reconciledFolderCount: record.driveTree.length,
        recreatedRoot: false,
        provisioningMode: record.driveBinding.provisioningMode ?? effectiveMode,
      };
    }

    // Reconcile into ONE deterministic single folder tree (zero duplicates on reconnect/retry)
    const folderMap = new Map<string, UpgradeDriveFolderNode>(
      record.driveTree.map(node => [node.path, { ...node, fileHashes: [...node.fileHashes] }]),
    );
    for (const folder of input.folders) {
      const normalizedPath = folder.path.replace(/^\/+|\/+$/g, "").trim();
      if (!normalizedPath) continue;
      const existing = folderMap.get(normalizedPath);
      let resolvedFolderId: string;
      let verifiedReadback = false;

      if (effectiveMode === "provisioned_live_drive") {
        const liveId = (folder.liveDriveFolderId ?? "").trim();
        if (!liveId || /^(?:drv-|sim-|fake-)/i.test(liveId)) {
          throw new UpgradeValidationError(
            `المجلد «${normalizedPath}» يفتقد معرّف Google Drive حقيقيًا؛ لا يُسمح بحفظ معرّف محلي كتهيئة حقيقية.`,
            "LIVE_DRIVE_FOLDER_ID_REQUIRED",
          );
        }
        if (folder.verifiedByDriveReadback !== true) {
          throw new UpgradeValidationError(
            `يلزم التحقق من إعادة قراءة المجلد «${normalizedPath}» عبر Google Drive API قبل تأكيد التهيئة الحقيقية.`,
            "LIVE_DRIVE_READBACK_REQUIRED",
          );
        }
        resolvedFolderId = liveId;
        verifiedReadback = true;
      } else {
        resolvedFolderId =
          existing?.folderId ??
          `drv-${createHash("sha256")
            .update(`${effectiveRootId}:${normalizedPath}`)
            .digest("hex")
            .slice(0, 12)}`;
        verifiedReadback = Boolean(existing?.verifiedByDriveReadback);
      }

      const mergedHashes = Array.from(
        new Set([...(existing?.fileHashes ?? []), ...folder.fileDigests.filter(Boolean)]),
      ).sort();
      folderMap.set(normalizedPath, {
        path: normalizedPath,
        folderId: resolvedFolderId,
        fileHashes: mergedHashes,
        provisioningMode: effectiveMode,
        verifiedByDriveReadback: verifiedReadback,
      });
    }

    record.driveTree = Array.from(folderMap.values()).sort((a, b) => a.path.localeCompare(b.path));
    record.driveProvisioningStatus =
      effectiveMode === "provisioned_live_drive"
        ? "provisioned_live_drive"
        : "planned_local_only";

    if (idemKey && !record.reconcileKeys.includes(idemKey)) {
      record.reconcileKeys.push(idemKey);
    }

    if (record.status === "awaiting_drive_binding") {
      record.status = "drive_synced";
      record.statusHistory.push({
        status: "drive_synced",
        actorId: input.actorCustomerId,
        noteAr:
          effectiveMode === "provisioned_live_drive"
            ? "تمت تهيئة ومزامنة مجلدات Google Drive الحقيقية (provisioned_live_drive) بعد التحقق من ملكية الحساب وإعادة القراءة"
            : recreatedRoot
              ? "تمت إعادة تسجيل مخطط المجلد الواحد محليًا (planned_local_only) بنفس الحساب الأصلي"
              : "تم تسجيل مخطط شجرة المجلدات محليًا في قاعدة البيانات (planned_local_only — لم يُنشأ مجلد فعلي في Google Drive بعد)",
        at: now,
      });
      record.status = "queued_staff";
      record.statusHistory.push({
        status: "queued_staff",
        actorId: input.actorCustomerId,
        noteAr: "أُحيل الطلب إلى قائمة فريق التنفيذ اليدوي لـ Google Sites (يتطلب استكمالًا بشريًا للنشر)",
        at: now,
      });
    } else if (isUpgradingFromPlannedToLive) {
      record.statusHistory.push({
        status: record.status,
        actorId: input.actorCustomerId,
        noteAr: "تمت ترقية شجرة المجلدات من مخطط محلي إلى مجلدات Google Drive حقيقية موثّقة بالقراءة (provisioned_live_drive)",
        at: now,
      });
    }
    record.lastDriveErrorCode = null;
    record.lastDriveErrorAr = null;
    record.updatedAt = now;
    this.persistToDisk();

    return {
      order: structuredClone(record),
      idempotentReplay: false,
      reconciledFolderCount: record.driveTree.length,
      recreatedRoot,
      provisioningMode: effectiveMode,
    };
  }

  /**
   * Records explicit Google Drive permission denial (R74-S04):
   * - Order remains strictly `awaiting_drive_binding` (NEVER fakes `drive_synced` or `queued_staff`).
   * - Direct PDF export & personal manual download remain 100% available.
   */
  recordDriveConsentDenied(
    orderId: string,
    actorCustomerId: string,
    reasonAr = "رفض المستخدم منح إذن Google Drive — بقي الطلب في انتظار الربط مع استمرار توفر مسار PDF المباشر.",
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود", "ORDER_NOT_FOUND");
    if (record.customerId !== actorCustomerId.trim()) {
      throw new UpgradePermissionError("فقط صاحب الطلب يمكنه تعديل حالة إذن Google Drive");
    }
    record.status = "awaiting_drive_binding";
    record.lastDriveErrorCode = "DRIVE_CONSENT_DENIED";
    record.lastDriveErrorAr = reasonAr.trim();
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "awaiting_drive_binding",
      actorId: actorCustomerId.trim(),
      noteAr: reasonAr.trim(),
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  /**
   * Records partial or full Google Drive permission revocation (R74-S04):
   * - Transitions order back to `awaiting_drive_binding` cleanly without deleting existing folder IDs or OIDC lock.
   * - Subsequent reconnect under the SAME Google identity resumes & reuses existing folders (0 duplicates).
   * - Subsequent reconnect under a DIFFERENT Google identity is strictly rejected by `UpgradeDriveIdentityMismatchError`.
   */
  recordDriveAccessRevoked(
    orderId: string,
    actorCustomerId: string,
    input: {
      scope: "partial" | "full";
      revokedFolderPaths?: string[];
      reasonAr?: string;
    },
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود", "ORDER_NOT_FOUND");
    if (record.customerId !== actorCustomerId.trim()) {
      throw new UpgradePermissionError("فقط صاحب الطلب يمكنه تسجيل سحب إذن Google Drive");
    }
    if (!record.driveBinding) {
      throw new UpgradeValidationError("لا يوجد ربط Google Drive نشط لهذا الطلب");
    }
    const revokedPaths =
      input.scope === "partial"
        ? (input.revokedFolderPaths && input.revokedFolderPaths.length > 0
            ? input.revokedFolderPaths
            : record.driveTree.slice(-2).map(n => n.path))
        : record.driveTree.map(n => n.path);

    record.driveBinding = {
      ...record.driveBinding,
      accessState: input.scope === "partial" ? "partially_revoked" : "revoked",
      revokedFolderPaths: revokedPaths,
    };
    record.driveTree = record.driveTree.map(node =>
      revokedPaths.includes(node.path)
        ? { ...node, verifiedByDriveReadback: false }
        : node,
    );
    const defaultNote =
      input.scope === "partial"
        ? `تم سحب إذن الوصول جزئيًا عن (${revokedPaths.length}) مجلد في Google Drive — يلزم إعادة الاتصال بنفس الحساب الأصلي للاستئناف دون تكرار.`
        : "تم سحب إذن الوصول الكامل إلى Google Drive — يلزم إعادة التفويض بنفس الحساب الأصلي لاستئناف المزامنة دون تكرار.";
    const noteAr = input.reasonAr?.trim() || defaultNote;
    record.status = "awaiting_drive_binding";
    record.lastDriveErrorCode =
      input.scope === "partial" ? "DRIVE_PARTIAL_REVOKE" : "DRIVE_PERMISSION_LOST";
    record.lastDriveErrorAr = noteAr;
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "awaiting_drive_binding",
      actorId: actorCustomerId.trim(),
      noteAr,
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  assignStaff(orderId: string, staffId: string, nowIso = new Date().toISOString()): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    record.assignedStaffId = staffId.trim();
    record.status = "assigned";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "assigned",
      actorId: staffId.trim(),
      noteAr: `إسناد الطلب إلى المختص (${staffId.trim()})`,
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  requestMissingInfo(
    orderId: string,
    staffId: string,
    messageAr: string,
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    if (!messageAr.trim()) throw new UpgradeValidationError("نص طلب الاستكمال مطلوب");
    record.missingInfoRequests.push({
      id: `mi-${record.missingInfoRequests.length + 1}`,
      messageAr: messageAr.trim(),
      requestedAt: nowIso,
      resolvedAt: null,
    });
    record.status = "missing_info_requested";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "missing_info_requested",
      actorId: staffId,
      noteAr: `طلب استكمال نواقص: ${messageAr.trim()}`,
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  startManualGoogleSitesAssembly(
    orderId: string,
    staffId: string,
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    if (record.track !== "hybrid_google_sites") {
      throw new UpgradeValidationError("تجميع Google Sites اليدوي مخصص لطلبات المسار الهجين فقط");
    }
    record.manualSitesChecklist.startedAt = nowIso;
    record.status = "sites_assembly_in_progress";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "sites_assembly_in_progress",
      actorId: staffId,
      noteAr: "بدء تجميع صفحات Google Sites يدويًا اعتمادًا على مجلد المستفيد المزامَن",
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  submitProofForOwner(
    orderId: string,
    staffId: string,
    previewReference: string,
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    if (!previewReference.trim()) throw new UpgradeValidationError("رابط أو مرجع بروفة المعاينة مطلوب");
    if (record.track === "hybrid_google_sites") {
      record.manualSitesChecklist.completedAt = nowIso;
      record.manualSitesChecklist.publishedSiteUrl = previewReference.trim();
    }
    record.proof = {
      proofId: `proof-${record.orderId}-${Date.now()}`,
      previewReference: previewReference.trim(),
      submittedByStaffId: staffId,
      submittedAt: nowIso,
      approvedByOwnerId: null,
      approvedAt: null,
    };
    record.status = "proof_ready_for_owner";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "proof_ready_for_owner",
      actorId: staffId,
      noteAr: "تم رفع البروفة لمراجعة صاحب الطلب واعتمادها حصريًا",
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  /**
   * Owner-only proof approval: staff CANNOT self-approve on behalf of the customer (A34).
   */
  approveProofByOwner(
    orderId: string,
    actorId: string,
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    if (record.customerId !== actorId.trim()) {
      throw new UpgradePermissionError(
        "OWNER_APPROVAL_REQUIRED: اعتماد البروفة حصري لصاحب الطلب ولا يجوز لفريق التنفيذ اعتماده نيابةً عنه",
      );
    }
    if (!record.proof) {
      throw new UpgradeValidationError("لا توجد بروفة جاهزة للاعتماد بعد");
    }
    record.proof.approvedByOwnerId = actorId.trim();
    record.proof.approvedAt = nowIso;
    record.status = "approved_by_owner";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "approved_by_owner",
      actorId: actorId.trim(),
      noteAr: "اعتمد صاحب الطلب البروفة النهائية",
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }

  deliverAndCleanupAccess(
    orderId: string,
    staffId: string,
    nowIso = new Date().toISOString(),
  ): UpgradeOrderRecord {
    if (this.storageFilePath) this.reloadFromDisk();
    const record = this.orders.get(orderId);
    if (!record) throw new UpgradeValidationError("طلب الترقية غير موجود");
    if (record.status !== "approved_by_owner" || !record.proof?.approvedByOwnerId) {
      throw new UpgradeValidationError("لا يمكن التسليم النهائي قبل اعتماد البروفة من صاحب الطلب");
    }
    record.status = "delivered";
    record.statusHistory.push({
      status: "delivered",
      actorId: staffId,
      noteAr: "تم التسليم النهائي للمستفيد",
      at: nowIso,
    });
    record.accessCleanup = {
      staffAccessRevokedAt: nowIso,
      confirmedByActorId: staffId,
      cleanedUp: true,
    };
    record.status = "access_cleaned_up";
    record.updatedAt = nowIso;
    record.statusHistory.push({
      status: "access_cleaned_up",
      actorId: staffId,
      noteAr: "تم إنهاء وتنظيف صلاحية وصول فريق التنفيذ بعد التسليم بنجاح",
      at: nowIso,
    });
    this.persistToDisk();
    return structuredClone(record);
  }
}

export function resolveDefaultUpgradeOrdersFilePath(): string {
  if (process.env.SERS_UPGRADE_ORDERS_FILE?.trim()) {
    return path.resolve(process.env.SERS_UPGRADE_ORDERS_FILE.trim());
  }
  const baseDir = process.env.SERS_PRIVATE_STORAGE_DIR?.trim() || path.join(os.tmpdir(), "sers-upgrade-orders");
  return path.join(baseDir, "upgrade-orders.json");
}

/**
 * Verifies every requested `sourceWorkId` exists, is not soft-deleted, and is owned by `userId`
 * (personal scope) or belongs to an active organization where `userId` has an active membership.
 * Rejects cross-user / cross-school / missing work IDs with `UpgradePermissionError` (`FORBIDDEN`, P1-15).
 */
export async function assertUpgradeSourceWorksAccessible(
  userId: number,
  sourceWorkIds: readonly number[],
  dbHandle?: NonNullable<Awaited<ReturnType<typeof getDb>>>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(sourceWorkIds)).filter(
    id => Number.isSafeInteger(id) && id > 0,
  );
  if (uniqueIds.length === 0) {
    throw new UpgradeValidationError("يجب تحديد عمل واحد على الأقل لطلب الترقية");
  }
  const db = dbHandle ?? (await getDb());
  if (!db) {
    throw new UpgradePermissionError("يتعذر التحقق من ملكية الأعمال المطلوبة حالياً");
  }

  const rows = await db
    .select({
      id: workItems.id,
      ownerType: workItems.ownerType,
      ownerUserId: workItems.ownerUserId,
      ownerOrganizationId: workItems.ownerOrganizationId,
    })
    .from(workItems)
    .where(and(inArray(workItems.id, uniqueIds), isNull(workItems.deletedAt)));

  if (rows.length !== uniqueIds.length) {
    throw new UpgradePermissionError("أحد الأعمال المحددة غير موجود أو لا تملك صلاحية الوصول إليه");
  }

  const requiredOrgIds = Array.from(
    new Set(
      rows
        .filter(r => r.ownerType === "organization" && r.ownerOrganizationId != null)
        .map(r => r.ownerOrganizationId!),
    ),
  );

  let activeOrgIds = new Set<number>();
  if (requiredOrgIds.length > 0) {
    const memberRows = await db
      .select({ organizationId: memberships.organizationId })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
        inArray(memberships.organizationId, requiredOrgIds),
      ));
    activeOrgIds = new Set(memberRows.map(m => m.organizationId));
  }

  for (const row of rows) {
    if (row.ownerType === "personal") {
      if (row.ownerUserId !== userId) {
        throw new UpgradePermissionError("لا تملك صلاحية ربط أعمال تخص مستخدمًا آخر بطلب الترقية");
      }
    } else if (!row.ownerOrganizationId || !activeOrgIds.has(row.ownerOrganizationId)) {
      throw new UpgradePermissionError("لا تملك صلاحية ربط أعمال مدرسة لست عضوًا نشطًا فيها بطلب الترقية");
    }
  }
}

/**
 * Durable Upgrade Order Store (P8.2/P8.3 — A34/V12/J6):
 * - Persists into MySQL `upgrade_orders` whenever DATABASE_URL / getDb() is active.
 * - Falls back automatically to atomic JSON file persistence (`storageFilePath`) when isolated/offline.
 * - Survives process restarts cleanly in BOTH MySQL and isolated modes!
 */
export class PersistentUpgradeOrderStore {
  private readonly fallbackFilePath: string;
  private tableEnsured = false;

  constructor(options?: { fallbackFilePath?: string }) {
    this.fallbackFilePath = options?.fallbackFilePath ?? resolveDefaultUpgradeOrdersFilePath();
  }

  private async getDbWithTable() {
    const db = await getDb();
    if (!db) return null;
    if (!this.tableEnsured) {
      try {
        await db.execute(sql.raw(UPGRADE_ORDERS_CREATE_TABLE_SQL));
        this.tableEnsured = true;
      } catch {
        return null;
      }
    }
    return db;
  }

  private createFallbackService(): UpgradeOrderService {
    return new UpgradeOrderService({ storageFilePath: this.fallbackFilePath });
  }

  private async loadServiceFromDb(db: NonNullable<Awaited<ReturnType<typeof getDb>>>): Promise<UpgradeOrderService> {
    const rows = await db.select().from(upgradeOrders).orderBy(desc(upgradeOrders.id));
    const svc = new UpgradeOrderService();
    for (const row of rows.reverse()) {
      if (row.recordJson) {
        svc.hydrateOrder(row.recordJson);
      }
    }
    return svc;
  }

  private async upsertOrderInDb(
    db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
    record: UpgradeOrderRecord,
    designId?: string | null,
  ): Promise<void> {
    const existing = await db
      .select({ id: upgradeOrders.id })
      .from(upgradeOrders)
      .where(eq(upgradeOrders.orderId, record.orderId))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(upgradeOrders)
        .set({
          status: record.status,
          assignedStaffId: record.assignedStaffId,
          recordJson: record,
        })
        .where(eq(upgradeOrders.orderId, record.orderId));
    } else {
      await db.insert(upgradeOrders).values({
        orderId: record.orderId,
        orderRef: record.orderRef,
        customerId: record.customerId,
        schoolContext: record.schoolContext,
        track: record.track,
        designId: designId ?? null,
        templateLabel: record.templateLabel,
        status: record.status,
        assignedStaffId: record.assignedStaffId,
        recordJson: record,
      });
    }
  }

  async createOrder(
    input: Parameters<UpgradeOrderService["createOrder"]>[0] & { designId?: string },
  ): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().createOrder(input);
    }
    const svc = await this.loadServiceFromDb(db);
    const created = svc.createOrder(input);
    await this.upsertOrderInDb(db, created, input.designId ?? null);
    return created;
  }

  /**
   * Verifies that every requested `sourceWorkId` exists, is not soft-deleted, and belongs
   * either personally to `userId` or to an active organization where `userId` holds active
   * membership (`P1-15` IDOR prevention).
   */
  async verifySourceWorksOwnedByUser(userId: number, sourceWorkIds: readonly number[]): Promise<void> {
    const db = await getDb();
    if (!db) {
      if (process.env.NODE_ENV === "production" || Boolean(process.env.DATABASE_URL?.trim())) {
        throw new UpgradePermissionError("يتعذر التحقق من ملكية الأعمال المطلوبة حالياً");
      }
      return;
    }
    await assertUpgradeSourceWorksAccessible(userId, sourceWorkIds, db);
  }

  async getOrder(orderId: string): Promise<UpgradeOrderRecord | undefined> {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().getOrder(orderId);
    }
    const [row] = await db
      .select()
      .from(upgradeOrders)
      .where(eq(upgradeOrders.orderId, orderId))
      .limit(1);
    return row?.recordJson ? structuredClone(row.recordJson) : undefined;
  }

  async listOrders(): Promise<UpgradeOrderRecord[]> {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().listOrders();
    }
    const rows = await db.select().from(upgradeOrders).orderBy(desc(upgradeOrders.id));
    return rows.map(r => structuredClone(r.recordJson));
  }

  async listOrdersByCustomer(customerId: string): Promise<UpgradeOrderRecord[]> {
    const clean = customerId.trim();
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().listOrdersByCustomer(clean);
    }
    const rows = await db
      .select()
      .from(upgradeOrders)
      .where(eq(upgradeOrders.customerId, clean))
      .orderBy(desc(upgradeOrders.id));
    return rows.map(r => structuredClone(r.recordJson));
  }

  async bindAndReconcileCustomerDrive(
    orderId: string,
    input: Parameters<UpgradeOrderService["bindAndReconcileCustomerDrive"]>[1],
  ) {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().bindAndReconcileCustomerDrive(orderId, input);
    }
    const svc = await this.loadServiceFromDb(db);
    const result = svc.bindAndReconcileCustomerDrive(orderId, input);
    await this.upsertOrderInDb(db, result.order);
    return result;
  }

  async recordDriveConsentDenied(
    orderId: string,
    actorCustomerId: string,
    reasonAr?: string,
  ): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().recordDriveConsentDenied(orderId, actorCustomerId, reasonAr);
    }
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.recordDriveConsentDenied(orderId, actorCustomerId, reasonAr);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async recordDriveAccessRevoked(
    orderId: string,
    actorCustomerId: string,
    input: { scope: "partial" | "full"; revokedFolderPaths?: string[]; reasonAr?: string },
  ): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) {
      return this.createFallbackService().recordDriveAccessRevoked(orderId, actorCustomerId, input);
    }
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.recordDriveAccessRevoked(orderId, actorCustomerId, input);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async assignStaff(orderId: string, staffId: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().assignStaff(orderId, staffId);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.assignStaff(orderId, staffId);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async requestMissingInfo(orderId: string, staffId: string, messageAr: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().requestMissingInfo(orderId, staffId, messageAr);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.requestMissingInfo(orderId, staffId, messageAr);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async startManualGoogleSitesAssembly(orderId: string, staffId: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().startManualGoogleSitesAssembly(orderId, staffId);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.startManualGoogleSitesAssembly(orderId, staffId);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async submitProofForOwner(orderId: string, staffId: string, previewReference: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().submitProofForOwner(orderId, staffId, previewReference);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.submitProofForOwner(orderId, staffId, previewReference);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async approveProofByOwner(orderId: string, actorId: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().approveProofByOwner(orderId, actorId);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.approveProofByOwner(orderId, actorId);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }

  async deliverAndCleanupAccess(orderId: string, staffId: string): Promise<UpgradeOrderRecord> {
    const db = await this.getDbWithTable();
    if (!db) return this.createFallbackService().deliverAndCleanupAccess(orderId, staffId);
    const svc = await this.loadServiceFromDb(db);
    const updated = svc.deliverAndCleanupAccess(orderId, staffId);
    await this.upsertOrderInDb(db, updated);
    return updated;
  }
}

export interface LiveDrivePermissionEntry {
  id?: string;
  role: string;
  type?: string;
}

export interface LiveDriveFolderEntry {
  id: string;
  name: string;
  mimeType?: string;
  trashed?: boolean;
}

/**
 * Minimal authorized Google Drive adapter used by live J6 provisioning and isolated tests (R7.3).
 */
export interface LiveGoogleDriveProvisioningAdapter {
  listPermissions(folderId: string): Promise<LiveDrivePermissionEntry[]>;
  listChildFolders(parentFolderId: string): Promise<LiveDriveFolderEntry[]>;
  createFolder(name: string, parentFolderId: string): Promise<LiveDriveFolderEntry>;
  getFolderInfo(folderId: string): Promise<LiveDriveFolderEntry | null>;
}

export interface ReconcileLiveDriveOrderTreeResult {
  rootFolderId: string;
  nonOwnerPermissionCount: number;
  createdFolderIds: string[];
  reusedFolderIds: string[];
  provisionedFolders: Array<{
    path: string;
    folderId: string;
    existedBefore: boolean;
    verifiedByReadback: boolean;
  }>;
  order: UpgradeOrderRecord;
  googleSitePublished: false;
  humanSitesCompletionRequired: true;
}

/**
 * Idempotent, owner-only live Google Drive folder hierarchy provisioning for J6 Upgrade orders (R7.3 P8.2/P8.3):
 * 1. Verifies root folder permissions have ZERO non-owner principals BEFORE creating any child folder.
 * 2. Lists existing child folders at each level and REUSES existing folders (zero duplicates on resume).
 * 3. Re-reads every folder ID via Drive API to confirm real persistence.
 * 4. Records `provisioningMode: "provisioned_live_drive"` into the Upgrade order record.
 * 5. Never publishes a Google Site automatically or sends any WhatsApp message.
 */
export async function reconcileLiveGoogleDriveOrderTree(params: {
  adapter: LiveGoogleDriveProvisioningAdapter;
  orderStore: Pick<PersistentUpgradeOrderStore, "bindAndReconcileCustomerDrive"> | Pick<UpgradeOrderService, "bindAndReconcileCustomerDrive">;
  orderId: string;
  actorCustomerId: string;
  oauthIssuerSubject: string;
  rootFolderId: string;
  idempotencyKey: string;
  folders: ReadonlyArray<{ path: string; fileDigests: string[] }>;
}): Promise<ReconcileLiveDriveOrderTreeResult> {
  const perms = await params.adapter.listPermissions(params.rootFolderId);
  const nonOwners = perms.filter(p => String(p.role ?? "").toLowerCase() !== "owner");
  if (nonOwners.length > 0) {
    throw new UpgradePermissionError(
      `DRIVE_ROOT_NOT_OWNER_ONLY: مجلد الجذر يحتوي على ${nonOwners.length} صلاحية غير مالك؛ تم إيقاف التهيئة قبل إنشاء أي مجلد فرعي.`,
      "DRIVE_ROOT_NOT_OWNER_ONLY",
    );
  }

  const createdFolderIds: string[] = [];
  const reusedFolderIds: string[] = [];
  const segmentFolderCache = new Map<string, string>();
  const provisionedFolders: ReconcileLiveDriveOrderTreeResult["provisionedFolders"] = [];
  const bindPayloadFolders: Array<{
    path: string;
    fileDigests: string[];
    liveDriveFolderId: string;
    verifiedByDriveReadback: boolean;
  }> = [];

  for (const spec of params.folders) {
    const cleanPath = spec.path.replace(/^\/+|\/+$/g, "").trim();
    if (!cleanPath) continue;
    const segments = cleanPath.split("/").map(s => s.trim()).filter(Boolean);
    let currentParentId = params.rootFolderId;
    let accumulatedPath = "";
    let leafExisted = true;

    for (const seg of segments) {
      accumulatedPath = accumulatedPath ? `${accumulatedPath}/${seg}` : seg;
      const cached = segmentFolderCache.get(accumulatedPath);
      if (cached) {
        currentParentId = cached;
        continue;
      }
      const existingChildren = await params.adapter.listChildFolders(currentParentId);
      const matched = existingChildren.find(
        child => !child.trashed && child.name.trim() === seg,
      );
      if (matched) {
        segmentFolderCache.set(accumulatedPath, matched.id);
        reusedFolderIds.push(matched.id);
        currentParentId = matched.id;
      } else {
        const created = await params.adapter.createFolder(seg, currentParentId);
        segmentFolderCache.set(accumulatedPath, created.id);
        createdFolderIds.push(created.id);
        leafExisted = false;
        currentParentId = created.id;
      }
    }

    const readback = await params.adapter.getFolderInfo(currentParentId);
    const verifiedByReadback = Boolean(readback && readback.id === currentParentId && !readback.trashed);
    if (!verifiedByReadback) {
      throw new UpgradeDriveRecoveryError(
        "DRIVE_ROOT_DELETED",
        `تعذرت إعادة قراءة المجلد «${cleanPath}» (${currentParentId}) من Google Drive بعد إنشائه.`,
        "تحقق من صلاحيات الحساب الأصلي وأعد الاستئناف بنفس مفتاح التكرار.",
      );
    }

    provisionedFolders.push({
      path: cleanPath,
      folderId: currentParentId,
      existedBefore: leafExisted,
      verifiedByReadback,
    });
    bindPayloadFolders.push({
      path: cleanPath,
      fileDigests: spec.fileDigests,
      liveDriveFolderId: currentParentId,
      verifiedByDriveReadback: true,
    });
  }

  const bound = await params.orderStore.bindAndReconcileCustomerDrive(params.orderId, {
    actorCustomerId: params.actorCustomerId,
    oauthIssuerSubject: params.oauthIssuerSubject,
    driveRootId: params.rootFolderId,
    idempotencyKey: params.idempotencyKey,
    provisioningMode: "provisioned_live_drive",
    verifiedOwnerOnly: true,
    verifiedNonOwnerCount: 0,
    folders: bindPayloadFolders,
  });

  return {
    rootFolderId: params.rootFolderId,
    nonOwnerPermissionCount: 0,
    createdFolderIds: Array.from(new Set(createdFolderIds)),
    reusedFolderIds: Array.from(new Set(reusedFolderIds)),
    provisionedFolders,
    order: bound.order,
    googleSitePublished: false,
    humanSitesCompletionRequired: true,
  };
}

export interface VerifyLiveDriveReadbackResult {
  orderId: string;
  orderRef: string;
  driveRootId: string | null;
  provisioningMode: UpgradeDriveProvisioningMode | null;
  nonOwnerPermissionCount: number | null;
  verifiedOwnerOnly: boolean;
  totalFolders: number;
  verifiedCount: number;
  allVerified: boolean;
  missingPaths: string[];
  folders: Array<{
    path: string;
    folderId: string;
    verifiedByReadback: boolean;
    trashed: boolean;
  }>;
}

/**
 * Independently re-reads every bound Drive folder via the authorized adapter (R74-S04).
 * Never reports false success if a folder was deleted, trashed, or had permissions revoked.
 */
export async function verifyLiveGoogleDriveOrderTreeReadback(params: {
  adapter: LiveGoogleDriveProvisioningAdapter;
  order: UpgradeOrderRecord;
}): Promise<VerifyLiveDriveReadbackResult> {
  const binding = params.order.driveBinding;
  if (!binding) {
    return {
      orderId: params.order.orderId,
      orderRef: params.order.orderRef,
      driveRootId: null,
      provisioningMode: null,
      nonOwnerPermissionCount: null,
      verifiedOwnerOnly: false,
      totalFolders: 0,
      verifiedCount: 0,
      allVerified: false,
      missingPaths: [],
      folders: [],
    };
  }
  const perms = await params.adapter.listPermissions(binding.driveRootId);
  const nonOwners = perms.filter(p => String(p.role ?? "").toLowerCase() !== "owner");

  const folders: VerifyLiveDriveReadbackResult["folders"] = [];
  const missingPaths: string[] = [];
  let verifiedCount = 0;

  for (const node of params.order.driveTree) {
    let info: LiveDriveFolderEntry | null = null;
    try {
      info = await params.adapter.getFolderInfo(node.folderId);
    } catch {
      info = null;
    }
    const ok = Boolean(info && info.id === node.folderId && !info.trashed);
    if (ok) verifiedCount += 1;
    else missingPaths.push(node.path);
    folders.push({
      path: node.path,
      folderId: node.folderId,
      verifiedByReadback: ok,
      trashed: Boolean(info?.trashed),
    });
  }

  return {
    orderId: params.order.orderId,
    orderRef: params.order.orderRef,
    driveRootId: binding.driveRootId,
    provisioningMode: binding.provisioningMode ?? null,
    nonOwnerPermissionCount: nonOwners.length,
    verifiedOwnerOnly: nonOwners.length === 0,
    totalFolders: folders.length,
    verifiedCount,
    allVerified: folders.length > 0 && verifiedCount === folders.length && nonOwners.length === 0,
    missingPaths,
    folders,
  };
}

/**
 * Authorized Google Drive REST API v3 provisioning adapter (R74-S04):
 * Uses standard HTTPS Google Drive v3 endpoints with a caller-provided OAuth2 Bearer token.
 * Strictly reads permissions/children/info and creates only missing folders — NEVER alters permissions
 * and NEVER publishes Google Sites.
 */
export function createGoogleDriveRestProvisioningAdapter(options: {
  accessToken: string;
  fetchImpl?: typeof fetch;
}): LiveGoogleDriveProvisioningAdapter {
  const token = options.accessToken.trim();
  if (!token) {
    throw new UpgradeValidationError("رمز وصول Google Drive OAuth2 مطلوب للتهيئة الحقيقية");
  }
  const fetchFn = options.fetchImpl ?? fetch;
  const baseHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  const requestJson = async (url: string, init?: RequestInit): Promise<any> => {
    const resp = await fetchFn(url, {
      ...init,
      headers: { ...baseHeaders, ...(init?.headers ?? {}) },
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new UpgradeDriveRecoveryError(
        "DRIVE_PERMISSION_LOST",
        "انتهت صلاحية أو رُفض إذن الوصول إلى Google Drive؛ تم إيقاف التهيئة دون إنشاء مجلدات مكررة.",
        "أعد تفويض نفس حساب Google الأصلي ثم استأنف المزامنة.",
      );
    }
    if (resp.status === 404) {
      return null;
    }
    if (!resp.ok) {
      throw new UpgradeValidationError(`فشل استدعاء Google Drive API (${resp.status})`);
    }
    return resp.json();
  };

  return {
    async listPermissions(folderId: string): Promise<LiveDrivePermissionEntry[]> {
      const data = await requestJson(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions?fields=permissions(id,role,type)`,
      );
      const list = Array.isArray(data?.permissions) ? data.permissions : [];
      return list.map((p: any) => ({
        id: p.id ? String(p.id) : undefined,
        role: String(p.role ?? ""),
        type: p.type ? String(p.type) : undefined,
      }));
    },
    async listChildFolders(parentFolderId: string): Promise<LiveDriveFolderEntry[]> {
      const q = `'${parentFolderId.replace(/'/g, "\\'")}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const data = await requestJson(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,trashed)&pageSize=100`,
      );
      const files = Array.isArray(data?.files) ? data.files : [];
      return files.map((f: any) => ({
        id: String(f.id),
        name: String(f.name ?? ""),
        mimeType: String(f.mimeType ?? "application/vnd.google-apps.folder"),
        trashed: Boolean(f.trashed),
      }));
    },
    async createFolder(name: string, parentFolderId: string): Promise<LiveDriveFolderEntry> {
      const data = await requestJson(
        "https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,trashed",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            mimeType: "application/vnd.google-apps.folder",
            parents: [parentFolderId],
          }),
        },
      );
      if (!data?.id) {
        throw new UpgradeValidationError(`فشل إنشاء مجلد Google Drive «${name}» دون معرّف صالح`);
      }
      return {
        id: String(data.id),
        name: String(data.name ?? name),
        mimeType: "application/vnd.google-apps.folder",
        trashed: Boolean(data.trashed),
      };
    },
    async getFolderInfo(folderId: string): Promise<LiveDriveFolderEntry | null> {
      const data = await requestJson(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed`,
      );
      if (!data?.id) return null;
      return {
        id: String(data.id),
        name: String(data.name ?? ""),
        mimeType: String(data.mimeType ?? "application/vnd.google-apps.folder"),
        trashed: Boolean(data.trashed),
      };
    },
  };
}

/**
 * Authorized local `gdrive` CLI adapter for isolated test-workspace provisioning inside SERS (R74-S04).
 * Strictly uses `execFile` (no shell), never alters Drive sharing permissions, and never publishes Google Sites.
 */
export function createGdriveCliProvisioningAdapter(options?: {
  account?: string;
  executable?: string;
}): LiveGoogleDriveProvisioningAdapter {
  const executable = options?.executable ?? (process.platform === "win32" ? "gdrive.exe" : "gdrive");
  const account = options?.account ?? process.env.SERS_UPGRADE_DRIVE_ACCOUNT?.trim() ?? "upgrade.sa.academic@gmail.com";

  const runJson = async (args: string[]): Promise<any> => {
    const env = { ...process.env, AGY_ACCOUNT: account };
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const { stdout } = await execFileAsync(executable, args, {
          env,
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
        });
        return JSON.parse(stdout.trim() || "null");
      } catch (err) {
        lastError = err;
        const msg = String((err as { stderr?: string; message?: string })?.stderr ?? (err as Error)?.message ?? "");
        if (/403|rateLimitExceeded|userRateLimitExceeded/i.test(msg) && attempt < 2) {
          await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  };

  return {
    async listPermissions(folderId: string): Promise<LiveDrivePermissionEntry[]> {
      const data = await runJson(["readonly", "permissions", folderId, "--json"]);
      const list = Array.isArray(data) ? data : Array.isArray(data?.permissions) ? data.permissions : [];
      return list.map((p: any) => ({
        id: p.id ? String(p.id) : undefined,
        role: String(p.role ?? ""),
        type: p.type ? String(p.type) : undefined,
      }));
    },
    async listChildFolders(parentFolderId: string): Promise<LiveDriveFolderEntry[]> {
      const data = await runJson(["readonly", "ls", parentFolderId, "--json"]);
      const files = Array.isArray(data) ? data : Array.isArray(data?.files) ? data.files : [];
      return files
        .filter((f: any) => f.mimeType === "application/vnd.google-apps.folder")
        .map((f: any) => ({
          id: String(f.id),
          name: String(f.name ?? ""),
          mimeType: String(f.mimeType ?? "application/vnd.google-apps.folder"),
          trashed: Boolean(f.trashed),
        }));
    },
    async createFolder(name: string, parentFolderId: string): Promise<LiveDriveFolderEntry> {
      const data = await runJson(["mkdir", name, "--parent", parentFolderId, "--json"]);
      const id = String(data?.id ?? "");
      if (!id) {
        throw new UpgradeValidationError(`فشل إنشاء مجلد Google Drive «${name}» دون معرّف صالح`);
      }
      return {
        id,
        name: String(data?.name ?? name),
        mimeType: "application/vnd.google-apps.folder",
        trashed: false,
      };
    },
    async getFolderInfo(folderId: string): Promise<LiveDriveFolderEntry | null> {
      try {
        const data = await runJson(["readonly", "info", folderId, "--json"]);
        if (!data?.id) return null;
        return {
          id: String(data.id),
          name: String(data.name ?? ""),
          mimeType: String(data.mimeType ?? "application/vnd.google-apps.folder"),
          trashed: Boolean(data.trashed),
        };
      } catch {
        return null;
      }
    },
  };
}

export const defaultUpgradeOrderStore = new PersistentUpgradeOrderStore();

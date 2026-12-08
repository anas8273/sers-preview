import { createHash } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { outputs } from "../drizzle/domain-core";
import { getDb } from "./db";
import { renderHtmlToPdf } from "./pdf-renderer";
import { createOutputForUser, getOutputRecordForUser, getWorkVersionForUser } from "./review-output-db";
import { storageGet, storagePut } from "./output-artifact-storage";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { getConfiguredPrivateStorage } from "./upload-runtime";
import { withDocumentRenderBudget, RENDER_LIMITS } from "./render-limits";
import { requireActive } from "./bounded-work";
import { exportStructuredXlsx, XLSX_MIME_TYPE } from "./xlsx-exporter";
import { exportStructuredPptx, PPTX_MIME_TYPE } from "./pptx-exporter";
import { formatReportFieldValue, projectReportDocument, type ReportProjectionAsset } from "../shared/report-projection";
import type { ModuleRecordFrozenSnapshot } from "../shared/school-modules-contracts";
import { coerceDiagPairSnapshot } from "../shared/m7a-diagnostics-contracts";
import { formatScanStatusAr, formatVerificationStatusAr, formatWorkAssetRoleAr } from "../shared/evidence-readiness";
import { ENV } from "./_core/env";

// Reconciled PR #41 (schema v2 + frozen preview) + PR #40 (Arabic fonts/identity):
// monotonically supersedes PR #40 (PDF 5 / DOCX 3) and PR #41 (PDF 2 / DOCX 1).
export const REPORT_PDF_RENDERER_VERSION = 7;
export const REPORT_DOCX_RENDERER_VERSION = 5;
export const REPORT_XLSX_RENDERER_VERSION = 1;
export const REPORT_PPTX_RENDERER_VERSION = 1;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
type ArtifactType = "pdf" | "docx" | "xlsx" | "pptx";
type StorageDependencies = { putStorage: typeof storagePut; getStorage: typeof storageGet };
export type PdfOutputDependencies = StorageDependencies & { renderPdf: (html: string) => Promise<Buffer> };
export type DocxOutputDependencies = StorageDependencies & { renderDocx: typeof renderReportWorkVersionDocx };
export type XlsxOutputDependencies = StorageDependencies & { renderXlsx: (snapshot: unknown, versionNumber: number) => Promise<Buffer> };
export type PptxOutputDependencies = StorageDependencies & { renderPptx: (snapshot: unknown, versionNumber: number) => Promise<Buffer> };

export class PrivateDocxStorageUnavailableError extends Error {
  constructor(message = "تصدير Word غير متاح حاليًا؛ يلزم تفعيل التخزين الخاص للمستندات") {
    super(message);
    this.name = "PrivateDocxStorageUnavailableError";
  }
}
async function requirePrivateDocxStorage(dependencies: Pick<StorageDependencies, "getStorage"> & Partial<Pick<StorageDependencies, "putStorage">>) {
  if (dependencies.getStorage !== storageGet && dependencies.putStorage !== storagePut) return;
  if (!process.env.SERS_PRIVATE_STORAGE_DIR) throw new PrivateDocxStorageUnavailableError();
  try { await getConfiguredPrivateStorage(); } catch { throw new PrivateDocxStorageUnavailableError(); }
}
async function requirePrivatePdfOrFallbackStorage(dependencies: Pick<StorageDependencies, "getStorage"> & Partial<Pick<StorageDependencies, "putStorage">>) {
  if (dependencies.getStorage !== storageGet && dependencies.putStorage !== storagePut) return;
  if (process.env.SERS_PRIVATE_STORAGE_DIR) {
    try { await getConfiguredPrivateStorage(); } catch { throw new PrivateDocxStorageUnavailableError("تصدير PDF الخاص غير متاح حاليًا؛ يلزم تفعيل التخزين الخاص للمستندات"); }
    return;
  }
  if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
    throw new PrivateDocxStorageUnavailableError("تصدير PDF الخاص غير متاح حاليًا؛ يلزم تفعيل التخزين الخاص للمستندات");
  }
}
export class OutputArtifactUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "OutputArtifactUnavailableError"; }
}
const defaultStorage = { putStorage: storagePut, getStorage: storageGet };
const defaultPdf: PdfOutputDependencies = {
  ...defaultStorage,
  renderPdf: html => renderHtmlToPdf(html, {
    format: "A4",
    printBackground: true,
    margin: { top: "0", right: "0", bottom: "0", left: "0" },
    embedOnlyFonts: true,
  }),
};
const defaultDocx: DocxOutputDependencies = { ...defaultStorage, renderDocx: (snapshot, version) => withDocumentRenderBudget(async signal => {
  requireActive(signal);
  const bytes = await renderReportWorkVersionDocx(snapshot, version);
  requireActive(signal);
  return bytes;
}, RENDER_LIMITS.docxTimeoutMs) };

async function renderReportWorkVersionXlsxBuffer(snapshotValue: unknown, versionNumber: number): Promise<Buffer> {
  const coercedDiagPair = coerceDiagPairSnapshot(snapshotValue);
  if (coercedDiagPair) {
    snapshotValue = coercedDiagPair;
  }
  const snapshot = snapshotValue as { kind?: unknown; work?: { title?: string }; reportDraft?: Record<string, unknown>; assets?: ReportProjectionAsset[] };
  if (snapshot && snapshot.kind === "module_record") {
    const modSnap = snapshotValue as ModuleRecordFrozenSnapshot;
    const title = typeof modSnap.work?.title === "string" ? modSnap.work.title : modSnap.moduleTitleAr || "سجل مدرسي";
    const sectionRows = (modSnap.sections ?? []).map(s => ({
      section: s.title,
      content: [...(s.paragraphs ?? []), ...(s.items ?? [])].join(" | "),
    }));
    const tableSheets = (modSnap.tables ?? []).map((tbl, idx) => ({
      name: (tbl.title || `جدول ${idx + 1}`).slice(0, 31),
      columns: tbl.headers.map((h, cIdx) => ({ header: h, key: `c${cIdx}`, width: 24 })),
      rows: tbl.rows.map(r => Object.fromEntries(tbl.headers.map((_, cIdx) => [`c${cIdx}`, r[cIdx] ?? ""]))),
    }));
    const result = await exportStructuredXlsx({
      title: `${title}-v${versionNumber}`,
      kind: "report-metrics",
      sheets: [
        {
          name: "ملخص السجل",
          columns: [
            { header: "القسم", key: "section", width: 28 },
            { header: "المحتوى", key: "content", width: 56 },
          ],
          rows: sectionRows.length ? sectionRows : [{ section: modSnap.moduleTitleAr, content: title }],
        },
        ...tableSheets,
      ],
    });
    return result.buffer;
  }
  if (!snapshot || snapshot.kind !== "report" || !snapshot.reportDraft) {
    throw new OutputArtifactUnavailableError("تصدير XLSX متاح لنسخ التقارير والسجلات المعتمدة فقط");
  }
  const model = projectReportDocument({ reportDraft: snapshot.reportDraft, assets: snapshot.assets });
  const title = typeof snapshot.work?.title === "string" ? snapshot.work.title : "تقرير";
  const result = await exportStructuredXlsx({
    title: `${title}-v${versionNumber}`,
    kind: "report-metrics",
    sheets: [
      {
        name: "بيانات التقرير",
        columns: [
          { header: "البند", key: "label", width: 28 },
          { header: "المحتوى", key: "value", width: 56 },
        ],
        rows: model.fields.map(f => ({
          label: f.label,
          value: formatReportFieldValue(f.value),
        })),
      },
      ...(model.evidence.length > 0
        ? [{
            name: "الشواهد",
            columns: [
              { header: "الشاهد", key: "title", width: 32 },
              { header: "الدور", key: "role", width: 20 },
              { header: "الفحص التقني", key: "scan", width: 20 },
              { header: "التحقق البشري", key: "verification", width: 28 },
            ],
            rows: model.evidence.map(asset => ({
              title: asset.title ?? "شاهد",
              role: formatWorkAssetRoleAr(asset.role),
              scan: formatScanStatusAr(asset.scanStatus ?? (asset.kind === "file" ? "pending" : "not_applicable"), asset.kind),
              verification: formatVerificationStatusAr(asset.verificationStatus ?? "pending_review", asset.verifiedByName),
            })),
          }]
        : []),
    ],
  });
  return result.buffer;
}

async function renderReportWorkVersionPptxBuffer(snapshotValue: unknown, versionNumber: number): Promise<Buffer> {
  const snapshot = snapshotValue as { kind?: unknown; work?: { title?: string }; reportDraft?: Record<string, unknown>; assets?: ReportProjectionAsset[] };
  if (snapshot && snapshot.kind === "module_record") {
    const modSnap = snapshotValue as ModuleRecordFrozenSnapshot;
    const title = typeof modSnap.work?.title === "string" ? modSnap.work.title : modSnap.moduleTitleAr || "سجل مدرسي";
    const slides = (modSnap.sections ?? []).map(sec => ({
      title: sec.title,
      bullets: [...(sec.paragraphs ?? []), ...(sec.items ?? [])].slice(0, 8),
    }));
    const result = await exportStructuredPptx({
      title,
      subtitle: `${modSnap.moduleTitleAr} · نسخة ${versionNumber}`,
      kind: "report",
      slides: slides.length ? slides : [{ title, bullets: [modSnap.moduleTitleAr] }],
    });
    return result.buffer;
  }
  if (!snapshot || snapshot.kind !== "report" || !snapshot.reportDraft) {
    throw new OutputArtifactUnavailableError("تصدير PPTX متاح لنسخ التقارير المعتمدة فقط");
  }
  const model = projectReportDocument({ reportDraft: snapshot.reportDraft, assets: snapshot.assets });
  const title = typeof snapshot.work?.title === "string" ? snapshot.work.title : "تقرير";
  const fieldSlides = model.fields.map(field => ({
    title: field.label,
    bullets: formatReportFieldValue(field.value).split(/\r?\n/).filter(Boolean).slice(0, 8),
  }));
  const evidenceSlides = model.evidence.length > 0
    ? [{
        title: "الشواهد المعتمدة داخل التقرير",
        bullets: model.evidence.map((asset, idx) =>
          `${idx + 1}. ${asset.title ?? "شاهد"} (${formatWorkAssetRoleAr(asset.role)} — ${formatVerificationStatusAr(asset.verificationStatus ?? "pending_review", asset.verifiedByName)})`,
        ),
      }]
    : [];
  const result = await exportStructuredPptx({
    title,
    subtitle: `${model.template.label} · نسخة ${versionNumber}`,
    schoolName: model.identity.schoolName || undefined,
    presenter: model.identity.signers[0]?.name || undefined,
    kind: "report",
    slides: [...fieldSlides, ...evidenceSlides],
  });
  return result.buffer;
}

const defaultXlsx: XlsxOutputDependencies = { ...defaultStorage, renderXlsx: renderReportWorkVersionXlsxBuffer };
const defaultPptx: PptxOutputDependencies = { ...defaultStorage, renderPptx: renderReportWorkVersionPptxBuffer };

const rendererVersion = (type: ArtifactType) => {
  switch (type) {
    case "pdf": return REPORT_PDF_RENDERER_VERSION;
    case "docx": return REPORT_DOCX_RENDERER_VERSION;
    case "xlsx": return REPORT_XLSX_RENDERER_VERSION;
    case "pptx": return REPORT_PPTX_RENDERER_VERSION;
  }
};
const artifactMimeType = (type: ArtifactType) => {
  switch (type) {
    case "pdf": return "application/pdf";
    case "docx": return DOCX_MIME;
    case "xlsx": return XLSX_MIME_TYPE;
    case "pptx": return PPTX_MIME_TYPE;
  }
};
const artifactToken = (versionId: number, type: ArtifactType) => `artifact:v${versionId}:${type}:r${rendererVersion(type)}`;
export function recognizedRenderer(token: string | null, versionId: number, type: ArtifactType) {
  const match = token?.match(new RegExp(`^artifact:v${versionId}:${type}:r([1-9][0-9]*)$`));
  const revision = match ? Number(match[1]) : 0;
  return revision >= 1 && revision <= rendererVersion(type) ? revision : undefined;
}
export async function hasRevokedRendererArtifact(workVersionId: number, type: ArtifactType, workId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const revoked = await db.select({ token: outputs.token, storageKey: outputs.storageKey }).from(outputs).where(and(
    eq(outputs.workVersionId, workVersionId), eq(outputs.type, type), eq(outputs.visibility, "private"), isNotNull(outputs.revokedAt),
  ));
  const identity = new RegExp(`^outputs/work-${workId}/version-${workVersionId}/[a-f0-9]{64}[.]${type}$`);
  return revoked.some(output => recognizedRenderer(output.token, workVersionId, type) && output.storageKey && identity.test(output.storageKey));
}
async function assertNoRevokedRendererArtifact(workVersionId: number, type: ArtifactType, workId: number) {
  if (await hasRevokedRendererArtifact(workVersionId, type, workId)) throw new OutputArtifactUnavailableError("This WorkVersion output was revoked; create a new WorkVersion before generating another artifact");
}

function safeFileName(title: string, versionNumber: number, type: ArtifactType) {
  const normalized = title.normalize("NFKC").replace(/[\\/]+/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "").replace(/[^A-Za-z0-9\u0600-\u06FF\u0750-\u077F._ -]+/g, "").trim().slice(0, 90) || "report";
  return `${normalized}-v${versionNumber}.${type}`;
}
async function findRendererArtifact(userId: number, workVersionId: number, type: ArtifactType) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [candidate] = await db.select({ id: outputs.id }).from(outputs).where(and(
    eq(outputs.workVersionId, workVersionId), eq(outputs.type, type), eq(outputs.visibility, "private"), eq(outputs.token, artifactToken(workVersionId, type)),
  )).limit(1);
  return candidate ? getOutputRecordForUser(userId, candidate.id) : undefined;
}
async function buildDownloadResult(userId: number, outputId: number, type: ArtifactType, dependencies: Pick<StorageDependencies, "getStorage">, reused: boolean, fileSize?: number) {
  const output = await getOutputRecordForUser(userId, outputId);
  if (!output) return undefined;
  if (output.revokedAt) throw new OutputArtifactUnavailableError("Output has been revoked; create a new WorkVersion to generate a new artifact");
  if (output.expiresAt && output.expiresAt.getTime() <= Date.now()) throw new OutputArtifactUnavailableError("Output has expired");
  const actualRendererVersion = recognizedRenderer(output.token, output.workVersionId, type);
  const identity = output.storageKey?.match(new RegExp(`^outputs/work-${output.workId}/version-${output.workVersionId}/([a-f0-9]{64})[.]${type}$`));
  if (output.type !== type || output.visibility !== "private" || !output.storageKey || !actualRendererVersion || !identity) throw new OutputArtifactUnavailableError("Private artifact is not available");
  // A renderer upgrade must not restore access to a revoked version artifact.
  await assertNoRevokedRendererArtifact(output.workVersionId, type, output.workId);
  const version = await getWorkVersionForUser(userId, output.workVersionId);
  if (!version) return undefined;
  const snapshotTitle = (version.snapshot as { work?: { title?: unknown } }).work?.title;
  const title = typeof snapshotTitle === "string" ? snapshotTitle : output.workTitle;
  // Read the private object only to prove it is available; never return its
  // storage coordinate, hash, or provider URL to a browser client.
  await dependencies.getStorage(output.storageKey);
  return {
    outputId: output.id,
    workVersionId: output.workVersionId,
    versionNumber: output.versionNumber,
    type,
    filename: safeFileName(title, output.versionNumber, type),
    fileSize,
    downloadUrl: `/api/work-outputs/${output.id}/download`,
    reused,
  };
}
async function generateArtifact(userId: number, workVersionId: number, type: ArtifactType, dependencies: StorageDependencies,
  render: (snapshot: unknown, versionNumber: number) => Promise<Buffer>) {
  const version = await getWorkVersionForUser(userId, workVersionId, "write");
  if (!version) return undefined;
  await assertNoRevokedRendererArtifact(workVersionId, type, version.work.id);
  const existing = await findRendererArtifact(userId, workVersionId, type);
  if (existing) {
    if (existing.revokedAt) throw new OutputArtifactUnavailableError("This WorkVersion output was revoked; create a new WorkVersion before generating another artifact");
    if (!existing.storageKey) throw new OutputArtifactUnavailableError("Output generation is in progress or requires reconciliation");
    return buildDownloadResult(userId, existing.id, type, dependencies, true);
  }
  const buffer = await render(version.snapshot, version.versionNumber);
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 16 * 1024 * 1024) throw new OutputArtifactUnavailableError("Renderer returned an invalid artifact or exceeded the 16 MiB export limit");
  const contentHash = createHash("sha256").update(buffer).digest("hex");
  const storageKey = `outputs/work-${version.work.id}/version-${workVersionId}/${contentHash}.${type}`;
  await dependencies.putStorage(storageKey, buffer, artifactMimeType(type));
  let created;
  try {
    await assertNoRevokedRendererArtifact(workVersionId, type, version.work.id);
    created = await createOutputForUser(userId, { workVersionId, type, visibility: "private", token: artifactToken(workVersionId, type), storageKey });
  } catch (error) {
    const raced = await findRendererArtifact(userId, workVersionId, type);
    if (raced?.storageKey && !raced.revokedAt) return buildDownloadResult(userId, raced.id, type, dependencies, true);
    console.error("[output-reconciliation-required]", { workVersionId, type, contentHash, rendererVersion: rendererVersion(type) });
    throw error;
  }
  if (!created) {
    console.error("[output-reconciliation-required]", { workVersionId, type, contentHash, rendererVersion: rendererVersion(type) });
    return undefined;
  }
  return buildDownloadResult(userId, created.id, type, dependencies, false, buffer.length);
}
export async function generatePrivatePdfForWorkVersion(userId: number, workVersionId: number, dependencies: PdfOutputDependencies = defaultPdf) {
  await requirePrivatePdfOrFallbackStorage(dependencies);
  return generateArtifact(userId, workVersionId, "pdf", dependencies, (snapshot, version) => dependencies.renderPdf(renderReportWorkVersionHtml(snapshot, version)));
}
export async function getPrivatePdfDownloadForUser(userId: number, outputId: number, dependencies: Pick<StorageDependencies, "getStorage"> = defaultStorage) {
  await requirePrivatePdfOrFallbackStorage(dependencies);
  return buildDownloadResult(userId, outputId, "pdf", dependencies, true);
}
export async function generatePrivateDocxForWorkVersion(userId: number, workVersionId: number, dependencies: DocxOutputDependencies = defaultDocx) {
  await requirePrivateDocxStorage(dependencies);
  return generateArtifact(userId, workVersionId, "docx", dependencies, dependencies.renderDocx);
}
export async function getPrivateDocxDownloadForUser(userId: number, outputId: number, dependencies: Pick<StorageDependencies, "getStorage"> = defaultStorage) {
  await requirePrivateDocxStorage(dependencies);
  return buildDownloadResult(userId, outputId, "docx", dependencies, true);
}
export async function generatePrivateXlsxForWorkVersion(userId: number, workVersionId: number, dependencies: XlsxOutputDependencies = defaultXlsx) {
  await requirePrivateDocxStorage(dependencies);
  return generateArtifact(userId, workVersionId, "xlsx", dependencies, dependencies.renderXlsx);
}
export async function getPrivateXlsxDownloadForUser(userId: number, outputId: number, dependencies: Pick<StorageDependencies, "getStorage"> = defaultStorage) {
  await requirePrivateDocxStorage(dependencies);
  return buildDownloadResult(userId, outputId, "xlsx", dependencies, true);
}
export async function generatePrivatePptxForWorkVersion(userId: number, workVersionId: number, dependencies: PptxOutputDependencies = defaultPptx) {
  await requirePrivateDocxStorage(dependencies);
  return generateArtifact(userId, workVersionId, "pptx", dependencies, dependencies.renderPptx);
}
export async function getPrivatePptxDownloadForUser(userId: number, outputId: number, dependencies: Pick<StorageDependencies, "getStorage"> = defaultStorage) {
  await requirePrivateDocxStorage(dependencies);
  return buildDownloadResult(userId, outputId, "pptx", dependencies, true);
}

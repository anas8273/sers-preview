import { REPORT_IDENTITY_FIELDS, type ReportIdentity } from "@shared/report-appearance";
import { REPORT_TEMPLATE_DEFINITIONS, type ReportFieldDefinition, type ReportFieldValue } from "@shared/report-projection";

export type ReportDraftContent = {
  schemaVersion?: number;
  templateId: string;
  templateVersionId?: string;
  themeId: string;
  fontFamily: string;
  fields: Record<string, string>;
  evidenceAssetIds: number[];
  reportIdentity?: ReportIdentity;
  /** Historical v2 reports own this contract; never replace it from the live registry. */
  fieldDefinitions?: ReportFieldDefinition[];
};

export type ReportDraftContract = {
  schemaVersion: 2;
  templateVersionId: string;
  fieldDefinitions: ReportFieldDefinition[];
};

export type DraftSaveReceipt = { revision: number; updatedAt: string };
export type DraftAckMeta = {
  sent: ReportDraftContent;
  stillDirty: boolean;
  supersededByNewerEdit: boolean;
};

export type DraftConflictDiffEntry = {
  key: string;
  labelAr: string;
  localValue: string;
  serverValue: string;
};

type Write = (draft: ReportDraftContent, revision: number) => Promise<DraftSaveReceipt>;
type Acknowledged = (receipt: DraftSaveReceipt, meta: DraftAckMeta) => void;
type FlushOptions = {
  /** Checked before dispatching another queued write after a slow response returns (e.g. offline disconnect). */
  shouldContinue?: () => boolean;
};

/** One session per open report. Edits replace the content object and bump a
 * monotonic edit sequence so late/slow acknowledgements can NEVER overwrite
 * newer local edits, downgrade revisions, or fire duplicate parallel writes. */
export class ReportDraftSession {
  private confirmed: ReportDraftContent;
  private inFlight?: Promise<number>;
  private localEditSeq = 0;
  private confirmedEditSeq = 0;
  content: ReportDraftContent;
  revision: number;

  constructor(revision: number, confirmed: ReportDraftContent, initial = confirmed) {
    this.revision = revision;
    this.confirmed = confirmed;
    this.content = initial;
    if (initial !== confirmed) {
      this.localEditSeq = 1;
    }
  }

  get dirty() {
    return this.content !== this.confirmed;
  }

  get editSeq() {
    return this.localEditSeq;
  }

  get confirmedSeq() {
    return this.confirmedEditSeq;
  }

  get confirmedContent() {
    return this.confirmed;
  }

  get isFlushing() {
    return Boolean(this.inFlight);
  }

  edit(changes: Partial<ReportDraftContent>) {
    this.localEditSeq += 1;
    this.content = { ...this.content, ...changes };
    return this.content;
  }

  flush(write: Write, acknowledged: Acknowledged, options?: FlushOptions): Promise<number> {
    if (!this.inFlight) {
      this.inFlight = this.saveChanges(write, acknowledged, options)
        .finally(() => {
          this.inFlight = undefined;
        });
    }
    return this.inFlight;
  }

  /**
   * Rebase newer local edits onto a fresher server revision after inspecting a
   * conflict diff. Preserves `this.content` untouched so the next flush saves
   * local changes without silent overwrite or duplication.
   */
  rebaseOntoServer(serverRevision: number, serverConfirmed: ReportDraftContent) {
    if (serverRevision < this.revision) return false;
    this.revision = serverRevision;
    this.confirmed = serverConfirmed;
    if (this.content === serverConfirmed) {
      this.confirmedEditSeq = this.localEditSeq;
    }
    return true;
  }

  /**
   * Explicitly adopt the server's snapshot (discarding local edits). If
   * `expectedEditSeq` is provided and the user typed newer edits while the
   * server refetch was in flight, refuses silently wiping them and returns false.
   */
  adoptServerContent(
    serverRevision: number,
    serverConfirmed: ReportDraftContent,
    expectedEditSeq?: number,
  ): boolean {
    if (expectedEditSeq !== undefined && this.localEditSeq !== expectedEditSeq) {
      return false;
    }
    this.revision = Math.max(this.revision, serverRevision);
    this.confirmed = serverConfirmed;
    this.content = serverConfirmed;
    this.confirmedEditSeq = this.localEditSeq;
    return true;
  }

  private async saveChanges(write: Write, acknowledged: Acknowledged, options?: FlushOptions) {
    while (this.dirty) {
      if (options?.shouldContinue && !options.shouldContinue()) {
        break;
      }
      const sent = this.content;
      const sendSeq = this.localEditSeq;
      const baseRevision = this.revision;
      const receipt = await write(sent, baseRevision);
      // Guard against stale / out-of-order late responses that would regress revision.
      if (receipt.revision < baseRevision) {
        continue;
      }
      this.revision = receipt.revision;
      this.confirmed = sent;
      this.confirmedEditSeq = Math.max(this.confirmedEditSeq, sendSeq);
      const supersededByNewerEdit = this.localEditSeq > sendSeq || this.content !== sent;
      acknowledged(receipt, {
        sent,
        stillDirty: this.dirty,
        supersededByNewerEdit,
      });
      if (this.dirty && options?.shouldContinue && !options.shouldContinue()) {
        break;
      }
    }
    return this.revision;
  }
}

export function computeDraftConflictDiff(
  local: ReportDraftContent,
  server: ReportDraftContent,
  fieldDefinitions?: readonly ReportFieldDefinition[],
): DraftConflictDiffEntry[] {
  const diffs: DraftConflictDiffEntry[] = [];
  const labelMap = new Map<string, string>();
  const defs =
    fieldDefinitions ??
    local.fieldDefinitions ??
    server.fieldDefinitions ??
    REPORT_TEMPLATE_DEFINITIONS[local.templateId]?.fields ??
    REPORT_TEMPLATE_DEFINITIONS.custom.fields;
  for (const def of defs) {
    labelMap.set(def.key, def.label);
  }
  for (const def of REPORT_TEMPLATE_DEFINITIONS[server.templateId]?.fields ?? []) {
    if (!labelMap.has(def.key)) labelMap.set(def.key, def.label);
  }

  if (local.templateId !== server.templateId) {
    diffs.push({
      key: "__templateId",
      labelAr: "نوع التقرير",
      localValue: REPORT_TEMPLATE_DEFINITIONS[local.templateId]?.label ?? local.templateId,
      serverValue: REPORT_TEMPLATE_DEFINITIONS[server.templateId]?.label ?? server.templateId,
    });
  }
  if (local.themeId !== server.themeId) {
    diffs.push({
      key: "__themeId",
      labelAr: "الطابع البصري",
      localValue: local.themeId,
      serverValue: server.themeId,
    });
  }
  if (local.fontFamily !== server.fontFamily) {
    diffs.push({
      key: "__fontFamily",
      labelAr: "الخط",
      localValue: local.fontFamily,
      serverValue: server.fontFamily,
    });
  }

  for (const { key, label } of REPORT_IDENTITY_FIELDS) {
    const localVal = local.reportIdentity?.[key]?.trim() ?? "";
    const serverVal = server.reportIdentity?.[key]?.trim() ?? "";
    if (localVal !== serverVal) {
      diffs.push({
        key: `identity:${key}`,
        labelAr: label,
        localValue: localVal || "(فارغ)",
        serverValue: serverVal || "(فارغ)",
      });
    }
  }
  if (Boolean(local.reportIdentity?.ministryLogo) !== Boolean(server.reportIdentity?.ministryLogo)) {
    diffs.push({
      key: "identity:ministryLogo",
      labelAr: "شعار وزارة التعليم",
      localValue: local.reportIdentity?.ministryLogo ? "مُفعّل" : "غير مُفعّل",
      serverValue: server.reportIdentity?.ministryLogo ? "مُفعّل" : "غير مُفعّل",
    });
  }
  if ((local.reportIdentity?.schoolLogoPng ?? "") !== (server.reportIdentity?.schoolLogoPng ?? "")) {
    diffs.push({
      key: "identity:schoolLogoPng",
      labelAr: "شعار المدرسة",
      localValue: local.reportIdentity?.schoolLogoPng ? "مضاف" : "(فارغ)",
      serverValue: server.reportIdentity?.schoolLogoPng ? "مضاف" : "(فارغ)",
    });
  }

  const allFieldKeys = Array.from(new Set([...Object.keys(local.fields), ...Object.keys(server.fields)]));
  for (const key of allFieldKeys) {
    const localVal = (local.fields[key] ?? "").trim();
    const serverVal = (server.fields[key] ?? "").trim();
    if (localVal !== serverVal) {
      diffs.push({
        key: `field:${key}`,
        labelAr: labelMap.get(key) ?? key,
        localValue: localVal || "(فارغ)",
        serverValue: serverVal || "(فارغ)",
      });
    }
  }

  const localEvidence = local.evidenceAssetIds.join(",");
  const serverEvidence = server.evidenceAssetIds.join(",");
  if (localEvidence !== serverEvidence) {
    diffs.push({
      key: "__evidenceAssetIds",
      labelAr: "الشواهد المحددة",
      localValue: `${local.evidenceAssetIds.length} شاهد (${localEvidence || "لا يوجد"})`,
      serverValue: `${server.evidenceAssetIds.length} شاهد (${serverEvidence || "لا يوجد"})`,
    });
  }

  return diffs;
}

/** Keep the public type useful to tests and adapters without making callers
 * infer the shape of typed values from a live template registry. */
export type FrozenReportFieldValue = ReportFieldValue;

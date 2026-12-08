import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";
import type { ReportIdentity } from "@shared/report-appearance";
import type { ReportFieldDefinition } from "@shared/report-projection";

export function mergeUpdatedReportIdentity(
  existingIdentity: ReportIdentity | undefined,
  updates: { schoolName?: string; reportPreparer?: string },
): ReportIdentity | undefined {
  const schoolName = updates.schoolName?.trim() || undefined;
  const reportPreparer = updates.reportPreparer?.trim() || undefined;
  const schoolPrincipal = existingIdentity?.schoolPrincipal;
  const ministryLogo = existingIdentity?.ministryLogo;
  const schoolLogoPng = existingIdentity?.schoolLogoPng;
  if (
    !schoolPrincipal &&
    !ministryLogo &&
    !schoolLogoPng &&
    !schoolName &&
    !reportPreparer
  ) {
    return undefined;
  }
  return {
    version: "1",
    ...(schoolPrincipal ? { schoolPrincipal } : {}),
    ...(ministryLogo ? { ministryLogo } : {}),
    ...(schoolLogoPng ? { schoolLogoPng } : {}),
    ...(schoolName ? { schoolName } : {}),
    ...(reportPreparer ? { reportPreparer } : {}),
  };
}

export type MutableReportFieldDefinition = {
  key: string;
  label: string;
  type: ReportFieldDefinition["type"];
  placeholder?: string;
  options?: string[];
  maxLength?: number;
  rows?: number;
};

export function toMutableFieldDefinitions(
  defs: readonly ReportFieldDefinition[],
): MutableReportFieldDefinition[] {
  return defs.map(field => ({
    key: field.key,
    label: field.label,
    type: field.type,
    ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
    ...(field.options !== undefined ? { options: [...field.options] } : {}),
    ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
    ...(field.rows !== undefined ? { rows: field.rows } : {}),
  }));
}

export type StoredToolDraft<T> = {
  draft: T;
  updatedAt: string;
};

export function loadToolDraft<T>(storageKey: string): StoredToolDraft<T> | null {
  try {
    if (!localStorage.activeScope) return null;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredToolDraft<T>>;
    if (!parsed || typeof parsed !== "object" || !("draft" in parsed)) {
      return null;
    }
    return {
      draft: parsed.draft as T,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveToolDraftSync<T>(storageKey: string, draft: T): StoredToolDraft<T> | null {
  try {
    if (!localStorage.activeScope) return null;
    const payload: StoredToolDraft<T> = {
      draft,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(storageKey, JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

export async function saveToolDraftDurably<T>(storageKey: string, draft: T): Promise<StoredToolDraft<T> | null> {
  try {
    if (!localStorage.activeScope) return null;
    const payload: StoredToolDraft<T> = {
      draft,
      updatedAt: new Date().toISOString(),
    };
    await localStorage.setItemDurably(storageKey, JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

export function clearToolDraft(storageKey: string): void {
  try {
    if (!localStorage.activeScope) return;
    localStorage.removeItem(storageKey);
  } catch {
    // Ignore when vault is locked
  }
}

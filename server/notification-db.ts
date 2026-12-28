import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { and, desc, eq, isNull, like, or, sql } from "drizzle-orm";
import { notifications } from "../drizzle/domain-core";
import { notificationRuntimeStates } from "../drizzle/schema";
import { getDb } from "./db";

export const NOTIFICATION_RIYADH_TIMEZONE = "Asia/Riyadh" as const;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const POSITIVE_INT_RE = /^[1-9][0-9]*$/;
const CLOCK_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type NotificationTargetType =
  | "work"
  | "work_assignment"
  | "review"
  | "asset"
  | "share_grant"
  | "membership"
  | "organization"
  | string;

export type ReminderCancelReason = "completed" | "revoked" | "reassigned" | "cancelled";

export interface NotificationPreferences {
  remindersEnabled: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM in Asia/Riyadh
  quietHoursEnd: string;   // HH:MM in Asia/Riyadh
  timezone: typeof NOTIFICATION_RIYADH_TIMEZONE;
  mutedTypes: string[];
}

export interface ContextualReminderRecord {
  userId: number;
  notificationId: number | null;
  type: string;
  dedupeKey: string;
  title: string;
  body: string | null;
  targetType: string;
  targetId: string;
  targetPath: string | null;
  dueAt: Date | null;
  dueDateSourceLabel: string;
  status: "delivered" | "deferred_quiet_hours" | "cancelled";
  deliverAfter: Date | null;
  createdAt: Date;
  cancelledAt: Date | null;
  cancelReason: ReminderCancelReason | null;
}

export class NotificationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotificationValidationError";
  }
}

export class NotificationAccessError extends Error {
  constructor(message = "لا تملك صلاحية تعديل هذا الإشعار") {
    super(message);
    this.name = "NotificationAccessError";
  }
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  remindersEnabled: true,
  quietHoursEnabled: true,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  timezone: NOTIFICATION_RIYADH_TIMEZONE,
  mutedTypes: [],
};

// Durable runtime state layer for notification preferences, snoozes, contextual reminders,
// and cancelled target tombstones (P8.1 / P1-22).
// Backed by MySQL `notification_runtime_states` when DB is active, with bounded in-memory
// caches (FIFO eviction) and disk fallback ONLY when DB is inactive (eliminates event-loop
// blocking `writeFileSync` on every read/mutation in production).
const MAX_NOTIFICATION_CACHE_ENTRIES = 2_000;
const preferencesByUser = new Map<number, NotificationPreferences>();
const snoozeByUserAndNotif = new Map<string, Date>();
const reminderByUserAndDedupe = new Map<string, ContextualReminderRecord>();
const reminderByNotifId = new Map<number, ContextualReminderRecord>();
const cancelledTargets = new Map<string, { reason: ReminderCancelReason; cancelledAt: Date }>();

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxSize = MAX_NOTIFICATION_CACHE_ENTRIES): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

let diskHydrated = false;
let dbTableEnsured = false;

type SerializedNotificationDiskState = {
  version: 1;
  preferences: Record<string, NotificationPreferences>;
  snoozes: Record<string, string>;
  reminders: Record<
    string,
    Omit<ContextualReminderRecord, "dueAt" | "deliverAfter" | "createdAt" | "cancelledAt"> & {
      dueAt: string | null;
      deliverAfter: string | null;
      createdAt: string;
      cancelledAt: string | null;
    }
  >;
  cancelledTargets: Record<string, { reason: ReminderCancelReason; cancelledAt: string }>;
};

function getNotificationDiskStatePath(): string {
  const custom = process.env.SERS_NOTIFICATION_STATE_FILE?.trim();
  if (custom) return resolve(custom);
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return resolve(tmpdir(), `sers-notification-runtime-state-${process.pid}.json`);
  }
  return resolve(process.cwd(), ".sers-runtime", "notification-runtime-state.json");
}

function hydrateFromDiskIfNeeded(): void {
  if (diskHydrated) return;
  diskHydrated = true;
  const filePath = getNotificationDiskStatePath();
  if (!existsSync(filePath)) return;
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SerializedNotificationDiskState>;
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.preferences && typeof parsed.preferences === "object") {
      for (const [k, v] of Object.entries(parsed.preferences)) {
        const uid = Number(k);
        if (Number.isInteger(uid) && uid > 0 && v && typeof v === "object") {
          preferencesByUser.set(uid, {
            remindersEnabled: Boolean(v.remindersEnabled),
            quietHoursEnabled: Boolean(v.quietHoursEnabled),
            quietHoursStart:
              typeof v.quietHoursStart === "string" && CLOCK_TIME_RE.test(v.quietHoursStart)
                ? v.quietHoursStart
                : DEFAULT_PREFERENCES.quietHoursStart,
            quietHoursEnd:
              typeof v.quietHoursEnd === "string" && CLOCK_TIME_RE.test(v.quietHoursEnd)
                ? v.quietHoursEnd
                : DEFAULT_PREFERENCES.quietHoursEnd,
            timezone: NOTIFICATION_RIYADH_TIMEZONE,
            mutedTypes: Array.isArray(v.mutedTypes)
              ? v.mutedTypes.filter((t): t is string => typeof t === "string")
              : [],
          });
        }
      }
    }
    if (parsed.snoozes && typeof parsed.snoozes === "object") {
      for (const [k, iso] of Object.entries(parsed.snoozes)) {
        const d = new Date(iso);
        if (!Number.isNaN(d.getTime())) snoozeByUserAndNotif.set(k, d);
      }
    }
    if (parsed.reminders && typeof parsed.reminders === "object") {
      for (const [k, rec] of Object.entries(parsed.reminders)) {
        if (!rec || typeof rec !== "object") continue;
        const hydrated: ContextualReminderRecord = {
          ...rec,
          dueAt: rec.dueAt ? new Date(rec.dueAt) : null,
          deliverAfter: rec.deliverAfter ? new Date(rec.deliverAfter) : null,
          createdAt: new Date(rec.createdAt),
          cancelledAt: rec.cancelledAt ? new Date(rec.cancelledAt) : null,
        };
        reminderByUserAndDedupe.set(k, hydrated);
        if (hydrated.notificationId !== null) {
          reminderByNotifId.set(hydrated.notificationId, hydrated);
        }
      }
    }
    if (parsed.cancelledTargets && typeof parsed.cancelledTargets === "object") {
      for (const [k, entry] of Object.entries(parsed.cancelledTargets)) {
        if (!entry || typeof entry !== "object") continue;
        const d = new Date(entry.cancelledAt);
        if (!Number.isNaN(d.getTime())) {
          cancelledTargets.set(k, { reason: entry.reason, cancelledAt: d });
        }
      }
    }
  } catch {
    // Corrupted snapshot does not crash startup; fresh state will overwrite cleanly.
  }
}

function persistToDiskBestEffort(): void {
  try {
    const filePath = getNotificationDiskStatePath();
    mkdirSync(dirname(filePath), { recursive: true });
    const snapshot: SerializedNotificationDiskState = {
      version: 1,
      preferences: Object.fromEntries(
        Array.from(preferencesByUser.entries()).map(([uid, p]) => [String(uid), p]),
      ),
      snoozes: Object.fromEntries(
        Array.from(snoozeByUserAndNotif.entries()).map(([k, d]) => [k, d.toISOString()]),
      ),
      reminders: Object.fromEntries(
        Array.from(reminderByUserAndDedupe.entries()).map(([k, r]) => [
          k,
          {
            ...r,
            dueAt: r.dueAt ? r.dueAt.toISOString() : null,
            deliverAfter: r.deliverAfter ? r.deliverAfter.toISOString() : null,
            createdAt: r.createdAt.toISOString(),
            cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
          },
        ]),
      ),
      cancelledTargets: Object.fromEntries(
        Array.from(cancelledTargets.entries()).map(([k, v]) => [
          k,
          { reason: v.reason, cancelledAt: v.cancelledAt.toISOString() },
        ]),
      ),
    };
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(snapshot), "utf8");
    renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal in read-only sandboxes; DB persistence still applies when DB is active.
  }
}

async function ensureNotificationRuntimeTable(dbHandle: any): Promise<boolean> {
  if (!dbHandle || typeof dbHandle.execute !== "function") return false;
  if (dbTableEnsured) return true;
  try {
    await dbHandle.execute(sql`
      CREATE TABLE IF NOT EXISTS notification_runtime_states (
        stateKey varchar(191) NOT NULL,
        category enum('preference','snooze','reminder','cancelled_target') NOT NULL,
        userId int NULL,
        payloadJson json NOT NULL,
        updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (stateKey),
        INDEX notif_runtime_cat_user_idx (category, userId)
      )
    `);
    dbTableEnsured = true;
    return true;
  } catch {
    return false;
  }
}

async function upsertDbRuntimeState(
  dbHandle: any,
  input: {
    stateKey: string;
    category: "preference" | "snooze" | "reminder" | "cancelled_target";
    userId: number | null;
    payloadJson: Record<string, unknown>;
  },
): Promise<void> {
  if (!dbHandle || typeof dbHandle.insert !== "function" || typeof dbHandle.execute !== "function") {
    return;
  }
  try {
    const ok = await ensureNotificationRuntimeTable(dbHandle);
    if (!ok) return;
    await dbHandle
      .insert(notificationRuntimeStates)
      .values({
        stateKey: input.stateKey.slice(0, 191),
        category: input.category,
        userId: input.userId,
        payloadJson: input.payloadJson,
      })
      .onDuplicateKeyUpdate({
        set: {
          payloadJson: input.payloadJson,
          updatedAt: sql`CURRENT_TIMESTAMP`,
        },
      });
  } catch {
    // Disk fallback remains durable if DB table is unavailable in mocked tests.
  }
}

async function deleteDbRuntimeState(dbHandle: any, stateKey: string): Promise<void> {
  if (!dbHandle || typeof dbHandle.delete !== "function" || typeof dbHandle.execute !== "function") {
    return;
  }
  try {
    const ok = await ensureNotificationRuntimeTable(dbHandle);
    if (!ok) return;
    await dbHandle
      .delete(notificationRuntimeStates)
      .where(eq(notificationRuntimeStates.stateKey, stateKey.slice(0, 191)));
  } catch {
    // Best-effort cleanup
  }
}

async function loadDbRuntimeStateRow(
  dbHandle: any,
  stateKey: string,
): Promise<Record<string, unknown> | null> {
  if (!dbHandle || typeof dbHandle.select !== "function" || typeof dbHandle.execute !== "function") {
    return null;
  }
  try {
    const ok = await ensureNotificationRuntimeTable(dbHandle);
    if (!ok) return null;
    const boundedKey = stateKey.slice(0, 191);
    const [row] = await dbHandle
      .select({
        stateKey: notificationRuntimeStates.stateKey,
        payloadJson: notificationRuntimeStates.payloadJson,
      })
      .from(notificationRuntimeStates)
      .where(eq(notificationRuntimeStates.stateKey, boundedKey))
      .limit(1);
    return row &&
      row.stateKey === boundedKey &&
      row.payloadJson &&
      typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Simulates a full server process restart by clearing ONLY the in-memory caches
 * while keeping durable MySQL / disk persistence intact.
 */
export function simulateNotificationProcessRestartForTests(): void {
  preferencesByUser.clear();
  snoozeByUserAndNotif.clear();
  reminderByUserAndDedupe.clear();
  reminderByNotifId.clear();
  cancelledTargets.clear();
  diskHydrated = false;
  dbTableEnsured = false;
}

export function resetNotificationRuntimeStateForTests(): void {
  preferencesByUser.clear();
  snoozeByUserAndNotif.clear();
  reminderByUserAndDedupe.clear();
  reminderByNotifId.clear();
  cancelledTargets.clear();
  diskHydrated = true;
  try {
    const filePath = getNotificationDiskStatePath();
    if (existsSync(filePath)) rmSync(filePath, { force: true });
  } catch {
    // ignore cleanup errors
  }
}

function snoozeKey(userId: number, notificationId: number): string {
  return `${userId}:${notificationId}`;
}

function dedupeStoreKey(userId: number, dedupeKey: string): string {
  return `${userId}::${dedupeKey}`;
}

function targetCancelKey(targetType: string, targetId: string, userId?: number): string {
  return userId !== undefined
    ? `u:${userId}:${targetType}:${targetId}`
    : `all:${targetType}:${targetId}`;
}

/**
 * Exact deep-link resolver for notifications (`A29`, `X006`).
 * Always routes directly to the specific assignment, review, asset, or work item
 * when a valid positive numeric targetId is present rather than dropping to generic lists.
 */
export function resolveNotificationTargetPath(
  targetType: string | null | undefined,
  targetId: string | null | undefined,
): string | undefined {
  const cleanId = typeof targetId === "string" ? targetId.trim() : "";
  const hasNumericId = POSITIVE_INT_RE.test(cleanId);

  if (targetType === "work_assignment") {
    return hasNumericId ? `/modules/leadership?assignmentId=${cleanId}` : "/modules/leadership";
  }
  if (targetType === "review") {
    return hasNumericId ? `/reviews?reviewId=${cleanId}` : "/reviews";
  }
  if (targetType === "asset") {
    return hasNumericId ? `/evidence?assetId=${cleanId}` : "/evidence";
  }
  if (targetType === "share_grant") {
    return hasNumericId ? `/evidence?shareGrantId=${cleanId}` : "/evidence";
  }
  if (targetType === "work") {
    return hasNumericId ? `/work/${cleanId}` : undefined;
  }
  if (targetType === "membership" || targetType === "organization") {
    return "/account";
  }
  return undefined;
}

export function isValidClockTime(value: string): boolean {
  return CLOCK_TIME_RE.test(value.trim());
}

function parseClockMinutes(value: string): number {
  const match = CLOCK_TIME_RE.exec(value.trim());
  if (!match) {
    throw new NotificationValidationError("صيغة وقت الهدوء غير صالحة (استخدم HH:MM بنظام 24 ساعة)");
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function getRiyadhClockParts(date: Date): {
  ymd: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
} {
  const shifted = new Date(date.getTime() + RIYADH_OFFSET_MS);
  const ymd = shifted.toISOString().slice(0, 10);
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  return {
    ymd,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

export function isWithinQuietHours(
  now: Date,
  prefs: Pick<NotificationPreferences, "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd">,
): boolean {
  if (!prefs.quietHoursEnabled) return false;
  const startMin = parseClockMinutes(prefs.quietHoursStart);
  const endMin = parseClockMinutes(prefs.quietHoursEnd);
  if (startMin === endMin) return false;

  const { minutesOfDay } = getRiyadhClockParts(now);
  if (startMin > endMin) {
    // Overnight window, e.g. 22:00 -> 07:00 Riyadh time
    return minutesOfDay >= startMin || minutesOfDay < endMin;
  }
  // Same-day window, e.g. 13:00 -> 15:00 Riyadh time
  return minutesOfDay >= startMin && minutesOfDay < endMin;
}

export function nextAllowedDeliveryTime(
  now: Date,
  prefs: Pick<NotificationPreferences, "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd">,
): Date {
  if (!isWithinQuietHours(now, prefs)) return now;
  const endMin = parseClockMinutes(prefs.quietHoursEnd);
  const endHour = Math.floor(endMin / 60);
  const endMinute = endMin % 60;
  const { ymd, minutesOfDay } = getRiyadhClockParts(now);

  const hh = String(endHour).padStart(2, "0");
  const mm = String(endMinute).padStart(2, "0");
  const sameDayEnd = new Date(`${ymd}T${hh}:${mm}:00+03:00`);
  if (minutesOfDay < endMin) {
    return sameDayEnd;
  }
  return new Date(sameDayEnd.getTime() + 86_400_000);
}

export function getNotificationPreferencesForUser(userId: number): NotificationPreferences {
  hydrateFromDiskIfNeeded();
  const existing = preferencesByUser.get(userId);
  if (!existing) {
    return { ...DEFAULT_PREFERENCES, mutedTypes: [...DEFAULT_PREFERENCES.mutedTypes] };
  }
  return { ...existing, mutedTypes: [...existing.mutedTypes] };
}

export async function loadNotificationPreferencesForUser(
  userId: number,
): Promise<NotificationPreferences> {
  const db = await getDb();
  if (db) {
    const row = await loadDbRuntimeStateRow(db, `pref:${userId}`);
    if (row) {
      const hydrated: NotificationPreferences = {
        remindersEnabled:
          typeof row.remindersEnabled === "boolean"
            ? row.remindersEnabled
            : DEFAULT_PREFERENCES.remindersEnabled,
        quietHoursEnabled:
          typeof row.quietHoursEnabled === "boolean"
            ? row.quietHoursEnabled
            : DEFAULT_PREFERENCES.quietHoursEnabled,
        quietHoursStart:
          typeof row.quietHoursStart === "string" && CLOCK_TIME_RE.test(row.quietHoursStart)
            ? row.quietHoursStart
            : DEFAULT_PREFERENCES.quietHoursStart,
        quietHoursEnd:
          typeof row.quietHoursEnd === "string" && CLOCK_TIME_RE.test(row.quietHoursEnd)
            ? row.quietHoursEnd
            : DEFAULT_PREFERENCES.quietHoursEnd,
        timezone: NOTIFICATION_RIYADH_TIMEZONE,
        mutedTypes: Array.isArray(row.mutedTypes)
          ? row.mutedTypes.filter((t): t is string => typeof t === "string")
          : [],
      };
      // Read path NEVER performs synchronous writeFileSync (P1-22)
      setBoundedMapEntry(preferencesByUser, userId, hydrated);
      return { ...hydrated, mutedTypes: [...hydrated.mutedTypes] };
    }
  }
  return getNotificationPreferencesForUser(userId);
}

function buildUpdatedPreferences(
  current: NotificationPreferences,
  patch: Partial<Omit<NotificationPreferences, "timezone">>,
): NotificationPreferences {
  const nextStart = patch.quietHoursStart !== undefined ? patch.quietHoursStart.trim() : current.quietHoursStart;
  const nextEnd = patch.quietHoursEnd !== undefined ? patch.quietHoursEnd.trim() : current.quietHoursEnd;
  if (!isValidClockTime(nextStart) || !isValidClockTime(nextEnd)) {
    throw new NotificationValidationError("صيغة وقت الهدوء غير صالحة (استخدم HH:MM مثل 22:00 و 07:00)");
  }

  const nextMuted = patch.mutedTypes !== undefined
    ? Array.from(new Set(patch.mutedTypes.map(v => v.trim()).filter(Boolean))).slice(0, 30)
    : current.mutedTypes;

  return {
    remindersEnabled: patch.remindersEnabled ?? current.remindersEnabled,
    quietHoursEnabled: patch.quietHoursEnabled ?? current.quietHoursEnabled,
    quietHoursStart: nextStart,
    quietHoursEnd: nextEnd,
    timezone: NOTIFICATION_RIYADH_TIMEZONE,
    mutedTypes: nextMuted,
  };
}

export function updateNotificationPreferencesForUser(
  userId: number,
  patch: Partial<Omit<NotificationPreferences, "timezone">>,
): NotificationPreferences {
  hydrateFromDiskIfNeeded();
  const current = getNotificationPreferencesForUser(userId);
  const updated = buildUpdatedPreferences(current, patch);
  setBoundedMapEntry(preferencesByUser, userId, updated);
  persistToDiskBestEffort();
  return { ...updated, mutedTypes: [...updated.mutedTypes] };
}

export async function saveNotificationPreferencesForUser(
  userId: number,
  patch: Partial<Omit<NotificationPreferences, "timezone">>,
): Promise<NotificationPreferences> {
  const current = await loadNotificationPreferencesForUser(userId);
  const updated = buildUpdatedPreferences(current, patch);
  setBoundedMapEntry(preferencesByUser, userId, updated);
  const db = await getDb();
  if (db) {
    await upsertDbRuntimeState(db, {
      stateKey: `pref:${userId}`,
      category: "preference",
      userId,
      payloadJson: updated as unknown as Record<string, unknown>,
    });
  } else {
    persistToDiskBestEffort();
  }
  return { ...updated, mutedTypes: [...updated.mutedTypes] };
}

export async function snoozeNotificationForUser(
  userId: number,
  input: { id: number; minutes?: number; until?: Date; now?: Date },
): Promise<{ success: true; id: number; snoozedUntil: string }> {
  const now = input.now ?? new Date();
  let snoozedUntil: Date;
  if (input.until) {
    if (!Number.isFinite(input.until.getTime()) || input.until.getTime() <= now.getTime()) {
      throw new NotificationValidationError("وقت تأجيل التذكير يجب أن يكون في المستقبل");
    }
    snoozedUntil = input.until;
  } else {
    const minutes = input.minutes ?? 60;
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 7 * 24 * 60) {
      throw new NotificationValidationError("مدة التأجيل يجب أن تكون بين 5 دقائق و7 أيام");
    }
    snoozedUntil = new Date(now.getTime() + Math.round(minutes) * 60_000);
  }

  const db = await getDb();
  if (db) {
    const [row] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.id, input.id), eq(notifications.userId, userId)))
      .limit(1);
    if (!row) {
      throw new NotificationAccessError("الإشعار غير موجود أو لا يخص حسابك");
    }
  }

  const sKey = snoozeKey(userId, input.id);
  setBoundedMapEntry(snoozeByUserAndNotif, sKey, snoozedUntil);
  if (db) {
    await upsertDbRuntimeState(db, {
      stateKey: `snooze:${sKey}`,
      category: "snooze",
      userId,
      payloadJson: { notificationId: input.id, snoozedUntil: snoozedUntil.toISOString() },
    });
  } else {
    persistToDiskBestEffort();
  }
  return {
    success: true,
    id: input.id,
    snoozedUntil: snoozedUntil.toISOString(),
  };
}

export async function unsnoozeNotificationForUser(
  userId: number,
  notificationId: number,
): Promise<{ success: true; id: number }> {
  const sKey = snoozeKey(userId, notificationId);
  snoozeByUserAndNotif.delete(sKey);
  const db = await getDb();
  if (db) {
    await deleteDbRuntimeState(db, `snooze:${sKey}`);
  } else {
    hydrateFromDiskIfNeeded();
    snoozeByUserAndNotif.delete(sKey);
    persistToDiskBestEffort();
  }
  return { success: true, id: notificationId };
}

export async function scheduleContextualReminderForUser(input: {
  userId: number;
  type?: string;
  dedupeKey: string;
  title: string;
  body?: string | null;
  targetType: NotificationTargetType;
  targetId: string;
  dueAt?: Date | null;
  dueDateSourceLabel: string;
  now?: Date;
  tx?: any;
}): Promise<{
  status:
    | "delivered"
    | "deferred_quiet_hours"
    | "deduplicated"
    | "suppressed_opt_out"
    | "cancelled_target";
  delivered: boolean;
  notificationId: number | null;
  deliverAfter: Date | null;
  targetPath: string | null;
  dueDateSourceLabel: string;
  reminder?: ContextualReminderRecord;
}> {
  hydrateFromDiskIfNeeded();
  const now = input.now ?? new Date();
  const dedupeKey = input.dedupeKey.trim();
  const dueDateSourceLabel = input.dueDateSourceLabel.trim();
  if (!dedupeKey) {
    throw new NotificationValidationError("مفتاح منع التكرار مطلوب للتذكير");
  }
  if (!dueDateSourceLabel) {
    throw new NotificationValidationError("يجب توضيح مصدر تاريخ الاستحقاق للتذكير");
  }
  const type = input.type?.trim() || "contextual_reminder";
  const targetId = String(input.targetId).trim();
  const targetPath = resolveNotificationTargetPath(input.targetType, targetId) ?? null;

  const dbCheckHandle = input.tx ?? (await getDb());
  const userCancelKey = targetCancelKey(input.targetType, targetId, input.userId);
  const globalCancelKey = targetCancelKey(input.targetType, targetId);
  if (dbCheckHandle && !cancelledTargets.has(userCancelKey) && !cancelledTargets.has(globalCancelKey)) {
    const dbCancel =
      (await loadDbRuntimeStateRow(dbCheckHandle, `cancel:${userCancelKey}`)) ??
      (await loadDbRuntimeStateRow(dbCheckHandle, `cancel:${globalCancelKey}`));
    if (dbCancel) {
      cancelledTargets.set(userCancelKey, {
        reason: (dbCancel.reason as ReminderCancelReason) ?? "cancelled",
        cancelledAt: new Date(String(dbCancel.cancelledAt ?? now.toISOString())),
      });
    }
  }

  // Stop immediately if target task was already completed, revoked, or reassigned.
  if (
    cancelledTargets.has(userCancelKey) ||
    cancelledTargets.has(globalCancelKey)
  ) {
    return {
      status: "cancelled_target",
      delivered: false,
      notificationId: null,
      deliverAfter: null,
      targetPath,
      dueDateSourceLabel,
    };
  }

  // Respect opt-out and category mute preferences (hydrate from DB if available).
  const prefs = dbCheckHandle
    ? await loadNotificationPreferencesForUser(input.userId)
    : getNotificationPreferencesForUser(input.userId);
  if (!prefs.remindersEnabled || prefs.mutedTypes.includes(type)) {
    return {
      status: "suppressed_opt_out",
      delivered: false,
      notificationId: null,
      deliverAfter: null,
      targetPath,
      dueDateSourceLabel,
    };
  }

  // Deduplication check before quiet-hours or DB write.
  const dKey = dedupeStoreKey(input.userId, dedupeKey);
  const existing = reminderByUserAndDedupe.get(dKey);
  if (existing && existing.status !== "cancelled") {
    return {
      status: "deduplicated",
      delivered: false,
      notificationId: existing.notificationId,
      deliverAfter: existing.deliverAfter,
      targetPath,
      dueDateSourceLabel,
      reminder: existing,
    };
  }

  // Quiet hours check (Asia/Riyadh): defer rather than waking the user.
  if (isWithinQuietHours(now, prefs)) {
    const deliverAfter = nextAllowedDeliveryTime(now, prefs);
    const deferred: ContextualReminderRecord = {
      userId: input.userId,
      notificationId: null,
      type,
      dedupeKey,
      title: input.title.trim(),
      body: input.body?.trim() || null,
      targetType: input.targetType,
      targetId,
      targetPath,
      dueAt: input.dueAt ?? null,
      dueDateSourceLabel,
      status: "deferred_quiet_hours",
      deliverAfter,
      createdAt: now,
      cancelledAt: null,
      cancelReason: null,
    };
    setBoundedMapEntry(reminderByUserAndDedupe, dKey, deferred);
    if (dbCheckHandle) {
      await upsertDbRuntimeState(dbCheckHandle, {
        stateKey: `rem:${dKey}`,
        category: "reminder",
        userId: input.userId,
        payloadJson: {
          ...deferred,
          dueAt: deferred.dueAt ? deferred.dueAt.toISOString() : null,
          deliverAfter: deferred.deliverAfter ? deferred.deliverAfter.toISOString() : null,
          createdAt: deferred.createdAt.toISOString(),
          cancelledAt: null,
        },
      });
    } else {
      persistToDiskBestEffort();
    }
    return {
      status: "deferred_quiet_hours",
      delivered: false,
      notificationId: null,
      deliverAfter,
      targetPath,
      dueDateSourceLabel,
      reminder: deferred,
    };
  }

  // Deliver notification (DB-backed when available, always deduplicated by userId + dedupeKey).
  const dbHandle = input.tx ?? (await getDb());
  let notificationId: number | null = null;
  const formattedBody = input.body?.trim()
    ? `${input.body.trim()} — مصدر الموعد: ${dueDateSourceLabel}`
    : `مصدر الموعد: ${dueDateSourceLabel}`;

  if (dbHandle) {
    const [existingRow] = await dbHandle
      .select({ id: notifications.id, readAt: notifications.readAt })
      .from(notifications)
      .where(and(eq(notifications.userId, input.userId), eq(notifications.dedupeKey, dedupeKey)))
      .limit(1);

    if (existingRow) {
      notificationId = Number(existingRow.id);
      const record: ContextualReminderRecord = {
        userId: input.userId,
        notificationId,
        type,
        dedupeKey,
        title: input.title.trim(),
        body: formattedBody,
        targetType: input.targetType,
        targetId,
        targetPath,
        dueAt: input.dueAt ?? null,
        dueDateSourceLabel,
        status: "delivered",
        deliverAfter: null,
        createdAt: now,
        cancelledAt: null,
        cancelReason: null,
      };
      setBoundedMapEntry(reminderByUserAndDedupe, dKey, record);
      setBoundedMapEntry(reminderByNotifId, notificationId, record);
      return {
        status: "deduplicated",
        delivered: false,
        notificationId,
        deliverAfter: null,
        targetPath,
        dueDateSourceLabel,
        reminder: record,
      };
    }

    const [inserted] = await dbHandle.insert(notifications).values({
      userId: input.userId,
      type,
      dedupeKey,
      title: input.title.trim(),
      body: formattedBody,
      targetType: input.targetType,
      targetId,
    });
    notificationId = Number(inserted?.insertId ?? 0) || null;
  }

  const record: ContextualReminderRecord = {
    userId: input.userId,
    notificationId,
    type,
    dedupeKey,
    title: input.title.trim(),
    body: formattedBody,
    targetType: input.targetType,
    targetId,
    targetPath,
    dueAt: input.dueAt ?? null,
    dueDateSourceLabel,
    status: "delivered",
    deliverAfter: null,
    createdAt: now,
    cancelledAt: null,
    cancelReason: null,
  };
  setBoundedMapEntry(reminderByUserAndDedupe, dKey, record);
  if (notificationId !== null) {
    setBoundedMapEntry(reminderByNotifId, notificationId, record);
  }
  if (dbHandle) {
    await upsertDbRuntimeState(dbHandle, {
      stateKey: `rem:${dKey}`,
      category: "reminder",
      userId: input.userId,
      payloadJson: {
        ...record,
        dueAt: record.dueAt ? record.dueAt.toISOString() : null,
        deliverAfter: null,
        createdAt: record.createdAt.toISOString(),
        cancelledAt: null,
      },
    });
  } else {
    persistToDiskBestEffort();
  }

  return {
    status: "delivered",
    delivered: true,
    notificationId,
    deliverAfter: null,
    targetPath,
    dueDateSourceLabel,
    reminder: record,
  };
}

/**
 * Automatically cancels all active, deferred, or snoozed contextual reminders
 * when the underlying task is completed, revoked, or reassigned (`A29`).
 */
export async function cancelContextualRemindersForTarget(input: {
  targetType: NotificationTargetType;
  targetId: string;
  userId?: number;
  reason: ReminderCancelReason;
  tx?: any;
  now?: Date;
}): Promise<{
  cancelledCount: number;
  reason: ReminderCancelReason;
  targetType: string;
  targetId: string;
}> {
  const dbHandle = input.tx ?? (await getDb());
  if (!dbHandle) hydrateFromDiskIfNeeded();
  const now = input.now ?? new Date();
  const targetId = String(input.targetId).trim();
  const cKey = targetCancelKey(input.targetType, targetId, input.userId);
  setBoundedMapEntry(cancelledTargets, cKey, {
    reason: input.reason,
    cancelledAt: now,
  });

  let cancelledCount = 0;
  for (const record of Array.from(reminderByUserAndDedupe.values())) {
    if (record.status === "cancelled") continue;
    if (record.targetType !== input.targetType || record.targetId !== targetId) continue;
    if (input.userId !== undefined && record.userId !== input.userId) continue;

    record.status = "cancelled";
    record.cancelledAt = now;
    record.cancelReason = input.reason;
    if (record.notificationId !== null) {
      snoozeByUserAndNotif.delete(snoozeKey(record.userId, record.notificationId));
    }
    cancelledCount += 1;
  }

  if (dbHandle) {
    await upsertDbRuntimeState(dbHandle, {
      stateKey: `cancel:${cKey}`,
      category: "cancelled_target",
      userId: input.userId ?? null,
      payloadJson: {
        targetType: input.targetType,
        targetId,
        reason: input.reason,
        cancelledAt: now.toISOString(),
      },
    });
  } else {
    persistToDiskBestEffort();
  }
  if (dbHandle && typeof dbHandle.update === "function") {
    const conditions = [
      eq(notifications.targetType, input.targetType),
      eq(notifications.targetId, targetId),
      isNull(notifications.readAt),
      or(
        eq(notifications.type, "contextual_reminder"),
        like(notifications.type, "reminder_%"),
      ),
    ];
    if (input.userId !== undefined) {
      conditions.push(eq(notifications.userId, input.userId));
    }
    const result = await dbHandle
      .update(notifications)
      .set({ readAt: now })
      .where(and(...conditions));
    const candidate = Array.isArray(result) ? result[0] : result;
    const dbAffected =
      candidate && typeof candidate === "object" && "affectedRows" in candidate
        ? Number((candidate as { affectedRows?: number }).affectedRows ?? 0)
        : 0;
    if (dbAffected > cancelledCount) {
      cancelledCount = dbAffected;
    }
  }

  return {
    cancelledCount,
    reason: input.reason,
    targetType: input.targetType,
    targetId,
  };
}

/**
 * Promotes quiet-hours deferred reminders whose `deliverAfter <= now` into durable
 * `notifications` rows so reminders created overnight are never black-holed (P1-22).
 */
export async function flushDueDeferredRemindersForUser(
  userId: number,
  options?: { now?: Date; dbHandle?: any },
): Promise<{ promoted: number }> {
  const now = options?.now ?? new Date();
  const db = options?.dbHandle ?? (await getDb());
  let promoted = 0;

  const dueReminders: ContextualReminderRecord[] = [];
  for (const rec of Array.from(reminderByUserAndDedupe.values())) {
    if (rec.userId !== userId) continue;
    if (rec.status !== "deferred_quiet_hours") continue;
    if (!rec.deliverAfter || rec.deliverAfter.getTime() > now.getTime()) continue;
    const userCancelKey = targetCancelKey(rec.targetType, rec.targetId, userId);
    const globalCancelKey = targetCancelKey(rec.targetType, rec.targetId);
    if (cancelledTargets.has(userCancelKey) || cancelledTargets.has(globalCancelKey)) {
      rec.status = "cancelled";
      rec.cancelledAt = now;
      continue;
    }
    dueReminders.push(rec);
  }

  if (dueReminders.length === 0) return { promoted: 0 };

  const prefs = db
    ? await loadNotificationPreferencesForUser(userId)
    : getNotificationPreferencesForUser(userId);

  for (const rec of dueReminders) {
    if (!prefs.remindersEnabled || prefs.mutedTypes.includes(rec.type)) continue;
    const formattedBody = rec.body?.trim()
      ? (rec.body.includes("مصدر الموعد:") ? rec.body : `${rec.body.trim()} — مصدر الموعد: ${rec.dueDateSourceLabel}`)
      : `مصدر الموعد: ${rec.dueDateSourceLabel}`;

    let notificationId: number | null = rec.notificationId;
    if (db && typeof db.select === "function" && typeof db.insert === "function") {
      try {
        const [existingRow] = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(eq(notifications.userId, userId), eq(notifications.dedupeKey, rec.dedupeKey)))
          .limit(1);
        if (existingRow) {
          notificationId = Number(existingRow.id);
        } else {
          const [inserted] = await db.insert(notifications).values({
            userId,
            type: rec.type,
            dedupeKey: rec.dedupeKey,
            title: rec.title,
            body: formattedBody,
            targetType: rec.targetType,
            targetId: rec.targetId,
          });
          notificationId = Number(inserted?.insertId ?? 0) || null;
        }
      } catch {
        continue;
      }
    }

    rec.status = "delivered";
    rec.notificationId = notificationId;
    rec.body = formattedBody;
    rec.deliverAfter = null;
    const dKey = dedupeStoreKey(userId, rec.dedupeKey);
    setBoundedMapEntry(reminderByUserAndDedupe, dKey, rec);
    if (notificationId !== null) {
      setBoundedMapEntry(reminderByNotifId, notificationId, rec);
    }
    if (db) {
      await upsertDbRuntimeState(db, {
        stateKey: `rem:${dKey}`,
        category: "reminder",
        userId,
        payloadJson: {
          ...rec,
          dueAt: rec.dueAt ? rec.dueAt.toISOString() : null,
          deliverAfter: null,
          createdAt: rec.createdAt.toISOString(),
          cancelledAt: null,
        },
      });
    } else {
      persistToDiskBestEffort();
    }
    promoted += 1;
  }

  return { promoted };
}

export async function listNotificationsForUser(
  userId: number,
  options?: { includeSnoozed?: boolean; unreadOnly?: boolean; limit?: number; now?: Date },
) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const now = options?.now ?? new Date();
  const includeSnoozed = options?.includeSnoozed ?? true;
  const unreadOnly = options?.unreadOnly ?? false;
  const requestedLimit = Math.min(Math.max(1, Math.trunc(options?.limit ?? 100)), 200);
  const fetchLimit = Math.min(Math.max(requestedLimit * 2, 100), 250);

  // Hydrate durable user snoozes & reminders from DB (indexed on userId)
  if (await ensureNotificationRuntimeTable(db)) {
    try {
      const stateRows = await db
        .select({
          stateKey: notificationRuntimeStates.stateKey,
          category: notificationRuntimeStates.category,
          payloadJson: notificationRuntimeStates.payloadJson,
        })
        .from(notificationRuntimeStates)
        .where(eq(notificationRuntimeStates.userId, userId));
      for (const s of stateRows) {
        const payload = s.payloadJson as Record<string, unknown> | null;
        if (!payload) continue;
        if (s.category === "snooze" && typeof payload.snoozedUntil === "string") {
          const notifId = Number(payload.notificationId);
          const until = new Date(payload.snoozedUntil);
          if (Number.isInteger(notifId) && !Number.isNaN(until.getTime())) {
            setBoundedMapEntry(snoozeByUserAndNotif, snoozeKey(userId, notifId), until);
          }
        } else if (s.category === "reminder" && typeof payload.dedupeKey === "string") {
          const rec: ContextualReminderRecord = {
            userId,
            notificationId:
              typeof payload.notificationId === "number" ? payload.notificationId : null,
            type: String(payload.type ?? "contextual_reminder"),
            dedupeKey: payload.dedupeKey,
            title: String(payload.title ?? ""),
            body: typeof payload.body === "string" ? payload.body : null,
            targetType: String(payload.targetType ?? ""),
            targetId: String(payload.targetId ?? ""),
            targetPath: typeof payload.targetPath === "string" ? payload.targetPath : null,
            dueAt: typeof payload.dueAt === "string" ? new Date(payload.dueAt) : null,
            dueDateSourceLabel: String(payload.dueDateSourceLabel ?? ""),
            status: (payload.status as ContextualReminderRecord["status"]) ?? "delivered",
            deliverAfter:
              typeof payload.deliverAfter === "string" ? new Date(payload.deliverAfter) : null,
            createdAt:
              typeof payload.createdAt === "string" ? new Date(payload.createdAt) : now,
            cancelledAt:
              typeof payload.cancelledAt === "string" ? new Date(payload.cancelledAt) : null,
            cancelReason: (payload.cancelReason as ReminderCancelReason | null) ?? null,
          };
          setBoundedMapEntry(reminderByUserAndDedupe, dedupeStoreKey(userId, rec.dedupeKey), rec);
          if (rec.notificationId !== null) {
            setBoundedMapEntry(reminderByNotifId, rec.notificationId, rec);
          }
        }
      }
    } catch {
      // Fall back to in-memory state
    }
  }

  // Promote any quiet-hours deferred reminders that have become due (P1-22)
  await flushDueDeferredRemindersForUser(userId, { now, dbHandle: db });

  const whereConditions = [eq(notifications.userId, userId)];
  if (unreadOnly) {
    whereConditions.push(isNull(notifications.readAt));
  }

  const rows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      targetType: notifications.targetType,
      targetId: notifications.targetId,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(and(...whereConditions))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(fetchLimit);

  const enriched = rows
    .map(row => {
      const reminder = reminderByNotifId.get(row.id);
      const snoozedDate = snoozeByUserAndNotif.get(snoozeKey(userId, row.id)) ?? null;
      const isSnoozed = Boolean(snoozedDate && snoozedDate.getTime() > now.getTime());
      if (snoozedDate && !isSnoozed) {
        snoozeByUserAndNotif.delete(snoozeKey(userId, row.id));
      }
      const isCancelled = reminder?.status === "cancelled";
      return {
        ...row,
        targetPath: resolveNotificationTargetPath(row.targetType, row.targetId) ?? null,
        snoozedUntil: isSnoozed && snoozedDate ? snoozedDate.toISOString() : null,
        isSnoozed,
        dueAt: reminder?.dueAt ? reminder.dueAt.toISOString() : null,
        dueDateSourceLabel: reminder?.dueDateSourceLabel ?? null,
        reminderStatus: isCancelled
          ? ("cancelled" as const)
          : isSnoozed
            ? ("snoozed" as const)
            : reminder
              ? ("active" as const)
              : null,
      };
    })
    .filter(item => {
      if (item.reminderStatus === "cancelled") return false;
      if (!includeSnoozed && item.isSnoozed) return false;
      return true;
    })
    .slice(0, requestedLimit);

  return enriched;
}

export async function markNotificationReadForUser(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db
    .update(notifications)
    .set({ readAt: sql`CURRENT_TIMESTAMP` })
    .where(
      and(
        eq(notifications.id, id),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    );
  const sKey = snoozeKey(userId, id);
  snoozeByUserAndNotif.delete(sKey);
  await deleteDbRuntimeState(db, `snooze:${sKey}`);
  return { success: true as const };
}

export async function markAllNotificationsReadForUser(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db
    .update(notifications)
    .set({ readAt: sql`CURRENT_TIMESTAMP` })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  const prefix = `${userId}:`;
  for (const key of Array.from(snoozeByUserAndNotif.keys())) {
    if (key.startsWith(prefix)) snoozeByUserAndNotif.delete(key);
  }
  return { success: true as const };
}

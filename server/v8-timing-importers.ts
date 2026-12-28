/**
 * SERS v8.1-S9 — Pure-JS Self-Serve School Timetable & Absence Importers (`SCH-TIMING` Mode A)
 *
 * Supports safe file uploads only (ZERO browser scraping):
 *  1. `parseAscOmanXml(buffer)` — aSc TimeTables XML (auto-detects UTF-8 vs Windows-1256 CP1256 Arabic)
 *  2. `parseAlUrfMdb(buffer)` — Al-Urf 7 `.mdb` pure-JS Jet3/Jet4 binary parser (15 MB cap, magic-byte check,
 *     CP1256/UTF-16LE decoding, phantom class filter, structured `MDB_FALLBACK_TO_EXCEL` error on password/corrupt files)
 *  3. `parseExcelTimetableMatrix(buffer)` — Excel (.xlsx via exceljs) & CSV teacher-matrix or flat-table importer
 *  4. `parseHuduriAbsenceCsv(text)` — Safe exported Huduri/Noor/Faris daily absence CSV/TSV importer
 */

import ExcelJS from "exceljs";
import { XMLParser } from "fast-xml-parser";
import iconv from "iconv-lite";
import {
  MDB_FALLBACK_TO_EXCEL_CODE,
  TIMING_IMPORT_INVALID_CODE,
  normalizeArabicPersonName,
  parseTimeToMinutes,
  type AbsenceEventType,
  type AbsenceSource,
  type BellPeriodItem,
  type ComplexStageKey,
  type ImportedClassMeta,
  type ImportedSlot,
  type ImportedSubjectMeta,
  type ImportedTeacherMeta,
  type TimetableImportPayload,
  type TimetableImportWarning,
  type WaitingReasonCode,
} from "../shared/sch-timing-contracts";

export const MAX_MDB_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB strict cap
export const MAX_IMPORT_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_IMPORTED_SLOTS = 20_000;
export const MAX_IMPORT_DURATION_PERIODS = 4;
export const MAX_IMPORT_PERIOD_INDEX = 12;
export const MAX_EXCEL_ROWS = 2_000;
export const MAX_EXCEL_COLS = 100;
export const MAX_MDB_TABLES = 64;
export const MAX_MDB_ROWS_PER_TABLE = 20_000;
export const MAX_CSV_ABSENCE_ROWS = 5_000;
const JET_MAGIC = "Standard Jet DB";
const ACE_MAGIC = "Standard ACE DB";

export class TimingImportError extends Error {
  readonly code: typeof MDB_FALLBACK_TO_EXCEL_CODE | typeof TIMING_IMPORT_INVALID_CODE;
  readonly fallbackSuggested: boolean;
  readonly reason?: string;

  constructor(
    code: typeof MDB_FALLBACK_TO_EXCEL_CODE | typeof TIMING_IMPORT_INVALID_CODE,
    messageAr: string,
    opts?: { fallbackSuggested?: boolean; reason?: string },
  ) {
    super(messageAr);
    this.name = "TimingImportError";
    this.code = code;
    this.fallbackSuggested = opts?.fallbackSuggested ?? code === MDB_FALLBACK_TO_EXCEL_CODE;
    this.reason = opts?.reason;
  }
}

function clampDurationPeriods(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(MAX_IMPORT_DURATION_PERIODS, Math.floor(raw)));
}

function clampPeriodIndex(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(MAX_IMPORT_PERIOD_INDEX, Math.floor(raw)));
}

function pushSlotBounded(slots: ImportedSlot[], slot: ImportedSlot): void {
  if (slots.length >= MAX_IMPORTED_SLOTS) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      `تجاوز عدد الحصص المستوردة الحد الأقصى الآمن (${MAX_IMPORTED_SLOTS} حصة) — يُرجى مراجعة الملف أو تقسيمه حسب المرحلة.`,
      { fallbackSuggested: false, reason: "max_slots_exceeded" },
    );
  }
  slots.push(slot);
}

// ─── Shared Decoding & Normalization Helpers ─────────────────────────────────

function decodeArabicBufferAuto(buffer: Buffer): { text: string; encoding: string } {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: buffer.subarray(3).toString("utf8"), encoding: "utf-8" };
  }
  const head = buffer.subarray(0, 256).toString("latin1");
  const encMatch = /encoding\s*=\s*["']([^"']+)["']/i.exec(head);
  const declared = encMatch?.[1]?.trim().toLowerCase();

  if (declared && (declared.includes("1256") || declared.includes("iso-8859-6"))) {
    return {
      text: iconv.decode(buffer, declared.includes("8859-6") ? "iso-8859-6" : "windows-1256"),
      encoding: "windows-1256",
    };
  }
  if (declared && declared.includes("utf-8")) {
    return { text: buffer.toString("utf8"), encoding: "utf-8" };
  }

  // Heuristic: strict UTF-8 decode first; if invalid byte sequences exist, decode CP1256
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return { text: decoder.decode(buffer), encoding: "utf-8" };
  } catch {
    return { text: iconv.decode(buffer, "windows-1256"), encoding: "windows-1256" };
  }
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

function attr(node: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = node[`@_${k}`] ?? node[k];
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      return String(v).trim();
    }
  }
  return "";
}

const DAY_NAME_TO_INDEX: ReadonlyArray<[RegExp, number]> = [
  [/الأحد|الاحد|أحد|احد|\bsun(?:day)?\b/i, 0],
  [/الاثنين|الإثنين|اثنين|إثنين|\bmon(?:day)?\b/i, 1],
  [/الثلاثاء|ثلاثاء|\btue(?:sday)?\b/i, 2],
  [/الأربعاء|الاربعاء|أربعاء|اربعاء|\bwed(?:nesday)?\b/i, 3],
  [/الخميس|خميس|\bthu(?:rsday)?\b/i, 4],
  [/السبت|سبت|\bsat(?:urday)?\b/i, 5],
];

function parseArabicDayIndex(raw: string): number | null {
  const norm = raw.trim();
  if (!norm) return null;
  for (const [re, idx] of DAY_NAME_TO_INDEX) {
    if (re.test(norm)) return idx;
  }
  const n = Number(norm);
  if (Number.isInteger(n) && n >= 0 && n <= 6) {
    return n >= 1 && n <= 5 ? n - 1 : n;
  }
  return null;
}

function normalizeEntitiesFromSlots(
  slots: ImportedSlot[],
  extraTeachers?: ImportedTeacherMeta[],
  extraClasses?: ImportedClassMeta[],
  extraSubjects?: ImportedSubjectMeta[],
): {
  teachers: ImportedTeacherMeta[];
  classes: ImportedClassMeta[];
  subjects: ImportedSubjectMeta[];
} {
  const teacherMap = new Map<string, ImportedTeacherMeta>();
  const classMap = new Map<string, ImportedClassMeta>();
  const subjectMap = new Map<string, ImportedSubjectMeta>();

  for (const t of extraTeachers ?? []) {
    const k = t.key || normalizeArabicPersonName(t.nameAr);
    if (k && !teacherMap.has(k)) teacherMap.set(k, { ...t, key: k });
  }
  for (const c of extraClasses ?? []) {
    const k = c.key || normalizeArabicPersonName(c.labelAr);
    if (k && !classMap.has(k)) classMap.set(k, { ...c, key: k });
  }
  for (const s of extraSubjects ?? []) {
    const k = s.key || normalizeArabicPersonName(s.nameAr);
    if (k && !subjectMap.has(k)) subjectMap.set(k, { ...s, key: k });
  }

  for (const slot of slots) {
    const tKey = slot.teacherKey || normalizeArabicPersonName(slot.teacherName) || slot.teacherName;
    slot.teacherKey = tKey;
    if (!teacherMap.has(tKey)) {
      teacherMap.set(tKey, {
        key: tKey,
        nameAr: slot.teacherName,
        subjectPrimaryAr: slot.subjectName,
      });
    } else if (!teacherMap.get(tKey)!.subjectPrimaryAr && slot.subjectName) {
      teacherMap.get(tKey)!.subjectPrimaryAr = slot.subjectName;
    }

    const cKey = normalizeArabicPersonName(slot.classLabel) || slot.classLabel;
    if (!classMap.has(cKey)) {
      classMap.set(cKey, {
        key: cKey,
        labelAr: slot.classLabel,
        stageKey: slot.stageKey,
      });
    }

    const sKey = normalizeArabicPersonName(slot.subjectName) || slot.subjectName;
    if (!subjectMap.has(sKey)) {
      subjectMap.set(sKey, {
        key: sKey,
        nameAr: slot.subjectName,
      });
    }
  }

  return {
    teachers: Array.from(teacherMap.values()),
    classes: Array.from(classMap.values()),
    subjects: Array.from(subjectMap.values()),
  };
}

// ─── 1. aSc TimeTables (`OmanXML` / `asctt2012.xml`) Importer ────────────────

export function parseAscOmanXml(
  buffer: Buffer,
  options?: { titleAr?: string; stageKey?: ComplexStageKey },
): TimetableImportPayload {
  if (!buffer || buffer.length === 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "ملف aSc XML فارغ ولا يحتوي على بيانات جدول.",
    );
  }
  if (buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "تجاوز حجم ملف aSc XML الحد الأقصى المسموح (15 ميجابايت).",
    );
  }

  const { text, encoding } = decodeArabicBufferAuto(buffer);
  const warnings: TimetableImportWarning[] = [];

  if (encoding === "windows-1256") {
    warnings.push({
      code: "CP1256_DETECTED",
      severity: "info",
      messageAr: "تم اكتشاف ترميز Windows-1256 العربي تلقائياً وتحويله إلى UTF-8 بنجاح.",
    });
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseAttributeValue: false,
    trimValues: true,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(text) as Record<string, unknown>;
  } catch {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "تعذر تحليل ملف XML — يرجى التأكد من تصديره بصيغة aSc TimeTables XML (OmanXML).",
    );
  }

  const root = (parsed.timetable ?? parsed.Timetable ?? parsed) as Record<string, unknown>;
  if (!root || typeof root !== "object") {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "بنية ملف aSc XML غير صالحة — لم يُعثر على العنصر الجذري <timetable>.",
    );
  }

  const stageKey: ComplexStageKey = options?.stageKey ?? "primary";

  // Periods -> BellPeriodItem[]
  const periodNodes = asArray<Record<string, unknown>>(
    (root.periods as Record<string, unknown> | undefined)?.period as Record<string, unknown>,
  );
  const detectedPeriods: BellPeriodItem[] = [];
  for (let i = 0; i < periodNodes.length; i++) {
    const pNode = periodNodes[i]!;
    if (detectedPeriods.length >= 30) break;
    const pNum = clampPeriodIndex(Number(attr(pNode, "period", "short", "name")) || i + 1);
    const startTime = attr(pNode, "starttime", "start");
    const endTime = attr(pNode, "endtime", "end");
    if (/^\d{1,2}:\d{2}$/.test(startTime) && /^\d{1,2}:\d{2}$/.test(endTime)) {
      const startPad = startTime.length === 4 ? `0${startTime}` : startTime;
      const endPad = endTime.length === 4 ? `0${endTime}` : endTime;
      const dur = Math.max(15, Math.min(240, parseTimeToMinutes(endPad) - parseTimeToMinutes(startPad)));
      detectedPeriods.push({
        order: detectedPeriods.length + 1,
        kind: "period",
        periodIndex: pNum,
        labelAr: attr(pNode, "name") || `الحصة ${pNum}`,
        startTime: startPad,
        endTime: endPad,
        durationMinutes: dur,
        stageKey,
        chimeKind: "period",
      });
    }
  }

  // Days definitions (detect legacy Saturday-start files)
  const daysDefNodes = asArray<Record<string, unknown>>(
    (root.daysdefs as Record<string, unknown> | undefined)?.daysdef as Record<string, unknown>,
  );
  const dayMaskToIndex = new Map<string, number>();
  let legacySaturdayDetected = false;
  for (const dNode of daysDefNodes) {
    const mask = attr(dNode, "days");
    const name = attr(dNode, "name", "short");
    if (mask && /^[01]+$/.test(mask) && mask.split("").filter(c => c === "1").length === 1) {
      const parsedIdx = parseArabicDayIndex(name);
      if (parsedIdx === 5) {
        legacySaturdayDetected = true;
      }
      if (parsedIdx !== null && parsedIdx <= 4) {
        dayMaskToIndex.set(mask, parsedIdx);
      } else {
        dayMaskToIndex.set(mask, mask.indexOf("1"));
      }
    }
  }
  if (legacySaturdayDetected) {
    warnings.push({
      code: "LEGACY_SAT_WED_DETECTED",
      severity: "warn",
      messageAr: "تم رصد أيام عمل تبدأ بالسبت في ملف aSc — يُنصح بمراجعة محاذاة الأيام (الأحد–الخميس).",
    });
  }

  // Dictionaries
  const teachersById = new Map<string, { nameAr: string; key: string }>();
  for (const tNode of asArray<Record<string, unknown>>(
    (root.teachers as Record<string, unknown> | undefined)?.teacher as Record<string, unknown>,
  )) {
    const id = attr(tNode, "id");
    const nameAr = attr(tNode, "name", "short") || `معلم ${id}`;
    if (id) {
      teachersById.set(id, { nameAr, key: normalizeArabicPersonName(nameAr) || id });
    }
  }

  const classesById = new Map<string, { labelAr: string; key: string }>();
  for (const cNode of asArray<Record<string, unknown>>(
    (root.classes as Record<string, unknown> | undefined)?.class as Record<string, unknown>,
  )) {
    const id = attr(cNode, "id");
    const labelAr = attr(cNode, "name", "short") || `فصل ${id}`;
    if (id) {
      classesById.set(id, { labelAr, key: normalizeArabicPersonName(labelAr) || id });
    }
  }

  const subjectsById = new Map<string, { nameAr: string; key: string }>();
  for (const sNode of asArray<Record<string, unknown>>(
    (root.subjects as Record<string, unknown> | undefined)?.subject as Record<string, unknown>,
  )) {
    const id = attr(sNode, "id");
    const nameAr = attr(sNode, "name", "short") || `مادة ${id}`;
    if (id) {
      subjectsById.set(id, { nameAr, key: normalizeArabicPersonName(nameAr) || id });
    }
  }

  const roomsById = new Map<string, string>();
  for (const rNode of asArray<Record<string, unknown>>(
    (root.classrooms as Record<string, unknown> | undefined)?.classroom as Record<string, unknown>,
  )) {
    const id = attr(rNode, "id");
    const name = attr(rNode, "name", "short");
    if (id && name) roomsById.set(id, name);
  }

  // Lessons
  interface AscLesson {
    id: string;
    subjectId: string;
    teacherIds: string[];
    classIds: string[];
    classroomIds: string[];
    durationPeriods: number;
  }
  const lessonsById = new Map<string, AscLesson>();
  for (const lNode of asArray<Record<string, unknown>>(
    (root.lessons as Record<string, unknown> | undefined)?.lesson as Record<string, unknown>,
  )) {
    const id = attr(lNode, "id");
    if (!id) continue;
    const splitCsv = (raw: string) =>
      raw
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
    const dur = clampDurationPeriods(Number(attr(lNode, "durationperiods", "duration")) || 1);
    lessonsById.set(id, {
      id,
      subjectId: attr(lNode, "subjectid"),
      teacherIds: splitCsv(attr(lNode, "teacherids", "teacherid")),
      classIds: splitCsv(attr(lNode, "classids", "classid")),
      classroomIds: splitCsv(attr(lNode, "classroomids", "classroomid")),
      durationPeriods: dur,
    });
  }

  // Cards -> ImportedSlot[]
  const cardNodes = asArray<Record<string, unknown>>(
    (root.cards as Record<string, unknown> | undefined)?.card as Record<string, unknown>,
  );

  const slots: ImportedSlot[] = [];
  let maxPeriod = 7;

  for (const card of cardNodes) {
    const lessonId = attr(card, "lessonid");
    const lesson = lessonsById.get(lessonId);
    if (!lesson) continue;

    const periodIndex = clampPeriodIndex(Number(attr(card, "period")) || 1);
    const daysMask = attr(card, "days");
    const cardRooms = attr(card, "classroomids")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const roomId = cardRooms[0] ?? lesson.classroomIds[0];
    const roomLabel = roomId ? roomsById.get(roomId) : undefined;

    // Resolve day indices from bitmask (supports multi-bit or single-bit)
    const dayIndices: number[] = [];
    if (dayMaskToIndex.has(daysMask)) {
      dayIndices.push(dayMaskToIndex.get(daysMask)!);
    } else if (/^[01]+$/.test(daysMask)) {
      for (let bit = 0; bit < daysMask.length; bit++) {
        if (daysMask[bit] === "1") {
          dayIndices.push(bit);
        }
      }
    } else if (daysMask) {
      const parsedDay = parseArabicDayIndex(daysMask);
      if (parsedDay !== null) dayIndices.push(parsedDay);
    }
    if (dayIndices.length === 0) dayIndices.push(0);

    const validDays = dayIndices.filter(d => d >= 0 && d <= 4);
    const subjectName = subjectsById.get(lesson.subjectId)?.nameAr ?? "مادة دراسية";
    const tIds = lesson.teacherIds.length > 0 ? lesson.teacherIds : ["unassigned"];
    const cIds = lesson.classIds.length > 0 ? lesson.classIds : ["unassigned"];

    // Pre-flight Cartesian explosion guard BEFORE allocating slots
    const projectedAdd = validDays.length * tIds.length * cIds.length;
    if (projectedAdd > MAX_IMPORTED_SLOTS || slots.length + projectedAdd > MAX_IMPORTED_SLOTS) {
      throw new TimingImportError(
        TIMING_IMPORT_INVALID_CODE,
        `تجاوز التوسع الديكارتي للحصص في ملف aSc XML الحد الأقصى الآمن (${MAX_IMPORTED_SLOTS} حصة).`,
        { fallbackSuggested: false, reason: "max_slots_exceeded" },
      );
    }

    for (const dayOfWeek of validDays) {
      for (const tId of tIds) {
        const teacher = teachersById.get(tId) ?? { nameAr: tId, key: normalizeArabicPersonName(tId) };
        for (const cId of cIds) {
          const cls = classesById.get(cId) ?? { labelAr: cId, key: normalizeArabicPersonName(cId) };
          const endPeriod = clampPeriodIndex(periodIndex + lesson.durationPeriods - 1);
          if (endPeriod > maxPeriod) {
            maxPeriod = endPeriod;
          }
          pushSlotBounded(slots, {
            dayOfWeek,
            periodIndex,
            teacherName: teacher.nameAr,
            teacherKey: teacher.key,
            classLabel: cls.labelAr,
            subjectName,
            roomLabel,
            stageKey,
            durationPeriods: lesson.durationPeriods,
            isWaitingReserve: /انتظار|احتياط/i.test(subjectName),
          });
        }
      }
    }
  }

  if (slots.length === 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "لم يتم العثور على حصص مجدولة (<cards> و <lessons>) صالحة داخل ملف aSc XML.",
    );
  }

  const entities = normalizeEntitiesFromSlots(
    slots,
    Array.from(teachersById.values()).map(t => ({ key: t.key, nameAr: t.nameAr })),
    Array.from(classesById.values()).map(c => ({ key: c.key, labelAr: c.labelAr, stageKey })),
    Array.from(subjectsById.values()).map(s => ({ key: s.key, nameAr: s.nameAr })),
  );

  return {
    sourceKind: "asc_oman_xml",
    titleAr: options?.titleAr?.trim() || "جدول مستورد من aSc TimeTables",
    stageKey,
    daysPerWeek: 5,
    periodsPerDay: maxPeriod,
    teachers: entities.teachers,
    classes: entities.classes,
    subjects: entities.subjects,
    slots,
    detectedPeriods: detectedPeriods.length > 0 ? detectedPeriods : undefined,
    warnings,
    detectedEncoding: encoding,
  };
}

// ─── 2. Al-Urf 7 (`.mdb`) Pure-JS Jet3/Jet4 Binary Parser ────────────────────

const JET4_HEADER_RC4_MASK = Buffer.from([
  0x86, 0xfb, 0xec, 0x37, 0x5d, 0x44, 0x9c, 0xfa, 0xc6, 0x5e, 0x28, 0xe6, 0x13, 0xb6, 0x8a, 0x60,
  0x54, 0x94, 0x7b, 0x36, 0xf5, 0x72, 0xdf, 0xb1, 0x77, 0xf4, 0x13, 0x43, 0xcf, 0xaf, 0xb1, 0x33,
  0x34, 0x61, 0x79, 0x5b, 0x92, 0xb5, 0x7c, 0x2a, 0x05, 0xf1, 0x7c, 0x99, 0x01, 0x1b, 0x98, 0xfd,
  0x12, 0x4f, 0x4a, 0x94, 0x6c, 0x3e, 0x60, 0x26, 0x5f, 0x95, 0xf8, 0xd0, 0x89, 0x24, 0x85, 0x67,
  0xc6, 0x1f, 0x27, 0x44, 0xd2, 0xee, 0xcf, 0x65, 0xed, 0xff, 0x07, 0xc7, 0x46, 0xa1, 0x78, 0x16,
  0x0c, 0xed, 0xe9, 0x2d, 0x62, 0xd4, 0x8a, 0x19, 0x7a, 0x6c, 0x11, 0x95, 0x2d, 0x1e, 0x0a, 0x67,
]);

interface JetColumnDef {
  name: string;
  colType: number; // 1=BOOL, 2=BYTE, 3=INT16, 4=INT32, 10=TEXT, 12=MEMO
  colNum: number;
  varColNum: number;
  fixedOffset: number;
  isFixed: boolean;
  length: number;
}

interface JetTableSchema {
  name: string;
  tdefPage: number;
  columns: JetColumnDef[];
}

function decodeJetString(buf: Buffer, isJet4: boolean): string {
  if (buf.length === 0) return "";
  if (isJet4) {
    // Jet4 compressed Unicode starts with 0xFF 0xFE followed by single-byte ASCII/CP1256 characters
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return iconv.decode(buf.subarray(2), "windows-1256").replace(/\0/g, "").trim();
    }
    return buf.toString("utf16le").replace(/\0/g, "").trim();
  }
  return iconv.decode(buf, "windows-1256").replace(/\0/g, "").trim();
}

function parseJetTdefPage(
  buffer: Buffer,
  tdefPage: number,
  pageSize: number,
  isJet4: boolean,
): JetColumnDef[] {
  const base = tdefPage * pageSize;
  if (base + 64 > buffer.length) return [];
  // Table Definition Page marker: 0x02 0x01
  if (buffer[base] !== 0x02 || buffer[base + 1] !== 0x01) return [];

  const colCountOffset = isJet4 ? 45 : 25;
  const realIndexCountOffset = isJet4 ? 51 : 31;
  const colDefStartOffset = isJet4 ? 63 : 43;
  const colDefStride = isJet4 ? 25 : 18;

  const colCount = buffer.readUInt16LE(base + colCountOffset);
  const realIndexCount = buffer.readUInt32LE(base + realIndexCountOffset);
  const indexEntrySize = isJet4 ? 12 : 8;

  let cursor = base + colDefStartOffset + realIndexCount * indexEntrySize;
  if (colCount === 0 || colCount > 256 || cursor + colCount * colDefStride > base + pageSize) {
    return [];
  }

  const columns: JetColumnDef[] = [];
  for (let i = 0; i < colCount; i++) {
    const colType = buffer[cursor]!;
    const colNum = isJet4 ? buffer.readUInt16LE(cursor + 5) : buffer.readUInt16LE(cursor + 1);
    const varColNum = isJet4 ? buffer.readUInt16LE(cursor + 7) : buffer.readUInt16LE(cursor + 3);
    const flags = isJet4 ? buffer[cursor + 15]! : buffer[cursor + 13]!;
    const isFixed = (flags & 0x01) !== 0;
    const fixedOffset = isJet4 ? buffer.readUInt16LE(cursor + 21) : buffer.readUInt16LE(cursor + 14);
    const length = isJet4 ? buffer.readUInt16LE(cursor + 23) : buffer.readUInt16LE(cursor + 16);

    columns.push({
      name: `col_${i}`,
      colType,
      colNum,
      varColNum,
      fixedOffset,
      isFixed,
      length,
    });
    cursor += colDefStride;
  }

  // Column names immediately follow column definitions
  for (let i = 0; i < columns.length; i++) {
    if (isJet4) {
      if (cursor + 2 > base + pageSize) break;
      const nameBytes = buffer.readUInt16LE(cursor);
      cursor += 2;
      if (cursor + nameBytes > base + pageSize) break;
      columns[i]!.name = buffer.subarray(cursor, cursor + nameBytes).toString("utf16le").replace(/\0/g, "").trim();
      cursor += nameBytes;
    } else {
      if (cursor + 1 > base + pageSize) break;
      const nameBytes = buffer[cursor]!;
      cursor += 1;
      if (cursor + nameBytes > base + pageSize) break;
      columns[i]!.name = iconv.decode(buffer.subarray(cursor, cursor + nameBytes), "windows-1256").replace(/\0/g, "").trim();
      cursor += nameBytes;
    }
  }

  return columns;
}

function readJetTableRows(
  buffer: Buffer,
  schema: JetTableSchema,
  pageSize: number,
  isJet4: boolean,
): Array<Record<string, string | number | boolean | null>> {
  const rows: Array<Record<string, string | number | boolean | null>> = [];
  const totalPages = Math.floor(buffer.length / pageSize);

  for (let pageIdx = 1; pageIdx < totalPages; pageIdx++) {
    const base = pageIdx * pageSize;
    // Data Page marker: 0x01 0x01
    if (buffer[base] !== 0x01 || buffer[base + 1] !== 0x01) continue;
    const ownerTdef = buffer.readUInt32LE(base + 4);
    if (ownerTdef !== schema.tdefPage) continue;

    const rowCountOffset = isJet4 ? 12 : 8;
    const rowDirOffset = isJet4 ? 14 : 10;
    const rowCount = buffer.readUInt16LE(base + rowCountOffset);
    if (rowCount === 0 || rowCount > 512) continue;

    for (let r = 0; r < rowCount; r++) {
      const dirPos = base + rowDirOffset + r * 2;
      if (dirPos + 2 > base + pageSize) break;
      const rawPtr = buffer.readUInt16LE(dirPos);
      // Deleted (0x4000) or overflow lookup (0x8000) rows are skipped
      if ((rawPtr & 0x4000) !== 0 || (rawPtr & 0x8000) !== 0) continue;

      const rowStart = base + (rawPtr & 0x0fff);
      const prevPtr = r === 0 ? pageSize : buffer.readUInt16LE(base + rowDirOffset + (r - 1) * 2) & 0x0fff;
      const rowEnd = base + prevPtr;
      if (rowStart >= rowEnd || rowEnd > base + pageSize || rowStart < base + rowDirOffset) continue;

      const rowBuf = buffer.subarray(rowStart, rowEnd);
      if (rowBuf.length < 4) continue;

      const colCountInRow = isJet4 ? rowBuf.readUInt16LE(0) : rowBuf[0]!;
      const fixedDataStart = isJet4 ? 2 : 1;
      const nullMaskBytes = Math.ceil(colCountInRow / 8);
      if (nullMaskBytes >= rowBuf.length) continue;

      const nullMaskStart = rowBuf.length - nullMaskBytes;
      const nullMask = rowBuf.subarray(nullMaskStart);

      // Variable column offset table precedes nullMask (stored right-to-left)
      let varOffsets: number[] = [];
      let varCount = 0;
      if (isJet4) {
        const varCountPos = nullMaskStart - 2;
        if (varCountPos >= fixedDataStart) {
          varCount = rowBuf.readUInt16LE(varCountPos);
          if (varCount <= 128 && varCountPos - (varCount + 1) * 2 >= fixedDataStart) {
            varOffsets = new Array<number>(varCount + 1);
            for (let v = 0; v <= varCount; v++) {
              varOffsets[v] = rowBuf.readUInt16LE(varCountPos - 2 * (v + 1));
            }
          }
        }
      } else {
        const varCountPos = nullMaskStart - 1;
        if (varCountPos >= fixedDataStart) {
          varCount = rowBuf[varCountPos]!;
          if (varCount <= 128 && varCountPos - (varCount + 1) >= fixedDataStart) {
            varOffsets = new Array<number>(varCount + 1);
            for (let v = 0; v <= varCount; v++) {
              varOffsets[v] = rowBuf[varCountPos - 1 - v]!;
            }
          }
        }
      }

      const record: Record<string, string | number | boolean | null> = {};
      for (const col of schema.columns) {
        const byteIdx = Math.floor(col.colNum / 8);
        const bitIdx = col.colNum % 8;
        const isPresent = byteIdx < nullMask.length && ((nullMask[byteIdx]! >> bitIdx) & 1) === 1;

        if (col.colType === 1) {
          // Jet stores booleans directly in the null-mask bit
          record[col.name] = isPresent;
          continue;
        }
        if (!isPresent) {
          record[col.name] = null;
          continue;
        }

        if (col.isFixed) {
          const off = fixedDataStart + col.fixedOffset;
          if (col.colType === 2 && off + 1 <= rowBuf.length) {
            record[col.name] = rowBuf.readUInt8(off);
          } else if (col.colType === 3 && off + 2 <= rowBuf.length) {
            record[col.name] = rowBuf.readInt16LE(off);
          } else if (col.colType === 4 && off + 4 <= rowBuf.length) {
            record[col.name] = rowBuf.readInt32LE(off);
          } else if (off + col.length <= rowBuf.length) {
            record[col.name] = decodeJetString(rowBuf.subarray(off, off + col.length), isJet4);
          }
        } else {
          if (col.varColNum < varCount && varOffsets.length > col.varColNum + 1) {
            const vStart = varOffsets[col.varColNum]!;
            const vEnd = varOffsets[col.varColNum + 1]!;
            if (vStart <= vEnd && vEnd <= rowBuf.length) {
              record[col.name] = decodeJetString(rowBuf.subarray(vStart, vEnd), isJet4);
            }
          }
        }
      }
      if (rows.length >= MAX_MDB_ROWS_PER_TABLE) {
        throw new TimingImportError(
          TIMING_IMPORT_INVALID_CODE,
          `تجاوز عدد الصفوف في جدول العرف (${schema.name}) الحد الأقصى الآمن (${MAX_MDB_ROWS_PER_TABLE} صف).`,
          { fallbackSuggested: false, reason: "mdb_max_rows_exceeded" },
        );
      }
      rows.push(record);
    }
  }

  return rows;
}

function isJetPasswordProtected(buffer: Buffer, isJet4: boolean): boolean {
  if (buffer.length < 0x80) return false;
  // Decrypt Jet header block (0x18 .. 0x77) using Jet RC4 mask
  const pwdStart = 0x42;
  const pwdLen = isJet4 ? 40 : 20;
  let nonZeroPwdBytes = 0;
  for (let i = 0; i < pwdLen; i++) {
    const fileOff = pwdStart + i;
    const maskOff = fileOff - 0x18;
    if (maskOff < 0 || maskOff >= JET4_HEADER_RC4_MASK.length) break;
    const decoded = buffer[fileOff]! ^ JET4_HEADER_RC4_MASK[maskOff]!;
    if (decoded !== 0) {
      nonZeroPwdBytes += 1;
    }
  }
  // Check explicit RC4 encryption flag or password characters (ignoring blank/zeroed synthetic headers)
  // For an unencrypted standard Access file, decrypted bytes at 0x42.. are all 0x00,
  // OR if a synthetic unencrypted test file has raw 0x00 bytes at 0x42..0x69, verify raw isn't all zeros.
  let rawNonZero = 0;
  for (let i = 0; i < pwdLen; i++) {
    if (buffer[pwdStart + i] !== 0) rawNonZero += 1;
  }
  if (rawNonZero === 0) return false;
  return nonZeroPwdBytes >= 2;
}

function findTableMatch(
  tables: Map<string, Array<Record<string, string | number | boolean | null>>>,
  candidates: readonly string[],
): Array<Record<string, string | number | boolean | null>> {
  for (const [name, rows] of Array.from(tables.entries())) {
    const norm = normalizeArabicPersonName(name);
    if (candidates.some(c => norm === normalizeArabicPersonName(c) || norm.includes(normalizeArabicPersonName(c)))) {
      return rows;
    }
  }
  return [];
}

function pickField(
  row: Record<string, string | number | boolean | null>,
  keys: readonly string[],
): string | number | null {
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined || v === "") continue;
    const normK = normalizeArabicPersonName(k);
    if (keys.some(cand => normK === normalizeArabicPersonName(cand) || normK.includes(normalizeArabicPersonName(cand)))) {
      return typeof v === "boolean" ? (v ? 1 : 0) : v;
    }
  }
  return null;
}

/**
 * Pure-JS Al-Urf 7 `.mdb` (Microsoft Access Jet3/Jet4) direct binary importer.
 * Enforces 15 MB max size, `Standard Jet DB` magic-byte verification at offset 4,
 * password-protection detection, CP1256 Arabic decoding, phantom-class filtering,
 * and returns a clean `MDB_FALLBACK_TO_EXCEL` error on password-protected or corrupted files.
 */
export function parseAlUrfMdb(
  buffer: Buffer,
  options?: { titleAr?: string; stageKey?: ComplexStageKey },
): TimetableImportPayload {
  if (!buffer || buffer.length === 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "ملف العرف 7 (.mdb) فارغ.",
    );
  }
  if (buffer.length > MAX_MDB_SIZE_BYTES) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "تجاوز حجم ملف العرف 7 الحد الأقصى المسموح (15 ميجابايت).",
    );
  }

  // Strict magic-byte verification at offset 4 ("Standard Jet DB")
  const magic = buffer.length >= 19 ? buffer.subarray(4, 19).toString("ascii") : "";
  if (magic === ACE_MAGIC) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "هذا الملف بصيغة Access الحديثة (.accdb / ACE DB) — يُرجى تصدير الجدول من العرف إلى Excel ورفعه مباشرة.",
      { fallbackSuggested: true, reason: "ace_accdb_format" },
    );
  }
  if (magic !== JET_MAGIC) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "ترويسة الملف لا تطابق قاعدة بيانات Microsoft Jet (.mdb) صالحة (Standard Jet DB) — يُرجى رفع ملف Excel بدلاً منه.",
      { fallbackSuggested: true, reason: "invalid_magic_bytes" },
    );
  }

  const jetVersion = buffer[20] ?? 0x01;
  if (jetVersion !== 0x00 && jetVersion !== 0x01) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "إصدار قاعدة بيانات Jet غير مدعوم — يُرجى التصدير إلى Excel ورفعه عبر مستورد المصفوفة.",
      { fallbackSuggested: true, reason: "unsupported_jet_version" },
    );
  }

  const isJet4 = jetVersion === 0x01;
  const pageSize = isJet4 ? 4096 : 2048;

  if (isJetPasswordProtected(buffer, isJet4)) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "ملف العرف 7 (.mdb) محمي بكلمة مرور أو مشفّر — يرجى تصدير الجدول إلى Excel من برنامج العرف ثم رفعه مباشرة.",
      { fallbackSuggested: true, reason: "password_protected" },
    );
  }

  if (buffer.length < pageSize * 3) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "ملف العرف 7 (.mdb) تالف أو ناقص الصفحات — يُرجى استخدام بديل استيراد Excel.",
      { fallbackSuggested: true, reason: "truncated_mdb" },
    );
  }

  // 1. Parse MSysObjects (Page 2) to discover user tables
  const sysCols = parseJetTdefPage(buffer, 2, pageSize, isJet4);
  if (sysCols.length === 0) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "تعذر قراءة فهرس جداول MSysObjects في ملف .mdb — يُرجى تصدير الجدول إلى Excel.",
      { fallbackSuggested: true, reason: "corrupt_catalog" },
    );
  }

  const sysRows = readJetTableRows(buffer, { name: "MSysObjects", tdefPage: 2, columns: sysCols }, pageSize, isJet4);
  const userTables = new Map<string, Array<Record<string, string | number | boolean | null>>>();
  const seenTdefPages = new Set<number>();

  for (const row of sysRows) {
    const tName = String(pickField(row, ["name"]) ?? "").trim();
    const tType = Number(pickField(row, ["type"]) ?? 0);
    const tId = Number(pickField(row, ["id"]) ?? 0);
    if (!tName || tName.startsWith("MSys") || tType !== 1 || tId < 3) continue;
    if (seenTdefPages.has(tId)) continue;
    seenTdefPages.add(tId);
    if (userTables.size >= MAX_MDB_TABLES) {
      throw new TimingImportError(
        TIMING_IMPORT_INVALID_CODE,
        `تجاوز عدد الجداول في ملف العرف 7 الحد الأقصى الآمن (${MAX_MDB_TABLES} جدولاً).`,
        { fallbackSuggested: false, reason: "mdb_max_tables_exceeded" },
      );
    }

    const cols = parseJetTdefPage(buffer, tId, pageSize, isJet4);
    if (cols.length === 0) continue;
    const rows = readJetTableRows(buffer, { name: tName, tdefPage: tId, columns: cols }, pageSize, isJet4);
    userTables.set(tName, rows);
  }

  const teacherRows = findTableMatch(userTables, ["Teachers", "المعلمين", "المعلمون", "teachers"]);
  const classRows = findTableMatch(userTables, ["Classes", "الفصول", "الشعب", "classes"]);
  const subjectRows = findTableMatch(userTables, ["Subjects", "المواد", "subjects"]);
  const scheduleRows = findTableMatch(userTables, ["Schedule", "الجدول", "Timetable", "الحصص", "schedule"]);

  if (scheduleRows.length === 0) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "لم يتم العثور على جدول الحصص (Schedule / الجدول) داخل ملف العرف 7 — يُرجى تصديره إلى Excel ورفعه مباشرة.",
      { fallbackSuggested: true, reason: "missing_schedule_table" },
    );
  }

  const teachersById = new Map<string, string>();
  for (const r of teacherRows) {
    const id = pickField(r, ["id", "teacherid", "رقم", "الرقم"]);
    const name = pickField(r, ["name", "teachername", "اسم", "الاسم", "المعلم"]);
    if (id !== null && name !== null) {
      teachersById.set(String(id), String(name).trim());
    }
  }

  const classesById = new Map<string, string>();
  for (const r of classRows) {
    const id = pickField(r, ["id", "classid", "رقم", "الرقم"]);
    const label = pickField(r, ["name", "classlabel", "classname", "اسم", "الفصل", "الشعبة"]);
    if (id !== null && label !== null) {
      classesById.set(String(id), String(label).trim());
    }
  }

  const subjectsById = new Map<string, string>();
  for (const r of subjectRows) {
    const id = pickField(r, ["id", "subjectid", "رقم", "الرقم"]);
    const name = pickField(r, ["name", "subjectname", "اسم", "المادة"]);
    if (id !== null && name !== null) {
      subjectsById.set(String(id), String(name).trim());
    }
  }

  const stageKey: ComplexStageKey = options?.stageKey ?? "primary";
  const warnings: TimetableImportWarning[] = [];
  const slots: ImportedSlot[] = [];
  const usedClasses = new Set<string>();
  let maxPeriod = 7;

  for (const r of scheduleRows) {
    const rawDay = pickField(r, ["day", "dayofweek", "اليوم"]);
    const rawPeriod = pickField(r, ["period", "periodindex", "الحصة", "الحصه"]);
    const rawTeacher = pickField(r, ["teacherid", "teacher", "المعلم", "رقم المعلم"]);
    const rawClass = pickField(r, ["classid", "class", "الفصل", "رقم الفصل"]);
    const rawSubject = pickField(r, ["subjectid", "subject", "المادة", "الماده", "رقم المادة"]);
    const rawRoom = pickField(r, ["room", "القاعة", "القاعه"]);

    if (rawTeacher === null || rawClass === null) continue;

    let dayOfWeek = 0;
    if (typeof rawDay === "number") {
      dayOfWeek = rawDay >= 1 && rawDay <= 5 ? rawDay - 1 : Math.max(0, Math.min(4, rawDay));
    } else if (typeof rawDay === "string") {
      dayOfWeek = parseArabicDayIndex(rawDay) ?? 0;
    }
    if (dayOfWeek > 4) continue;

    const periodIndex = clampPeriodIndex(Number(rawPeriod) || 1);
    if (periodIndex > maxPeriod) maxPeriod = periodIndex;

    const teacherName = teachersById.get(String(rawTeacher)) ?? String(rawTeacher).trim();
    const classLabel = classesById.get(String(rawClass)) ?? String(rawClass).trim();
    const subjectName =
      rawSubject !== null
        ? subjectsById.get(String(rawSubject)) ?? String(rawSubject).trim()
        : "مادة دراسية";
    const roomLabel = rawRoom !== null ? String(rawRoom).trim() : undefined;

    usedClasses.add(normalizeArabicPersonName(classLabel));
    pushSlotBounded(slots, {
      dayOfWeek,
      periodIndex,
      teacherName,
      teacherKey: normalizeArabicPersonName(teacherName) || teacherName,
      classLabel,
      subjectName,
      roomLabel,
      stageKey,
      durationPeriods: 1,
      isWaitingReserve: /انتظار|احتياط/i.test(subjectName),
    });
  }

  // Phantom Class Guard (`فصل زائد` with 0 scheduled lessons — known Al-Urf 7 quirk)
  const phantomClasses: string[] = [];
  for (const label of Array.from(classesById.values())) {
    if (!usedClasses.has(normalizeArabicPersonName(label))) {
      phantomClasses.push(label);
    }
  }
  if (phantomClasses.length > 0) {
    warnings.push({
      code: "ALURF_PHANTOM_CLASSES_FILTERED",
      severity: "info",
      messageAr: `تم استبعاد ${phantomClasses.length} فصل زائد بلا حصص مجدولة من ملف العرف 7 (${phantomClasses.slice(0, 3).join("، ")}).`,
    });
  }

  if (slots.length === 0) {
    throw new TimingImportError(
      MDB_FALLBACK_TO_EXCEL_CODE,
      "لم يتم استخراج أي حصص صالحة من ملف العرف 7 — يُرجى التصدير إلى Excel ورفعه مباشرة.",
      { fallbackSuggested: true, reason: "empty_schedule_rows" },
    );
  }

  const entities = normalizeEntitiesFromSlots(slots);

  return {
    sourceKind: "alurf_mdb",
    titleAr: options?.titleAr?.trim() || "جدول مستورد من العرف 7 (.mdb)",
    stageKey,
    daysPerWeek: 5,
    periodsPerDay: maxPeriod,
    teachers: entities.teachers,
    classes: entities.classes,
    subjects: entities.subjects,
    slots,
    warnings,
    detectedEncoding: isJet4 ? "jet4-utf16le/windows-1256" : "jet3-windows-1256",
  };
}

// ─── 3. Excel / CSV Teacher-Matrix & Flat-Table Importer ─────────────────────

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseCsvRows(
  text: string,
  opts?: { maxRows?: number; maxCols?: number },
): string[][] {
  const maxRows = opts?.maxRows ?? MAX_EXCEL_ROWS;
  const maxCols = opts?.maxCols ?? MAX_EXCEL_COLS;
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter(l => l.trim().length > 0);
  if (lines.length === 0) return [];
  if (lines.length > maxRows) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      `تجاوز عدد صفوف ملف CSV الحد الأقصى الآمن (${maxRows} صف).`,
      { fallbackSuggested: false, reason: "csv_max_rows_exceeded" },
    );
  }
  const first = lines[0]!;
  const delimiter = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  return lines.map(line => {
    const cols = splitDelimitedLine(line, delimiter);
    if (cols.length > maxCols) {
      throw new TimingImportError(
        TIMING_IMPORT_INVALID_CODE,
        `تجاوز عدد أعمدة ملف CSV الحد الأقصى الآمن (${maxCols} عموداً).`,
        { fallbackSuggested: false, reason: "csv_max_cols_exceeded" },
      );
    }
    return cols;
  });
}

function parseMatrixHeaderCell(header: string): { dayOfWeek: number; periodIndex: number } | null {
  const trimmed = header.trim();
  if (!trimmed) return null;
  const dayOfWeek = parseArabicDayIndex(trimmed);
  if (dayOfWeek === null || dayOfWeek > 4) return null;

  // Match "ح1", "ح 1", "الحصة 1", "P1", or trailing digit 1..8
  const pMatch = /(?:حصة|حصه|ح|p|period)\s*[-:]?\s*([1-8])|[-_\s]([1-8])$/i.exec(trimmed);
  if (!pMatch) return null;
  const periodIndex = Number(pMatch[1] ?? pMatch[2]);
  if (!Number.isInteger(periodIndex) || periodIndex < 1 || periodIndex > 8) return null;
  return { dayOfWeek, periodIndex };
}

function parseMatrixSlotCell(rawCell: string): {
  classLabel: string;
  subjectName: string;
  isWaitingReserve: boolean;
} | null {
  const cleaned = rawCell.trim();
  if (!cleaned || cleaned === "-" || cleaned === "—" || cleaned === "فراغ" || cleaned === "فارغ") {
    return null;
  }
  if (/^(?:انتظار|احتياط|مناوبة)/i.test(cleaned)) {
    return { classLabel: "احتياط", subjectName: cleaned, isWaitingReserve: true };
  }

  // Split by newline, " - ", " | ", or "/" (keeping class labels like "1/أ" intact!)
  const parts = cleaned
    .split(/\n|\s+[-–—|]\s+|\s*\|\s*/)
    .map(p => p.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    // Detect which part looks like a class label (contains digits or slash like 1/أ, 2/3, سادس أ)
    const firstIsClass = /\d|^[أ-ي]\s*\/\s*\d|أول|ثاني|ثالث|رابع|خامس|سادس/.test(parts[0]!);
    return firstIsClass
      ? { classLabel: parts[0]!, subjectName: parts.slice(1).join(" - "), isWaitingReserve: false }
      : { classLabel: parts[1]!, subjectName: parts[0]!, isWaitingReserve: false };
  }

  return { classLabel: cleaned, subjectName: "حصة دراسية", isWaitingReserve: false };
}

export async function parseExcelTimetableMatrix(
  buffer: Buffer,
  options?: { titleAr?: string; stageKey?: ComplexStageKey },
): Promise<TimetableImportPayload> {
  if (!buffer || buffer.length === 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "ملف Excel/CSV فارغ ولا يحتوي على بيانات.",
    );
  }
  if (buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "تجاوز حجم ملف Excel الحد الأقصى المسموح (15 ميجابايت).",
    );
  }

  let rows: string[][] = [];
  let detectedEncoding = "xlsx";

  // ZIP / OOXML signature "PK"
  const isZipXlsx = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (isZipXlsx) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheet = workbook.worksheets[0];
      if (!sheet) {
        throw new Error("empty_sheet");
      }
      sheet.eachRow(row => {
        if (rows.length >= MAX_EXCEL_ROWS) {
          throw new TimingImportError(
            TIMING_IMPORT_INVALID_CODE,
            `تجاوز عدد صفوف ورقة Excel الحد الأقصى الآمن (${MAX_EXCEL_ROWS} صف).`,
            { fallbackSuggested: false, reason: "excel_max_rows_exceeded" },
          );
        }
        if (row.cellCount > MAX_EXCEL_COLS) {
          throw new TimingImportError(
            TIMING_IMPORT_INVALID_CODE,
            `تجاوز عدد أعمدة ورقة Excel الحد الأقصى الآمن (${MAX_EXCEL_COLS} عموداً).`,
            { fallbackSuggested: false, reason: "excel_max_cols_exceeded" },
          );
        }
        const vals: string[] = [];
        for (let c = 1; c <= row.cellCount; c++) {
          const cell = row.getCell(c);
          vals.push(cell.text ? cell.text.trim() : String(cell.value ?? "").trim());
        }
        if (vals.some(v => v.length > 0)) {
          rows.push(vals);
        }
      });
    } catch (err) {
      if (err instanceof TimingImportError) throw err;
      throw new TimingImportError(
        TIMING_IMPORT_INVALID_CODE,
        "تعذر قراءة ملف Excel (.xlsx) — يرجى التأكد أنه ملف غير تالف أو محمي بكلمة مرور.",
      );
    }
  } else {
    const decoded = decodeArabicBufferAuto(buffer);
    detectedEncoding = decoded.encoding;
    rows = parseCsvRows(decoded.text, { maxRows: MAX_EXCEL_ROWS, maxCols: MAX_EXCEL_COLS });
  }

  if (rows.length < 2) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "ملف الجدول لا يحتوي على صفوف كافية (مطلوب صف ترويسة + صف بيانات واحد على الأقل).",
    );
  }

  const stageKey: ComplexStageKey = options?.stageKey ?? "primary";
  const headerRow = rows[0]!;
  const matrixCols = new Map<number, { dayOfWeek: number; periodIndex: number }>();

  for (let c = 0; c < headerRow.length; c++) {
    const parsed = parseMatrixHeaderCell(headerRow[c]!);
    if (parsed) matrixCols.set(c, parsed);
  }

  const slots: ImportedSlot[] = [];
  const warnings: TimetableImportWarning[] = [];
  let sourceKind: "excel_matrix" | "excel_flat" = "excel_matrix";
  let maxPeriod = 7;

  if (matrixCols.size >= 2) {
    // Teacher-Matrix Layout: Col 0 = Teacher Name, Cols = "الأحد ح1 .. الخميس ح7"
    const teacherColIdx = headerRow.findIndex(h =>
      /المعلم|الاسم|اسم|teacher/i.test(h),
    );
    const nameCol = teacherColIdx >= 0 ? teacherColIdx : 0;

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r]!;
      const teacherName = (row[nameCol] ?? "").trim();
      if (!teacherName) continue;
      const teacherKey = normalizeArabicPersonName(teacherName) || teacherName;

      for (const [colIdx, coord] of Array.from(matrixCols.entries())) {
        const rawCell = row[colIdx] ?? "";
        const parsedCell = parseMatrixSlotCell(rawCell);
        if (!parsedCell) continue;
        const safePeriod = clampPeriodIndex(coord.periodIndex);
        if (safePeriod > maxPeriod) maxPeriod = safePeriod;
        pushSlotBounded(slots, {
          dayOfWeek: coord.dayOfWeek,
          periodIndex: safePeriod,
          teacherName,
          teacherKey,
          classLabel: parsedCell.classLabel,
          subjectName: parsedCell.subjectName,
          stageKey,
          durationPeriods: 1,
          isWaitingReserve: parsedCell.isWaitingReserve,
        });
      }
    }
  } else {
    // Flat Relational Table Layout (اليوم | الحصة | الفصل | المادة | المعلم | القاعة)
    sourceKind = "excel_flat";
    const normHeaders = headerRow.map(h => normalizeArabicPersonName(h));
    const findCol = (patterns: RegExp[]) =>
      normHeaders.findIndex(h => patterns.some(p => p.test(h)));

    const dayCol = findCol([/اليوم|يوم|day/i]);
    const periodCol = findCol([/الحصه|حصه|period/i]);
    const classCol = findCol([/الفصل|فصل|الشعبه|شعبه|class|section/i]);
    const subjectCol = findCol([/الماده|ماده|subject/i]);
    const teacherCol = findCol([/المعلم|معلم|الاسم|teacher/i]);
    const roomCol = findCol([/القاعه|قاعه|room/i]);

    if (dayCol < 0 || periodCol < 0 || teacherCol < 0) {
      throw new TimingImportError(
        TIMING_IMPORT_INVALID_CODE,
        "تعذر التعرف على أعمدة ملف Excel — يجب أن يحتوي إما على ترويسات المصفوفة (الأحد ح1 .. الخميس ح7) أو الأعمدة المسطّحة (اليوم، الحصة، الفصل، المادة، المعلم).",
      );
    }

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r]!;
      const teacherName = (row[teacherCol] ?? "").trim();
      if (!teacherName) continue;
      const dayOfWeek = parseArabicDayIndex(row[dayCol] ?? "") ?? 0;
      if (dayOfWeek > 4) continue;
      const periodIndex = clampPeriodIndex(
        Number((row[periodCol] ?? "").replace(/[^\d]/g, "")) || 1,
      );
      if (periodIndex > maxPeriod) maxPeriod = periodIndex;
      const classLabel = (classCol >= 0 ? row[classCol] : "")?.trim() || "1/أ";
      const subjectName = (subjectCol >= 0 ? row[subjectCol] : "")?.trim() || "مادة دراسية";
      const roomLabel = roomCol >= 0 && row[roomCol]?.trim() ? row[roomCol]!.trim() : undefined;

      pushSlotBounded(slots, {
        dayOfWeek,
        periodIndex,
        teacherName,
        teacherKey: normalizeArabicPersonName(teacherName) || teacherName,
        classLabel,
        subjectName,
        roomLabel,
        stageKey,
        durationPeriods: 1,
        isWaitingReserve: /انتظار|احتياط/i.test(subjectName),
      });
    }
  }

  if (slots.length === 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "لم يتم العثور على حصص صالحة داخل ملف Excel/CSV.",
    );
  }

  const entities = normalizeEntitiesFromSlots(slots);

  return {
    sourceKind,
    titleAr:
      options?.titleAr?.trim() ||
      (sourceKind === "excel_matrix" ? "جدول مستورد من مصفوفة Excel" : "جدول مستورد من Excel المسطّح"),
    stageKey,
    daysPerWeek: 5,
    periodsPerDay: maxPeriod,
    teachers: entities.teachers,
    classes: entities.classes,
    subjects: entities.subjects,
    slots,
    warnings,
    detectedEncoding,
  };
}

// ─── 4. Safe Huduri / Noor / Faris Daily Absence CSV/TSV Importer ────────────

export interface ParsedHuduriAbsenceRow {
  teacherKey: string;
  teacherName: string;
  dateIso: string;
  eventType: AbsenceEventType;
  source: AbsenceSource;
  waitingReasonCode: WaitingReasonCode;
  reasonAr: string;
  effectiveFromTime: string | null;
}

function classifyAbsenceText(rawStatus: string, rawReason: string): {
  eventType: AbsenceEventType;
  waitingReasonCode: WaitingReasonCode;
} {
  const combined = `${rawStatus} ${rawReason}`;
  if (/استئذان|خروج مبكر|early.?exit/i.test(combined)) {
    return { eventType: "early_exit_permission", waitingReasonCode: "early_exit" };
  }
  if (/مرضي|مرضيه|تقرير طبي|sick/i.test(combined)) {
    return { eventType: "sick_leave", waitingReasonCode: "sick_leave" };
  }
  if (/اضطرار|طارئ|emergency/i.test(combined)) {
    return { eventType: "full_day_absence", waitingReasonCode: "emergency_leave" };
  }
  if (/تأخر|تاخر|tardy|late/i.test(combined)) {
    return { eventType: "morning_tardy", waitingReasonCode: "other" };
  }
  if (/تكليف|انتداب|مهمه|مهمة|official/i.test(combined)) {
    return { eventType: "official_assignment", waitingReasonCode: "official_assignment" };
  }
  if (/دوره|دورة|تدريب|training/i.test(combined)) {
    return { eventType: "official_assignment", waitingReasonCode: "training" };
  }
  if (/بدون عذر|unexcused/i.test(combined)) {
    return { eventType: "full_day_absence", waitingReasonCode: "unexcused" };
  }
  return { eventType: "full_day_absence", waitingReasonCode: "other" };
}

function detectAbsenceSource(rawSource: string): AbsenceSource {
  if (/فارس|faris/i.test(rawSource)) return "faris_csv";
  if (/نور|noor/i.test(rawSource)) return "noor_csv";
  return "huduri_csv";
}

function normalizeIsoDate(raw: string, fallbackIso: string): string {
  const trimmed = raw.trim();
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(trimmed);
  if (iso) {
    return `${iso[1]}-${iso[2]!.padStart(2, "0")}-${iso[3]!.padStart(2, "0")}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(trimmed);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
  }
  return fallbackIso;
}

function normalizeTimeHHMM(raw: string): string | null {
  const m = /(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!m) return null;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/**
 * Parses safe exported Huduri / Noor / Faris daily absence CSV/TSV files.
 * Zero browser scraping — purely deterministic local file parsing.
 */
export function parseHuduriAbsenceCsv(
  text: string,
  defaultDateIso?: string,
): ParsedHuduriAbsenceRow[] {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const rows = parseCsvRows(cleaned, {
    maxRows: MAX_CSV_ABSENCE_ROWS,
    maxCols: MAX_EXCEL_COLS,
  });
  if (rows.length < 2) return [];

  const fallbackDate = defaultDateIso ?? new Date().toISOString().slice(0, 10);
  const headers = rows[0]!.map(h => normalizeArabicPersonName(h));
  const findCol = (patterns: RegExp[]) => headers.findIndex(h => patterns.some(p => p.test(h)));

  const nameCol = findCol([/المعلم|الموظف|الاسم|اسم|name|teacher|staff/i]);
  const dateCol = findCol([/التاريخ|تاريخ|date/i]);
  const statusCol = findCol([/الحاله|حاله|النوع|نوع|status|type/i]);
  const reasonCol = findCol([/السبب|سبب|ملاحظات|العذر|reason|note/i]);
  const timeCol = findCol([/الوقت|وقت|الساعه|ساعه|خروج|time|from/i]);
  const sourceCol = findCol([/المصدر|المنصه|source|system/i]);

  if (nameCol < 0) {
    throw new TimingImportError(
      TIMING_IMPORT_INVALID_CODE,
      "تعذر العثور على عمود اسم المعلم/الموظف في ملف الغياب المصدّر (حضوري/نور/فارس).",
    );
  }

  const parsed: ParsedHuduriAbsenceRow[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    const teacherName = (row[nameCol] ?? "").trim();
    if (!teacherName) continue;

    const rawStatus = statusCol >= 0 ? (row[statusCol] ?? "").trim() : "";
    const rawReason = reasonCol >= 0 ? (row[reasonCol] ?? "").trim() : "";
    const rawTime = timeCol >= 0 ? (row[timeCol] ?? "").trim() : "";
    const rawSource = sourceCol >= 0 ? (row[sourceCol] ?? "").trim() : "";
    const rawDate = dateCol >= 0 ? (row[dateCol] ?? "").trim() : "";

    // Skip explicitly present rows from full Huduri attendance exports
    if (/^(?:حاضر|منتظم|present|on_time)$/i.test(rawStatus)) continue;

    const { eventType, waitingReasonCode } = classifyAbsenceText(rawStatus, rawReason);
    const effectiveFromTime = normalizeTimeHHMM(rawTime);

    parsed.push({
      teacherKey: normalizeArabicPersonName(teacherName) || teacherName,
      teacherName,
      dateIso: normalizeIsoDate(rawDate, fallbackDate),
      eventType,
      source: detectAbsenceSource(rawSource),
      waitingReasonCode,
      reasonAr: rawReason || rawStatus || "غياب مسجّل من ملف الحضور",
      effectiveFromTime,
    });
  }

  return parsed;
}

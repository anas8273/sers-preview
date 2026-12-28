/**
 * SERS v8.1-S9 — Hermetic Unit Tests:
 * - Pure-JS Importers (`aSc OmanXML` UTF-8 & CP1256, `Al-Urf 7 .mdb` Jet4 binary + fallback guards,
 *   `Excel` matrix & flat CSV, `Huduri/Noor/Faris` absence CSV)
 * - 0–100 Timetable Fairness Certificate (`computeTimetableFairnessScore`)
 * - Global 25-Period Waiting Solver + 3-Tier Escalation + 0 SAR WhatsApp Slip (`KS-10`)
 * - 15 Saudi Cities Adhan Prayer Times (`KS-10`)
 * - Non-Saudi Iqama Expiry Classifier (`KS-09`) & 9:00 AM Early-Exit Resolver
 * - 114 Live Smart Documents Catalog Integrity (`SERS-ADM-15..24`, `SERS-SAF-06..10`, `SERS-TIM-01..06`)
 */

import ExcelJS from "exceljs";
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import {
  MDB_FALLBACK_TO_EXCEL_CODE,
  SAUDI_CITIES_ADHAN,
  TIMING_IMPORT_INVALID_CODE,
  buildDefaultBellPeriods,
  classifyIqamaExpiry,
  computeSaudiCityPrayerTimes,
  computeTimetableFairnessScore,
  computeWaitingCandidateCost,
  formatWaitingWhatsAppSlip,
  maskIqamaLast4,
  resolveAffectedPeriodsAfterExit,
  solveGlobalWaitingAssignments,
  type ImportedSlot,
  type UncoveredWaitingSlot,
  type WaitingTeacherCandidate,
} from "../shared/sch-timing-contracts";
import {
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
  getSmartDocumentByCode,
  listLiveSmartDocuments,
} from "../shared/smart-documents-catalog";
import {
  MAX_EXCEL_ROWS,
  MAX_IMPORTED_SLOTS,
  MAX_IMPORT_DURATION_PERIODS,
  MAX_IMPORT_PERIOD_INDEX,
  MAX_MDB_SIZE_BYTES,
  TimingImportError,
  parseAlUrfMdb,
  parseAscOmanXml,
  parseExcelTimetableMatrix,
  parseHuduriAbsenceCsv,
} from "./v8-timing-importers";

// ─── Helper: Build Genuine Binary Jet4 `.mdb` Fixture In-Memory ──────────────

interface SynthColSpec {
  name: string;
  colType: 3 | 4 | 10; // 3=INT16, 4=INT32, 10=TEXT
  isFixed: boolean;
  length: number;
}

function buildSyntheticJet4Mdb(
  tables: Array<{
    name: string;
    columns: SynthColSpec[];
    rows: Array<Record<string, number | string>>;
  }>,
  opts?: { passwordProtected?: boolean },
): Buffer {
  const PAGE_SIZE = 4096;
  // Page 0: DB Header, Page 1: unused, Page 2: MSysObjects TDEF, Page 3: MSysObjects Data
  // Each user table gets 2 pages: TDEF page + Data page
  const totalPages = 4 + tables.length * 2;
  const buf = Buffer.alloc(totalPages * PAGE_SIZE, 0);

  // Page 0: Jet4 Magic Header
  buf[0] = 0x00;
  buf[1] = 0x01;
  buf.write("Standard Jet DB", 4, "ascii");
  buf[20] = 0x01; // Jet4 (4096-byte pages)

  if (opts?.passwordProtected) {
    // Write non-zero RC4-masked password bytes at offset 0x42..0x55
    const rawPwd = Buffer.from("secret123", "utf16le");
    const maskStart = 0x42 - 0x18;
    const rc4Mask = [
      0x86, 0xfb, 0xec, 0x37, 0x5d, 0x44, 0x9c, 0xfa, 0xc6, 0x5e, 0x28, 0xe6, 0x13, 0xb6, 0x8a, 0x60,
      0x54, 0x94, 0x7b, 0x36, 0xf5, 0x72, 0xdf, 0xb1, 0x77, 0xf4, 0x13, 0x43, 0xcf, 0xaf, 0xb1, 0x33,
      0x34, 0x61, 0x79, 0x5b, 0x92, 0xb5, 0x7c, 0x2a, 0x05, 0xf1, 0x7c, 0x99, 0x01, 0x1b, 0x98, 0xfd,
      0x12, 0x4f, 0x4a, 0x94, 0x6c, 0x3e, 0x60, 0x26, 0x5f, 0x95, 0xf8, 0xd0, 0x89, 0x24, 0x85, 0x67,
    ];
    for (let i = 0; i < rawPwd.length; i++) {
      buf[0x42 + i] = rawPwd[i]! ^ rc4Mask[maskStart + i]!;
    }
  }

  function writeTdefPage(pageIdx: number, cols: SynthColSpec[]) {
    const base = pageIdx * PAGE_SIZE;
    buf[base] = 0x02;
    buf[base + 1] = 0x01;
    buf.writeUInt16LE(cols.length, base + 45);
    buf.writeUInt32LE(0, base + 51); // 0 real indexes

    let cursor = base + 63;
    let fixedOff = 0;
    let varIdx = 0;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i]!;
      buf[cursor] = c.colType;
      buf.writeUInt16LE(i, cursor + 5); // colNum
      buf.writeUInt16LE(c.isFixed ? 0 : varIdx++, cursor + 7);
      buf[cursor + 15] = c.isFixed ? 0x01 : 0x00;
      buf.writeUInt16LE(c.isFixed ? fixedOff : 0, cursor + 21);
      buf.writeUInt16LE(c.length, cursor + 23);
      if (c.isFixed) fixedOff += c.length;
      cursor += 25;
    }
    for (const c of cols) {
      const nameBuf = Buffer.from(c.name, "utf16le");
      buf.writeUInt16LE(nameBuf.length, cursor);
      cursor += 2;
      nameBuf.copy(buf, cursor);
      cursor += nameBuf.length;
    }
  }

  function writeDataPage(
    pageIdx: number,
    tdefPage: number,
    cols: SynthColSpec[],
    rows: Array<Record<string, number | string>>,
  ) {
    const base = pageIdx * PAGE_SIZE;
    buf[base] = 0x01;
    buf[base + 1] = 0x01;
    buf.writeUInt32LE(tdefPage, base + 4);
    buf.writeUInt16LE(rows.length, base + 12);

    let writeEnd = PAGE_SIZE;
    const fixedCols = cols.filter(c => c.isFixed);
    const varCols = cols.filter(c => !c.isFixed);

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r]!;
      const chunks: Buffer[] = [];
      const colCountBuf = Buffer.alloc(2);
      colCountBuf.writeUInt16LE(cols.length, 0);
      chunks.push(colCountBuf);

      // Fixed columns payload
      for (const fc of fixedCols) {
        const val = Number(row[fc.name] ?? 0);
        const fb = Buffer.alloc(fc.length);
        if (fc.colType === 3) fb.writeInt16LE(val, 0);
        else fb.writeInt32LE(val, 0);
        chunks.push(fb);
      }

      // Variable columns payload (encoded as Jet4 compressed CP1256 `0xFF 0xFE` to test CP1256 decoding!)
      let curOffset = chunks.reduce((acc, b) => acc + b.length, 0);
      const varOffsets: number[] = [];
      for (const vc of varCols) {
        varOffsets.push(curOffset);
        const strVal = String(row[vc.name] ?? "");
        const encoded = Buffer.concat([
          Buffer.from([0xff, 0xfe]),
          iconv.encode(strVal, "windows-1256"),
        ]);
        chunks.push(encoded);
        curOffset += encoded.length;
      }
      varOffsets.push(curOffset); // end sentinel

      // Variable offset table (stored right-to-left) + varCount (2 bytes)
      const varTableBuf = Buffer.alloc((varCols.length + 1) * 2 + 2);
      for (let v = 0; v <= varCols.length; v++) {
        const pos = (varCols.length - v) * 2;
        varTableBuf.writeUInt16LE(varOffsets[v]!, pos);
      }
      varTableBuf.writeUInt16LE(varCols.length, (varCols.length + 1) * 2);
      chunks.push(varTableBuf);

      // Null mask (all columns present = 1)
      const nullMaskBytes = Math.ceil(cols.length / 8);
      const nullMask = Buffer.alloc(nullMaskBytes, 0xff);
      chunks.push(nullMask);

      const fullRow = Buffer.concat(chunks);
      writeEnd -= fullRow.length;
      fullRow.copy(buf, base + writeEnd);
      buf.writeUInt16LE(writeEnd, base + 14 + r * 2);
    }
  }

  // Write MSysObjects (Page 2 TDEF, Page 3 Data)
  const sysCols: SynthColSpec[] = [
    { name: "Id", colType: 4, isFixed: true, length: 4 },
    { name: "Type", colType: 3, isFixed: true, length: 2 },
    { name: "Name", colType: 10, isFixed: false, length: 64 },
  ];
  writeTdefPage(2, sysCols);
  const sysRows = tables.map((t, idx) => ({
    Id: 4 + idx * 2,
    Type: 1,
    Name: t.name,
  }));
  writeDataPage(3, 2, sysCols, sysRows);

  // Write User Tables
  tables.forEach((t, idx) => {
    const tdefPage = 4 + idx * 2;
    const dataPage = tdefPage + 1;
    writeTdefPage(tdefPage, t.columns);
    writeDataPage(dataPage, tdefPage, t.columns, t.rows);
  });

  return buf;
}

// ─── 1. aSc OmanXML Importer (UTF-8 & Windows-1256 CP1256) ───────────────────

describe("v8.1-S9 Importers — aSc OmanXML (UTF-8 & Windows-1256 Arabic)", () => {
  const sampleAscXml = `<?xml version="1.0" encoding="__ENC__"?>
<timetable ascttversion="2012">
  <periods>
    <period period="1" name="الحصة الأولى" starttime="07:00" endtime="07:45" />
    <period period="2" name="الحصة الثانية" starttime="07:45" endtime="08:30" />
  </periods>
  <daysdefs>
    <daysdef id="D0" days="10000" name="الأحد" />
    <daysdef id="D1" days="01000" name="الاثنين" />
  </daysdefs>
  <subjects>
    <subject id="S1" name="الرياضيات" short="ريض" />
    <subject id="S2" name="العلوم" short="علوم" />
  </subjects>
  <teachers>
    <teacher id="T1" name="أ. خالد العتيبي" short="خالد" />
    <teacher id="T2" name="أ. فهد الدوسري" short="فهد" />
  </teachers>
  <classes>
    <class id="C1" name="1/أ" short="1أ" />
    <class id="C2" name="1/ب" short="1ب" />
  </classes>
  <classrooms>
    <classroom id="R1" name="معمل العلوم 1" />
  </classrooms>
  <lessons>
    <lesson id="L1" classids="C1" subjectid="S1" teacherids="T1" periodsperweek="5" durationperiods="1" />
    <lesson id="L2" classids="C2" subjectid="S2" teacherids="T2" classroomids="R1" periodsperweek="2" durationperiods="2" />
  </lessons>
  <cards>
    <card lessonid="L1" period="1" days="10000" />
    <card lessonid="L2" period="2" days="01000" classroomids="R1" />
  </cards>
</timetable>`;

  it("parses UTF-8 aSc OmanXML including periods, double-period labs, and classrooms", () => {
    const utf8Buf = Buffer.from(sampleAscXml.replace("__ENC__", "utf-8"), "utf8");
    const result = parseAscOmanXml(utf8Buf, { stageKey: "intermediate" });

    expect(result.sourceKind).toBe("asc_oman_xml");
    expect(result.detectedEncoding).toBe("utf-8");
    expect(result.stageKey).toBe("intermediate");
    expect(result.teachers).toHaveLength(2);
    expect(result.classes).toHaveLength(2);
    expect(result.subjects).toHaveLength(2);
    expect(result.detectedPeriods).toHaveLength(2);
    expect(result.detectedPeriods?.[0]?.startTime).toBe("07:00");

    expect(result.slots).toHaveLength(2);
    expect(result.slots[0]).toMatchObject({
      dayOfWeek: 0,
      periodIndex: 1,
      teacherName: "أ. خالد العتيبي",
      classLabel: "1/أ",
      subjectName: "الرياضيات",
      durationPeriods: 1,
    });
    expect(result.slots[1]).toMatchObject({
      dayOfWeek: 1,
      periodIndex: 2,
      teacherName: "أ. فهد الدوسري",
      classLabel: "1/ب",
      subjectName: "العلوم",
      roomLabel: "معمل العلوم 1",
      durationPeriods: 2,
    });
  });

  it("auto-detects and decodes Windows-1256 (CP1256) Arabic aSc XML cleanly", () => {
    const cp1256Buf = iconv.encode(sampleAscXml.replace("__ENC__", "windows-1256"), "windows-1256");
    const result = parseAscOmanXml(cp1256Buf);

    expect(result.detectedEncoding).toBe("windows-1256");
    expect(result.warnings.some(w => w.code === "CP1256_DETECTED")).toBe(true);
    expect(result.slots[0]?.teacherName).toBe("أ. خالد العتيبي");
    expect(result.slots[0]?.subjectName).toBe("الرياضيات");
    expect(result.slots[1]?.roomLabel).toBe("معمل العلوم 1");
  });
});

// ─── 2. Al-Urf 7 `.mdb` Pure-JS Jet4 Binary Parser & Fallback Guards ─────────

describe("v8.1-S9 Importers — Al-Urf 7 (.mdb) Pure-JS Jet4 Binary & Fallback Guards", () => {
  const alUrfTables = [
    {
      name: "المعلمين",
      columns: [
        { name: "Id", colType: 4 as const, isFixed: true, length: 4 },
        { name: "Name", colType: 10 as const, isFixed: false, length: 120 },
      ],
      rows: [
        { Id: 1, Name: "سعد القحطاني" },
        { Id: 2, Name: "ناصر الشمري" },
      ],
    },
    {
      name: "الفصول",
      columns: [
        { name: "Id", colType: 4 as const, isFixed: true, length: 4 },
        { name: "Name", colType: 10 as const, isFixed: false, length: 64 },
      ],
      rows: [
        { Id: 10, Name: "2/أ" },
        { Id: 11, Name: "2/ب" },
        { Id: 12, Name: "فصل زائد 99" }, // Phantom class with 0 lessons!
      ],
    },
    {
      name: "المواد",
      columns: [
        { name: "Id", colType: 4 as const, isFixed: true, length: 4 },
        { name: "Name", colType: 10 as const, isFixed: false, length: 80 },
      ],
      rows: [
        { Id: 100, Name: "لغتي الجميلة" },
        { Id: 101, Name: "الدراسات الإسلامية" },
      ],
    },
    {
      name: "الجدول",
      columns: [
        { name: "Day", colType: 3 as const, isFixed: true, length: 2 },
        { name: "Period", colType: 3 as const, isFixed: true, length: 2 },
        { name: "TeacherId", colType: 4 as const, isFixed: true, length: 4 },
        { name: "ClassId", colType: 4 as const, isFixed: true, length: 4 },
        { name: "SubjectId", colType: 4 as const, isFixed: true, length: 4 },
      ],
      rows: [
        { Day: 1, Period: 1, TeacherId: 1, ClassId: 10, SubjectId: 100 },
        { Day: 1, Period: 2, TeacherId: 2, ClassId: 11, SubjectId: 101 },
        { Day: 2, Period: 3, TeacherId: 1, ClassId: 11, SubjectId: 100 },
      ],
    },
  ];

  it("extracts Arabic Teachers, Classes, Subjects, Schedule from binary Jet4 .mdb and filters phantom classes", () => {
    const mdbBuf = buildSyntheticJet4Mdb(alUrfTables);
    const result = parseAlUrfMdb(mdbBuf, { stageKey: "primary" });

    expect(result.sourceKind).toBe("alurf_mdb");
    expect(result.slots).toHaveLength(3);
    expect(result.slots[0]).toMatchObject({
      dayOfWeek: 0,
      periodIndex: 1,
      teacherName: "سعد القحطاني",
      classLabel: "2/أ",
      subjectName: "لغتي الجميلة",
    });
    expect(result.classes.map(c => c.labelAr)).not.toContain("فصل زائد 99");
    expect(result.warnings.some(w => w.code === "ALURF_PHANTOM_CLASSES_FILTERED")).toBe(true);
  });

  it("returns structured MDB_FALLBACK_TO_EXCEL error on password-protected .mdb", () => {
    const pwdMdb = buildSyntheticJet4Mdb(alUrfTables, { passwordProtected: true });
    expect(() => parseAlUrfMdb(pwdMdb)).toThrowError(TimingImportError);
    try {
      parseAlUrfMdb(pwdMdb);
    } catch (err) {
      const e = err as TimingImportError;
      expect(e.code).toBe(MDB_FALLBACK_TO_EXCEL_CODE);
      expect(e.fallbackSuggested).toBe(true);
      expect(e.reason).toBe("password_protected");
    }
  });

  it("rejects non-Jet magic bytes with MDB_FALLBACK_TO_EXCEL and enforces 15 MB size cap", () => {
    const badMagic = Buffer.from("NOT_A_JET_DATABASE_HEADER_CONTENT_000000");
    try {
      parseAlUrfMdb(badMagic);
      expect.unreachable("Should have thrown MDB_FALLBACK_TO_EXCEL");
    } catch (err) {
      expect((err as TimingImportError).code).toBe(MDB_FALLBACK_TO_EXCEL_CODE);
    }

    const oversized = Buffer.alloc(MAX_MDB_SIZE_BYTES + 16);
    oversized.write("Standard Jet DB", 4, "ascii");
    try {
      parseAlUrfMdb(oversized);
      expect.unreachable("Should have thrown TIMING_IMPORT_INVALID");
    } catch (err) {
      expect((err as TimingImportError).code).toBe(TIMING_IMPORT_INVALID_CODE);
    }
  });
});

// ─── 3. Excel Matrix & Huduri Absence CSV Importers ──────────────────────────

describe("v8.1-S9 Importers — Excel Teacher Matrix (.xlsx) & Huduri Absence CSV", () => {
  it("parses real ExcelJS .xlsx teacher-matrix workbook (الأحد ح1 .. الخميس ح7)", async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("الجدول");
    sheet.addRow(["اسم المعلم", "الأحد ح1", "الأحد ح2", "الاثنين ح1", "الخميس ح7"]);
    sheet.addRow(["أ. تركي الحربي", "1/أ - رياضيات", "1/ب - رياضيات", "انتظار", "2/أ - رياضيات"]);
    sheet.addRow(["أ. سلطان الغامدي", "2/أ - علوم", "-", "1/أ - علوم", ""]);

    const arrayBuf = await wb.xlsx.writeBuffer();
    const payload = await parseExcelTimetableMatrix(Buffer.from(arrayBuf), {
      stageKey: "secondary",
    });

    expect(payload.sourceKind).toBe("excel_matrix");
    expect(payload.teachers).toHaveLength(2);
    expect(payload.slots).toHaveLength(6);
    expect(payload.slots.find(s => s.isWaitingReserve)).toMatchObject({
      dayOfWeek: 1,
      periodIndex: 1,
      teacherName: "أ. تركي الحربي",
      isWaitingReserve: true,
    });
    expect(payload.slots.find(s => s.dayOfWeek === 4 && s.periodIndex === 7)).toMatchObject({
      classLabel: "2/أ",
      subjectName: "رياضيات",
    });
  });

  it("parses safe exported Huduri/Noor/Faris absence CSV (skips حاضر rows, detects 09:00 early exit)", () => {
    const csv = [
      "اسم المعلم,التاريخ,الحالة,وقت الخروج,السبب,المصدر",
      "أ. خالد العتيبي,2026-10-12,حاضر,,منتظم,حضوري",
      "أ. فهد الدوسري,2026-10-12,إجازة مرضية,,تقرير طبي معتمد,فارس",
      "أ. سعد القحطاني,2026-10-12,استئذان خروج مبكر,09:00,ظرف أسري طارئ,حضوري",
      "أ. ناصر الشمري,2026-10-12,تأخر صباحي,07:25,تأخر 25 دقيقة,حضوري",
    ].join("\n");

    const rows = parseHuduriAbsenceCsv(csv, "2026-10-12");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      teacherName: "أ. فهد الدوسري",
      eventType: "sick_leave",
      source: "faris_csv",
      waitingReasonCode: "sick_leave",
    });
    expect(rows[1]).toMatchObject({
      teacherName: "أ. سعد القحطاني",
      eventType: "early_exit_permission",
      waitingReasonCode: "early_exit",
      effectiveFromTime: "09:00",
    });
    expect(rows[2]).toMatchObject({
      teacherName: "أ. ناصر الشمري",
      eventType: "morning_tardy",
      effectiveFromTime: "07:25",
    });
  });
});

// ─── 4. 0–100 Timetable Fairness Certificate ─────────────────────────────────

describe("v8.1-S9 Math — 0–100 Timetable Fairness Certificate (شهادة عدالة الجدول)", () => {
  it("awards high score (>= 88/100) to an equitable schedule and low score to a skewed schedule", () => {
    // Equitable schedule: 3 teachers, 0 internal gaps, equal first/last per quota, 1 Golden Early-Exit Day each, <= 3 streak
    const fairSlots: ImportedSlot[] = [];
    const teachers = ["أ. عادل", "أ. محمد", "أ. يوسف"];
    for (let t = 0; t < teachers.length; t++) {
      for (let d = 0; d < 5; d++) {
        // Golden Early-Exit Day on day === t (finishes at P3)
        const periods = d === t ? [1, 2, 3] : d === (t + 1) % 5 ? [5, 6, 7] : [2, 3, 4];
        for (const p of periods) {
          fairSlots.push({
            dayOfWeek: d,
            periodIndex: p,
            teacherName: teachers[t]!,
            classLabel: `${t + 1}/أ`,
            subjectName: "رياضيات",
          });
        }
      }
    }

    const fairReport = computeTimetableFairnessScore({
      slots: fairSlots,
      daysPerWeek: 5,
      periodsPerDay: 7,
      teacherQuotas: { "أ. عادل": 15, "أ. محمد": 15, "أ. يوسف": 15 },
      teacherSupervisionCounts: { "أ. عادل": 1, "أ. محمد": 1, "أ. يوسف": 1 },
    });

    expect(fairReport.dimensions).toHaveLength(5);
    expect(fairReport.dimensions.reduce((s, d) => s + d.maxScore, 0)).toBe(100);
    expect(fairReport.totalScore).toBeGreaterThanOrEqual(88);
    expect(["excellent", "very_good"]).toContain(fairReport.gradeTier);

    // Skewed schedule: Teacher 1 gets gaps (P1 & P7 every day), Teacher 2 gets 6 consecutive periods + heavy supervision
    const unfairSlots: ImportedSlot[] = [
      ...[0, 1, 2, 3, 4].flatMap(d => [
        { dayOfWeek: d, periodIndex: 1, teacherName: "أ. مثقل", classLabel: "1/أ", subjectName: "رياضيات" },
        { dayOfWeek: d, periodIndex: 7, teacherName: "أ. مثقل", classLabel: "1/ب", subjectName: "رياضيات" },
      ]),
      ...[0, 1, 2].flatMap(d =>
        [1, 2, 3, 4, 5, 6].map(p => ({
          dayOfWeek: d,
          periodIndex: p,
          teacherName: "أ. مرهق",
          classLabel: "2/أ",
          subjectName: "علوم",
        })),
      ),
      ...[0, 1, 2].flatMap(d =>
        [2, 3].map(p => ({
          dayOfWeek: d,
          periodIndex: p,
          teacherName: "أ. مرتاح",
          classLabel: "3/أ",
          subjectName: "فنية",
        })),
      ),
    ];

    const unfairReport = computeTimetableFairnessScore({
      slots: unfairSlots,
      daysPerWeek: 5,
      periodsPerDay: 7,
      teacherQuotas: { "أ. مثقل": 18, "أ. مرهق": 18, "أ. مرتاح": 18 },
      teacherSupervisionCounts: { "أ. مثقل": 4, "أ. مرهق": 0, "أ. مرتاح": 0 },
    });

    expect(unfairReport.totalScore).toBeLessThan(65);
    expect(fairReport.totalScore).toBeGreaterThan(unfairReport.totalScore + 25);
    expect(unfairReport.recommendationsAr.length).toBeGreaterThanOrEqual(2);
  });
});

// ─── 5. Global 25-Period Waiting Solver + 3-Tier Escalation + 0 SAR WhatsApp ─

describe("v8.1-S9 Solver — Global 25-Period Waiting Solver, Exact Formula & 3-Tier Escalation", () => {
  it("computes the exact 6-term fairness cost formula", () => {
    const cost = computeWaitingCandidateCost({
      yearWaitRatio: 0.5, // 35 * 0.5 = 17.5
      todayLoad: 0.4, // 25 * 0.4 = 10.0
      consecutiveRisk: 0.35, // 20 * 0.35 = 7.0
      supervisionToday: 1, // 15 * 1 = 15.0
      affinity: 1, // -10 * 1 = -10.0
      headroom: 0.2, // -5 * 0.2 = -1.0
    });
    expect(cost.totalCost).toBeCloseTo(38.5, 3);
  });

  it("solves 25 uncovered periods globally in 1 pass, respects exemptions, and escalates Tier 1 -> Tier 2 -> Tier 3 on Period 3 peak crunch", () => {
    // 25 uncovered slots across periods 1..7, with Period 3 peak crunch of 6 uncovered classes!
    const uncoveredSlots: UncoveredWaitingSlot[] = [
      // Period 1 (3)
      { periodIndex: 1, classLabel: "1/أ", subjectName: "رياضيات", absentTeacherName: "أ. غائب 1", waitingReasonCode: "sick_leave" },
      { periodIndex: 1, classLabel: "1/ب", subjectName: "علوم", absentTeacherName: "أ. غائب 2", waitingReasonCode: "emergency_leave" },
      { periodIndex: 1, classLabel: "1/ج", subjectName: "لغتي", absentTeacherName: "أ. غائب 3", waitingReasonCode: "sick_leave" },
      // Period 2 (3)
      { periodIndex: 2, classLabel: "2/أ", subjectName: "رياضيات", absentTeacherName: "أ. غائب 1", waitingReasonCode: "sick_leave" },
      { periodIndex: 2, classLabel: "2/ب", subjectName: "إنجليزي", absentTeacherName: "أ. غائب 4", waitingReasonCode: "official_assignment" },
      { periodIndex: 2, classLabel: "2/ج", subjectName: "علوم", absentTeacherName: "أ. غائب 2", waitingReasonCode: "emergency_leave" },
      // Period 3 — PEAK CONGESTION (6 simultaneous classes, only 4 free regular teachers + 1 Activity Leader -> forces Tier 1 + Tier 2 + Tier 3!)
      { periodIndex: 3, classLabel: "3/أ", subjectName: "رياضيات", absentTeacherName: "أ. غائب 1", waitingReasonCode: "sick_leave" },
      { periodIndex: 3, classLabel: "3/ب", subjectName: "علوم", absentTeacherName: "أ. غائب 2", waitingReasonCode: "emergency_leave" },
      { periodIndex: 3, classLabel: "3/ج", subjectName: "لغتي", absentTeacherName: "أ. غائب 3", waitingReasonCode: "sick_leave" },
      { periodIndex: 3, classLabel: "3/د", subjectName: "إنجليزي", absentTeacherName: "أ. غائب 4", waitingReasonCode: "official_assignment" },
      { periodIndex: 3, classLabel: "4/أ", subjectName: "اجتماعيات", absentTeacherName: "أ. غائب 5", waitingReasonCode: "training" },
      { periodIndex: 3, classLabel: "4/ب", subjectName: "حاسب", absentTeacherName: "أ. غائب 6", waitingReasonCode: "unexcused" },
      // Period 4 (4)
      { periodIndex: 4, classLabel: "4/ج", subjectName: "رياضيات", absentTeacherName: "أ. غائب 1" },
      { periodIndex: 4, classLabel: "5/أ", subjectName: "علوم", absentTeacherName: "أ. غائب 2" },
      { periodIndex: 4, classLabel: "5/ب", subjectName: "لغتي", absentTeacherName: "أ. غائب 3" },
      { periodIndex: 4, classLabel: "5/ج", subjectName: "إنجليزي", absentTeacherName: "أ. غائب 4" },
      // Period 5 (4)
      { periodIndex: 5, classLabel: "6/أ", subjectName: "رياضيات", absentTeacherName: "أ. غائب 1" },
      { periodIndex: 5, classLabel: "6/ب", subjectName: "علوم", absentTeacherName: "أ. غائب 2" },
      { periodIndex: 5, classLabel: "6/ج", subjectName: "اجتماعيات", absentTeacherName: "أ. غائب 5" },
      { periodIndex: 5, classLabel: "6/د", subjectName: "حاسب", absentTeacherName: "أ. غائب 6" },
      // Period 6 (3)
      { periodIndex: 6, classLabel: "1/أ", subjectName: "لغتي", absentTeacherName: "أ. غائب 3" },
      { periodIndex: 6, classLabel: "2/أ", subjectName: "إنجليزي", absentTeacherName: "أ. غائب 4" },
      { periodIndex: 6, classLabel: "3/أ", subjectName: "حاسب", absentTeacherName: "أ. غائب 6" },
      // Period 7 (2)
      { periodIndex: 7, classLabel: "4/أ", subjectName: "اجتماعيات", absentTeacherName: "أ. غائب 5" },
      { periodIndex: 7, classLabel: "5/أ", subjectName: "حاسب", absentTeacherName: "أ. غائب 6" },
    ];
    expect(uncoveredSlots).toHaveLength(25);

    const candidates: WaitingTeacherCandidate[] = [
      // 4 teachers free in Period 3
      { teacherKey: "t1", teacherName: "أ. سلمان", subjectPrimaryAr: "رياضيات", yearWaitingCount: 2, todayBusyPeriods: [1, 4], maxWaitingPerDay: 3 },
      { teacherKey: "t2", teacherName: "أ. بندر", subjectPrimaryAr: "علوم", yearWaitingCount: 3, todayBusyPeriods: [2, 5], maxWaitingPerDay: 3 },
      { teacherKey: "t3", teacherName: "أ. ماجد", subjectPrimaryAr: "لغتي", yearWaitingCount: 1, todayBusyPeriods: [1, 6], maxWaitingPerDay: 3 },
      { teacherKey: "t4", teacherName: "أ. طارق", subjectPrimaryAr: "إنجليزي", yearWaitingCount: 4, todayBusyPeriods: [2, 7], maxWaitingPerDay: 3 },
      // 6 teachers busy during Period 3 (free in other periods)
      { teacherKey: "t5", teacherName: "أ. وليد", subjectPrimaryAr: "حاسب", yearWaitingCount: 2, todayBusyPeriods: [3], maxWaitingPerDay: 3 },
      { teacherKey: "t6", teacherName: "أ. راشد", subjectPrimaryAr: "اجتماعيات", yearWaitingCount: 2, todayBusyPeriods: [3], maxWaitingPerDay: 3 },
      { teacherKey: "t7", teacherName: "أ. عبدالله", subjectPrimaryAr: "رياضيات", yearWaitingCount: 3, todayBusyPeriods: [3], maxWaitingPerDay: 3 },
      { teacherKey: "t8", teacherName: "أ. صالح", subjectPrimaryAr: "علوم", yearWaitingCount: 1, todayBusyPeriods: [3], maxWaitingPerDay: 3 },
      { teacherKey: "t9", teacherName: "أ. عمر", subjectPrimaryAr: "لغتي", yearWaitingCount: 5, todayBusyPeriods: [3], hasSupervisionToday: true, supervisionPeriods: [4], maxWaitingPerDay: 3 },
      // Makmal visiting teacher (exempt!)
      { teacherKey: "t_makmal", teacherName: "أ. مكمّل معفى", yearWaitingCount: 0, todayBusyPeriods: [], isMakmalVisiting: true, exemptFromWaiting: true },
      // Tier 2 Activity Leader backup (free in Period 3)
      { teacherKey: "act1", teacherName: "أ. رائد النشاط", roleKind: "activity_leader", yearWaitingCount: 0, todayBusyPeriods: [] },
      // Vice Principal for Tier 3 escalation
      { teacherKey: "vp1", teacherName: "أ. وكيل الشؤون التعليمية", roleKind: "vice_principal", yearWaitingCount: 0, todayBusyPeriods: [] },
    ];

    const res = solveGlobalWaitingAssignments({
      schoolNameAr: "مدرسة الدرعية النموذجية",
      dateIso: "2026-10-12",
      uncoveredSlots,
      candidates,
      includeFarisLeaveReminder: true,
    });

    expect(res.summary.totalUncovered).toBe(25);
    expect(res.summary.coveredCount).toBe(25);
    expect(res.summary.tier1Count).toBeGreaterThanOrEqual(20);
    expect(res.summary.tier2Count).toBeGreaterThanOrEqual(1);
    expect(res.summary.tier3Count).toBeGreaterThanOrEqual(1);

    // Makmal exempt teacher is NEVER assigned
    expect(res.assignments.some(a => a.assignedTeacherKey === "t_makmal")).toBe(false);
    // Teacher t9 with supervision on Period 4 is NEVER assigned Period 4
    expect(res.assignments.some(a => a.assignedTeacherKey === "t9" && a.periodIndex === 4)).toBe(false);

    // Every slip includes 0 SAR wa.me URL, waiting reason, and KS-10 Faris leave reminder
    const first = res.assignments[0]!;
    expect(first.whatsappShareUrl).toContain("https://wa.me/");
    expect(first.whatsappSlipText).toContain("سبب الانتظار:");
    expect(first.whatsappSlipText).toContain("تذكير فارس (KS-10)");
  });

  it("formats standalone 0 SAR WhatsApp waiting slip with reason & Faris reminder", () => {
    const slip = formatWaitingWhatsAppSlip({
      schoolNameAr: "ثانوية الرياض",
      dateIso: "2026-10-15",
      periodIndex: 3,
      classLabel: "2/أ",
      subjectName: "الفيزياء",
      absentTeacherName: "أ. منصور",
      assignedTeacherName: "أ. بدر",
      waitingReasonCode: "early_exit",
      includeFarisLeaveReminder: true,
    });
    expect(slip).toContain("استئذان خروج مبكر");
    expect(slip).toContain("فارس");
    expect(slip).toContain("0 ر.س");
  });
});

// ─── 6. Saudi Cities Adhan (`KS-10`), Iqama (`KS-09`) & 9:00 Exit Resolver ───

describe("v8.1-S9 Saudi Ops — 15 Cities Adhan, Iqama Classifier & Early-Exit Resolver", () => {
  it("computes deterministic Umm Al-Qura Dhuhr & Asr prayer times for all 15 Saudi cities", () => {
    expect(SAUDI_CITIES_ADHAN).toHaveLength(15);

    const riyadh = computeSaudiCityPrayerTimes("riyadh", "2026-10-15");
    const makkah = computeSaudiCityPrayerTimes("makkah", "2026-10-15");
    const dammam = computeSaudiCityPrayerTimes("dammam", "2026-10-15");

    expect(riyadh.dhuhrTime).toMatch(/^\d{2}:\d{2}$/);
    expect(riyadh.asrTime).toMatch(/^\d{2}:\d{2}$/);
    expect(riyadh.timezone).toBe("Asia/Riyadh");
    // Longitude ordering: Dammam (east) < Riyadh (center) < Makkah (west)
    expect(dammam.dhuhrMinutes).toBeLessThan(riyadh.dhuhrMinutes);
    expect(riyadh.dhuhrMinutes).toBeLessThan(makkah.dhuhrMinutes);
    // Asr is ~3 to 4 hours after Dhuhr
    expect(riyadh.asrMinutes - riyadh.dhuhrMinutes).toBeGreaterThan(150);
    expect(riyadh.asrMinutes - riyadh.dhuhrMinutes).toBeLessThan(260);
    // Deterministic repeat call
    expect(computeSaudiCityPrayerTimes("riyadh", "2026-10-15")).toEqual(riyadh);
  });

  it("classifies non-Saudi Iqama expiry thresholds (90d / 60d / 30d / expired) and masks last-4 digits", () => {
    expect(maskIqamaLast4("2412345678")).toBe("5678");
    expect(classifyIqamaExpiry("2026-10-01", "2026-10-15").alertLevel).toBe("expired");
    expect(classifyIqamaExpiry("2026-11-05", "2026-10-15").alertLevel).toBe("urgent_30d");
    expect(classifyIqamaExpiry("2026-12-01", "2026-10-15").alertLevel).toBe("warn_60d");
    expect(classifyIqamaExpiry("2027-01-01", "2026-10-15").alertLevel).toBe("warn_90d");
    expect(classifyIqamaExpiry("2027-06-01", "2026-10-15").alertLevel).toBe("safe");
  });

  it("resolves affected periods where period.endTime > 09:00 on Winter bell schedule", () => {
    const winterBell = buildDefaultBellPeriods("winter", "primary");
    const affected = resolveAffectedPeriodsAfterExit(winterBell, "09:00");
    // Winter P1 07:00-07:45, P2 07:45-08:30, P3 08:30-09:15 -> P3..P7 affected!
    expect(affected).toEqual([3, 4, 5, 6, 7]);
  });
});

// ─── 7. 114 Live Smart Documents Catalog Integrity ───────────────────────────

describe("v8.1-S9 + v8.2-S13 Catalog — 136/136 Live Smart Documents (incl. ADM-15..24, SAF-06..10, TIM-01..06 & final 22)", () => {
  it("reaches exact 136 live docs (batch2V81: 0, batch3V82: 0, totalTarget: 136) with zero forbidden terms", () => {
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(136);
    expect(listLiveSmartDocuments()).toHaveLength(136);
    expect(SMART_DOCUMENTS_ROADMAP_COUNTS).toEqual({
      batch1Live: 136,
      batch2V81: 0,
      batch3V82: 0,
      totalTarget: 136,
    });

    const newCodes = [
      ...Array.from({ length: 10 }, (_, i) => `SERS-ADM-${15 + i}`),
      ...Array.from({ length: 5 }, (_, i) => `SERS-SAF-${String(6 + i).padStart(2, "0")}`),
      ...Array.from({ length: 6 }, (_, i) => `SERS-TIM-${String(1 + i).padStart(2, "0")}`),
    ];
    expect(newCodes).toHaveLength(21);

    for (const code of newCodes) {
      const doc = getSmartDocumentByCode(code);
      expect(doc, `${code} must exist`).toBeDefined();
      expect(doc!.status).toBe("live");
      expect(doc!.batch).toBe(2);
      expect(doc!.fields.length).toBeGreaterThanOrEqual(5);
      expect(doc!.truthSlots.length).toBeGreaterThanOrEqual(5);
    }

    const serialized = JSON.stringify(SMART_DOCUMENTS_CATALOG_BATCH1);
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
    expect(serialized).not.toContain("وزارة التربية والتعليم");
  });
});

// ─── 8. DoS & Bounds Hardening Regression Tests (Verifier Blocker #2) ────────

describe("v8.1-S9 Security — Importer DoS Amplification & Bounds Hardening", () => {
  it("clamps durationperiods='999999' to 4 and period='999' to 12 in aSc XML and guards fairness scorer CPU", () => {
    const evilXml = `<?xml version="1.0" encoding="utf-8"?>
<timetable>
  <subjects><subject id="S1" name="رياضيات" /></subjects>
  <teachers><teacher id="T1" name="أ. خالد" /></teachers>
  <classes><class id="C1" name="1/أ" /></classes>
  <lessons>
    <lesson id="L1" classids="C1" subjectid="S1" teacherids="T1" durationperiods="999999" />
  </lessons>
  <cards>
    <card lessonid="L1" period="999" days="10000" />
  </cards>
</timetable>`;

    const parsed = parseAscOmanXml(Buffer.from(evilXml, "utf8"));
    expect(parsed.slots).toHaveLength(1);
    expect(parsed.slots[0]?.durationPeriods).toBe(MAX_IMPORT_DURATION_PERIODS);
    expect(parsed.slots[0]?.periodIndex).toBe(MAX_IMPORT_PERIOD_INDEX);

    // Also verify computeTimetableFairnessScore defensively clamps direct malformed inputs
    const startMs = Date.now();
    const report = computeTimetableFairnessScore({
      slots: [
        {
          dayOfWeek: 0,
          periodIndex: 999,
          teacherName: "أ. خالد",
          classLabel: "1/أ",
          subjectName: "رياضيات",
          durationPeriods: 999_999,
        },
      ],
    });
    expect(Date.now() - startMs).toBeLessThan(250);
    expect(report.maxPeriodIndex).toBeLessThanOrEqual(12);
    expect(report.teacherBreakdown[0]?.weeklyPeriods).toBeLessThanOrEqual(4);
  });

  it("rejects small Cartesian XML bomb exceeding MAX_IMPORTED_SLOTS before allocating arrays", () => {
    const teacherIds = Array.from({ length: 100 }, (_, i) => `T${i + 1}`).join(",");
    const classIds = Array.from({ length: 100 }, (_, i) => `C${i + 1}`).join(",");
    // 5 days * 100 teachers * 100 classes = 50,000 slots (> MAX_IMPORTED_SLOTS = 20,000)
    const bombXml = `<?xml version="1.0" encoding="utf-8"?>
<timetable>
  <subjects><subject id="S1" name="رياضيات" /></subjects>
  <lessons>
    <lesson id="L1" classids="${classIds}" subjectid="S1" teacherids="${teacherIds}" durationperiods="1" />
  </lessons>
  <cards>
    <card lessonid="L1" period="1" days="11111" />
  </cards>
</timetable>`;

    expect(MAX_IMPORTED_SLOTS).toBe(20_000);
    try {
      parseAscOmanXml(Buffer.from(bombXml, "utf8"));
      expect.unreachable("Should have rejected Cartesian XML bomb");
    } catch (err) {
      expect(err).toBeInstanceOf(TimingImportError);
      expect((err as TimingImportError).code).toBe(TIMING_IMPORT_INVALID_CODE);
      expect((err as TimingImportError).reason).toBe("max_slots_exceeded");
    }
  });

  it("rejects CSV/Excel sheets exceeding MAX_EXCEL_ROWS cleanly with TimingImportError", async () => {
    const header = "اليوم,الحصة,الفصل,المادة,المعلم";
    const rows = Array.from(
      { length: MAX_EXCEL_ROWS + 5 },
      (_, i) => `الأحد,1,1/أ,رياضيات,معلم ${i}`,
    );
    const bigCsv = Buffer.from([header, ...rows].join("\n"), "utf8");

    await expect(parseExcelTimetableMatrix(bigCsv)).rejects.toMatchObject({
      code: TIMING_IMPORT_INVALID_CODE,
      reason: "csv_max_rows_exceeded",
    });
  });
});


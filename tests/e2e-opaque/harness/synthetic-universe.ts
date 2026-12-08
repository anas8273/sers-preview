import { deflateSync } from "node:zlib";
import JSZip from "jszip";
import { createGoldenWorkVersionSnapshot } from "../../fixtures/work-version-golden";

export interface SyntheticSchool {
  key: string;
  id: number;
  name: string;
  category: "government" | "private_international";
  educationOffice: string;
  indicatorCount: number;
  studentCount: number;
  years: Array<{ id: number; label: string; startsOn: string; endsOn: string; terms: Array<{ id: number; label: string; ordinal: number }> }>;
  classRoom: string;
  sampleStudents: string[];
}

export interface SyntheticAccount {
  id: string;
  userId: number;
  openId: string;
  name: string;
  email: string;
  gender: "male" | "female";
  roleCode: string;
  schoolKey: string | null;
  orgRole: "owner" | "admin" | "reviewer" | "member" | null;
  teamIds: string[];
  temporaryAssignments?: Array<{
    rolePackId: string;
    roleCode: string;
    startsAt: string;
    endsAt: string;
    decisionNumber: string;
  }>;
}

export const SCHOOL_A: SyntheticSchool = {
  key: "org-sahl-1448",
  id: 101,
  name: "مدرسة السهل التجريبية",
  category: "government",
  educationOffice: "تعليم السهل",
  indicatorCount: 48,
  studentCount: 320,
  years: [
    {
      id: 1448,
      label: "1448هـ / 2026م",
      startsOn: "2026-08-20",
      endsOn: "2027-06-20",
      terms: [
        { id: 14481, label: "الفصل الأول", ordinal: 1 },
        { id: 14482, label: "الفصل الثاني", ordinal: 2 },
      ],
    },
    {
      id: 1447,
      label: "1447هـ / 2025م",
      startsOn: "2025-08-20",
      endsOn: "2026-06-20",
      terms: [{ id: 14471, label: "الفصل الأول", ordinal: 1 }],
    },
  ],
  classRoom: "6/أ",
  sampleStudents: Array.from({ length: 24 }, (_, idx) => `STU-${String(idx + 1).padStart(2, "0")}`),
};

export const SCHOOL_B: SyntheticSchool = {
  key: "org-ofoq-1448",
  id: 202,
  name: "مدرسة الأفق الأهلية التجريبية",
  category: "private_international",
  educationOffice: "تعليم الأفق",
  indicatorCount: 51,
  studentCount: 280,
  years: [
    {
      id: 2448,
      label: "1448هـ / 2026م",
      startsOn: "2026-08-20",
      endsOn: "2027-06-20",
      terms: [{ id: 24481, label: "الفصل الأول", ordinal: 1 }],
    },
  ],
  classRoom: "6/ب",
  sampleStudents: ["OFOQ-01", "OFOQ-02", "OFOQ-03"],
};

export const SCHOOL_C_SANITIZED_SOURCE = {
  key: "school-c-inspiration",
  name: "مدرسة الرواد السابقة",
  forbiddenLeakTokens: ["مدرسة الرواد", "رهف السالم", "أ. هند"],
  sampleDocumentText:
    "تقرير نشاط سابق — مدرسة الرواد السابقة\nالطالبة المتميزة: رهف السالم\nتوقيع قائدة المدرسة: أ. هند\nقسم التمهيد\nقسم الأهداف\nقسم التنفيذ\nجدول الشواهد",
  sections: ["التمهيد", "الأهداف", "التنفيذ", "الشواهد"],
};

export const SYNTHETIC_ACCOUNTS: Record<string, SyntheticAccount> = {
  "U-PERS": {
    id: "U-PERS",
    userId: 1001,
    openId: "sahl-open-u-pers",
    name: "أ. منى",
    email: "muna@sers-synthetic.invalid",
    gender: "female",
    roleCode: "R-01",
    schoolKey: null,
    orgRole: null,
    teamIds: [],
  },
  "U-TCH1": {
    id: "U-TCH1",
    userId: 1002,
    openId: "sahl-open-u-tch1",
    name: "أ. أحمد العتيبي",
    email: "ahmed@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-01",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: ["T-02", "T-03"],
  },
  "U-TCH2": {
    id: "U-TCH2",
    userId: 1003,
    openId: "sahl-open-u-tch2",
    name: "أ. سارة الحربي",
    email: "sara@sahl-synthetic.invalid",
    gender: "female",
    roleCode: "R-02",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: ["T-02", "T-03"],
    temporaryAssignments: [
      {
        rolePackId: "gifted-coordinator",
        roleCode: "R-09",
        startsAt: "2026-09-01",
        endsAt: "2026-12-25",
        decisionNumber: "DEC-1448-12",
      },
    ],
  },
  "U-DEP-AC": {
    id: "U-DEP-AC",
    userId: 1004,
    openId: "sahl-open-u-dep-ac",
    name: "أ. خالد الدوسري",
    email: "khaled@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-03a",
    schoolKey: SCHOOL_A.key,
    orgRole: "admin",
    teamIds: ["T-01"],
  },
  "U-DEP-ST": {
    id: "U-DEP-ST",
    userId: 1005,
    openId: "sahl-open-u-dep-st",
    name: "أ. فهد القحطاني",
    email: "fahad@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-03b",
    schoolKey: SCHOOL_A.key,
    orgRole: "admin",
    teamIds: [],
  },
  "U-DEP-SC": {
    id: "U-DEP-SC",
    userId: 1006,
    openId: "sahl-open-u-dep-sc",
    name: "أ. ناصر الغامدي",
    email: "nasser@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-03c",
    schoolKey: SCHOOL_A.key,
    orgRole: "admin",
    teamIds: ["T-04"],
  },
  "U-PRIN": {
    id: "U-PRIN",
    userId: 1007,
    openId: "sahl-open-u-prin",
    name: "أ. عبدالله الشهري",
    email: "principal@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-04",
    schoolKey: SCHOOL_A.key,
    orgRole: "owner",
    teamIds: ["T-01"],
  },
  "U-REV": {
    id: "U-REV",
    userId: 1008,
    openId: "sahl-open-u-rev",
    name: "أ. ماجد السبيعي",
    email: "reviewer@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-05",
    schoolKey: SCHOOL_A.key,
    orgRole: "reviewer",
    teamIds: [],
  },
  "U-SUP": {
    id: "U-SUP",
    userId: 1009,
    openId: "sahl-open-u-sup",
    name: "د. طارق الزهراني",
    email: "supervisor@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-05",
    schoolKey: SCHOOL_A.key,
    orgRole: "reviewer",
    teamIds: [],
  },
  "U-CSL": {
    id: "U-CSL",
    userId: 1010,
    openId: "sahl-open-u-csl",
    name: "أ. نورة الشمري",
    email: "counselor@sahl-synthetic.invalid",
    gender: "female",
    roleCode: "R-06",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-HLT": {
    id: "U-HLT",
    userId: 1011,
    openId: "sahl-open-u-hlt",
    name: "أ. ريم المالكي",
    email: "health@sahl-synthetic.invalid",
    gender: "female",
    roleCode: "R-07",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-ACT": {
    id: "U-ACT",
    userId: 1012,
    openId: "sahl-open-u-act",
    name: "أ. سلمان البلوي",
    email: "activity@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-08",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: ["T-05"],
  },
  "U-KG": {
    id: "U-KG",
    userId: 1013,
    openId: "sahl-open-u-kg",
    name: "أ. مها الجهني",
    email: "kg@sahl-synthetic.invalid",
    gender: "female",
    roleCode: "R-10",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-SPED": {
    id: "U-SPED",
    userId: 1014,
    openId: "sahl-open-u-sped",
    name: "أ. ليلى العمري",
    email: "sped@sahl-synthetic.invalid",
    gender: "female",
    roleCode: "R-11",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-ADM": {
    id: "U-ADM",
    userId: 1015,
    openId: "sahl-open-u-adm",
    name: "أ. عمر المطيري",
    email: "adminstaff@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-12",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-LAB": {
    id: "U-LAB",
    userId: 1016,
    openId: "sahl-open-u-lab",
    name: "أ. فيصل القرني",
    email: "lab@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-13",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-LRC": {
    id: "U-LRC",
    userId: 1017,
    openId: "sahl-open-u-lrc",
    name: "أ. وائل الأحمدي",
    email: "lrc@sahl-synthetic.invalid",
    gender: "male",
    roleCode: "R-14",
    schoolKey: SCHOOL_A.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-NEW": {
    id: "U-NEW",
    userId: 1018,
    openId: "sahl-open-u-new",
    name: "أ. هدى السالم",
    email: "newuser@sers-synthetic.invalid",
    gender: "female",
    roleCode: "R-01",
    schoolKey: null,
    orgRole: null,
    teamIds: [],
  },
  "U-NEW-S06": {
    id: "U-NEW-S06",
    userId: 1021,
    openId: "sahl-open-u-new-s06",
    name: "أ. ريم العبدالله",
    email: "newuser-s06@sers-synthetic.invalid",
    gender: "female",
    roleCode: "R-01",
    schoolKey: null,
    orgRole: null,
    teamIds: [],
  },
  "U-CM": {
    id: "U-CM",
    userId: 1019,
    openId: "sahl-open-u-cm",
    name: "مدير المحتوى",
    email: "cm@sers-synthetic.invalid",
    gender: "male",
    roleCode: "CM",
    schoolKey: null,
    orgRole: null,
    teamIds: [],
  },
  "U-PLT-ADM": {
    id: "U-PLT-ADM",
    userId: 1020,
    openId: "sahl-open-u-plt-adm",
    name: "مدير المنصة",
    email: "platform@sers-synthetic.invalid",
    gender: "male",
    roleCode: "PLT-ADM",
    schoolKey: null,
    orgRole: null,
    teamIds: [],
  },
  "U-OFOQ-TCH": {
    id: "U-OFOQ-TCH",
    userId: 2001,
    openId: "ofoq-open-u-tch",
    name: "أ. بدر الحارثي",
    email: "badr@ofoq-synthetic.invalid",
    gender: "male",
    roleCode: "R-01",
    schoolKey: SCHOOL_B.key,
    orgRole: "member",
    teamIds: [],
  },
  "U-OFOQ-PRIN": {
    id: "U-OFOQ-PRIN",
    userId: 2002,
    openId: "ofoq-open-u-prin",
    name: "أ. بدرية الشهري",
    email: "principal@ofoq-synthetic.invalid",
    gender: "female",
    roleCode: "R-04",
    schoolKey: SCHOOL_B.key,
    orgRole: "owner",
    teamIds: ["T-01"],
  },
};

export const SYNTHETIC_TEAMS = [
  { id: "T-01", name: "فريق التقويم الذاتي والجودة", memberIds: ["U-PRIN", "U-DEP-AC"] },
  { id: "T-02", name: "فريق نافس والتحصيل", memberIds: ["U-TCH1", "U-TCH2"] },
  { id: "T-03", name: "فريق التطوير المهني ومجتمعات التعلم", memberIds: ["U-TCH1", "U-TCH2"] },
  { id: "T-04", name: "فريق الأمن والسلامة", memberIds: ["U-DEP-SC"] },
  { id: "T-05", name: "فريق الشراكة والتطوع", memberIds: ["U-ACT"] },
] as const;

export const STRESS_MARKERS_37: readonly string[] = [
  ...Array.from({ length: 24 }, (_, idx) => `B09LONG${String(idx + 1).padStart(3, "0")}`),
  ...Array.from({ length: 12 }, (_, idx) => `B09EVIDENCE${String(idx + 1).padStart(3, "0")}`),
  "B09FINALFIELD",
];

export function createSyntheticPngBuffer(width = 320, height = 140, colors = [[15, 118, 110], [35, 86, 137]]): Buffer {
  const pixels = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const stripe = Math.floor(x / Math.max(1, Math.floor(width / colors.length))) % colors.length;
      const inBar = y > 20 && y < height - 20 && x > 20 && x < width - 20;
      const color = inBar ? colors[stripe]! : [244, 247, 250];
      const offset = y * (width * 4 + 1) + 1 + x * 4;
      pixels.set([...color, 255], offset);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const content = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (let i = 0; i < content.length; i++) {
      crc ^= content[i]!;
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    const head = Buffer.alloc(4);
    const tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, content, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function createCorruptQrPngBuffer(): Buffer {
  // Valid PNG image with plain stripes and no QR finder patterns.
  return createSyntheticPngBuffer(160, 160, [[200, 200, 200], [180, 180, 180]]);
}

export async function createMaliciousZipBuffer(options: { missingContentTypes?: boolean; includeVbaMacro?: boolean }): Promise<Buffer> {
  const zip = new JSZip();
  if (!options.missingContentTypes) {
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    );
  }
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>');
  zip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>اختبار</w:t></w:r></w:p></w:body></w:document>');
  if (options.includeVbaMacro) {
    zip.file("word/vbaProject.bin", Buffer.from("FAKE_VBA_MACRO_PAYLOAD"));
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

export function createGoldenSnapshot() {
  const snap = createGoldenWorkVersionSnapshot();
  snap.work.title = "تقرير ورشة القراءة السريعة — مدرسة السهل التجريبية";
  snap.academicContext = { yearLabel: "١٤٤٨ هـ / 2026–2027", termLabel: "الفصل الأول" };
  return snap;
}

export function createLongRtlSnapshot() {
  const snap = createGoldenSnapshot();
  const basePara = snap.reportDraft.fields.summary.split("\n")[0]!;
  snap.reportDraft.fields.summary = Array.from({ length: 24 }, (_, idx) => {
    const marker = STRESS_MARKERS_37[idx]!;
    return `${basePara}\n${marker}`;
  }).join("\n");
  snap.assets.forEach((asset, idx) => {
    const marker = STRESS_MARKERS_37[24 + idx]!;
    asset.caption = `${asset.caption.repeat(idx === 0 ? 10 : 1)} ${marker}`;
  });
  snap.reportDraft.fields.recommendations += `\n${STRESS_MARKERS_37[36]}`;
  return snap;
}

export function createRowBoundarySnapshot(rowCount: 11 | 12 | 13) {
  const snap = createGoldenSnapshot();
  const last = snap.assets[snap.assets.length - 1]!;
  snap.assets.push({ ...last, id: 13, title: "شاهد تجريبي 13 لتوثيق النشاط" });
  snap.assets = snap.assets.slice(0, rowCount);
  snap.reportDraft.evidenceAssetIds = snap.assets.map(a => a.id);
  const rowMarkers = snap.assets.map(a => `TABLEROW${String(a.id).padStart(2, "0")}`);
  snap.assets.forEach((asset, idx) => {
    asset.caption += ` ${rowMarkers[idx]}`;
  });
  snap.assets[1]!.title += " FIGURETWO";
  return { snapshot: snap, rowMarkers };
}

export function createShortVariantSnapshot(variant: "teacher-short" | "specialist-private" | "school-aggregate") {
  const snap = createGoldenSnapshot();
  const configs = {
    "teacher-short": {
      title: "تقرير المعلم عن جلسة قراءة",
      summary: "نفّذ المعلم جلسة قراءة واحدة. TEACHER01",
      results: "اكتملت الجلسة. يحتاج قياس الأثر إلى متابعة لاحقة.",
      assetIdx: 0,
    },
    "specialist-private": {
      title: "بطاقة ملاحظة فردية للمعلمة المكلّفة",
      summary: "سجلت المعلمة ملاحظة فردية داخل مجموعتها. PRIVATECASE17",
      results: "اختار الطفل قطعتين بعد تلميح لفظي.",
      assetIdx: 2,
    },
    "school-aggregate": {
      title: "ملخص المدرسة للفترة",
      summary: "تعرض القيادة مجموع الحالات المسجلة. SCHOOLGROUP03",
      results: "ثلاث ملاحظات تخص طفلين خلال أسبوع. المقام عدد الأطفال المرصودين.",
      assetIdx: 2,
    },
  } as const;
  const spec = configs[variant];
  snap.work.title = spec.title;
  snap.reportDraft.fields = {
    summary: spec.summary,
    objectives: "",
    audience: "",
    implementation: "",
    results: spec.results,
    impact: "",
    recommendations: "",
  };
  snap.assets = [{ ...snap.assets[spec.assetIdx]!, title: "شاهد واحد للوثيقة", caption: "وصف شاهد عينة الاختبار." }];
  snap.reportDraft.evidenceAssetIds = [snap.assets[0]!.id];
  return { ...snap, shareReference: undefined };
}

export const PAIRED_READING_FIXTURE = {
  scaleMax: 20,
  rows: [
    { studentCode: "STU-01", pre: "0", post: "4", status: "paired" },
    { studentCode: "STU-02", pre: "6", post: "10", status: "paired" },
    { studentCode: "STU-03", pre: "12", post: "غائب", status: "excluded_absent_post" },
    { studentCode: "STU-04", pre: "9", post: "", status: "excluded_missing_post" },
    { studentCode: "STU-05", pre: "", post: "11", status: "excluded_late_entry" },
  ],
  csvContent: [
    "studentCode,preScore,postScore,note",
    "STU-01,0,4,حاضر",
    "STU-02,6,10,حاضر",
    "STU-03,12,غائب,غائب بعدي",
    "STU-04,9,,قبلي فقط",
    "STU-05,,11,التحاق متأخر",
  ].join("\n"),
  arabicIndicMixedCsv: [
    "studentCode,score",
    "STU-01,٠",
    "STU-02,٩",
    "STU-03,14",
    "STU-04,",
    "STU-05,غائب",
  ].join("\n"),
};

export const READING_WORKSHOP_FIXTURE = {
  intent: "write_from_inputs" as const,
  promptText: "نفّذنا ورشة قراءة لطلاب الصف 6/أ في مدرسة السهل التجريبية",
  attendancePresent: 8,
  attendanceTarget: 12,
  attendancePercent: 66.7,
  learningImpact: "لم يُقَس",
  images: [
    { filename: "workshop-1.png", pngBase64: createSyntheticPngBuffer(320, 140, [[15, 118, 110], [45, 140, 135]]).toString("base64") },
    { filename: "workshop-2.png", pngBase64: createSyntheticPngBuffer(320, 140, [[35, 86, 137], [89, 139, 188]]).toString("base64") },
  ],
  attendancePdfSnippet: "حضر 8 من أصل 12 طالباً في ورشة القراءة",
  arabicIndicAttendanceSnippet: "حضر ٨ من أصل ١٢ مستهدفاً بنسبة ٦٦٫٧٪",
};

export const CERT_BATCH_13_ROW_FIXTURE = {
  dirtyRows: [
    { name: "سعد العتيبي", title: "تميز القراءة" },
    { name: "فهد الدوسري", title: "تميز القراءة" },
    { name: "خالد الحربي", title: "تميز القراءة" },
    { name: "ناصر الشمري", title: "تميز القراءة" },
    { name: "عمر القحطاني", title: "تميز القراءة" },
    { name: "ماجد السبيعي", title: "تميز القراءة" },
    { name: "طارق الزهراني", title: "تميز القراءة" },
    { name: "فيصل القرني", title: "تميز القراءة" },
    { name: "وائل الأحمدي", title: "تميز القراءة" },
    { name: "سلمان البلوي", title: "تميز القراءة" },
    { name: "", title: "تميز القراءة" },
    { name: "سعد العتيبي", title: "تميز القراءة" },
    { name: "بدر المطيري", title: "تميز القراءة" },
  ],
  cleanRows11: [
    "سعد العتيبي",
    "فهد الدوسري",
    "خالد الحربي",
    "ناصر الشمري",
    "عمر القحطاني",
    "ماجد السبيعي",
    "طارق الزهراني",
    "فيصل القرني",
    "وائل الأحمدي",
    "سلمان البلوي",
    "بدر المطيري",
  ].map(name => ({ name, title: "تميز القراءة", date: "2026-11-15" })),
};

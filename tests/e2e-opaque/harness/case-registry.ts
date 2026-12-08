import test, { type TestContext } from "node:test";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export type CaseStatus =
  | "PASS"
  | "FAIL"
  | "PENDING_TARGET_CONTRACT"
  | "ENV_GATED_WINDOWS_POSIX";

export type MaturityGroup =
  | "BASELINE_3D6177C"
  | "TARGET_M5a"
  | "TARGET_M5b"
  | "TARGET_M6"
  | "TARGET_M7a"
  | "TARGET_M7b"
  | "TARGET_M8"
  | "TARGET_M9";

export type TierNumber = 1 | 2 | 3 | 4;

export type ExecutionMode = "baseline" | "contracts" | "all";

export interface OpaqueCaseMeta {
  id: string;
  tier: TierNumber;
  feature: string;
  docRoleRef: string;
  maturity: MaturityGroup;
  secondaryMaturity?: MaturityGroup;
  channel: string;
  title: string;
  timeoutMs?: number;
}

export interface OpaqueCaseOutcome {
  status: CaseStatus;
  evidence?: string;
  probeDetails?: unknown;
}

export interface OpaqueCaseResult extends OpaqueCaseMeta {
  status: CaseStatus;
  durationMs: number;
  evidence?: string;
  error?: string;
  probeDetails?: unknown;
  recordedAt: string;
}

export const EXPECTED_TOTAL_CASES = 212;

export const EXPECTED_TIER_COUNTS: Readonly<Record<TierNumber, number>> = {
  1: 90,
  2: 92,
  3: 20,
  4: 10,
};

export const EXPECTED_MATURITY_COUNTS: Readonly<Record<MaturityGroup, number>> = {
  BASELINE_3D6177C: 52,
  TARGET_M5a: 25,
  TARGET_M5b: 30,
  TARGET_M6: 32,
  TARGET_M7a: 29,
  TARGET_M7b: 21,
  TARGET_M8: 13,
  TARGET_M9: 10,
};

export const CASE_CATALOG: readonly OpaqueCaseMeta[] = [
  {
    "id": "T1-F01-01",
    "tier": 1,
    "feature": "F01",
    "docRoleRef": "R2/R22 / Platform Ops",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R2/R22 / Platform Ops: حزمة SERS_Core_Acceptance_2026-11-26.zip + MANIFEST.json + مستودع 571ef66"
  },
  {
    "id": "T1-F01-02",
    "tier": 1,
    "feature": "F01",
    "docRoleRef": "R22 / Release Gate",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R22 / Release Gate: التزام Squash ذو والد واحد (parents.length === 1) وبصمة tree.sha مطابقة لاختبارات CI"
  },
  {
    "id": "T1-F01-03",
    "tier": 1,
    "feature": "F01",
    "docRoleRef": "R2 / PRG-REPORT (R-01)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "R2 / PRG-REPORT (R-01): حساب U-TCH1، عنوان تقرير «ورشة القراءة السريعة» في 3-7"
  },
  {
    "id": "T1-F01-04",
    "tier": 1,
    "feature": "F01",
    "docRoleRef": "R14 / TCH-EVID (R-01)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R14 / TCH-EVID (R-01): طلب استرجاع حزمة معايير أداء المعلم الافتراضية وحساب 4.90/5 (10 عناصر × 5، عنصر 10% × 4)"
  },
  {
    "id": "T1-F01-05",
    "tier": 1,
    "feature": "F01",
    "docRoleRef": "R22 / Ops",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R22 / Ops: نسخة MySQL معزولة + أمر ترحيل من 0000 حتى آخر هجرة"
  },
  {
    "id": "T1-F02-01",
    "tier": 1,
    "feature": "F02",
    "docRoleRef": "R11/R17 / PRG-REPORT",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11/R17 / PRG-REPORT: HTML تقرير عربي قياسي لمدرسة السهل مع تفعيل مراقبة طلبات الشبكة في المتصفح/العارض"
  },
  {
    "id": "T1-F02-02",
    "tier": 1,
    "feature": "F02",
    "docRoleRef": "R11/R17 / Ops",
    "maturity": "TARGET_M5a",
    "channel": "DB/Ops",
    "title": "R11/R17 / Ops: تشغيل الخادم من الصفر (Cold Boot) مع استدعاء تسخين العارض warmPdfRenderer"
  },
  {
    "id": "T1-F02-03",
    "tier": 1,
    "feature": "F02",
    "docRoleRef": "R11 / PRG-REPORT",
    "maturity": "TARGET_M5a",
    "channel": "tRPC/HTTP",
    "title": "R11 / PRG-REPORT: 8 طلبات تصدير PDF متتالية (golden, long-rtl, rows-11/12/13, ...)"
  },
  {
    "id": "T1-F02-04",
    "tier": 1,
    "feature": "F02",
    "docRoleRef": "R17 / Ops (Windows & Linux)",
    "maturity": "TARGET_M5a",
    "channel": "DB/Ops",
    "title": "R17 / Ops (Windows & Linux): بيئة win32 (بدون /usr/bin/prlimit) وبيئة linux (مع prlimit)"
  },
  {
    "id": "T1-F02-05",
    "tier": 1,
    "feature": "F02",
    "docRoleRef": "R11 / PRG-REPORT",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / PRG-REPORT: تقرير عربي بخطوط Cairo/Tajawal وعبارة <bdo dir=\"ltr\">SERS-1448</bdo>"
  },
  {
    "id": "T1-F03-01",
    "tier": 1,
    "feature": "F03",
    "docRoleRef": "R11 / PRG-REPORT",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / PRG-REPORT: عينة تقرير بشواهد متكررة تمتد لـ12 صفاً في جدول الشواهد (rows-12)"
  },
  {
    "id": "T1-F03-02",
    "tier": 1,
    "feature": "F03",
    "docRoleRef": "R11 / PRG-REPORT",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / PRG-REPORT: ملف DOCX معتمد مولد من WorkVersion v1"
  },
  {
    "id": "T1-F03-03",
    "tier": 1,
    "feature": "F03",
    "docRoleRef": "R11 / PRG-REPORT (R-01)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / PRG-REPORT (R-01): ملف approved-v1.docx مع رمز QR مدمج"
  },
  {
    "id": "T1-F03-04",
    "tier": 1,
    "feature": "F03",
    "docRoleRef": "R14 / TCH-EVID (R-01)",
    "maturity": "TARGET_M5a",
    "channel": "DB/Ops",
    "title": "R14 / TCH-EVID (R-01): زوج المعايير (saudi-teacher-eval-7 vs saudi-teacher-performance-11@moe-ed2)"
  },
  {
    "id": "T1-F03-05",
    "tier": 1,
    "feature": "F03",
    "docRoleRef": "R09/R14 / SE-CYCLE (T-01)",
    "maturity": "TARGET_M5a",
    "channel": "DB/Ops",
    "title": "R09/R14 / SE-CYCLE (T-01): زوج معايير التقويم الذاتي (48/51 vs 49/52) متضمناً المفاتيح المتصادمة 2-1-1-9 و4-1-1-1"
  },
  {
    "id": "T1-F04-01",
    "tier": 1,
    "feature": "F04",
    "docRoleRef": "1-1 / TCH-EVID (R-01)",
    "maturity": "TARGET_M5a",
    "channel": "Browser-RTL",
    "title": "1-1 / TCH-EVID (R-01): بيانات أ. أحمد في /performance-evidence (11 عنصراً، تقدير 4.90/5 وربط شاهد سحابي)"
  },
  {
    "id": "T1-F04-02",
    "tier": 1,
    "feature": "F04",
    "docRoleRef": "2-1 / PORT-ACH (R-02)",
    "maturity": "TARGET_M5a",
    "channel": "Browser-RTL",
    "title": "2-1 / PORT-ACH (R-02): أ. سارة تنشئ ملف إنجاز في /portfolio مرتبطاً بتقرير سحابي وأصل واحد"
  },
  {
    "id": "T1-F04-03",
    "tier": 1,
    "feature": "F04",
    "docRoleRef": "4-1 / CERT-BATCH (R-08)",
    "maturity": "TARGET_M5a",
    "channel": "Browser-RTL",
    "title": "4-1 / CERT-BATCH (R-08): شهادة شكر لطالب «سعد العتيبي» في /certificates بعنوان «تميز القراءة»"
  },
  {
    "id": "T1-F04-04",
    "tier": 1,
    "feature": "F04",
    "docRoleRef": "6-1 & 8-1 / DIAG-PLAN & GRADE-ANALYZE",
    "maturity": "TARGET_M5a",
    "channel": "Browser-RTL",
    "title": "6-1 & 8-1 / DIAG-PLAN & GRADE-ANALYZE: مسودة خطة علاجية في /treatment-plans وكشف درجات 5 طلاب في /grade-analysis"
  },
  {
    "id": "T1-F04-05",
    "tier": 1,
    "feature": "F04",
    "docRoleRef": "13-1 & 3-5..3-9 / RES-PLC (R-02)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "13-1 & 3-5..3-9 / RES-PLC (R-02): فتح 3-5 (PLC) و3-8 (بحث إجرائي) و13-1 (/covers بعد توحيد M5a)"
  },
  {
    "id": "T1-F05-01",
    "tier": 1,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (R-04 → R-09)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "ORD-ASSIGN (R-04 → R-09): المدير U-PRIN يكلف المعلمة U-TCH2 بدور gifted-coordinator من 2026-09-01 إلى 2026-12-25 برقم قر"
  },
  {
    "id": "T1-F05-02",
    "tier": 1,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (R-01 + R-09)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (R-01 + R-09): U-TCH2 تملك وظيفة teacher-general وتكليفاً نشطاً gifted-coordinator في فصل 1448هـ-ف1"
  },
  {
    "id": "T1-F05-03",
    "tier": 1,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (R-04 → R-05)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (R-04 → R-05): إعادة إسناد (reassign) تكليف مراجعة/نشاط من U-REV إلى U-DEP-AC"
  },
  {
    "id": "T1-F05-04",
    "tier": 1,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (R-04)",
    "maturity": "TARGET_M5b",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "ORD-ASSIGN (R-04): أمر تكليف نشط DEC-1448-12 صادر للمعلمة U-TCH2"
  },
  {
    "id": "T1-F05-05",
    "tier": 1,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (R-04)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (R-04): تكليف مفتوح ببيانات endsAt = 2026-12-25 وأنجز تحته عملان معتمدان"
  },
  {
    "id": "T1-F06-01",
    "tier": 1,
    "feature": "F06",
    "docRoleRef": "TCH-EVID / ShareGrant (R-01, R-04)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID / ShareGrant (R-01, R-04): أصل مدرسي Asset#90 («صورة مبادرة القراءة» لـمدرسة السهل) خالٍ من بيانات الطلاب"
  },
  {
    "id": "T1-F06-02",
    "tier": 1,
    "feature": "F06",
    "docRoleRef": "ShareGrant / R04 (Used-in)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "ShareGrant / R04 (Used-in): أصل واحد في مدرسة السهل مرتبط بـPRG-REPORT وTCH-EVID"
  },
  {
    "id": "T1-F06-03",
    "tier": 1,
    "feature": "F06",
    "docRoleRef": "PORT-ACH / ShareGrant (R-02 → R-05)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "PORT-ACH / ShareGrant (R-02 → R-05): ملف إنجاز متميز PORT-ACH لـU-TCH2 يحتوي 5 بنود (2 مشتركان + 3 خاصة)"
  },
  {
    "id": "T1-F06-04",
    "tier": 1,
    "feature": "F06",
    "docRoleRef": "PORT-ACH (R-02)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "PORT-ACH (R-02): قالب ملف إنجاز من إعداد U-TCH2 يحتوي 5 أعمال عبّأتها سابقاً"
  },
  {
    "id": "T1-F06-05",
    "tier": 1,
    "feature": "F06",
    "docRoleRef": "ShareGrant (R-04)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ShareGrant (R-04): ShareGrant نشط لبندين في PORT-ACH"
  },
  {
    "id": "T1-F07-01",
    "tier": 1,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (R-01)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (R-01): ملف PNG مرفوع وفاحصه scanStatus = ready لم يُراجع تربوياً بعد"
  },
  {
    "id": "T1-F07-02",
    "tier": 1,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (R-01, R-05)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (R-01, R-05): ربطان في البند نفسه: عرض PPTX كـsupporting_material وصورة تطبيق صفي كـexecution_proof"
  },
  {
    "id": "T1-F07-03",
    "tier": 1,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (R-05 → R-01)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (R-05 → R-01): المراجع U-REV يراجع رابط شاهد مرتبط ببند 04 على WorkVersion v1"
  },
  {
    "id": "T1-F07-04",
    "tier": 1,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (R-05)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (R-05): شاهد سليم تقنياً (scanStatus = ready) لكنه لا يطابق البند (مثلاً فاتورة مشتريات في بند تدريس)"
  },
  {
    "id": "T1-F07-05",
    "tier": 1,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (R-01, R05)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (R-01, R05): رفع شاهد رابط خارجي مصرح به + نص وصفي + ملف PDF موثق"
  },
  {
    "id": "T1-F08-01",
    "tier": 1,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (R-04, T-01)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "SE-CYCLE (R-04, T-01): دورة مدرسة السهل (حكومية = 48 مؤشراً)، تقييم 48/48 بمبررات >= 5 أحرف وشواهد، متوسط 3.40/4"
  },
  {
    "id": "T1-F08-02",
    "tier": 1,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (T-01, School B)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "SE-CYCLE (T-01, School B): دورة مدرسة الأفق الأهلية (schoolCategory = private = 51 مؤشراً)، تقييم 1 مؤشر بدرجة 4"
  },
  {
    "id": "T1-F08-03",
    "tier": 1,
    "feature": "F08",
    "docRoleRef": "SE-IMPROVE (R-04, T-01)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "SE-IMPROVE (R-04, T-01): فجوة مؤشر 2-1-2-1 (درجة 2): الأساس 8/20 (40%)، المستهدف 14/20 (70%)، الوحدة % إتقان القراءة، ال"
  },
  {
    "id": "T1-F08-04",
    "tier": 1,
    "feature": "F08",
    "docRoleRef": "SE-IMPROVE (R-04 → R-01)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "SE-IMPROVE (R-04 → R-01): إجراء SE-IMPROVE بحالة executed_pending_measure + شاهد تنفيذ + قياس لاحق 15/20 (75%)"
  },
  {
    "id": "T1-F08-05",
    "tier": 1,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (R-04 → R-01)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "SE-CYCLE (R-04 → R-01): عضو لجنة U-DEP-AC مفوض فقط على المجال 2-1"
  },
  {
    "id": "T1-F09-01",
    "tier": 1,
    "feature": "F09",
    "docRoleRef": "PRG-REPORT (R-01)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "PRG-REPORT (R-01): ملف PDF رقمي عربي يحتوي جدول حضور «حضر 8 من أصل 12 طالباً» في الصفحة 1"
  },
  {
    "id": "T1-F09-02",
    "tier": 1,
    "feature": "F09",
    "docRoleRef": "PRG-REPORT (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (R-01): ملف PDF صوري ممسوح ضوئياً (textRuns === 0 — بدون طبقة نص رقمية)"
  },
  {
    "id": "T1-F09-03",
    "tier": 1,
    "feature": "F09",
    "docRoleRef": "GRADE-ANALYZE & DIAG-PAIR (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "GRADE-ANALYZE & DIAG-PAIR (R-01): بيانات تحليل مهارات فصل 6/أ (5 طلاب، درجات قبلية/بعدية، متوسط 7)"
  },
  {
    "id": "T1-F09-04",
    "tier": 1,
    "feature": "F09",
    "docRoleRef": "TRN-KIT (TRN-DECK, T-03)",
    "maturity": "TARGET_M6",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "TRN-KIT (TRN-DECK, T-03): بيانات عرض ورشة «مهارات القراءة» (عنوان + 3 شرائح جلسات + صور مرخصة)"
  },
  {
    "id": "T1-F09-05",
    "tier": 1,
    "feature": "F09",
    "docRoleRef": "R3 / BoundedTaskQueue",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "R3 / BoundedTaskQueue: طلبات متزامنة لتوليد PDF + XLSX + PPTX في نطاق school"
  },
  {
    "id": "T1-F10-01",
    "tier": 1,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (R-01): نية write_from_inputs: «نفّذنا ورشة قراءة»، صورتان مرخصتان، سجل حضور 8/12"
  },
  {
    "id": "T1-F10-02",
    "tier": 1,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (R-01, R-04)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (R-01, R-04): نية fill_school_form: نموذج مدرسة السهل المرفق (DOCX بترويسة وجدول محددين) + حقول برنامج «اليوم"
  },
  {
    "id": "T1-F10-03",
    "tier": 1,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (R-01)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "PRG-REPORT (R-01): نية transfer_data: تقرير PDF رقمي سابق يتضمن 8/12 وتاريخ 2026-10-20 لنقله إلى مسودة تقرير جديد"
  },
  {
    "id": "T1-F10-04",
    "tier": 1,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (R-01, School C)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (R-01, School C): نية inspire_template: تقرير قديم لـ«مدرسة الرواد السابقة» يحتوي اسم الطالبة «رهف السالم» وت"
  },
  {
    "id": "T1-F10-05",
    "tier": 1,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (R-01, O007)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (R-01, O007): بيئة بدون مفتاح مزود AI حي (manualFallback = true) + مدخلات ورشة القراءة"
  },
  {
    "id": "T1-F11-01",
    "tier": 1,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (R-01): اختيار البند 04 (تنوع استراتيجيات التدريس) + سياق «نشاط التعلم التعاوني 6/أ» + مسار «اقتراح دليل مناسب»"
  },
  {
    "id": "T1-F11-02",
    "tier": 1,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (R-01): مسار «إنشاء مادة تعليمية ستُطبق لاحقاً» (ورقة عمل كسور 6/أ)"
  },
  {
    "id": "T1-F11-03",
    "tier": 1,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (R-01)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (R-01): مسار «استدعاء أصل موجود في سيرس» (Asset#90 من PRG-REPORT) مع رفض الصياغة الأولى وتعديلها"
  },
  {
    "id": "T1-F11-04",
    "tier": 1,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (R-01): مسار «إرفاق دليل قائم» بصورة PNG جديدة (120 KB) وتاريخ تنفيذ 2026-11-02"
  },
  {
    "id": "T1-F11-05",
    "tier": 1,
    "feature": "F11",
    "docRoleRef": "TCH-EVID / PORT-ACH (R-01, R-05)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID / PORT-ACH (R-01, R-05): شاهد ذكي مرتبط بعمل PRG-REPORT ومشارك عبر رابط عام محمي"
  },
  {
    "id": "T1-F12-01",
    "tier": 1,
    "feature": "F12",
    "docRoleRef": "SCH-OPERATE (R-04, R-03c)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "SCH-OPERATE (R-04, R-03c): خطة تشغيلية بـ3 برامج مستحقة؛ برنامج «نادي القراءة» يخدم هدفين معاً؛ نُفذ 2 من 3"
  },
  {
    "id": "T1-F12-02",
    "tier": 1,
    "feature": "F12",
    "docRoleRef": "MTG-MINUTES (R-04, T-01)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "MTG-MINUTES (R-04, T-01): محضر لجنة التميز: دُعي 5 أعضاء، حضر فعلياً 3، اعتذر 2، وقرار DEC-01 مسند لـU-TCH1 بموعد 2026-1"
  },
  {
    "id": "T1-F12-03",
    "tier": 1,
    "feature": "F12",
    "docRoleRef": "SCH-CAL & PLAN-CURR (R-01, R-03a)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "SCH-CAL & PLAN-CURR (R-01, R-03a): توزيع منهج لغتي 6/أ (14 أسبوعاً) + إصدار نسخة منشورة v1 + مسودة خطة أسبوعية مفتوحة + "
  },
  {
    "id": "T1-F12-04",
    "tier": 1,
    "feature": "F12",
    "docRoleRef": "WAIT-DUTY (R-03a ↔ R-01)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "WAIT-DUTY (R-03a ↔ R-01): الوكيل U-DEP-AC يسند حصة انتظار 3 يوم الأحد 6/أ إلى U-TCH1؛ المعلم ينفذ بطاقة «تحدي القراءة»"
  },
  {
    "id": "T1-F12-05",
    "tier": 1,
    "feature": "F12",
    "docRoleRef": "SUP-VISIT (R-05 المشرف → R-01)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "SUP-VISIT (R-05 المشرف → R-01): المشرف U-SUP المفوض لـمدرسة السهل يوثق زيارة دعم 6/أ بأداة v2 وتوصية «تنويع الأسئلة» بمو"
  },
  {
    "id": "T1-F13-01",
    "tier": 1,
    "feature": "F13",
    "docRoleRef": "DIAG-PAIR (R-01, T-02)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "DIAG-PAIR (R-01, T-02): عينة paired-reading.xlsx (5 طلاب، سلم 20): STU-01 (0→4), STU-02 (6→10), STU-03 (غائب بعدي), STU-"
  },
  {
    "id": "T1-F13-02",
    "tier": 1,
    "feature": "F13",
    "docRoleRef": "DIAG-PLAN & NAFS-PLAN (R-01, T-02)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "DIAG-PLAN & NAFS-PLAN (R-01, T-02): طالب بدرجة 6/20 (< 50% علاجي) وطالب بدرجة 20/20 (= 100% إثرائي) + نتيجة نافس 42% (رس"
  },
  {
    "id": "T1-F13-03",
    "tier": 1,
    "feature": "F13",
    "docRoleRef": "EXAM-SPEC & GRADE-ANALYZE (R-01)",
    "maturity": "TARGET_M7a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "EXAM-SPEC & GRADE-ANALYZE (R-01): اختبار قراءة 6/أ من 20 درجة (4 مهارات، أوزان 100%) + كشف درجات 24 طالباً (22 حاضراً، 2"
  },
  {
    "id": "T1-F13-04",
    "tier": 1,
    "feature": "F13",
    "docRoleRef": "CERT-BATCH (R-08, R-12)",
    "maturity": "TARGET_M7a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "CERT-BATCH (R-08, R-12): كشف Excel/CSV نظيف من 11 طالباً مشاركاً في «ورشة القراءة»"
  },
  {
    "id": "T1-F13-05",
    "tier": 1,
    "feature": "F13",
    "docRoleRef": "DEV-IND (R-01, R-04, T-03)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "DEV-IND (R-01, R-04, T-03): خطة تطوير فردية لـU-TCH1 مرتبطة بالبند 11 («تنوع أساليب التقويم» — ورشتان + 3 أدوات حتى 2026"
  },
  {
    "id": "T1-F14-01",
    "tier": 1,
    "feature": "F14",
    "docRoleRef": "BEH-CASE (R-03b, R-06, R-07)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "BEH-CASE (R-03b, R-06, R-07): 3 وقائع تأخر صباحي لطالبين في 6/أ (وفق قواعد 1447هـ) + إحالة للموجه U-CSL + بلاغ صحي مستقل"
  },
  {
    "id": "T1-F14-02",
    "tier": 1,
    "feature": "F14",
    "docRoleRef": "OBS-CHILD & SPED-IEP (R-10, R-11)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "OBS-CHILD & SPED-IEP (R-10, R-11): بطاقة OBS-CHILD للطفل KG-01 (3 أهداف: 1 مرصود، 1 لم يظهر، 1 «لم تتح فرصة الملاحظة») +"
  },
  {
    "id": "T1-F14-03",
    "tier": 1,
    "feature": "F14",
    "docRoleRef": "ADM-CORR, LAB-INV, LRC-INV (R-12, R-13, R-14)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "ADM-CORR, LAB-INV, LRC-INV (R-12, R-13, R-14): معاملة IN-1448-042 (U-ADM)؛ صرف 10 أنابيب واسترداد 8 وكسر 2 (U-LAB)؛ إعار"
  },
  {
    "id": "T1-F14-04",
    "tier": 1,
    "feature": "F14",
    "docRoleRef": "GIFT-NOM & SURV-POLL (R-09, R-08, T-05)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "GIFT-NOM & SURV-POLL (R-09, R-08, T-05): مسابقة الابتكار (GIFT-NOM): 4 مرشحين، 3 مشاركين، 1 فائز + استبانة SURV-POLL سري"
  },
  {
    "id": "T1-F14-05",
    "tier": 1,
    "feature": "F14",
    "docRoleRef": "TRN-KIT & SAFE-LOG (T-03, T-04, R-03c)",
    "maturity": "TARGET_M7b",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "TRN-KIT & SAFE-LOG (T-03, T-04, R-03c): حقيبة ورشة القراءة (3 جلسات، 4 أنشطة، مفاتيح حل) + فحص سلامة طفايات 12/12 وملاحظ"
  },
  {
    "id": "T1-F15-01",
    "tier": 1,
    "feature": "F15",
    "docRoleRef": "ADJ-01 & ADJ-02 (R5, D004)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "ADJ-01 & ADJ-02 (R5, D004): استعراض مسارات التحضير والدرجات (/catalog, /section/10, /grade-analysis)"
  },
  {
    "id": "T1-F15-02",
    "tier": 1,
    "feature": "F15",
    "docRoleRef": "ADJ-03 (R5, D004)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "ADJ-03 (R5, D004): طلبات التسجيل أو إنشاء الأدوار عبر واجهة الحساب (/account, auth)"
  },
  {
    "id": "T1-F15-03",
    "tier": 1,
    "feature": "F15",
    "docRoleRef": "ADJ-04 & ADJ-05 (R5, C-019)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "ADJ-04 & ADJ-05 (R5, C-019): مسارات WAIT-DUTY واستجابة المتصفح (360px/390px)"
  },
  {
    "id": "T1-F15-04",
    "tier": 1,
    "feature": "F15",
    "docRoleRef": "ADJ-06 (O001, D018)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "ADJ-06 (O001, D018): فحص صفحة المتجر /store ولوحة الإدارة /admin"
  },
  {
    "id": "T1-F15-05",
    "tier": 1,
    "feature": "F15",
    "docRoleRef": "ADJ-07 (12-6, R5)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "ADJ-07 (12-6, R5): بطاقة 12-6 («تصدير تقارير نظام نور») في /section/12 و/catalog"
  },
  {
    "id": "T1-F16-01",
    "tier": 1,
    "feature": "F16",
    "docRoleRef": "RoleDiscoveryHub (R-01, R-09)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "RoleDiscoveryHub (R-01, R-09): المستخدمة U-TCH2 تملك وظيفة معلمة + تكليف منسق موهبة + عضوية فريق نافس"
  },
  {
    "id": "T1-F16-02",
    "tier": 1,
    "feature": "F16",
    "docRoleRef": "R-04 لوحة المدير",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "R-04 لوحة المدير: حساب المدير U-PRIN لمدرسة السهل"
  },
  {
    "id": "T1-F16-03",
    "tier": 1,
    "feature": "F16",
    "docRoleRef": "reportIdentity (R07, CONV-10)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "reportIdentity (R07, CONV-10): إعداد هوية «مدرسة السهل» مرة واحدة في إعدادات المدرسة (مع شعار مأذون واسم القائد)"
  },
  {
    "id": "T1-F16-04",
    "tier": 1,
    "feature": "F16",
    "docRoleRef": "87-Card Badges (R01, C-013)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "87-Card Badges (R01, C-013): كتالوج الـ87 بطاقة في /catalog"
  },
  {
    "id": "T1-F16-05",
    "tier": 1,
    "feature": "F16",
    "docRoleRef": "Responsive RTL (R19, O012)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "Responsive RTL (R19, O012): عروض الشاشة 360×800, 390×844, 1440×900 على مسارات العمل الرئيسية"
  },
  {
    "id": "T1-F17-01",
    "tier": 1,
    "feature": "F17",
    "docRoleRef": "R11 / rows-11/12/13",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / rows-11/12/13: عينات تقارير بجداول شواهد ذات 11 و12 و13 صفاً",
    "timeoutMs": 120000
  },
  {
    "id": "T1-F17-02",
    "tier": 1,
    "feature": "F17",
    "docRoleRef": "R11/R19 / long-rtl (37 علامة)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11/R19 / long-rtl (37 علامة): عينة الضغط الطويلة long-rtl المحتوية على 37 علامة تحقق عربية/رقمية/RTL",
    "timeoutMs": 120000
  },
  {
    "id": "T1-F17-03",
    "tier": 1,
    "feature": "F17",
    "docRoleRef": "R11 / Word Edit + QR",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / Word Edit + QR: عينة DOCX معتمدة + محاكاة/تنفيذ تعديل حقلين وخلية جدول وإعادة الحفظ (word-edited.docx)"
  },
  {
    "id": "T1-F17-04",
    "tier": 1,
    "feature": "F17",
    "docRoleRef": "R10/R11 / Share + Revoke",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R10/R11 / Share + Revoke: نسخة معتمدة v1 بمخرج رابط QR محمي بكلمة مرور Sahl@1448 + تعديل لاحق في المسودة DRAFT_AFTER_REV"
  },
  {
    "id": "T1-F17-05",
    "tier": 1,
    "feature": "F17",
    "docRoleRef": "R1–R5 / E2E Runner",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R1–R5 / E2E Runner: تشغيل جناح الاختبار المستقل run-e2e-opaque.mjs بوضع BASELINE ووضع TARGET_CONTRACT"
  },
  {
    "id": "T1-F18-01",
    "tier": 1,
    "feature": "F18",
    "docRoleRef": "R5 / Release Candidate",
    "maturity": "TARGET_M9",
    "channel": "DB/Ops",
    "title": "R5 / Release Candidate: سكربت بناء المرشح المحلي + ملف .env.example منزوع الأسرار"
  },
  {
    "id": "T1-F18-02",
    "tier": 1,
    "feature": "F18",
    "docRoleRef": "R22 / O005 Backup & Restore",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R22 / O005 Backup & Restore: قاعدة بيانات تحتوي مدرسة السهل + نسخ احتياطي mysqldump + استعادة لقاعدة جديدة"
  },
  {
    "id": "T1-F18-03",
    "tier": 1,
    "feature": "F18",
    "docRoleRef": "R02/R03 / Empty Onboarding",
    "maturity": "TARGET_M9",
    "channel": "Browser-RTL",
    "title": "R02/R03 / Empty Onboarding: حساب جديد فارغ U-NEW (0 أعمال، 0 مدارس) ينضم لمدرسة السهل بدعوة صالحة"
  },
  {
    "id": "T1-F18-04",
    "tier": 1,
    "feature": "F18",
    "docRoleRef": "R13 / O001 Sandbox Store",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "R13 / O001 Sandbox Store: لوحة مدير المحتوى U-CM تنشئ منتجاً جاهزاً + قالباً تفاعلياً؛ وU-PRIN يختبر الشراء في وضع Sandb"
  },
  {
    "id": "T1-F18-05",
    "tier": 1,
    "feature": "F18",
    "docRoleRef": "R18/R14 / O004 Export & Standards Update",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "R18/R14 / O004 Export & Standards Update: طلب تصدير بيانات المستخدم account.exportMyData + محاكاة تحديث إصدار مرجع تعليم"
  },
  {
    "id": "T2-F01-01",
    "tier": 2,
    "feature": "F01",
    "docRoleRef": "R22 / Release Gate",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R22 / Release Gate: التزام مزيف ببصمة tree.sha لا تطابق الالتزام المفحوص في CI"
  },
  {
    "id": "T2-F01-02",
    "tier": 2,
    "feature": "F01",
    "docRoleRef": "R22 / Release Gate",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R22 / Release Gate: حزمة تسليم MANIFEST.json تحتوي ملفاً معدلاً ببايت واحد"
  },
  {
    "id": "T2-F01-03",
    "tier": 2,
    "feature": "F01",
    "docRoleRef": "R21 / PRG-REPORT",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R21 / PRG-REPORT: تعديلان متزامنان على نفس المسودة برقم expectedRevision قديم (CAS)"
  },
  {
    "id": "T2-F01-04",
    "tier": 2,
    "feature": "F01",
    "docRoleRef": "R10 / BR01 Self-Approval",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R10 / BR01 Self-Approval: المعدّ U-TCH1 يحاول اعتماد أو مراجعة نسخته WorkVersion v1 بنفسه"
  },
  {
    "id": "T2-F01-05",
    "tier": 2,
    "feature": "F01",
    "docRoleRef": "R14 / TCH-EVID",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R14 / TCH-EVID: تقييم 5 عناصر فقط من أصل 11 عنصراً في نموذج moe-ed2"
  },
  {
    "id": "T2-F02-01",
    "tier": 2,
    "feature": "F02",
    "docRoleRef": "R11 / PDF Bounds",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R11 / PDF Bounds: مدخل HTML ضخم يتجاوز 80 صفحة (مثال: 95 صفحة مصطنعة)"
  },
  {
    "id": "T2-F02-02",
    "tier": 2,
    "feature": "F02",
    "docRoleRef": "R11 / Empty HTML",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R11 / Empty HTML: مدخل HTML فارغ أو مسافات بيضاء فقط \"\""
  },
  {
    "id": "T2-F02-03",
    "tier": 2,
    "feature": "F02",
    "docRoleRef": "R11/R17 / SSRF Isolation",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11/R17 / SSRF Isolation: HTML يحقن رابط صورة/خط خارجي http://169.254.169.254/latest وhttps://fonts.googleapis.com/..."
  },
  {
    "id": "T2-F02-04",
    "tier": 2,
    "feature": "F02",
    "docRoleRef": "R17 / Concurrent Budget",
    "maturity": "TARGET_M5a",
    "channel": "tRPC/HTTP",
    "title": "R17 / Concurrent Budget: إرسال 6 طلبات PDF ثقيلة متزامنة تتجاوز سعة صف الانتظار (BoundedTaskQueue)"
  },
  {
    "id": "T2-F02-05",
    "tier": 2,
    "feature": "F02",
    "docRoleRef": "R11 / Corrupt Inline PNG",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R11 / Corrupt Inline PNG: صورة تالفة بصيغة مزيفة data:image/png;base64,INVALID داخل مسودة"
  },
  {
    "id": "T2-F03-01",
    "tier": 2,
    "feature": "F03",
    "docRoleRef": "R11 / DOCX Long Cell",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / DOCX Long Cell: جدول شواهد بصف واحد نصه طويل جداً (250 كلمة عربية) يتبعه 11 صفاً"
  },
  {
    "id": "T2-F03-02",
    "tier": 2,
    "feature": "F03",
    "docRoleRef": "R11 / Corrupt DOCX Upload",
    "maturity": "TARGET_M5a",
    "channel": "tRPC/HTTP",
    "title": "R11 / Corrupt DOCX Upload: أرشيف ZIP مزيف ينقصه [Content_Types].xml أو يحتوي ماكرو vbaProject.bin مرفوعاً كقالب"
  },
  {
    "id": "T2-F03-03",
    "tier": 2,
    "feature": "F03",
    "docRoleRef": "R11 / Revoked DOCX Revival",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R11 / Revoked DOCX Revival: مخرج DOCX مبطل مسبقاً (revokedAt != null) لنسخة WorkVersion v1"
  },
  {
    "id": "T2-F03-04",
    "tier": 2,
    "feature": "F03",
    "docRoleRef": "R09/R14 / Colliding Key",
    "maturity": "TARGET_M5a",
    "channel": "DB/Ops",
    "title": "R09/R14 / Colliding Key: ملف ترحيل معايير يطابق نصياً مفتاحاً متصادماً (2-1-1-9 أو 4-1-1-1) بين 2023 و2026"
  },
  {
    "id": "T2-F03-05",
    "tier": 2,
    "feature": "F03",
    "docRoleRef": "R11 / Corrupt QR Crop",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 / Corrupt QR Crop: صورة QR مشوهة/مقتطعة عمداً لا تحمل رمزاً صالحاً"
  },
  {
    "id": "T2-F04-01",
    "tier": 2,
    "feature": "F04",
    "docRoleRef": "R21 / Unmapped Legacy Fields",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "R21 / Unmapped Legacy Fields: مسودة تقرير من المركز القديم ذات 10 حقول يُستورد إلى قالب ذي 5 حقول فقط"
  },
  {
    "id": "T2-F04-02",
    "tier": 2,
    "feature": "F04",
    "docRoleRef": "1-1 / TCH-EVID (R-01)",
    "maturity": "TARGET_M5a",
    "channel": "tRPC/HTTP",
    "title": "1-1 / TCH-EVID (R-01): إرسال تقييم في /performance-evidence بدرجة غير صالحة 6 (أكبر من 5) أو 0 لعنصر أداء"
  },
  {
    "id": "T2-F04-03",
    "tier": 2,
    "feature": "F04",
    "docRoleRef": "2-1 / PORT-ACH Tenant",
    "maturity": "TARGET_M5a",
    "channel": "tRPC/HTTP",
    "title": "2-1 / PORT-ACH Tenant: المستخدم U-TCH1 يحاول استدعاء سجل /portfolio عائد لـU-TCH2"
  },
  {
    "id": "T2-F04-04",
    "tier": 2,
    "feature": "F04",
    "docRoleRef": "6-1 / 8-1 Reload Offline",
    "maturity": "TARGET_M5a",
    "channel": "Browser-RTL",
    "title": "6-1 / 8-1 Reload Offline: انقطاع الشبكة أثناء تحرير /treatment-plans أو /grade-analysis ثم استعادتها"
  },
  {
    "id": "T2-F04-05",
    "tier": 2,
    "feature": "F04",
    "docRoleRef": "12-6 / R5 Excluded Entry",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "12-6 / R5 Excluded Entry: محاولة استيراد أو تشغيل مسار غير مدعوم من الكتالوج (46 بطاقة متجر أو 12-6)"
  },
  {
    "id": "T2-F05-01",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (endsAt Expiry)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (endsAt Expiry): تكليف WorkAssignment#44 لـU-TCH2 انتهى في 2026-12-25؛ محاولة تحرير عمل موهبة في 2026-12-26"
  },
  {
    "id": "T2-F05-02",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (Missing Dates/Scope)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (Missing Dates/Scope): طلب إصدار تكليف بدون endsAt (ودون ربط بنهاية عام) أو بـendsAt < startsAt"
  },
  {
    "id": "T2-F05-03",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (Cross-Tenant Assignee)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (Cross-Tenant Assignee): المدير U-PRIN (مدرسة السهل) يحاول تكليف معلم ينتمي لـمدرسة الأفق (School B) فقط"
  },
  {
    "id": "T2-F05-04",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (Unauthorized Issuer)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (Unauthorized Issuer): المعلم U-TCH1 (member) يحاول إصدار أو سحب أمر تكليف لنفسه أو لزميله"
  },
  {
    "id": "T2-F05-05",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (Delete After Work)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (Delete After Work): محاولة حذف سجل تكليف نشط صدرت تحته وثيقة عمل واحدة على الأقل"
  },
  {
    "id": "T2-F05-06",
    "tier": 2,
    "feature": "F05",
    "docRoleRef": "ORD-ASSIGN (Conflicting Reassign vs Decision)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ORD-ASSIGN (Conflicting Reassign vs Decision): طلبان متزامنان: المراجع U-REV يعتمد WorkVersion بينما المدير U-PRIN ينفذ "
  },
  {
    "id": "T2-F06-01",
    "tier": 2,
    "feature": "F06",
    "docRoleRef": "ShareGrant (O010 Cross-School)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ShareGrant (O010 Cross-School): طلب مشاركة أصل من مدرسة السهل إلى حساب يعمل داخل مدرسة الأفق (مدرسة ثانية)"
  },
  {
    "id": "T2-F06-02",
    "tier": 2,
    "feature": "F06",
    "docRoleRef": "ShareGrant (PII Guard)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ShareGrant (PII Guard): أصل مدرسي موسوم أنه يحتوي بيانات/صور طلاب (containsMinorPII = true)"
  },
  {
    "id": "T2-F06-03",
    "tier": 2,
    "feature": "F06",
    "docRoleRef": "Asset Delete Protection",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "Asset Delete Protection: أصل Asset#90 مرتبط بعمل approved (WorkVersion v1)"
  },
  {
    "id": "T2-F06-04",
    "tier": 2,
    "feature": "F06",
    "docRoleRef": "PORT-ACH (Unselected Item Leak)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "PORT-ACH (Unselected Item Leak): رابط ShareGrant مخصص للبندين 1 و2 من PORT-ACH؛ المتلقي يحاول طلب معرف البند 3 الخاص عبر"
  },
  {
    "id": "T2-F06-05",
    "tier": 2,
    "feature": "F06",
    "docRoleRef": "ShareGrant (expiresAt Expired)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "ShareGrant (expiresAt Expired): ShareGrant انتهى تاريخ صلاحيته (expiresAt < NOW())"
  },
  {
    "id": "T2-F07-01",
    "tier": 2,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (BR01 Self-Verify)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (BR01 Self-Verify): المعلم U-TCH1 يحاول تغيير verificationStatus لشاهده بنفسه إلى verified"
  },
  {
    "id": "T2-F07-02",
    "tier": 2,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (Quarantined/Infected File)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (Quarantined/Infected File): ملف نصي يحتوي توقيع اختبار EICAR أو صيغة تنفيذية مزيفة .exe مرفوعة كـ.pdf"
  },
  {
    "id": "T2-F07-03",
    "tier": 2,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (Oversized > 16 MiB)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (Oversized > 16 MiB): ملف بحجم 17 MiB يتجاوز حد الرفع الأقصى 16 MiB"
  },
  {
    "id": "T2-F07-04",
    "tier": 2,
    "feature": "F07",
    "docRoleRef": "TCH-EVID (Missing Rationale / Date)",
    "maturity": "TARGET_M5b",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (Missing Rationale / Date): محاولة إرسال شاهد كـexecution_proof بدون وصف وجه الدلالة أو بتاريخ مستقبلي 2029-01-"
  },
  {
    "id": "T2-F07-05",
    "tier": 2,
    "feature": "F07",
    "docRoleRef": "R10 / Conflicting Review Decisions",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R10 / Conflicting Review Decisions: مراجعان متزامنان (أو طلبان متزامنان: approved وchanges_requested) على نفس Review#10 "
  },
  {
    "id": "T2-F08-01",
    "tier": 2,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (Empty Cycle 0/48)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "SE-CYCLE (Empty Cycle 0/48): دورة تقويم ذاتي فارغة (rated === 0 من 48 مؤشراً)"
  },
  {
    "id": "T2-F08-02",
    "tier": 2,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (Short Justification < 5 chars)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "SE-CYCLE (Short Justification < 5 chars): تقييم المؤشر 1-1-1-1 بدرجة 4 بمبرر من 3 أحرف «جيد» (< 5 أحرف)"
  },
  {
    "id": "T2-F08-03",
    "tier": 2,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (Unassigned Domain Edit)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "SE-CYCLE (Unassigned Domain Edit): عضو اللجنة U-DEP-AC المفوض على المجال 2-1 يحاول تعديل مؤشر في المجال 1-1"
  },
  {
    "id": "T2-F08-04",
    "tier": 2,
    "feature": "F08",
    "docRoleRef": "SE-CYCLE (Frozen v1 Immutability)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "SE-CYCLE (Frozen v1 Immutability): دورة SE-CYCLE v1 معتمدة ومجمدة؛ محاولة تعديل درجة مؤشر داخل v1 مباشرة"
  },
  {
    "id": "T2-F08-05",
    "tier": 2,
    "feature": "F08",
    "docRoleRef": "SE-IMPROVE (Close Without Post-Measure)",
    "maturity": "TARGET_M5b",
    "channel": "tRPC/HTTP",
    "title": "SE-IMPROVE (Close Without Post-Measure): إجراء تحسين أُنشئ له تقرير مسودة (createActionReport) دون تسجيل شاهد تنفيذ وقيا"
  },
  {
    "id": "T2-F09-01",
    "tier": 2,
    "feature": "F09",
    "docRoleRef": "PRG-REPORT (Arabic-Indic Numerals ٠-٩)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "PRG-REPORT (Arabic-Indic Numerals ٠-٩): ملف PDF رقمي يحتوي «حضر ٨ من أصل ١٢ مستهدفاً بنسبة ٦٦٫٧٪» بأرقام عربية-هندية"
  },
  {
    "id": "T2-F09-02",
    "tier": 2,
    "feature": "F09",
    "docRoleRef": "R17 (Password-Protected / Corrupt PDF)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "R17 (Password-Protected / Corrupt PDF): ملف PDF مشفر بكلمة مرور أو ملف PDF تالف الترويسة (%PDF-corrupt)"
  },
  {
    "id": "T2-F09-03",
    "tier": 2,
    "feature": "F09",
    "docRoleRef": "GRADE-ANALYZE (CSV/XLSX Formula Injection)",
    "maturity": "TARGET_M6",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "GRADE-ANALYZE (CSV/XLSX Formula Injection): اسم طالب/ملاحظة تحتوي حقن صيغة خطرة: =CMD"
  },
  {
    "id": "T2-F09-04",
    "tier": 2,
    "feature": "F09",
    "docRoleRef": "TRN-KIT (PPTX Leak Check)",
    "maturity": "TARGET_M6",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "TRN-KIT (PPTX Leak Check): حقيبة تدريب تحتوي إجابات سرية في حقل trainerAnswerKey"
  },
  {
    "id": "T2-F09-05",
    "tier": 2,
    "feature": "F09",
    "docRoleRef": "R11 (Oversized File Rejection)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "R11 (Oversized File Rejection): ملف XLSX/PDF مستورد يتجاوز الحد المقرر (> 16 MiB للـPDF أو > 5 MiB / 5000 صف للـXLSX)"
  },
  {
    "id": "T2-F10-01",
    "tier": 2,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (AI_DRAFT_RULES Anti-Fabrication)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (AI_DRAFT_RULES Anti-Fabrication): نية «خطة ورشة» قبل التنفيذ («نخطط لورشة قراءة الأسبوع القادم» بدون شواهد ت"
  },
  {
    "id": "T2-F10-02",
    "tier": 2,
    "feature": "F10",
    "docRoleRef": "PRG-REPORT (transfer_data Conflicting Numbers)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT (transfer_data Conflicting Numbers): تقرير مرفوع يورد رقمين متعارضين في صفحتين («حضر 8/12» في ص 1 و«حضر 10/12"
  },
  {
    "id": "T2-F10-03",
    "tier": 2,
    "feature": "F10",
    "docRoleRef": "R20 (O007 Provider Quota/Outage + Double Submit)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "R20 (O007 Provider Quota/Outage + Double Submit): محاكاة انتهاء حصة AI (429) أو انقطاع مزود (503) + النقر المزدوج على «ت"
  },
  {
    "id": "T2-F10-04",
    "tier": 2,
    "feature": "F10",
    "docRoleRef": "R18/R20 (ai-data-policy PII Redaction)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R18/R20 (ai-data-policy PII Redaction): نص يحتوي هوية طالب/هاتف/اسم مدرسة سابقة عند استدعاء معالجة AI"
  },
  {
    "id": "T2-F10-05",
    "tier": 2,
    "feature": "F10",
    "docRoleRef": "R07/R20 (Empty Input Honest Output)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "R07/R20 (Empty Input Honest Output): بدء مساعد التقارير بمدخلات فارغة تماماً أو نية غامضة بدون أي بيانات تنفيذ"
  },
  {
    "id": "T2-F11-01",
    "tier": 2,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (AI_DRAFT_RULES No Fake Proof)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (AI_DRAFT_RULES No Fake Proof): طلب توليد شاهد ذكي لبند 04 بمدخل «لا توجد لدي صور أو ملفات بعد»"
  },
  {
    "id": "T2-F11-02",
    "tier": 2,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (Unreachable External URL)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (Unreachable External URL): إدخال رابط شاهد غير متاح أو غير صالح (http://invalid.local/not-found أو javascript:"
  },
  {
    "id": "T2-F11-03",
    "tier": 2,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (Reject AI Suggestion)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (Reject AI Suggestion): اقتراح شاهد ذكي للبند 06 ثم رفض المستخدم للاقتراح واختيار أصل آخر يدوياً"
  },
  {
    "id": "T2-F11-04",
    "tier": 2,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (Unsupported Video Format Check)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "TCH-EVID (Unsupported Video Format Check): محاولة رفع ملف فيديو .mp4 عبر رافع الشواهد عند عدم دعمه في الرفع السحابي الحا"
  },
  {
    "id": "T2-F11-05",
    "tier": 2,
    "feature": "F11",
    "docRoleRef": "TCH-EVID (Duplicate Link to Same Standard)",
    "maturity": "TARGET_M6",
    "channel": "tRPC/HTTP",
    "title": "TCH-EVID (Duplicate Link to Same Standard): محاولة ربط نفس Asset#90 مرتين على البند 04 نفسه في دورة الأداء ذاتها"
  },
  {
    "id": "T2-F12-01",
    "tier": 2,
    "feature": "F12",
    "docRoleRef": "SCH-OPERATE (Zero Due Programs)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "SCH-OPERATE (Zero Due Programs): خطة تشغيلية أول العام بـ0 برامج مستحقة في الأسبوع الأول"
  },
  {
    "id": "T2-F12-02",
    "tier": 2,
    "feature": "F12",
    "docRoleRef": "MTG-MINUTES (No Actual Attendance)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "MTG-MINUTES (No Actual Attendance): محضر اجتماع بقائمة 5 مدعوين فقط دون تسجيل حضور فعلي أو مالك للقرار"
  },
  {
    "id": "T2-F12-03",
    "tier": 2,
    "feature": "F12",
    "docRoleRef": "PLAN-CURR (Holiday Overlap Warning)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "PLAN-CURR (Holiday Overlap Warning): توزيع منهج علوم 6/أ يضع وحدة تعليمية في أسبوع إجازة رسمية مثبتة في SCH-CAL"
  },
  {
    "id": "T2-F12-04",
    "tier": 2,
    "feature": "F12",
    "docRoleRef": "WAIT-DUTY (Idempotent Double-Submit on Network Drop)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "WAIT-DUTY (Idempotent Double-Submit on Network Drop): المعلم U-TCH1 يرسل تقرير حصة انتظار 3 مرتين بنفس idempotencyKey بس"
  },
  {
    "id": "T2-F12-05",
    "tier": 2,
    "feature": "F12",
    "docRoleRef": "SUP-VISIT (403 Unauthorized School Access)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "SUP-VISIT (403 Unauthorized School Access): المشرف U-SUP المفوض لـمدرسة السهل يحاول فتح ملفات مدرسة الأفق (School B)"
  },
  {
    "id": "T2-F13-01",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "DIAG-PAIR & GRADE-ANALYZE (0 vs Empty vs Absent)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "DIAG-PAIR & GRADE-ANALYZE (0 vs Empty vs Absent): مسح الصفر القبلي لـSTU-01 في عينة paired-reading.xlsx ليصبح خانة فارغة"
  },
  {
    "id": "T2-F13-02",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "DIAG-PAIR (Arabic-Indic ٠-٩ vs ASCII 0-9 CSV)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "DIAG-PAIR (Arabic-Indic ٠-٩ vs ASCII 0-9 CSV): ملف CSV/XLSX يحوي درجات بأرقام عربية-هندية وإنجليزية مختلطة: ٠, ٩, 14, فر"
  },
  {
    "id": "T2-F13-03",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "DIAG-PAIR (Cohort & Scale Mismatch)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "DIAG-PAIR (Cohort & Scale Mismatch): أ) مقارنة 20 طالباً قبلياً بـ18 طالباً بعدياً مختلفين (cohort mismatch). ب) سلم قبل"
  },
  {
    "id": "T2-F13-04",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "NAFS-PLAN (Missing Baseline & Official Separation)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "NAFS-PLAN (Missing Baseline & Official Separation): صف ثالث متوسط بلا قياس نافس سابق مسجل + محاولة دمج درجة محاكاة 80% د"
  },
  {
    "id": "T2-F13-05",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "EXAM-SPEC (Weights != 100%, Score > Max, Student Key Leak)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "EXAM-SPEC (Weights != 100%, Score > Max, Student Key Leak): جدول مواصفات أوزانه 90%؛ درجة طالب 21/20؛ ومحاولة وصول طالب/"
  },
  {
    "id": "T2-F13-06",
    "tier": 2,
    "feature": "F13",
    "docRoleRef": "CERT-BATCH (Excel Preflight Blank & Duplicate Row)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "CERT-BATCH (Excel Preflight Blank & Duplicate Row): كشف Excel من 13 صفاً: 10 أسماء صحيحة + صف اسم فارغ + صف مكرر («سعد ا"
  },
  {
    "id": "T2-F14-01",
    "tier": 2,
    "feature": "F14",
    "docRoleRef": "BEH-CASE (PDPL Minor Isolation & Unclassified Absence)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "BEH-CASE (PDPL Minor Isolation & Unclassified Absence): حالة غياب بدون تصنيف (بعذر/بدون عذر) + محاولة قراءة سجل BEH-CASE"
  },
  {
    "id": "T2-F14-02",
    "tier": 2,
    "feature": "F14",
    "docRoleRef": "OBS-CHILD (3-State & General Report PII Strip)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "OBS-CHILD (3-State & General Report PII Strip): طفل الروضة KG-01 بحالتين لم تتح فرصة الملاحظة + صورة نشاط طفل مرفقة"
  },
  {
    "id": "T2-F14-03",
    "tier": 2,
    "feature": "F14",
    "docRoleRef": "SPED-IEP (Model-18 Isolation & Unauthorized Family View)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "SPED-IEP (Model-18 Isolation & Unauthorized Family View): طالب روضة عادي مقابل طالب تدخل مبكر EI-01 + محاولة أسرة SP-01 "
  },
  {
    "id": "T2-F14-04",
    "tier": 2,
    "feature": "F14",
    "docRoleRef": "LAB-INV & LRC-INV (Double Submit & Over-Issue)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "LAB-INV & LRC-INV (Double Submit & Over-Issue): رصيد أنابيب الاختبار 3؛ أ) طلب صرف 5. ب) طلب صرف 2 مرتين بنفس idempotenc"
  },
  {
    "id": "T2-F14-05",
    "tier": 2,
    "feature": "F14",
    "docRoleRef": "GIFT-NOM, SURV-POLL, SAFE-LOG (Logical Guards)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "GIFT-NOM, SURV-POLL, SAFE-LOG (Logical Guards): أ) طالب موهبة nominated لم يشارك ومحاولة تسجيل فوز. ب) استبانة مفتوحة بد"
  },
  {
    "id": "T2-F15-01",
    "tier": 2,
    "feature": "F15",
    "docRoleRef": "ADJ-01 (No LMS Homework/Student Accounts)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "ADJ-01 (No LMS Homework/Student Accounts): محاولة إنشاء حساب بدور student أو parent أو استدعاء مسار واجبات تفاعلية غير م"
  },
  {
    "id": "T2-F15-02",
    "tier": 2,
    "feature": "F15",
    "docRoleRef": "ADJ-07 (12-6 Direct Noor Scraping Block)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "ADJ-07 (12-6 Direct Noor Scraping Block): محاولة تمرير بيانات اعتماد «نور/مدرستي» أو تفعيل بطاقة 12-6 عبر API"
  },
  {
    "id": "T2-F15-03",
    "tier": 2,
    "feature": "F15",
    "docRoleRef": "ADJ-06 (Multi-Vendor / Coupons / Wallets Blocked)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "ADJ-06 (Multi-Vendor / Coupons / Wallets Blocked): محاولة تطبيق كود خصم/كوبون أو إنشاء متجر بائع خارجي في /store أو /adm"
  },
  {
    "id": "T2-F15-04",
    "tier": 2,
    "feature": "F15",
    "docRoleRef": "R07 («معتمد من الوزارة» Claim Forbidden)",
    "maturity": "TARGET_M6",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R07 («معتمد من الوزارة» Claim Forbidden): محاولة تمرير عبارة «معتمد من وزارة التعليم» داخل ترويسة reportIdentity لتقرير "
  },
  {
    "id": "T2-F15-05",
    "tier": 2,
    "feature": "F15",
    "docRoleRef": "O001 (Live Checkout Blocked)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "O001 (Live Checkout Blocked): محاولة استدعاء شراء حي ببطاقة حقيقية عندما livePaymentsAllowed === false"
  },
  {
    "id": "T2-F16-01",
    "tier": 2,
    "feature": "F16",
    "docRoleRef": "RoleDiscoveryHub (R-03a/b/c Separation)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "RoleDiscoveryHub (R-03a/b/c Separation): حساب الوكيل الطلابي U-DEP-ST (مكلف بالشؤون الطلابية فقط، وليس التعليمية)"
  },
  {
    "id": "T2-F16-02",
    "tier": 2,
    "feature": "F16",
    "docRoleRef": "Empty / Loading / Error / Retry States",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "Empty / Loading / Error / Retry States: مستخدم جديد بـ0 أعمال + محاكاة خطأ شبكة 500 عند جلب قائمة الأعمال"
  },
  {
    "id": "T2-F16-03",
    "tier": 2,
    "feature": "F16",
    "docRoleRef": "360px Narrow Mobile Overflow & Modal",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "360px Narrow Mobile Overflow & Modal: عرض شاشة 360×800 مع عنوان طويل جداً (120 حرفاً) وفتح نافذة تأكيد (Dialog)"
  },
  {
    "id": "T2-F16-04",
    "tier": 2,
    "feature": "F16",
    "docRoleRef": "Keyboard Navigation & RTL A11y",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "Keyboard Navigation & RTL A11y: التنقل بلوحة المفاتيح فقط (Tab, Shift+Tab, Enter, Escape) عبر صفحة العمل والتقويم"
  },
  {
    "id": "T2-F16-05",
    "tier": 2,
    "feature": "F16",
    "docRoleRef": "R19 / Gendered Arabic Phrasing (IMP-1)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Browser-RTL",
    "title": "R19 / Gendered Arabic Phrasing (IMP-1): حساب أنثوي (U-TCH2: المعلمة سارة) مقابل حساب ذكوري (U-TCH1: المعلم أحمد)"
  },
  {
    "id": "T2-F17-01",
    "tier": 2,
    "feature": "F17",
    "docRoleRef": "R10/R11 (Draft vs Approved Isolation)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R10/R11 (Draft vs Approved Isolation): مسودة تضم EARLIER_EDIT ← اعتماد v1 بـAPPROVED_TEXT ← تعديل المسودة لاحقاً بـDRAFT"
  },
  {
    "id": "T2-F17-02",
    "tier": 2,
    "feature": "F17",
    "docRoleRef": "R11 (401/200/404 Brute/Invalid Token)",
    "maturity": "BASELINE_3D6177C",
    "channel": "tRPC/HTTP",
    "title": "R11 (401/200/404 Brute/Invalid Token): محاولات كلمة مرور خاطئة متكررة على /output/:token + رمز مشاركة غير موجود invalid-"
  },
  {
    "id": "T2-F17-03",
    "tier": 2,
    "feature": "F17",
    "docRoleRef": "R11 (Orphan Row Detection on 11-13 Rows)",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 (Orphan Row Detection on 11-13 Rows): محاكاة مستند معطوب مقصوص الصفوف (rows-12 بدون cantSplit أو بسقوط علامة من 37)"
  },
  {
    "id": "T2-F17-04",
    "tier": 2,
    "feature": "F17",
    "docRoleRef": "R11 (PDF vs DOCX Content Parity)",
    "maturity": "BASELINE_3D6177C",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "R11 (PDF vs DOCX Content Parity): نسختا approved-v1.pdf وapproved-v1.docx الصادرتان عن WorkVersion v1 نفسها"
  },
  {
    "id": "T2-F17-05",
    "tier": 2,
    "feature": "F17",
    "docRoleRef": "R1 (Honest Target Contract Classification)",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R1 (Honest Target Contract Classification): تشغيل اختبار TARGET_M7a على خط الأساس 3d6177c قبل بناء M7a"
  },
  {
    "id": "T2-F18-01",
    "tier": 2,
    "feature": "F18",
    "docRoleRef": "O001 (Store Idempotent Webhook & Redirect)",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "O001 (Store Idempotent Webhook & Redirect): أ) إعادة إرسال Webhook دفع Sandbox صالح مرتين بنفس idempotencyKey. ب) زيارة "
  },
  {
    "id": "T2-F18-02",
    "tier": 2,
    "feature": "F18",
    "docRoleRef": "O003 / D019 (Expired Store Entitlement & School Sub)",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "O003 / D019 (Expired Store Entitlement & School Sub): أ) انتهاء entitlement.expiresAt لقالب تجاري اشترته المدرسة. ب) انت"
  },
  {
    "id": "T2-F18-03",
    "tier": 2,
    "feature": "F18",
    "docRoleRef": "R03 (Duplicate & Expired School Invitation)",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "R03 (Duplicate & Expired School Invitation): دعوة انضمام منتهية الصلاحية لمدرسة السهل + محاولة قبول نفس الدعوة مرتين من "
  },
  {
    "id": "T2-F18-04",
    "tier": 2,
    "feature": "F18",
    "docRoleRef": "R17/R22 (Worker Heartbeat Stale /readyz 503)",
    "maturity": "BASELINE_3D6177C",
    "channel": "DB/Ops",
    "title": "R17/R22 (Worker Heartbeat Stale /readyz 503): ملف نبضة العامل upload-worker أقدم من 150 ثانية (محاكاة توقف العامل)"
  },
  {
    "id": "T2-F18-05",
    "tier": 2,
    "feature": "F18",
    "docRoleRef": "O004 / R18 (Data Retention & Support Redaction)",
    "maturity": "TARGET_M9",
    "channel": "tRPC/HTTP",
    "title": "O004 / R18 (Data Retention & Support Redaction): طلب عرض عطل تصدير فاشل بحساب الدعم الفني + تنفيذ حذف/إخفاء بيانات مستخد"
  },
  {
    "id": "T3-P01",
    "tier": 3,
    "feature": "F06+F07+F10+F11",
    "docRoleRef": "PRG-REPORT → TCH-EVID → PORT-ACH (Used-in, R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "PRG-REPORT → TCH-EVID → PORT-ACH (Used-in, R-01): صورة Asset#90 + تقرير نشاط «نادي القراءة 6/أ» لـU-TCH1"
  },
  {
    "id": "T3-P02",
    "tier": 3,
    "feature": "F05+F08+F10+F13",
    "docRoleRef": "SE-CYCLE → ORD-ASSIGN → SE-IMPROVE/PRG-REPORT → DIAG-PAIR (T-01, R-04, R-01)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "SE-CYCLE → ORD-ASSIGN → SE-IMPROVE/PRG-REPORT → DIAG-PAIR (T-01, R-04, R-01): فجوة 2-1-2-1 من SE-CYCLE (الأساس 8/20 = 40"
  },
  {
    "id": "T3-P03",
    "tier": 3,
    "feature": "F01+F03+F04+F07+F17",
    "docRoleRef": "Legacy Import → Template Switch + Rollback → Freeze → Review → Export → QR → Revoke (R-01, R-05)",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "Legacy Import → Template Switch + Rollback → Freeze → Review → Export → QR → Revoke (R-01, R-05): مسودة قديمة من المركز "
  },
  {
    "id": "T3-P04",
    "tier": 3,
    "feature": "F07+F12",
    "docRoleRef": "WAIT-DUTY (R-03a) → Teacher Report → TCH-EVID (R-01)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "WAIT-DUTY (R-03a) → Teacher Report → TCH-EVID (R-01): الوكيل التعليمي U-DEP-AC يسند حصة انتظار 3 يوم الأحد 6/أ إلى U-TCH"
  },
  {
    "id": "T3-P05",
    "tier": 3,
    "feature": "F09+F13",
    "docRoleRef": "EXAM-SPEC + GRADE-ANALYZE + DIAG-PAIR + DIAG-PLAN + NAFS-PLAN (R-01, T-02)",
    "maturity": "TARGET_M7a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "EXAM-SPEC + GRADE-ANALYZE + DIAG-PAIR + DIAG-PLAN + NAFS-PLAN (R-01, T-02): اختبار قراءة 6/أ (20 درجة، أرقام ٠-٩ + غائب)"
  },
  {
    "id": "T3-P06",
    "tier": 3,
    "feature": "F10+F13+F14",
    "docRoleRef": "GIFT-NOM + PRG-REPORT + CERT-BATCH (R-08, R-09, T-05)",
    "maturity": "TARGET_M7b",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "GIFT-NOM + PRG-REPORT + CERT-BATCH (R-08, R-09, T-05): فعالية مشتركة «أولمبياد القراءة» بين U-ACT وU-TCH2 (منسقة الموهبة"
  },
  {
    "id": "T3-P07",
    "tier": 3,
    "feature": "F05+F12",
    "docRoleRef": "MTG-MINUTES → ORD-ASSIGN → SCH-OPERATE (R-04, T-01)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL",
    "title": "MTG-MINUTES → ORD-ASSIGN → SCH-OPERATE (R-04, T-01): محضر لجنة التميز (حضور 3/5) يقرّ DEC-01 لتنفيذ برنامج «نادي القراءة"
  },
  {
    "id": "T3-P08",
    "tier": 3,
    "feature": "F14+F16",
    "docRoleRef": "OBS-CHILD / SPED-IEP / BEH-CASE → PDPL Aggregate vs Restricted Export (R-06, R-10, R-11, R-04)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "OBS-CHILD / SPED-IEP / BEH-CASE → PDPL Aggregate vs Restricted Export (R-06, R-10, R-11, R-04): سجلات حساسة متزامنة: واق"
  },
  {
    "id": "T3-P09",
    "tier": 3,
    "feature": "F02+F03+F17",
    "docRoleRef": "Cold Renderer + DOCX cantSplit + JSZip + jsQR (R11, R17)",
    "maturity": "TARGET_M5a",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "Cold Renderer + DOCX cantSplit + JSZip + jsQR (R11, R17): تشغيل الخادم بارداً وإرسال طلب تصدير مزدوج PDF+DOCX لعينة rows",
    "timeoutMs": 120000
  },
  {
    "id": "T3-P10",
    "tier": 3,
    "feature": "F04+F06+F07+F16",
    "docRoleRef": "Legacy /performance-evidence (1-1) + ShareGrant + verificationStatus + Role UI (R-01)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "Legacy /performance-evidence (1-1) + ShareGrant + verificationStatus + Role UI (R-01): أ. أحمد (U-TCH1) يربط أصلاً مدرسي"
  },
  {
    "id": "T3-P11",
    "tier": 3,
    "feature": "F09+F10+F11",
    "docRoleRef": "Digital PDF Provenance + Assistant transfer_data + Smart Evidence (R-01)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL",
    "title": "Digital PDF Provenance + Assistant transfer_data + Smart Evidence (R-01): تقرير PDF رقمي سابق + «أنشئ شاهداً ذكياً» + مص"
  },
  {
    "id": "T3-P12",
    "tier": 3,
    "feature": "F12+F16",
    "docRoleRef": "SCH-CAL Date Shift + PLAN-CURR Published vs Draft + Mobile 390px (R-01, R-03a)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL",
    "title": "SCH-CAL Date Shift + PLAN-CURR Published vs Draft + Mobile 390px (R-01, R-03a): تعديل أسبوع إجازة في SCH-CAL مع وجود توز"
  },
  {
    "id": "T3-P13",
    "tier": 3,
    "feature": "F07+F13+F14",
    "docRoleRef": "DEV-IND (R-01/R-04) + TCH-EVID Gap + SPED-IEP Isolation (R-11)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "DEV-IND (R-01/R-04) + TCH-EVID Gap + SPED-IEP Isolation (R-11): فجوة أداء لـU-TCH1 في البند 11 تُنشئ DEV-IND؛ بالتوازي و"
  },
  {
    "id": "T3-P14",
    "tier": 3,
    "feature": "F05+F12+F13",
    "docRoleRef": "SUP-VISIT + ORD-ASSIGN + TCH-EVID Non-Contamination (R-05 المشرف → R-01)",
    "maturity": "TARGET_M7a",
    "channel": "tRPC/HTTP",
    "title": "SUP-VISIT + ORD-ASSIGN + TCH-EVID Non-Contamination (R-05 المشرف → R-01): زيارة إشرافية لـU-SUP بتوصية تطويرية وتقييم أد"
  },
  {
    "id": "T3-P15",
    "tier": 3,
    "feature": "F10+F14",
    "docRoleRef": "SURV-POLL + PRG-REPORT (Satisfaction vs Learning Impact Separation) (R-08)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "SURV-POLL + PRG-REPORT (Satisfaction vs Learning Impact Separation) (R-08): استبانة رضا ورشة قراءة (10/12 استجابة، 80% ر"
  },
  {
    "id": "T3-P16",
    "tier": 3,
    "feature": "F09+F14",
    "docRoleRef": "TRN-KIT (TRAINER/LEARNER/DECK) + PPTX/DOCX/PDF + PRG-REPORT (T-03)",
    "maturity": "TARGET_M7b",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "TRN-KIT (TRAINER/LEARNER/DECK) + PPTX/DOCX/PDF + PRG-REPORT (T-03): حقيبة ورشة القراءة بـ3 جلسات: توليد DOCX/PDF للأدلة "
  },
  {
    "id": "T3-P17",
    "tier": 3,
    "feature": "F09+F12+F14",
    "docRoleRef": "LAB-INV & LRC-INV + SCH-OPERATE + XLSX Ledger (R-13, R-14, R-03c)",
    "maturity": "TARGET_M7b",
    "channel": "Artifact-PDF/DOCX/QR",
    "title": "LAB-INV & LRC-INV + SCH-OPERATE + XLSX Ledger (R-13, R-14, R-03c): عمليات صرف/استرداد جزئي/إلغاء في المختبر والمصادر مرت"
  },
  {
    "id": "T3-P18",
    "tier": 3,
    "feature": "F05+F12+F14",
    "docRoleRef": "ADM-CORR + MTG-MINUTES + ORD-ASSIGN (R-12, R-04)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP",
    "title": "ADM-CORR + MTG-MINUTES + ORD-ASSIGN (R-12, R-04): معاملة واردة IN-1448-050 تُحال إلى U-DEP-SC عبر محضر اجتماع وتكليف متا"
  },
  {
    "id": "T3-P19",
    "tier": 3,
    "feature": "F07+F12+F14",
    "docRoleRef": "SAFE-LOG / THOUGHT-PLAN + SCH-OPERATE + TCH-EVID (T-04, R-03c)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL",
    "title": "SAFE-LOG / THOUGHT-PLAN + SCH-OPERATE + TCH-EVID (T-04, R-03c): ملاحظة إخلاء ومخرج طوارئ في SAFE-LOG مسندة لـU-DEP-SC وت"
  },
  {
    "id": "T3-P20",
    "tier": 3,
    "feature": "F15+F16+F18",
    "docRoleRef": "SCOPE-ADJ + 87-Card Catalog Badges + O001 Sandbox Store (R5, R13)",
    "maturity": "TARGET_M9",
    "channel": "Browser-RTL",
    "title": "SCOPE-ADJ + 87-Card Catalog Badges + O001 Sandbox Store (R5, R13): استعراض /catalog و/store في المرشح المحلي مع محاولة ت"
  },
  {
    "id": "T4-S01",
    "tier": 4,
    "feature": "F06+F07+F09+F10+F11",
    "docRoleRef": "PRG-REPORT, TCH-EVID (R-01, R-04, R-05)",
    "maturity": "TARGET_M6",
    "channel": "Browser-RTL + Artifact-PDF/DOCX/QR",
    "title": "PRG-REPORT, TCH-EVID (R-01, R-04, R-05): مدخل المعلمة U-TCH1: «نفّذنا ورشة قراءة» + صورتان مرخصتان + PDF حضور 8/12 + تقر",
    "timeoutMs": 120000
  },
  {
    "id": "T4-S02",
    "tier": 4,
    "feature": "F05+F07+F14+F16",
    "docRoleRef": "ORD-ASSIGN, TCH-EVID, GIFT-NOM (R-04, R-03a, R-02, R-05, R-09)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL + tRPC/HTTP",
    "title": "ORD-ASSIGN, TCH-EVID, GIFT-NOM (R-04, R-03a, R-02, R-05, R-09): مدرسة السهل عبر عامين (1447هـ و1448هـ): المدير U-PRIN، ا"
  },
  {
    "id": "T4-S03",
    "tier": 4,
    "feature": "F12+F13",
    "docRoleRef": "WAIT-DUTY + CERT-BATCH (R-03a, R-01, R-08)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL + Artifact-PDF/DOCX/QR",
    "title": "WAIT-DUTY + CERT-BATCH (R-03a, R-01, R-08): جدول انتظار الوكيل U-DEP-AC (حصة 3، الأحد 6/أ) للمعلم U-TCH1 + كشف Excel أنش"
  },
  {
    "id": "T4-S04",
    "tier": 4,
    "feature": "F09+F14",
    "docRoleRef": "LAB-INV + LRC-INV (R-13, R-14, R-03c)",
    "maturity": "TARGET_M7b",
    "channel": "tRPC/HTTP + Artifact-PDF/DOCX/QR",
    "title": "LAB-INV + LRC-INV (R-13, R-14, R-03c): رصيد افتتاحي مختبر: 20 أنبوباً؛ رصيد مصادر: 10 كتب. حركات: طلب حجز وإلغاء، صرف 10"
  },
  {
    "id": "T4-S05",
    "tier": 4,
    "feature": "F14+F16",
    "docRoleRef": "OBS-CHILD + SPED-IEP + BEH-TRAIN (R-10, R-11, R-04)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL + tRPC/HTTP",
    "title": "OBS-CHILD + SPED-IEP + BEH-TRAIN (R-10, R-11, R-04): روضة السهل (KG-01: 3 مؤشرات أحدها «لم تتح فرصة الملاحظة» + صورة نشا"
  },
  {
    "id": "T4-S06",
    "tier": 4,
    "feature": "F15+F18",
    "docRoleRef": "Account + O001 Sandbox Store + O003 Expiry (R02, R03, R13)",
    "maturity": "TARGET_M9",
    "channel": "Browser-RTL + tRPC/HTTP",
    "title": "Account + O001 Sandbox Store + O003 Expiry (R02, R03, R13): معلمة جديدة بحساب شخصي فارغ U-NEW، متجر الطرف الأول بمنتج جا"
  },
  {
    "id": "T4-S07",
    "tier": 4,
    "feature": "F05+F08+F12+F13",
    "docRoleRef": "SE-CYCLE + SE-IMPROVE + SCH-OPERATE + MTG-MINUTES (R-04, T-01)",
    "maturity": "TARGET_M7a",
    "channel": "Browser-RTL + Artifact-PDF/DOCX/QR",
    "title": "SE-CYCLE + SE-IMPROVE + SCH-OPERATE + MTG-MINUTES (R-04, T-01): دورة تقويم ذاتي حكومية (48 مؤشراً) تبدأ فارغة (0/48) ← م",
    "timeoutMs": 120000
  },
  {
    "id": "T4-S08",
    "tier": 4,
    "feature": "F01+F02+F03+F16+F17",
    "docRoleRef": "Output Stress Acceptance (37 markers, 11/12/13 rows, JSZip, jsQR, 360/390/1440px)",
    "maturity": "TARGET_M5a",
    "secondaryMaturity": "TARGET_M8",
    "channel": "Artifact-PDF/DOCX/QR + Browser-RTL",
    "title": "Output Stress Acceptance (37 markers, 11/12/13 rows, JSZip, jsQR, 360/390/1440px): مجموعة عينات القبول: golden, long-rtl",
    "timeoutMs": 180000
  },
  {
    "id": "T4-S09",
    "tier": 4,
    "feature": "F14+F15",
    "docRoleRef": "BEH-CASE, ADM-CORR, SAFE-LOG, THOUGHT-PLAN, SCOPE-ADJ (R-03b/c, R-06, R-07, R-12, T-04)",
    "maturity": "TARGET_M7b",
    "channel": "Browser-RTL + tRPC/HTTP",
    "title": "BEH-CASE, ADM-CORR, SAFE-LOG, THOUGHT-PLAN, SCOPE-ADJ (R-03b/c, R-06, R-07, R-12, T-04): حزمة وقائع المدرسة اليومية: سلو"
  },
  {
    "id": "T4-S10",
    "tier": 4,
    "feature": "F06+F13+F14+F16",
    "docRoleRef": "RES-PLC, PORT-ACH, DEV-IND, SUP-VISIT, TRN-KIT (R-02, R-05, T-03)",
    "maturity": "TARGET_M8",
    "channel": "Browser-RTL + Artifact-PDF/DOCX/QR",
    "title": "RES-PLC, PORT-ACH, DEV-IND, SUP-VISIT, TRN-KIT (R-02, R-05, T-03): المعلمة المتميزة U-TCH2 وفريق T-03: بحث درس الكسور 6/",
    "timeoutMs": 120000
  }
];

export const CASE_CATALOG_BY_ID: ReadonlyMap<string, OpaqueCaseMeta> = new Map(
  CASE_CATALOG.map(entry => [entry.id, entry]),
);

export function getCaseMeta(id: string): OpaqueCaseMeta {
  const entry = CASE_CATALOG_BY_ID.get(id);
  if (!entry) {
    throw new Error(`Unknown E2E case ID "${id}" (not registered in CASE_CATALOG)`);
  }
  return entry;
}

export function listCatalogCases(filter: {
  tier?: TierNumber;
  maturity?: MaturityGroup;
  mode?: ExecutionMode;
} = {}): OpaqueCaseMeta[] {
  return CASE_CATALOG.filter(entry => {
    if (filter.tier !== undefined && entry.tier !== filter.tier) return false;
    if (filter.maturity !== undefined && entry.maturity !== filter.maturity) return false;
    if (filter.mode !== undefined && !shouldExecuteForMode(entry, filter.mode)) return false;
    return true;
  });
}

export function verifyCaseCatalogIntegrity() {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const byTier: Record<TierNumber, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const byMaturity: Record<MaturityGroup, number> = {
    BASELINE_3D6177C: 0,
    TARGET_M5a: 0,
    TARGET_M5b: 0,
    TARGET_M6: 0,
    TARGET_M7a: 0,
    TARGET_M7b: 0,
    TARGET_M8: 0,
    TARGET_M9: 0,
  };

  for (const entry of CASE_CATALOG) {
    if (seen.has(entry.id)) duplicates.push(entry.id);
    seen.add(entry.id);
    byTier[entry.tier] += 1;
    byMaturity[entry.maturity] += 1;
  }

  if (duplicates.length > 0) {
    throw new Error(`Duplicate case IDs in CASE_CATALOG: ${duplicates.join(", ")}`);
  }
  if (CASE_CATALOG.length !== EXPECTED_TOTAL_CASES) {
    throw new Error(`CASE_CATALOG total ${CASE_CATALOG.length} !== expected ${EXPECTED_TOTAL_CASES}`);
  }
  for (const tier of [1, 2, 3, 4] as const) {
    if (byTier[tier] !== EXPECTED_TIER_COUNTS[tier]) {
      throw new Error(`Tier ${tier} count ${byTier[tier]} !== expected ${EXPECTED_TIER_COUNTS[tier]}`);
    }
  }
  for (const [mat, expected] of Object.entries(EXPECTED_MATURITY_COUNTS) as Array<[MaturityGroup, number]>) {
    if (byMaturity[mat] !== expected) {
      throw new Error(`Maturity ${mat} count ${byMaturity[mat]} !== expected ${expected}`);
    }
  }

  return {
    total: CASE_CATALOG.length,
    uniqueIds: seen.size,
    byTier,
    byMaturity,
  };
}

export class PendingTargetContractError extends Error {
  readonly evidence: string;
  readonly probeDetails?: unknown;

  constructor(evidence: string, probeDetails?: unknown) {
    super(`PENDING_TARGET_CONTRACT: ${evidence}`);
    this.name = "PendingTargetContractError";
    this.evidence = evidence;
    this.probeDetails = probeDetails;
  }
}

export class EnvGatedWindowsPosixError extends Error {
  readonly evidence: string;
  readonly probeDetails?: unknown;

  constructor(evidence: string, probeDetails?: unknown) {
    super(`ENV_GATED_WINDOWS_POSIX: ${evidence}`);
    this.name = "EnvGatedWindowsPosixError";
    this.evidence = evidence;
    this.probeDetails = probeDetails;
  }
}

export function pendingTargetContract(evidence: string, probeDetails?: unknown): never {
  throw new PendingTargetContractError(evidence, probeDetails);
}

export function envGatedWindowsPosix(evidence: string, probeDetails?: unknown): never {
  throw new EnvGatedWindowsPosixError(evidence, probeDetails);
}

export function isWindowsPosixGatedError(error: unknown): boolean {
  if (process.platform !== "win32") return false;
  if (error instanceof EnvGatedWindowsPosixError) return true;
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    msg.includes("Private POSIX storage root required") ||
    msg.includes("/usr/bin/prlimit") ||
    msg.includes("PrivateDocxStorageUnavailableError") ||
    msg.includes("تصدير Word غير متاح حاليًا؛ يلزم تفعيل التخزين الخاص") ||
    msg.includes("رفع الملفات غير متاح حاليًا في هذه البيئة") ||
    msg.includes("Document parser is unavailable") ||
    (msg.includes("ENOENT") && (msg.includes("prlimit") || msg.includes("flock") || msg.includes("qpdf"))) ||
    msg.includes("/usr/bin/flock") ||
    msg.includes("/usr/bin/qpdf") ||
    (msg.includes("EPERM") && msg.includes("symlink"))
  );
}

export function isStrictTargetsMode(): boolean {
  return process.env.SERS_E2E_STRICT_TARGETS === "1";
}

export function getExecutionMode(): ExecutionMode {
  const raw = (process.env.SERS_E2E_MODE ?? "all").trim().toLowerCase();
  if (raw === "baseline" || raw === "contracts" || raw === "all") return raw;
  return "all";
}

export function shouldExecuteForMode(meta: OpaqueCaseMeta, mode: ExecutionMode = getExecutionMode()): boolean {
  if (mode === "all") return true;
  if (mode === "baseline") return meta.maturity === "BASELINE_3D6177C";
  return meta.maturity !== "BASELINE_3D6177C";
}

const inMemoryLedger: OpaqueCaseResult[] = [];

export function getRecordedCaseResults(): readonly OpaqueCaseResult[] {
  return inMemoryLedger;
}

function recordResultToLedger(result: OpaqueCaseResult): void {
  const existingIdx = inMemoryLedger.findIndex(r => r.id === result.id);
  if (existingIdx >= 0) inMemoryLedger[existingIdx] = result;
  else inMemoryLedger.push(result);

  const ledgerFile = process.env.SERS_E2E_RESULTS_FILE?.trim();
  if (!ledgerFile) return;

  mkdirSync(path.dirname(ledgerFile), { recursive: true });

  if (ledgerFile.endsWith(".jsonl") || ledgerFile.endsWith(".ndjson")) {
    appendFileSync(ledgerFile, `${JSON.stringify(result)}\n`, "utf8");
    return;
  }

  const lockFile = `${ledgerFile}.lock`;
  const deadline = Date.now() + 10_000;
  let lockFd: number | null = null;

  while (lockFd === null) {
    try {
      lockFd = openSync(lockFile, "wx");
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST" && code !== "EPERM" && code !== "EACCES") throw err;
      try {
        const stats = statSync(lockFile);
        if (Date.now() - stats.mtimeMs > 10_000) {
          unlinkSync(lockFile);
          continue;
        }
      } catch {
        // Lock disappeared or pending Windows NTFS delete.
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out acquiring E2E ledger lock (${code}): ${lockFile}`);
      }
      const waitUntil = Date.now() + 15;
      while (Date.now() < waitUntil) {
        // Brief synchronous backoff inside worker process.
      }
    }
  }

  try {
    let entries: OpaqueCaseResult[] = [];
    if (existsSync(ledgerFile)) {
      const raw = readFileSync(ledgerFile, "utf8").trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) entries = parsed as OpaqueCaseResult[];
      }
    }
    const idx = entries.findIndex(r => r.id === result.id);
    if (idx >= 0) entries[idx] = result;
    else entries.push(result);

    const serialized = `${JSON.stringify(entries, null, 2)}\n`;
    const tmpFile = `${ledgerFile}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpFile, serialized, "utf8");
    try {
      renameSync(tmpFile, ledgerFile);
    } catch {
      writeFileSync(ledgerFile, serialized, "utf8");
      try {
        unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure.
      }
    }
  } finally {
    try {
      closeSync(lockFd);
    } catch {
      // Ignore close failure.
    }
    try {
      unlinkSync(lockFile);
    } catch {
      // Ignore unlink failure.
    }
  }
}

export type OpaqueCaseFn = (t: TestContext) => Promise<void | OpaqueCaseOutcome> | void | OpaqueCaseOutcome;

async function executeOpaqueBody(t: TestContext, meta: OpaqueCaseMeta, fn: OpaqueCaseFn): Promise<void> {
  const mode = getExecutionMode();
  if (!shouldExecuteForMode(meta, mode)) {
    t.skip(`[FILTERED_BY_MODE:${mode}] ${meta.id} (${meta.maturity})`);
    return;
  }

  const startedAt = Date.now();
  const strict = isStrictTargetsMode();
  let abortedBySignal = Boolean(t.signal?.aborted);
  const onAbort = () => {
    abortedBySignal = true;
  };
  t.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const outcome = await fn(t);
    const durationMs = Date.now() - startedAt;

    if (outcome && outcome.status !== "PASS") {
      if (outcome.status === "PENDING_TARGET_CONTRACT") {
        if (meta.maturity === "BASELINE_3D6177C") {
          const msg = `Baseline case ${meta.id} cannot return PENDING_TARGET_CONTRACT: ${outcome.evidence ?? "missing evidence"}`;
          recordResultToLedger({
            ...meta,
            status: "FAIL",
            durationMs,
            error: msg,
            evidence: outcome.evidence,
            probeDetails: outcome.probeDetails,
            recordedAt: new Date().toISOString(),
          });
          throw new Error(msg);
        }

        recordResultToLedger({
          ...meta,
          status: "PENDING_TARGET_CONTRACT",
          durationMs,
          evidence: outcome.evidence,
          probeDetails: outcome.probeDetails,
          recordedAt: new Date().toISOString(),
        });

        if (strict) {
          throw new Error(
            `Strict target mode rejected pending contract ${meta.id} [${meta.maturity}]: ${outcome.evidence ?? "target contract unimplemented"}`,
          );
        }
        t.skip(`[PENDING_TARGET_CONTRACT:${meta.maturity}] ${outcome.evidence ?? "target contract not yet implemented"}`);
        return;
      }

      if (outcome.status === "ENV_GATED_WINDOWS_POSIX") {
        if (process.platform !== "win32") {
          const msg = `${meta.id} reported ENV_GATED_WINDOWS_POSIX on non-Windows platform ${process.platform}`;
          recordResultToLedger({
            ...meta,
            status: "FAIL",
            durationMs,
            error: msg,
            evidence: outcome.evidence,
            probeDetails: outcome.probeDetails,
            recordedAt: new Date().toISOString(),
          });
          throw new Error(msg);
        }
        recordResultToLedger({
          ...meta,
          status: "ENV_GATED_WINDOWS_POSIX",
          durationMs,
          evidence: outcome.evidence,
          probeDetails: outcome.probeDetails,
          recordedAt: new Date().toISOString(),
        });
        t.skip(`[ENV_GATED_WINDOWS_POSIX] ${outcome.evidence ?? "POSIX capability gated on win32"}`);
        return;
      }

      const failMsg = outcome.evidence ?? `${meta.id} returned FAIL`;
      recordResultToLedger({
        ...meta,
        status: "FAIL",
        durationMs,
        error: failMsg,
        evidence: outcome.evidence,
        probeDetails: outcome.probeDetails,
        recordedAt: new Date().toISOString(),
      });
      throw new Error(failMsg);
    }

    recordResultToLedger({
      ...meta,
      status: "PASS",
      durationMs,
      evidence: outcome?.evidence,
      probeDetails: outcome?.probeDetails,
      recordedAt: new Date().toISOString(),
    });
  } catch (error) {
    const durationMs = Date.now() - startedAt;

    if (error instanceof PendingTargetContractError) {
      if (meta.maturity === "BASELINE_3D6177C") {
        const msg = `Baseline case ${meta.id} cannot throw PendingTargetContractError: ${error.evidence}`;
        recordResultToLedger({
          ...meta,
          status: "FAIL",
          durationMs,
          error: msg,
          evidence: error.evidence,
          probeDetails: error.probeDetails,
          recordedAt: new Date().toISOString(),
        });
        throw new Error(msg);
      }

      recordResultToLedger({
        ...meta,
        status: "PENDING_TARGET_CONTRACT",
        durationMs,
        evidence: error.evidence,
        probeDetails: error.probeDetails,
        recordedAt: new Date().toISOString(),
      });

      if (strict) {
        throw new Error(
          `Strict target mode rejected pending contract ${meta.id} [${meta.maturity}]: ${error.evidence}`,
        );
      }
      t.skip(`[PENDING_TARGET_CONTRACT:${meta.maturity}] ${error.evidence}`);
      return;
    }

    if (error instanceof EnvGatedWindowsPosixError) {
      if (process.platform !== "win32") {
        const msg = `${meta.id} threw EnvGatedWindowsPosixError on non-Windows platform ${process.platform}: ${error.evidence}`;
        recordResultToLedger({
          ...meta,
          status: "FAIL",
          durationMs,
          error: msg,
          evidence: error.evidence,
          probeDetails: error.probeDetails,
          recordedAt: new Date().toISOString(),
        });
        throw new Error(msg);
      }

      recordResultToLedger({
        ...meta,
        status: "ENV_GATED_WINDOWS_POSIX",
        durationMs,
        evidence: error.evidence,
        probeDetails: error.probeDetails,
        recordedAt: new Date().toISOString(),
      });
      t.skip(`[ENV_GATED_WINDOWS_POSIX] ${error.evidence}`);
      return;
    }

    const rawMessage = error instanceof Error ? error.message : String(error ?? "Unknown error");
    const message =
      abortedBySignal || t.signal?.aborted
        ? `[ABORTED_TIMEOUT:${meta.timeoutMs ?? 60_000}ms] ${rawMessage}`
        : rawMessage;
    recordResultToLedger({
      ...meta,
      status: "FAIL",
      durationMs,
      error: message,
      recordedAt: new Date().toISOString(),
    });
    throw error;
  } finally {
    t.signal?.removeEventListener("abort", onAbort);
  }
}

export function runOpaqueCase(meta: OpaqueCaseMeta, fn: OpaqueCaseFn): Promise<void> | void;
export function runOpaqueCase(parent: TestContext, meta: OpaqueCaseMeta, fn: OpaqueCaseFn): Promise<void>;
export function runOpaqueCase(
  parentOrMeta: TestContext | OpaqueCaseMeta,
  metaOrFn: OpaqueCaseMeta | OpaqueCaseFn,
  maybeFn?: OpaqueCaseFn,
): Promise<void> | void {
  if (maybeFn !== undefined) {
    const parent = parentOrMeta as TestContext;
    const meta = metaOrFn as OpaqueCaseMeta;
    const label = `${meta.id} [${meta.maturity}] (${meta.feature}): ${meta.title}`;
    return parent.test(label, { timeout: meta.timeoutMs ?? 60_000 }, sub => executeOpaqueBody(sub, meta, maybeFn));
  }

  const meta = parentOrMeta as OpaqueCaseMeta;
  const fn = metaOrFn as OpaqueCaseFn;
  const label = `${meta.id} [${meta.maturity}] (${meta.feature}): ${meta.title}`;
  return test(label, { timeout: meta.timeoutMs ?? 60_000 }, t => executeOpaqueBody(t, meta, fn));
}

export function runCatalogCase(
  id: string,
  fn: OpaqueCaseFn,
  overrides: Partial<Pick<OpaqueCaseMeta, "timeoutMs" | "title">> = {},
): Promise<void> | void {
  const base = getCaseMeta(id);
  return runOpaqueCase(
    {
      ...base,
      ...(overrides.timeoutMs !== undefined ? { timeoutMs: overrides.timeoutMs } : {}),
      ...(overrides.title !== undefined ? { title: overrides.title } : {}),
    },
    fn,
  );
}

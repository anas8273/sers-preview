import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  featureFlags,
  SAAS_ANNOUNCEMENT_SEVERITIES,
  saasAnnouncements,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  supportTickets,
} from "../drizzle/saas-ops";
import { users } from "../drizzle/schema";
import {
  OFFICIAL_FORM_CATEGORIES,
  OFFICIAL_FORM_PROFILES,
  OFFICIAL_FORMS_CATALOG,
} from "../shared/official-forms-catalog";
import {
  SMART_DOCUMENT_DOMAINS,
  SMART_DOCUMENTS_CATALOG_BATCH1,
} from "../shared/smart-documents-catalog";
import {
  adminProcedure,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { createAuditLog, getDb } from "./db";
import { isMySqlDuplicateEntryError } from "./mysql-errors";

// ─── Constants & Types ───────────────────────────────────────────────────────

export const SERS_PLATFORM_VERSION = "8.0.0" as const;

export const SUPPORT_TICKET_CATEGORIES = [
  "technical",
  "account",
  "billing",
  "certificates",
  "exports",
  "standards",
  "general",
] as const;

export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];
export type SupportTicketPriority = (typeof SUPPORT_TICKET_PRIORITIES)[number];
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];
export type SaasAnnouncementSeverity = (typeof SAAS_ANNOUNCEMENT_SEVERITIES)[number];

export type GlobalSearchResultKind =
  | "route"
  | "smart_doc"
  | "official_form"
  | "work_item";

export interface GlobalSearchResultItem {
  readonly id: string;
  readonly kind: GlobalSearchResultKind;
  readonly titleAr: string;
  readonly subtitleAr: string;
  readonly route: string;
  readonly badgeAr: string;
}

export interface HealthComponentSummary {
  readonly id: string;
  readonly nameAr: string;
  readonly status: "operational" | "degraded" | "offline";
  readonly latencyMs?: number;
}

export interface HealthSummaryResponse {
  readonly status: "operational" | "degraded";
  readonly version: typeof SERS_PLATFORM_VERSION;
  readonly checkedAt: string;
  readonly components: HealthComponentSummary[];
}

export interface SupportTicketView {
  readonly id: number;
  readonly ticketNumber: string;
  readonly organizationId: number | null;
  readonly userId: number;
  readonly category: string;
  readonly priority: SupportTicketPriority;
  readonly status: SupportTicketStatus;
  readonly subjectAr: string;
  readonly descriptionAr: string;
  readonly resolutionAr: string | null;
  readonly assignedAdminUserId: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface FeatureFlagView {
  readonly id: number;
  readonly flagKey: string;
  readonly descriptionAr: string;
  readonly enabledGlobally: boolean;
  readonly rolloutPercent: number;
  readonly targetOrgIds: number[];
  readonly targetPlans: string[];
  readonly updatedByUserId: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SaasAnnouncementView {
  readonly id: number;
  readonly titleAr: string;
  readonly bodyAr: string;
  readonly severity: SaasAnnouncementSeverity;
  readonly targetRoles: string[];
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SuperAdminOverviewResponse {
  readonly usersCount: number;
  readonly organizationsCount: number;
  readonly workItemsCount: number;
  readonly openTicketsCount: number;
  readonly totalTicketsCount: number;
  readonly activeFeatureFlagsCount: number;
  readonly totalFeatureFlagsCount: number;
  readonly activeAnnouncementsCount: number;
  readonly totalAnnouncementsCount: number;
  readonly storageMode: "mysql" | "memory";
  readonly generatedAt: string;
}

// ─── Arabic Search Normalization (`M-07`) ────────────────────────────────────

const BIDI_MARKS_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const ARABIC_TASHKEEL_AND_TATWEEL_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_INDIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * Normalizes Arabic & bilingual text for resilient search matching:
 * - NFKC normalization + strips BiDi marks, tashkeel (diacritics), and tatweel
 * - Normalizes Alef variants (`أ/إ/آ/ٱ -> ا`), Taa Marbuta (`ة -> ه`), Alef Maqsura (`ى -> ي`)
 * - Converts Arabic-Indic (`٠-٩`) & Extended Arabic-Indic (`۰-۹`) digits to Western (`0-9`)
 * - Normalizes whitespace and lowercases Latin text
 */
export function normalizeArabicSearchText(input: string): string {
  if (typeof input !== "string" || !input) return "";
  return input
    .normalize("NFKC")
    .replace(BIDI_MARKS_RE, "")
    .replace(ARABIC_TASHKEEL_AND_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, ch => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, ch => String(EXTENDED_ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function truncateText(text: string, maxLength = 140): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

// ─── Core Platform Routes Index ──────────────────────────────────────────────

interface CoreRouteCatalogEntry {
  readonly id: string;
  readonly titleAr: string;
  readonly subtitleAr: string;
  readonly route: string;
  readonly badgeAr: string;
  readonly keywords: readonly string[];
  readonly adminOnly?: boolean;
  readonly featuredRank?: number;
}

const CORE_PLATFORM_ROUTES: readonly CoreRouteCatalogEntry[] = [
  {
    id: "route:home",
    titleAr: "الرئيسية",
    subtitleAr: "لوحة القيادة السريعة ومؤشر جاهزية المدرسة والوصول للأدوات",
    route: "/",
    badgeAr: "مساحة عمل",
    keywords: ["الرئيسية", "الصفحة الرئيسية", "لوحة التحكم", "بداية", "home"],
    featuredRank: 1,
  },
  {
    id: "route:work",
    titleAr: "أعمالي وتقاريري",
    subtitleAr: "سحابة التقارير والملفات المحفوظة والنسخ الرسمية المعتمدة",
    route: "/work",
    badgeAr: "مساحة عمل",
    keywords: ["أعمالي", "تقاريري", "التقارير", "مسودات", "ملفاتي", "work"],
    featuredRank: 2,
  },
  {
    id: "route:forms",
    titleAr: "النماذج والاستوديو الرسمي",
    subtitleAr: "75 وثيقة ذكية حية والنماذج الرسمية A4 مع الترويسة والختم",
    route: "/forms",
    badgeAr: "مساحة عمل",
    keywords: ["النماذج", "الاستوديو", "الوثائق الذكية", "نماذج رسمية", "خطابات", "إقرار", "forms"],
    featuredRank: 3,
  },
  {
    id: "route:evidence",
    titleAr: "الشواهد والإنجاز",
    subtitleAr: "مكتبة الشواهد وبطاقة الأداء الوظيفي والربط بالمعايير",
    route: "/evidence",
    badgeAr: "مساحة عمل",
    keywords: ["الشواهد", "الإنجاز", "الأداء الوظيفي", "مكتبة الشواهد", "11 معيار", "evidence"],
    featuredRank: 4,
  },
  {
    id: "route:school-hub",
    titleAr: "مركز إدارة المدرسة التنفيذي",
    subtitleAr: "التعاميم، اللجان الـ 12، الاستئذان، والتشغيل المدرسي اليومي",
    route: "/school-hub",
    badgeAr: "مساحة عمل",
    keywords: ["المدرسة", "مركز إدارة المدرسة", "اللجان", "التعاميم", "مدير المدرسة", "school"],
    featuredRank: 5,
  },
  {
    id: "route:self-evaluation",
    titleAr: "التقويم الذاتي المدرسي (ETEC)",
    subtitleAr: "مؤشرات ETEC 2026 ورفع تقرير التقويم الخارجي وخطط التحسين الـ 4",
    route: "/self-evaluation",
    badgeAr: "التقويم الذاتي",
    keywords: ["التقويم الذاتي", "الجودة", "هيئة تقويم التعليم", "خطة التحسين", "etec", "49", "50", "52"],
    featuredRank: 6,
  },
  {
    id: "route:reviews",
    titleAr: "المراجعات والاعتمادات",
    subtitleAr: "صندوق المراجعة والاعتماد المهني للأعمال والشواهد",
    route: "/reviews",
    badgeAr: "المراجعات",
    keywords: ["المراجعات", "الاعتمادات", "اعتماد", "مراجع", "reviews"],
    featuredRank: 7,
  },
  {
    id: "route:certificates",
    titleAr: "الشهادات الرسمية والتكريم",
    subtitleAr: "إصدار شهادات التقدير والتفوق والأداء الوظيفي مع رمز QR",
    route: "/certificates",
    badgeAr: "الشهادات",
    keywords: ["الشهادات", "شهادة", "شكر وتقدير", "تفوق", "تكريم", "دفعة شهادات", "certificates"],
    featuredRank: 8,
  },
  {
    id: "route:verify",
    titleAr: "التحقق من الوثائق والشهادات",
    subtitleAr: "التحقق العام الفوري برمز 12 خانة دون كشف بيانات شخصية",
    route: "/verify",
    badgeAr: "التحقق",
    keywords: ["التحقق", "تحقق", "رمز التحقق", "QR", "أصالة الوثيقة", "verify"],
    featuredRank: 9,
  },
  {
    id: "route:store",
    titleAr: "المتجر والباقات",
    subtitleAr: "القوالب الرسمية والباقات وترقية حساب المدرسة",
    route: "/store",
    badgeAr: "المتجر",
    keywords: ["المتجر", "الباقات", "القوالب", "الترقية", "الاشتراك", "store"],
    featuredRank: 10,
  },
  {
    id: "route:studio",
    titleAr: "استوديو المعلم الذكي",
    subtitleAr: "تحضير الدروس، أوراق العمل، العروض التقديمية، والوسائط التعليمية",
    route: "/studio",
    badgeAr: "الأدوات",
    keywords: ["استوديو المعلم", "تحضير درس", "أوراق عمل", "الأدوات", "studio"],
  },
  {
    id: "route:edu-tools",
    titleAr: "الأدوات التعليمية المساندة",
    subtitleAr: "بوابة الأدوات السريعة للمعلمين والإداريين والمختصين",
    route: "/edu-tools",
    badgeAr: "الأدوات",
    keywords: ["الأدوات", "أدوات تعليمية", "أداة", "tools"],
  },
  {
    id: "route:modules-specialist",
    titleAr: "المختصون (التوجيه والصحة والتربية الخاصة)",
    subtitleAr: "التوجيه الطلابي، التوجيه الصحي، التربية الخاصة، الموهبة، ورياض الأطفال",
    route: "/modules/specialist",
    badgeAr: "المختصون",
    keywords: ["المختصون", "التوجيه الطلابي", "التوجيه الصحي", "التربية الخاصة", "الموهبة", "رياض الأطفال", "specialist"],
  },
  {
    id: "route:modules-leadership",
    titleAr: "القيادة المدرسية والانتظار والمناوبة",
    subtitleAr: "تنظيم جداول الانتظار والمناوبة والإشراف اليومي واللجان",
    route: "/modules/leadership",
    badgeAr: "القيادة",
    keywords: ["القيادة", "الانتظار", "المناوبة", "الإشراف", "وكيل المدرسة", "مدير المدرسة", "leadership"],
  },
  {
    id: "route:modules-diagnostics",
    titleAr: "التشخيص ونافس والاختبارات",
    subtitleAr: "تحليل الدرجات واختبارات نافس والخطط العلاجية والفاقد التعليمي",
    route: "/modules/diagnostics",
    badgeAr: "الأدوات",
    keywords: ["التشخيص", "نافس", "الاختبارات", "تحليل الدرجات", "الفاقد التعليمي", "diagnostics"],
  },
  {
    id: "route:modules-support",
    titleAr: "المختبر ومصادر التعلم والتدريب",
    subtitleAr: "إدارة المختبرات ومصادر التعلم والتدريب والاتصالات الإدارية",
    route: "/modules/support",
    badgeAr: "الأدوات",
    keywords: ["المختبر", "مصادر التعلم", "التدريب", "الاتصالات الإدارية", "support"],
  },
  {
    id: "route:performance-evidence",
    titleAr: "ملف شواهد الأداء الوظيفي (11 معياراً)",
    subtitleAr: "توثيق معايير الأداء الوظيفي وتصدير الملف بصيغ PDF وDOCX وPPTX",
    route: "/performance-evidence",
    badgeAr: "الشواهد",
    keywords: ["الأداء الوظيفي", "شواهد الأداء", "11 معيار", "معايير المعلم"],
  },
  {
    id: "route:portfolio",
    titleAr: "ملف الإنجاز التفاعلي",
    subtitleAr: "بناء ملف الإنجاز المهني ومشاركته برمز QR وكلمة مرور",
    route: "/portfolio",
    badgeAr: "الشواهد",
    keywords: ["ملف الإنجاز", "بورتفوليو", "مشاركة", "portfolio"],
  },
  {
    id: "route:assistant",
    titleAr: "مساعد التقارير الذكي",
    subtitleAr: "توجيه سريع لاختيار وصياغة التقرير أو البطاقة المدرسية المناسبة",
    route: "/assistant",
    badgeAr: "الأدوات",
    keywords: ["مساعد التقارير", "صياغة تقرير", "ذكي", "assistant"],
  },
  {
    id: "route:grade-analysis",
    titleAr: "تحليل الدرجات والنتائج",
    subtitleAr: "إحصائيات درجات الطلاب ومؤشرات التحصيل ورصد التعثر",
    route: "/grade-analysis",
    badgeAr: "الأدوات",
    keywords: ["تحليل الدرجات", "الدرجات", "نتائج الاختبارات", "grade"],
  },
  {
    id: "route:treatment-plans",
    titleAr: "الخطط العلاجية والإثرائية",
    subtitleAr: "إعداد خطط المعالجة للطلاب دون 60% وخطط الإثراء للمتفوقين",
    route: "/treatment-plans",
    badgeAr: "الأدوات",
    keywords: ["خطة علاجية", "الخطط العلاجية", "فاقد تعليمي", "إثرائية", "treatment"],
  },
  {
    id: "route:exams",
    titleAr: "منشئ الاختبارات التفاعلية",
    subtitleAr: "تصميم الاختبارات وجداول المواصفات والروابط الإلكترونية",
    route: "/exams",
    badgeAr: "الأدوات",
    keywords: ["الاختبارات", "اختبار", "أسئلة", "جدول المواصفات", "exams"],
  },
  {
    id: "route:notifications",
    titleAr: "الإشعارات والتنبيهات",
    subtitleAr: "متابعة تنبيهات المراجعات والتكاليف وتحديثات المدرسة",
    route: "/notifications",
    badgeAr: "أدوات مساعدة",
    keywords: ["الإشعارات", "التنبيهات", "notifications"],
  },
  {
    id: "route:account",
    titleAr: "الحساب والمدرسة والهوية البصرية",
    subtitleAr: "إعدادات الحساب والترويسة الرسمية والختم الشفاف والسمة",
    route: "/account",
    badgeAr: "أدوات مساعدة",
    keywords: ["الحساب", "الإعدادات", "الترويسة", "الختم", "الهوية", "account"],
  },
  {
    id: "route:status",
    titleAr: "الحالة والدعم الفني",
    subtitleAr: "حالة خدمات المنصة اللحظية، الإعلانات، وتذاكر الدعم الفني",
    route: "/status",
    badgeAr: "الدعم",
    keywords: ["الحالة", "الدعم", "الدعم الفني", "تذكرة", "تذاكر", "حالة المنصة", "status", "support"],
  },
  {
    id: "route:discovery",
    titleAr: "دليل الأدوار المدرسية الـ 18",
    subtitleAr: "استعراض المسارات والوثائق المخصصة لكل دور في المدرسة",
    route: "/discovery",
    badgeAr: "الأدوات",
    keywords: ["الأدوار", "دليل الأدوار", "18 دور", "discovery"],
  },
  {
    id: "route:super-admin",
    titleAr: "لوحة إدارة المنصة العليا",
    subtitleAr: "أعلام الميزات، الإعلانات العامة، وفرز تذاكر الدعم الفني",
    route: "/super-admin",
    badgeAr: "إدارة المنصة",
    keywords: ["إدارة المنصة", "سوبر أدمن", "أعلام الميزات", "تذاكر الدعم", "super admin"],
    adminOnly: true,
  },
];

interface IndexedSearchEntry {
  readonly item: GlobalSearchResultItem;
  readonly normalizedTitle: string;
  readonly normalizedCode: string;
  readonly normalizedHaystack: string;
  readonly adminOnly?: boolean;
  readonly featuredRank?: number;
}

const SMART_DOMAIN_LABEL_MAP = new Map<string, string>(
  SMART_DOCUMENT_DOMAINS.map(d => [d.id, d.labelAr]),
);

const OFFICIAL_CATEGORY_LABEL_MAP = new Map<string, string>(
  OFFICIAL_FORM_CATEGORIES.map(c => [c.id, c.label]),
);

const INDEXED_ROUTES: readonly IndexedSearchEntry[] = CORE_PLATFORM_ROUTES.map(entry => ({
  item: {
    id: entry.id,
    kind: "route",
    titleAr: entry.titleAr,
    subtitleAr: entry.subtitleAr,
    route: entry.route,
    badgeAr: entry.badgeAr,
  },
  normalizedTitle: normalizeArabicSearchText(entry.titleAr),
  normalizedCode: normalizeArabicSearchText(entry.route.replace(/\//g, " ")),
  normalizedHaystack: normalizeArabicSearchText(
    [entry.titleAr, entry.subtitleAr, entry.badgeAr, entry.route, ...entry.keywords].join(" "),
  ),
  adminOnly: entry.adminOnly,
  featuredRank: entry.featuredRank,
}));

const INDEXED_SMART_DOCS: readonly IndexedSearchEntry[] = SMART_DOCUMENTS_CATALOG_BATCH1.map(
  doc => {
    const domainLabel = SMART_DOMAIN_LABEL_MAP.get(doc.domain) ?? "وثيقة ذكية";
    return {
      item: {
        id: `smart-doc:${doc.code}`,
        kind: "smart_doc",
        titleAr: doc.titleAr,
        subtitleAr: truncateText(`${doc.code} — ${doc.summaryAr}`),
        route: `/forms/${doc.code.toLowerCase()}`,
        badgeAr: `وثيقة ذكية · ${doc.code}`,
      },
      normalizedTitle: normalizeArabicSearchText(doc.titleAr),
      normalizedCode: normalizeArabicSearchText(
        `${doc.code} ${doc.legacyCode ?? ""} ${doc.code.replace(/-/g, "")}`,
      ),
      normalizedHaystack: normalizeArabicSearchText(
        [
          doc.code,
          doc.code.replace(/-/g, ""),
          doc.legacyCode ?? "",
          doc.titleAr,
          doc.summaryAr,
          domainLabel,
          ...doc.tagsAr,
          ...doc.etecIndicators,
          ...doc.moeCriteria,
        ].join(" "),
      ),
    };
  },
);

const INDEXED_OFFICIAL_FORMS: readonly IndexedSearchEntry[] = OFFICIAL_FORMS_CATALOG.map(form => {
  const categoryLabel = OFFICIAL_CATEGORY_LABEL_MAP.get(form.category) ?? "نموذج رسمي";
  const profile = OFFICIAL_FORM_PROFILES[form.code];
  const aliases = profile?.arabicAliases ?? [];
  return {
    item: {
      id: `official-form:${form.slug}`,
      kind: "official_form",
      titleAr: form.title,
      subtitleAr: truncateText(`${form.code} — ${form.description}`),
      route: `/forms/${form.slug}`,
      badgeAr: `نموذج رسمي · ${form.code}`,
    },
    normalizedTitle: normalizeArabicSearchText(form.title),
    normalizedCode: normalizeArabicSearchText(
      `${form.code} ${form.slug} ${form.code.replace(/-/g, "")}`,
    ),
    normalizedHaystack: normalizeArabicSearchText(
      [
        form.code,
        form.code.replace(/-/g, ""),
        form.slug,
        form.title,
        form.description,
        categoryLabel,
        ...aliases,
      ].join(" "),
    ),
  };
});

function scoreSearchMatch(
  entry: Pick<IndexedSearchEntry, "normalizedTitle" | "normalizedCode" | "normalizedHaystack">,
  normalizedQuery: string,
  tokens: readonly string[],
  kindBoost = 0,
): number {
  if (!normalizedQuery || tokens.length === 0) return 0;
  if (!tokens.every(token => entry.normalizedHaystack.includes(token))) {
    return 0;
  }

  let score = 15 + kindBoost;
  if (entry.normalizedTitle === normalizedQuery) {
    score += 120;
  } else if (entry.normalizedTitle.startsWith(normalizedQuery)) {
    score += 80;
  } else if (entry.normalizedTitle.includes(normalizedQuery)) {
    score += 55;
  } else if (tokens.every(token => entry.normalizedTitle.includes(token))) {
    score += 40;
  }

  if (entry.normalizedCode && entry.normalizedCode.includes(normalizedQuery)) {
    score += 90;
  }
  return score;
}

const WORK_STATUS_LABELS_AR: Record<string, string> = {
  draft: "مسودة",
  in_review: "قيد المراجعة",
  approved: "معتمد",
  archived: "مؤرشف",
};

const MAX_WORK_ITEM_SEARCH_RESULTS = 10;

// ─── Bounded In-Memory Fallbacks (Unit Tests Without MySQL) ──────────────────

const MAX_MEMORY_TICKETS = 500;
const MAX_MEMORY_FLAGS = 200;
const MAX_MEMORY_ANNOUNCEMENTS = 200;

let memoryTicketSeq = 1;
let memoryFlagSeq = 1;
let memoryAnnouncementSeq = 1;

const memoryTickets = new Map<number, SupportTicketView>();
const memoryFlags = new Map<string, FeatureFlagView>();
const memoryAnnouncements = new Map<number, SaasAnnouncementView>();

export function resetV8OpsMemoryStoresForTests(): void {
  memoryTickets.clear();
  memoryFlags.clear();
  memoryAnnouncements.clear();
  memoryTicketSeq = 1;
  memoryFlagSeq = 1;
  memoryAnnouncementSeq = 1;
}

function evictOldestMapEntry<K, V>(map: Map<K, V>, maxEntries: number): void {
  while (map.size >= maxEntries) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

// ─── Serialization & Helpers ─────────────────────────────────────────────────

const TICKET_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateSupportTicketNumber(): string {
  const bytes = randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += TICKET_ALPHABET[bytes[i] % TICKET_ALPHABET.length];
  }
  return `SERS-TKT-${suffix}`;
}

function toIsoStringSafe(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function floorNowToSecond(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

function parseDateInput(value: string, fieldLabel: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `صيغة التاريخ غير صالحة في حقل ${fieldLabel}.`,
    });
  }
  return new Date(Math.floor(parsed.getTime() / 1000) * 1000);
}

function serializeTicketRow(row: typeof supportTickets.$inferSelect): SupportTicketView {
  return {
    id: row.id,
    ticketNumber: row.ticketNumber,
    organizationId: row.organizationId ?? null,
    userId: row.userId,
    category: row.category,
    priority: row.priority,
    status: row.status,
    subjectAr: row.subjectAr,
    descriptionAr: row.descriptionAr,
    resolutionAr: row.resolutionAr ?? null,
    assignedAdminUserId: row.assignedAdminUserId ?? null,
    createdAt: toIsoStringSafe(row.createdAt),
    updatedAt: toIsoStringSafe(row.updatedAt),
  };
}

function serializeFlagRow(row: typeof featureFlags.$inferSelect): FeatureFlagView {
  return {
    id: row.id,
    flagKey: row.flagKey,
    descriptionAr: row.descriptionAr,
    enabledGlobally: Boolean(row.enabledGlobally),
    rolloutPercent: row.rolloutPercent,
    targetOrgIds: Array.isArray(row.targetOrgIdsJson) ? row.targetOrgIdsJson : [],
    targetPlans: Array.isArray(row.targetPlansJson) ? row.targetPlansJson : [],
    updatedByUserId: row.updatedByUserId ?? null,
    createdAt: toIsoStringSafe(row.createdAt),
    updatedAt: toIsoStringSafe(row.updatedAt),
  };
}

function serializeAnnouncementRow(
  row: typeof saasAnnouncements.$inferSelect,
): SaasAnnouncementView {
  return {
    id: row.id,
    titleAr: row.titleAr,
    bodyAr: row.bodyAr,
    severity: row.severity,
    targetRoles: Array.isArray(row.targetRolesJson) ? row.targetRolesJson : [],
    startsAt: toIsoStringSafe(row.startsAt),
    endsAt: row.endsAt ? toIsoStringSafe(row.endsAt) : null,
    isActive: Boolean(row.isActive),
    createdAt: toIsoStringSafe(row.createdAt),
    updatedAt: toIsoStringSafe(row.updatedAt),
  };
}

async function resolveExistingUserIdForNullableFk(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number | null | undefined,
): Promise<number | null> {
  if (!userId || userId <= 0) return null;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows.length > 0 ? rows[0].id : null;
}

async function safeRecordOpsAudit(input: {
  actorUserId: number;
  action: string;
  resourceType: string;
  resourceId?: string | number;
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<void> {
  try {
    await createAuditLog({
      actorUserId: input.actorUserId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId === undefined ? null : String(input.resourceId),
      portfolioId: null,
      metadata: input.metadata ?? null,
    });
  } catch {
    // Audit failures must not block operational mutations
  }
}

// ─── 1. Global Arabic-Normalized Search Router (`M-07`) ──────────────────────

export const searchRouter = router({
  global: publicProcedure
    .input(
      z.object({
        query: z.string().max(160).default(""),
        limit: z.number().int().min(1).max(50).optional().default(24),
      }),
    )
    .query(async ({ ctx, input }) => {
      const rawQuery = input.query.trim();
      const normalizedQuery = normalizeArabicSearchText(rawQuery);
      const tokens = normalizedQuery ? normalizedQuery.split(" ").filter(Boolean) : [];
      const limit = input.limit;
      const isAdmin = ctx.user?.role === "admin";

      // 1. Authenticated user's own non-deleted personal work_items (STRICT owner isolation, bounded max 10)
      const matchedWorkItems: Array<{ score: number; item: GlobalSearchResultItem }> = [];
      if (ctx.user && typeof ctx.user.id === "number" && ctx.user.id > 0) {
        const db = await getDb();
        if (db) {
          try {
            const ownRows = await db
              .select({
                id: workItems.id,
                title: workItems.title,
                type: workItems.type,
                status: workItems.status,
              })
              .from(workItems)
              .where(
                and(
                  eq(workItems.ownerType, "personal"),
                  eq(workItems.ownerUserId, ctx.user.id),
                  isNull(workItems.deletedAt),
                ),
              )
              .orderBy(desc(workItems.updatedAt), desc(workItems.id))
              .limit(normalizedQuery ? 100 : MAX_WORK_ITEM_SEARCH_RESULTS);

            for (const row of ownRows) {
              if (matchedWorkItems.length >= MAX_WORK_ITEM_SEARCH_RESULTS) break;
              const typeLabelAr = row.type === "report" ? "تقرير" : "ملف إنجاز";
              const statusLabelAr = WORK_STATUS_LABELS_AR[row.status] ?? "مسودة";
              const item: GlobalSearchResultItem = {
                id: `work:${row.id}`,
                kind: "work_item",
                titleAr: row.title,
                subtitleAr: `${typeLabelAr} · ${statusLabelAr}`,
                route: row.type === "report" ? `/work/${row.id}/report` : `/work/${row.id}`,
                badgeAr: typeLabelAr,
              };

              if (!normalizedQuery) {
                matchedWorkItems.push({ score: 50, item });
                continue;
              }

              const normalizedTitle = normalizeArabicSearchText(row.title);
              const normalizedHaystack = normalizeArabicSearchText(
                `${row.title} ${typeLabelAr} ${statusLabelAr}`,
              );
              const score = scoreSearchMatch(
                { normalizedTitle, normalizedCode: "", normalizedHaystack },
                normalizedQuery,
                tokens,
                35,
              );
              if (score > 0) {
                matchedWorkItems.push({ score, item });
              }
            }
          } catch {
            // Gracefully degrade to catalog + routes if DB query is temporarily unavailable
          }
        }
      }

      // Empty query -> curated quick-start mix (core routes + user's recent work items + top smart docs)
      if (!normalizedQuery) {
        const featuredRoutes = INDEXED_ROUTES.filter(
          entry => (!entry.adminOnly || isAdmin) && entry.featuredRank !== undefined,
        )
          .sort((a, b) => (a.featuredRank ?? 999) - (b.featuredRank ?? 999))
          .map(entry => entry.item);

        const ownWork = matchedWorkItems
          .slice(0, Math.min(5, MAX_WORK_ITEM_SEARCH_RESULTS))
          .map(m => m.item);

        const featuredDocs = INDEXED_SMART_DOCS.slice(0, 6).map(entry => entry.item);
        const featuredForms = INDEXED_OFFICIAL_FORMS.slice(0, 4).map(entry => entry.item);

        const combined: GlobalSearchResultItem[] = [
          ...featuredRoutes,
          ...ownWork,
          ...featuredDocs,
          ...featuredForms,
        ].slice(0, limit);

        return {
          query: rawQuery,
          normalizedQuery,
          items: combined,
          totalCount: combined.length,
        };
      }

      // Non-empty query -> score across all 4 sources with Arabic normalization
      const scored: Array<{ score: number; item: GlobalSearchResultItem }> = [
        ...matchedWorkItems
          .sort((a, b) => b.score - a.score)
          .slice(0, MAX_WORK_ITEM_SEARCH_RESULTS),
      ];

      for (const entry of INDEXED_ROUTES) {
        if (entry.adminOnly && !isAdmin) continue;
        const score = scoreSearchMatch(entry, normalizedQuery, tokens, 20);
        if (score > 0) scored.push({ score, item: entry.item });
      }

      for (const entry of INDEXED_SMART_DOCS) {
        const score = scoreSearchMatch(entry, normalizedQuery, tokens, 10);
        if (score > 0) scored.push({ score, item: entry.item });
      }

      for (const entry of INDEXED_OFFICIAL_FORMS) {
        const score = scoreSearchMatch(entry, normalizedQuery, tokens, 5);
        if (score > 0) scored.push({ score, item: entry.item });
      }

      scored.sort((a, b) => b.score - a.score);
      const items = scored.slice(0, limit).map(entry => entry.item);

      return {
        query: rawQuery,
        normalizedQuery,
        items,
        totalCount: items.length,
      };
    }),
});

// ─── 2. Public Status Health Summary Router (`S-07`) ─────────────────────────

export const statusRouter = router({
  healthSummary: publicProcedure.query(async (): Promise<HealthSummaryResponse> => {
    const checkedAt = new Date().toISOString();
    const apiStartedAt = Date.now();
    const db = await getDb();

    let dbComponent: HealthComponentSummary;
    if (!db) {
      dbComponent = {
        id: "database",
        nameAr: "قاعدة البيانات (وضع الذاكرة المحلي)",
        status: "offline",
      };
    } else {
      const pingStartedAt = Date.now();
      try {
        await db.execute(sql`SELECT 1`);
        const latencyMs = Math.max(0, Date.now() - pingStartedAt);
        dbComponent = {
          id: "database",
          nameAr: "قاعدة البيانات السحابية",
          status: "operational",
          latencyMs,
        };
      } catch {
        const latencyMs = Math.max(0, Date.now() - pingStartedAt);
        dbComponent = {
          id: "database",
          nameAr: "قاعدة البيانات السحابية",
          status: "degraded",
          latencyMs,
        };
      }
    }

    const apiLatencyMs = Math.max(0, Date.now() - apiStartedAt);
    const components: HealthComponentSummary[] = [
      {
        id: "api",
        nameAr: "واجهة البرمجة ومنصة سيرس",
        status: "operational",
        latencyMs: apiLatencyMs,
      },
      dbComponent,
      {
        id: "catalog_engine",
        nameAr: "محرك الوثائق الذكية والنماذج الرسمية",
        status: "operational",
      },
      {
        id: "verification_gateway",
        nameAr: "بوابة التحقق الفوري من الوثائق والشهادات",
        status: "operational",
      },
      {
        id: "export_pipeline",
        nameAr: "محرك التصدير العربي (PDF / DOCX / XLSX / PPTX)",
        status: "operational",
      },
    ];

    const overallStatus: "operational" | "degraded" =
      dbComponent.status === "operational" ? "operational" : "degraded";

    return {
      status: overallStatus,
      version: SERS_PLATFORM_VERSION,
      checkedAt,
      components,
    };
  }),
});

// ─── 3. Support Tickets Router (`S-07` — `support_tickets` Table) ────────────

const createSupportTicketInputSchema = z.object({
  subjectAr: z
    .string()
    .trim()
    .min(4, "يرجى إدخال عنوان واضح للتذكرة (4 أحرف على الأقل)")
    .max(255),
  descriptionAr: z
    .string()
    .trim()
    .min(10, "يرجى توضيح تفاصيل الطلب (10 أحرف على الأقل)")
    .max(4000),
  category: z.enum(SUPPORT_TICKET_CATEGORIES).default("technical"),
  priority: z.enum(SUPPORT_TICKET_PRIORITIES).default("normal"),
  organizationId: z.number().int().positive().optional(),
});

const listMyTicketsInputSchema = z
  .object({
    status: z.enum([...SUPPORT_TICKET_STATUSES, "all"]).optional().default("all"),
    limit: z.number().int().min(1).max(100).optional().default(50),
  })
  .optional();

const adminListTicketsInputSchema = z
  .object({
    status: z.enum([...SUPPORT_TICKET_STATUSES, "all"]).optional().default("all"),
    priority: z.enum([...SUPPORT_TICKET_PRIORITIES, "all"]).optional().default("all"),
    limit: z.number().int().min(1).max(200).optional().default(100),
  })
  .optional();

const adminUpdateTicketStatusInputSchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(SUPPORT_TICKET_STATUSES),
  resolutionAr: z.string().trim().max(4000).optional().nullable(),
  assignedAdminUserId: z.number().int().positive().optional().nullable(),
});

export const supportTicketsRouter = router({
  create: protectedProcedure
    .input(createSupportTicketInputSchema)
    .mutation(async ({ ctx, input }): Promise<SupportTicketView> => {
      const db = await getDb();

      if (!db) {
        evictOldestMapEntry(memoryTickets, MAX_MEMORY_TICKETS);
        let ticketNumber = generateSupportTicketNumber();
        const existingNumbers = new Set(
          Array.from(memoryTickets.values(), t => t.ticketNumber),
        );
        for (let attempt = 0; attempt < 5 && existingNumbers.has(ticketNumber); attempt++) {
          ticketNumber = generateSupportTicketNumber();
        }
        const nowIso = new Date().toISOString();
        const created: SupportTicketView = {
          id: memoryTicketSeq++,
          ticketNumber,
          organizationId: input.organizationId ?? null,
          userId: ctx.user.id,
          category: input.category,
          priority: input.priority,
          status: "open",
          subjectAr: input.subjectAr,
          descriptionAr: input.descriptionAr,
          resolutionAr: null,
          assignedAdminUserId: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        memoryTickets.set(created.id, created);
        return created;
      }

      // If caller links a school organization, verify active membership (or system admin)
      let verifiedOrgId: number | null = null;
      if (input.organizationId !== undefined) {
        if (ctx.user.role === "admin") {
          const orgRows = await db
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.id, input.organizationId))
            .limit(1);
          if (orgRows.length === 0) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "المدرسة المحددة غير موجودة.",
            });
          }
          verifiedOrgId = orgRows[0].id;
        } else {
          const memberRows = await db
            .select({ organizationId: memberships.organizationId })
            .from(memberships)
            .where(
              and(
                eq(memberships.organizationId, input.organizationId),
                eq(memberships.userId, ctx.user.id),
                eq(memberships.status, "active"),
              ),
            )
            .limit(1);
          if (memberRows.length === 0) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "لا تملك صلاحية ربط تذكرة الدعم بهذه المدرسة.",
            });
          }
          verifiedOrgId = memberRows[0].organizationId;
        }
      }

      let insertedId = 0;
      let ticketNumber = generateSupportTicketNumber();
      for (let attempt = 0; attempt < 5; attempt++) {
        ticketNumber = generateSupportTicketNumber();
        try {
          const [result] = await db.insert(supportTickets).values({
            ticketNumber,
            organizationId: verifiedOrgId,
            userId: ctx.user.id,
            category: input.category,
            priority: input.priority,
            status: "open",
            subjectAr: input.subjectAr,
            descriptionAr: input.descriptionAr,
          });
          insertedId = Number(result.insertId);
          break;
        } catch (error) {
          if (isMySqlDuplicateEntryError(error) && attempt < 4) {
            continue;
          }
          throw error;
        }
      }

      const [row] = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.id, insertedId))
        .limit(1);

      if (!row) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تعذّر حفظ تذكرة الدعم الفني، يرجى المحاولة لاحقاً.",
        });
      }

      await safeRecordOpsAudit({
        actorUserId: ctx.user.id,
        action: "support_ticket.created",
        resourceType: "support_ticket",
        resourceId: row.ticketNumber,
        metadata: {
          category: row.category,
          priority: row.priority,
          organizationId: row.organizationId,
        },
      });

      return serializeTicketRow(row);
    }),

  listMine: protectedProcedure
    .input(listMyTicketsInputSchema)
    .query(async ({ ctx, input }) => {
      const statusFilter = input?.status ?? "all";
      const limit = input?.limit ?? 50;
      const db = await getDb();

      if (!db) {
        const filtered = Array.from(memoryTickets.values())
          .filter(
            ticket =>
              ticket.userId === ctx.user.id &&
              (statusFilter === "all" || ticket.status === statusFilter),
          )
          .sort((a, b) => b.id - a.id)
          .slice(0, limit);
        return {
          tickets: filtered,
          totalCount: filtered.length,
        };
      }

      const whereClause =
        statusFilter === "all"
          ? eq(supportTickets.userId, ctx.user.id)
          : and(
              eq(supportTickets.userId, ctx.user.id),
              eq(supportTickets.status, statusFilter),
            );

      const rows = await db
        .select()
        .from(supportTickets)
        .where(whereClause)
        .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id))
        .limit(limit);

      const tickets = rows.map(serializeTicketRow);
      return {
        tickets,
        totalCount: tickets.length,
      };
    }),

  adminList: adminProcedure
    .input(adminListTicketsInputSchema)
    .query(async ({ input }) => {
      const statusFilter = input?.status ?? "all";
      const priorityFilter = input?.priority ?? "all";
      const limit = input?.limit ?? 100;
      const db = await getDb();

      if (!db) {
        const filtered = Array.from(memoryTickets.values())
          .filter(
            ticket =>
              (statusFilter === "all" || ticket.status === statusFilter) &&
              (priorityFilter === "all" || ticket.priority === priorityFilter),
          )
          .sort((a, b) => b.id - a.id)
          .slice(0, limit);
        return {
          tickets: filtered,
          totalCount: filtered.length,
        };
      }

      const conditions = [];
      if (statusFilter !== "all") {
        conditions.push(eq(supportTickets.status, statusFilter));
      }
      if (priorityFilter !== "all") {
        conditions.push(eq(supportTickets.priority, priorityFilter));
      }

      const query = db.select().from(supportTickets);
      const rows = await (conditions.length > 0 ? query.where(and(...conditions)) : query)
        .orderBy(desc(supportTickets.createdAt), desc(supportTickets.id))
        .limit(limit);

      const tickets = rows.map(serializeTicketRow);
      return {
        tickets,
        totalCount: tickets.length,
      };
    }),

  adminUpdateStatus: adminProcedure
    .input(adminUpdateTicketStatusInputSchema)
    .mutation(async ({ ctx, input }): Promise<SupportTicketView> => {
      const db = await getDb();

      if (!db) {
        const existing = memoryTickets.get(input.id);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "لم يتم العثور على تذكرة الدعم المطلوبة.",
          });
        }
        const updated: SupportTicketView = {
          ...existing,
          status: input.status,
          resolutionAr:
            input.resolutionAr !== undefined
              ? input.resolutionAr
              : existing.resolutionAr,
          assignedAdminUserId:
            input.assignedAdminUserId !== undefined
              ? input.assignedAdminUserId
              : existing.assignedAdminUserId ?? ctx.user.id,
          updatedAt: new Date().toISOString(),
        };
        memoryTickets.set(updated.id, updated);
        return updated;
      }

      const [existing] = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.id, input.id))
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "لم يتم العثور على تذكرة الدعم المطلوبة.",
        });
      }

      let assignedAdminUserId = existing.assignedAdminUserId;
      if (input.assignedAdminUserId !== undefined) {
        assignedAdminUserId =
          input.assignedAdminUserId === null
            ? null
            : await resolveExistingUserIdForNullableFk(db, input.assignedAdminUserId);
      } else if (assignedAdminUserId === null) {
        assignedAdminUserId = await resolveExistingUserIdForNullableFk(db, ctx.user.id);
      }

      await db
        .update(supportTickets)
        .set({
          status: input.status,
          resolutionAr:
            input.resolutionAr !== undefined
              ? input.resolutionAr
              : existing.resolutionAr,
          assignedAdminUserId,
        })
        .where(eq(supportTickets.id, input.id));

      const [updated] = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.id, input.id))
        .limit(1);

      if (!updated) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "لم يتم العثور على تذكرة الدعم المطلوبة.",
        });
      }

      await safeRecordOpsAudit({
        actorUserId: ctx.user.id,
        action: "support_ticket.status_updated",
        resourceType: "support_ticket",
        resourceId: updated.ticketNumber,
        metadata: {
          previousStatus: existing.status,
          nextStatus: updated.status,
        },
      });

      return serializeTicketRow(updated);
    }),
});

// ─── 4. Public Announcements Router (`S-01` / `S-07`) ────────────────────────

function isAnnouncementActiveNow(
  item: { isActive: boolean; startsAt: string | Date; endsAt: string | Date | null },
  nowMs: number,
): boolean {
  if (!item.isActive) return false;
  const startsMs =
    item.startsAt instanceof Date ? item.startsAt.getTime() : Date.parse(item.startsAt);
  if (Number.isNaN(startsMs) || startsMs > nowMs) return false;
  if (item.endsAt !== null) {
    const endsMs =
      item.endsAt instanceof Date ? item.endsAt.getTime() : Date.parse(item.endsAt);
    if (!Number.isNaN(endsMs) && endsMs <= nowMs) return false;
  }
  return true;
}

export const announcementsRouter = router({
  active: publicProcedure
    .input(
      z
        .object({
          role: z.string().trim().min(1).max(64).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const now = new Date();
      const nowMs = now.getTime();
      const requestedRole = input?.role?.toLowerCase();
      const db = await getDb();

      const filterByRole = (items: SaasAnnouncementView[]): SaasAnnouncementView[] => {
        if (!requestedRole) return items;
        return items.filter(
          ann =>
            ann.targetRoles.length === 0 ||
            ann.targetRoles.some(r => r.toLowerCase() === requestedRole),
        );
      };

      if (!db) {
        const activeList = filterByRole(
          Array.from(memoryAnnouncements.values())
            .filter(ann => isAnnouncementActiveNow(ann, nowMs))
            .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt) || b.id - a.id),
        ).slice(0, 20);
        return {
          announcements: activeList,
          totalCount: activeList.length,
        };
      }

      const rows = await db
        .select()
        .from(saasAnnouncements)
        .where(
          and(
            eq(saasAnnouncements.isActive, true),
            lte(saasAnnouncements.startsAt, now),
            or(isNull(saasAnnouncements.endsAt), gt(saasAnnouncements.endsAt, now)),
          ),
        )
        .orderBy(desc(saasAnnouncements.startsAt), desc(saasAnnouncements.id))
        .limit(100);

      const announcements = filterByRole(rows.map(serializeAnnouncementRow)).slice(0, 20);
      return {
        announcements,
        totalCount: announcements.length,
      };
    }),
});

// ─── 5. Super Admin Router (`S-01` — Strictly `role === "admin"`) ────────────

const upsertFeatureFlagInputSchema = z.object({
  flagKey: z
    .string()
    .trim()
    .min(2, "مفتاح الميزة يجب أن يتكون من حرفين على الأقل")
    .max(128)
    .regex(
      /^[a-z0-9][a-z0-9._-]*$/i,
      "مفتاح الميزة يقبل الأحرف الإنجليزية والأرقام والنقاط والشرطات فقط",
    ),
  descriptionAr: z.string().trim().min(3).max(1000),
  enabledGlobally: z.boolean().default(false),
  rolloutPercent: z.number().int().min(0).max(100).default(0),
  targetOrgIds: z.array(z.number().int().positive()).max(200).optional().nullable(),
  targetPlans: z.array(z.string().trim().min(1).max(64)).max(20).optional().nullable(),
});

const upsertAnnouncementInputSchema = z.object({
  id: z.number().int().positive().optional(),
  titleAr: z.string().trim().min(3, "عنوان الإعلان مطلوب").max(255),
  bodyAr: z.string().trim().min(5, "نص الإعلان مطلوب").max(4000),
  severity: z.enum(SAAS_ANNOUNCEMENT_SEVERITIES).default("info"),
  targetRoles: z.array(z.string().trim().min(1).max(64)).max(30).optional().nullable(),
  startsAt: z.string().trim().min(8).max(64).optional(),
  endsAt: z.string().trim().min(8).max(64).optional().nullable(),
  isActive: z.boolean().default(true),
});

export const superAdminRouter = router({
  overview: adminProcedure.query(async (): Promise<SuperAdminOverviewResponse> => {
    const now = new Date();
    const nowMs = now.getTime();
    const generatedAt = now.toISOString();
    const db = await getDb();

    if (!db) {
      const ticketsList = Array.from(memoryTickets.values());
      const openTicketsCount = ticketsList.filter(
        t => t.status === "open" || t.status === "in_progress" || t.status === "waiting_user",
      ).length;
      const flagsList = Array.from(memoryFlags.values());
      const activeFeatureFlagsCount = flagsList.filter(
        f => f.enabledGlobally || f.rolloutPercent > 0,
      ).length;
      const annList = Array.from(memoryAnnouncements.values());
      const activeAnnouncementsCount = annList.filter(a =>
        isAnnouncementActiveNow(a, nowMs),
      ).length;

      return {
        usersCount: 0,
        organizationsCount: 0,
        workItemsCount: 0,
        openTicketsCount,
        totalTicketsCount: ticketsList.length,
        activeFeatureFlagsCount,
        totalFeatureFlagsCount: flagsList.length,
        activeAnnouncementsCount,
        totalAnnouncementsCount: annList.length,
        storageMode: "memory",
        generatedAt,
      };
    }

    const [
      [usersRow],
      [orgsRow],
      [worksRow],
      [openTicketsRow],
      [totalTicketsRow],
      [activeFlagsRow],
      [totalFlagsRow],
      [activeAnnRow],
      [totalAnnRow],
    ] = await Promise.all([
      db.select({ count: sql<number>`COUNT(*)` }).from(users),
      db.select({ count: sql<number>`COUNT(*)` }).from(organizations),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(workItems)
        .where(isNull(workItems.deletedAt)),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(supportTickets)
        .where(inArray(supportTickets.status, ["open", "in_progress", "waiting_user"])),
      db.select({ count: sql<number>`COUNT(*)` }).from(supportTickets),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(featureFlags)
        .where(
          or(
            eq(featureFlags.enabledGlobally, true),
            gt(featureFlags.rolloutPercent, 0),
          ),
        ),
      db.select({ count: sql<number>`COUNT(*)` }).from(featureFlags),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(saasAnnouncements)
        .where(
          and(
            eq(saasAnnouncements.isActive, true),
            lte(saasAnnouncements.startsAt, now),
            or(isNull(saasAnnouncements.endsAt), gt(saasAnnouncements.endsAt, now)),
          ),
        ),
      db.select({ count: sql<number>`COUNT(*)` }).from(saasAnnouncements),
    ]);

    return {
      usersCount: Number(usersRow?.count ?? 0),
      organizationsCount: Number(orgsRow?.count ?? 0),
      workItemsCount: Number(worksRow?.count ?? 0),
      openTicketsCount: Number(openTicketsRow?.count ?? 0),
      totalTicketsCount: Number(totalTicketsRow?.count ?? 0),
      activeFeatureFlagsCount: Number(activeFlagsRow?.count ?? 0),
      totalFeatureFlagsCount: Number(totalFlagsRow?.count ?? 0),
      activeAnnouncementsCount: Number(activeAnnRow?.count ?? 0),
      totalAnnouncementsCount: Number(totalAnnRow?.count ?? 0),
      storageMode: "mysql",
      generatedAt,
    };
  }),

  listFeatureFlags: adminProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(200).optional().default(100),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const limit = input?.limit ?? 100;
      const db = await getDb();

      if (!db) {
        const flags = Array.from(memoryFlags.values())
          .sort((a, b) => a.flagKey.localeCompare(b.flagKey))
          .slice(0, limit);
        return {
          flags,
          totalCount: flags.length,
        };
      }

      const rows = await db
        .select()
        .from(featureFlags)
        .orderBy(asc(featureFlags.flagKey))
        .limit(limit);

      const flags = rows.map(serializeFlagRow);
      return {
        flags,
        totalCount: flags.length,
      };
    }),

  upsertFeatureFlag: adminProcedure
    .input(upsertFeatureFlagInputSchema)
    .mutation(async ({ ctx, input }): Promise<FeatureFlagView> => {
      const normalizedKey = input.flagKey.toLowerCase();
      const hasTargetOrgIds = input.targetOrgIds !== undefined;
      const hasTargetPlans = input.targetPlans !== undefined;
      const explicitTargetOrgIds =
        input.targetOrgIds && input.targetOrgIds.length > 0
          ? Array.from(new Set(input.targetOrgIds))
          : [];
      const explicitTargetPlans =
        input.targetPlans && input.targetPlans.length > 0
          ? Array.from(new Set(input.targetPlans))
          : [];
      const db = await getDb();

      if (!db) {
        const existing = memoryFlags.get(normalizedKey);
        if (!existing) {
          evictOldestMapEntry(memoryFlags, MAX_MEMORY_FLAGS);
        }
        const nowIso = new Date().toISOString();
        const saved: FeatureFlagView = {
          id: existing?.id ?? memoryFlagSeq++,
          flagKey: normalizedKey,
          descriptionAr: input.descriptionAr,
          enabledGlobally: input.enabledGlobally,
          rolloutPercent: input.rolloutPercent,
          targetOrgIds: hasTargetOrgIds ? explicitTargetOrgIds : (existing?.targetOrgIds ?? []),
          targetPlans: hasTargetPlans ? explicitTargetPlans : (existing?.targetPlans ?? []),
          updatedByUserId: ctx.user.id,
          createdAt: existing?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        memoryFlags.set(normalizedKey, saved);
        return saved;
      }

      const updatedByUserId = await resolveExistingUserIdForNullableFk(db, ctx.user.id);

      const updateSet: {
        descriptionAr: string;
        enabledGlobally: boolean;
        rolloutPercent: number;
        updatedByUserId: number | null;
        targetOrgIdsJson?: number[] | null;
        targetPlansJson?: string[] | null;
      } = {
        descriptionAr: input.descriptionAr,
        enabledGlobally: input.enabledGlobally,
        rolloutPercent: input.rolloutPercent,
        updatedByUserId,
      };
      if (hasTargetOrgIds) {
        updateSet.targetOrgIdsJson =
          explicitTargetOrgIds.length > 0 ? explicitTargetOrgIds : null;
      }
      if (hasTargetPlans) {
        updateSet.targetPlansJson =
          explicitTargetPlans.length > 0 ? explicitTargetPlans : null;
      }

      await db
        .insert(featureFlags)
        .values({
          flagKey: normalizedKey,
          descriptionAr: input.descriptionAr,
          enabledGlobally: input.enabledGlobally,
          rolloutPercent: input.rolloutPercent,
          targetOrgIdsJson: explicitTargetOrgIds.length > 0 ? explicitTargetOrgIds : null,
          targetPlansJson: explicitTargetPlans.length > 0 ? explicitTargetPlans : null,
          updatedByUserId,
        })
        .onDuplicateKeyUpdate({
          set: updateSet,
        });

      const [row] = await db
        .select()
        .from(featureFlags)
        .where(eq(featureFlags.flagKey, normalizedKey))
        .limit(1);

      if (!row) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تعذّر حفظ علم الميزة.",
        });
      }

      await safeRecordOpsAudit({
        actorUserId: ctx.user.id,
        action: "feature_flag.upserted",
        resourceType: "feature_flag",
        resourceId: row.flagKey,
        metadata: {
          enabledGlobally: row.enabledGlobally,
          rolloutPercent: row.rolloutPercent,
        },
      });

      return serializeFlagRow(row);
    }),

  listAnnouncements: adminProcedure
    .input(
      z
        .object({
          includeInactive: z.boolean().optional().default(true),
          limit: z.number().int().min(1).max(200).optional().default(100),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const includeInactive = input?.includeInactive ?? true;
      const limit = input?.limit ?? 100;
      const db = await getDb();

      if (!db) {
        const list = Array.from(memoryAnnouncements.values())
          .filter(ann => includeInactive || ann.isActive)
          .sort((a, b) => b.id - a.id)
          .slice(0, limit);
        return {
          announcements: list,
          totalCount: list.length,
        };
      }

      const query = db.select().from(saasAnnouncements);
      const rows = await (includeInactive
        ? query
        : query.where(eq(saasAnnouncements.isActive, true)))
        .orderBy(desc(saasAnnouncements.createdAt), desc(saasAnnouncements.id))
        .limit(limit);

      const announcements = rows.map(serializeAnnouncementRow);
      return {
        announcements,
        totalCount: announcements.length,
      };
    }),

  upsertAnnouncement: adminProcedure
    .input(upsertAnnouncementInputSchema)
    .mutation(async ({ ctx, input }): Promise<SaasAnnouncementView> => {
      const startsAtDate = input.startsAt
        ? parseDateInput(input.startsAt, "تاريخ البداية")
        : floorNowToSecond();
      const endsAtDate =
        input.endsAt !== undefined && input.endsAt !== null
          ? parseDateInput(input.endsAt, "تاريخ الانتهاء")
          : null;

      if (input.id === undefined && endsAtDate && endsAtDate.getTime() <= startsAtDate.getTime()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "تاريخ انتهاء الإعلان يجب أن يكون بعد تاريخ بدايته.",
        });
      }

      const hasTargetRoles = input.targetRoles !== undefined;
      const explicitTargetRoles =
        input.targetRoles && input.targetRoles.length > 0
          ? Array.from(new Set(input.targetRoles))
          : [];
      const db = await getDb();

      if (!db) {
        const nowIso = new Date().toISOString();
        if (input.id !== undefined) {
          const existing = memoryAnnouncements.get(input.id);
          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "لم يتم العثور على الإعلان المطلوب.",
            });
          }
          const effectiveStartsAtMs = input.startsAt
            ? startsAtDate.getTime()
            : Date.parse(existing.startsAt);
          const effectiveEndsAtIso =
            input.endsAt === undefined
              ? existing.endsAt
              : endsAtDate
                ? endsAtDate.toISOString()
                : null;
          if (effectiveEndsAtIso && Date.parse(effectiveEndsAtIso) <= effectiveStartsAtMs) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "تاريخ انتهاء الإعلان يجب أن يكون بعد تاريخ بدايته.",
            });
          }
          const updated: SaasAnnouncementView = {
            ...existing,
            titleAr: input.titleAr,
            bodyAr: input.bodyAr,
            severity: input.severity,
            targetRoles: hasTargetRoles ? explicitTargetRoles : existing.targetRoles,
            startsAt: input.startsAt ? startsAtDate.toISOString() : existing.startsAt,
            endsAt: effectiveEndsAtIso,
            isActive: input.isActive,
            updatedAt: nowIso,
          };
          memoryAnnouncements.set(updated.id, updated);
          return updated;
        }

        evictOldestMapEntry(memoryAnnouncements, MAX_MEMORY_ANNOUNCEMENTS);
        const created: SaasAnnouncementView = {
          id: memoryAnnouncementSeq++,
          titleAr: input.titleAr,
          bodyAr: input.bodyAr,
          severity: input.severity,
          targetRoles: explicitTargetRoles,
          startsAt: startsAtDate.toISOString(),
          endsAt: endsAtDate ? endsAtDate.toISOString() : null,
          isActive: input.isActive,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        memoryAnnouncements.set(created.id, created);
        return created;
      }

      if (input.id !== undefined) {
        const [existing] = await db
          .select()
          .from(saasAnnouncements)
          .where(eq(saasAnnouncements.id, input.id))
          .limit(1);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "لم يتم العثور على الإعلان المطلوب.",
          });
        }

        const effectiveStartsAt = input.startsAt ? startsAtDate : existing.startsAt;
        const effectiveEndsAt =
          input.endsAt === undefined ? existing.endsAt : endsAtDate;

        if (
          effectiveEndsAt &&
          effectiveEndsAt.getTime() <= effectiveStartsAt.getTime()
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "تاريخ انتهاء الإعلان يجب أن يكون بعد تاريخ بدايته.",
          });
        }

        const announcementUpdateSet: {
          titleAr: string;
          bodyAr: string;
          severity: SaasAnnouncementSeverity;
          startsAt: Date;
          endsAt: Date | null;
          isActive: boolean;
          targetRolesJson?: string[] | null;
        } = {
          titleAr: input.titleAr,
          bodyAr: input.bodyAr,
          severity: input.severity,
          startsAt: effectiveStartsAt,
          endsAt: effectiveEndsAt,
          isActive: input.isActive,
        };
        if (hasTargetRoles) {
          announcementUpdateSet.targetRolesJson =
            explicitTargetRoles.length > 0 ? explicitTargetRoles : null;
        }

        await db
          .update(saasAnnouncements)
          .set(announcementUpdateSet)
          .where(eq(saasAnnouncements.id, input.id));

        const [updated] = await db
          .select()
          .from(saasAnnouncements)
          .where(eq(saasAnnouncements.id, input.id))
          .limit(1);

        if (!updated) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "لم يتم العثور على الإعلان المطلوب.",
          });
        }

        await safeRecordOpsAudit({
          actorUserId: ctx.user.id,
          action: "saas_announcement.updated",
          resourceType: "saas_announcement",
          resourceId: updated.id,
          metadata: {
            severity: updated.severity,
            isActive: updated.isActive,
          },
        });

        return serializeAnnouncementRow(updated);
      }

      const createdByUserId = await resolveExistingUserIdForNullableFk(db, ctx.user.id);
      const [insertResult] = await db.insert(saasAnnouncements).values({
        titleAr: input.titleAr,
        bodyAr: input.bodyAr,
        severity: input.severity,
        targetRolesJson: explicitTargetRoles.length > 0 ? explicitTargetRoles : null,
        startsAt: startsAtDate,
        endsAt: endsAtDate,
        isActive: input.isActive,
        createdByUserId,
      });

      const insertedId = Number(insertResult.insertId);
      const [created] = await db
        .select()
        .from(saasAnnouncements)
        .where(eq(saasAnnouncements.id, insertedId))
        .limit(1);

      if (!created) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تعذّر حفظ الإعلان العام.",
        });
      }

      await safeRecordOpsAudit({
        actorUserId: ctx.user.id,
        action: "saas_announcement.created",
        resourceType: "saas_announcement",
        resourceId: created.id,
        metadata: {
          severity: created.severity,
          isActive: created.isActive,
        },
      });

      return serializeAnnouncementRow(created);
    }),
});

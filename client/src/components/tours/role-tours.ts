/**
 * SERS v8.0-S5 (M-08) — 30-second role tour definitions.
 *
 * - `ROLE_TOURS`: used inside `/demo` targeting `data-tour="demo-*"` elements.
 * - `WORKSPACE_ROLE_TOURS`: used inside the main signed-in app (`WorkspaceShell`)
 *   targeting real navigation and quick-search landmarks.
 */
import type { TourDefinition, TourStep } from "./tour-engine";

export type TourRole = "teacher" | "principal" | "deputy" | "counselor";

const sharedOpening: TourStep = {
  id: "banner",
  target: "demo-banner",
  titleAr: "نسخة تجريبية آمنة",
  bodyAr: "كل ما تراه بيانات مدرسة وهمية. تعديلاتك مؤقتة وتُحذف تلقائيًا عند انتهاء الجلسة.",
};

const sharedClosing: TourStep = {
  id: "store",
  target: "demo-store-cta",
  titleAr: "جاهز للبدء الفعلي؟",
  bodyAr: "اختر الباقة المناسبة لك أو لمدرستك من المتجر، وابدأ ببياناتك الحقيقية بأمان.",
};

const ROLE_STEPS: Record<TourRole, readonly TourStep[]> = {
  teacher: [
    { id: "kpis", target: "demo-kpis", titleAr: "مؤشرات أدائك", bodyAr: "تابع الشواهد المكتملة ومتوسط نتائج فصلك والطلاب الذين يحتاجون خطة علاجية." },
    { id: "tasks", target: "demo-tasks", titleAr: "مهامك اليومية", bodyAr: "حدّث حالة أي مهمة بضغطة واحدة — جرّبها الآن، فالتغيير مؤقت." },
    { id: "records", target: "demo-records", titleAr: "طلاب فصلك", bodyAr: "نتائج كل طالب ووسم المستوى لتحديد من يحتاج دعمًا إضافيًا." },
  ],
  principal: [
    { id: "kpis", target: "demo-kpis", titleAr: "لوحة مدير المدرسة", bodyAr: "مؤشرات التقويم المدرسي والحضور والتقارير بانتظار اعتمادك في مكان واحد." },
    { id: "records", target: "demo-records", titleAr: "قائمة الاعتماد", bodyAr: "راجع تقارير المعلمين واعتمدها دون تنقل بين الصفحات." },
    { id: "tasks", target: "demo-tasks", titleAr: "أولويات اليوم", bodyAr: "محاضر المجالس وخطة التحسين وزيارات الفصول مرتبة حسب الموعد." },
  ],
  deputy: [
    { id: "kpis", target: "demo-kpis", titleAr: "نبض الحضور اليومي", bodyAr: "الغياب والتأخر وحصص الانتظار لحظة بلحظة." },
    { id: "records", target: "demo-records", titleAr: "سجل الغياب", bodyAr: "حالات اليوم مصنفة: بعذر، بدون عذر، تأخر صباحي." },
    { id: "tasks", target: "demo-tasks", titleAr: "مهام الوكيل", bodyAr: "توزيع الانتظار وإشعارات أولياء الأمور وجداول المراقبة." },
  ],
  counselor: [
    { id: "kpis", target: "demo-kpis", titleAr: "مؤشرات التوجيه", bodyAr: "الحالات المفتوحة والجلسات والمخالفات السلوكية هذا الأسبوع." },
    { id: "records", target: "demo-records", titleAr: "حالات مُعمّاة", bodyAr: "تُعرض الحالات بأرقام لا بأسماء حفاظًا على سرية الطلاب." },
    { id: "notes", target: "demo-notes", titleAr: "ملاحظات سريعة", bodyAr: "دوّن ملاحظة تجريبية — تبقى خلال الجلسة فقط ثم تُحذف." },
  ],
};

function buildRoleTour(role: TourRole): TourDefinition {
  return {
    id: `demo-${role}`,
    titleAr: "جولة تعريفية في ٣٠ ثانية",
    steps: [sharedOpening, ...ROLE_STEPS[role], sharedClosing],
  };
}

export const ROLE_TOURS: Record<TourRole, TourDefinition> = {
  teacher: buildRoleTour("teacher"),
  principal: buildRoleTour("principal"),
  deputy: buildRoleTour("deputy"),
  counselor: buildRoleTour("counselor"),
};

// ─── Signed-In Workspace Role Tours (M-08 in WorkspaceShell) ────────────────

const workspaceSearchStep: TourStep = {
  id: "ws-search",
  target: "workspace-quick-search-trigger",
  selector: '[data-testid="workspace-quick-search-trigger"]',
  titleAr: "بحث فوري في المنصة (Ctrl+K)",
  bodyAr: "ابحث بالعربية عن أي نموذج رسمي أو أداة أو عمل محفوظ وانتقل إليه فورًا من أي صفحة.",
};

const workspaceAccountStep: TourStep = {
  id: "ws-account",
  target: "workspace-utility-account",
  selector: '[data-testid="workspace-utility-account"]',
  titleAr: "الحساب والمدرسة والخصوصية",
  bodyAr: "أدِر هوية مدرستك وأعضاء فريقك وإعدادات الخصوصية وتصدير بياناتك من مكان واحد، ويمكنك إعادة هذه الجولة في أي وقت.",
};

const WORKSPACE_ROLE_STEPS: Record<TourRole, readonly TourStep[]> = {
  teacher: [
    {
      id: "ws-teacher-work",
      target: "workspace-nav-work",
      selector: '[data-testid="workspace-nav-work"]',
      titleAr: "أعمالي وتقاريري",
      bodyAr: "كل تقاريرك وملفاتك التربوية محفوظة ومنظمة في مساحة عمل واحدة قابلة للتصدير الرسمي.",
    },
    {
      id: "ws-teacher-forms",
      target: "workspace-nav-official-forms",
      selector: '[data-testid="workspace-nav-official-forms"]',
      titleAr: "النماذج والسجلات الرسمية",
      bodyAr: "اختر من النماذج الرسمية الجاهزة وصدّرها بترويسة مدرستك بصيغ PDF و Word.",
    },
    {
      id: "ws-teacher-evidence",
      target: "workspace-nav-evidence",
      selector: '[data-testid="workspace-nav-evidence"]',
      titleAr: "شواهد الأداء الوظيفي",
      bodyAr: "اربط شواهدك بمعايير الأداء الوظيفي وتابع نسبة اكتمال ملفك بوضوح.",
    },
  ],
  principal: [
    {
      id: "ws-principal-hub",
      target: "workspace-nav-school-hub",
      selector: '[data-testid="workspace-nav-school-hub"]',
      titleAr: "بوابة مدير المدرسة والتقويم",
      bodyAr: "تابع مؤشرات التقويم المدرسي الذاتي، اللجان والمجالس، وخطط التحسين في لوحة واحدة.",
    },
    {
      id: "ws-principal-reviews",
      target: "workspace-nav-reviews",
      selector: '[data-testid="workspace-nav-reviews"]',
      titleAr: "المراجعات والاعتمادات",
      bodyAr: "راجع تقارير المعلمين وطلبات الاعتماد واعتمدها بضغطة واحدة مع سجل تدقيق محفوظ.",
    },
    {
      id: "ws-principal-forms",
      target: "workspace-nav-official-forms",
      selector: '[data-testid="workspace-nav-official-forms"]',
      titleAr: "القرارات والنماذج الرسمية",
      bodyAr: "أصدر قرارات تشكيل اللجان والمحاضر والخطابات الرسمية بهوية المدرسة المعتمدة.",
    },
  ],
  deputy: [
    {
      id: "ws-deputy-hub",
      target: "workspace-nav-school-hub",
      selector: '[data-testid="workspace-nav-school-hub"]',
      titleAr: "العمليات المدرسية اليومية",
      bodyAr: "تابع اللجان والجداول والتقارير التشغيلية للمدرسة بالتكامل مع مدير المدرسة.",
    },
    {
      id: "ws-deputy-forms",
      target: "workspace-nav-official-forms",
      selector: '[data-testid="workspace-nav-official-forms"]',
      titleAr: "نماذج الوكالة والخطابات",
      bodyAr: "نماذج الحضور والانضباط وحصص الانتظار وإشعارات أولياء الأمور جاهزة للطباعة والتصدير.",
    },
    {
      id: "ws-deputy-work",
      target: "workspace-nav-work",
      selector: '[data-testid="workspace-nav-work"]',
      titleAr: "ملفاتك وتقاريرك",
      bodyAr: "احفظ مسوداتك وتقاريرك الأسبوعية وتابع حالة اعتمادها في أي وقت.",
    },
  ],
  counselor: [
    {
      id: "ws-counselor-forms",
      target: "workspace-nav-official-forms",
      selector: '[data-testid="workspace-nav-official-forms"]',
      titleAr: "نماذج التوجيه الطلابي",
      bodyAr: "سجلات التوجيه والخطط الفردية وخطابات أولياء الأمور جاهزة وفق المعايير المعتمدة.",
    },
    {
      id: "ws-counselor-work",
      target: "workspace-nav-work",
      selector: '[data-testid="workspace-nav-work"]',
      titleAr: "سجلاتي وتقارير البرامج",
      bodyAr: "وثّق برامج التوجيه والمبادرات الطلابية وصدّر تقاريرها الرسمية بسرعة.",
    },
    {
      id: "ws-counselor-evidence",
      target: "workspace-nav-evidence",
      selector: '[data-testid="workspace-nav-evidence"]',
      titleAr: "شواهد الأداء المهني",
      bodyAr: "اربط إنجازاتك الإرشادية بمعايير الأداء الوظيفي لملف جاهز للمراجعة.",
    },
  ],
};

function buildWorkspaceTour(role: TourRole): TourDefinition {
  return {
    id: `workspace-${role}`,
    titleAr: "جولة سريعة في ٣٠ ثانية",
    steps: [workspaceSearchStep, ...WORKSPACE_ROLE_STEPS[role], workspaceAccountStep],
  };
}

export const WORKSPACE_ROLE_TOURS: Record<TourRole, TourDefinition> = {
  teacher: buildWorkspaceTour("teacher"),
  principal: buildWorkspaceTour("principal"),
  deputy: buildWorkspaceTour("deputy"),
  counselor: buildWorkspaceTour("counselor"),
};

/** Maps a signed-in user's Arabic job title (or account role) to a guided tour role. */
export function resolveWorkspaceTourRole(
  jobTitle?: string | null,
  accountRole?: string | null,
): TourRole {
  const title = (jobTitle ?? "").trim();
  if (/مدير|مديرة/.test(title)) return "principal";
  if (/وكيل|وكيلة/.test(title)) return "deputy";
  if (/موجه|موجهة|مرشد|مرشدة/.test(title)) return "counselor";
  if (/معلم|معلمة/.test(title)) return "teacher";
  if (accountRole === "admin") return "principal";
  return "teacher";
}

const AUTO_TOUR_EXCLUDED_PREFIXES = [
  "/demo",
  "/legal",
  "/contact",
  "/faq",
  "/store",
  "/pricing",
  "/school-quote",
  "/login",
  "/register",
  "/reset-password",
  "/output",
  "/verify",
  "/share",
  "/shared-template",
  "/exam",
  "/shared-exam",
  "/online-exam",
  "/admin",
  "/super-admin",
  "/404",
] as const;

/**
 * Returns true on signed-in workspace routes where the 30s tour may auto-open
 * once for a new user. Public, legal, demo, store, quote, and output routes are
 * excluded so the tour never interrupts visitors or exam/verification views.
 */
export function isWorkspaceTourAutoEligibleRoute(pathname: string): boolean {
  const clean = (pathname || "/").split("?")[0]?.split("#")[0]?.replace(/\/+$/, "") || "/";
  for (const prefix of AUTO_TOUR_EXCLUDED_PREFIXES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) return false;
  }
  return true;
}

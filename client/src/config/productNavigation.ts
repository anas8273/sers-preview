export type ProductNavItem = {
  label: string;
  path: string;
  aliases?: string[];
  icon: "home" | "discovery" | "work" | "assistant" | "evidence" | "reviews" | "evaluation" | "store" | "notifications" | "account" | "catalog";
  description: string;
};

export const PRODUCT_NAV_ITEMS: ProductNavItem[] = [
  { label: "الرئيسية", path: "/", icon: "home", description: "تابع عملك والخطوة التالية" },
  { label: "لوحة الأدوار", path: "/discovery", icon: "discovery", description: "ما تحتاج إنجازه حسب دورك وتكليفاتك" },
  { label: "أعمالي", path: "/work", aliases: ["/reports"], icon: "work", description: "التقارير وملفات الإنجاز في مكان واحد" },
  { label: "مساعد التقارير", path: "/assistant", aliases: ["/reports/assistant"], icon: "assistant", description: "مسودة من مدخلاتك أو نموذج المدرسة" },
  { label: "الشواهد والأصول", path: "/evidence", icon: "evidence", description: "ارفع مرة واستخدم في أكثر من عمل" },
  { label: "التقويم والتحسين", path: "/self-evaluation", icon: "evaluation", description: "تقييم المؤشرات ومتابعة إجراءات التحسين" },
  { label: "مكتبة الأدوات", path: "/catalog", icon: "catalog", description: "ابحث في الخدمات الموجودة وصنّف قدرتها" },
  { label: "المراجعات", path: "/reviews", icon: "reviews", description: "طلبات المراجعة والقرارات على نسخ ثابتة" },
  { label: "المتجر", path: "/store", icon: "store", description: "قوالب وحزم قابلة للتطبيق على أعمالك" },
  { label: "الإشعارات", path: "/notifications", icon: "notifications", description: "الأحداث التي تحتاج إجراء منك" },
  { label: "الحساب والمدرسة", path: "/account", icon: "account", description: "الملكية والعضويات والصلاحيات" },
];

export const LEGACY_TOOLS_ENABLED = import.meta.env.VITE_ENABLE_LEGACY_TOOLS === "true";

export function isProductRouteActive(currentPath: string, itemPath: string, aliases: string[] = []) {
  if (itemPath === "/") return currentPath === "/";
  return [itemPath, ...aliases].some((path) => currentPath === path || currentPath.startsWith(`${path}/`));
}

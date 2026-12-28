/*
 * المتجر الرقمي الموحد — SERS v8.0-S5 (المتجر الأخضر/الذهبي)
 * - باقات 2026 السبع من المصدر الوحيد `shared/pricing-plans-2026.ts` عبر `PricingPlansSection`.
 * - الاشتراك محمي بثلاث موافقات إلزامية (الشروط + الاسترداد + الاستثناء الرقمي).
 * - كتالوج المنتجات: فلترة حسب القسم + الوظيفة + البحث، وكل بطاقة تفتح قسمها الحقيقي.
 * - O001: شراء المنتجات المفردة يبقى للعرض فقط حتى نشر مزود الدفع والتسليم؛ الاشتراك يتم عبر الباقات.
 */
import { useState, useMemo } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import {
  ArrowLeft, Search, X, ShoppingBag, Filter, Star,
  FileText, Tag, ExternalLink,
  LayoutGrid, GraduationCap, Building2, HeartHandshake,
  Trophy, Baby, Accessibility, ShieldCheck
} from "lucide-react";
import { PricingPlansSection } from "@/components/store/PricingPlansSection";
import {
  sections, getStoreCategories, USER_ROLES,
  type Section, type Service, type UserRole
} from "@/lib/data";

// Gather all store items from all sections
function getAllStoreItems(): { section: Section; service: Service }[] {
  const results: { section: Section; service: Service }[] = [];
  for (const section of sections) {
    for (const service of section.services) {
      if (service.mode === "store" || service.mode === "both") {
        results.push({ section, service });
      }
    }
  }
  return results;
}

// Get unique categories from all store items
function getAllCategories(): string[] {
  const cats = new Set<string>();
  for (const section of sections) {
    for (const service of section.services) {
      if ((service.mode === "store" || service.mode === "both") && service.category) {
        cats.add(service.category);
      }
    }
    // Also add section title as category for section-level store items
    if (section.hasStore) {
      cats.add(section.title);
    }
  }
  return Array.from(cats);
}

// Role icon map
const roleIconMap: Record<string, React.ComponentType<any>> = {
  LayoutGrid, GraduationCap, Building2, HeartHandshake, Trophy, Baby, Accessibility,
};

export default function Store() {
  const [, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedRole, setSelectedRole] = useState<UserRole>("all");
  const [sortBy, setSortBy] = useState<"default" | "price-low" | "price-high" | "free-first">("default");

  const commerceStatusQuery = trpc.domain.commerce.status.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const commerceProductsQuery = trpc.domain.commerce.listProducts.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const myEntitlementsQuery = trpc.domain.commerce.myEntitlements.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });

  const storeError =
    commerceStatusQuery.error ??
    commerceProductsQuery.error ??
    myEntitlementsQuery.error;

  const retryFailedStoreQueries = () => {
    if (commerceStatusQuery.error) void commerceStatusQuery.refetch();
    if (commerceProductsQuery.error) void commerceProductsQuery.refetch();
    if (myEntitlementsQuery.error) void myEntitlementsQuery.refetch();
  };

  const allItems = useMemo(() => getAllStoreItems(), []);

  // Get section-based categories
  const sectionCategories = useMemo(() => {
    const cats: { id: string; label: string; count: number }[] = [];
    for (const section of sections) {
      const storeItems = section.services.filter((s) => s.mode === "store" || s.mode === "both");
      if (storeItems.length > 0) {
        cats.push({ id: section.id, label: section.title, count: storeItems.length });
      }
    }
    return cats;
  }, []);

  // Sub-categories from section 11 (digital store)
  const subCategories = useMemo(() => getStoreCategories(), []);

  const filteredItems = useMemo(() => {
    let items = [...allItems];

    // Filter by category (section-based)
    if (selectedCategory !== "all") {
      items = items.filter(({ section, service }) => {
        if (selectedCategory.startsWith("sub:")) {
          return service.category === selectedCategory.replace("sub:", "");
        }
        return section.id === selectedCategory;
      });
    }

    // Filter by role
    if (selectedRole !== "all") {
      items = items.filter(({ service }) => {
        if (!service.roles || service.roles.includes("all")) return true;
        return service.roles.includes(selectedRole);
      });
    }

    // Filter by search
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      items = items.filter(({ section, service }) =>
        service.title.toLowerCase().includes(q) ||
        service.description.toLowerCase().includes(q) ||
        section.title.toLowerCase().includes(q) ||
        (service.category && service.category.toLowerCase().includes(q))
      );
    }

    // Sort
    if (sortBy === "price-low") items.sort((a, b) => a.service.price - b.service.price);
    else if (sortBy === "price-high") items.sort((a, b) => b.service.price - a.service.price);
    else if (sortBy === "free-first") items.sort((a, b) => (a.service.price === 0 ? -1 : 1) - (b.service.price === 0 ? -1 : 1));

    return items;
  }, [allItems, selectedCategory, selectedRole, searchQuery, sortBy]);

  const totalFree = allItems.filter(({ service }) => service.price === 0).length;
  const totalPaid = allItems.filter(({ service }) => service.price > 0).length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      {/* Header */}
      <div className="w-full bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0E5F57]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
          <button type="button" onClick={() => navigate("/")} className="flex min-h-11 items-center gap-2 text-white/70 hover:text-white mb-4 transition-colors">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span className="text-sm">العودة للرئيسية</span>
          </button>
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl border border-[#D4AF37]/40 bg-white/10 backdrop-blur-sm flex items-center justify-center">
              <ShoppingBag className="w-8 h-8 text-[#D4AF37]" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                متجر سيرس
              </h1>
              <p className="text-white/80 text-sm mt-1">
                باقات الاشتراك 2026 · {allItems.length} منتج رقمي تعليمي · {totalFree} مجاني · {totalPaid} مدفوع
              </p>
            </div>
          </div>
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {isAuthenticated && (
          <section aria-label="حالة المتجر والصلاحيات" className="mb-6 rounded-2xl border border-[#B7CEB8] bg-white p-4 text-xs leading-6 text-[#0C1F1D]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-bold text-[#063330]">
                <ShieldCheck className="h-4 w-4 text-[#735208]" aria-hidden="true" />
                اشتراكاتي وصلاحياتي
              </p>
              {commerceStatusQuery.data && (
                <span className="rounded-full border border-[#D4AF37]/50 bg-[#FFFBEB] px-2.5 py-1 text-[11px] font-bold text-[#3F2E05]">
                  {commerceStatusQuery.data.sandboxEnabled ? "وضع الاختبار المعزول" : "الدفع الإلكتروني يُفتح قريباً"}
                </span>
              )}
            </div>
            {storeError && (
              <div role="alert" className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <p className="font-bold">تعذر تحميل بيانات المتجر والصلاحيات: {storeError.message}</p>
                <button
                  type="button"
                  onClick={retryFailedStoreQueries}
                  className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-900 hover:bg-red-100"
                >
                  إعادة المحاولة
                </button>
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-[#2D4541]">
              {commerceProductsQuery.data !== undefined && !commerceProductsQuery.error && (
                <span>المنتجات المسجلة في الخادم: <strong>{commerceProductsQuery.data.length}</strong></span>
              )}
              {myEntitlementsQuery.data !== undefined && !myEntitlementsQuery.error && (
                <span>صلاحياتي النشطة: <strong>{myEntitlementsQuery.data.length}</strong></span>
              )}
            </div>
            {(myEntitlementsQuery.data?.length ?? 0) > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {myEntitlementsQuery.data?.map(item => (
                  <li key={item.id} className="rounded-lg border border-[#B7CEB8] bg-[#F6F9F4] px-2.5 py-1 text-[11px] font-semibold">
                    {item.productName} ({item.productType})
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <div className="mb-8">
          <PricingPlansSection basePath="/store" />
        </div>

        <h2 className="mb-4 text-lg font-black text-[#063330]" style={{ fontFamily: "'Tajawal', sans-serif" }}>
          كتالوج المنتجات الرقمية
        </h2>
        <p className="-mt-2 mb-4 text-xs text-[#2D4541]">
          كتالوج للعرض فقط حالياً؛ شراء المنتجات المفردة غير منشور بعد، والوصول إليها يتم عبر الأقسام أو الباقات أعلاه.
        </p>

        {/* Search + Sort */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="ابحث في المنتجات..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-white border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20 focus:border-[#0B4F4A] transition-all"
            />
            {searchQuery && (
              <button type="button" aria-label="مسح البحث" onClick={() => setSearchQuery("")} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="px-4 py-2.5 rounded-xl bg-white border border-gray-200 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
          >
            <option value="default">الترتيب الافتراضي</option>
            <option value="free-first">المجاني أولاً</option>
            <option value="price-low">الأقل سعراً</option>
            <option value="price-high">الأعلى سعراً</option>
          </select>
        </div>

        <div className="flex flex-col lg:flex-row gap-6">
          {/* Sidebar Filters */}
          <div className="lg:w-64 shrink-0">
            {/* Category filter */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
              <h3 className="font-bold text-gray-800 text-sm mb-3 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                <Tag className="w-4 h-4 text-[#735208]" />
                الأقسام
              </h3>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className={`w-full text-right px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                    selectedCategory === "all" ? "bg-[#0B4F4A]/10 text-[#063330]" : "text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  الكل ({allItems.length})
                </button>
                {sectionCategories.map((cat) => (
                  <button
                    type="button"
                    key={cat.id}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`w-full text-right px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                      selectedCategory === cat.id ? "bg-[#0B4F4A]/10 text-[#063330]" : "text-gray-600 hover:bg-gray-50"
                    }`}
                  >
                    {cat.label} ({cat.count})
                  </button>
                ))}
              </div>
            </div>

            {/* Sub-categories for digital store */}
            {subCategories.length > 0 && (
              <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
                <h3 className="font-bold text-gray-800 text-sm mb-3 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                  <FileText className="w-4 h-4 text-[#735208]" />
                  فئات المتجر الرقمي
                </h3>
                <div className="space-y-1">
                  {subCategories.map((cat) => (
                    <button
                      type="button"
                      key={cat}
                      onClick={() => setSelectedCategory(`sub:${cat}`)}
                      className={`w-full text-right px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                        selectedCategory === `sub:${cat}` ? "bg-[#0B4F4A]/10 text-[#063330]" : "text-gray-600 hover:bg-gray-50"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Role filter */}
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <h3 className="font-bold text-gray-800 text-sm mb-3 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                <Filter className="w-4 h-4 text-[#735208]" />
                الوظيفة
              </h3>
              <div className="space-y-1">
                {USER_ROLES.map((role) => {
                  const Icon = roleIconMap[role.icon] || LayoutGrid;
                  return (
                    <button
                      type="button"
                      key={role.id}
                      onClick={() => setSelectedRole(role.id)}
                      className={`w-full text-right px-3 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-2 ${
                        selectedRole === role.id ? "bg-[#0B4F4A]/10 text-[#063330]" : "text-gray-600 hover:bg-gray-50"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {role.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Products Grid */}
          <div className="flex-1">
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm text-gray-500">{filteredItems.length} منتج</p>
              {(selectedCategory !== "all" || selectedRole !== "all" || searchQuery) && (
                <button
                  type="button"
                  onClick={() => { setSelectedCategory("all"); setSelectedRole("all"); setSearchQuery(""); }}
                  className="text-xs text-[#735208] hover:text-[#063330] font-medium"
                >
                  إزالة الفلاتر
                </button>
              )}
            </div>

            {filteredItems.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-2xl border border-gray-100">
                <ShoppingBag className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                <p className="text-gray-500 font-medium">لا توجد منتجات مطابقة</p>
                <p className="text-sm text-gray-400 mt-1">جرّب تغيير الفلاتر أو كلمات البحث</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                <>
                  {filteredItems.map(({ section, service }) => (
                    <div
                      key={service.id}
                      className="bg-white rounded-xl border border-gray-100 overflow-hidden transition-all group"
                    >
                      {/* Color bar */}
                      <div className="h-1.5" style={{ backgroundColor: section.color }} />

                      <div className="p-4">
                        {/* Section badge */}
                        <div className="flex items-center justify-between mb-2">
                          <span
                            className="text-[9px] font-bold px-2 py-0.5 rounded-full text-white"
                            style={{ backgroundColor: section.color }}
                          >
                            {section.title}
                          </span>
                          {service.category && (
                            <span className="text-[9px] text-gray-400 bg-gray-50 px-2 py-0.5 rounded-full">
                              {service.category}
                            </span>
                          )}
                        </div>

                        {/* Title + desc */}
                        <h3 className="font-bold text-gray-800 text-sm mb-1 group-hover:text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                          {service.title}
                        </h3>
                        <p className="text-xs text-gray-500 leading-relaxed line-clamp-2 mb-3">{service.description}</p>

                        {/* Format tags */}
                        {service.format && service.format.length > 0 && (
                          <div className="flex items-center gap-1 mb-3">
                            {service.format.map((fmt) => (
                              <span key={fmt} className="text-[9px] font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 uppercase">
                                {fmt}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Price + CTA */}
                        <div className="flex items-center justify-between pt-3 border-t border-gray-50">
                          {service.price > 0 ? (
                            <span className="inline-flex items-center gap-1 text-sm font-black text-[#063330]">
                              {service.price} ر.س
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-sm font-black text-[#0B4F4A]">
                              <Star className="w-3.5 h-3.5" /> مجاني
                            </span>
                          )}
                          {section.comingSoon ? (
                            <span className="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-bold bg-[#F6F9F4] text-[#2D4541]">
                              القسم قيد الإعداد
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigate(section.route ?? `/section/${section.slug}`)}
                              aria-label={`فتح قسم ${section.title} لاستخدام ${service.title}`}
                              className="inline-flex min-h-9 items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#063330] text-white hover:bg-[#0B4F4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
                            >
                              <ExternalLink className="w-3 h-3" aria-hidden="true" /> فتح القسم
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

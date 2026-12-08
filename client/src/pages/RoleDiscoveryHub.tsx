import { useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import RoleDiscoveryHubPanel from "@/components/RoleDiscoveryHubPanel";

export default function RoleDiscoveryHub() {
  const [location] = useLocation();

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          <header className="mr-12 lg:mr-0">
            <p className="text-xs font-bold text-teal-700">مساحة الاكتشاف حسب الدور</p>
            <h1
              className="mt-1 text-2xl font-black text-slate-950 sm:text-3xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              لوحة اكتشاف الأعمال والأدوار
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              استعرض مهامك المرتبطة بوظيفتك الأساسية وتكليفاتك المؤقتة واللجان المشتركة ومناسبات التقويم.
            </p>
          </header>

          <RoleDiscoveryHubPanel />
        </div>
      </main>
    </div>
  );
}

import React, { useEffect, useState } from "react";
import { Command } from "cmdk";
import { useLocation } from "wouter";
import {
  Search, Sparkles, FileText, Award, ShieldCheck, Building2, ClipboardCheck,
  HeartHandshake, Wrench, FolderCheck, BookOpen, LogIn, UserPlus,
} from "lucide-react";

const QUICK_ITEMS = [
  { group: "الأدوات الذكية", label: "استوديو المعلم الذكي (تحضير، أوراق عمل، PPTX، صوت)", path: "/studio", icon: Sparkles },
  { group: "الأدوات الذكية", label: "مركز إدارة المدرسة التنفيذي (التعاميم، اللجان الـ 12، الاستئذان)", path: "/school-hub", icon: Building2 },
  { group: "الأدوات الذكية", label: "مساعد التقارير الذكي", path: "/assistant", icon: FileText },
  { group: "الأدوات الذكية", label: "التقويم الذاتي ورفع PDF التقويم الخارجي (4 خطط)", path: "/self-evaluation", icon: ShieldCheck },
  { group: "الأعمال والشواهد", label: "أعمالي وسحابة النسخ الرسمية", path: "/work", icon: FolderCheck },
  { group: "الأعمال والشواهد", label: "مكتبة الشواهد وبطاقة الأداء", path: "/evidence", icon: Award },
  { group: "الأعمال والشواهد", label: "ملف الإنجاز التفاعلي (QR + PIN)", path: "/portfolio", icon: BookOpen },
  { group: "وحدات الأدوار الـ 14", label: "القيادة المدرسية وجداول الانتظار والمناوبة", path: "/modules/leadership", icon: Building2 },
  { group: "وحدات الأدوار الـ 14", label: "التشخيص ونافس والاختبارات والشهادات", path: "/modules/diagnostics", icon: ClipboardCheck },
  { group: "وحدات الأدوار الـ 14", label: "التوجيه الطلابي والتربية الخاصة والطفولة والموهبة", path: "/modules/specialist", icon: HeartHandshake },
  { group: "وحدات الأدوار الـ 14", label: "المختبر ومصادر التعلم والتدريب والاتصالات الإدارية", path: "/modules/support", icon: Wrench },
  { group: "الحساب والوصول", label: "تسجيل الدخول المستقل", path: "/login", icon: LogIn },
  { group: "الحساب والوصول", label: "إنشاء حساب جديد مجاناً", path: "/register", icon: UserPlus },
];

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(prev => !prev);
      }
      if (e.key === "Escape") setOpen(false);
    };
    const onCustomOpen = () => setOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("sers:open-command-palette", onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("sers:open-command-palette", onCustomOpen);
    };
  }, []);

  if (!open) return null;

  return (
    <div dir="rtl" className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-20 backdrop-blur-xs" onClick={() => setOpen(false)}>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <Command label="بحث سريع في منصة سيرس">
          <div className="flex items-center border-b border-slate-200 px-4">
            <Search className="ml-2 h-4 w-4 text-slate-400" />
            <Command.Input
              autoFocus
              placeholder="ابحث عن أداة، دور وظيفي، تحضير درس، أو خطة... (Esc للإغلاق)"
              className="h-12 w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
            />
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="py-6 text-center text-sm text-slate-500">لا توجد نتائج مطابقة</Command.Empty>
            {["الأدوات الذكية", "الأعمال والشواهد", "وحدات الأدوار الـ 14", "الحساب والوصول"].map(group => (
              <Command.Group key={group} heading={group} className="px-2 py-1.5 text-xs font-bold text-slate-500">
                {QUICK_ITEMS.filter(item => item.group === group).map(item => {
                  const Icon = item.icon;
                  return (
                    <Command.Item
                      key={item.path}
                      value={`${item.label} ${item.group}`}
                      onSelect={() => { setOpen(false); navigate(item.path); }}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-800 aria-selected:bg-teal-50 aria-selected:text-teal-900"
                    >
                      <Icon className="h-4 w-4 text-teal-700" />
                      <span>{item.label}</span>
                    </Command.Item>
                  );
                })}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}

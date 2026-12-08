import React, { useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUserStore } from "@/stores/userStore";
import { CheckCircle2, GraduationCap, Building2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const SAUDI_SCHOOL_ROLES = [
  { id: "teacher", label: "معلم / معلمة" },
  { id: "principal", label: "مدير / مديرة مدرسة" },
  { id: "vice_principal", label: "وكيل / وكيلة مدرسة" },
  { id: "counselor", label: "موجّه / موجّهة طلابية" },
  { id: "activity_leader", label: "رائد / رائدة نشاط" },
  { id: "health_counselor", label: "موجّه / موجّهة صحية" },
  { id: "lab_tech", label: "محضّر / محضّرة مختبر" },
  { id: "lrc_specialist", label: "أمين / أمينة مصادر التعلم" },
  { id: "kindergarten", label: "معلمة رياض أطفال" },
  { id: "sped_teacher", label: "معلم / معلمة تربية خاصة" },
  { id: "gifted_coord", label: "منسق / منسقة الموهوبين" },
  { id: "trainer", label: "مدرب / مدربة تطوير مهني" },
  { id: "admin_staff", label: "كادر إداري / مساند" },
  { id: "supervisor", label: "مشرف / مشرفة دعم التميز" },
] as const;

const ONBOARDING_DISMISSED_KEY = "sers_onboarding_completed_v1";
const FRESH_REGISTRATION_KEY = "sers_fresh_registration_v1";

export default function RoleOnboardingModal() {
  const { isAuthenticated, user } = useAuth();
  const profile = useUserStore(s => s.profile);
  const personalInfo = useUserStore(s => s.personalInfo);
  const setProfile = useUserStore(s => s.setProfile);
  const setPersonalInfo = useUserStore(s => s.setPersonalInfo);

  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(ONBOARDING_DISMISSED_KEY) === "1"; } catch { return true; }
  });
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedRole, setSelectedRole] = useState(profile.jobTitle || "معلم / معلمة");
  const [schoolName, setSchoolName] = useState("");
  const [directorate, setDirectorate] = useState("");

  const isFreshRegistration = (() => {
    try { return sessionStorage.getItem(FRESH_REGISTRATION_KEY) === "1"; } catch { return false; }
  })();

  if (!isAuthenticated || !user || dismissed || !isFreshRegistration || Boolean(profile.jobTitle)) {
    return null;
  }

  const finish = () => {
    setProfile({
      fullName: profile.fullName || user.name || "",
      jobTitle: selectedRole,
    });
    if (schoolName.trim() || directorate.trim()) {
      const header = [
        "المملكة العربية السعودية",
        "وزارة التعليم",
        directorate.trim() || "الإدارة العامة للتعليم",
        schoolName.trim() || "المدرسة",
      ].join("\n");
      setPersonalInfo({
        department: header,
        preparer: personalInfo.preparer || profile.fullName || user.name || "",
      });
    }
    try {
      sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
      sessionStorage.removeItem(FRESH_REGISTRATION_KEY);
    } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-700 text-white">
              {step === 1 ? <GraduationCap className="h-5 w-5" /> : <Building2 className="h-5 w-5" />}
            </span>
            <div>
              <p className="text-[11px] font-bold text-teal-700">الخطوة {step} من 2 — تهيئة مساحتك</p>
              <h2 className="text-base font-black text-slate-950">
                {step === 1 ? "اختر مسمّاك الوظيفي في المدرسة" : "بيانات المدرسة والترويسة الرسمية"}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { try { sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1"); } catch {} setDismissed(true); }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="تخطي الآن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 1 ? (
          <>
            <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto py-1">
              {SAUDI_SCHOOL_ROLES.map(r => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRole(r.label)}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-right text-xs font-bold transition ${
                    selectedRole === r.label
                      ? "border-teal-600 bg-teal-50 text-teal-900"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span>{r.label}</span>
                  {selectedRole === r.label && <CheckCircle2 className="h-4 w-4 text-teal-700 shrink-0" />}
                </button>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => setStep(2)}>التالي: بيانات المدرسة</Button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">اسم المدرسة</label>
              <input value={schoolName} onChange={e => setSchoolName(e.target.value)} placeholder="مثال: ابتدائية الملك عبدالعزيز" className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">الإدارة العامة للتعليم</label>
              <input value={directorate} onChange={e => setDirectorate(e.target.value)} placeholder="مثال: الإدارة العامة للتعليم بمنطقة الرياض" className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm" />
            </div>
            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(1)}>السابق</Button>
              <Button onClick={finish}>حفظ وبدء العمل</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

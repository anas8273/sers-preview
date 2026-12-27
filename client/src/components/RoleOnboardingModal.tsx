import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUserStore } from "@/stores/userStore";
import { CheckCircle2, GraduationCap, Building2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ONBOARDING_ROLE_CATALOG,
  resolveRoleEvaluationBinding,
  type OnboardingRoleId,
  type RoleEvaluationBinding,
} from "@shared/role-pack-registry";

export const SAUDI_SCHOOL_ROLES = ONBOARDING_ROLE_CATALOG;

const ONBOARDING_DISMISSED_KEY = "sers_onboarding_completed_v1";
const FRESH_REGISTRATION_KEY = "sers_fresh_registration_v1";
export const ONBOARDING_ROLE_BINDING_KEY = "sers_onboarding_role_binding_v1";

/**
 * A03: Resolves an onboarding role selection strictly via canonical stable IDs
 * (never array indices) into its RolePackId, official MoE model or `guidance_only` flag.
 */
export function resolveOnboardingRoleSelection(
  roleId: OnboardingRoleId | string,
): {
  entry: (typeof ONBOARDING_ROLE_CATALOG)[number];
  binding: RoleEvaluationBinding;
} {
  const entry =
    ONBOARDING_ROLE_CATALOG.find(item => item.id === roleId || item.label === roleId) ??
    ONBOARDING_ROLE_CATALOG[0]!;
  const binding =
    resolveRoleEvaluationBinding(entry.id) ??
    resolveRoleEvaluationBinding("teacher")!;
  return { entry, binding };
}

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
  const [selectedRoleId, setSelectedRoleId] = useState<OnboardingRoleId>(() => {
    const matched = ONBOARDING_ROLE_CATALOG.find(
      r => r.label === profile.jobTitle || r.id === profile.jobTitle,
    );
    return matched?.id ?? "teacher";
  });
  const [schoolName, setSchoolName] = useState("");
  const [directorate, setDirectorate] = useState("");
  const dialogCardRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const isFreshRegistration = (() => {
    try { return sessionStorage.getItem(FRESH_REGISTRATION_KEY) === "1"; } catch { return false; }
  })();

  const dismissModal = () => {
    try { sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1"); } catch { /* ignore */ }
    setDismissed(true);
    previousFocusRef.current?.focus();
  };

  const isModalVisible = isAuthenticated && Boolean(user) && !dismissed && isFreshRegistration && !profile.jobTitle;

  useEffect(() => {
    if (!isModalVisible) {
      return;
    }
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const card = dialogCardRef.current;
    const firstFocusable = card?.querySelector<HTMLElement>(focusableSelector);
    firstFocusable?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissModal();
        return;
      }
      if (event.key === "Tab" && card) {
        const focusables = Array.from(card.querySelectorAll<HTMLElement>(focusableSelector)).filter(
          el => el.offsetParent !== null,
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isModalVisible, step]);

  if (!isModalVisible || !user) {
    return null;
  }

  const { entry: selectedEntry, binding: selectedBinding } =
    resolveOnboardingRoleSelection(selectedRoleId);

  const finish = () => {
    setProfile({
      fullName: profile.fullName || user.name || "",
      jobTitle: selectedEntry.label,
    });
    const headerPatch =
      schoolName.trim() || directorate.trim()
        ? {
            department: [
              "المملكة العربية السعودية",
              "وزارة التعليم",
              directorate.trim() || "الإدارة العامة للتعليم",
              schoolName.trim() || "المدرسة",
            ].join("\n"),
          }
        : {};
    setPersonalInfo({
      ...headerPatch,
      roleKey: selectedBinding.educatorRoleKey,
      preparer: personalInfo.preparer || profile.fullName || user.name || "",
    });
    try {
      sessionStorage.setItem(
        ONBOARDING_ROLE_BINDING_KEY,
        JSON.stringify({
          onboardingRoleId: selectedEntry.id,
          canonicalRolePackId: selectedBinding.canonicalRolePackId,
          evidenceJobId: selectedBinding.evidenceJobId,
          assignedModelKey: selectedBinding.assignedModelKey,
          validationStatus: selectedBinding.validationStatus,
          officialScoringEnabled: selectedBinding.officialScoringEnabled,
        }),
      );
      sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
      sessionStorage.removeItem(FRESH_REGISTRATION_KEY);
    } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="role-onboarding-title"
      data-testid="role-onboarding-modal"
      className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-slate-950/55 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        ref={dialogCardRef}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 shadow-2xl"
      >
        <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-700 text-white">
              {step === 1 ? <GraduationCap className="h-5 w-5" /> : <Building2 className="h-5 w-5" />}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-teal-700">الخطوة {step} من 2 — تهيئة مساحتك</p>
              <h2 id="role-onboarding-title" className="truncate text-sm sm:text-base font-black text-slate-950">
                {step === 1 ? "اختر مسمّاك الوظيفي في المدرسة" : "بيانات المدرسة والترويسة الرسمية"}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissModal}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            aria-label="تخطي الآن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {step === 1 ? (
          <>
            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pl-1 pb-2">
              <div className="grid grid-cols-2 gap-2 py-1 sm:grid-cols-3">
                {SAUDI_SCHOOL_ROLES.map(r => {
                  const selected = selectedRoleId === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRoleId(r.id)}
                      className={`flex min-h-11 flex-col items-start gap-1 rounded-xl border px-3 py-2 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selected
                          ? "border-teal-600 bg-teal-50 text-teal-900"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1 text-xs font-bold">
                        <span className="min-w-0 break-words">{r.label}</span>
                        {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" />}
                      </div>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          r.validationStatus === "verified_official"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {r.badgeAr}
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedBinding.validationStatus === "guidance_only" && selectedBinding.guidanceOnlyReasonAr && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-5 text-amber-900">
                  {selectedBinding.guidanceOnlyReasonAr}
                </p>
              )}
            </div>
            <div className="mt-2 flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-white pt-3">
              <span className="text-[11px] font-medium text-slate-500">مرّر لعرض جميع الأدوار</span>
              <Button
                type="button"
                data-testid="role-onboarding-next"
                className="min-h-11 px-5"
                onClick={() => setStep(2)}
              >
                التالي: بيانات المدرسة
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-1">
              <div>
                <label htmlFor="onboarding-school-name" className="mb-1 block text-xs font-bold text-slate-700">اسم المدرسة</label>
                <input
                  id="onboarding-school-name"
                  value={schoolName}
                  onChange={e => setSchoolName(e.target.value)}
                  placeholder="مثال: ابتدائية الملك عبدالعزيز"
                  className="min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="onboarding-directorate" className="mb-1 block text-xs font-bold text-slate-700">الإدارة العامة للتعليم</label>
                <input
                  id="onboarding-directorate"
                  value={directorate}
                  onChange={e => setDirectorate(e.target.value)}
                  placeholder="مثال: الإدارة العامة للتعليم بمنطقة الرياض"
                  className="min-h-11 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>
            <div className="mt-3 flex shrink-0 justify-between gap-2 border-t border-slate-100 bg-white pt-3">
              <Button type="button" variant="outline" className="min-h-11 px-4" onClick={() => setStep(1)}>
                السابق
              </Button>
              <Button
                type="button"
                data-testid="role-onboarding-finish"
                className="min-h-11 px-5"
                onClick={finish}
              >
                حفظ وبدء العمل
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

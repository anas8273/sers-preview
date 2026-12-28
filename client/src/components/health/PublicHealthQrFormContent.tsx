/**
 * SERS v8.1-S7 (SCH-HEALTH) — Mobile-First 2-Minute Public Parent QR Form Content
 * Handles:
 *  - `/p/health-intake/:token`: 16 Canonical Conditions (`HC-01`..`HC-16`) + emergency protocol + PE exemption request
 *  - `/p/vaccination/:token`: Guardian Vaccination Consent (`consented` | `declined` | `already_vaccinated` | `medical_deferral`)
 *
 * Strictly zero login required, clear PDPL AES-256-GCM encryption assurance,
 * and mobile-safe layout (`0` horizontal overflow on `390px`).
 */
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  Syringe,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CANONICAL_HEALTH_CONDITIONS,
  STUDENT_ALIAS_GENDERS,
  VACCINATION_CONSENT_DECISIONS,
  type HealthConditionId,
  type HealthQrCampaignType,
  type StudentAliasGender,
  type VaccinationConsentDecision,
} from "@shared/school-health-contracts";
import {
  VACCINATION_DECISION_LABELS_AR,
  formatHealthNumber,
} from "./health-formatters";

export interface PublicHealthCampaignMeta {
  campaignId: number;
  title: string;
  campaignType: HealthQrCampaignType;
  organizationName: string;
  isActive: boolean;
  expiresAt?: string | null;
}

export interface HealthIntakeFormPayload {
  studentFullName: string;
  guardianName: string;
  guardianPhone: string;
  grade: string;
  section: string;
  gender: StudentAliasGender;
  birthYearMonth?: string;
  selectedConditionCodes: HealthConditionId[];
  hasNoConditions: boolean;
  emergencyProtocolText?: string;
  hasMedicationAtSchool: boolean;
  medicationName?: string;
  requestsPeExemption: boolean;
  pdplConsentAccepted: boolean;
}

export interface VaccinationConsentFormPayload {
  studentFullName: string;
  guardianName: string;
  guardianPhone: string;
  grade: string;
  section: string;
  gender: StudentAliasGender;
  vaccineNameAr: string;
  decision: VaccinationConsentDecision;
  guardianNotesAr?: string;
  pdplConsentAccepted: boolean;
}

export interface PublicHealthQrFormContentProps {
  campaign: PublicHealthCampaignMeta;
  numeralMode?: NumeralMode;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  receiptAliasCode?: string | null;
  onSubmitIntake?: (payload: HealthIntakeFormPayload) => Promise<void> | void;
  onSubmitVaccination?: (payload: VaccinationConsentFormPayload) => Promise<void> | void;
}

const DEFAULT_GRADES_AR = [
  "الأول الابتدائي",
  "الثاني الابتدائي",
  "الثالث الابتدائي",
  "الرابع الابتدائي",
  "الخامس الابتدائي",
  "السادس الابتدائي",
  "الأول المتوسط",
  "الثاني المتوسط",
  "الثالث المتوسط",
  "الأول الثانوي",
  "الثاني الثانوي",
  "الثالث الثانوي",
] as const;

export function PublicHealthQrFormContent({
  campaign,
  numeralMode = "arabic_indic",
  isSubmitting = false,
  errorMessage = null,
  receiptAliasCode = null,
  onSubmitIntake,
  onSubmitVaccination,
}: PublicHealthQrFormContentProps) {
  const isVaccination = campaign.campaignType === "vaccination_consent";

  const [studentFullName, setStudentFullName] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [grade, setGrade] = useState<string>(DEFAULT_GRADES_AR[0]);
  const [section, setSection] = useState("أ");
  const [gender, setGender] = useState<StudentAliasGender>("male");
  const [birthYearMonth, setBirthYearMonth] = useState("");
  const [pdplConsentAccepted, setPdplConsentAccepted] = useState(false);

  // 16-Condition Intake State
  const [hasNoConditions, setHasNoConditions] = useState(true);
  const [selectedConditions, setSelectedConditions] = useState<HealthConditionId[]>([]);
  const [emergencyProtocolText, setEmergencyProtocolText] = useState("");
  const [hasMedicationAtSchool, setHasMedicationAtSchool] = useState(false);
  const [medicationName, setMedicationName] = useState("");
  const [requestsPeExemption, setRequestsPeExemption] = useState(false);

  // Vaccination Consent State
  const [vaccineNameAr, setVaccineNameAr] = useState(
    "التطعيمات المدرسية الأساسية المعتمدة من وزارة الصحة",
  );
  const [decision, setDecision] = useState<VaccinationConsentDecision>("consented");
  const [guardianNotesAr, setGuardianNotesAr] = useState("");

  function toggleCondition(id: HealthConditionId) {
    setHasNoConditions(false);
    setSelectedConditions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pdplConsentAccepted) return;

    if (isVaccination) {
      await onSubmitVaccination?.({
        studentFullName: studentFullName.trim(),
        guardianName: guardianName.trim(),
        guardianPhone: guardianPhone.trim(),
        grade,
        section: section.trim() || "أ",
        gender,
        vaccineNameAr: vaccineNameAr.trim(),
        decision,
        guardianNotesAr: guardianNotesAr.trim() || undefined,
        pdplConsentAccepted,
      });
      return;
    }

    await onSubmitIntake?.({
      studentFullName: studentFullName.trim(),
      guardianName: guardianName.trim(),
      guardianPhone: guardianPhone.trim(),
      grade,
      section: section.trim() || "أ",
      gender,
      birthYearMonth: birthYearMonth.trim() || undefined,
      selectedConditionCodes: hasNoConditions ? [] : selectedConditions,
      hasNoConditions,
      emergencyProtocolText: emergencyProtocolText.trim() || undefined,
      hasMedicationAtSchool,
      medicationName: hasMedicationAtSchool ? medicationName.trim() || undefined : undefined,
      requestsPeExemption,
      pdplConsentAccepted,
    });
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="public-health-qr-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 py-6 sm:px-6 sm:py-10"
    >
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Mobile-First Luxury Diriyah Header */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                {isVaccination ? (
                  <Syringe className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isVaccination
                  ? "بوابة موافقة التطعيم المدرسي"
                  : `استمارة الحصر الصحي للـ ${formatHealthNumber(16, numeralMode)} حالة`}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                تستغرق دقيقتين · دون تسجيل دخول
              </span>
            </div>

            <h1 className="text-xl font-black leading-snug sm:text-2xl">{campaign.title}</h1>
            <p className="text-xs leading-6 text-emerald-50/90 sm:text-sm">
              {campaign.organizationName} — منصة سيرس SERS للصحة المدرسية
            </p>
          </div>
        </header>

        {/* PDPL Encryption Assurance Card */}
        <section
          role="note"
          aria-label="ضمان حماية البيانات الشخصية والتشفير PDPL"
          data-testid="public-qr-pdpl-assurance"
          className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 text-xs text-emerald-950"
        >
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <p className="font-black">
              حماية صارمة لخصوصية ابنكم أو ابنتكم وفق نظام حماية البيانات الشخصية السعودي (PDPL)
            </p>
            <p className="leading-6 text-emerald-900">
              يُشفّر الاسم ورقم الجوال تلقائيًا بتشفير AES-256-GCM داخل خزنة العيادة المدرسية ولا يطلع على أي تشخيص طبي إلا الموجه الصحي المخوّل فقط، بينما تظهر للمعلمين شارات سلامة وقائية بدون ذكر أي مرض.
            </p>
          </div>
        </section>

        {/* Success Receipt */}
        {receiptAliasCode ? (
          <section
            role="status"
            data-testid="public-qr-success-receipt"
            className="rounded-3xl border border-emerald-300 bg-white p-6 text-center shadow-xs space-y-3"
          >
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-lg font-black text-slate-950">
              تم استلام الاستمارة وتشفيرها بنجاح
            </h2>
            <p className="text-xs leading-6 text-slate-600">
              شكرًا لتعاونكم مع المدرسة. تم حفظ البيانات داخل الخزنة الصحية المشفّرة وإصدار الرمز المرجعي غير الكاشف للهوية:
            </p>
            <div className="inline-block rounded-xl border border-[#C8A24B]/50 bg-[#FFFDF5] px-5 py-2 font-mono text-base font-black text-[#0D5C46]">
              {receiptAliasCode}
            </div>
          </section>
        ) : !campaign.isActive ? (
          <section
            role="alert"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-center text-xs font-bold text-amber-950"
          >
            انتهت فترة استقبال الاستجابات لهذه الحملة. يُرجى التواصل مع الموجه الصحي في المدرسة.
          </section>
        ) : (
          <form
            onSubmit={(e) => void handleFormSubmit(e)}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-5"
          >
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs font-bold text-rose-950"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Step 1: Student & Guardian Info */}
            <fieldset className="space-y-3">
              <legend className="text-sm font-black text-slate-950">
                {formatHealthNumber(1, numeralMode)}. بيانات الطالب أو الطالبة وولي الأمر (تُحفظ مشفّرة)
              </legend>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700 sm:col-span-2">
                  اسم الطالب / الطالبة الرباعي
                  <input
                    type="text"
                    required
                    value={studentFullName}
                    onChange={(e) => setStudentFullName(e.target.value)}
                    placeholder="الاسم الكامل كما في نظام نور"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </label>

                <label className="text-xs font-bold text-slate-700">
                  اسم ولي الأمر
                  <input
                    type="text"
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </label>

                <label className="text-xs font-bold text-slate-700">
                  جوال ولي الأمر للتواصل الطارئ
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    placeholder="05XXXXXXXX"
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-right"
                  />
                </label>

                <label className="text-xs font-bold text-slate-700">
                  الصف الدراسي
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    {DEFAULT_GRADES_AR.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs font-bold text-slate-700">
                  الشعبة / الفصل
                  <input
                    type="text"
                    required
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </label>

                <label className="text-xs font-bold text-slate-700">
                  الجنس
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as StudentAliasGender)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    {STUDENT_ALIAS_GENDERS.map((g) => (
                      <option key={g} value={g}>
                        {g === "male" ? "بنين" : "بنات"}
                      </option>
                    ))}
                  </select>
                </label>

                {!isVaccination && (
                  <label className="text-xs font-bold text-slate-700">
                    سنة وشهر الميلاد (اختياري — YYYY-MM)
                    <input
                      type="month"
                      value={birthYearMonth}
                      onChange={(e) => setBirthYearMonth(e.target.value)}
                      className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    />
                  </label>
                )}
              </div>
            </fieldset>

            {/* Step 2: 16 Conditions OR Vaccination Consent */}
            {!isVaccination ? (
              <fieldset className="space-y-3 border-t border-slate-100 pt-4">
                <legend className="text-sm font-black text-slate-950">
                  {formatHealthNumber(2, numeralMode)}. الحالات الصحية الـ{" "}
                  {formatHealthNumber(16, numeralMode)} المعتمدة
                </legend>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs font-black text-emerald-950">
                  <input
                    type="checkbox"
                    checked={hasNoConditions}
                    onChange={(e) => {
                      setHasNoConditions(e.target.checked);
                      if (e.target.checked) setSelectedConditions([]);
                    }}
                    className="h-4 w-4 rounded border-emerald-500 text-[#0D5C46]"
                  />
                  لا توجد لدى ابني / ابنتي أي حالة صحية مزمنة من القائمة أدناه (سليم ولله الحمد)
                </label>

                <div
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  data-testid="public-16-conditions-list"
                >
                  {CANONICAL_HEALTH_CONDITIONS.map((cond) => {
                    const checked = selectedConditions.includes(cond.id);
                    return (
                      <label
                        key={cond.id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition ${
                          checked
                            ? "border-[#0D5C46] bg-emerald-50/80 font-bold text-emerald-950"
                            : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCondition(cond.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-400 text-[#0D5C46]"
                        />
                        <span className="min-w-0 leading-5">
                          <span className="ml-1 font-mono text-[10px] font-black text-[#0D5C46]">
                            {cond.id}
                          </span>
                          {cond.nameAr}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {selectedConditions.length > 0 && (
                  <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                    <label className="block text-xs font-bold text-slate-800">
                      إرشادات الطوارئ والتعامل السريع (تظهر للموجه الصحي بالعيادة فقط)
                      <textarea
                        rows={3}
                        value={emergencyProtocolText}
                        onChange={(e) => setEmergencyProtocolText(e.target.value)}
                        placeholder="مثال: موقع البخاخ أو الدواء الطارئ وأبرز الأعراض التحذيرية..."
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-6"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                      <input
                        type="checkbox"
                        checked={hasMedicationAtSchool}
                        onChange={(e) => setHasMedicationAtSchool(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-400 text-[#0D5C46]"
                      />
                      يوجد دواء طارئ سلمناه أو سنسلمه للعيادة المدرسية
                    </label>

                    {hasMedicationAtSchool && (
                      <input
                        type="text"
                        value={medicationName}
                        onChange={(e) => setMedicationName(e.target.value)}
                        placeholder="اسم الدواء والجرعة المعتمدة..."
                        className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
                      />
                    )}

                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                      <input
                        type="checkbox"
                        checked={requestsPeExemption}
                        onChange={(e) => setRequestsPeExemption(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-400 text-[#0D5C46]"
                      />
                      نطلب تفعيل إعفاء أو تعديل للمجهود البدني في حصص التربية البدنية
                    </label>
                  </div>
                )}
              </fieldset>
            ) : (
              <fieldset className="space-y-3 border-t border-slate-100 pt-4">
                <legend className="text-sm font-black text-slate-950">
                  {formatHealthNumber(2, numeralMode)}. قرار ولي الأمر بشأن التطعيم المدرسي
                </legend>

                <label className="block text-xs font-bold text-slate-700">
                  اسم التطعيم المستهدف
                  <input
                    type="text"
                    required
                    value={vaccineNameAr}
                    onChange={(e) => setVaccineNameAr(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </label>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="vaccination-decisions-list">
                  {VACCINATION_CONSENT_DECISIONS.map((dec) => (
                    <label
                      key={dec}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-xs font-bold transition ${
                        decision === dec
                          ? "border-[#0D5C46] bg-emerald-50 text-emerald-950"
                          : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="radio"
                        name="vaccinationDecision"
                        checked={decision === dec}
                        onChange={() => setDecision(dec)}
                        className="h-4 w-4 text-[#0D5C46]"
                      />
                      {VACCINATION_DECISION_LABELS_AR[dec]}
                    </label>
                  ))}
                </div>

                <label className="block text-xs font-bold text-slate-700">
                  ملاحظات ولي الأمر (اختياري)
                  <textarea
                    rows={3}
                    value={guardianNotesAr}
                    onChange={(e) => setGuardianNotesAr(e.target.value)}
                    placeholder="أي ملاحظات أو سبب التأجيل الطبي..."
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-6"
                  />
                </label>
              </fieldset>
            )}

            {/* Mandatory PDPL Consent */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs font-bold leading-6 text-slate-800">
              <input
                type="checkbox"
                required
                data-testid="public-qr-pdpl-consent-checkbox"
                checked={pdplConsentAccepted}
                onChange={(e) => setPdplConsentAccepted(e.target.checked)}
                className="mt-1 h-4 w-4 shrink-0 rounded border-slate-400 text-[#0D5C46]"
              />
              أقرّ بصحة البيانات المذكورة وأوافق على معالجتها وحفظها مشفّرةً لدى الموجه الصحي في المدرسة لأغراض السلامة والرعاية الصحية المدرسية وفق نظام حماية البيانات الشخصية السعودي (PDPL).
            </label>

            <button
              type="submit"
              disabled={isSubmitting || !pdplConsentAccepted}
              data-testid="public-qr-submit-btn"
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#0D5C46] px-6 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              {isSubmitting
                ? "جارٍ التشفير والإرسال..."
                : isVaccination
                  ? "اعتماد وإرسال قرار التطعيم"
                  : "تشفير وإرسال الاستمارة الصحية"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

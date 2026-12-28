/**
 * SERS v8.1-S7 (`SCH-HEALTH`) — Public Mobile-First 2-Minute Parent QR Form
 * Handles:
 *   - `/p/health-intake/:token` (16 Canonical Health Conditions)
 *   - `/p/vaccination/:token` (Guardian Vaccination Consent)
 *
 * Strictly zero login required, AES-256-GCM PDPL encryption assurance, mobile-safe RTL layout.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  PublicHealthQrFormContent,
  type HealthIntakeFormPayload,
  type VaccinationConsentFormPayload,
} from "@/components/health/PublicHealthQrFormContent";

function generateSubmissionNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `qr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function PublicHealthQrPage() {
  const [isIntake, intakeParams] = useRoute("/p/health-intake/:token");
  const [isVacc, vaccParams] = useRoute("/p/vaccination/:token");
  const token = (isIntake ? intakeParams?.token : vaccParams?.token) ?? "";

  const [submissionNonce] = useState<string>(() => generateSubmissionNonce());
  const [receiptAliasCode, setReceiptAliasCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    document.title = isVacc
      ? "استمارة موافقة التطعيم المدرسي لولي الأمر | منصة سيرس SERS"
      : "استمارة الحصر الصحي للـ 16 حالة لولي الأمر | منصة سيرس SERS";
  }, [isVacc]);

  const campaignQuery = trpc.schoolHealth.getPublicCampaign.useQuery(
    { token },
    { enabled: token.length >= 8, retry: false, refetchOnWindowFocus: false },
  );

  const submitIntakeMut = trpc.schoolHealth.submitHealthIntakeQr.useMutation();
  const submitVaccMut = trpc.schoolHealth.submitVaccinationConsentQr.useMutation();

  async function handleSubmitIntake(payload: HealthIntakeFormPayload) {
    setErrorMessage(null);
    try {
      const res = await submitIntakeMut.mutateAsync({
        token,
        submissionNonce,
        studentFullName: payload.studentFullName,
        guardianName: payload.guardianName,
        guardianPhone: payload.guardianPhone,
        grade: payload.grade,
        section: payload.section,
        gender: payload.gender,
        birthYearMonth: payload.birthYearMonth,
        conditionCodes: payload.selectedConditionCodes,
        emergencyProtocolAr: payload.emergencyProtocolText,
        hasMedicationAtSchool: payload.hasMedicationAtSchool,
        medicationNameAr: payload.medicationName,
        requestsPeExemption: payload.requestsPeExemption,
        guardianConsentAccepted: true,
      });
      setReceiptAliasCode(res.aliasCode);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "تعذر إرسال الاستمارة الصحية حاليًا. يُرجى المحاولة مجددًا.",
      );
    }
  }

  async function handleSubmitVaccination(payload: VaccinationConsentFormPayload) {
    setErrorMessage(null);
    try {
      const res = await submitVaccMut.mutateAsync({
        token,
        submissionNonce,
        studentFullName: payload.studentFullName,
        guardianName: payload.guardianName,
        guardianPhone: payload.guardianPhone,
        grade: payload.grade,
        section: payload.section,
        gender: payload.gender,
        decision: payload.decision,
        guardianNoteAr: payload.guardianNotesAr,
        guardianAcknowledgedPdpl: true,
      });
      setReceiptAliasCode(res.aliasCode);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "تعذر إرسال موافقة التطعيم حاليًا. يُرجى المحاولة مجددًا.",
      );
    }
  }

  if (campaignQuery.isLoading) {
    return (
      <main
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="text-center space-y-3">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700">جارٍ تحميل استمارة ولي الأمر الآمنة...</p>
        </div>
      </main>
    );
  }

  if (campaignQuery.isError || !campaignQuery.data) {
    return (
      <main
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs space-y-3">
          <h1 className="text-lg font-black text-slate-950">رابط الاستمارة غير متاح</h1>
          <p className="text-xs leading-6 text-slate-600">
            {campaignQuery.error?.message ||
              "انتهت صلاحية رابط الاستمارة الصحية أو أنه غير صحيح. يُرجى طلب رابط محدث من الموجه الصحي في المدرسة."}
          </p>
        </div>
      </main>
    );
  }

  const data = campaignQuery.data;

  return (
    <PublicHealthQrFormContent
      campaign={{
        campaignId: 0,
        title: data.titleAr,
        campaignType: data.campaignType,
        organizationName: data.schoolName,
        isActive: true,
        expiresAt: data.expiresAt ? new Date(data.expiresAt).toISOString() : null,
      }}
      isSubmitting={submitIntakeMut.isPending || submitVaccMut.isPending}
      errorMessage={errorMessage}
      receiptAliasCode={receiptAliasCode}
      onSubmitIntake={handleSubmitIntake}
      onSubmitVaccination={handleSubmitVaccination}
    />
  );
}

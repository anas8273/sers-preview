/**
 * SERS v8.1-S10a (`KS-06`) — Zero-Login Public Parent Action Portal (`/p/action/:token`)
 *
 * Displays ONLY the school-approved `parent_disclosure_packets` summary, supports smooth
 * finger-signature submission (`SignaturePadCanvas`) OR parent absence excuse submission,
 * and issues an instant 12-character verification code receipt with ZERO sidebar chrome.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import type { NumeralMode } from "@shared/arabic-plural";
import type { ParentAbsenceExcuseCategory } from "@shared/launch-ops-contracts";
import { trpc } from "@/lib/trpc";
import { PublicParentActionView } from "@/components/launch-ops/PublicParentActionView";
import { extractLaunchOpsErrorInfo } from "@/components/launch-ops/launch-ops-formatters";

export default function PublicParentActionPage() {
  const [, params] = useRoute("/p/action/:token");
  const token = params?.token ?? "";

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [signatureReceipt, setSignatureReceipt] = useState<{
    verifyCode12: string;
    signedByName: string;
    signedAtIso: string;
  } | null>(null);
  const [excuseReceipt, setExcuseReceipt] = useState<{
    excuseId: number;
    absenceDateIso: string;
    categoryLabelAr: string;
  } | null>(null);

  useEffect(() => {
    document.title = "بوابة ولي الأمر الآمنة (مدرسة بلا ورق) | منصة سيرس SERS";
  }, []);

  const packetQuery = trpc.paperless.getPublicActionPacket.useQuery(
    { token },
    { enabled: token.length >= 12, retry: false, refetchOnWindowFocus: false },
  );

  const submitSignatureMut = trpc.paperless.submitParentSignature.useMutation();
  const submitExcuseMut = trpc.paperless.submitParentAbsenceExcuse.useMutation();

  const handleSubmitSignature = async (payload: {
    signedByName: string;
    guardianRelationAr: string;
    signatureSvg: string;
    guardianNoteAr?: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await submitSignatureMut.mutateAsync({
        token,
        signedByName: payload.signedByName,
        guardianRelationAr: payload.guardianRelationAr,
        signatureSvg: payload.signatureSvg,
        guardianNoteAr: payload.guardianNoteAr,
      });
      setSignatureReceipt({
        verifyCode12: res.verifyCodeDisplay || res.verifyCode12,
        signedByName: res.signedByName,
        signedAtIso: res.signedAtIso,
      });
      await packetQuery.refetch();
    } catch (err: unknown) {
      setErrorMessage(extractLaunchOpsErrorInfo(err).messageAr);
    }
  };

  const handleSubmitAbsenceExcuse = async (payload: {
    excuseCategory: ParentAbsenceExcuseCategory;
    absenceDateIso: string;
    guardianName: string;
    guardianNoteAr: string;
    attachmentMeta?: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      referenceNo?: string;
    } | null;
  }) => {
    setErrorMessage(null);
    try {
      const res = await submitExcuseMut.mutateAsync({
        token,
        excuseCategory: payload.excuseCategory,
        absenceDateIso: payload.absenceDateIso,
        guardianName: payload.guardianName,
        guardianNoteAr: payload.guardianNoteAr,
        attachmentMeta: payload.attachmentMeta ?? null,
      });
      setExcuseReceipt({
        excuseId: res.excuseId,
        absenceDateIso: res.absenceDateIso,
        categoryLabelAr: res.excuseCategoryLabelAr,
      });
    } catch (err: unknown) {
      setErrorMessage(extractLaunchOpsErrorInfo(err).messageAr);
    }
  };

  if (packetQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700">
            جارٍ تحميل وثيقة ولي الأمر الآمنة...
          </p>
        </div>
      </main>
    );
  }

  if (packetQuery.isError || !packetQuery.data) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="public-parent-action-unavailable"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs">
          <h1 className="text-lg font-black text-slate-950">رابط الإجراء غير متاح</h1>
          <p className="text-xs leading-6 text-slate-600">
            {packetQuery.error
              ? extractLaunchOpsErrorInfo(packetQuery.error).messageAr
              : "الرابط غير صحيح أو انتهت صلاحيته أو تم إلغاؤه من قِبل إدارة المدرسة."}
          </p>
        </div>
      </main>
    );
  }

  const data = packetQuery.data;

  return (
    <PublicParentActionView
      packet={{
        schoolNameAr: data.schoolNameAr,
        toolKind: data.toolKind,
        toolTitleAr: data.toolTitleAr,
        toolLegalFooterAr: data.legalFooterAr,
        titleAr: data.titleAr,
        studentAliasLabel: data.studentAliasLabel,
        gradeSectionLabel: data.gradeSectionLabel,
        approvedParentSummaryAr: data.approvedParentSummaryAr,
        actionDateIso: data.actionDateIso,
        status: data.status,
        verifyCode12: data.verifyCodeDisplay || data.verifyCode12,
        signedByName: data.signedByName,
        signedAtIso: data.signedAtIso,
        expiresAtIso: data.expiresAtIso,
      }}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
      isSubmittingSignature={submitSignatureMut.isPending}
      isSubmittingExcuse={submitExcuseMut.isPending}
      signatureReceipt={signatureReceipt}
      excuseReceipt={excuseReceipt}
      errorMessage={errorMessage}
      onSubmitSignature={handleSubmitSignature}
      onSubmitAbsenceExcuse={handleSubmitAbsenceExcuse}
    />
  );
}

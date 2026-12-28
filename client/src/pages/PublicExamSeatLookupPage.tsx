/**
 * SERS v8.2-S12 (`KS-14`) — Zero-Login Public Exam Seat Lookup Page (`/p/exam-seat/:token`)
 *
 * Mobile-first student/parent seat lookup card with ZERO sidebar chrome and ZERO login,
 * wired live to `trpc.examProctor.getPublicExamSessionInfo` & `trpc.examProctor.lookupPublicExamSeat`.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import type { NumeralMode } from "@shared/arabic-plural";
import { trpc } from "@/lib/trpc";
import { PublicExamSeatLookupView } from "@/components/exam-proctor/PublicExamSeatLookupView";
import { extractExamS12Error } from "@/components/exam-proctor/exam-proctor-formatters";
import type { PublicExamSeatMatchView } from "@/components/exam-proctor/exam-proctor-ui-types";

export default function PublicExamSeatLookupPage() {
  const [, params] = useRoute("/p/exam-seat/:token");
  const token = params?.token ?? "";

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [submittedQuery, setSubmittedQuery] = useState<string>("");

  useEffect(() => {
    document.title = "بوابة الاستعلام عن رقم الجلوس ومقر اللجنة | منصة سيرس SERS";
  }, []);

  const infoQuery = trpc.examProctor.getPublicExamSessionInfo.useQuery(
    { token },
    { enabled: token.length >= 8, retry: false, refetchOnWindowFocus: false },
  );

  const lookupQuery = trpc.examProctor.lookupPublicExamSeat.useQuery(
    { token, studentCode: submittedQuery },
    {
      enabled: token.length >= 8 && submittedQuery.trim().length > 0,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  if (infoQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700">
            جارٍ تحميل بوابة الاستعلام عن رقم الجلوس...
          </p>
        </div>
      </main>
    );
  }

  if (infoQuery.isError || !infoQuery.data) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="public-exam-seat-unavailable"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs">
          <h1 className="text-lg font-black text-slate-950">بوابة الاستعلام غير متاحة</h1>
          <p className="text-xs leading-6 text-slate-600">
            {infoQuery.error
              ? extractExamS12Error(infoQuery.error).messageAr
              : "الرابط غير صحيح أو تم إيقاف بوابة الاستعلام مؤقتًا من قِبل إدارة المدرسة."}
          </p>
        </div>
      </main>
    );
  }

  const info = infoQuery.data;
  const lookupData = lookupQuery.data;

  const match: PublicExamSeatMatchView | null =
    lookupData && lookupData.found
      ? {
          studentCode: lookupData.studentCode,
          studentNameAr: lookupData.studentNameAr,
          seatNumber: lookupData.seatNumber,
          gradeLabelAr: lookupData.gradeLabelAr,
          sectionLabelAr: lookupData.sectionLabelAr,
          committeeNumber: lookupData.committeeNumber,
          committeeNameAr: lookupData.committeeNameAr,
          roomLabelAr: lookupData.roomLabelAr,
          floorNumber: lookupData.floorNumber,
          rowIndex: lookupData.rowIndex,
          columnIndex: lookupData.columnIndex,
        }
      : null;

  const notFoundMessage =
    submittedQuery && lookupData && !lookupData.found
      ? "لم يتم العثور على مقعد مطابق لهذا الرمز أو رقم الجلوس؛ يُرجى التأكد من الرقم أو مراجعة لجنة الكنترول."
      : null;

  const errorMessage = lookupQuery.error ? extractExamS12Error(lookupQuery.error).messageAr : null;

  return (
    <PublicExamSeatLookupView
      meta={{
        schoolNameAr: info.schoolNameAr,
        sessionTitleAr: info.sessionTitleAr,
        academicYear: info.academicYear,
        termLabelAr: info.termLabelAr,
        status: "active",
        committeesCount: 0,
        totalSeats: 0,
      }}
      match={match}
      notFoundMessage={notFoundMessage}
      errorMessage={errorMessage}
      isSearching={lookupQuery.isFetching}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
      onLookup={(q) => setSubmittedQuery(q)}
    />
  );
}

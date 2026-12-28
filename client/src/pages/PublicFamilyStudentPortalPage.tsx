/**
 * SERS v8.2-S14 — Zero-Login Standalone Family & Student Portal
 * Handles BOTH `/p/family/:token` AND `/p/student/:token` with ZERO sidebar chrome,
 * luxury Diriyah Emerald/Gold dark-mode friendly RTL UI, and prominent Saudi PDPL
 * zero-diagnosis assurance (`zeroDiagnosisVerified: true`).
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import {
  CheckCircle2,
  FlaskConical,
  Gamepad2,
  GraduationCap,
  HeartHandshake,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  FAMILY_STUDENT_PORTAL_KIND_LABELS_AR,
  PORTAL_PDPL_GUARD_BANNER_AR,
  type PublicFamilyPortalDto,
  type PublicStudentPortalDto,
} from "@shared/sers-play-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  extractSersPlayError,
  formatS14Number,
  formatS14Text,
  isSafePhetIframeUrl,
} from "@/components/sers-play/sers-play-formatters";

export interface PublicFamilyStudentPortalViewProps {
  portalKind: "family" | "student";
  familyData?: PublicFamilyPortalDto | null;
  studentData?: PublicStudentPortalDto | null;
  numeralMode: NumeralMode;
  onNumeralModeChange: (mode: NumeralMode) => void;
}

export function PublicFamilyStudentPortalView({
  portalKind,
  familyData,
  studentData,
  numeralMode,
  onNumeralModeChange,
}: PublicFamilyStudentPortalViewProps) {
  const [activePhetUrl, setActivePhetUrl] = useState<string | null>(null);
  const [activePhetTitle, setActivePhetTitle] = useState<string>("");

  const headerData = portalKind === "family" ? familyData : studentData;
  if (!headerData) return null;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid={`public-${portalKind}-portal-page`}
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 py-6 sm:px-6 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-4xl space-y-5">
        {/* Luxury Diriyah Emerald/Gold Header */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-black text-[#F3DFA2]">
                  {portalKind === "family" ? (
                    <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[portalKind]} · بلا تسجيل دخول
                </span>
                <span
                  data-testid="portal-zero-diagnosis-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-950/60 px-2.5 py-1 text-[11px] font-bold text-emerald-100"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  متوافق مع PDPL (صفر تشخيص طبي)
                </span>
              </div>

              <h1
                className="mt-3 text-xl font-black leading-snug sm:text-2xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                {headerData.schoolNameAr} — رمز الطالب: {headerData.studentAliasCode}
              </h1>
              <p className="mt-1 text-xs text-emerald-50/90 sm:text-sm">
                {headerData.gradeAr} · الشعبة: {headerData.sectionAr}
                {headerData.labelAr ? ` · ${headerData.labelAr}` : ""}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <NumeralModeToggle
                value={numeralMode}
                onChange={onNumeralModeChange}
                tone="dark"
              />
            </div>
          </div>
        </header>

        {/* Prominent Saudi PDPL Zero-Diagnosis Assurance */}
        <aside
          data-testid="public-portal-pdpl-banner"
          className="flex items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/90 p-4 text-xs leading-6 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100"
        >
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
          <div>
            <p className="font-black text-[#0D5C46] dark:text-[#F3DFA2]">
              تعهد حماية الخصوصية السعودي (PDPL — صفر تشخيصات سريرية)
            </p>
            <p className="mt-0.5">{headerData.pdplNoticeAr || PORTAL_PDPL_GUARD_BANNER_AR}</p>
          </div>
        </aside>

        {/* FAMILY PORTAL BODY */}
        {portalKind === "family" && familyData && (
          <>
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  الحقائب التفاعلية المتاحة
                </p>
                <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums dark:text-[#F3DFA2]">
                  {formatS14Number(
                    familyData.engagementSummary.activeInteractiveDecksCount,
                    numeralMode,
                  )}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  مشاركات الأندية والأنشطة
                </p>
                <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums dark:text-slate-50">
                  {formatS14Number(
                    familyData.engagementSummary.activeClubMembershipsCount,
                    numeralMode,
                  )}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  مؤشرات الرعاية والتشجيع الإيجابي
                </p>
                <p className="mt-1 text-2xl font-black text-[#C8A24B] tabular-nums">
                  {formatS14Number(
                    familyData.engagementSummary.positiveCareSupportCount,
                    numeralMode,
                  )}
                </p>
              </div>
            </section>

            {/* Safe Non-Diagnostic Safety Guidance Badges */}
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
                شارات السلامة والإرشاد الوقائي (غير تشخيصية)
              </h2>
              {familyData.safetyGuidanceBadges.length === 0 ? (
                <p className="mt-3 rounded-2xl bg-slate-50 p-4 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  لا توجد تنبيهات إرشادية خاصة مسجلة حاليًا؛ الطالب في وضع متابعة تربوية طبيعية.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {familyData.safetyGuidanceBadges.map((badge, idx) => (
                    <div
                      key={`${badge.badgeCategory}-${idx}`}
                      className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-800 dark:bg-emerald-950/40"
                    >
                      <p className="text-xs font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                        {badge.badgeLabelAr}
                      </p>
                      <p className="mt-1 text-xs leading-6 text-slate-700 dark:text-slate-200">
                        {badge.safeActionGuidanceAr}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Featured Learning Decks */}
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
                <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
                  أنشطة المراجعة المنزلية المقترحة للأسرة
                </h2>
              </div>
              {familyData.featuredDecks.length === 0 ? (
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
                  سيظهر هنا أحدث أنشطة المراجعة التفاعلية فور نشرها من معلمي الصف.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {familyData.featuredDecks.map((deck) => (
                    <div
                      key={deck.id}
                      className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5 dark:border-slate-700 dark:bg-slate-800/70"
                    >
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200">
                        {deck.gameKindLabelAr}
                      </span>
                      <h3 className="mt-1.5 text-xs font-black text-slate-950 dark:text-slate-50">
                        {formatS14Text(deck.titleAr, numeralMode)}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {deck.subjectAr} · {deck.gradeAr}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* STUDENT PORTAL BODY */}
        {portalKind === "student" && studentData && (
          <>
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  تحديات SERS-PLAY المتاحة
                </p>
                <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums dark:text-[#F3DFA2]">
                  {formatS14Number(studentData.motivationSummary.availableDecksCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  حزم تحدي نافس الوطنية
                </p>
                <p className="mt-1 text-2xl font-black text-[#C8A24B] tabular-nums">
                  {formatS14Number(studentData.motivationSummary.nafisDecksCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  الأندية الطلابية المسجلة
                </p>
                <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums dark:text-slate-50">
                  {formatS14Number(studentData.motivationSummary.activeClubsCount, numeralMode)}
                </p>
              </div>
            </section>

            {/* Active Challenge Decks */}
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <Gamepad2 className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
                  التحديات والأنشطة التعليمية المخصّصة لصفك
                </h2>
              </div>
              {studentData.activeChallengeDecks.length === 0 ? (
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
                  استكشف معامل PhET التفاعلية أدناه حتى يُضيف معلمك تحدي الحصة القادم!
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {studentData.activeChallengeDecks.map((deck) => (
                    <div
                      key={deck.id}
                      className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5 dark:border-slate-700 dark:bg-slate-800/70"
                    >
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-900 dark:bg-amber-950/60 dark:text-[#F3DFA2]">
                        {deck.gameKindLabelAr}
                      </span>
                      <h3 className="mt-1.5 text-xs font-black text-slate-950 dark:text-slate-50">
                        {formatS14Text(deck.titleAr, numeralMode)}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {deck.subjectAr} · {deck.gradeAr}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Sandboxed PhET Launcher for Student */}
            {activePhetUrl && isSafePhetIframeUrl(activePhetUrl) && (
              <section className="overflow-hidden rounded-3xl border border-[#C8A24B]/50 bg-white shadow-sm dark:bg-slate-900">
                <div className="flex items-center justify-between bg-[#0D5C46] px-4 py-2.5 text-white">
                  <span className="text-xs font-black">{activePhetTitle}</span>
                  <button
                    type="button"
                    onClick={() => setActivePhetUrl(null)}
                    className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-xs font-bold"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    إغلاق
                  </button>
                </div>
                <iframe
                  title={`معمل PhET للطالب: ${activePhetTitle}`}
                  src={activePhetUrl}
                  sandbox="allow-scripts allow-same-origin"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-[440px] w-full border-0 bg-slate-950"
                />
              </section>
            )}

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
                  معامل PhET التفاعلية المختارة للاستكشاف
                </h2>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {studentData.curatedPhetSimulations
                  .filter((sim) => isSafePhetIframeUrl(sim.embedUrl))
                  .map((sim) => (
                    <div
                      key={sim.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5 dark:border-slate-700 dark:bg-slate-800/70"
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-[#0D5C46] dark:text-[#F3DFA2]">
                          {sim.subjectAr}
                        </p>
                        <p className="truncate text-xs font-black text-slate-950 dark:text-slate-50">
                          {sim.titleAr}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePhetUrl(sim.embedUrl);
                          setActivePhetTitle(sim.titleAr);
                        }}
                        className="min-h-9 shrink-0 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                      >
                        تشغيل
                      </button>
                    </div>
                  ))}
              </div>
            </section>
          </>
        )}

        <footer className="text-center text-[11px] text-slate-500 dark:text-slate-400">
          {formatS14Text(
            `بوابة آمنة للقراءة فقط · صلاحية الرابط حتى ${headerData.expiresAtIso.slice(0, 10)} · عدد الزيارات: ${formatS14Number(headerData.accessCount, numeralMode)}`,
            numeralMode,
          )}
        </footer>
      </div>
    </main>
  );
}

export default function PublicFamilyStudentPortalPage() {
  const [isFamilyRoute, familyParams] = useRoute("/p/family/:token");
  const [isStudentRoute, studentParams] = useRoute("/p/student/:token");

  const portalKind: "family" | "student" = isFamilyRoute ? "family" : "student";
  const token = isFamilyRoute
    ? (familyParams?.token ?? "")
    : isStudentRoute
      ? (studentParams?.token ?? "")
      : "";

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");

  useEffect(() => {
    document.title =
      portalKind === "family"
        ? "بوابة الأسرة وولي الأمر الآمنة | منصة سيرس SERS"
        : "بوابة الطالب التفاعلية | منصة سيرس SERS";
  }, [portalKind]);

  const familyQuery = trpc.sersPlay.portals.getPublicFamilyPortal.useQuery(
    { token },
    {
      enabled: portalKind === "family" && token.length >= 12,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const studentQuery = trpc.sersPlay.portals.getPublicStudentPortal.useQuery(
    { token },
    {
      enabled: portalKind === "student" && token.length >= 12,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const isLoading = portalKind === "family" ? familyQuery.isLoading : studentQuery.isLoading;
  const isError = portalKind === "family" ? familyQuery.isError : studentQuery.isError;
  const errorObj = portalKind === "family" ? familyQuery.error : studentQuery.error;
  const hasData = portalKind === "family" ? Boolean(familyQuery.data) : Boolean(studentQuery.data);

  if (isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12 dark:bg-slate-950"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
            جارٍ فتح {FAMILY_STUDENT_PORTAL_KIND_LABELS_AR[portalKind]}...
          </p>
        </div>
      </main>
    );
  }

  if (isError || !hasData) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="public-family-student-portal-unavailable"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12 dark:bg-slate-950"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs dark:border-amber-800 dark:bg-slate-900">
          <h1 className="text-lg font-black text-slate-950 dark:text-slate-50">
            رابط البوابة غير متاح
          </h1>
          <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">
            {errorObj
              ? extractSersPlayError(errorObj).messageAr
              : "الرابط غير صحيح أو تم إبطاله أو انتهت صلاحيته من قِبل إدارة المدرسة."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <PublicFamilyStudentPortalView
      portalKind={portalKind}
      familyData={familyQuery.data ?? null}
      studentData={studentQuery.data ?? null}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
    />
  );
}

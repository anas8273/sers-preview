/**
 * Tab 1 — الدوري المدرسي والفرق (`PE-SPORTS`)
 * - Create tournaments, teams, and matches
 * - Handles `409 PE_MEDICAL_EXEMPTION_BLOCKED` gracefully with 1-click Safe Participatory Role assignment
 *   (`حكم مساعد` / `مسجل نتائج` / `مصوّر/إعلامي البطولة` / `منسق الإحماء واللوجستيات`) & ZERO diagnosis leak
 * - Handles `409` court & referee double-booking conflicts cleanly
 * - Weather / heatwave bulk match postponement (`heatwave_extreme`, `dust_storm`, `heavy_rain`, ...)
 * - Deterministic league standings table with tie-breakers (`points -> goal_diff -> goals_for -> h2h -> fair_play`)
 */
import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CloudSunRain,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trophy,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PE_MATCH_STATUS_LABELS_AR,
  PE_PERIOD_SLOTS,
  PE_PERIOD_SLOT_LABELS_AR,
  PE_SAFE_PARTICIPATORY_ROLES,
  PE_SPORT_TYPES,
  PE_SPORT_TYPE_LABELS_AR,
  PE_TIE_BREAKER_LABELS_AR,
  PE_TOURNAMENT_FORMATS,
  PE_TOURNAMENT_FORMAT_LABELS_AR,
  PE_TOURNAMENT_STATUS_LABELS_AR,
  PE_WEATHER_POSTPONE_LABELS_AR,
  PE_WEATHER_POSTPONE_REASONS,
  type PeParticipationMode,
  type PePeriodSlot,
  type PeSafeRoleId,
  type PeSportType,
  type PeTournamentFormat,
  type PeWeatherPostponeReason,
} from "@shared/pe-sports-contracts";
import {
  PE_MATCH_STATUS_TONES,
  PE_TOURNAMENT_STATUS_TONES,
  formatPeCount,
  formatPeDateAr,
  formatPeNumber,
  formatPeText,
  sanitizePeExemptionPayload,
} from "./pe-formatters";
import type {
  PeExemptionConflictState,
  PeMatchView,
  PeRosterMemberView,
  PeStandingRowView,
  PeStudentAliasOption,
  PeTeamView,
  PeTournamentView,
} from "./pe-ui-types";

export interface PeTournamentsTabProps {
  tournaments: PeTournamentView[];
  selectedTournamentId: number | null;
  teams: PeTeamView[];
  roster: PeRosterMemberView[];
  matches: PeMatchView[];
  standings: PeStandingRowView[];
  studentAliases: PeStudentAliasOption[];
  numeralMode: NumeralMode;
  exemptionConflict: PeExemptionConflictState | null;
  scheduleConflictMessage: string | null;
  isCreatingTournament?: boolean;
  isCreatingTeam?: boolean;
  isRegisteringRoster?: boolean;
  isSchedulingMatch?: boolean;
  isRecordingResult?: boolean;
  isPostponingWeather?: boolean;
  onSelectTournament: (tournamentId: number) => void;
  onCreateTournament: (input: {
    titleAr: string;
    sportType: PeSportType;
    format: PeTournamentFormat;
    startDateIso?: string;
  }) => void | Promise<void>;
  onCreateTeam: (input: {
    tournamentId: number;
    teamNameAr: string;
    gradeSection: string;
    groupLabel?: string;
  }) => void | Promise<void>;
  onRegisterRosterMember: (input: {
    tournamentId: number;
    teamId: number;
    studentAliasId: number;
    studentAliasCode: string;
    participationMode: PeParticipationMode;
    safeRoleId?: PeSafeRoleId;
    safeRoleAr?: string;
    jerseyNumber?: number;
  }) => void | Promise<void>;
  onAssignSafeRoleFromConflict: (roleId: PeSafeRoleId, roleLabelAr: string) => void | Promise<void>;
  onDismissExemptionConflict: () => void;
  onScheduleMatch: (input: {
    tournamentId: number;
    homeTeamId: number;
    awayTeamId: number;
    courtLabel: string;
    scheduledDate: string;
    scheduledPeriodSlot: PePeriodSlot;
    refereeUserId?: number;
  }) => void | Promise<void>;
  onDismissScheduleConflict: () => void;
  onRecordMatchResult: (input: {
    matchId: number;
    homeScore: number;
    awayScore: number;
    status: "completed" | "forfeited";
  }) => void | Promise<void>;
  onPostponeWeather: (input: {
    tournamentId: number;
    fromDate: string;
    reason: PeWeatherPostponeReason;
    shiftSchoolDays: number;
  }) => void | Promise<void>;
}

const TODAY_ISO = new Date().toISOString().slice(0, 10);

export function PeTournamentsTab({
  tournaments,
  selectedTournamentId,
  teams,
  roster,
  matches,
  standings,
  studentAliases,
  numeralMode,
  exemptionConflict,
  scheduleConflictMessage,
  isCreatingTournament = false,
  isCreatingTeam = false,
  isRegisteringRoster = false,
  isSchedulingMatch = false,
  isRecordingResult = false,
  isPostponingWeather = false,
  onSelectTournament,
  onCreateTournament,
  onCreateTeam,
  onRegisterRosterMember,
  onAssignSafeRoleFromConflict,
  onDismissExemptionConflict,
  onScheduleMatch,
  onDismissScheduleConflict,
  onRecordMatchResult,
  onPostponeWeather,
}: PeTournamentsTabProps) {
  // New tournament form
  const [titleAr, setTitleAr] = useState("");
  const [sportType, setSportType] = useState<PeSportType>("football");
  const [format, setFormat] = useState<PeTournamentFormat>("round_robin");
  const [startDateIso, setStartDateIso] = useState(TODAY_ISO);

  // New team form
  const [teamNameAr, setTeamNameAr] = useState("");
  const [gradeSection, setGradeSection] = useState("السادس - أ");
  const [groupLabel, setGroupLabel] = useState("المجموعة أ");

  // Roster builder form
  const [rosterTeamId, setRosterTeamId] = useState<string>("");
  const [rosterStudentId, setRosterStudentId] = useState<string>("");
  const [participationMode, setParticipationMode] = useState<PeParticipationMode>("athlete");
  const [selectedSafeRoleId, setSelectedSafeRoleId] = useState<PeSafeRoleId>("assistant_referee");
  const [jerseyNumber, setJerseyNumber] = useState<string>("");

  // Schedule match form
  const [homeTeamId, setHomeTeamId] = useState<string>("");
  const [awayTeamId, setAwayTeamId] = useState<string>("");
  const [courtLabel, setCourtLabel] = useState("الملعب الرئيسي أ");
  const [scheduledDate, setScheduledDate] = useState(TODAY_ISO);
  const [scheduledPeriodSlot, setScheduledPeriodSlot] = useState<PePeriodSlot>("P3");
  const [refereeUserIdText, setRefereeUserIdText] = useState<string>("");

  // Weather postponement form
  const [weatherDate, setWeatherDate] = useState(TODAY_ISO);
  const [weatherReason, setWeatherReason] = useState<PeWeatherPostponeReason>("heatwave_extreme");
  const [shiftDays, setShiftDays] = useState<number>(1);

  // Inline match score editor state
  const [scoreDrafts, setScoreDrafts] = useState<Record<number, { home: string; away: string }>>({});

  const activeTournament = tournaments.find((t) => t.id === selectedTournamentId) ?? tournaments[0] ?? null;
  const effectiveTournamentId = activeTournament?.id ?? null;

  const safeConflictPayload = exemptionConflict
    ? sanitizePeExemptionPayload(exemptionConflict.payload)
    : null;

  function handleTournamentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!titleAr.trim()) return;
    void onCreateTournament({
      titleAr: titleAr.trim(),
      sportType,
      format,
      startDateIso: startDateIso || undefined,
    });
    setTitleAr("");
  }

  function handleTeamSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveTournamentId || !teamNameAr.trim() || !gradeSection.trim()) return;
    void onCreateTeam({
      tournamentId: effectiveTournamentId,
      teamNameAr: teamNameAr.trim(),
      gradeSection: gradeSection.trim(),
      groupLabel: groupLabel.trim() || undefined,
    });
    setTeamNameAr("");
  }

  function handleRosterSubmit(e: React.FormEvent) {
    e.preventDefault();
    const resolvedTeamId = Number(rosterTeamId) || teams[0]?.id;
    const resolvedStudentId = Number(rosterStudentId) || studentAliases[0]?.id;
    if (!effectiveTournamentId || !resolvedTeamId || !resolvedStudentId) return;
    const student = studentAliases.find((s) => s.id === resolvedStudentId);
    const chosenRole = PE_SAFE_PARTICIPATORY_ROLES.find((r) => r.id === selectedSafeRoleId);
    const parsedJersey = jerseyNumber.trim() ? Number(jerseyNumber) : undefined;

    void onRegisterRosterMember({
      tournamentId: effectiveTournamentId,
      teamId: resolvedTeamId,
      studentAliasId: resolvedStudentId,
      studentAliasCode: student?.studentAliasCode ?? `STU-${resolvedStudentId}`,
      participationMode,
      ...(participationMode === "safe_role" && chosenRole
        ? { safeRoleId: chosenRole.id, safeRoleAr: chosenRole.labelAr }
        : {}),
      ...(parsedJersey && Number.isFinite(parsedJersey) ? { jerseyNumber: parsedJersey } : {}),
    });
  }

  function handleScheduleMatchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const home = Number(homeTeamId) || teams[0]?.id;
    const away = Number(awayTeamId) || teams[1]?.id;
    if (!effectiveTournamentId || !home || !away || home === away || !courtLabel.trim()) return;
    const parsedRef = refereeUserIdText.trim() ? Number(refereeUserIdText) : undefined;
    void onScheduleMatch({
      tournamentId: effectiveTournamentId,
      homeTeamId: home,
      awayTeamId: away,
      courtLabel: courtLabel.trim(),
      scheduledDate,
      scheduledPeriodSlot,
      ...(parsedRef && Number.isInteger(parsedRef) && parsedRef > 0
        ? { refereeUserId: parsedRef }
        : {}),
    });
  }

  return (
    <div className="space-y-6" data-testid="pe-tournaments-tab">
      {/* 1. Tournament Creation + Selector */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                إدارة الدوري المدرسي والبطولات الرياضية
              </h2>
              <p className="text-xs text-slate-600">
                إنشاء البطولات، تسجيل الفرق والقوائم مع قفل الإعفاء الطبي الآمن، منع تعارض الملاعب والحكام، وتأجيل الطقس.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            {formatPeCount(tournaments.length, "tournament", numeralMode)}
          </span>
        </div>

        <form
          onSubmit={handleTournamentSubmit}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-700">اسم البطولة / الدوري</span>
            <input
              type="text"
              required
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              placeholder="مثال: دوري كرة القدم المدرسي — الفصل الأول ١٤٤٨هـ"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">اللعبة الرياضية</span>
            <select
              value={sportType}
              onChange={(e) => setSportType(e.target.value as PeSportType)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              {PE_SPORT_TYPES.map((s) => (
                <option key={s} value={s}>
                  {PE_SPORT_TYPE_LABELS_AR[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">نظام البطولة</span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as PeTournamentFormat)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              {PE_TOURNAMENT_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {PE_TOURNAMENT_FORMAT_LABELS_AR[f]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isCreatingTournament || !titleAr.trim()}
              data-testid="create-tournament-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingTournament ? "جارٍ الإنشاء..." : "إنشاء بطولة"}
            </button>
          </div>
          <input type="hidden" value={startDateIso} onChange={(e) => setStartDateIso(e.target.value)} />
        </form>

        {/* Tournament Selector Pills */}
        {tournaments.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="اختيار البطولة النشطة">
            {tournaments.map((t) => {
              const selected = t.id === effectiveTournamentId;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectTournament(t.id)}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                    selected
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white shadow-xs"
                      : "border-slate-200 bg-white text-slate-800 hover:border-[#0D5C46]/50"
                  }`}
                >
                  <Trophy
                    className={`h-3.5 w-3.5 ${selected ? "text-[#F3DFA2]" : "text-[#C8A24B]"}`}
                    aria-hidden="true"
                  />
                  <span>{formatPeText(t.titleAr, numeralMode)}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${
                      selected ? "border-white/30 bg-white/15 text-white" : PE_TOURNAMENT_STATUS_TONES[t.status]
                    }`}
                  >
                    {PE_TOURNAMENT_STATUS_LABELS_AR[t.status]}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Teams & Roster Builder with Live 409 Medical Exemption Safe-Role Recovery */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                الفرق وقائمة المشاركين (قفل الإعفاء الطبي الحي + الأدوار التشاركية الآمنة)
              </h2>
              <p className="text-xs text-slate-600">
                يرتبط التسجيل مباشرةً بشارات السلامة الوقائية — يُمنع تسجيل الطالب المعفي طبيًا كلاعب (409) مع إشراكه بنقرة واحدة في دور آمن بلا أي تشخيص طبي.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-[#C8A24B]/40 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
            {formatPeCount(teams.length, "team", numeralMode)} ·{" "}
            {formatPeCount(
              roster.filter((r) => r.participationMode === "safe_role").length,
              "safeRole",
              numeralMode,
            )}
          </span>
        </div>

        {/* 409 PE_MEDICAL_EXEMPTION_BLOCKED Graceful Recovery Card (Zero Medical Diagnosis!) */}
        {safeConflictPayload && (
          <div
            role="alert"
            data-testid="pe-exemption-409-card"
            className="rounded-2xl border-2 border-[#C8A24B] bg-gradient-to-l from-amber-50 via-[#FFFDF7] to-emerald-50/40 p-4 shadow-sm space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-amber-900 px-2 py-0.5 font-mono text-[10px] font-black text-amber-50">
                      409 · {safeConflictPayload.code}
                    </span>
                    <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-emerald-950">
                      <ShieldCheck className="ml-1 inline h-3 w-3" aria-hidden="true" />
                      حماية PDPL — بدون تشخيص طبي
                    </span>
                  </div>
                  <h3 className="text-sm font-black text-slate-950">
                    {safeConflictPayload.badgeLabelAr} ({safeConflictPayload.studentAliasCode})
                  </h3>
                  <p className="text-xs leading-6 text-slate-800">
                    {safeConflictPayload.safeActionGuidanceAr}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق تنبيه الإعفاء الطبي"
                onClick={onDismissExemptionConflict}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-amber-100"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="border-t border-amber-200/80 pt-3">
              <p className="mb-2 text-xs font-black text-[#0D5C46]">
                إشراك فوري بنقرة واحدة في دور تشاركي آمن (دمج كامل دون مخاطرة بدنية):
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {safeConflictPayload.suggestedSafeRoles.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    disabled={isRegisteringRoster}
                    data-testid={`assign-safe-role-${role.id}`}
                    onClick={() => void onAssignSafeRoleFromConflict(role.id, role.labelAr)}
                    className="flex min-h-11 flex-col items-start justify-between rounded-xl border border-[#0D5C46]/30 bg-white p-3 text-right transition hover:border-[#0D5C46] hover:bg-emerald-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#0D5C46]">
                      <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      تعيين: {role.labelAr}
                    </span>
                    <span className="mt-1 text-[11px] leading-5 text-slate-600">
                      {role.descriptionAr}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Add Team Form */}
          <form
            onSubmit={handleTeamSubmit}
            className="space-y-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4"
          >
            <h3 className="text-xs font-black text-slate-900">إضافة فريق جديد للبطولة النشطة</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">اسم الفريق</span>
                <input
                  type="text"
                  required
                  value={teamNameAr}
                  onChange={(e) => setTeamNameAr(e.target.value)}
                  placeholder="مثال: صقور الصف السادس أ"
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الصف والشعبة</span>
                <input
                  type="text"
                  required
                  value={gradeSection}
                  onChange={(e) => setGradeSection(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <label className="block flex-1 min-w-[140px]">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">المجموعة (اختياري)</span>
                <input
                  type="text"
                  value={groupLabel}
                  onChange={(e) => setGroupLabel(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
              <button
                type="submit"
                disabled={!effectiveTournamentId || isCreatingTeam || !teamNameAr.trim()}
                data-testid="create-team-btn"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
              >
                <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isCreatingTeam ? "جارٍ الإضافة..." : "إضافة الفريق"}
              </button>
            </div>
          </form>

          {/* Roster Member Registration Form */}
          <form
            onSubmit={handleRosterSubmit}
            className="space-y-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4"
          >
            <h3 className="text-xs font-black text-slate-900">تسجيل طالب في قائمة الفريق أو دور آمن</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الفريق</span>
                <select
                  value={rosterTeamId || String(teams[0]?.id ?? "")}
                  onChange={(e) => setRosterTeamId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  {teams.length === 0 && <option value="">أضف فريقًا أولًا</option>}
                  {teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
                      {tm.teamNameAr} ({tm.gradeSection})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">رمز الطالب (PDPL)</span>
                <select
                  value={rosterStudentId || String(studentAliases[0]?.id ?? "")}
                  onChange={(e) => setRosterStudentId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  {studentAliases.length === 0 && <option value="">لا توجد رموز طلاب بعد</option>}
                  {studentAliases.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.studentAliasCode} — {st.grade} ({st.section})
                      {st.hasPeExemption ? " [شارة إعفاء بدني]" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">نوع المشاركة</span>
                <select
                  value={participationMode}
                  onChange={(e) => setParticipationMode(e.target.value as PeParticipationMode)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  <option value="athlete">لاعب ميداني (يخضع لفحص الإعفاء)</option>
                  <option value="safe_role">دور تشاركي آمن</option>
                </select>
              </label>

              {participationMode === "safe_role" ? (
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[11px] font-bold text-slate-700">الدور التشاركي الآمن</span>
                  <select
                    value={selectedSafeRoleId}
                    onChange={(e) => setSelectedSafeRoleId(e.target.value as PeSafeRoleId)}
                    className="min-h-11 w-full rounded-xl border border-emerald-300 bg-emerald-50/40 px-3 text-xs font-bold text-[#0D5C46]"
                  >
                    {PE_SAFE_PARTICIPATORY_ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.labelAr}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold text-slate-700">رقم القميص (اختياري)</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={jerseyNumber}
                    onChange={(e) => setJerseyNumber(e.target.value)}
                    placeholder="10"
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  />
                </label>
              )}

              <div className={participationMode === "safe_role" ? "sm:col-span-3 flex justify-end" : "flex items-end"}>
                <button
                  type="submit"
                  disabled={!effectiveTournamentId || teams.length === 0 || studentAliases.length === 0 || isRegisteringRoster}
                  data-testid="register-roster-btn"
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50 sm:w-auto"
                >
                  <UserCheck className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  {isRegisteringRoster ? "جارٍ التسجيل..." : "تسجيل في القائمة"}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Registered Roster Badges */}
        {roster.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-black text-slate-800">
              قائمة المشاركين المسجلين ({formatPeNumber(roster.length, numeralMode)})
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {roster.map((member) => (
                <div
                  key={member.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                    member.participationMode === "safe_role"
                      ? "border-[#C8A24B]/50 bg-amber-50/50"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-black text-slate-950 truncate">{member.studentAliasCode}</p>
                    <p className="text-[11px] text-slate-600 truncate">{member.gradeSectionAr}</p>
                  </div>
                  {member.participationMode === "safe_role" ? (
                    <span className="shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-emerald-950">
                      دور آمن: {member.safeRoleAr ?? "مشارك آمن"}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                      لاعب{member.jerseyNumber ? ` #${formatPeNumber(member.jerseyNumber, numeralMode)}` : ""}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Match Scheduler + 409 Conflict Banner + Weather Postponement */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                جدول المباريات (منع تعارض الملاعب والحكام 409 + تأجيل الطقس)
              </h2>
              <p className="text-xs text-slate-600">
                يحظر النظام تلقائيًا حجز نفس الملعب أو نفس الحكم في نفس التاريخ والحصة (409 CONFLICT)، ويدعم تأجيل مباريات اليوم بسبب موجة الحر أو الغبار أو الأمطار.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-black text-slate-800">
            {formatPeCount(matches.length, "match", numeralMode)}
          </span>
        </div>

        {/* 409 Court / Referee Conflict Banner */}
        {scheduleConflictMessage && (
          <div
            role="alert"
            data-testid="pe-match-schedule-conflict"
            className="flex items-start justify-between gap-3 rounded-xl border-2 border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-950"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <p className="font-bold leading-6">{formatPeText(scheduleConflictMessage, numeralMode)}</p>
            </div>
            <button
              type="button"
              aria-label="إغلاق تنبيه تعارض الجدولة"
              onClick={onDismissScheduleConflict}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-rose-800 hover:bg-rose-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Schedule Match Form */}
          <form
            onSubmit={handleScheduleMatchSubmit}
            className="space-y-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 lg:col-span-7"
          >
            <h3 className="text-xs font-black text-slate-900">جدولة مباراة جديدة</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الفريق الأول</span>
                <select
                  value={homeTeamId || String(teams[0]?.id ?? "")}
                  onChange={(e) => setHomeTeamId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  {teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
                      {tm.teamNameAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الفريق الثاني</span>
                <select
                  value={awayTeamId || String(teams[1]?.id ?? teams[0]?.id ?? "")}
                  onChange={(e) => setAwayTeamId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  {teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
                      {tm.teamNameAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الملعب / الصالة</span>
                <input
                  type="text"
                  required
                  value={courtLabel}
                  onChange={(e) => setCourtLabel(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">الحصة / الفترة</span>
                <select
                  value={scheduledPeriodSlot}
                  onChange={(e) => setScheduledPeriodSlot(e.target.value as PePeriodSlot)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                >
                  {PE_PERIOD_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {PE_PERIOD_SLOT_LABELS_AR[slot]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">التاريخ</span>
                <input
                  type="date"
                  required
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-slate-700">معرّف الحكم (اختياري)</span>
                <input
                  type="number"
                  min={1}
                  value={refereeUserIdText}
                  onChange={(e) => setRefereeUserIdText(e.target.value)}
                  placeholder="معرّف المعلم الحكم"
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={!effectiveTournamentId || teams.length < 2 || isSchedulingMatch}
              data-testid="schedule-match-btn"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <CalendarClock className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSchedulingMatch ? "جارٍ الجدولة..." : "اعتماد موعد المباراة"}
            </button>
          </form>

          {/* Weather / Heatwave Bulk Postponement Panel */}
          <div
            data-testid="pe-weather-postpone-section"
            className="space-y-3 rounded-xl border border-orange-200 bg-orange-50/50 p-4 lg:col-span-5"
          >
            <div className="flex items-center gap-2">
              <CloudSunRain className="h-5 w-5 text-orange-700" aria-hidden="true" />
              <h3 className="text-xs font-black text-orange-950">
                تأجيل المباريات بسبب الطقس أو موجة الحر
              </h3>
            </div>
            <p className="text-[11px] leading-5 text-orange-900">
              يُرحّل جميع المباريات المجدولة في التاريخ المحدد تلقائيًا إلى أقرب يوم دراسي سعودي (مع تخطي الجمعة والسبت).
            </p>
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-orange-950">سبب التأجيل</span>
              <select
                value={weatherReason}
                onChange={(e) => setWeatherReason(e.target.value as PeWeatherPostponeReason)}
                className="min-h-11 w-full rounded-xl border border-orange-300 bg-white px-3 text-xs font-semibold text-slate-900"
              >
                {PE_WEATHER_POSTPONE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {PE_WEATHER_POSTPONE_LABELS_AR[r]}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-orange-950">تاريخ المباريات</span>
                <input
                  type="date"
                  value={weatherDate}
                  onChange={(e) => setWeatherDate(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-orange-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-orange-950">ترحيل (أيام دراسية)</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={shiftDays}
                  onChange={(e) => setShiftDays(Math.max(1, Number(e.target.value) || 1))}
                  className="min-h-11 w-full rounded-xl border border-orange-300 bg-white px-2.5 text-xs text-slate-900"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={!effectiveTournamentId || isPostponingWeather}
              data-testid="postpone-weather-btn"
              onClick={() =>
                effectiveTournamentId &&
                void onPostponeWeather({
                  tournamentId: effectiveTournamentId,
                  fromDate: weatherDate,
                  reason: weatherReason,
                  shiftSchoolDays: shiftDays,
                })
              }
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-orange-700 px-4 text-xs font-black text-white shadow-xs hover:bg-orange-800 disabled:opacity-50"
            >
              <CloudSunRain className="h-4 w-4" aria-hidden="true" />
              {isPostponingWeather ? "جارٍ الترحيل..." : "تأجيل مباريات اليوم بسبب الطقس / موجة الحر"}
            </button>
          </div>
        </div>

        {/* Matches List + Inline Result Entry */}
        {matches.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-xs font-black text-slate-900">المباريات المجدولة والمكتملة</h3>
            <div className="space-y-2">
              {matches.map((m) => {
                const draft = scoreDrafts[m.id] ?? {
                  home: m.homeScore !== null ? String(m.homeScore) : "0",
                  away: m.awayScore !== null ? String(m.awayScore) : "0",
                };
                return (
                  <div
                    key={m.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-black text-slate-950">
                          {m.homeTeamNameAr} <span className="text-[#C8A24B]">×</span> {m.awayTeamNameAr}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${PE_MATCH_STATUS_TONES[m.status]}`}
                        >
                          {PE_MATCH_STATUS_LABELS_AR[m.status]}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {m.courtLabel} · {formatPeDateAr(m.scheduledDate, numeralMode)} ·{" "}
                        {PE_PERIOD_SLOT_LABELS_AR[m.scheduledPeriodSlot]}
                        {m.postponementReason ? ` · ${PE_WEATHER_POSTPONE_LABELS_AR[m.postponementReason]}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={99}
                        aria-label={`أهداف ${m.homeTeamNameAr}`}
                        value={draft.home}
                        onChange={(e) =>
                          setScoreDrafts((prev) => ({
                            ...prev,
                            [m.id]: { ...draft, home: e.target.value },
                          }))
                        }
                        className="h-10 w-14 rounded-lg border border-slate-300 text-center text-xs font-black text-slate-900"
                      />
                      <span className="text-xs font-black text-slate-500">-</span>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        aria-label={`أهداف ${m.awayTeamNameAr}`}
                        value={draft.away}
                        onChange={(e) =>
                          setScoreDrafts((prev) => ({
                            ...prev,
                            [m.id]: { ...draft, away: e.target.value },
                          }))
                        }
                        className="h-10 w-14 rounded-lg border border-slate-300 text-center text-xs font-black text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={isRecordingResult}
                        onClick={() =>
                          void onRecordMatchResult({
                            matchId: m.id,
                            homeScore: Math.max(0, Number(draft.home) || 0),
                            awayScore: Math.max(0, Number(draft.away) || 0),
                            status: "completed",
                          })
                        }
                        className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                        رصد النتيجة
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 4. Deterministic Standings Table with Tie-Breakers */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black text-slate-950">
              جدول الترتيب العام ومعايير فضّ التعادل
            </h2>
            <p className="text-xs text-slate-600">
              الترتيب الحتمي: النقاط ← فارق الأهداف ← الأهداف المسجلة ← المواجهات المباشرة ← اللعب النظيف.
            </p>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="جدول ترتيب الدوري المدرسي ومعايير فض التعادل"
          className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
        >
          <table
            className="w-full min-w-[680px] border-collapse text-right text-xs"
            data-testid="pe-standings-table"
          >
            <caption className="sr-only">ترتيب الفرق في الدوري المدرسي وفق النقاط وفارق الأهداف واللعب النظيف</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr className="border-b border-slate-200">
                <th scope="col" className="px-3 py-2.5 font-black">المركز</th>
                <th scope="col" className="px-3 py-2.5 font-black">الفريق</th>
                <th scope="col" className="px-3 py-2.5 font-black">لعب</th>
                <th scope="col" className="px-3 py-2.5 font-black">فاز / تعادل / خسر</th>
                <th scope="col" className="px-3 py-2.5 font-black">له / عليه (الفارق)</th>
                <th scope="col" className="px-3 py-2.5 font-black">اللعب النظيف</th>
                <th scope="col" className="px-3 py-2.5 font-black">النقاط</th>
                <th scope="col" className="px-3 py-2.5 font-black">فضّ التعادل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {standings.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    أضف الفرق وارصد نتائج المباريات ليظهر جدول الترتيب العام تلقائيًا.
                  </td>
                </tr>
              ) : (
                standings.map((row) => (
                  <tr key={row.teamId} className={row.rank === 1 ? "bg-emerald-50/50" : "hover:bg-slate-50/70"}>
                    <th scope="row" className="px-3 py-3 font-black text-[#0D5C46]">
                      {formatPeNumber(row.rank, numeralMode)}
                    </th>
                    <td className="px-3 py-3">
                      <p className="font-black text-slate-950">{row.teamNameAr}</p>
                      <p className="text-[11px] text-slate-500">{row.gradeSection}</p>
                    </td>
                    <td className="px-3 py-3 font-bold tabular-nums">{formatPeNumber(row.played, numeralMode)}</td>
                    <td className="px-3 py-3 tabular-nums">
                      {formatPeNumber(row.won, numeralMode)} / {formatPeNumber(row.drawn, numeralMode)} /{" "}
                      {formatPeNumber(row.lost, numeralMode)}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {formatPeNumber(row.goalsFor, numeralMode)} / {formatPeNumber(row.goalsAgainst, numeralMode)} (
                      {row.goalDiff >= 0 ? "+" : ""}
                      {formatPeNumber(row.goalDiff, numeralMode)})
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {row.fairPlayDeductions === 0 ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                          نقي (٠)
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                          -{formatPeNumber(row.fairPlayDeductions, numeralMode)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-sm font-black text-[#0D5C46] tabular-nums">
                      {formatPeNumber(row.points, numeralMode)}
                    </td>
                    <td className="px-3 py-3">
                      {row.tieBreakerUsed ? (
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-black ${
                            row.requiresPlayoffOrDraw
                              ? "bg-amber-100 text-amber-950"
                              : "bg-slate-100 text-slate-800"
                          }`}
                        >
                          {PE_TIE_BREAKER_LABELS_AR[row.tieBreakerUsed]}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

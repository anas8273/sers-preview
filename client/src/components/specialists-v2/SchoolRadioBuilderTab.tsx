/**
 * Activity & Culture Tab 3 — الإذاعة المدرسية (act_radio_episodes)
 * - MySQL-backed episode builder with structured segments & readiness score
 * - Optimistic `revision` 409 conflict recovery banner
 * - 1-click A4 Arabic RTL Script PDF export (`headerMode: "commercial"`)
 */
import { useState } from "react";
import { Download, Plus, Radio, Trash2 } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  RADIO_EPISODE_STATUSES,
  computeRadioEpisodeReadiness,
  type RadioEpisodeSegment,
  type RadioEpisodeStatus,
} from "@shared/specialist-deepening-contracts";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import {
  RADIO_EPISODE_STATUS_LABELS_AR,
  RADIO_STATUS_TONES,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type { RadioEpisodeView } from "./specialists-v2-ui-types";

export interface SaveRadioEpisodePayload {
  episodeId?: number;
  expectedRevision?: number;
  titleAr: string;
  episodeDateIso: string;
  themeTopicAr: string;
  gradeScopeAr?: string;
  supervisorNameAr?: string;
  segments: RadioEpisodeSegment[];
  status?: RadioEpisodeStatus;
}

export interface SchoolRadioBuilderTabProps {
  episodes: readonly RadioEpisodeView[];
  conflictAlert: ExtractedSpecialistS13Error | null;
  downloadingEpisodeId: number | null;
  numeralMode: NumeralMode;
  isSaving?: boolean;
  isUpdatingStatus?: boolean;
  isReloadingConflict?: boolean;
  onSaveEpisode: (payload: SaveRadioEpisodePayload) => void | Promise<void>;
  onUpdateStatus: (episodeId: number, status: RadioEpisodeStatus) => void | Promise<void>;
  onExportScriptPdf: (episodeId: number) => void | Promise<void>;
  onReloadFromServer: () => void | Promise<void>;
  onDismissConflict: () => void;
}

const DEFAULT_SEGMENTS: RadioEpisodeSegment[] = [
  {
    id: "seg-1",
    kind: "quran",
    titleAr: "القرآن الكريم",
    presenterNameAr: "الطالب عبدالرحمن السبيعي",
    scriptAr: "خير ما نستهل به إذاعتنا الصباحية آيات عطرة من الذكر الحكيم يتلوها الطالب.",
    durationMinutes: 2,
  },
  {
    id: "seg-2",
    kind: "hadith",
    titleAr: "الحديث الشريف",
    presenterNameAr: "الطالب سلمان الدوسري",
    scriptAr: "مع هدي النبي ﷺ وحديث شريف يحث على الإتقان والانضباط وطلب العلم.",
    durationMinutes: 2,
  },
  {
    id: "seg-3",
    kind: "topic",
    titleAr: "كلمة الصباح والقيمة الأسبوعية",
    presenterNameAr: "الطالب تركي القحطاني",
    scriptAr: "الانضباط المدرسي والمبادرة الإيجابية يصنعان بيئة تعليمية محفزة للتميز والإبداع.",
    durationMinutes: 3,
  },
];

export function SchoolRadioBuilderTab({
  episodes,
  conflictAlert,
  downloadingEpisodeId,
  numeralMode,
  isSaving = false,
  isUpdatingStatus = false,
  isReloadingConflict = false,
  onSaveEpisode,
  onUpdateStatus,
  onExportScriptPdf,
  onReloadFromServer,
  onDismissConflict,
}: SchoolRadioBuilderTabProps) {
  const [editingEpisodeId, setEditingEpisodeId] = useState<number | undefined>(undefined);
  const [expectedRevision, setExpectedRevision] = useState<number | undefined>(undefined);
  const [titleAr, setTitleAr] = useState("إذاعة الصباح — قيمة الانضباط والمسؤولية");
  const [episodeDateIso, setEpisodeDateIso] = useState("2026-12-29");
  const [themeTopicAr, setThemeTopicAr] = useState("الانضباط المدرسي وجودة التعلم");
  const [gradeScopeAr, setGradeScopeAr] = useState("جميع الصفوف");
  const [supervisorNameAr, setSupervisorNameAr] = useState("أ. بندر الحربي");
  const [segments, setSegments] = useState<RadioEpisodeSegment[]>(DEFAULT_SEGMENTS);

  const liveReadiness = computeRadioEpisodeReadiness(segments);

  function addSegment() {
    setSegments((prev) => [
      ...prev,
      {
        id: `seg-${prev.length + 1}-${Date.now()}`,
        kind: "wisdom",
        titleAr: "فقرة إضافية",
        presenterNameAr: "طالب مشارك",
        scriptAr: "نص إذاعي تربوي ملهم يدعم القيم الوطنية والانضباط المدرسي.",
        durationMinutes: 2,
      },
    ]);
  }

  function updateSegment(idx: number, patch: Partial<RadioEpisodeSegment>) {
    setSegments((prev) => prev.map((seg, i) => (i === idx ? { ...seg, ...patch } : seg)));
  }

  function removeSegment(idx: number) {
    setSegments((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  }

  function loadEpisodeIntoEditor(ep: RadioEpisodeView) {
    setEditingEpisodeId(ep.id);
    setExpectedRevision(ep.revision);
    setTitleAr(ep.titleAr);
    setEpisodeDateIso(ep.episodeDateIso);
    setThemeTopicAr(ep.themeTopicAr);
    setGradeScopeAr(ep.gradeScopeAr ?? "");
    setSupervisorNameAr(ep.supervisorNameAr ?? "");
    setSegments(ep.segments.length > 0 ? [...ep.segments] : DEFAULT_SEGMENTS);
  }

  function resetNewEpisode() {
    setEditingEpisodeId(undefined);
    setExpectedRevision(undefined);
    setTitleAr("إذاعة الصباح — التميز والإبداع");
    setSegments(DEFAULT_SEGMENTS);
  }

  return (
    <div className="space-y-6" data-testid="school-radio-builder-tab">
      {conflictAlert && (
        <div data-testid="radio-revision-conflict-409-banner">
          <ConflictRecoveryAlert
            title={formatS13Text(conflictAlert.titleAr, numeralMode)}
            message={formatS13Text(conflictAlert.messageAr, numeralMode)}
            reloadLabel="تحديث الحلقات من الخادم"
            isReloading={isReloadingConflict}
            onReload={onReloadFromServer}
            onDismiss={onDismissConflict}
          />
        </div>
      )}

      {/* Episode Builder Form */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Radio className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                منشئ حلقات الإذاعة المدرسية (MySQL + تصدير نص A4 PDF)
              </h2>
              <p className="text-xs text-slate-600">
                جاهزية النص الحالية:{" "}
                <strong className="text-[#0D5C46] tabular-nums">
                  {formatS13Number(liveReadiness, numeralMode)}%
                </strong>{" "}
                ({formatS13Count(segments.length, "segment", numeralMode)})
              </p>
            </div>
          </div>
          {editingEpisodeId && (
            <button
              type="button"
              onClick={resetNewEpisode}
              className="min-h-9 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              إنشاء حلقة جديدة بدلًا من التعديل
            </button>
          )}
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onSaveEpisode({
              episodeId: editingEpisodeId,
              expectedRevision,
              titleAr: titleAr.trim() || "إذاعة صباحية",
              episodeDateIso,
              themeTopicAr: themeTopicAr.trim() || "قيمة تربوية",
              gradeScopeAr: gradeScopeAr.trim() || undefined,
              supervisorNameAr: supervisorNameAr.trim() || undefined,
              segments,
            });
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-bold text-slate-700 sm:col-span-2">
              عنوان الحلقة الإذاعية
              <input
                type="text"
                required
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              تاريخ البث
              <input
                type="date"
                required
                value={episodeDateIso}
                onChange={(e) => setEpisodeDateIso(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              الموضوع / القيمة الأسبوعية
              <input
                type="text"
                required
                value={themeTopicAr}
                onChange={(e) => setThemeTopicAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              الفئة / الصف المنفّذ
              <input
                type="text"
                value={gradeScopeAr}
                onChange={(e) => setGradeScopeAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              المشرف على الإذاعة
              <input
                type="text"
                value={supervisorNameAr}
                onChange={(e) => setSupervisorNameAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
          </div>

          {/* Segments Editor */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-black text-slate-900">فقرات الحلقة الإذاعية</h3>
              <button
                type="button"
                onClick={addSegment}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#0D5C46] bg-emerald-50 px-3 text-[11px] font-black text-[#0D5C46] hover:bg-emerald-100"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                إضافة فقرة
              </button>
            </div>

            {segments.map((seg, idx) => (
              <div
                key={seg.id}
                className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-[#F8FAF9] p-3 sm:grid-cols-3"
              >
                <input
                  type="text"
                  aria-label={`عنوان الفقرة ${idx + 1}`}
                  value={seg.titleAr}
                  onChange={(e) => updateSegment(idx, { titleAr: e.target.value })}
                  placeholder="عنوان الفقرة"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
                />
                <input
                  type="text"
                  aria-label={`مقدم الفقرة ${idx + 1}`}
                  value={seg.presenterNameAr}
                  onChange={(e) => updateSegment(idx, { presenterNameAr: e.target.value })}
                  placeholder="اسم المقدم"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={15}
                    aria-label={`مدة الفقرة ${idx + 1} بالدقائق`}
                    value={seg.durationMinutes}
                    onChange={(e) =>
                      updateSegment(idx, { durationMinutes: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
                  />
                  <span className="text-[11px] text-slate-600">دقائق</span>
                  {segments.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeSegment(idx)}
                      aria-label={`حذف الفقرة ${idx + 1}`}
                      className="mr-auto inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  aria-label={`نص الفقرة ${idx + 1}`}
                  value={seg.scriptAr}
                  onChange={(e) => updateSegment(idx, { scriptAr: e.target.value })}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 sm:col-span-3"
                />
              </div>
            ))}
          </div>

          <button
            type="submit"
            disabled={isSaving}
            data-testid="save-radio-episode-btn"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isSaving
              ? "جارٍ الحفظ..."
              : editingEpisodeId
                ? "حفظ تعديل الحلقة الإذاعية"
                : "حفظ الحلقة الإذاعية في قاعدة البيانات"}
          </button>
        </form>
      </section>

      {/* Saved Episodes List with Status Update & 1-Click A4 PDF Export */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">أرشيف حلقات الإذاعة المدرسية</h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(episodes.length, "episode", numeralMode)}
          </span>
        </div>

        {episodes.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد حلقات إذاعية محفوظة بعد.
          </p>
        ) : (
          <div className="space-y-3">
            {episodes.map((ep) => (
              <article
                key={ep.id}
                data-testid={`radio-episode-card-${ep.id}`}
                className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-slate-950">{ep.titleAr}</span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black ${RADIO_STATUS_TONES[ep.status]}`}
                    >
                      {RADIO_EPISODE_STATUS_LABELS_AR[ep.status]}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                      Rev #{formatS13Number(ep.revision, numeralMode)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    {formatS13Number(ep.episodeDateIso, numeralMode)} · {ep.themeTopicAr} · الجاهزية:{" "}
                    <strong className="text-[#0D5C46] tabular-nums">
                      {formatS13Number(ep.readinessScore, numeralMode)}%
                    </strong>{" "}
                    · {formatS13Count(ep.segments.length, "segment", numeralMode)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`تحديث حالة الحلقة ${ep.id}`}
                    value={ep.status}
                    disabled={isUpdatingStatus}
                    onChange={(e) =>
                      void onUpdateStatus(ep.id, e.target.value as RadioEpisodeStatus)
                    }
                    className="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-800"
                  >
                    {RADIO_EPISODE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {RADIO_EPISODE_STATUS_LABELS_AR[st]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => loadEpisodeIntoEditor(ep)}
                    className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-black text-slate-800 hover:bg-slate-50"
                  >
                    تعديل
                  </button>

                  <button
                    type="button"
                    disabled={downloadingEpisodeId === ep.id}
                    data-testid={`export-radio-pdf-${ep.id}`}
                    onClick={() => void onExportScriptPdf(ep.id)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3.5 text-[11px] font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    {downloadingEpisodeId === ep.id ? "جارٍ التصدير..." : "تصدير نص A4 PDF"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

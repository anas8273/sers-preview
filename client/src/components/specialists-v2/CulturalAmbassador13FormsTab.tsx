/**
 * Activity & Culture Tab 4 — سفير الثقافة «حيّاك / نهتم بك» والشراكة الـ 13 نموذجًا (KS-12)
 * - Displays all 13 official partnership & cultural ambassador forms (`PRT-01..PRT-13`)
 * - 1-click A4 RTL PDF export for any form (`headerMode: "commercial"`)
 * - Create & archive school partnership records with dynamic fields
 */
import { useMemo, useState } from "react";
import { Download, FileText, Handshake, Plus, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PARTNERSHIP_FORMS_13,
  PARTNERSHIP_PROGRAM_TRACKS,
  type PartnershipFormCode,
  type PartnershipProgramTrack,
} from "@shared/specialist-deepening-contracts";
import {
  PARTNERSHIP_PROGRAM_TRACK_LABELS_AR,
  PARTNERSHIP_TRACK_TONES,
  formatS13Count,
  formatS13Number,
  formatS13Text,
} from "./specialists-v2-formatters";
import type { PartnershipRecordView } from "./specialists-v2-ui-types";

export interface CreatePartnershipRecordPayload {
  formCode: PartnershipFormCode;
  programTrack: PartnershipProgramTrack;
  titleAr: string;
  academicYear: string;
  eventDateIso: string;
  partnerNameAr?: string;
  ambassadorNameAr?: string;
  beneficiariesCount: number;
  summaryAr: string;
  formFields: Record<string, string>;
}

export interface CulturalAmbassador13FormsTabProps {
  records: readonly PartnershipRecordView[];
  downloadingFormCode: PartnershipFormCode | null;
  numeralMode: NumeralMode;
  isCreating?: boolean;
  onCreateRecord: (payload: CreatePartnershipRecordPayload) => void | Promise<void>;
  onExportFormPdf: (params: {
    formCode: PartnershipFormCode;
    recordId?: number;
  }) => void | Promise<void>;
}

export function CulturalAmbassador13FormsTab({
  records,
  downloadingFormCode,
  numeralMode,
  isCreating = false,
  onCreateRecord,
  onExportFormPdf,
}: CulturalAmbassador13FormsTabProps) {
  const [trackFilter, setTrackFilter] = useState<PartnershipProgramTrack | "all">("all");
  const [selectedFormCode, setSelectedFormCode] = useState<PartnershipFormCode>("PRT-02");
  const [titleAr, setTitleAr] = useState("مبادرة استقبال المنسوبين والترحيب — حيّاك 1448هـ");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [eventDateIso, setEventDateIso] = useState("2026-12-28");
  const [partnerNameAr, setPartnerNameAr] = useState("مجلس الشراكة الأسرية والمجتمعية");
  const [ambassadorNameAr, setAmbassadorNameAr] = useState("أ. نورة الدوسري — سفير الثقافة");
  const [beneficiariesCount, setBeneficiariesCount] = useState<number>(65);
  const [summaryAr, setSummaryAr] = useState(
    "توثيق تنفيذ مبادرة «حيّاك / نهتم بك» لتعزيز بيئة العمل الإيجابية وجودة الحياة المدرسية ورفع رضا المستفيدين.",
  );
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});

  const filteredForms = useMemo(
    () =>
      trackFilter === "all"
        ? PARTNERSHIP_FORMS_13
        : PARTNERSHIP_FORMS_13.filter((f) => f.track === trackFilter),
    [trackFilter],
  );

  const activeFormMeta =
    PARTNERSHIP_FORMS_13.find((f) => f.code === selectedFormCode) ?? PARTNERSHIP_FORMS_13[0];

  return (
    <div className="space-y-6" data-testid="cultural-ambassador-13-forms-tab">
      {/* All 13 Forms Grid (PRT-01..PRT-13) with 1-Click A4 PDF Export */}
      <section className="space-y-4 rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Handshake className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                سفير الثقافة «حيّاك / نهتم بك» وحزمة الشراكة الـ {formatS13Number(13, numeralMode)} نموذجًا (KS-12)
              </h2>
              <p className="text-xs text-slate-600">
                صدّر أي نموذج من النماذج الـ 13 (PRT-01..PRT-13) كملف A4 PDF رسمي بترويسة المدرسة بنقرة واحدة.
              </p>
            </div>
          </div>

          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="تصفية نماذج الشراكة الـ 13 حسب المسار"
          >
            <button
              type="button"
              aria-pressed={trackFilter === "all"}
              onClick={() => setTrackFilter("all")}
              className={`min-h-9 rounded-lg px-3 text-xs font-black transition ${
                trackFilter === "all"
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]"
              }`}
            >
              الكل ({formatS13Number(13, numeralMode)})
            </button>
            {PARTNERSHIP_PROGRAM_TRACKS.map((tr) => (
              <button
                key={tr}
                type="button"
                aria-pressed={trackFilter === tr}
                onClick={() => setTrackFilter(tr)}
                className={`min-h-9 rounded-lg px-3 text-xs font-black transition ${
                  trackFilter === tr
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]"
                }`}
              >
                {tr === "hayyak"
                  ? "حيّاك"
                  : tr === "nahtam_bik"
                    ? "نهتم بك"
                    : tr === "family_partnership"
                      ? "الشراكة الأسرية"
                      : "المجتمعية"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="partnership-forms-13-grid">
          {filteredForms.map((form) => {
            const isSelected = selectedFormCode === form.code;
            const isDownloading = downloadingFormCode === form.code;
            return (
              <article
                key={form.code}
                data-testid={`partnership-form-card-${form.code}`}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 text-xs transition ${
                  isSelected
                    ? "border-[#0D5C46] bg-emerald-50/50"
                    : "border-slate-200 bg-[#F8FAF9]"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-[#0D5C46] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#F3DFA2]">
                      {form.code}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PARTNERSHIP_TRACK_TONES[form.track]}`}
                      >
                        {form.trackLabelAr}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                        {form.etecIndicator}
                      </span>
                    </div>
                  </div>
                  <h3 className="text-sm font-black text-slate-950">
                    {formatS13Text(form.titleAr, numeralMode)}
                  </h3>
                  <p className="text-[11px] leading-5 text-slate-600">
                    {formatS13Text(form.summaryAr, numeralMode)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFormCode(form.code);
                      setTitleAr(form.titleAr);
                    }}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-[11px] font-black text-slate-800 hover:border-[#0D5C46]"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                    تعبئة وتوثيق
                  </button>

                  <button
                    type="button"
                    disabled={isDownloading}
                    data-testid={`export-partnership-pdf-${form.code}`}
                    onClick={() => void onExportFormPdf({ formCode: form.code })}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-[11px] font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    {isDownloading ? "جارٍ التصدير..." : "تصدير A4 PDF"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Create Saved Partnership / Cultural Ambassador Record */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-slate-950">
              توثيق سجل جديد على النموذج ({activeFormMeta.code} — {activeFormMeta.titleAr})
            </h3>
            <p className="text-xs text-slate-600">
              المسار: {PARTNERSHIP_PROGRAM_TRACK_LABELS_AR[activeFormMeta.track]} · مؤشر الجودة:{" "}
              {activeFormMeta.etecIndicator}
            </p>
          </div>
          <Sparkles className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const cleanedFields: Record<string, string> = {};
            for (const f of activeFormMeta.defaultFieldKeys) {
              const val = fieldValues[f.key]?.trim();
              if (val) cleanedFields[f.key] = val;
            }
            void onCreateRecord({
              formCode: activeFormMeta.code,
              programTrack: activeFormMeta.track,
              titleAr: titleAr.trim() || activeFormMeta.titleAr,
              academicYear: academicYear.trim() || "1448هـ",
              eventDateIso,
              partnerNameAr: partnerNameAr.trim() || undefined,
              ambassadorNameAr: ambassadorNameAr.trim() || undefined,
              beneficiariesCount: Math.max(0, Number(beneficiariesCount) || 0),
              summaryAr: summaryAr.trim() || activeFormMeta.summaryAr,
              formFields: cleanedFields,
            });
          }}
        >
          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            عنوان المبادرة / الوثيقة
            <input
              type="text"
              required
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            التاريخ
            <input
              type="date"
              required
              value={eventDateIso}
              onChange={(e) => setEventDateIso(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700">
            اسم الجهة الشريكة / المجلس
            <input
              type="text"
              value={partnerNameAr}
              onChange={(e) => setPartnerNameAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            سفير الثقافة / منسق الشراكة
            <input
              type="text"
              value={ambassadorNameAr}
              onChange={(e) => setAmbassadorNameAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-bold text-slate-700">
              المستفيدون
              <input
                type="number"
                min={0}
                value={beneficiariesCount}
                onChange={(e) => setBeneficiariesCount(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              العام الدراسي
              <input
                type="text"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
          </div>

          {activeFormMeta.defaultFieldKeys.map((field) => (
            <label key={field.key} className="text-xs font-bold text-slate-700">
              {field.labelAr}
              <input
                type="text"
                value={fieldValues[field.key] ?? ""}
                onChange={(e) =>
                  setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </label>
          ))}

          <label className="text-xs font-bold text-slate-700 sm:col-span-2 lg:col-span-3">
            الملخص التنفيذي والأثر
            <textarea
              rows={2}
              required
              value={summaryAr}
              onChange={(e) => setSummaryAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <div className="sm:col-span-2 lg:col-span-3">
            <button
              type="submit"
              disabled={isCreating}
              data-testid="create-partnership-record-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreating ? "جارٍ الحفظ..." : `حفظ السجل في أرشيف ${activeFormMeta.code}`}
            </button>
          </div>
        </form>
      </section>

      {/* Saved Records List */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">
            سجلات سفير الثقافة والشراكة المحفوظة
          </h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(records.length, "record", numeralMode)}
          </span>
        </div>

        {records.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد سجلات شراكة محفوظة بعد؛ يمكنك التصدير الفوري لأي نموذج أعلاه أو حفظ سجل موثّق.
          </p>
        ) : (
          <div className="space-y-2.5">
            {records.map((rec) => (
              <article
                key={rec.id}
                className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#0D5C46] px-2 py-0.5 font-mono text-[10px] font-black text-[#F3DFA2]">
                      {rec.formCode}
                    </span>
                    <span className="font-black text-slate-950">{rec.titleAr}</span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    {formatS13Number(rec.eventDateIso, numeralMode)} · المستفيدون:{" "}
                    {formatS13Number(rec.beneficiariesCount, numeralMode)}
                    {rec.partnerNameAr ? ` · الشريك: ${rec.partnerNameAr}` : ""}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={downloadingFormCode === rec.formCode}
                  onClick={() =>
                    void onExportFormPdf({ formCode: rec.formCode, recordId: rec.id })
                  }
                  className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3.5 text-[11px] font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  تصدير هذا السجل PDF
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

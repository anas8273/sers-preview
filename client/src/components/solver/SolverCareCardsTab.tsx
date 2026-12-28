/**
 * Tab 4 — بطاقات الرعاية (`Care Cards` — خصوصية تامة وفق PDPL)
 * - Strictly non-medical operational scheduling rules:
 *   `إعفاء من الحصة الأولى`, `إعفاء من الحصة الأخيرة`, `دور أرضي فقط`, `حد أقصى 3 حصص متتالية`, `حد أقصى 4 حصص يوميًا`, `أولوية اليوم الذهبي`
 * - Prominent PDPL zero-diagnosis assurance + live client-side `containsMedicalDiagnosisLeak` guard
 * - Admin/Principal/VP-only access boundary display
 */
import { useState } from "react";
import {
  AlertTriangle,
  HeartHandshake,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { containsMedicalDiagnosisLeak } from "@shared/school-health-contracts";
import {
  CARE_CARD_PRIORITY_LABELS_AR,
  CARE_CARD_RULE_CODES,
  CARE_CARD_RULE_DESCRIPTIONS_AR,
  CARE_CARD_RULE_LABELS_AR,
  type CareCardPriorityLevel,
  type CareCardRuleCode,
} from "@shared/hs-tracks-solver-contracts";
import {
  formatSolverCount,
  formatSolverText,
  getCareCardPriorityBadgeClass,
} from "./solver-formatters";
import type { CareCardRecordView } from "./solver-ui-types";

export interface SaveCareCardSubmission {
  teacherNameAr: string;
  teacherKey?: string;
  ruleCode: CareCardRuleCode;
  priorityLevel: CareCardPriorityLevel;
  operationalNoteAr?: string;
  isActive: boolean;
}

export interface SolverCareCardsTabProps {
  cards: CareCardRecordView[];
  teacherSuggestions: Array<{ key: string; nameAr: string }>;
  numeralMode: NumeralMode;
  adminForbiddenMessage?: string | null;
  serverDiagnosisBlockedMessage?: string | null;
  isSaving?: boolean;
  deletingCardId?: number | null;
  onSaveCareCard: (input: SaveCareCardSubmission) => void | Promise<void>;
  onToggleCardActive: (card: CareCardRecordView) => void | Promise<void>;
  onDeleteCareCard: (careCardId: number) => void | Promise<void>;
}

export function SolverCareCardsTab({
  cards,
  teacherSuggestions,
  numeralMode,
  adminForbiddenMessage,
  serverDiagnosisBlockedMessage,
  isSaving = false,
  deletingCardId = null,
  onSaveCareCard,
  onToggleCardActive,
  onDeleteCareCard,
}: SolverCareCardsTabProps) {
  const [teacherNameAr, setTeacherNameAr] = useState("");
  const [ruleCode, setRuleCode] = useState<CareCardRuleCode>("no_period_1");
  const [priorityLevel, setPriorityLevel] = useState<CareCardPriorityLevel>("hard");
  const [operationalNoteAr, setOperationalNoteAr] = useState("");

  const hasClientDiagnosisLeak = containsMedicalDiagnosisLeak(operationalNoteAr);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherNameAr.trim() || hasClientDiagnosisLeak) return;

    const matchedTeacher = teacherSuggestions.find(
      (t) => t.nameAr.trim() === teacherNameAr.trim(),
    );

    await onSaveCareCard({
      teacherNameAr: teacherNameAr.trim(),
      teacherKey: matchedTeacher?.key,
      ruleCode,
      priorityLevel,
      operationalNoteAr: operationalNoteAr.trim() || undefined,
      isActive: true,
    });
    setTeacherNameAr("");
    setOperationalNoteAr("");
  };

  return (
    <div className="space-y-6" data-testid="solver-care-cards-tab">
      {/* Prominent PDPL Zero-Diagnosis Assurance Banner */}
      <section
        data-testid="care-cards-pdpl-assurance"
        className="rounded-2xl border border-[#0D5C46]/35 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-xs"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-[#F3DFA2]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-black">
                  بطاقات الرعاية التشغيلية (Care Cards) — خصوصية تامة وفق PDPL
                </h2>
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-black text-[#F3DFA2]">
                  صفر بيانات طبية أو تشخيصات
                </span>
              </div>
              <p className="text-xs leading-6 text-emerald-50/95">
                تخزّن بطاقات الرعاية <strong>قواعد جدولة تشغيلية فقط</strong> (مثل: إعفاء من الحصة الأولى، إعفاء من الحصة الأخيرة، قاعات الدور الأرضي فقط، أو حد أقصى ٣ حصص متتالية). يُحظر تقنيًا ونظاميًا إدخال أي تشخيص طبي أو حالة صحية أو دواء، ولا يطّلع على هذه البطاقات إلا مدير المدرسة أو الوكيل المعتمد.
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-950/50 px-3 py-1.5 text-xs font-black text-[#F3DFA2]">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {formatSolverCount(cards.filter((c) => c.isActive).length, "careCard", numeralMode)} نشطة
          </span>
        </div>
      </section>

      {adminForbiddenMessage && (
        <div
          role="alert"
          data-testid="care-cards-admin-forbidden-alert"
          className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs leading-6 text-rose-950"
        >
          <p className="font-black">وصول محظور (403) — خصوصية بطاقات الرعاية</p>
          <p className="mt-1">{formatSolverText(adminForbiddenMessage, numeralMode)}</p>
        </div>
      )}

      {serverDiagnosisBlockedMessage && (
        <div
          role="alert"
          data-testid="care-cards-diagnosis-blocked-alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
        >
          <p className="font-black">حاجز خصوصية PDPL: تم منع حفظ عبارة طبية/تشخيصية</p>
          <p className="mt-1">{formatSolverText(serverDiagnosisBlockedMessage, numeralMode)}</p>
        </div>
      )}

      {/* Create Care Card Form */}
      {!adminForbiddenMessage && (
        <form
          onSubmit={handleSubmit}
          data-testid="care-card-create-form"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center gap-2">
            <HeartHandshake className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950">إضافة بطاقة رعاية جدولة جديدة</h3>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">اسم المعلم / المعلمة</span>
              <input
                type="text"
                list="solver-care-teachers-list"
                value={teacherNameAr}
                onChange={(e) => setTeacherNameAr(e.target.value)}
                placeholder="مثال: أ. خالد العنزي"
                required
                data-testid="care-card-teacher-input"
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-900"
              />
              <datalist id="solver-care-teachers-list">
                {teacherSuggestions.map((t) => (
                  <option key={t.key} value={t.nameAr} />
                ))}
              </datalist>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">قاعدة الجدولة التشغيلية</span>
              <select
                aria-label="قاعدة الجدولة التشغيلية"
                data-testid="care-card-rule-select"
                value={ruleCode}
                onChange={(e) => setRuleCode(e.target.value as CareCardRuleCode)}
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
              >
                {CARE_CARD_RULE_CODES.map((code) => (
                  <option key={code} value={code}>
                    {CARE_CARD_RULE_LABELS_AR[code]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">مستوى الإلزام في المولد</span>
              <select
                aria-label="مستوى الإلزام في المولد"
                data-testid="care-card-priority-select"
                value={priorityLevel}
                onChange={(e) => setPriorityLevel(e.target.value as CareCardPriorityLevel)}
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
              >
                <option value="hard">{CARE_CARD_PRIORITY_LABELS_AR.hard}</option>
                <option value="soft">{CARE_CARD_PRIORITY_LABELS_AR.soft}</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2" aria-label="اختيار سريع لقواعد الرعاية الأساسية">
            {(
              [
                "no_period_1",
                "no_last_period",
                "ground_floor_only",
                "max_3_consecutive",
              ] as const
            ).map((quickCode) => {
              const active = ruleCode === quickCode;
              return (
                <button
                  key={quickCode}
                  type="button"
                  data-testid={`care-rule-chip-${quickCode}`}
                  onClick={() => setRuleCode(quickCode)}
                  className={`min-h-9 rounded-full border px-3 text-[11px] font-black transition ${
                    active
                      ? "border-[#0D5C46] bg-[#0D5C46] text-[#F3DFA2]"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50"
                  }`}
                >
                  {CARE_CARD_RULE_LABELS_AR[quickCode]}
                </button>
              );
            })}
          </div>

          <p className="rounded-xl bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
            <strong>أثر القاعدة المختارة:</strong>{" "}
            {formatSolverText(CARE_CARD_RULE_DESCRIPTIONS_AR[ruleCode], numeralMode)}
          </p>

          <label className="block space-y-1.5">
            <span className="text-xs font-black text-slate-800">
              ملاحظة تنظيمية تشغيلية (اختياري — يُمنع ذكر أي سبب طبي أو تشخيص)
            </span>
            <input
              type="text"
              value={operationalNoteAr}
              onChange={(e) => setOperationalNoteAr(e.target.value)}
              maxLength={280}
              placeholder="مثال: تنسيق جدولي معتمد من إدارة المدرسة طوال الفصل الأول"
              data-testid="care-card-note-input"
              className={`w-full min-h-11 rounded-xl border px-3.5 text-xs font-bold ${
                hasClientDiagnosisLeak
                  ? "border-rose-500 bg-rose-50 text-rose-950"
                  : "border-slate-300 bg-white text-slate-900"
              }`}
            />
            {hasClientDiagnosisLeak && (
              <p
                role="alert"
                data-testid="care-card-client-pdpl-warning"
                className="flex items-center gap-1.5 text-xs font-black text-rose-700"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                تنبيه PDPL: تم رصد مصطلح طبي أو تشخيصي في الملاحظة — يُرجى صياغة القاعدة بشكل تشغيلي بحت دون أي تفاصيل صحية.
              </p>
            )}
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving || hasClientDiagnosisLeak || !teacherNameAr.trim()}
              data-testid="save-care-card-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSaving ? "جارٍ الحفظ الآمن..." : "حفظ بطاقة الرعاية"}
            </button>
          </div>
        </form>
      )}

      {/* Care Cards List */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-950">
            بطاقات الرعاية المسجّلة ({formatSolverCount(cards.length, "careCard", numeralMode)})
          </h3>
          <span className="text-[11px] font-bold text-slate-500">
            تُطبَّق تلقائيًا في المولد الخوارزمي وفي ترميم منتصف الفصل
          </span>
        </div>

        {cards.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="care-cards-list">
            {cards.map((card) => (
              <article
                key={card.id}
                data-testid={`care-card-item-${card.id}`}
                className={`rounded-xl border p-4 transition ${
                  card.isActive
                    ? "border-emerald-200 bg-emerald-50/25"
                    : "border-slate-200 bg-slate-50/70 opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-black text-slate-950">{card.teacherNameAr}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${getCareCardPriorityBadgeClass(card.priorityLevel)}`}
                      >
                        {CARE_CARD_PRIORITY_LABELS_AR[card.priorityLevel]}
                      </span>
                    </div>
                    <p className="text-xs font-black text-[#0D5C46]">{card.ruleLabelAr}</p>
                    {card.operationalNoteAr && (
                      <p className="text-[11px] text-slate-600">
                        {formatSolverText(card.operationalNoteAr, numeralMode)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleCardActive(card)}
                      className={`min-h-9 rounded-lg border px-2.5 text-[11px] font-black transition ${
                        card.isActive
                          ? "border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-50"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {card.isActive ? "مفعّلة" : "معلّقة"}
                    </button>
                    <button
                      type="button"
                      aria-label={`حذف بطاقة الرعاية للمعلم ${card.teacherNameAr}`}
                      disabled={deletingCardId === card.id}
                      onClick={() => onDeleteCareCard(card.id)}
                      className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            لا توجد بطاقات رعاية مسجلة حاليًا — يمكنك إضافة قاعدة جدولة تشغيلية للمعلمين من النموذج أعلاه.
          </p>
        )}
      </section>
    </div>
  );
}

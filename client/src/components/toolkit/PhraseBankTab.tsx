/**
 * SERS v8.1-S8 (`C-01`) — 120+ Saudi Certificate & Training Phrase Bank
 * Features instant normalized Arabic search, category filter pills, 1-click copy,
 * and 1-click send to CertificateBuilder (`/certificates`).
 */
import { useMemo, useState } from "react";
import { Award, BookOpenCheck, Copy, ExternalLink, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitText,
  normalizeArabicSearch,
} from "./toolkit-formatters";
import type { CertificatePhraseItemView } from "./toolkit-ui-types";

export interface PhraseBankTabProps {
  phrases: readonly CertificatePhraseItemView[];
  numeralMode: NumeralMode;
  onSelectForCertificate?: (phrase: CertificatePhraseItemView) => void;
}

export function PhraseBankTab({
  phrases,
  numeralMode,
  onSelectForCertificate,
}: PhraseBankTabProps) {
  const [, navigate] = useLocation();
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  const categories = useMemo(() => {
    const map = new Map<string, { id: string; labelAr: string; count: number }>();
    for (const p of phrases) {
      const existing = map.get(p.categoryId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(p.categoryId, { id: p.categoryId, labelAr: p.categoryLabelAr, count: 1 });
      }
    }
    return Array.from(map.values());
  }, [phrases]);

  const filteredPhrases = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    return phrases.filter((p) => {
      if (selectedCategory !== "all" && p.categoryId !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = normalizeArabicSearch(
        `${p.titleAr} ${p.bodyAr} ${p.categoryLabelAr} ${p.audienceLabelAr} ${(p.tags ?? []).join(" ")}`,
      );
      return haystack.includes(q);
    });
  }, [phrases, searchQuery, selectedCategory]);

  async function handleCopyPhrase(phrase: CertificatePhraseItemView) {
    try {
      await navigator.clipboard.writeText(phrase.bodyAr);
      toast.success(`تم نسخ عبارة «${phrase.titleAr}» بنجاح.`);
    } catch {
      toast.error("تعذر النسخ التلقائي — يمكنك تحديد العبارة ونسخها.");
    }
  }

  function handleSendToCertificateBuilder(phrase: CertificatePhraseItemView) {
    if (onSelectForCertificate) {
      onSelectForCertificate(phrase);
      return;
    }
    const params = new URLSearchParams({
      reason: phrase.bodyAr,
      title: phrase.titleAr,
      source: "phrase-bank",
    });
    toast.success("تم نقل العبارة إلى منشئ الشهادات.");
    navigate(`/certificates?${params.toString()}`);
  }

  return (
    <section
      data-testid="phrase-bank-tab"
      aria-label="بنك عبارات الشهادات والتدريب"
      className="space-y-5"
    >
      {/* Header + Search */}
      <div className="rounded-2xl border border-[#C8A24B]/35 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
                <BookOpenCheck className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
                بنك عبارات الشهادات والتدريب الرسمي (C-01)
              </span>
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-black text-amber-900">
                {formatToolkitCount(phrases.length, "phrase", numeralMode)} معتمدة
              </span>
            </div>
            <h2 className="mt-2 text-lg font-black text-slate-950">
              ابحث فورًا وانسخ أو أرسل أي عبارة مباشرة إلى منشئ الشهادات
            </h2>
          </div>

          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="phrase-bank-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بالعربية: تفوق، نافس، تدريب، ولي أمر..."
              aria-label="بحث في بنك عبارات الشهادات"
              className="w-full rounded-xl border border-slate-300 bg-[#F8FAF9] py-2.5 pl-3 pr-9 text-xs text-slate-900 focus:border-[#0D5C46] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </div>
        </div>

        {/* Category filter pills */}
        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="تصفية حسب الفئة">
          <button
            type="button"
            aria-pressed={selectedCategory === "all"}
            onClick={() => setSelectedCategory("all")}
            className={`min-h-9 rounded-xl border px-3 text-xs font-bold transition ${
              selectedCategory === "all"
                ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                : "border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300"
            }`}
          >
            الكل ({formatToolkitNumber(phrases.length, numeralMode)})
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={selectedCategory === cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-9 rounded-xl border px-3 text-xs font-bold transition ${
                selectedCategory === cat.id
                  ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300"
              }`}
            >
              {cat.labelAr} ({formatToolkitNumber(cat.count, numeralMode)})
            </button>
          ))}
        </div>
      </div>

      {/* Results count */}
      <div className="flex items-center justify-between text-xs font-bold text-slate-600">
        <span>
          المعروض الآن:{" "}
          <strong className="text-[#0D5C46]">
            {formatToolkitCount(filteredPhrases.length, "phrase", numeralMode)}
          </strong>
        </span>
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory("all");
            }}
            className="font-bold text-[#0D5C46] underline"
          >
            إعادة ضبط البحث
          </button>
        )}
      </div>

      {/* Phrase Cards Grid */}
      {filteredPhrases.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[#C8A24B]" aria-hidden="true" />
          <p className="mt-2 text-sm font-black text-slate-900">لم يتم العثور على عبارات مطابقة</p>
          <p className="mt-1 text-xs text-slate-600">
            جرّب كلمة بحث أوسع مثل «شكر» أو «تدريب» أو «تفوق».
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredPhrases.slice(0, 60).map((phrase) => (
            <article
              key={phrase.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-[#C8A24B]/60"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-[#0D5C46]">
                    <Award className="h-3 w-3 text-[#C8A24B]" aria-hidden="true" />
                    {phrase.categoryLabelAr}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                    {phrase.audienceLabelAr}
                  </span>
                </div>
                <h3 className="mt-2 text-sm font-black text-slate-950">
                  {formatToolkitText(phrase.titleAr, numeralMode)}
                </h3>
                <p className="mt-1.5 text-xs leading-6 text-slate-700">
                  {formatToolkitText(phrase.bodyAr, numeralMode)}
                </p>
              </div>

              <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => void handleCopyPhrase(phrase)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
                >
                  <Copy className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                  نسخ العبارة
                </button>
                <button
                  type="button"
                  onClick={() => handleSendToCertificateBuilder(phrase)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white transition hover:bg-[#0A4A38]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  إرسال لمنشئ الشهادات
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {filteredPhrases.length > 60 && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-center text-xs font-bold text-[#0D5C46]">
          يتم عرض أول {formatToolkitNumber(60, numeralMode)} عبارة من أصل{" "}
          {formatToolkitCount(filteredPhrases.length, "phrase", numeralMode)} — استخدم شريط البحث أو الفئات للتصفية الفورية.
        </p>
      )}
    </section>
  );
}

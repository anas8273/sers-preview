import type { NumeralMode } from "@shared/arabic-plural";
import { Hash } from "lucide-react";

interface NumeralModeToggleProps {
  value: NumeralMode;
  onChange: (mode: NumeralMode) => void;
  tone?: "light" | "dark";
}

/** مفتاح نمط الأرقام (١٢٣ ⇄ 123) — مجموعة أزرار متاحة بلوحة المفاتيح. */
export function NumeralModeToggle({ value, onChange, tone = "light" }: NumeralModeToggleProps) {
  const base =
    "min-h-9 rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]";
  const active = tone === "dark" ? "bg-[#D4AF37] text-[#1A1404]" : "bg-[#0B4F4A] text-white";
  const idle = tone === "dark" ? "text-white/80 hover:bg-white/10" : "text-[#2D4541] hover:bg-[#F6F9F4]";
  return (
    <div
      role="group"
      aria-label="نمط الأرقام"
      className={`inline-flex items-center gap-1 rounded-xl border p-1 ${
        tone === "dark" ? "border-white/20 bg-white/5" : "border-[#B7CEB8] bg-white"
      }`}
    >
      <Hash className={`mx-1 h-3.5 w-3.5 ${tone === "dark" ? "text-[#D4AF37]" : "text-[#735208]"}`} aria-hidden="true" />
      <button
        type="button"
        aria-pressed={value === "arabic_indic"}
        onClick={() => onChange("arabic_indic")}
        className={`${base} ${value === "arabic_indic" ? active : idle}`}
      >
        ١٢٣
      </button>
      <button
        type="button"
        aria-pressed={value === "western"}
        onClick={() => onChange("western")}
        className={`${base} ${value === "western" ? active : idle}`}
      >
        123
      </button>
    </div>
  );
}

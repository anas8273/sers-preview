import React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import {
  getNextCycledThemeMode,
  useOptionalTheme,
  type ResolvedTheme,
  type ThemeMode,
} from "@/contexts/ThemeContext";

export interface ThemeModeOption {
  readonly value: ThemeMode;
  readonly label: string;
  readonly shortLabel: string;
}

export const THEME_MODE_OPTIONS: readonly ThemeModeOption[] = [
  { value: "light", label: "الوضع الفاتح", shortLabel: "فاتح" },
  { value: "dark", label: "الوضع الداكن", shortLabel: "داكن" },
  { value: "system", label: "تلقائي", shortLabel: "تلقائي" },
] as const;

export function getNextThemeMode(current: ThemeMode): ThemeMode {
  return getNextCycledThemeMode(current);
}

export function getThemeModeLabel(mode: ThemeMode, systemTheme: ResolvedTheme = "light"): string {
  if (mode === "dark") return "الوضع الداكن";
  if (mode === "light") return "الوضع الفاتح";
  return systemTheme === "dark" ? "تلقائي (داكن)" : "تلقائي (فاتح)";
}

export function getThemeToggleAriaLabel(
  mode: ThemeMode,
  systemTheme: ResolvedTheme = "light",
): string {
  const currentLabel = getThemeModeLabel(mode, systemTheme);
  const nextMode = getNextThemeMode(mode);
  const nextLabel =
    nextMode === "dark"
      ? "الوضع الداكن"
      : nextMode === "light"
        ? "الوضع الفاتح"
        : "الوضع التلقائي حسب النظام";
  return `المظهر الحالي: ${currentLabel} — اضغط للتبديل إلى ${nextLabel}`;
}

function ModeIcon({
  mode,
  className = "h-4 w-4 shrink-0",
}: {
  mode: ThemeMode;
  className?: string;
}) {
  if (mode === "dark") return <Moon className={className} aria-hidden="true" />;
  if (mode === "light") return <Sun className={className} aria-hidden="true" />;
  return <Monitor className={className} aria-hidden="true" />;
}

export interface DarkModeToggleProps {
  /** "cycle" renders a compact 1-click RTL switcher; "segmented" renders explicit 3-mode radio options. */
  variant?: "cycle" | "segmented";
  /** Optional custom test ID (defaults to "workspace-dark-mode-toggle"). */
  testId?: string;
  className?: string;
}

export default function DarkModeToggle({
  variant = "cycle",
  testId = "workspace-dark-mode-toggle",
  className = "",
}: DarkModeToggleProps) {
  const themeCtx = useOptionalTheme();
  const mode: ThemeMode = themeCtx?.mode ?? "light";
  const resolvedTheme: ResolvedTheme = themeCtx?.resolvedTheme ?? "light";
  const systemTheme: ResolvedTheme = themeCtx?.systemTheme ?? "light";
  const switchable = themeCtx?.switchable ?? true;

  if (!switchable) return null;

  if (variant === "segmented") {
    return (
      <div
        role="radiogroup"
        aria-label="اختيار مظهر المنصة"
        dir="rtl"
        data-testid={testId}
        data-theme-mode={mode}
        data-resolved-theme={resolvedTheme}
        className={`grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200/90 bg-slate-50/90 p-1 dark:border-emerald-800/70 dark:bg-[#081C1A] ${className}`}
      >
        {THEME_MODE_OPTIONS.map((option) => {
          const active = mode === option.value;
          const optionLabel =
            option.value === "system"
              ? `تلقائي (${systemTheme === "dark" ? "داكن حاليًا" : "فاتح حاليًا"})`
              : option.label;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={optionLabel}
              data-testid={`${testId}-${option.value}`}
              onClick={() => themeCtx?.setThemeMode(option.value)}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                active
                  ? "bg-[#0D5C46] text-white shadow-xs dark:bg-[#28B48F] dark:text-[#051412]"
                  : "text-slate-700 hover:bg-white hover:text-slate-950 dark:text-emerald-100/80 dark:hover:bg-[#10302C] dark:hover:text-[#F6F4EC]"
              }`}
            >
              <ModeIcon mode={option.value} className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{option.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const label = getThemeModeLabel(mode, systemTheme);
  const ariaLabel = getThemeToggleAriaLabel(mode, systemTheme);
  const nextMode = getNextThemeMode(mode);
  const nextBadge =
    nextMode === "dark" ? "داكن" : nextMode === "light" ? "فاتح" : "تلقائي";

  return (
    <button
      type="button"
      dir="rtl"
      onClick={() => themeCtx?.cycleThemeMode?.()}
      aria-label={ariaLabel}
      title={ariaLabel}
      data-testid={testId}
      data-theme-mode={mode}
      data-resolved-theme={resolvedTheme}
      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-xs text-slate-800 transition-colors hover:border-[#0D5C46]/40 hover:bg-white hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-emerald-800/70 dark:bg-[#0D2724] dark:text-[#F6F4EC] dark:hover:border-[#E2BE62]/60 dark:hover:bg-[#12332F] dark:focus-visible:ring-[#E2BE62] ${className}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-[#E2BE62]/15 dark:text-[#E2BE62]">
          <ModeIcon mode={mode} className="h-3.5 w-3.5 shrink-0" />
        </span>
        <span className="truncate font-bold">{label}</span>
      </span>
      <span className="shrink-0 rounded-md border border-slate-200/90 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:border-emerald-700/70 dark:bg-[#071A18] dark:text-[#E2BE62]">
        التالي: {nextBadge}
      </span>
    </button>
  );
}

/**
 * Tab 3 — الجرس وأذان المدينة والشاشة (`/kiosk`)
 * - Winter / Summer / Ramadan / Exam bell profiles (`BELL_SCHEDULE_MODES`)
 * - 15 Saudi Cities Adhan selector (`KS-10`: `SAUDI_CITIES_ADHAN` + live Dhuhr/Asr times)
 * - 3-Stage Complex Mode configuration (`KS-09`)
 * - Offline-ready Kiosk token generator/rotator & live preview link (`/kiosk/:token`)
 */
import { useMemo, useState } from "react";
import {
  Bell,
  CheckCircle2,
  Copy,
  ExternalLink,
  MapPin,
  Monitor,
  RefreshCw,
  Sun,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  BELL_SCHEDULE_MODES,
  BELL_SCHEDULE_MODE_LABELS_AR,
  COMPLEX_STAGE_KEYS,
  COMPLEX_STAGE_LABELS_AR,
  SAUDI_CITIES_ADHAN,
  buildDefaultBellPeriods,
  computeSaudiCityPrayerTimes,
  type BellPeriodItem,
  type BellScheduleMode,
  type ComplexStageKey,
  type SaudiCityId,
} from "@shared/sch-timing-contracts";
import {
  TIMING_BELL_MODE_STYLE,
  buildPublicPathUrl,
  formatTimingNumber,
  formatTimingText,
} from "./timing-formatters";
import type { TimingBellProfileView, TimingKioskDisplayView } from "./timing-ui-types";

export interface TimingBellKioskTabProps {
  bellProfiles: TimingBellProfileView[];
  kiosks: TimingKioskDisplayView[];
  dateIso: string;
  numeralMode: NumeralMode;
  isSavingProfile?: boolean;
  isActivatingProfile?: boolean;
  isCreatingKiosk?: boolean;
  onSaveBellProfile: (input: {
    nameAr: string;
    mode: BellScheduleMode;
    stageKey: ComplexStageKey;
    complexStagesEnabled: ComplexStageKey[];
    cityId: SaudiCityId;
    periods: BellPeriodItem[];
    activateImmediately: boolean;
  }) => void | Promise<void>;
  onActivateBellProfile: (profileId: number) => void | Promise<void>;
  onCreateOrRotateKiosk: (input: {
    displayNameAr: string;
    tickerMessagesAr: string[];
    rotateToken?: boolean;
    kioskId?: number;
  }) => void | Promise<void>;
}

export function TimingBellKioskTab({
  bellProfiles,
  kiosks,
  dateIso,
  numeralMode,
  isSavingProfile = false,
  isActivatingProfile = false,
  isCreatingKiosk = false,
  onSaveBellProfile,
  onActivateBellProfile,
  onCreateOrRotateKiosk,
}: TimingBellKioskTabProps) {
  const activeProfile = bellProfiles.find((p) => p.isActive) ?? bellProfiles[0] ?? null;

  const [mode, setMode] = useState<BellScheduleMode>(activeProfile?.mode ?? "winter");
  const [cityId, setCityId] = useState<SaudiCityId>(activeProfile?.cityId ?? "riyadh");
  const [stageKey, setStageKey] = useState<ComplexStageKey>(activeProfile?.stageKey ?? "primary");
  const [profileNameAr, setProfileNameAr] = useState(
    activeProfile?.nameAr ?? "ملف التوقيت الشتوي — الرياض",
  );
  const [kioskLabelAr, setKioskLabelAr] = useState("شاشة غرفة المعلمين الرئيسية");
  const [tickerInput, setTickerInput] = useState(
    "مرحباً بالمعلمين الكرام · يرجى متابعة لوحة الانتظار اليومي وتحديث حضور الحصص",
  );
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const liveAdhan = useMemo(
    () => computeSaudiCityPrayerTimes(cityId, dateIso),
    [cityId, dateIso],
  );

  const previewPeriods = useMemo(
    () => buildDefaultBellPeriods(mode, stageKey),
    [mode, stageKey],
  );

  const handleCopyKioskUrl = async (token: string) => {
    const fullUrl = buildPublicPathUrl(`/kiosk/${token}`);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopiedToken(token);
      setTimeout(() => setCopiedToken((cur) => (cur === token ? null : cur)), 2000);
    } catch {
      // Safe fallback
    }
  };

  return (
    <div className="space-y-6" data-testid="timing-bell-kiosk-tab">
      {/* Bell Profiles + 15 Saudi Cities Adhan Selector (`KS-10`) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                ملفات الجرس المدرسي وأذان المدن السعودية الـ ١٥ (KS-10)
              </h2>
              <p className="text-xs text-slate-600">
                تبديل فوري بين الدوام الشتوي والصيفي ورمضان والاختبارات مع حساب فلكي محلي دقيق لأذان الظهر والعصر دون إنترنت.
              </p>
            </div>
          </div>

          <div
            data-testid="saudi-city-adhan-preview"
            className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-[#C8A24B]/50 bg-amber-50/80 px-3.5 py-2 text-xs font-black text-amber-950"
          >
            <Sun className="h-4 w-4 text-[#8A6110]" aria-hidden="true" />
            <span>{liveAdhan.cityNameAr}</span>
            <span className="text-slate-400">·</span>
            <span>الظهر {formatTimingNumber(liveAdhan.dhuhrTime, numeralMode)}</span>
            <span className="text-slate-400">·</span>
            <span>العصر {formatTimingNumber(liveAdhan.asrTime, numeralMode)}</span>
          </div>
        </div>

        {/* 4 Bell Mode Selector Cards */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4" data-testid="bell-mode-selector">
          {BELL_SCHEDULE_MODES.map((m) => {
            const selected = mode === m;
            const style = TIMING_BELL_MODE_STYLE[m];
            return (
              <button
                key={m}
                type="button"
                aria-pressed={selected}
                data-testid={`bell-mode-${m}`}
                onClick={() => {
                  setMode(m);
                  setProfileNameAr(`${BELL_SCHEDULE_MODE_LABELS_AR[m]} — ${liveAdhan.cityNameAr}`);
                }}
                className={`rounded-xl border p-3.5 text-right transition ${
                  selected
                    ? "border-[#0D5C46] bg-emerald-50/70 ring-1 ring-[#0D5C46]"
                    : "border-slate-200 bg-[#F8FAF9] hover:border-[#0D5C46]/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-950">
                    {BELL_SCHEDULE_MODE_LABELS_AR[m]}
                  </span>
                  {selected && <CheckCircle2 className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />}
                </div>
                <p className="mt-1 text-[11px] leading-5 text-slate-600">
                  {formatTimingText(style.summaryAr, numeralMode)}
                </p>
              </button>
            );
          })}
        </div>

        <form
          className="grid grid-cols-1 gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onSaveBellProfile({
              nameAr: profileNameAr.trim() || BELL_SCHEDULE_MODE_LABELS_AR[mode],
              mode,
              stageKey,
              complexStagesEnabled: [stageKey],
              cityId,
              periods: previewPeriods,
              activateImmediately: true,
            });
          }}
        >
          <label className="block text-xs font-bold text-slate-700 md:col-span-2">
            اسم ملف الجرس
            <input
              type="text"
              value={profileNameAr}
              onChange={(e) => setProfileNameAr(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
              المدينة السعودية (أذان KS-10)
            </span>
            <select
              aria-label="المدينة السعودية"
              data-testid="saudi-city-adhan-select"
              value={cityId}
              onChange={(e) => setCityId(e.target.value as SaudiCityId)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {SAUDI_CITIES_ADHAN.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nameAr} — {c.regionAr}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-bold text-slate-700">
            المرحلة الدراسية
            <select
              aria-label="المرحلة الدراسية لملف الجرس"
              value={stageKey}
              onChange={(e) => setStageKey(e.target.value as ComplexStageKey)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {COMPLEX_STAGE_KEYS.map((sk) => (
                <option key={sk} value={sk}>
                  {COMPLEX_STAGE_LABELS_AR[sk]}
                </option>
              ))}
            </select>
          </label>

          <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-slate-600">
              يتم بث التوقيت تلقائيًا لشاشات غرفة المعلمين مع دعم العمل المحلي الكامل بلا إنترنت (LOG-15).
            </p>
            <button
              type="submit"
              disabled={isSavingProfile}
              data-testid="save-bell-profile-btn"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Bell className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSavingProfile ? "جارٍ الحفظ والتفعيل..." : "حفظ وتفعيل ملف الجرس"}
            </button>
          </div>
        </form>

        {/* Live Period Schedule Preview */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[540px] border-collapse text-right text-xs">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 font-black">#</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الحدث / الحصة</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">البداية</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">النهاية</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">المدة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {previewPeriods.map((item) => (
                <tr key={item.order} className={item.kind === "prayer" ? "bg-amber-50/40" : ""}>
                  <td className="px-3 py-2 font-bold text-slate-500 tabular-nums">
                    {formatTimingNumber(item.order, numeralMode)}
                  </td>
                  <td className="px-3 py-2 font-bold text-slate-900">{item.labelAr}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">
                    {formatTimingNumber(item.startTime, numeralMode)}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-700">
                    {formatTimingNumber(item.endTime, numeralMode)}
                  </td>
                  <td className="px-3 py-2 text-slate-600 tabular-nums">
                    {formatTimingNumber(item.durationMinutes, numeralMode)} دقيقة
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Saved Profiles Switcher */}
        {bellProfiles.length > 0 && (
          <div className="space-y-2 border-t border-slate-200 pt-4">
            <p className="text-xs font-black text-slate-800">الملفات المحفوظة بالمدرسة</p>
            <div className="flex flex-wrap gap-2">
              {bellProfiles.map((prof) => (
                <button
                  key={prof.id}
                  type="button"
                  disabled={isActivatingProfile || prof.isActive}
                  onClick={() => void onActivateBellProfile(prof.id)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    prof.isActive
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:border-[#0D5C46]"
                  }`}
                >
                  {prof.isActive && <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />}
                  {prof.nameAr}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Kiosk Token Generator & Preview (`/kiosk/:token`) */}
      <section
        data-testid="kiosk-token-manager"
        className="rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2">
          <Monitor className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
          <div>
            <h2 className="text-base font-black text-slate-950">
              شاشة غرفة المعلمين والجرس الذكي بلا إنترنت (/kiosk/:token)
            </h2>
            <p className="text-xs text-slate-600">
              أنشئ رمز عرض آمن لشاشة التلفاز أو السبورة التفاعلية — يعمل محليًا عبر IndexedDB ومحرك WebAudio عند انقطاع الشبكة.
            </p>
          </div>
        </div>

        <form
          className="grid grid-cols-1 gap-3 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void onCreateOrRotateKiosk({
              displayNameAr: kioskLabelAr.trim() || "شاشة غرفة المعلمين",
              tickerMessagesAr: tickerInput
                .split("·")
                .map((s) => s.trim())
                .filter(Boolean),
            });
          }}
        >
          <label className="block text-xs font-bold text-slate-700">
            مسمى الشاشة
            <input
              type="text"
              value={kioskLabelAr}
              onChange={(e) => setKioskLabelAr(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700 md:col-span-2">
            شريط التنبيهات المتحرك (افصل بين الرسائل بـ ·)
            <input
              type="text"
              value={tickerInput}
              onChange={(e) => setTickerInput(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={isCreatingKiosk}
              data-testid="create-kiosk-token-btn"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Monitor className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingKiosk ? "جارٍ التوليد..." : "إنشاء رابط شاشة كشك جديد (/kiosk/:token)"}
            </button>
          </div>
        </form>

        {kiosks.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {kiosks.map((k) => {
              const kioskHref = `/kiosk/${k.token}`;
              return (
                <article
                  key={k.id}
                  className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-slate-950">{k.displayNameAr}</h3>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-black text-emerald-900">
                      {k.isActive ? "نشط" : "متوقف"}
                    </span>
                  </div>
                  <p className="truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                    {kioskHref}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={kioskHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`open-kiosk-preview-${k.id}`}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                      فتح شاشة العرض
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyKioskUrl(k.token)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      {copiedToken === k.token ? "تم نسخ الرابط" : "نسخ الرابط"}
                    </button>
                    <button
                      type="button"
                      disabled={isCreatingKiosk}
                      onClick={() =>
                        void onCreateOrRotateKiosk({
                          kioskId: k.id,
                          displayNameAr: k.displayNameAr,
                          tickerMessagesAr: k.tickerMessagesAr,
                          rotateToken: true,
                        })
                      }
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      تدوير الرمز
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

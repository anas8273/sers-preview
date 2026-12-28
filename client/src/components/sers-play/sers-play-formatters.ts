/**
 * SERS v8.2-S14 — Formatters, Arabic Plurals (`١٢٣ ⇄ 123`),
 * Spec-Compliant PhET Origin Validation, Error Classifiers & Base64 PPTX Download Helper.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  PORTAL_UNAVAILABLE_ERROR_CODE,
  WHITEBOARD_LOCKED_ERROR_CODE,
  WHITEBOARD_PDPL_BLOCKED_CODE,
  isAllowedPhetUrl,
  type SersPlayDeckPayload,
  type WhiteboardCardColor,
} from "@shared/sers-play-contracts";

export const S14_ARABIC_COUNT_FORMS = {
  deck: {
    zero: "لا توجد حقائب محفوظة",
    one: "حقيبة واحدة",
    singular: "حقيبة",
    dual: "حقيبتان",
    plural: "حقائب",
    accusativeSingular: "حقيبةً",
    genitiveSingular: "حقيبة",
  },
  card: {
    zero: "لا توجد بطاقات بعد",
    one: "بطاقة واحدة",
    singular: "بطاقة",
    dual: "بطاقتان",
    plural: "بطاقات",
    accusativeSingular: "بطاقةً",
    genitiveSingular: "بطاقة",
  },
  question: {
    zero: "لا توجد أسئلة",
    one: "سؤال واحد",
    singular: "سؤال",
    dual: "سؤالان",
    plural: "أسئلة",
    accusativeSingular: "سؤالًا",
    genitiveSingular: "سؤال",
  },
  page: {
    zero: "لا توجد صفحات",
    one: "صفحة واحدة",
    singular: "صفحة",
    dual: "صفحتان",
    plural: "صفحات",
    accusativeSingular: "صفحةً",
    genitiveSingular: "صفحة",
  },
  simulation: {
    zero: "لا توجد معامل مطابقة",
    one: "معمل واحد",
    singular: "معمل",
    dual: "معملان",
    plural: "معامل",
    accusativeSingular: "معملًا",
    genitiveSingular: "معمل",
  },
  board: {
    zero: "لا توجد سبورات حية",
    one: "سبورة واحدة",
    singular: "سبورة",
    dual: "سبورتان",
    plural: "سبورات",
    accusativeSingular: "سبورةً",
    genitiveSingular: "سبورة",
  },
  token: {
    zero: "لا توجد روابط بوابات",
    one: "رابط واحد",
    singular: "رابط",
    dual: "رابطان",
    plural: "روابط",
    accusativeSingular: "رابطًا",
    genitiveSingular: "رابط",
  },
  slide: {
    zero: "٠ شرائح",
    one: "شريحة واحدة",
    singular: "شريحة",
    dual: "شريحتان",
    plural: "شرائح",
    accusativeSingular: "شريحةً",
    genitiveSingular: "شريحة",
  },
  visit: {
    zero: "٠ زيارات",
    one: "زيارة واحدة",
    singular: "زيارة",
    dual: "زيارتان",
    plural: "زيارات",
    accusativeSingular: "زيارةً",
    genitiveSingular: "زيارة",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type S14ArabicCountKey = keyof typeof S14_ARABIC_COUNT_FORMS;

export function formatS14Number(value: number | string, mode: NumeralMode): string {
  return formatNumeralString(String(value), mode);
}

export function formatS14Text(text: string, mode: NumeralMode): string {
  return formatNumeralString(text, mode);
}

export function formatS14Count(
  count: number,
  formKey: S14ArabicCountKey,
  mode: NumeralMode,
): string {
  return formatArabicCount(count, S14_ARABIC_COUNT_FORMS[formKey], mode);
}

export function buildAbsolutePublicUrl(relativePath: string): string {
  const normalized = relativePath.startsWith("/") ? relativePath : `/${relativePath}`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return `https://sers.edu.sa${normalized}`;
}

const TRUSTED_PHET_ORIGIN_URL = "https://phet.colorado.edu";

interface SpecOriginLike {
  isSameOrigin(other: SpecOriginLike): boolean;
}

interface SpecOriginConstructor {
  from(value: string): SpecOriginLike;
}

/**
 * Validates that a PhET simulation embed URL is strictly allowlisted under
 * `https://phet.colorado.edu/sims/html/...` AND verifies exact origin equivalence
 * using the standard Web `Origin` API when available with a `new URL()` fallback.
 */
export function isSafePhetIframeUrl(rawUrl: string | null | undefined): boolean {
  if (!isAllowedPhetUrl(rawUrl)) return false;
  if (!rawUrl) return false;
  try {
    const maybeGlobal = globalThis as unknown as { Origin?: SpecOriginConstructor };
    if (maybeGlobal.Origin && typeof maybeGlobal.Origin.from === "function") {
      const candidateOrigin = maybeGlobal.Origin.from(rawUrl.trim());
      const trustedOrigin = maybeGlobal.Origin.from(TRUSTED_PHET_ORIGIN_URL);
      return candidateOrigin.isSameOrigin(trustedOrigin);
    }
    const candidateUrl = new URL(rawUrl.trim());
    const trustedUrl = new URL(TRUSTED_PHET_ORIGIN_URL);
    return candidateUrl.origin !== "null" && candidateUrl.origin === trustedUrl.origin;
  } catch {
    return false;
  }
}

export function countDeckItems(payload: SersPlayDeckPayload): number {
  return (
    payload.questions.length +
    payload.trueFalseItems.length +
    payload.memoryPairs.length +
    payload.scrambleItems.length +
    payload.flashcards.length +
    payload.flipbookPages.length
  );
}

export interface ExtractedSersPlayError {
  kind:
    | "whiteboard_locked_409"
    | "whiteboard_pdpl_400"
    | "portal_unavailable_404"
    | "rate_limited_429"
    | "forbidden_403"
    | "generic";
  httpStatus: number;
  titleAr: string;
  messageAr: string;
}

export function extractSersPlayError(err: unknown): ExtractedSersPlayError {
  const errObj =
    err && typeof err === "object" ? (err as { message?: unknown; data?: unknown }) : null;
  const rawMessage = typeof errObj?.message === "string" ? errObj.message : "";
  const dataObj =
    errObj?.data && typeof errObj.data === "object"
      ? (errObj.data as { code?: unknown; httpStatus?: unknown })
      : null;
  const trpcCode = typeof dataObj?.code === "string" ? dataObj.code : "";
  const httpStatus = typeof dataObj?.httpStatus === "number" ? dataObj.httpStatus : 400;

  if (rawMessage.includes(WHITEBOARD_LOCKED_ERROR_CODE) || trpcCode === "CONFLICT" || httpStatus === 409) {
    return {
      kind: "whiteboard_locked_409",
      httpStatus: 409,
      titleAr: "السبورة مقفلة حاليًا من قِبل المعلم (409)",
      messageAr:
        rawMessage ||
        "أوقف المعلم استقبال البطاقات الجديدة مؤقتًا على هذه السبورة. يمكنك متابعة البطاقات المعروضة حتى إعادة فتحها.",
    };
  }
  if (rawMessage.includes(WHITEBOARD_PDPL_BLOCKED_CODE)) {
    return {
      kind: "whiteboard_pdpl_400",
      httpStatus: 400,
      titleAr: "تنبيه خصوصية PDPL — يُمنع إدخال تشخيصات طبية أو بيانات حساسة",
      messageAr:
        rawMessage ||
        "يُرجى كتابة مشاركة صفية تعليمية عامة فقط بدون أي معلومات صحية أو تشخيصية أو أرقام هوية.",
    };
  }
  if (
    rawMessage.includes(PORTAL_UNAVAILABLE_ERROR_CODE) ||
    trpcCode === "NOT_FOUND" ||
    httpStatus === 404
  ) {
    return {
      kind: "portal_unavailable_404",
      httpStatus: 404,
      titleAr: "الرابط غير متاح أو منتهي الصلاحية",
      messageAr:
        rawMessage ||
        "تعذّر فتح البوابة لأن الرابط غير صحيح أو تم إبطاله أو انتهت صلاحيته من قِبل إدارة المدرسة.",
    };
  }
  if (trpcCode === "TOO_MANY_REQUESTS" || httpStatus === 429) {
    return {
      kind: "rate_limited_429",
      httpStatus: 429,
      titleAr: "تم تجاوز حد المحاولات المسموح مؤقتًا",
      messageAr: "يُرجى الانتظار قليلًا ثم إعادة المحاولة لحماية السبورة والبوابات العامة.",
    };
  }
  if (trpcCode === "FORBIDDEN" || httpStatus === 403) {
    return {
      kind: "forbidden_403",
      httpStatus: 403,
      titleAr: "تقييد الصلاحية (403)",
      messageAr:
        rawMessage || "هذه العملية متاحة فقط للأعضاء النشطين المخوّلين في المدرسة المختارة.",
    };
  }

  return {
    kind: "generic",
    httpStatus,
    titleAr: "تعذّر إتمام العملية",
    messageAr: rawMessage || "حدث خطأ غير متوقع؛ يُرجى المحاولة مجددًا.",
  };
}

export function triggerS14Base64Download(
  base64: string,
  filename: string,
  mimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const normalizedFilename = filename.trim() || "sers-play-deck";
  link.href = url;
  link.download = normalizedFilename.endsWith(".pptx")
    ? normalizedFilename
    : `${normalizedFilename}.pptx`;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const WHITEBOARD_CARD_COLOR_STYLES: Readonly<
  Record<
    WhiteboardCardColor,
    { labelAr: string; cardCls: string; dotCls: string }
  >
> = {
  emerald: {
    labelAr: "أخضر الدرعية",
    cardCls:
      "border-emerald-300/80 bg-emerald-50/90 text-emerald-950 dark:border-emerald-700/70 dark:bg-emerald-950/60 dark:text-emerald-100",
    dotCls: "bg-[#0D5C46]",
  },
  gold: {
    labelAr: "ذهبي الدرعية",
    cardCls:
      "border-[#C8A24B]/70 bg-[#FFFBF0] text-amber-950 dark:border-[#C8A24B]/50 dark:bg-amber-950/50 dark:text-amber-100",
    dotCls: "bg-[#C8A24B]",
  },
  sky: {
    labelAr: "سماوي",
    cardCls:
      "border-sky-300/80 bg-sky-50/90 text-sky-950 dark:border-sky-700/70 dark:bg-sky-950/50 dark:text-sky-100",
    dotCls: "bg-sky-600",
  },
  rose: {
    labelAr: "وردي هادئ",
    cardCls:
      "border-rose-300/80 bg-rose-50/90 text-rose-950 dark:border-rose-700/70 dark:bg-rose-950/50 dark:text-rose-100",
    dotCls: "bg-rose-600",
  },
  amber: {
    labelAr: "عنبر دافئ",
    cardCls:
      "border-amber-300/80 bg-amber-50/90 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-100",
    dotCls: "bg-amber-600",
  },
  slate: {
    labelAr: "رمادي أنيق",
    cardCls:
      "border-slate-300/80 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100",
    dotCls: "bg-slate-600",
  },
};

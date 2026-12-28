import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Building2,
  Check,
  ChevronDown,
  Eraser,
  Keyboard,
  PenTool,
  Save,
  Sparkles,
  Stamp,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { MoeLogo } from "@/components/MoeLogo";
import { trpc } from "@/lib/trpc";

const SESSION_BRANDING_KEY = "sers:branding:letterhead-stamp:v1";

export interface StampImageDataLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface StampRemovalOptions {
  /** Perceptual luminance threshold (0..255) above which neutral background pixels become fully transparent. Default: 225. */
  luminanceThreshold?: number;
  /** Maximum RGB channel spread (`max - min`) treated as neutral white/gray paper rather than colored stamp ink. Default: 34. */
  neutralChromaThreshold?: number;
  /** Soft anti-aliased feather range below `luminanceThreshold` (0..60). Default: 28. */
  featherRange?: number;
}

export interface LetterheadConfig {
  ministryHeader: string;
  educationRegion: string;
  schoolName: string;
  schoolCode: string;
  showMinistryLogo: boolean;
}

export interface LetterheadStampValue {
  letterhead: LetterheadConfig;
  transparentStampDataUrl: string | null;
  signatureDataUrl: string | null;
  stampThreshold: number;
}

export const DEFAULT_LETTERHEAD_CONFIG: LetterheadConfig = {
  ministryHeader: "المملكة العربية السعودية — وزارة التعليم",
  educationRegion: "",
  schoolName: "",
  schoolCode: "",
  showMinistryLogo: false,
};

export const DEFAULT_LETTERHEAD_STAMP_VALUE: LetterheadStampValue = {
  letterhead: { ...DEFAULT_LETTERHEAD_CONFIG },
  transparentStampDataUrl: null,
  signatureDataUrl: null,
  stampThreshold: 225,
};

/**
 * Replaces obsolete pre-2015 ministry wording ("وزارة التربية والتعليم") with "وزارة التعليم".
 */
export function sanitizeLetterheadMinistryHeader(raw: string): string {
  return String(raw ?? "")
    .replace(/وزارة\s+التربي[ةه]\s+والتعليم/g, "وزارة التعليم")
    .trim();
}

/**
 * Removes white and near-white neutral paper backgrounds from scanned/photographed
 * school stamps using Rec. 709 luminance + chroma neutrality + soft edge feathering,
 * preserving colored (blue, red, purple, green) and dark ink cleanly over official documents.
 */
export function removeWhiteBackgroundFromImageData<T extends StampImageDataLike>(
  imageData: T,
  options: StampRemovalOptions = {},
): T {
  const luminanceThreshold = Math.max(
    120,
    Math.min(254, options.luminanceThreshold ?? 225),
  );
  const neutralChromaThreshold = Math.max(
    0,
    Math.min(120, options.neutralChromaThreshold ?? 34),
  );
  const featherRange = Math.max(0, Math.min(80, options.featherRange ?? 28));

  const src = imageData.data;
  const out = new Uint8ClampedArray(src.length);
  out.set(src);

  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3];
    if (a === 0) continue;

    const r = out[i];
    const g = out[i + 1];
    const b = out[i + 2];

    // Rec. 709 relative luminance on [0..255]
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const maxCh = Math.max(r, g, b);
    const minCh = Math.min(r, g, b);
    const chroma = maxCh - minCh;

    if (lum >= luminanceThreshold && chroma <= neutralChromaThreshold) {
      out[i + 3] = 0;
    } else if (
      featherRange > 0 &&
      lum >= luminanceThreshold - featherRange &&
      chroma <= neutralChromaThreshold + 16
    ) {
      const ratio = (luminanceThreshold - lum) / featherRange;
      const clamped = Math.max(0, Math.min(1, ratio));
      out[i + 3] = Math.round(a * clamped);
    }
  }

  if (typeof ImageData !== "undefined" && imageData instanceof ImageData) {
    return new ImageData(out, imageData.width, imageData.height) as unknown as T;
  }

  return {
    ...imageData,
    width: imageData.width,
    height: imageData.height,
    data: out,
  };
}

export function readSessionLetterheadStamp(): LetterheadStampValue | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_BRANDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LetterheadStampValue>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      letterhead: {
        ...DEFAULT_LETTERHEAD_CONFIG,
        ...(parsed.letterhead ?? {}),
        ministryHeader: sanitizeLetterheadMinistryHeader(
          parsed.letterhead?.ministryHeader || DEFAULT_LETTERHEAD_CONFIG.ministryHeader,
        ),
      },
      transparentStampDataUrl:
        typeof parsed.transparentStampDataUrl === "string"
          ? parsed.transparentStampDataUrl
          : null,
      signatureDataUrl:
        typeof parsed.signatureDataUrl === "string" ? parsed.signatureDataUrl : null,
      stampThreshold:
        typeof parsed.stampThreshold === "number" ? parsed.stampThreshold : 225,
    };
  } catch {
    return null;
  }
}

export function writeSessionLetterheadStamp(value: LetterheadStampValue): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_BRANDING_KEY, JSON.stringify(value));
  } catch {
    // Ignore sessionStorage quota limits
  }
}

type SignaturePoint = { x: number; y: number };
type SignatureStroke = {
  color: string;
  width: number;
  points: SignaturePoint[];
};

const SIGNATURE_INKS = [
  { id: "obsidian", label: "أسود رسمي", hex: "#0F172A" },
  { id: "royal-blue", label: "أزرق توقيع", hex: "#1D4E89" },
  { id: "moe-teal", label: "أخضر وزاري", hex: "#006D5E" },
] as const;

type PadSectionTab = "letterhead" | "stamp" | "signature";

export interface LetterheadStampPadProps {
  value?: Partial<LetterheadStampValue>;
  onChange?: (next: LetterheadStampValue) => void;
  organizationId?: number;
  compact?: boolean;
  defaultExpanded?: boolean;
  titleAr?: string;
}

function processStampDataUrlTransparent(
  sourceDataUrl: string,
  threshold: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("تعذر قراءة صورة الختم المختارة"));
    img.onload = () => {
      const maxDim = 420;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1) * scale));
      const h = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        reject(new Error("تعذر تهيئة معالجة الختم"));
        return;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const original = ctx.getImageData(0, 0, w, h);
      const transparent = removeWhiteBackgroundFromImageData(original, {
        luminanceThreshold: threshold,
      });
      ctx.putImageData(transparent, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.src = sourceDataUrl;
  });
}

function renderTypedSignaturePng(
  text: string,
  inkColor: string,
  width = 480,
  height = 170,
): string | null {
  const trimmed = text.trim();
  if (!trimmed || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = inkColor;
  ctx.strokeStyle = inkColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.direction = "rtl";
  ctx.font = "italic 700 38px 'Tajawal', 'Cairo', serif";
  ctx.fillText(trimmed.slice(0, 48), width / 2, height * 0.48);

  // Subtle calligraphic underline flourish
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(width * 0.24, height * 0.72);
  ctx.quadraticCurveTo(width * 0.5, height * 0.84, width * 0.76, height * 0.68);
  ctx.stroke();

  return canvas.toDataURL("image/png");
}

export function LetterheadStampPad({
  value,
  onChange,
  organizationId,
  compact = false,
  defaultExpanded = !compact,
  titleAr = "مصمم الكليشة المدرسية والختم الشفاف ولوحة التوقيع",
}: LetterheadStampPadProps) {
  const { isAuthenticated } = useAuth();
  const baseId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [activeTab, setActiveTab] = useState<PadSectionTab>("letterhead");

  const [state, setState] = useState<LetterheadStampValue>(() => {
    const stored = readSessionLetterheadStamp();
    return {
      letterhead: {
        ...DEFAULT_LETTERHEAD_CONFIG,
        ...(stored?.letterhead ?? {}),
        ...(value?.letterhead ?? {}),
      },
      transparentStampDataUrl:
        value?.transparentStampDataUrl ?? stored?.transparentStampDataUrl ?? null,
      signatureDataUrl: value?.signatureDataUrl ?? stored?.signatureDataUrl ?? null,
      stampThreshold: value?.stampThreshold ?? stored?.stampThreshold ?? 225,
    };
  });

  const [rawStampSource, setRawStampSource] = useState<string | null>(null);
  const [processingStamp, setProcessingStamp] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [isSavingRemote, setIsSavingRemote] = useState(false);

  // Signature pad state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stampInputRef = useRef<HTMLInputElement | null>(null);
  const strokesRef = useRef<SignatureStroke[]>([]);
  const activeStrokeRef = useRef<SignatureStroke | null>(null);
  const isDrawingRef = useRef(false);
  const [strokeCount, setStrokeCount] = useState(0);
  const [inkColor, setInkColor] = useState<string>(SIGNATURE_INKS[1].hex);
  const [strokeWidth, setStrokeWidth] = useState<number>(2.8);
  const [typedSignatureText, setTypedSignatureText] = useState("");

  const brandingSettingsQuery = trpc.branding.getSettings.useQuery(
    organizationId ? { organizationId } : undefined,
    {
      enabled: isAuthenticated,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );
  const saveBrandingMutation = trpc.branding.saveLetterheadStamp.useMutation();
  const hydratedRemoteRef = useRef(false);

  const stateRef = useRef<LetterheadStampValue>(state);
  stateRef.current = state;

  // Hydrate saved cloud letterhead, transparent stamp, and signature once on login
  useEffect(() => {
    const data = brandingSettingsQuery.data;
    if (!data || hydratedRemoteRef.current) return;
    hydratedRemoteRef.current = true;
    const remoteHeader = data.organization?.letterheadHeader ?? null;
    const remoteStamp = remoteHeader?.transparentStampDataUrl ?? null;
    const remoteSig = data.user?.signatureDataUrl ?? null;

    if (!remoteHeader && !remoteStamp && !remoteSig) return;
    const prev = stateRef.current;
    const next: LetterheadStampValue = {
      ...prev,
      letterhead: {
        ...prev.letterhead,
        ...(remoteHeader?.ministryLine?.trim()
          ? { ministryHeader: sanitizeLetterheadMinistryHeader(remoteHeader.ministryLine) }
          : {}),
        ...(remoteHeader?.educationRegion?.trim()
          ? { educationRegion: remoteHeader.educationRegion }
          : {}),
        ...(remoteHeader?.schoolName?.trim()
          ? { schoolName: remoteHeader.schoolName }
          : data.organization?.schoolName?.trim()
            ? { schoolName: data.organization.schoolName }
            : {}),
        ...(remoteHeader?.schoolCode?.trim()
          ? { schoolCode: remoteHeader.schoolCode }
          : {}),
      },
      transparentStampDataUrl: prev.transparentStampDataUrl ?? remoteStamp,
      signatureDataUrl: prev.signatureDataUrl ?? remoteSig,
    };
    setState(next);
    onChange?.(next);
  }, [brandingSettingsQuery.data, onChange]);

  // Sync controlled external letterhead updates without clobbering stamp/signature
  useEffect(() => {
    if (!value) return;
    setState(prev => {
      const nextSchool = value.letterhead?.schoolName;
      const nextRegion = value.letterhead?.educationRegion;
      if (
        (nextSchool === undefined || nextSchool === prev.letterhead.schoolName) &&
        (nextRegion === undefined || nextRegion === prev.letterhead.educationRegion) &&
        (value.transparentStampDataUrl === undefined ||
          value.transparentStampDataUrl === prev.transparentStampDataUrl) &&
        (value.signatureDataUrl === undefined ||
          value.signatureDataUrl === prev.signatureDataUrl)
      ) {
        return prev;
      }
      return {
        ...prev,
        letterhead: {
          ...prev.letterhead,
          ...(value.letterhead ?? {}),
        },
        ...(value.transparentStampDataUrl !== undefined
          ? { transparentStampDataUrl: value.transparentStampDataUrl }
          : {}),
        ...(value.signatureDataUrl !== undefined
          ? { signatureDataUrl: value.signatureDataUrl }
          : {}),
      };
    });
  }, [
    value?.letterhead?.schoolName,
    value?.letterhead?.educationRegion,
    value?.transparentStampDataUrl,
    value?.signatureDataUrl,
  ]);

  const emitChange = useCallback(
    (next: LetterheadStampValue) => {
      setState(next);
      writeSessionLetterheadStamp(next);
      onChange?.(next);
    },
    [onChange],
  );

  const updateLetterhead = (patch: Partial<LetterheadConfig>) => {
    const nextLetterhead: LetterheadConfig = {
      ...state.letterhead,
      ...patch,
    };
    if (patch.ministryHeader !== undefined) {
      nextLetterhead.ministryHeader = sanitizeLetterheadMinistryHeader(patch.ministryHeader);
    }
    emitChange({ ...state, letterhead: nextLetterhead });
  };

  // Re-render strokes onto canvas cleanly with Retina DPR scaling
  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const cssWidth = canvas.clientWidth || 440;
    const cssHeight = canvas.clientHeight || 160;
    if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    for (const stroke of strokesRef.current) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (stroke.points.length === 1) {
        const pt = stroke.points[0];
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length - 1; i++) {
        const curr = stroke.points[i];
        const next = stroke.points[i + 1];
        const midX = (curr.x + next.x) / 2;
        const midY = (curr.y + next.y) / 2;
        ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    if (expanded && activeTab === "signature") {
      const id = requestAnimationFrame(() => redrawCanvas());
      return () => cancelAnimationFrame(id);
    }
  }, [expanded, activeTab, redrawCanvas]);

  const exportCanvasSignature = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (strokesRef.current.length === 0) {
      emitChange({ ...state, signatureDataUrl: null });
      return;
    }
    const pngUrl = canvas.toDataURL("image/png");
    emitChange({ ...state, signatureDataUrl: pngUrl });
  }, [emitChange, state]);

  const getPointerPosition = (e: ReactPointerEvent<HTMLCanvasElement>): SignaturePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = getPointerPosition(e);
    const stroke: SignatureStroke = {
      color: inkColor,
      width: e.pointerType === "pen" && e.pressure > 0 ? Math.max(1.4, strokeWidth * (0.6 + e.pressure)) : strokeWidth,
      points: [point],
    };
    isDrawingRef.current = true;
    activeStrokeRef.current = stroke;
    strokesRef.current = [...strokesRef.current, stroke];
    setStrokeCount(strokesRef.current.length);
    redrawCanvas();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    const point = getPointerPosition(e);
    activeStrokeRef.current.points.push(point);
    redrawCanvas();
  };

  const handlePointerUpOrCancel = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    activeStrokeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    exportCanvasSignature();
    setStatusMessage("تم تحديث التوقيع الشفاف بنجاح");
  };

  const handleUndoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    redrawCanvas();
    exportCanvasSignature();
    setStatusMessage("تم التراجع عن آخر حركة في التوقيع");
  };

  const handleClearSignature = () => {
    strokesRef.current = [];
    setStrokeCount(0);
    redrawCanvas();
    emitChange({ ...state, signatureDataUrl: null });
    setStatusMessage("تم مسح لوحة التوقيع");
  };

  const handleApplyKeyboardSignature = () => {
    const trimmed = typedSignatureText.trim();
    if (!trimmed) {
      toast.error("أدخل اسمك أولًا لتوليد توقيع نصي شفاف بلوحة المفاتيح");
      return;
    }
    const png = renderTypedSignaturePng(trimmed, inkColor);
    if (!png) return;
    strokesRef.current = [];
    setStrokeCount(0);
    redrawCanvas();
    emitChange({ ...state, signatureDataUrl: png });
    setStatusMessage("تم توليد توقيع نصي شفاف بنجاح");
    toast.success("تم اعتماد التوقيع الشفاف المولّد من لوحة المفاتيح");
  };

  const handleStampFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setProcessingStamp(true);
    try {
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("تعذر قراءة ملف صورة الختم"));
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
      setRawStampSource(rawDataUrl);
      const transparentPng = await processStampDataUrlTransparent(
        rawDataUrl,
        state.stampThreshold,
      );
      emitChange({ ...state, transparentStampDataUrl: transparentPng });
      setStatusMessage("تمت إزالة الخلفية البيضاء للختم المدرسي تلقائيًا");
      toast.success("تم تفريغ خلفية الختم تلقائيًا ليعوم بشفافية فوق المستندات");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر معالجة صورة الختم");
    } finally {
      setProcessingStamp(false);
      event.target.value = "";
    }
  };

  const handleThresholdChange = async (nextThreshold: number) => {
    const clamped = Math.max(175, Math.min(248, nextThreshold));
    if (!rawStampSource) {
      emitChange({ ...state, stampThreshold: clamped });
      return;
    }
    try {
      const transparentPng = await processStampDataUrlTransparent(rawStampSource, clamped);
      emitChange({
        ...state,
        stampThreshold: clamped,
        transparentStampDataUrl: transparentPng,
      });
    } catch {
      emitChange({ ...state, stampThreshold: clamped });
    }
  };

  const handleSaveBranding = async () => {
    writeSessionLetterheadStamp(state);
    onChange?.(state);

    if (!isAuthenticated || !saveBrandingMutation) {
      setStatusMessage("تم حفظ الكليشة والختم والتوقيع في المعاينة المحلية لهذه الجلسة");
      toast.success("تم حفظ الكليشة والختم والتوقيع محليًا للمعاينة (سجّل الدخول للحفظ السحابي الدائم)");
      return;
    }

    setIsSavingRemote(true);
    try {
      const hasOrgScope = typeof organizationId === "number" && organizationId > 0;
      await saveBrandingMutation.mutateAsync({
        ...(hasOrgScope
          ? {
              organizationId,
              letterhead: {
                ministryLine: state.letterhead.ministryHeader || undefined,
                educationRegion: state.letterhead.educationRegion || undefined,
                schoolName: state.letterhead.schoolName || undefined,
                schoolCode: state.letterhead.schoolCode || undefined,
                transparentStampDataUrl: state.transparentStampDataUrl ?? undefined,
              },
              transparentStampDataUrl: state.transparentStampDataUrl ?? null,
            }
          : {}),
        signatureDataUrl: state.signatureDataUrl ?? null,
      });
      if (hasOrgScope) {
        setStatusMessage("تم حفظ الكليشة المدرسية والختم الشفاف وتوقيعك سحابيًا بنجاح");
        toast.success("تم حفظ الكليشة المدرسية والختم الشفاف والتوقيع سحابيًا بنجاح");
      } else {
        setStatusMessage(
          "تم حفظ توقيعك الشخصي سحابيًا وتطبيق الكليشة والختم في المعاينة المحلية (يلزم ربط عضوية مدرسة لحفظ كليشة وختم المدرسة سحابيًا)",
        );
        toast.info(
          "تم حفظ التوقيع الشخصي سحابيًا فقط؛ يُطبَّق الختم والكليشة في المعاينة المحلية حتى اختيار/ربط مدرسة.",
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "تم الحفظ محليًا؛ تعذر المزامنة السحابية حاليًا";
      setStatusMessage(msg);
      toast.warning(msg);
    } finally {
      setIsSavingRemote(false);
    }
  };

  const panelId = `${baseId}-panel`;
  const stampInputId = `${baseId}-stamp-file`;
  const thresholdId = `${baseId}-stamp-threshold`;
  const typedSigId = `${baseId}-typed-signature`;
  const hasAssetsConfigured = Boolean(
    state.letterhead.schoolName.trim() ||
      state.transparentStampDataUrl ||
      state.signatureDataUrl,
  );

  return (
    <section
      dir="rtl"
      data-testid="letterhead-stamp-pad"
      className="rounded-2xl border border-teal-200/80 bg-white shadow-sm"
      aria-labelledby={`${baseId}-heading`}
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusMessage}
      </div>

      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded(prev => !prev)}
          className="flex min-h-11 flex-1 items-center justify-between gap-2 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 rounded-xl"
        >
          <span className="flex items-center gap-2 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-800">
              <Stamp className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span
                id={`${baseId}-heading`}
                className="block truncate text-xs font-extrabold text-slate-900"
              >
                {titleAr}
              </span>
              <span className="block truncate text-[11px] text-slate-600">
                {hasAssetsConfigured
                  ? [
                      state.letterhead.schoolName.trim() ? "كليشة جاهزة" : null,
                      state.transparentStampDataUrl ? "ختم شفاف" : null,
                      state.signatureDataUrl ? "توقيع رقمي" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "كليشة A4 رسمية · إزالة خلفية الختم تلقائيًا · توقيع بالإصبع أو لوحة المفاتيح"}
              </span>
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
              expanded ? "rotate-180" : ""
            }`}
          />
        </button>
      </div>

      {expanded && (
        <div id={panelId} className="space-y-4 border-t border-slate-100 p-4">
          {/* Mode Switcher */}
          <div
            className="grid grid-cols-3 gap-1.5"
            role="group"
            aria-label="أقسام مصمم الكليشة والختم والتوقيع"
          >
            {(
              [
                { id: "letterhead", label: "مصمم الكليشة", icon: Building2 },
                { id: "stamp", label: "الختم الشفاف", icon: Stamp },
                { id: "signature", label: "لوحة التوقيع", icon: PenTool },
              ] as const
            ).map(tab => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    active
                      ? "border-teal-700 bg-teal-700 text-white shadow-sm"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* 1. School Letterhead Designer */}
          {activeTab === "letterhead" && (
            <div className="space-y-3" data-testid="letterhead-designer-tab">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={`${baseId}-ministry`}
                    className="mb-1 block text-[11px] font-bold text-slate-700"
                  >
                    ترويسة الوزارة
                  </label>
                  <input
                    id={`${baseId}-ministry`}
                    type="text"
                    value={state.letterhead.ministryHeader}
                    onChange={e => updateLetterhead({ ministryHeader: e.target.value })}
                    className="min-h-11 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-region`}
                    className="mb-1 block text-[11px] font-bold text-slate-700"
                  >
                    إدارة التعليم / المنطقة
                  </label>
                  <input
                    id={`${baseId}-region`}
                    type="text"
                    value={state.letterhead.educationRegion}
                    onChange={e => updateLetterhead({ educationRegion: e.target.value })}
                    placeholder="مثال: الإدارة العامة للتعليم بمنطقة الرياض"
                    className="min-h-11 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-school-name`}
                    className="mb-1 block text-[11px] font-bold text-slate-700"
                  >
                    اسم المدرسة الرسمي
                  </label>
                  <input
                    id={`${baseId}-school-name`}
                    type="text"
                    value={state.letterhead.schoolName}
                    onChange={e => updateLetterhead({ schoolName: e.target.value })}
                    placeholder="أدخل اسم المدرسة الرسمي"
                    className="min-h-11 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${baseId}-school-code`}
                    className="mb-1 block text-[11px] font-bold text-slate-700"
                  >
                    الرقم الوزاري للمدرسة
                  </label>
                  <input
                    id={`${baseId}-school-code`}
                    type="text"
                    inputMode="numeric"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    dir="ltr"
                    value={state.letterhead.schoolCode}
                    onChange={e => updateLetterhead({ schoolCode: e.target.value })}
                    placeholder="مثال: 41205"
                    className="min-h-11 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  />
                </div>
              </div>

              <label
                htmlFor={`${baseId}-show-logo`}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800"
              >
                <input
                  id={`${baseId}-show-logo`}
                  type="checkbox"
                  checked={state.letterhead.showMinistryLogo}
                  onChange={e => updateLetterhead({ showMinistryLogo: e.target.checked })}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>إدراج شعار وزارة التعليم في معاينة الكليشة</span>
              </label>

              {/* Live A4 Triple-Zone Letterhead Preview */}
              <div
                data-testid="letterhead-a4-preview"
                className="rounded-xl border border-teal-200 bg-[#FBFDFC] p-3.5 shadow-inner"
              >
                <p className="mb-2 text-[10px] font-bold text-teal-800">
                  معاينة حية لترويسة ورقة A4 الرسمية
                </p>
                <div className="grid grid-cols-3 items-center gap-2 border-b-2 border-teal-700 pb-3 text-[11px]">
                  <div className="space-y-0.5 text-right leading-relaxed text-slate-900">
                    <p className="font-extrabold text-teal-900">
                      {state.letterhead.ministryHeader || DEFAULT_LETTERHEAD_CONFIG.ministryHeader}
                    </p>
                    <p className="font-semibold text-slate-700">
                      {state.letterhead.educationRegion || "إدارة التعليم"}
                    </p>
                    <p className="font-bold text-slate-900">
                      {state.letterhead.schoolName || "اسم المدرسة"}
                    </p>
                    {state.letterhead.schoolCode.trim() && (
                      <p className="text-[10px] text-slate-600">
                        الرقم الوزاري: <span dir="ltr">{state.letterhead.schoolCode.trim()}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-center justify-center">
                    {state.letterhead.showMinistryLogo ? (
                      <MoeLogo variant="original" height={42} />
                    ) : (
                      <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[10px] font-bold text-teal-800">
                        كليشة مدرسية
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col items-end justify-center gap-1.5 text-left">
                    {state.transparentStampDataUrl ? (
                      <img
                        src={state.transparentStampDataUrl}
                        alt="معاينة الختم المدرسي الشفاف"
                        className="h-12 w-12 object-contain"
                      />
                    ) : (
                      <span className="text-[10px] text-slate-500">موضع الختم الشفاف</span>
                    )}
                    {state.signatureDataUrl && (
                      <img
                        src={state.signatureDataUrl}
                        alt="معاينة التوقيع الشفاف"
                        className="h-7 max-w-[96px] object-contain"
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. Automatic Transparent Stamp Extractor */}
          {activeTab === "stamp" && (
            <div className="space-y-3" data-testid="transparent-stamp-tab">
              <p className="text-xs leading-6 text-slate-600">
                ارفع صورة الختم المدرسي على ورقة بيضاء ليتم تفريغ الخلفية البيضاء تلقائيًا بخوارزمية
                عتبة الإضاءة (Luminance) فيعوم الختم بشفافية طبيعية فوق النماذج والشهادات.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={stampInputRef}
                  id={stampInputId}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="رفع صورة الختم المدرسي لإزالة الخلفية البيضاء تلقائيًا"
                  onChange={handleStampFileChange}
                  className="sr-only"
                />
                <button
                  type="button"
                  disabled={processingStamp}
                  aria-controls={stampInputId}
                  onClick={() => stampInputRef.current?.click()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-60"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  {processingStamp ? "جارٍ تفريغ الخلفية..." : "رفع صورة الختم وتفريغ الخلفية"}
                </button>
                {state.transparentStampDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawStampSource(null);
                      emitChange({ ...state, transparentStampDataUrl: null });
                      setStatusMessage("تمت إزالة صورة الختم");
                    }}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    حذف الختم
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={thresholdId}
                    className="text-[11px] font-bold text-slate-800"
                  >
                    عتبة إزالة الخلفية البيضاء (Luminance)
                  </label>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-teal-800">
                    {state.stampThreshold}
                  </span>
                </div>
                <input
                  id={thresholdId}
                  type="range"
                  min={175}
                  max={248}
                  step={1}
                  value={state.stampThreshold}
                  onChange={e => void handleThresholdChange(Number(e.target.value))}
                  className="mt-2 w-full accent-teal-700"
                />
                <p className="mt-1 text-[10px] text-slate-600">
                  اخفض القيمة قليلًا لإزالة ظل الورق الرمادي، وارفعها للحفاظ على الحبر الفاتح.
                </p>
              </div>

              {state.transparentStampDataUrl ? (
                <div className="rounded-xl border border-teal-200 p-3 text-center">
                  <p className="mb-2 text-[11px] font-bold text-teal-900">
                    معاينة الختم الشفاف (فوق خلفية رقعة شطرنج)
                  </p>
                  <div
                    className="mx-auto flex h-36 w-full max-w-[240px] items-center justify-center rounded-xl border border-slate-200 p-3"
                    style={{
                      backgroundImage:
                        "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
                      backgroundSize: "16px 16px",
                      backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                      backgroundColor: "#ffffff",
                    }}
                  >
                    <img
                      src={state.transparentStampDataUrl}
                      alt="الختم المدرسي بعد تفريغ الخلفية البيضاء"
                      className="max-h-28 max-w-full object-contain"
                    />
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-600">
                  لم يُرفع ختم بعد — يدعم صور PNG و JPEG و WebP ويحفظ النتيجة بصيغة PNG شفافة.
                </div>
              )}
            </div>
          )}

          {/* 3. Pointer Events Signature Pad + Keyboard Fallback */}
          {activeTab === "signature" && (
            <div className="space-y-3" data-testid="signature-pad-tab">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5" role="group" aria-label="لون حبر التوقيع">
                  {SIGNATURE_INKS.map(ink => (
                    <button
                      key={ink.id}
                      type="button"
                      aria-pressed={inkColor === ink.hex}
                      onClick={() => setInkColor(ink.hex)}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        inkColor === ink.hex
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-3 w-3 rounded-full border border-white/60"
                        style={{ backgroundColor: ink.hex }}
                      />
                      {ink.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1" role="group" aria-label="سماكة خط التوقيع">
                  {[
                    { label: "رفيع", width: 1.8 },
                    { label: "متوسط", width: 2.8 },
                    { label: "سميك", width: 4.2 },
                  ].map(opt => (
                    <button
                      key={opt.label}
                      type="button"
                      aria-pressed={strokeWidth === opt.width}
                      onClick={() => setStrokeWidth(opt.width)}
                      className={`min-h-10 rounded-lg border px-2.5 py-1 text-[11px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        strokeWidth === opt.width
                          ? "border-teal-700 bg-teal-50 text-teal-900"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p id={`${baseId}-canvas-hint`} className="text-[11px] text-slate-600">
                  وقّع مباشرة بالإصبع أو القلم أو الفأرة داخل الإطار أدناه (أو استخدم بديل لوحة المفاتيح بالأسفل).
                </p>
                <div className="overflow-hidden rounded-xl border-2 border-dashed border-teal-300 bg-white">
                  <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label="لوحة التوقيع الرقمي الشفاف بالإصبع أو القلم"
                    aria-describedby={`${baseId}-canvas-hint`}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUpOrCancel}
                    onPointerCancel={handlePointerUpOrCancel}
                    className="block h-40 w-full cursor-crosshair select-none"
                    style={{ touchAction: "none" }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUndoStroke}
                    disabled={strokeCount === 0}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    تراجع عن آخر خط
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSignature}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
                  >
                    <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                    مسح التوقيع
                  </button>
                </div>
              </div>

              {/* WCAG Keyboard Fallback */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <label
                  htmlFor={typedSigId}
                  className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800"
                >
                  <Keyboard className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  بديل لوحة المفاتيح: توليد توقيع نصي شفاف
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={typedSigId}
                    type="text"
                    value={typedSignatureText}
                    onChange={e => setTypedSignatureText(e.target.value)}
                    placeholder="اكتب اسمك كما ترغب بظهوره في التوقيع"
                    className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  />
                  <button
                    type="button"
                    onClick={handleApplyKeyboardSignature}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    اعتماد توقيع نصي
                  </button>
                </div>
              </div>

              {state.signatureDataUrl && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span className="text-xs font-bold text-emerald-900">التوقيع الشفاف جاهز للإدراج</span>
                  </div>
                  <img
                    src={state.signatureDataUrl}
                    alt="التوقيع الرقمي الشفاف المعتمد"
                    className="h-10 max-w-[140px] object-contain"
                  />
                </div>
              )}
            </div>
          )}

          {/* Save Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <span className="text-[11px] text-slate-600">
              {!isAuthenticated
                ? "وضع المعاينة المحلية: يُطبَّق فورًا على المعاينة والطباعة دون الحاجة لتسجيل الدخول."
                : organizationId
                  ? "سيتم حفظ الكليشة والختم المدرسي وتوقيعك الشخصي سحابيًا على مستوى المدرسة."
                  : "سيُحفظ توقيعك الشخصي سحابيًا، وتُطبَّق الكليشة والختم في المعاينة المحلية حتى ربط عضوية مدرسة."}
            </span>
            <button
              type="button"
              disabled={isSavingRemote}
              onClick={() => void handleSaveBranding()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {isSavingRemote
                ? "جارٍ الحفظ..."
                : !isAuthenticated
                  ? "تطبيق في المعاينة المحلية"
                  : organizationId
                    ? "حفظ الكليشة والختم والتوقيع سحابيًا"
                    : "حفظ التوقيع سحابيًا وتطبيق المعاينة"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default LetterheadStampPad;

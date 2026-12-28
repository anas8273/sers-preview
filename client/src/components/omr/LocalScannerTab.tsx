import { useCallback, useEffect, useRef, useState } from "react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  OMR_PDPL_LOCAL_ONLY_NOTICE_AR,
  getOmrChoiceLabels,
  type OmrCvScanResult,
  type OmrFormCode,
  type OmrIngestSubmissionInput,
  type OmrQrPayload,
} from "@shared/omr-contracts";
import {
  processOmrWorkerRequest,
  type OmrWorkerEngineKind,
  type OmrWorkerRequest,
  type OmrWorkerResponse,
} from "@/workers/omr-opencv.worker";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  CloudUpload,
  Cpu,
  ImageUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import {
  OMR_BUBBLE_STATUS_META,
  formatOmrCount,
  formatOmrNumber,
  formatOmrPercent,
  formatOmrText,
  getArabicChoiceLetter,
} from "./omr-formatters";
import {
  buildOmrIdempotencyKey,
  sanitizeScanSubmissionForCloud,
  type LocalQueuedOmrRecord,
  type OmrOfflineQueueAdapter,
} from "./omr-offline-queue";
import type { OmrAssessmentSummary } from "./omr-ui-types";

interface LocalScannerTabProps {
  numeralMode: NumeralMode;
  activeAssessment: OmrAssessmentSummary | null;
  isOnline: boolean;
  offlineQueue: OmrOfflineQueueAdapter;
  queuedRecords: LocalQueuedOmrRecord[];
  onQueueChanged: () => Promise<void>;
  onSyncSubmissions: (payloads: OmrIngestSubmissionInput[]) => Promise<{
    syncedKeys: string[];
    failed: Array<{ key: string; message: string }>;
  }>;
  isSyncing: boolean;
  isAuthenticated: boolean;
}

function makeNonce(): string {
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function decodeImageFileToRgba(file: File): Promise<{
  width: number;
  height: number;
  buffer: ArrayBuffer;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("تعذر قراءة ملف الصورة محليًا."));
      el.src = objectUrl;
    });

    // Cap dimensions safely to <= 1800px to keep mobile RAM low while preserving bubble crispness
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(64, Math.round((img.naturalWidth || 800) * scale));
    const height = Math.max(64, Math.round((img.naturalHeight || 1100) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("تعذر تهيئة سياق الرسم المحلي.");
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const copy = new Uint8ClampedArray(imageData.data.length);
    copy.set(imageData.data);
    return { width, height, buffer: copy.buffer };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function LocalScannerTab({
  numeralMode,
  activeAssessment,
  isOnline,
  offlineQueue,
  queuedRecords,
  onQueueChanged,
  onSyncSubmissions,
  isSyncing,
  isAuthenticated,
}: LocalScannerTabProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const pendingResolversRef = useRef<
    Map<string, (resp: OmrWorkerResponse) => void>
  >(new Map());

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [workerEngine, setWorkerEngine] = useState<OmrWorkerEngineKind>("pure_ts_deterministic");
  const [workerReady, setWorkerReady] = useState(false);

  const [studentCode, setStudentCode] = useState("1042");
  const [studentName, setStudentName] = useState("");
  const [formCode, setFormCode] = useState<OmrFormCode>(activeAssessment?.formCode ?? "A");

  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScanResult, setLastScanResult] = useState<{
    result: OmrCvScanResult;
    qrDecoded: OmrQrPayload | null;
    engine: OmrWorkerEngineKind;
  } | null>(null);
  const [duplicateAlert, setDuplicateAlert] = useState<string | null>(null);

  useEffect(() => {
    if (activeAssessment) {
      setFormCode(activeAssessment.formCode);
    }
  }, [activeAssessment]);

  // Initialize 100% on-device WebWorker
  useEffect(() => {
    if (typeof window === "undefined" || typeof Worker === "undefined") {
      setWorkerReady(true);
      return;
    }

    let worker: Worker | null = null;
    try {
      worker = new Worker(
        new URL("../../workers/omr-opencv.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (event: MessageEvent<OmrWorkerResponse>) => {
        const resp = event.data;
        if (resp.type === "ready") {
          setWorkerEngine(resp.engine);
          setWorkerReady(true);
        }
        const resolver = pendingResolversRef.current.get(resp.requestId);
        if (resolver) {
          pendingResolversRef.current.delete(resp.requestId);
          resolver(resp);
        }
      };
      worker.onerror = () => {
        // Fallback to deterministic local core if browser blocks module worker
        workerRef.current = null;
        setWorkerReady(true);
      };
      workerRef.current = worker;
      const initReq: OmrWorkerRequest = { type: "init", requestId: `init_${Date.now()}` };
      worker.postMessage(initReq);
    } catch {
      workerRef.current = null;
      setWorkerReady(true);
    }

    return () => {
      pendingResolversRef.current.clear();
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const startCamera = async () => {
    setCameraError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("الكاميرا غير مدعومة في هذا المتصفح — يمكنك اختيار صورة الورقة محليًا أدناه.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      const videoTrack = stream.getVideoTracks()[0];
      const caps = videoTrack?.getCapabilities?.() as { torch?: boolean } | undefined;
      setTorchSupported(Boolean(caps?.torch));
      setCameraActive(true);
    } catch {
      setCameraError("تعذر تشغيل الكاميرا — تأكد من منح الإذن أو استخدم اختيار صورة محلية.");
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Torch constraint not supported on this device
    }
  };

  const runOnDeviceScan = useCallback(
    async (rgba: { width: number; height: number; buffer: ArrayBuffer }) => {
      if (!activeAssessment) return;
      setIsScanning(true);
      setScanError(null);
      setDuplicateAlert(null);

      try {
        const requestId = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const sheetNonce = makeNonce();
        const req: OmrWorkerRequest = {
          type: "scan",
          requestId,
          payload: {
            width: rgba.width,
            height: rgba.height,
            buffer: rgba.buffer,
            sheetLayout: activeAssessment.sheetLayout,
            questionCount: activeAssessment.questionCount,
            choiceCount: activeAssessment.choiceCount,
            assessmentId: activeAssessment.id,
            formCode,
            studentCode: studentCode.trim() || undefined,
            sheetNonce,
            decodeQr: true,
          },
        };

        let response: OmrWorkerResponse;
        if (workerRef.current) {
          response = await new Promise<OmrWorkerResponse>((resolve) => {
            pendingResolversRef.current.set(requestId, resolve);
            // Transfer ArrayBuffer ownership to WebWorker (zero copy, zero network!)
            workerRef.current!.postMessage(req, [rgba.buffer]);
          });
        } else {
          response = processOmrWorkerRequest(req);
        }

        if (response.type === "error") {
          setScanError(response.message);
          return;
        }
        if (response.type !== "result") {
          setScanError("استجابة غير متوقعة من محرك المسح المحلي.");
          return;
        }

        setWorkerEngine(response.engine);
        setLastScanResult({
          result: response.result,
          qrDecoded: response.qrDecoded,
          engine: response.engine,
        });

        // Auto-save structured JSON (ZERO image!) into local IndexedDB offline queue
        const resolvedStudent =
          response.qrDecoded?.studentCode ||
          response.result.studentCode ||
          studentCode.trim() ||
          `S${Date.now().toString().slice(-4)}`;
        const resolvedForm = (response.qrDecoded?.formCode || response.result.formCode || formCode) as OmrFormCode;
        const resolvedNonce = response.qrDecoded?.sheetNonce || response.result.sheetNonce || sheetNonce;
        const idempotencyKey = buildOmrIdempotencyKey(
          activeAssessment.id,
          resolvedStudent,
          resolvedNonce,
        );

        const record: LocalQueuedOmrRecord = {
          idempotencyKey,
          assessmentId: activeAssessment.id,
          studentCode: resolvedStudent,
          studentName: studentName.trim() || undefined,
          formCode: resolvedForm,
          sheetNonce: resolvedNonce,
          meanConfidence: response.result.meanConfidence,
          answers: response.result.answers,
          createdAt: new Date().toISOString(),
          syncStatus: "pending",
        };

        // Validate PDPL zero-image-upload invariant immediately
        sanitizeScanSubmissionForCloud(record);

        const { duplicateOf } = await offlineQueue.enqueue(record);
        if (duplicateOf) {
          setDuplicateAlert(
            `تنبيه تكرار: تم مسح ورقة الطالب (${resolvedStudent}) مسبقًا — أُضيفت النسخة الجديدة للطابور المحلي مع إمكانية الاستبدال أو الحذف قبل المزامنة.`,
          );
        }
        await onQueueChanged();
      } catch (err) {
        setScanError(
          err instanceof Error ? err.message : "تعذرت معالجة ورقة التظليل محليًا.",
        );
      } finally {
        setIsScanning(false);
      }
    },
    [activeAssessment, formCode, studentCode, studentName, offlineQueue, onQueueChanged],
  );

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setScanError("الكاميرا لم تجهز إطارًا بعد — انتظر ثانية ثم أعد الالتقاط.");
      return;
    }
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(64, Math.round(video.videoWidth * scale));
    const height = Math.max(64, Math.round(video.videoHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      setScanError("تعذر التقاط إطار الكاميرا محليًا.");
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    const copy = new Uint8ClampedArray(imgData.data.length);
    copy.set(imgData.data);
    await runOnDeviceScan({ width, height, buffer: copy.buffer });
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      setScanError("يُسمح فقط بصور PNG أو JPEG أو WebP للمعالجة المحلية.");
      return;
    }
    try {
      const rgba = await decodeImageFileToRgba(file);
      await runOnDeviceScan(rgba);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : "تعذرت قراءة الصورة محليًا.");
    }
  };

  const handleSyncPendingQueue = async () => {
    const pending = queuedRecords.filter(
      (item) => item.syncStatus === "pending" || item.syncStatus === "failed",
    );
    if (pending.length === 0) return;

    // Sanitize every item through PDPL zero-image-upload guard before touching network!
    const cloudPayloads = pending.map((item) =>
      sanitizeScanSubmissionForCloud(item, { replaceExisting: true }),
    );

    for (const item of pending) {
      await offlineQueue.updateStatus(item.idempotencyKey, "syncing");
    }
    await onQueueChanged();

    const { syncedKeys, failed } = await onSyncSubmissions(cloudPayloads);
    for (const key of syncedKeys) {
      await offlineQueue.updateStatus(key, "synced");
    }
    for (const err of failed) {
      await offlineQueue.updateStatus(err.key, "failed", err.message);
    }
    await onQueueChanged();
  };

  const handleRemoveQueued = async (idempotencyKey: string) => {
    await offlineQueue.remove(idempotencyKey);
    await onQueueChanged();
  };

  const handleClearSynced = async () => {
    await offlineQueue.clearSynced(activeAssessment?.id);
    await onQueueChanged();
  };

  if (!activeAssessment) {
    return (
      <section className="rounded-2xl border border-[#B7CEB8] bg-white p-8 text-center">
        <p className="text-sm font-bold text-[#063330]">
          اختر أو أنشئ اختبارًا في تبويب «تصميم الورقة والمفتاح» أولًا لبدء المسح المحلي بالكاميرا.
        </p>
      </section>
    );
  }

  const pendingCount = queuedRecords.filter(
    (item) => item.syncStatus === "pending" || item.syncStatus === "failed",
  ).length;
  const syncedCount = queuedRecords.filter((item) => item.syncStatus === "synced").length;
  const choiceLabels = getOmrChoiceLabels(activeAssessment.choiceCount);

  return (
    <div className="space-y-6" data-testid="omr-local-scanner-tab">
      {/* On-Device PDPL Guarantee Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0B4F4A]/20 bg-[#F2F8F5] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 font-black text-[#063330]">
          <ShieldCheck className="h-4 w-4 text-[#0B4F4A]" aria-hidden="true" />
          <span>{OMR_PDPL_LOCAL_ONLY_NOTICE_AR}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[#2D4541]">
          <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 border border-[#D8E5D9]">
            <Cpu className="h-3.5 w-3.5 text-[#0B4F4A]" aria-hidden="true" />
            {workerReady
              ? workerEngine === "opencv_wasm"
                ? "محرك OpenCV WASM المحلي جاهز"
                : "محرك WebWorker المحلي جاهز (بلا إنترنت)"
              : "جارٍ تهيئة WebWorker المحلي..."}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Camera + Local Image Picker */}
        <section className="space-y-4 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-black text-[#063330]">
                الماسح المحلي بالكاميرا أو الصورة
              </h2>
              <p className="text-xs text-[#2D4541]">
                {formatOmrText(
                  `الاختبار النشط: ${activeAssessment.title} (${formatOmrCount(activeAssessment.questionCount, "question", numeralMode)})`,
                  numeralMode,
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  data-testid="omr-start-camera-btn"
                  onClick={() => void startCamera()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0B4F4A] px-3.5 text-xs font-black text-white shadow-sm hover:bg-[#063330]"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  <span>تشغيل الكاميرا</span>
                </button>
              ) : (
                <>
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleTorch()}
                      className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
                        torchOn
                          ? "border-amber-400 bg-amber-100 text-amber-950"
                          : "border-slate-300 bg-white text-slate-700"
                      }`}
                    >
                      <Zap className="h-4 w-4" aria-hidden="true" />
                      <span>{torchOn ? "إطفاء الفلاش" : "فلاش"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-900 hover:bg-rose-100"
                  >
                    <CameraOff className="h-4 w-4" aria-hidden="true" />
                    <span>إيقاف</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Student identity fallback fields (overridden automatically by QR when pre-printed) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="scan-student-code" className="mb-1 block text-xs font-bold text-[#063330]">
                رمز الطالب (أو من QR)
              </label>
              <input
                id="scan-student-code"
                type="text"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[#B7CEB8] px-3 text-xs text-[#0C1F1D]"
                placeholder="مثال: 1042"
              />
            </div>
            <div>
              <label htmlFor="scan-student-name" className="mb-1 block text-xs font-bold text-[#063330]">
                اسم الطالب (اختياري)
              </label>
              <input
                id="scan-student-name"
                type="text"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[#B7CEB8] px-3 text-xs text-[#0C1F1D]"
                placeholder="يُحفظ في السجل الصفي"
              />
            </div>
            <div>
              <label htmlFor="scan-form-code" className="mb-1 block text-xs font-bold text-[#063330]">
                نموذج الورقة
              </label>
              <select
                id="scan-form-code"
                value={formCode}
                onChange={(e) => setFormCode(e.target.value as OmrFormCode)}
                className="min-h-10 w-full rounded-xl border border-[#B7CEB8] bg-white px-3 text-xs font-bold text-[#0C1F1D]"
              >
                <option value="A">نموذج A</option>
                <option value="B">نموذج B</option>
                <option value="C">نموذج C</option>
                <option value="D">نموذج D</option>
              </select>
            </div>
          </div>

          {/* Live camera viewport with 4-corner fiducial alignment guide */}
          <div className="relative overflow-hidden rounded-2xl border-2 border-dashed border-[#0B4F4A]/35 bg-[#061C1A] min-h-[240px] flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`h-full w-full object-cover ${cameraActive ? "block" : "hidden"}`}
            />

            {cameraActive ? (
              <>
                {/* 4 corner alignment brackets */}
                <div className="pointer-events-none absolute inset-4 border-2 border-[#D4AF37]/70 rounded-xl" aria-hidden="true">
                  <span className="absolute -right-1 -top-1 h-5 w-5 border-r-4 border-t-4 border-[#D4AF37]" />
                  <span className="absolute -left-1 -top-1 h-5 w-5 border-l-4 border-t-4 border-[#D4AF37]" />
                  <span className="absolute -right-1 -bottom-1 h-5 w-5 border-r-4 border-b-4 border-[#D4AF37]" />
                  <span className="absolute -left-1 -bottom-1 h-5 w-5 border-l-4 border-b-4 border-[#D4AF37]" />
                </div>
                <div className="absolute inset-x-0 bottom-3 flex justify-center">
                  <button
                    type="button"
                    data-testid="omr-capture-frame-btn"
                    disabled={isScanning}
                    onClick={() => void captureFromCamera()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#D4AF37] px-6 text-sm font-black text-[#1A1404] shadow-lg transition hover:bg-[#E5C14F] disabled:opacity-60"
                  >
                    {isScanning ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>التقاط ومعالجة الورقة محليًا</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="p-6 text-center text-emerald-50">
                <Camera className="mx-auto mb-2.5 h-10 w-10 text-[#D4AF37]" aria-hidden="true" />
                <p className="text-sm font-black">وجّه الكاميرا نحو علامات الزوايا الأربع أو اختر صورة محلية</p>
                <p className="mt-1 text-xs text-emerald-100/80">
                  تتم المعالجة داخل جهازك فورًا ولا تغادر صورة الورقة متصفحك أبدًا.
                </p>
              </div>
            )}
          </div>

          {/* Local image file upload (accessible label + strict accept) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D8E5D9] bg-[#F8FAF7] p-3.5">
            <div className="min-w-0">
              <p className="text-xs font-black text-[#063330]">معالجة صورة ورقة محفوظة على جهازك</p>
              <p className="text-[11px] text-[#2D4541]">
                يدعم PNG / JPEG / WebP — تُفكّك البكسلات محليًا في WebWorker وتُحذف من الذاكرة فورًا.
              </p>
            </div>
            <label
              htmlFor="omr-local-image-input"
              className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#0B4F4A] bg-white px-4 text-xs font-black text-[#0B4F4A] hover:bg-[#F2F8F5]"
            >
              {isScanning ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ImageUp className="h-4 w-4" aria-hidden="true" />
              )}
              <span>اختيار صورة للمعالجة المحلية</span>
              <input
                id="omr-local-image-input"
                data-testid="omr-local-image-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="اختيار صورة ورقة تظليل للمعالجة المحلية على الجهاز"
                onChange={(e) => void handleImageFileChange(e)}
                disabled={isScanning}
                className="sr-only"
              />
            </label>
          </div>

          {cameraError && (
            <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950">
              {cameraError}
            </p>
          )}
          {scanError && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-950">
              {scanError}
            </p>
          )}
          {duplicateAlert && (
            <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>{duplicateAlert}</span>
            </div>
          )}

          {/* Last scan immediate telemetry */}
          {lastScanResult && (
            <div
              data-testid="omr-last-scan-summary"
              className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black text-emerald-950">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>
                    اكتمل المسح المحلي خلال{" "}
                    {formatOmrNumber(Math.round(lastScanResult.result.processingTimeMs), numeralMode)} مللي ثانية
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                  <span className="rounded-full bg-white px-2.5 py-0.5 border border-emerald-200 text-emerald-900">
                    زوايا: {formatOmrNumber(lastScanResult.result.fiducialsDetected, numeralMode)} /{" "}
                    {formatOmrNumber(4, numeralMode)}
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 border border-emerald-200 text-emerald-900">
                    ثقة: {formatOmrPercent(lastScanResult.result.meanConfidence, numeralMode, true)}
                  </span>
                  {lastScanResult.result.needsHitlCount > 0 && (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 border border-amber-300 text-amber-950">
                      {formatOmrCount(lastScanResult.result.needsHitlCount, "flagged", numeralMode)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {lastScanResult.result.answers.slice(0, 20).map((ans) => {
                  const meta = OMR_BUBBLE_STATUS_META[ans.status];
                  return (
                    <span
                      key={ans.questionNumber}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      <span>س{formatOmrNumber(ans.questionNumber, numeralMode)}:</span>
                      <span>
                        {ans.selectedChoiceIndex !== null
                          ? getArabicChoiceLetter(ans.selectedChoiceIndex, activeAssessment.choiceCount)
                          : choiceLabels.length > 0 && ans.status === "double_mark"
                            ? "مزدوج"
                            : "—"}
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* IndexedDB Offline Queue Panel */}
        <section
          data-testid="omr-offline-queue-panel"
          className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-5"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-black text-[#063330]">
                  طابور IndexedDB المحلي (بلا إنترنت)
                </h2>
                <p className="text-[11px] text-[#2D4541]">
                  تُخزّن الإجابات المهيكلة فقط (JSON) محليًا وتُزامن عند الاتصال.
                </p>
              </div>
              <span className="rounded-full border border-[#D4AF37]/40 bg-[#FDF8E7] px-2.5 py-1 text-[11px] font-black text-[#735208]">
                {formatOmrCount(pendingCount, "queued", numeralMode)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="omr-sync-queue-btn"
                disabled={pendingCount === 0 || !isOnline || isSyncing || !isAuthenticated}
                onClick={() => void handleSyncPendingQueue()}
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#0B4F4A] px-4 text-xs font-black text-white shadow-sm hover:bg-[#063330] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isSyncing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CloudUpload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>مزامنة الإجابات المهيكلة ({formatOmrNumber(pendingCount, numeralMode)})</span>
              </button>
              {syncedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearSynced()}
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تنظيف المزامَن</span>
                </button>
              )}
            </div>

            {queuedRecords.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-600">
                الطابور المحلي فارغ حاليًا. كل ورقة تمسحها ستُحفظ هنا فورًا بأمان حتى عند انقطاع الشبكة.
              </div>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto pe-1">
                {queuedRecords.map((item) => {
                  const flagged = item.answers.filter((a) => a.needsHitl).length;
                  return (
                    <div
                      key={item.idempotencyKey}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#FCFDFC] p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-black text-[#063330]">
                          {item.studentName || `طالب ${item.studentCode}`}
                        </p>
                        <p className="text-[11px] text-[#2D4541]">
                          الرمز: {formatOmrNumber(item.studentCode, numeralMode)} · ثقة{" "}
                          {formatOmrPercent(item.meanConfidence, numeralMode, true)}
                          {flagged > 0 ? ` · ${formatOmrCount(flagged, "flagged", numeralMode)}` : ""}
                        </p>
                        {item.lastError && (
                          <p className="mt-1 text-[10px] font-bold text-rose-700">{item.lastError}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            item.syncStatus === "synced"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                              : item.syncStatus === "failed"
                                ? "border-rose-200 bg-rose-50 text-rose-900"
                                : "border-amber-200 bg-amber-50 text-amber-950"
                          }`}
                        >
                          {item.syncStatus === "synced"
                            ? "تمت المزامنة"
                            : item.syncStatus === "syncing"
                              ? "جارٍ..."
                              : item.syncStatus === "failed"
                                ? "تعذرت"
                                : "محلي"}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveQueued(item.idempotencyKey)}
                          aria-label={`حذف ورقة الطالب ${item.studentCode} من الطابور المحلي`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <p className="rounded-xl bg-[#F7FAF7] px-3 py-2 text-[11px] leading-relaxed text-[#2D4541]">
            تخضع كل عملية مزامنة لفحص <strong className="text-[#063330]">PDPL</strong> صارم يمنع إرسال أي بايت صورة أو رابط بيانات (DataURL) إلى الخادم.
          </p>
        </section>
      </div>
    </div>
  );
}

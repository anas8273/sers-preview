import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, FileCheck2, Info, Loader2, RefreshCw, UploadCloud, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { TRPCClientError } from "@trpc/client";

export type EvidenceUploadStatus = {
  id: string;
  state: string;
  revision: number;
  assetId?: number | null;
};

export type SupportedEvidenceMime =
  | "application/pdf"
  | "image/png"
  | "image/jpeg"
  | "text/plain";

export const DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES = 16 * 1024 * 1024;

export const SUPPORTED_EVIDENCE_EXTENSIONS: Readonly<Record<string, SupportedEvidenceMime>> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  txt: "text/plain",
};

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "avi", "mkv", "webm", "wmv", "m4v", "3gp"]);
const OFFICE_EXTENSIONS = new Set(["doc", "docx", "ppt", "pptx", "xls", "xlsx", "odt", "odp", "ods"]);

export type FileCompatibilityResult =
  | { valid: true; mimeType: SupportedEvidenceMime; extension: string }
  | { valid: false; code: "empty" | "oversized" | "unsupported_video" | "unsupported_office" | "unsupported_other"; messageAr: string; alternativeAr: string };

/**
 * A19: Pre-upload file compatibility validator.
 * Rejects unsupported formats (video, Word/PowerPoint/Excel, oversized, empty) immediately
 * with clear Arabic guidance and honest alternatives BEFORE attempting an upload.
 */
export function validateEvidenceFileBeforeUpload(
  file: { name: string; size: number; type?: string } | null | undefined,
  maxBytes: number = DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES,
): FileCompatibilityResult {
  if (!file) {
    return {
      valid: false,
      code: "empty",
      messageAr: "اختر ملفًا أولًا.",
      alternativeAr: "يمكنك رفع ملف PDF أو صورة PNG/JPEG أو ملف نصي TXT، أو إضافة رابط شاهد موثق.",
    };
  }
  const ext = file.name.includes(".") ? (file.name.split(".").pop()?.toLowerCase() ?? "") : "";
  const mime = SUPPORTED_EVIDENCE_EXTENSIONS[ext];

  if (!mime) {
    if (VIDEO_EXTENSIONS.has(ext) || file.type?.startsWith("video/")) {
      return {
        valid: false,
        code: "unsupported_video",
        messageAr: "ملفات الفيديو غير مدعومة للرفع المباشر في مكتبة الشواهد.",
        alternativeAr: "البديل الموصى به: ارفع الفيديو على منصة معتمدة وأضفه كـ«رابط شاهد»، أو أرفق لقطات شاشة (PNG/PDF) مع وصف نصي للتنفيذ.",
      };
    }
    if (OFFICE_EXTENSIONS.has(ext)) {
      return {
        valid: false,
        code: "unsupported_office",
        messageAr: "ملفات Office (Word وPowerPoint وExcel) غير مدعومة للرفع المباشر هنا.",
        alternativeAr: "البديل الموصى به: صدّر المستند بصيغة PDF أولًا ثم ارفعه كشاهد موثق ليظهر بدقة في المعاينة والطباعة.",
      };
    }
    return {
      valid: false,
      code: "unsupported_other",
      messageAr: "صيغة الملف غير مدعومة. الصيغ المقبولة: PDF وPNG وJPEG وTXT فقط.",
      alternativeAr: "البديل الموصى به: حوّل الملف إلى PDF أو صورة PNG/JPEG، أو أضف رابطًا أو ملخصًا نصيًا موثقًا.",
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      code: "empty",
      messageAr: "الملف فارغ (0 بايت) ولا يمكن قبوله كشاهد.",
      alternativeAr: "تحقق من سلامة الملف على جهازك ثم أعد اختياره.",
    };
  }

  const effectiveLimit = maxBytes > 0 ? maxBytes : DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES;
  if (file.size > effectiveLimit) {
    const limitMb = Math.round(effectiveLimit / (1024 * 1024));
    return {
      valid: false,
      code: "oversized",
      messageAr: `يتجاوز حجم الملف الحد الأقصى المسموح به (${limitMb} ميجابايت).`,
      alternativeAr: "البديل الموصى به: اضغط ملف PDF أو قلّل دقة الصور، أو أضف رابطًا معتمدًا للملف الكامل مع مقتطف PDF.",
    };
  }

  return { valid: true, mimeType: mime, extension: ext };
}

/**
 * A19 / A07: Success badge is allowed ONLY when server confirmed `state === "ready"`
 * AND returned a real durable numeric `assetId`.
 */
export function isDurableUploadComplete(status: EvidenceUploadStatus | null | undefined): boolean {
  return Boolean(
    status &&
      status.state === "ready" &&
      typeof status.assetId === "number" &&
      Number.isInteger(status.assetId) &&
      status.assetId > 0,
  );
}

const stateLabels: Record<string, string> = {
  issued: "جاهز لاستقبال الملف",
  receiving: "جارٍ التحقق من وصول الملف",
  quarantined: "اكتمل الاستقبال والملف ينتظر الفحص",
  validating: "جارٍ فحص الملف",
  ready: "أُضيف الشاهد إلى مكتبتك بشكل دائم",
  rejected: "لم يجتز الملف التحقق المطلوب",
  cancelled: "أُلغي الرفع",
  expired: "انتهت مهلة الرفع",
};

const finalStates = new Set(["ready", "rejected", "cancelled", "expired"]);

function readPending(cacheKey: string): EvidenceUploadStatus | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(cacheKey) ?? "null");
    return value && typeof value.id === "string" && /^[a-f0-9-]{36}$/i.test(value.id) && Number.isSafeInteger(value.revision)
      ? { id: value.id, state: String(value.state), revision: value.revision }
      : null;
  } catch {
    return null;
  }
}

export default function PrivateEvidenceUpload() {
  const identity = trpc.auth.me.useQuery(undefined, { retry: false });
  return identity.data ? <EvidenceUploadForUser key={identity.data.id} userId={identity.data.id} /> : null;
}

function EvidenceUploadForUser({ userId }: { userId: number }) {
  const cacheKey = `sers-evidence-upload-v2:${userId}`;
  const utils = trpc.useUtils();
  const capabilities = trpc.evidenceUpload.capabilities.useQuery(undefined, { retry: false });
  const organizations = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const begin = trpc.evidenceUpload.begin.useMutation();
  const complete = trpc.evidenceUpload.complete.useMutation();
  const cancel = trpc.evidenceUpload.cancel.useMutation();
  const [file, setFile] = useState<File | null>(null);
  const [scope, setScope] = useState("personal");
  const [status, setStatus] = useState<EvidenceUploadStatus | null>(() => readPending(cacheKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [alternativeHint, setAlternativeHint] = useState("");
  const key = useRef(crypto.randomUUID());
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const active = Boolean(status && !finalStates.has(status.state));
  const maxBytes = capabilities.data?.maxBytes ?? DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES;
  const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
  const durableSuccess = isDurableUploadComplete(status);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);

  function remember(value: EvidenceUploadStatus | null) {
    if (!alive.current) return;
    setStatus(value);
    try {
      if (value && !finalStates.has(value.state)) {
        sessionStorage.setItem(cacheKey, JSON.stringify({ id: value.id, state: value.state, revision: value.revision }));
      } else {
        sessionStorage.removeItem(cacheKey);
      }
    } catch { /* Browser storage is optional; the server keeps the upload. */ }
  }

  function handleError(problem: unknown) {
    if (!alive.current) return;
    if (problem instanceof TRPCClientError && problem.data?.code === "NOT_FOUND") {
      remember(null);
      key.current = crypto.randomUUID();
      setError("الطلب السابق لم يعد متاحًا. يمكنك بدء رفع جديد.");
    } else {
      setError(problem instanceof Error ? problem.message : "تعذر إكمال الرفع؛ تحقق من الحالة وأعد المحاولة");
    }
  }

  function handleFileSelected(selected: File | null) {
    setError("");
    setAlternativeHint("");
    if (!status) key.current = crypto.randomUUID();
    if (!selected) {
      setFile(null);
      return;
    }
    const check = validateEvidenceFileBeforeUpload(selected, maxBytes);
    if (!check.valid) {
      setFile(null);
      setError(check.messageAr);
      setAlternativeHint(check.alternativeAr);
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setFile(selected);
  }

  async function settle(value: EvidenceUploadStatus) {
    remember(value);
    if (isDurableUploadComplete(value)) {
      await utils.domain.asset.list.invalidate();
      return;
    }
    if (["receiving", "quarantined", "validating"].includes(value.state)) {
      const next = await complete.mutateAsync({ id: value.id });
      if (next) {
        remember(next);
        if (isDurableUploadComplete(next)) {
          await utils.domain.asset.list.invalidate();
        }
      }
    }
  }

  async function run(resume = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    setAlternativeHint("");
    try {
      let current: EvidenceUploadStatus;
      if (resume && status) {
        current = await utils.evidenceUpload.status.fetch({ id: status.id });
      } else {
        const check = validateEvidenceFileBeforeUpload(file, maxBytes);
        if (!check.valid || !file) {
          setAlternativeHint(check.valid ? "" : check.alternativeAr);
          throw new Error(check.valid ? "اختر ملفًا أولًا" : check.messageAr);
        }
        current = await begin.mutateAsync({
          idempotencyKey: key.current,
          fileName: file.name,
          mimeType: check.mimeType,
          expectedBytes: file.size,
          ownerType: scope === "personal" ? "personal" : "organization",
          organizationId: scope === "personal" ? undefined : Number(scope),
        });
      }
      remember(current);
      if (current.state === "issued") {
        if (!file) throw new Error("الطلب محفوظ؛ اختر الملف نفسه لاستكماله أو ألغِ الطلب وابدأ من جديد");
        controller.current = new AbortController();
        const response = await fetch(`/api/evidence/uploads/${current.id}?revision=${current.revision}`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
          signal: controller.current.signal,
        });
        const body = await response.json();
        if (!response.ok) {
          if (response.status === 404) {
            remember(null);
            key.current = crypto.randomUUID();
          }
          throw new Error(body.error || "تعذر استقبال الملف");
        }
        current = body;
      }
      await settle(current);
    } catch (problem) {
      handleError(problem);
    } finally {
      if (alive.current) setBusy(false);
      controller.current = null;
    }
  }

  async function cancelCurrent() {
    if (!status) return;
    controller.current?.abort();
    setError("");
    try {
      const current = await utils.evidenceUpload.status.fetch({ id: status.id });
      remember(await cancel.mutateAsync({ id: current.id, expectedRevision: current.revision }));
    } catch (problem) {
      handleError(problem);
    }
  }

  function reset() {
    remember(null);
    setFile(null);
    setError("");
    setAlternativeHint("");
    key.current = crypto.randomUUID();
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <section aria-label="رفع ملف شاهد" className="mt-6 rounded-2xl border border-teal-200 bg-white p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <UploadCloud className="mt-1 h-6 w-6 text-teal-700" />
        <div>
          <h2 className="text-sm font-bold text-slate-950">رفع ملف شاهد</h2>
          <p className="mt-1 text-xs leading-6 text-slate-600">
            لا يظهر الشاهد كـ«محفوظ» إلا بعد اكتمال الفحص وإصدار معرّف دائم من الخادم.
          </p>
        </div>
      </div>

      {/* A19: Pre-selection compatibility notice + honest alternatives */}
      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-6 text-slate-700">
        <div className="flex items-center gap-1.5 font-bold text-slate-900">
          <Info className="h-4 w-4 text-teal-700" />
          <span>الصيغ المقبولة قبل اختيار الملف</span>
        </div>
        <ul className="mt-1.5 list-disc space-y-0.5 pr-5">
          <li><strong>المدعوم مباشرًا:</strong> <span dir="ltr">PDF · PNG · JPEG · TXT</span> — بحد أقصى {maxMb} ميجابايت.</li>
          <li><strong>ملفات Word / PowerPoint / Excel:</strong> صدّرها إلى PDF أولًا لرفعها بدقة.</li>
          <li><strong>الفيديو أو الملفات الأكبر من {maxMb} ميجابايت:</strong> أضفها كـ«رابط شاهد» معتمد أو أرفق لقطات PDF/PNG مع ملخص تنفيذي.</li>
        </ul>
      </div>

      {capabilities.isLoading ? (
        <p className="mt-3 text-xs text-slate-500">جارٍ التحقق من إتاحة الرفع...</p>
      ) : (
        !capabilities.data?.enabled && (
          <p className="mt-3 text-xs leading-6 text-amber-800">
            رفع ملفات جديدة غير متاح حاليًا. يمكنك إضافة شاهد نصي أو رابط موثق.
          </p>
        )
      )}

      {(capabilities.data?.enabled || active) && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-700">
            الملف
            <input
              ref={fileInput}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              disabled={busy || Boolean(status && status.state !== "issued")}
              onChange={event => handleFileSelected(event.target.files?.[0] ?? null)}
              className="mt-2 block w-full rounded-xl border border-slate-200 p-2 text-xs font-normal"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            المكتبة
            <select
              value={scope}
              onChange={event => {
                setScope(event.target.value);
                key.current = crypto.randomUUID();
              }}
              disabled={busy || Boolean(status)}
              className="mt-2 block w-full rounded-xl border border-slate-200 bg-white p-2.5 text-sm font-normal"
            >
              <option value="personal">مكتبتي الشخصية</option>
              {organizations.data
                ?.filter(org => ["owner", "admin", "member"].includes(org.role))
                .map(org => (
                  <option value={org.id} key={org.id}>
                    {org.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}

      {file && !error && !status && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-teal-100 bg-teal-50/70 px-3 py-2 text-xs text-teal-900">
          <FileCheck2 className="h-4 w-4 shrink-0 text-teal-700" />
          <span>
            الملف متوافق وجاهز للرفع: <strong dir="ltr">{file.name}</strong> ({Math.max(1, Math.round(file.size / 1024))} كيلوبايت)
          </span>
        </div>
      )}

      {status && (
        <div
          className={`mt-4 rounded-xl p-3 text-sm ${
            durableSuccess
              ? "bg-emerald-50 text-emerald-800"
              : status.state === "ready"
                ? "bg-amber-50 text-amber-900"
                : "bg-slate-50 text-slate-700"
          }`}
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2">
            {durableSuccess ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : status.state === "ready" ? (
              <AlertCircle className="h-4 w-4" />
            ) : busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : null}
            <span>
              {durableSuccess
                ? stateLabels.ready
                : status.state === "ready"
                  ? "اكتمل الرفع لكن لم يُؤكد معرّف الشاهد الدائم بعد؛ تحقق من الحالة قبل الاعتماد."
                  : (stateLabels[status.state] ?? "طلب الرفع محفوظ")}
            </span>
          </div>
          {status.state === "rejected" && (
            <p className="mt-1 text-xs leading-6">
              استخدم ملفًا سليمًا غير مشفر ومن أحد الأنواع المدعومة (PDF/PNG/JPEG/TXT)، ثم ابدأ طلبًا جديدًا.
            </p>
          )}
          {durableSuccess && status.assetId && (
            <a
              href={`/api/evidence/assets/${status.assetId}/download`}
              className="mt-2 inline-flex items-center gap-1 text-xs font-bold"
            >
              <Download className="h-4 w-4" />
              تنزيل الشاهد (معرّف #{status.assetId})
            </a>
          )}
        </div>
      )}

      {error && (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-6 text-red-800" role="alert">
          <p className="font-bold">{error}</p>
          {alternativeHint && <p className="mt-1 text-red-700">{alternativeHint}</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {!status && capabilities.data?.enabled && (
          <button
            onClick={() => void run()}
            disabled={!file || busy}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
            رفع وفحص الملف
          </button>
        )}
        {active && (
          <>
            <button
              onClick={() => void run(true)}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl border border-teal-200 px-3 py-2.5 text-xs font-bold text-teal-800 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              تحقق من الحالة واستكمل
            </button>
            <button
              onClick={() => void cancelCurrent()}
              disabled={cancel.isPending}
              className="inline-flex items-center gap-2 rounded-xl border border-red-200 px-3 py-2.5 text-xs font-bold text-red-700"
            >
              <X className="h-4 w-4" />
              إلغاء الرفع
            </button>
          </>
        )}
        {status && finalStates.has(status.state) && (
          <button
            onClick={reset}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-700"
          >
            رفع ملف آخر
          </button>
        )}
      </div>
    </section>
  );
}

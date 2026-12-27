/**
 * مكون عرض شاهد واحد - صورة/رابط/ملف/فيديو
 * F04 / A39 / K04: safe wrapping for long mixed Arabic+English filenames,
 * >=44x44px touch targets, always visible & keyboard-focusable without hover.
 */
import { Image, FileText, Video, Link as LinkIcon, QrCode, Trash2, Type, RotateCcw } from "lucide-react";
import { generateQRDataURL } from "@/lib/qr-utils";
import type { Evidence } from "@/lib/standards-data";

interface Props {
  evidence: Evidence;
  onRemove: (id: string) => void;
  onToggleDisplay?: (id: string) => void;
  onUndo?: (id: string) => void;
}

export default function EvidenceCard({ evidence, onRemove, onToggleDisplay, onUndo }: Props) {
  const ev = evidence;

  return (
    <article
      dir="rtl"
      data-testid="evidence-card"
      className="max-w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-3 transition-colors hover:border-slate-300"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {ev.type === "image" && <Image className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" aria-hidden="true" />}
          {ev.type === "link" && <LinkIcon className="mt-0.5 h-4 w-4 shrink-0 text-purple-500" aria-hidden="true" />}
          {ev.type === "file" && <FileText className="mt-0.5 h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />}
          {ev.type === "video" && <Video className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />}
          {ev.type === "text" && <Type className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />}
          <span
            data-testid="evidence-card-title"
            className="min-w-0 flex-1 text-xs font-semibold leading-5 text-slate-800 break-words [overflow-wrap:anywhere]"
          >
            {ev.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onUndo && (
            <button
              type="button"
              data-testid="evidence-card-undo"
              onClick={() => onUndo(ev.id)}
              aria-label={`تراجع عن حذف الشاهد ${ev.title}`}
              title="تراجع"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
          {ev.type === "image" && onToggleDisplay && (
            <button
              type="button"
              data-testid="evidence-card-toggle-display"
              onClick={() => onToggleDisplay(ev.id)}
              aria-label={ev.displayAs === "image" ? `تحويل ${ev.title} إلى باركود QR` : `عرض ${ev.title} كصورة`}
              title={ev.displayAs === "image" ? "تحويل لباركود QR" : "عرض كصورة"}
              className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                ev.displayAs === "qr"
                  ? "bg-violet-100 text-violet-700"
                  : "bg-blue-100 text-blue-700"
              }`}
            >
              {ev.displayAs === "image" ? (
                <QrCode className="h-4 w-4" />
              ) : (
                <Image className="h-4 w-4" />
              )}
            </button>
          )}
          <button
            type="button"
            data-testid="evidence-card-delete"
            onClick={() => onRemove(ev.id)}
            aria-label={`حذف الشاهد ${ev.title}`}
            title="حذف الشاهد"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-red-600 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Preview */}
      {ev.type === "image" && ev.content && (
        ev.displayAs === "image" ? (
          <img src={ev.content} alt={ev.title} className="max-h-32 max-w-full rounded-lg border border-slate-200 object-contain" />
        ) : (
          <div className="flex items-center gap-3 rounded-lg bg-violet-50 p-2">
            <img src={generateQRDataURL(ev.content.substring(0, 200))} alt="QR" className="h-12 w-12 shrink-0" />
            <span className="min-w-0 flex-1 text-[11px] text-violet-700 break-words">سيظهر كباركود QR في الملف</span>
          </div>
        )
      )}

      {ev.type === "link" && ev.content && (
        <div className="flex items-center gap-3 rounded-lg bg-purple-50 p-2">
          <img src={generateQRDataURL(ev.content)} alt="QR" className="h-12 w-12 shrink-0" />
          <span dir="ltr" className="ltr-isolate min-w-0 flex-1 text-[11px] text-purple-700 break-words [overflow-wrap:anywhere]">{ev.content}</span>
        </div>
      )}

      {ev.type === "video" && (
        <div className="flex items-center gap-3 rounded-lg bg-red-50 p-2">
          <Video className="h-6 w-6 shrink-0 text-red-500" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-800 break-words [overflow-wrap:anywhere]">{ev.title}</p>
            <p className="text-[11px] text-red-600">سيتحول لباركود QR في الملف</p>
          </div>
        </div>
      )}

      {ev.type === "file" && (
        <div className="flex items-center gap-3 rounded-lg bg-orange-50 p-2">
          <FileText className="h-6 w-6 shrink-0 text-orange-500" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-800 break-words [overflow-wrap:anywhere]">{ev.title}</p>
            <p className="text-[11px] text-orange-600">سيتحول لباركود QR في الملف</p>
          </div>
        </div>
      )}
    </article>
  );
}

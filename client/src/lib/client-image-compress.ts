/**
 * P0-02: Client-side smartphone photo compression (<= 6 MP, max edge 2560px)
 * and iPhone HEIC/HEIF guard before evidence upload.
 */

export const MAX_UPLOAD_IMAGE_PIXELS = 6_000_000;
export const MAX_UPLOAD_IMAGE_EDGE_PX = 2560;
export const DEFAULT_UPLOAD_JPEG_QUALITY = 0.86;
export const FALLBACK_UPLOAD_JPEG_QUALITY = 0.72;
export const MAX_CLIENT_DECODE_IMAGE_BYTES = 64 * 1024 * 1024;

export const HEIC_UNSUPPORTED_MESSAGE_AR =
  "صيغة صور آيفون (HEIC/HEIF) غير مدعومة للتحويل التلقائي في هذا المتصفح.";

export const HEIC_GUIDANCE_AR =
  "على آيفون: افتح الإعدادات ← الكاميرا ← التنسيقات ← اختر «الأكثر توافقًا» لحفظ الصور بصيغة JPEG تلقائيًا، أو صدّر الصورة الحالية كـ JPEG/PNG أو PDF ثم أعد رفعها.";

const HEIC_EXTENSIONS = new Set(["heic", "heif"]);
const HEIC_MIME_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

const COMPRESSIBLE_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png"]);
const COMPRESSIBLE_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png"]);

export interface ScaledImageDimensions {
  width: number;
  height: number;
  scale: number;
  resized: boolean;
  originalWidth: number;
  originalHeight: number;
  originalPixels: number;
  targetPixels: number;
}

export interface ImageScalingOptions {
  maxPixels?: number;
  maxEdgePx?: number;
}

export interface CompressImageOptions extends ImageScalingOptions {
  quality?: number;
  maxBytes?: number;
}

export type CompressImageResult =
  | {
      ok: true;
      file: File;
      compressed: boolean;
      convertedFromHeic: boolean;
      originalBytes: number;
      finalBytes: number;
      originalWidth?: number;
      originalHeight?: number;
      finalWidth?: number;
      finalHeight?: number;
    }
  | {
      ok: false;
      code: "heic_unsupported" | "decode_failed" | "too_large_to_process";
      messageAr: string;
      alternativeAr: string;
    };

function extractLowerExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return "";
  return trimmed.slice(dotIdx + 1).toLowerCase();
}

/**
 * Detects Apple HEIC/HEIF photos by extension or MIME type.
 */
export function isHeicFile(file: { name: string; type?: string } | null | undefined): boolean {
  if (!file) return false;
  const ext = extractLowerExtension(file.name);
  if (HEIC_EXTENSIONS.has(ext)) return true;
  const mime = (file.type ?? "").trim().toLowerCase();
  return HEIC_MIME_TYPES.has(mime);
}

/**
 * Detects JPEG/PNG raster images eligible for client-side inspection/downscaling.
 */
export function isCompressibleImageFile(
  file: { name: string; type?: string } | null | undefined,
): boolean {
  if (!file) return false;
  if (isHeicFile(file)) return true;
  const ext = extractLowerExtension(file.name);
  if (COMPRESSIBLE_IMAGE_EXTENSIONS.has(ext)) return true;
  const mime = (file.type ?? "").trim().toLowerCase();
  return COMPRESSIBLE_IMAGE_MIMES.has(mime);
}

/**
 * Sanitizes filenames against characters rejected by the upload endpoint
 * (such as `:` in Linux/macOS screenshots, path separators, or control chars).
 */
export function sanitizeUploadFileName(fileName: string): string {
  const cleaned = fileName
    .replace(/[\\/\x00-\x1f\x7f:]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "evidence-file";
  }
  if (cleaned.length <= 255) return cleaned;
  const ext = extractLowerExtension(cleaned);
  if (ext && ext.length <= 10) {
    const suffix = `.${ext}`;
    return `${cleaned.slice(0, 255 - suffix.length)}${suffix}`;
  }
  return cleaned.slice(0, 255);
}

/**
 * Produces a clean `.jpg` filename preserving the base name after JPEG re-encoding.
 */
export function buildJpegFileName(fileName: string): string {
  const safe = sanitizeUploadFileName(fileName);
  const ext = extractLowerExtension(safe);
  const base = ext ? safe.slice(0, -(ext.length + 1)) : safe;
  const normalizedBase = base.trim() || "evidence-photo";
  const maxBaseLen = 255 - 4;
  return `${normalizedBase.slice(0, maxBaseLen)}.jpg`;
}

/**
 * Pure dimension math guaranteeing output stays within `<= maxPixels` (default 6 MP)
 * AND `max(width, height) <= maxEdgePx` (default 2560px) while preserving aspect ratio.
 */
export function computeScaledImageDimensions(
  width: number,
  height: number,
  options: ImageScalingOptions = {},
): ScaledImageDimensions {
  const maxPixels = options.maxPixels ?? MAX_UPLOAD_IMAGE_PIXELS;
  const maxEdgePx = options.maxEdgePx ?? MAX_UPLOAD_IMAGE_EDGE_PX;

  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError("Image dimensions must be positive finite numbers");
  }
  if (!Number.isFinite(maxPixels) || maxPixels <= 0 || !Number.isFinite(maxEdgePx) || maxEdgePx <= 0) {
    throw new RangeError("Scaling limits must be positive finite numbers");
  }

  const origW = Math.round(width);
  const origH = Math.round(height);
  const originalPixels = origW * origH;
  const maxEdge = Math.max(origW, origH);

  if (originalPixels <= maxPixels && maxEdge <= maxEdgePx) {
    return {
      width: origW,
      height: origH,
      scale: 1,
      resized: false,
      originalWidth: origW,
      originalHeight: origH,
      originalPixels,
      targetPixels: originalPixels,
    };
  }

  const edgeScale = maxEdge > maxEdgePx ? maxEdgePx / maxEdge : 1;
  const pixelScale = originalPixels > maxPixels ? Math.sqrt(maxPixels / originalPixels) : 1;
  const scale = Math.min(edgeScale, pixelScale);

  let targetW = Math.max(1, Math.floor(origW * scale));
  let targetH = Math.max(1, Math.floor(origH * scale));

  // Defensive guard against floating-point edge cases
  while (targetW * targetH > maxPixels && (targetW > 1 || targetH > 1)) {
    if (targetW >= targetH && targetW > 1) {
      targetW -= 1;
    } else if (targetH > 1) {
      targetH -= 1;
    }
  }

  return {
    width: targetW,
    height: targetH,
    scale,
    resized: true,
    originalWidth: origW,
    originalHeight: origH,
    originalPixels,
    targetPixels: targetW * targetH,
  };
}

interface DecodedImageHandle {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageInBrowser(file: File): Promise<DecodedImageHandle> {
  if (typeof createImageBitmap === "function") {
    try {
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        bitmap = await createImageBitmap(file);
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // ignore close error
          }
        },
      };
    } catch {
      // Fall through to HTMLImageElement decoding (some browsers decode formats on <img> differently)
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("Image decoding APIs are unavailable in this runtime");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = "async";
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Browser failed to decode image"));
      element.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => {
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function encodeCanvasToJpegBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const offscreen = new OffscreenCanvas(width, height);
    const ctx = offscreen.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, width, height);
      const blob = await offscreen.convertToBlob({ type: "image/jpeg", quality });
      offscreen.width = 0;
      offscreen.height = 0;
      return blob;
    }
  }

  if (typeof document === "undefined") {
    throw new Error("Canvas API is unavailable in this runtime");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error("Failed to acquire 2D canvas context");
  }

  try {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, width, height);

    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!blob) {
      throw new Error("Failed to encode image as JPEG");
    }
    return blob;
  } finally {
    // Release backing buffer immediately to avoid iOS Safari memory spikes
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Inspects an image file before upload:
 * - Detects `.heic`/`.heif`: decodes & converts to JPEG if natively supported by browser,
 *   otherwise returns friendly Arabic iPhone guidance error.
 * - Downscales any image exceeding 6 MP or 2560px edge (or exceeding `maxBytes`)
 *   preserving aspect ratio and re-encoding as JPEG (`quality: 0.86`).
 * - Leaves non-image files and already-small compatible images untouched (with clean filename).
 */
export async function compressImageForUpload(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressImageResult> {
  const heic = isHeicFile(file);
  if (!heic && !isCompressibleImageFile(file)) {
    return {
      ok: true,
      file,
      compressed: false,
      convertedFromHeic: false,
      originalBytes: file.size,
      finalBytes: file.size,
    };
  }

  if (file.size > MAX_CLIENT_DECODE_IMAGE_BYTES) {
    return {
      ok: false,
      code: "too_large_to_process",
      messageAr: "حجم الصورة كبير جدًا للمعالجة داخل المتصفح (أكبر من 64 ميجابايت).",
      alternativeAr: "قلّل دقة الصورة من تطبيق الصور أو صدّرها كملف PDF ثم أعد الرفع.",
    };
  }

  let decoded: DecodedImageHandle;
  try {
    decoded = await decodeImageInBrowser(file);
  } catch {
    if (heic) {
      return {
        ok: false,
        code: "heic_unsupported",
        messageAr: HEIC_UNSUPPORTED_MESSAGE_AR,
        alternativeAr: HEIC_GUIDANCE_AR,
      };
    }
    return {
      ok: false,
      code: "decode_failed",
      messageAr: "تعذر قراءة الصورة للتحقق من دقتها. تأكد من سلامة الملف وأنه بصيغة JPEG أو PNG صالحة.",
      alternativeAr: "أعد حفظ الصورة بصيغة JPEG أو PNG، أو حوّلها إلى PDF ثم أعد المحاولة.",
    };
  }

  try {
    const dims = computeScaledImageDimensions(decoded.width, decoded.height, options);
    const exceedsBytes = typeof options.maxBytes === "number" && options.maxBytes > 0 && file.size > options.maxBytes;
    const mustReencode = dims.resized || heic || exceedsBytes;

    if (!mustReencode) {
      const cleanName = sanitizeUploadFileName(file.name);
      const outputFile =
        cleanName === file.name
          ? file
          : new File([file], cleanName, { type: file.type, lastModified: file.lastModified });
      return {
        ok: true,
        file: outputFile,
        compressed: false,
        convertedFromHeic: false,
        originalBytes: file.size,
        finalBytes: outputFile.size,
        originalWidth: dims.originalWidth,
        originalHeight: dims.originalHeight,
        finalWidth: dims.width,
        finalHeight: dims.height,
      };
    }

    const quality = options.quality ?? DEFAULT_UPLOAD_JPEG_QUALITY;
    let blob = await encodeCanvasToJpegBlob(decoded.source, dims.width, dims.height, quality);

    if (
      typeof options.maxBytes === "number" &&
      options.maxBytes > 0 &&
      blob.size > options.maxBytes &&
      quality > FALLBACK_UPLOAD_JPEG_QUALITY
    ) {
      blob = await encodeCanvasToJpegBlob(
        decoded.source,
        dims.width,
        dims.height,
        FALLBACK_UPLOAD_JPEG_QUALITY,
      );
    }

    const nextName = buildJpegFileName(file.name);
    const encodedFile = new File([blob], nextName, {
      type: "image/jpeg",
      lastModified: file.lastModified || Date.now(),
    });

    return {
      ok: true,
      file: encodedFile,
      compressed: true,
      convertedFromHeic: heic,
      originalBytes: file.size,
      finalBytes: encodedFile.size,
      originalWidth: dims.originalWidth,
      originalHeight: dims.originalHeight,
      finalWidth: dims.width,
      finalHeight: dims.height,
    };
  } catch {
    if (heic) {
      return {
        ok: false,
        code: "heic_unsupported",
        messageAr: HEIC_UNSUPPORTED_MESSAGE_AR,
        alternativeAr: HEIC_GUIDANCE_AR,
      };
    }
    return {
      ok: false,
      code: "decode_failed",
      messageAr: "تعذر ضغط الصورة تلقائيًا داخل المتصفح.",
      alternativeAr: "قلّل دقة الصورة يدويًا أو صدّرها بصيغة PDF ثم أعد المحاولة.",
    };
  } finally {
    decoded.cleanup();
  }
}

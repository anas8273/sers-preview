/**
 * نظام تصدير PDF - يستخدم Server-Side Rendering عبر Puppeteer
 * يحل مشكلة الحروف العربية المفككة في html2canvas بشكل نهائي
 * محسّن ليطابق جودة edu-forms.com
 * 
 * الآلية:
 * 1. يأخذ HTML من العنصر المحدد
 * 2. يرسله إلى السيرفر عبر /api/export-pdf
 * 3. السيرفر يستخدم Puppeteer (Chromium) لتحويل HTML إلى PDF
 * 4. النتيجة: PDF بجودة عالية مع نصوص عربية مثالية
 */

import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";

export interface PdfTemplate {
  headerBg: string;
  headerText: string;
  accent: string;
  borderColor: string;
  bodyBg: string;
  fontFamily: string;
  coverImageUrl?: string;
  logoUrl?: string;
}

export const DEFAULT_TEMPLATE: PdfTemplate = {
  headerBg: "#0097A7",
  headerText: "#FFFFFF",
  accent: "#0097A7",
  borderColor: "#B2EBF2",
  bodyBg: "#FFFFFF",
  fontFamily: "Cairo",
};

export type ExportNumeralMode = NumeralMode;

export type ExportDownloadMethod = "web-share" | "anchor-download" | "cancelled";

export interface DownloadOrShareResult {
  method: ExportDownloadMethod;
  filename: string;
}

export interface DownloadOrShareOptions {
  title?: string;
  text?: string;
  /** Set false to force direct `<a download>` even when Web Share Level 2 is available. */
  preferShare?: boolean;
  /** Optional dependency injection for unit testing without mutating global navigator/document/URL. */
  nav?: Partial<Pick<Navigator, "share" | "canShare">>;
  doc?: Document;
  urlApi?: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
}

/**
 * Formats digits in plain Arabic/bilingual export text between Arabic-Indic (`١٢٣`)
 * and Western (`123`) numerals via `@shared/arabic-plural` while keeping URLs, emails,
 * and document codes intact.
 */
export function formatExportTextNumerals(
  input: string,
  mode: ExportNumeralMode = "western",
): string {
  const source = String(input ?? "");
  if (!source) return source;
  return formatNumeralString(source, mode, { smartPreserve: true });
}

/**
 * Applies Arabic-Indic or Western numeral formatting to visible text segments of an HTML fragment
 * without mutating tags, attributes, inline styles, or `<style>`/`<script>` blocks.
 */
export function applyNumeralModeToHtml(
  html: string,
  mode: ExportNumeralMode = "western",
): string {
  const source = String(html ?? "");
  if (!source) return source;
  const parts = source.split(/(<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>)/gi);
  return parts
    .map(part => {
      if (!part || part.startsWith("<")) return part;
      return formatExportTextNumerals(part, mode);
    })
    .join("");
}

function sanitizeDownloadFilename(filename: string): string {
  const trimmed = String(filename ?? "").trim();
  const cleaned = trimmed.replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "_");
  return cleaned || "document.pdf";
}

/**
 * Mobile-friendly export delivery helper (`<= 6` taps on iOS Safari):
 * - Uses feature detection (`navigator.canShare({ files })` + `navigator.share({ files })`)
 *   without User-Agent sniffing so iPhone/iPad users can save to Files or share via WhatsApp in one tap.
 * - Treats `AbortError` as intentional user dismissal (never triggers a duplicate download).
 * - Falls back cleanly to a temporary `<a download>` anchor with delayed `URL.revokeObjectURL`.
 */
export async function downloadOrShareExportBlob(
  blob: Blob,
  filename: string,
  options?: DownloadOrShareOptions,
): Promise<DownloadOrShareResult> {
  const safeFilename = sanitizeDownloadFilename(filename);
  const nav = options?.nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  const preferShare = options?.preferShare !== false;

  if (
    preferShare &&
    nav &&
    typeof nav.share === "function" &&
    typeof nav.canShare === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const shareFile = new File([blob], safeFilename, {
        type: blob.type || "application/octet-stream",
      });
      const shareData: ShareData = {
        files: [shareFile],
        title: options?.title || safeFilename,
        ...(options?.text ? { text: options.text } : {}),
      };
      if (nav.canShare({ files: [shareFile] })) {
        await nav.share(shareData);
        return { method: "web-share", filename: safeFilename };
      }
    } catch (err) {
      const errName = (err as { name?: string } | null)?.name;
      if (errName === "AbortError") {
        return { method: "cancelled", filename: safeFilename };
      }
      // Fall through cleanly to <a download> when share fails (e.g. expired user gesture)
    }
  }

  const doc = options?.doc ?? (typeof document !== "undefined" ? document : undefined);
  const urlApi = options?.urlApi ?? (typeof URL !== "undefined" ? URL : undefined);
  if (!doc || !urlApi || typeof urlApi.createObjectURL !== "function") {
    throw new Error("Download API unavailable in current runtime");
  }

  const objectUrl = urlApi.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = objectUrl;
  anchor.download = safeFilename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  doc.body.appendChild(anchor);
  anchor.click();
  doc.body.removeChild(anchor);
  setTimeout(() => {
    try {
      urlApi.revokeObjectURL(objectUrl);
    } catch {
      // Ignore cleanup failures
    }
  }, 1500);

  return { method: "anchor-download", filename: safeFilename };
}

/**
 * تصدير PDF عبر Server-Side Rendering
 * يرسل HTML إلى السيرفر الذي يستخدم Puppeteer لتحويله إلى PDF
 */
export async function exportToPDF(
  elementId: string,
  filename: string = "document.pdf",
  onProgress?: (current: number, total: number) => void,
  options?: {
    landscape?: boolean;
    numeralMode?: ExportNumeralMode;
    preferShare?: boolean;
  }
): Promise<boolean> {
  const element = document.getElementById(elementId);
  if (!element) throw new Error("Element not found: " + elementId);

  try {
    onProgress?.(1, 4);

    // Step 1: استخراج HTML من العنصر مع تحويل الأنماط المحسوبة إلى inline styles
    const rawHtmlContent = await extractHtmlWithStyles(element);
    const htmlContent = options?.numeralMode
      ? applyNumeralModeToHtml(rawHtmlContent, options.numeralMode)
      : rawHtmlContent;

    onProgress?.(2, 4);

    // Step 2: تحويل الصور إلى data URLs (خطوة منفصلة لتحسين الأداء)
    onProgress?.(3, 4);

    // Step 3: إرسال HTML إلى السيرفر لتحويله إلى PDF
    const response = await fetch('/api/export-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        html: htmlContent,
        filename,
        ...(options?.landscape === true ? { landscape: true } : {}),
        ...(options?.numeralMode ? { numeralMode: options.numeralMode } : {}),
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(error.error || 'PDF export failed');
    }

    // Step 4: تحميل أو مشاركة الملف (متوافق مع Safari / iPhone عبر Web Share API مع fallback)
    const blob = await response.blob();
    await downloadOrShareExportBlob(blob, filename, {
      title: filename,
      preferShare: options?.preferShare,
    });

    onProgress?.(4, 4);
    return true;
  } catch (err) {
    console.error("PDF export error:", err);
    throw err;
  }
}

/**
 * استخراج HTML للتصدير (يستخدم من PDF و Word)
 */
export async function extractHtmlForExport(element: HTMLElement): Promise<string> {
  return extractHtmlWithStyles(element);
}

/**
 * استخراج HTML مع تحويل الأنماط المحسوبة إلى inline styles
 * هذا ضروري لأن Puppeteer لن يكون لديه وصول إلى CSS الأصلي
 */
async function extractHtmlWithStyles(element: HTMLElement): Promise<string> {
  // إخفاء الأزرار مؤقتاً
  const buttons = element.querySelectorAll("button, [data-no-print]");
  const buttonDisplays: string[] = [];
  buttons.forEach((btn, i) => {
    buttonDisplays[i] = (btn as HTMLElement).style.display;
    (btn as HTMLElement).style.display = "none";
  });

  // نسخ العنصر
  const clone = element.cloneNode(true) as HTMLElement;

  // استعادة الأزرار في العنصر الأصلي
  buttons.forEach((btn, i) => {
    (btn as HTMLElement).style.display = buttonDisplays[i];
  });

  // حذف الأزرار من النسخة
  clone.querySelectorAll("button, [data-no-print]").forEach(el => el.remove());

  // Legacy pages used to be fixed at 297mm with overflow:hidden, which could
  // silently omit long Arabic text and attachments. Refuse only when the live
  // page is already clipped; otherwise let the PDF renderer flow content over
  // as many A4 pages as needed.
  preflightLegacyPageOverflow(element);

  // تحويل الأنماط المحسوبة إلى inline styles للعناصر الرئيسية
  await inlineComputedStyles(element, clone);

  // تحويل الصور الخارجية إلى data URLs
  await convertImagesToDataUrls(clone);

  // تحويل oklch colors
  convertOklchInClone(clone);

  // إعداد الصفحات
  const pages = clone.querySelectorAll(":scope > div");
  if (pages.length > 0) {
    pages.forEach(page => {
      const el = page as HTMLElement;
      // إخفاء الفواصل الفنية (print:hidden)
      if (el.classList.contains('print:hidden') || el.className.includes('print:hidden')) {
        el.style.display = 'none';
        return;
      }
      el.classList.add('pdf-page');
      // إزالة box-shadow و margin-bottom
      el.style.boxShadow = 'none';
      el.style.marginBottom = '0';
      // Keep the A4 width, but never impose a fixed height or clipping window.
      el.style.width = '210mm';
      el.style.height = 'auto';
      el.style.maxHeight = 'none';
      el.style.overflow = 'visible';
      el.style.pageBreakAfter = 'always';
      el.style.pageBreakInside = 'auto';
      el.style.boxSizing = 'border-box';
    });
  }

  return clone.innerHTML;
}

function preflightLegacyPageOverflow(element: HTMLElement): void {
  const pages = Array.from(element.querySelectorAll<HTMLElement>(":scope > div"))
    .filter(page => !page.className.toString().includes('print:hidden'));
  for (const page of pages) {
    const style = window.getComputedStyle(page);
    if (style.overflow === 'hidden' && page.scrollHeight > page.clientHeight + 1) {
      throw new Error("لا يمكن تصدير التقرير القديم بأمان: محتوى إحدى الصفحات أطول من إطارها وسيُحفظ دون قص بعد توسيع الصفحة.");
    }
  }
}

/**
 * تحويل الأنماط المحسوبة إلى inline styles
 * محسّن لنقل جميع الخصائص المهمة بدقة عالية
 */
async function inlineComputedStyles(original: HTMLElement, clone: HTMLElement): Promise<void> {
  const origElements = [original, ...Array.from(original.querySelectorAll("*"))] as HTMLElement[];
  const cloneElements = [clone, ...Array.from(clone.querySelectorAll("*"))] as HTMLElement[];

  // الخصائص المهمة التي نحتاج نسخها
  const importantProps = [
    'color', 'backgroundColor', 'background', 'backgroundImage',
    'borderTop', 'borderRight', 'borderBottom', 'borderLeft',
    'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
    'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing',
    'textAlign', 'direction', 'display', 'flexDirection', 'justifyContent', 'alignItems',
    'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'width', 'maxWidth', 'minWidth', 'height', 'minHeight', 'maxHeight',
    'position', 'top', 'right', 'bottom', 'left', 'zIndex',
    'overflow', 'whiteSpace', 'wordBreak', 'textDecoration',
    'borderRadius', 'boxShadow', 'opacity', 'filter',
    'gridTemplateColumns', 'gridTemplateRows', 'gap',
    'flex', 'flexGrow', 'flexShrink', 'flexBasis', 'flexWrap',
    'tableLayout', 'borderCollapse', 'borderSpacing',
    'verticalAlign', 'textIndent',
    'clipPath', 'objectFit', 'objectPosition',
    'textOverflow', 'overflowWrap',
  ];

  for (let i = 0; i < Math.min(origElements.length, cloneElements.length); i++) {
    const origEl = origElements[i];
    const cloneEl = cloneElements[i];
    
    // تخطي العناصر المخفية
    if (origEl.offsetParent === null && origEl !== original) continue;

    const computed = window.getComputedStyle(origEl);
    
    for (const prop of importantProps) {
      const cssProp = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
      const value = computed.getPropertyValue(cssProp);
      if (value && value !== '' && value !== 'none' && value !== 'normal' && value !== 'auto') {
        // تحويل oklch إلى RGB
        if (value.includes('oklch')) {
          const rgb = oklchToRgb(value);
          if (rgb) {
            cloneEl.style.setProperty(cssProp, rgb);
            continue;
          }
        }
        cloneEl.style.setProperty(cssProp, value);
      }
    }

    // تأكد من أن الخط العربي مطبق
    cloneEl.style.fontFamily = "'Cairo', 'Tajawal', 'Arial', sans-serif";
  }
}

/**
 * تحويل الصور الخارجية إلى data URLs
 */
async function convertImagesToDataUrls(element: HTMLElement): Promise<void> {
  const images = element.querySelectorAll("img");
  
  const promises = Array.from(images).map(async (img) => {
    const src = img.getAttribute("src") || img.src;
    if (src && !src.startsWith("data:") && !src.startsWith("blob:")) {
      try {
        // محاولة مباشرة أولاً
        let dataUrl: string | null = null;
        try {
          const resp = await fetch(src, { mode: "cors" });
          if (resp.ok) {
            const blob = await resp.blob();
            dataUrl = await blobToDataUrl(blob);
          }
        } catch {
          // استخدام proxy
        }
        
        if (!dataUrl) {
          try {
            const proxyUrl = `/api/image-proxy?url=${encodeURIComponent(src)}`;
            const resp = await fetch(proxyUrl);
            if (resp.ok) {
              const blob = await resp.blob();
              dataUrl = await blobToDataUrl(blob);
            }
          } catch {
            // تخطي الصورة
          }
        }
        
        if (dataUrl) {
          img.src = dataUrl;
          img.setAttribute("src", dataUrl);
        }
      } catch {
        // تخطي الصورة
      }
    }
  });

  await Promise.all(promises);

  // تحويل background images أيضاً
  const allElements = [element, ...Array.from(element.querySelectorAll("*"))] as HTMLElement[];
  for (const el of allElements) {
    const bgImage = el.style.backgroundImage;
    if (bgImage && bgImage.includes("url(")) {
      const urlMatch = bgImage.match(/url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/);
      if (urlMatch) {
        try {
          const proxyUrl = `/api/image-proxy?url=${encodeURIComponent(urlMatch[1])}`;
          const resp = await fetch(proxyUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            const dataUrl = await blobToDataUrl(blob);
            el.style.backgroundImage = `url(${dataUrl})`;
          }
        } catch {
          // تخطي
        }
      }
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * تحويل ألوان oklch إلى RGB في النسخة المستنسخة
 */
function convertOklchInClone(element: HTMLElement): void {
  const allElements = [element, ...Array.from(element.querySelectorAll("*"))] as HTMLElement[];
  const colorProps = [
    "color", "background-color", "border-color", "border-top-color",
    "border-right-color", "border-bottom-color", "border-left-color",
    "background",
  ];

  for (const el of allElements) {
    for (const prop of colorProps) {
      const value = el.style.getPropertyValue(prop);
      if (value && value.includes("oklch")) {
        const rgb = oklchToRgb(value);
        if (rgb) el.style.setProperty(prop, rgb);
      }
    }
  }
}

function oklchToRgb(oklchValue: string): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = oklchValue;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return d[3] < 255
      ? `rgba(${d[0]},${d[1]},${d[2]},${(d[3] / 255).toFixed(3)})`
      : `rgb(${d[0]},${d[1]},${d[2]})`;
  } catch {
    return null;
  }
}

/**
 * تطبيق ثيم القالب على عنصر HTML
 */
export function applyTemplateToElement(element: HTMLElement, template: PdfTemplate) {
  const headers = element.querySelectorAll("[data-pdf-header]");
  headers.forEach((h) => {
    (h as HTMLElement).style.backgroundColor = template.headerBg;
    (h as HTMLElement).style.color = template.headerText;
  });

  const accents = element.querySelectorAll("[data-pdf-accent]");
  accents.forEach((a) => {
    (a as HTMLElement).style.color = template.accent;
  });

  const borders = element.querySelectorAll("[data-pdf-border]");
  borders.forEach((b) => {
    (b as HTMLElement).style.borderColor = template.borderColor;
  });

  element.style.fontFamily = `'${template.fontFamily}', sans-serif`;
}

/**
 * تصدير PDF متعدد التقارير - يجمع عدة عناصر HTML في ملف PDF واحد
 * يتيح للمستخدم تصدير عدة تقارير (شواهد مختلفة) دفعة واحدة
 */
export async function exportMultipleReportsToPDF(
  elementIds: string[],
  filename: string = "تقارير_متعددة.pdf",
  onProgress?: (current: number, total: number) => void,
  options?: {
    numeralMode?: ExportNumeralMode;
    preferShare?: boolean;
  }
): Promise<boolean> {
  if (elementIds.length === 0) throw new Error("No elements to export");

  try {
    const total = elementIds.length + 2;
    let combinedHtml = '';

    for (let i = 0; i < elementIds.length; i++) {
      onProgress?.(i + 1, total);
      const element = document.getElementById(elementIds[i]);
      if (!element) continue;
      const htmlContent = await extractHtmlForExport(element);
      combinedHtml += htmlContent;
    }

    if (!combinedHtml) throw new Error("No content to export");

    const finalHtml = options?.numeralMode
      ? applyNumeralModeToHtml(combinedHtml, options.numeralMode)
      : combinedHtml;

    onProgress?.(elementIds.length + 1, total);

    const response = await fetch('/api/export-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        html: finalHtml,
        filename,
        ...(options?.numeralMode ? { numeralMode: options.numeralMode } : {}),
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(error.error || 'PDF export failed');
    }

    const blob = await response.blob();
    await downloadOrShareExportBlob(blob, filename, {
      title: filename,
      preferShare: options?.preferShare,
    });

    onProgress?.(total, total);
    return true;
  } catch (err) {
    console.error("Multi-PDF export error:", err);
    throw err;
  }
}

/**
 * طباعة عنصر HTML في نافذة جديدة
 * محسّن لجودة طباعة عالية
 */
export function printElement(elementId: string) {
  const element = document.getElementById(elementId);
  if (!element) return;

  const printWindow = window.open("", "_blank");
  if (!printWindow) return;

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Cairo', 'Tajawal', sans-serif; direction: rtl; background: white; }
        @media print {
          body {
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
            color-adjust: exact;
          }
          [data-no-print] { display: none !important; }
          button { display: none !important; }
          body > div > div {
            page-break-after: always;
            margin: 0 !important;
            box-shadow: none !important;
          }
          body > div > div:last-child { page-break-after: avoid; }
        }
        @page { size: A4; margin: 0; }
      </style>
    </head>
    <body>${element.innerHTML}</body>
    </html>
  `);
  printWindow.document.close();
  setTimeout(() => {
    printWindow.print();
    printWindow.close();
  }, 1500);
}

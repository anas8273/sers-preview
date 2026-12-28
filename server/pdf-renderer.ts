import puppeteer, { type Browser, type Page } from "puppeteer";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import qrcode from "qrcode-generator";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  assertNoUnresolvedTruthSlots,
  resolveConfidentialWatermarkPolicy,
  type ConfidentialDocumentMeta,
} from "../shared/truth-slots";
import {
  getCertificateStructureById,
  getLayoutMasterById,
  getVisualThemeById,
  resolveVisualThemeCssVars,
  type CertificateStructureId,
  type LayoutMasterId,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { requireActive, ResourceLimitError } from "./bounded-work";
import {
  pdfPageCount,
  RENDER_LIMITS,
  runPoppler,
  withDocumentRenderBudget,
} from "./render-limits";
import { reportFontAssets, reportInstitutionLogos } from "./work-version-report-assets";

export const A4_SAFE_PRINTABLE_HEIGHT_MM = 275;
export const A4_LANDSCAPE_SAFE_PRINTABLE_HEIGHT_MM = 184;

let browserInstance: Browser | null = null;
let browserLaunch: Promise<Browser> | null = null;
export const ALLOWED_RENDER_HOSTS = new Set([
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);

async function getBrowser(): Promise<Browser> {
  if (browserInstance?.connected) return browserInstance;
  if (browserLaunch) return browserLaunch;
  const pending = puppeteer
    .launch({
      headless: true,
      timeout: 15_000,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--no-first-run",
        "--font-render-hinting=none",
        "--disable-lcd-text",
        "--enable-font-antialiasing",
        "--force-color-profile=srgb",
      ],
    })
    .then(browser => {
      browserInstance = browser;
      browser.once("disconnected", () => {
        if (browserInstance === browser) browserInstance = null;
      });
      return browser;
    })
    .finally(() => {
      if (browserLaunch === pending) browserLaunch = null;
    });
  browserLaunch = pending;
  return pending;
}

async function killBrowser(browser: Browser) {
  if (browserInstance === browser) browserInstance = null;
  const child = browser.process();
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    // Puppeteer starts Chromium in its own process group on Linux. Kill the
    // group after a failed graceful close so renderer subprocesses do not leak.
    await new Promise<void>(resolve => {
      let settled = false;
      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        if (settled) return;
        settled = true;
        if (graceTimer) clearTimeout(graceTimer);
        child.removeListener("exit", done);
        child.removeListener("close", done);
        child.removeListener("error", done);
        resolve();
      };
      child.once("exit", done);
      child.once("close", done);
      child.once("error", done);
      graceTimer = setTimeout(done, 1_500);
      graceTimer.unref?.();

      if (process.platform !== "win32") {
        try {
          process.kill(-child.pid!, "SIGKILL");
          return;
        } catch {
          // Fall through to direct child.kill if process-group signal fails.
        }
      }
      try {
        if (!child.kill("SIGKILL")) done();
      } catch {
        done();
      }
    });
  }
}

async function boundedClose(close: () => Promise<unknown>, browser: Browser) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      close().catch(() => killBrowser(browser)),
      new Promise<void>(resolve => {
        timer = setTimeout(() => {
          void killBrowser(browser).then(resolve);
        }, 2000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function configureSafePage(
  page: Page,
  options?: { embedOnlyFonts?: boolean }
) {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on("request", request => {
    const requestUrl = request.url();
    if (
      requestUrl === "about:blank" ||
      requestUrl.startsWith("data:") ||
      requestUrl.startsWith("blob:")
    ) {
      void request.continue().catch(() => undefined);
      return;
    }
    if (!options?.embedOnlyFonts) {
      try {
        const url = new URL(requestUrl);
        const allowedType =
          request.resourceType() === "stylesheet" ||
          request.resourceType() === "font";
        if (
          url.protocol === "https:" &&
          ALLOWED_RENDER_HOSTS.has(url.hostname) &&
          allowedType
        ) {
          void request.continue().catch(() => undefined);
          return;
        }
      } catch {
        /* Invalid requests are blocked. */
      }
    }
    void request.abort("blockedbyclient").catch(() => undefined);
  });
}

export type PdfStampSignatureBlock = {
  stampDataUrl?: string;
  stampLabelAr?: string;
  signatureDataUrl?: string;
  signerName?: string;
  signerRole?: string;
  showStampSlot?: boolean;
};

export type WrapWithFontsOptions = {
  embedOnlyFonts?: boolean;
  landscape?: boolean;
  themeId?: VisualThemeId | string;
  layoutMasterId?: LayoutMasterId | string;
  certificateStructureId?: CertificateStructureId | string;
  confidential?: boolean | ConfidentialDocumentMeta;
  enforceTruthSlots?: boolean;
  numeralMode?: NumeralMode;
  stampSignature?: PdfStampSignatureBlock;
  safePrintableHeightMm?: number;
};

export type PdfOptions = WrapWithFontsOptions & {
  format?: "A4" | "Letter";
  printBackground?: boolean;
  margin?: { top?: string; right?: string; bottom?: string; left?: string };
  scale?: number;
};

function escapeHtmlBasic(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isSafeDataImageUrl(raw?: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

const UTF8_QR_ENCODER = new TextEncoder();

function createUtf8QrSvg(
  payload: string,
  options: { cellSize?: number; margin?: number; scalable?: boolean } = {},
): string {
  // qrcode-generator defaults to Latin-1 charCodeAt(i) & 0xff; override with UTF-8
  // byte encoding so Arabic/non-ASCII URLs or payloads never corrupt into mojibake.
  (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
    Array.from(UTF8_QR_ENCODER.encode(s));
  const code = qrcode(0, "M");
  code.addData(payload, "Byte");
  code.make();
  return code.createSvgTag({
    cellSize: options.cellSize ?? 2,
    margin: options.margin ?? 4,
    scalable: options.scalable ?? true,
  });
}

/**
 * Formats numerals inside visible HTML text nodes ONLY, leaving `<style>`, `<script>`,
 * HTML tag attributes, URLs, hex colors, and alphanumeric codes intact.
 */
export function applyNumeralModeToHtml(html: string, mode?: NumeralMode): string {
  const safeMode = normalizeNumeralMode(mode);
  if (safeMode !== "arabic_indic" || !html) return html;
  const protectedRe = /(<style\b[^>]*>[\s\S]*?<\/style>|<script\b[^>]*>[\s\S]*?<\/script>|<[^>]+>)/gi;
  let out = "";
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = protectedRe.exec(html)) !== null) {
    if (match.index > lastIdx) {
      out += formatNumeralString(html.slice(lastIdx, match.index), "arabic_indic", {
        smartPreserve: true,
      });
    }
    out += match[0];
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < html.length) {
    out += formatNumeralString(html.slice(lastIdx), "arabic_indic", {
      smartPreserve: true,
    });
  }
  return out;
}

function resolvePdfConfidentialWatermark(
  confidential?: boolean | ConfidentialDocumentMeta,
) {
  if (!confidential) return null;
  const meta: ConfidentialDocumentMeta =
    confidential === true ? { isConfidential: true } : confidential;
  const policy = resolveConfidentialWatermarkPolicy(meta);
  return policy.required ? policy : null;
}

function buildThemeAndMasterCss(options?: WrapWithFontsOptions): string {
  const theme = options?.themeId ? getVisualThemeById(options.themeId) : null;
  const layoutMaster = options?.layoutMasterId
    ? getLayoutMasterById(options.layoutMasterId)
    : null;
  const certStruct = options?.certificateStructureId
    ? getCertificateStructureById(options.certificateStructureId)
    : null;

  const chunks: string[] = [];

  if (theme) {
    const vars = resolveVisualThemeCssVars(theme.id);
    const varDecls = Object.entries(vars)
      .map(([k, v]) => `      ${k}: ${v};`)
      .join("\n");
    chunks.push(`:root {\n${varDecls}\n    }`);
  }

  if (layoutMaster) {
    chunks.push(`
    /* Layout Master ${layoutMaster.code}: ${layoutMaster.id} */
    .${layoutMaster.cssClass} {
      border-color: var(--sers-border-strong, #006D5E);
      border-radius: var(--sers-radius, 6px);
      background: var(--sers-surface, #FFFFFF);
      color: var(--sers-text-primary, #0F172A);
    }
    .sers-layout-l2-executive-kpi {
      border-right: 6px solid var(--sers-primary, #0B4F4A) !important;
    }
    .sers-layout-l3-evidence-grid .sers-adaptive-gallery {
      display: grid;
      gap: 3mm;
    }
    .sers-layout-l4-register-table table,
    .sers-layout-l5-plan-matrix table {
      width: 100%;
      border-collapse: collapse;
    }
    .sers-layout-l4-register-table thead,
    .sers-layout-l5-plan-matrix thead {
      display: table-header-group;
    }
    .sers-layout-l4-register-table tbody tr:nth-child(even),
    .sers-layout-l5-plan-matrix tbody tr:nth-child(even) {
      background: var(--sers-surface-muted, #F8FAFC);
    }`);
  }

  if (certStruct) {
    chunks.push(`
    /* Certificate Structure ${certStruct.code}: ${certStruct.id} (${certStruct.geometry}) */
    .${certStruct.cssClass} {
      border-color: var(--sers-primary, #006D5E);
      background: var(--sers-surface, #FFFFFF);
      color: var(--sers-text-primary, #0F172A);
    }
    .sers-cert-s1-royal-border { border: 4px double var(--sers-primary, #006D5E); }
    .sers-cert-s2-geometric-ribbon { display: grid; grid-template-columns: 22% 1fr; padding: 0 !important; overflow: hidden; }
    .sers-cert-s3-job-performance { border-top: 8px solid var(--sers-primary-dark, #063330); border-bottom: 4px solid var(--sers-accent, #C8A951); }
    .sers-cert-s4-nafis-medallion { border: 3px solid var(--sers-accent, #D4AF37); box-shadow: inset 0 0 0 3px var(--sers-primary, #7A5208); }
    .sers-cert-s5-hours-transcript { border: 2px solid var(--sers-primary, #1D4E89); }
    .sers-cert-s6-family-partnership { border: 3px dashed var(--sers-accent, #D4AF37); border-radius: 12px; }`);
  }

  chunks.push(`
    .sers-confidential-watermark {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 9999;
      overflow: hidden;
    }
    .sers-confidential-watermark span {
      font-family: 'Cairo', 'Tajawal', sans-serif;
      font-size: 96pt;
      font-weight: 900;
      color: #B91C1C;
      opacity: 0.14;
      transform: rotate(-35deg);
      letter-spacing: 6px;
      user-select: none;
      white-space: nowrap;
    }
    .sers-stamp-signature-block {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6mm;
      margin-top: 4mm;
      padding-top: 3mm;
      border-top: 1px solid var(--sers-border, #CBD5E1);
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sers-stamp-box {
      width: 30mm;
      height: 30mm;
      border: 1.2px dashed var(--sers-border-strong, #64748B);
      border-radius: 50%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      font-size: 7.5pt;
      color: var(--sers-text-secondary, #475569);
      position: relative;
      flex-shrink: 0;
    }
    .sers-stamp-box img {
      max-width: 28mm;
      max-height: 28mm;
      object-fit: contain;
      mix-blend-mode: multiply;
    }
    .sers-signature-box {
      text-align: center;
      min-width: 48mm;
    }
    .sers-signature-box img {
      max-width: 42mm;
      max-height: 16mm;
      object-fit: contain;
      mix-blend-mode: multiply;
      display: block;
      margin: 0 auto 1mm;
    }`);

  return chunks.join("\n");
}

function buildStampSignatureHtml(block?: PdfStampSignatureBlock): string {
  if (!block) return "";
  const safeStamp = isSafeDataImageUrl(block.stampDataUrl);
  const safeSig = isSafeDataImageUrl(block.signatureDataUrl);
  if (!safeStamp && !safeSig && !block.showStampSlot && !block.signerName) return "";

  const stampMarkup = safeStamp
    ? `<div class="sers-stamp-box" data-stamp-transparent="true"><img src="${safeStamp}" alt="${escapeHtmlBasic(block.stampLabelAr || "الختم المدرسي")}" /></div>`
    : block.showStampSlot
      ? `<div class="sers-stamp-box" data-stamp-slot="true"><span>${escapeHtmlBasic(block.stampLabelAr || "الختم المدرسي")}</span></div>`
      : "";

  const sigMarkup =
    safeSig || block.signerName || block.signerRole
      ? `<div class="sers-signature-box" data-signature-block="true">
          ${block.signerRole ? `<div style="font-weight:800;font-size:8.8pt;color:var(--sers-primary-dark,#0F172A)">${escapeHtmlBasic(block.signerRole)}</div>` : ""}
          ${safeSig ? `<img src="${safeSig}" alt="التوقيع الإلكتروني" />` : `<div style="height:10mm;border-bottom:1.2px solid #334155;width:42mm;margin:2mm auto;"></div>`}
          ${block.signerName ? `<div style="font-size:8.5pt;color:var(--sers-text-primary,#1E293B)">${escapeHtmlBasic(block.signerName)}</div>` : ""}
        </div>`
      : "";

  return `<aside class="sers-stamp-signature-block" dir="rtl">${sigMarkup}${stampMarkup}</aside>`;
}

function assertRenderInput(htmlContent: string) {
  if (
    typeof htmlContent !== "string" ||
    Buffer.byteLength(htmlContent, "utf8") > RENDER_LIMITS.htmlBytes
  )
    throw new ResourceLimitError("Document input exceeds the size limit", 413);
}

async function verifyPdfPages(
  bytes: Buffer,
  maximum: number,
  signal: AbortSignal
) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sers-pdf-check-"));
  try {
    const filename = path.join(directory, "output.pdf");
    await fs.writeFile(filename, bytes, { mode: 0o600 });
    return pdfPageCount(
      await runPoppler("pdfinfo", [filename], signal),
      maximum
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function renderPdf(
  htmlContent: string,
  options: PdfOptions | undefined,
  signal: AbortSignal,
  maximumPages: number
): Promise<Buffer> {
  requireActive(signal);
  if (options?.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(htmlContent);
  }
  const embedOnlyFonts = options?.embedOnlyFonts ?? true;
  const t0 = Date.now();
  const browser = await getBrowser();
  const t1 = Date.now();
  requireActive(signal);
  let page: Page | undefined;
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= boundedClose(() => page!.close(), browser));
  const abort = () => {
    if (page) void close();
    else void killBrowser(browser);
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    page = await browser.newPage();
    requireActive(signal);
    await configureSafePage(page, { embedOnlyFonts });
    await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 3 });
    await page.setContent(
      wrapWithFonts(htmlContent, {
        ...options,
        embedOnlyFonts,
        landscape: options?.landscape,
      }),
      {
        waitUntil: "load",
        timeout: 30_000,
      },
    );
    const t2 = Date.now();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const t3 = Date.now();
    requireActive(signal);
    if (!embedOnlyFonts) {
      await page
        .waitForNetworkIdle({ idleTime: 300, timeout: 5_000 })
        .catch(() => undefined);
    }
    requireActive(signal);
    const pdfBuffer = await page.pdf({
      format: options?.format || "A4",
      landscape: options?.landscape || false,
      printBackground: options?.printBackground !== false,
      margin: options?.margin || {
        top: "0",
        right: "0",
        bottom: "0",
        left: "0",
      },
      scale: options?.scale || 1,
      preferCSSPageSize: true,
      timeout: 30_000,
      // Render one sentinel page beyond the limit, then reject it. Never return
      // a silently truncated document when the submitted content is too long.
      pageRanges: `1-${maximumPages + 1}`,
    });
    const t4 = Date.now();
    requireActive(signal);
    if (pdfBuffer.byteLength > RENDER_LIMITS.pdfBytes)
      throw new ResourceLimitError("Generated PDF exceeds the size limit", 413);
    const buffer = Buffer.from(pdfBuffer);
    await verifyPdfPages(buffer, maximumPages, signal);
    const t5 = Date.now();
    requireActive(signal);
    console.error(
      JSON.stringify({
        event: "pdf_render_timing",
        embedOnlyFonts,
        t0Ms: 0,
        t1BrowserMs: t1 - t0,
        t2ContentMs: t2 - t0,
        t3FontsMs: t3 - t0,
        t4PdfMs: t4 - t0,
        t5VerifiedMs: t5 - t0,
      })
    );
    return buffer;
  } finally {
    signal.removeEventListener("abort", abort);
    if (page) await close();
  }
}

/** Pre-warms Chromium outside the first user's request deadline (ADR-A3). */
export async function warmPdfRenderer(): Promise<boolean> {
  const t0 = Date.now();
  try {
    const browser = await getBrowser();
    const t1 = Date.now();
    const page = await browser.newPage();
    try {
      await configureSafePage(page, { embedOnlyFonts: true });
      const t2 = Date.now();
      await page.setContent("<!DOCTYPE html><html lang=\"ar\" dir=\"rtl\"><body></body></html>", {
        waitUntil: "load",
        timeout: 15_000,
      });
      const t3 = Date.now();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const t4 = Date.now();
      // Keep ALL diagnostic timing logs strictly on stderr (never stdout).
      console.error(
        JSON.stringify({
          event: "pdf_renderer_warm",
          status: "ready",
          t0Ms: 0,
          t1BrowserMs: t1 - t0,
          t2PageMs: t2 - t0,
          t3ContentMs: t3 - t0,
          t4FontsMs: t4 - t0,
          t5DoneMs: Date.now() - t0,
        })
      );
      return true;
    } finally {
      await boundedClose(() => page.close(), browser);
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "pdf_renderer_warm",
        status: "failed",
        elapsedMs: Date.now() - t0,
        message: error instanceof Error ? error.message : "unknown",
      })
    );
    return false;
  }
}

/** All PDF callers share admission and a deadline covering queueing, browser
 * launch, navigation, fonts, printing, parser validation and cleanup. */
export async function renderHtmlToPdf(
  htmlContent: string,
  options?: PdfOptions
): Promise<Buffer> {
  assertRenderInput(htmlContent);
  if (options?.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(htmlContent);
  }
  return withDocumentRenderBudget(signal =>
    renderPdf(htmlContent, options, signal, RENDER_LIMITS.pdfPages)
  );
}

let cachedEmbeddedFontCss: string | null = null;

function getEmbeddedFontFaceCss(): string {
  if (cachedEmbeddedFontCss !== null) return cachedEmbeddedFontCss;
  const rules: string[] = [];
  for (const family of ["Cairo", "Tajawal"] as const) {
    const assets = reportFontAssets(family);
    if (!assets) continue;
    rules.push(
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.regular.toString("base64")}) format('truetype'); font-style: normal; font-weight: 400; }`,
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.bold.toString("base64")}) format('truetype'); font-style: normal; font-weight: 700; }`
    );
  }
  cachedEmbeddedFontCss = rules.join("\n    ");
  return cachedEmbeddedFontCss;
}

export function wrapWithFonts(
  html: string,
  options?: WrapWithFontsOptions
): string {
  if (options?.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(html);
  }
  const embedOnlyFonts = options?.embedOnlyFonts ?? true;
  const isLandscape = options?.landscape === true;
  const pageWidthMm = isLandscape ? "297mm" : "210mm";
  const pageHeightMm = isLandscape ? "210mm" : "297mm";
  const pageSizeCss = isLandscape ? "A4 landscape" : "A4";
  const safeHeightMm =
    options?.safePrintableHeightMm ??
    (isLandscape
      ? A4_LANDSCAPE_SAFE_PRINTABLE_HEIGHT_MM
      : A4_SAFE_PRINTABLE_HEIGHT_MM);

  const externalFontLinks = embedOnlyFonts
    ? ""
    : `  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@200..1000&family=Tajawal:wght@200;300;400;500;700;800;900&display=swap" rel="stylesheet">\n`;
  const embeddedFontCss =
    embedOnlyFonts && !/@font-face\b/i.test(html)
      ? `${getEmbeddedFontFaceCss()}\n    `
      : "";

  const themeMasterCss = buildThemeAndMasterCss(options);
  const watermarkPolicy = resolvePdfConfidentialWatermark(options?.confidential);
  const watermarkHtml = watermarkPolicy
    ? `<div class="sers-confidential-watermark" data-watermark-policy="M-12" aria-hidden="true"><span>«${watermarkPolicy.watermarkText}»</span></div>`
    : "";
  const stampHtml = buildStampSignatureHtml(options?.stampSignature);

  const normalizedHtml = applyNumeralModeToHtml(html, options?.numeralMode);

  // P4.3: When given a complete standalone HTML document (e.g. buildOfficialA4PrintHtml),
  // inject embedded local fonts & A4 275mm safe printable height into its existing <head>
  // instead of double-nesting <!DOCTYPE html> inside <body>.
  const trimmed = normalizedHtml.trimStart();
  if (/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) {
    const injectedHead = `${externalFontLinks}<style data-sers-pdf-fonts="true" data-sers-safe-height-mm="${safeHeightMm}">
    ${embeddedFontCss}
    ${themeMasterCss}
    .sheet {
      min-height: ${safeHeightMm}mm !important;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
    }
    .sheet .official-footer-group,
    .sheet > .signers,
    .sheet > footer.signers {
      margin-top: auto;
    }
    .box {
      break-inside: auto;
      overflow: visible;
    }
    .box-title {
      break-after: avoid;
      page-break-after: avoid;
    }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    .signers, footer.signers, .official-footer-group, .report-signatures, .report-share, .standalone-certificate, .photo-card {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    img.full-frame, .doc-photo-frame img { object-fit: contain !important; }
    svg { shape-rendering: geometricPrecision; }
    img[alt="QR"], img[alt="qr"] { image-rendering: pixelated; }
  </style>`;
    let result = normalizedHtml;
    if (/<\/head>/i.test(result)) {
      result = result.replace(/<\/head>/i, `${injectedHead}\n</head>`);
    } else if (/<body\b[^>]*>/i.test(result)) {
      result = result.replace(/<body\b[^>]*>/i, match => `<head>${injectedHead}</head>${match}`);
    } else {
      result = `${injectedHead}\n${result}`;
    }
    if (watermarkHtml || stampHtml) {
      if (/<\/body>/i.test(result)) {
        result = result.replace(/<\/body>/i, `${stampHtml}${watermarkHtml}\n</body>`);
      } else {
        result = `${result}${stampHtml}${watermarkHtml}`;
      }
    }
    return result;
  }

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
${externalFontLinks}  <style data-sers-safe-height-mm="${safeHeightMm}">
    ${embeddedFontCss}@page { size: ${pageSizeCss}; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      font-family: var(--sers-font-family, 'Cairo', 'Tajawal', 'Arial', sans-serif);
      direction: rtl;
      text-align: right;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      color-adjust: exact;
      background: var(--sers-surface, white);
      font-size: 14px;
      line-height: 1.7;
      color: var(--sers-text-primary, #1a1a1a);
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      text-rendering: optimizeLegibility;
      font-feature-settings: 'liga' 1, 'calt' 1;
    }
    body { width: auto; min-height: 0; }
    .pdf-page {
      width: ${pageWidthMm};
      height: ${pageHeightMm};
      max-height: ${pageHeightMm};
      page-break-after: always;
      page-break-inside: avoid;
      position: relative;
      overflow: hidden;
      background: white;
      box-sizing: border-box;
    }
    .pdf-page:last-child { page-break-after: auto; }
    body > div > div {
      width: ${pageWidthMm};
      height: ${pageHeightMm};
      max-height: ${pageHeightMm};
      page-break-after: always;
      page-break-inside: avoid;
      overflow: hidden;
      box-sizing: border-box;
      margin-bottom: 0 !important;
      box-shadow: none !important;
    }
    body > div > div:last-child { page-break-after: auto; }
    [class*="print:hidden"], .print\\:hidden, button, [data-no-print] { display: none !important; }
    img {
      max-width: 100%;
      display: inline-block;
    }
    table { border-collapse: collapse; width: 100%; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    table td, table th { word-break: break-word; }
    td, th, [style*="border"], [style*="linear-gradient"] {
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    h1, h2, h3, h4, h5, h6 {
      font-family: var(--sers-font-family, 'Cairo', 'Tajawal', sans-serif);
      font-weight: 700;
    }
    hr, .separator { border: none; height: 2px; background: currentColor; }
    .field-row, .evidence-item { page-break-inside: avoid; }
    .sheet {
      min-height: ${safeHeightMm}mm;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
    }
    .sheet .official-footer-group,
    .sheet > .signers,
    .sheet > footer.signers {
      margin-top: auto;
    }
    .signers, footer.signers, .official-footer-group, .report-signatures, .report-share, .standalone-certificate, .photo-card {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    img.full-frame, .doc-photo-frame img { object-fit: contain !important; }
    svg { shape-rendering: geometricPrecision; }
    img[alt="QR"], img[alt="qr"] { image-rendering: pixelated; }
    ${themeMasterCss}
  </style>
</head>
<body>
${normalizedHtml}
${stampHtml}
${watermarkHtml}
</body>
</html>`;
}

export interface SmartDocumentHtmlInput {
  code?: string;
  titleAr: string;
  subtitleAr?: string;
  educationDepartment?: string;
  schoolName: string;
  hijriDate?: string;
  academicYear?: string;
  academicTerm?: string;
  themeId?: VisualThemeId | string;
  layoutMasterId?: LayoutMasterId | string;
  numeralMode?: NumeralMode;
  confidential?: boolean | ConfidentialDocumentMeta;
  enforceTruthSlots?: boolean;
  metaFields?: Array<{ label: string; value: string }>;
  kpis?: Array<{ label: string; value: string }>;
  sections?: Array<{ title: string; body: string }>;
  table?: { headers: string[]; rows: string[][]; nowrapColumns?: number[] };
  photos?: Array<{ dataUrl: string; caption?: string }>;
  signers?: Array<{ roleTitle: string; name: string }>;
  stampSignature?: PdfStampSignatureBlock;
  verifyUrl?: string;
  verifyCode12?: string;
  showMinistryLogo?: boolean;
  /** `"ministry"` (default) prints the Saudi MoE letterhead; `"commercial"` prints an independent commercial issuer header with zero Ministry branding. */
  headerMode?: "ministry" | "commercial";
  commercialIssuer?: {
    titleAr: string;
    subtitleAr?: string;
    linesAr?: string[];
  };
}

/**
 * Renders a complete single-page-safe A4 Arabic RTL HTML document for ANY of the
 * 8 canonical visual themes × 5 structural Layout Masters (`L1..L5`), respecting
 * the 275mm portrait / 184mm landscape safe-height budget, M-12 «سري» watermark,
 * [[SLOT]] 409 guard, transparent stamp/signature, and ١٢٣ ⇄ 123 numerals.
 */
export function renderSmartDocumentHtml(input: SmartDocumentHtmlInput): string {
  if (input.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(input);
  }
  const theme = getVisualThemeById(input.themeId);
  const layout = getLayoutMasterById(input.layoutMasterId);
  const isLandscape = layout.defaultOrientation === "landscape";
  const safeHeightMm = isLandscape
    ? A4_LANDSCAPE_SAFE_PRINTABLE_HEIGHT_MM
    : A4_SAFE_PRINTABLE_HEIGHT_MM;
  const numeralMode = normalizeNumeralMode(input.numeralMode);
  const fmt = (raw: string) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(raw, "arabic_indic", { smartPreserve: true })
      : raw;

  const isCommercialHeader = input.headerMode === "commercial";
  const logos =
    !isCommercialHeader && input.showMinistryLogo !== false
      ? reportInstitutionLogos({ ministryLogo: true, schoolLogo: "" })
      : [];
  const ministryLogoDataUrl = logos[0]
    ? `data:image/png;base64,${logos[0].bytes.toString("base64")}`
    : "";

  const vars = resolveVisualThemeCssVars(theme.id);
  const cssVars = Object.entries(vars)
    .map(([k, v]) => `      ${k}: ${v};`)
    .join("\n");

  const metaFields = (input.metaFields ?? []).filter(f => f.value.trim().length > 0);
  const metaRows: string[] = [];
  for (let i = 0; i < metaFields.length; i += 2) {
    const a = metaFields[i]!;
    const b = metaFields[i + 1];
    if (b) {
      metaRows.push(
        `<tr><th>${escapeHtmlBasic(fmt(a.label))}</th><td>${escapeHtmlBasic(fmt(a.value))}</td><th>${escapeHtmlBasic(fmt(b.label))}</th><td>${escapeHtmlBasic(fmt(b.value))}</td></tr>`,
      );
    } else {
      metaRows.push(
        `<tr><th>${escapeHtmlBasic(fmt(a.label))}</th><td colspan="3">${escapeHtmlBasic(fmt(a.value))}</td></tr>`,
      );
    }
  }

  const kpiHtml =
    layout.kpiStripEnabled && (input.kpis?.length ?? 0) > 0
      ? `<div class="sers-kpi-strip">${input.kpis!
          .map(
            kpi =>
              `<div class="sers-kpi-card"><div class="sers-kpi-val">${escapeHtmlBasic(fmt(kpi.value))}</div><div class="sers-kpi-lbl">${escapeHtmlBasic(fmt(kpi.label))}</div></div>`,
          )
          .join("")}</div>`
      : "";

  const sectionsHtml = (input.sections ?? [])
    .map(
      sec => `<section class="box"><div class="box-title">${escapeHtmlBasic(fmt(sec.title))}</div><div class="box-body">${sec.body
        .split(/\r?\n/)
        .filter(Boolean)
        .map(p => `<p>${escapeHtmlBasic(fmt(p))}</p>`)
        .join("")}</div></section>`,
    )
    .join("");

  const nowrapColSet = new Set(input.table?.nowrapColumns ?? []);
  const tableHtml =
    input.table && input.table.headers.length > 0
      ? `<table class="sers-data-table"><thead><tr>${input.table.headers
          .map(h => `<th>${escapeHtmlBasic(fmt(h))}</th>`)
          .join("")}</tr></thead><tbody>${input.table.rows
          .map(
            r =>
              `<tr>${input.table!.headers
                .map((_, idx) => {
                  const cls = nowrapColSet.has(idx) ? ' class="sers-nowrap"' : "";
                  return `<td${cls}>${escapeHtmlBasic(fmt(r[idx] ?? "—"))}</td>`;
                })
                .join("")}</tr>`,
          )
          .join("")}</tbody></table>`
      : "";

  const safePhotos = (input.photos ?? [])
    .map(p => ({ ...p, safeUrl: isSafeDataImageUrl(p.dataUrl) }))
    .filter(p => Boolean(p.safeUrl));
  const photoCols =
    safePhotos.length <= 1 ? 1 : safePhotos.length === 2 || safePhotos.length === 4 ? 2 : 3;
  const photosHtml =
    safePhotos.length > 0
      ? `<div class="sers-adaptive-gallery" style="grid-template-columns: repeat(${photoCols}, 1fr);">${safePhotos
          .map(
            (p, idx) =>
              `<figure class="photo-card"${safePhotos.length === 3 && idx === 0 ? ' style="grid-column: 1 / -1;"' : ""}><img src="${p.safeUrl}" alt="${escapeHtmlBasic(p.caption || `شاهد ${idx + 1}`)}" style="max-height:42mm;object-fit:contain;margin:0 auto;" />${p.caption ? `<figcaption style="font-size:7.8pt;padding:1mm;">${escapeHtmlBasic(fmt(p.caption))}</figcaption>` : ""}</figure>`,
          )
          .join("")}</div>`
      : "";

  let qrHtml = "";
  if (input.verifyUrl) {
    const svg = createUtf8QrSvg(input.verifyUrl, { cellSize: 2, margin: 4, scalable: true });
    qrHtml = `<div class="sers-qr-inline"><div style="width:18mm;height:18mm;">${svg}</div><div style="font-size:7.5pt;line-height:1.35;"><strong>تحقق رقمي</strong>${input.verifyCode12 ? `<div dir="ltr" style="font-family:monospace;font-weight:700;">${escapeHtmlBasic(input.verifyCode12)}</div>` : ""}<div dir="ltr" style="word-break:break-all;color:var(--sers-accent-text,#005A4D);">${escapeHtmlBasic(input.verifyUrl)}</div></div></div>`;
  }

  const signersHtml =
    (input.signers?.length ?? 0) > 0
      ? `<div class="signers" style="display:flex;gap:6mm;justify-content:space-around;text-align:center;flex:1;">${input.signers!
          .map(
            s =>
              `<div style="flex:1;"><div style="font-weight:800;font-size:8.4pt;color:var(--sers-primary-dark);">${escapeHtmlBasic(fmt(s.roleTitle))}</div><div style="font-size:8.2pt;margin:1mm 0 2mm;">${escapeHtmlBasic(fmt(s.name || "...................."))}</div><div style="width:70%;margin:0 auto;border-bottom:1px solid #334155;"></div></div>`,
          )
          .join("")}</div>`
      : "";

  const stampHtml = buildStampSignatureHtml(input.stampSignature);
  const watermarkPolicy = resolvePdfConfidentialWatermark(input.confidential);
  const watermarkHtml = watermarkPolicy
    ? `<div class="sers-confidential-watermark" data-watermark-policy="M-12" aria-hidden="true"><span>«${watermarkPolicy.watermarkText}»</span></div>`
    : "";

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtmlBasic(fmt(input.titleAr))}</title>
  <style>
    ${getEmbeddedFontFaceCss()}
    :root {
${cssVars}
    }
    @page { size: A4 ${isLandscape ? "landscape" : "portrait"}; margin: 9mm 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: var(--sers-font-family, 'Cairo', 'Tajawal', sans-serif);
      direction: rtl;
      background: var(--sers-surface, #FFFFFF);
      color: var(--sers-text-primary, #0F172A);
      font-size: 9pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 100%;
      min-height: ${safeHeightMm}mm;
      border: 1.5px solid var(--sers-border-strong, #006D5E);
      border-radius: var(--sers-radius, 6px);
      padding: 4.5mm 5.5mm;
      display: flex;
      flex-direction: column;
      gap: 2.5mm;
    }
    .moe-header {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 3mm;
      border-bottom: 2px solid var(--sers-primary, #006D5E);
      padding-bottom: 2mm;
    }
    .moe-right { font-size: 8.2pt; font-weight: 700; color: var(--sers-primary-dark); line-height: 1.38; }
    .moe-center img { max-height: 13mm; max-width: 28mm; object-fit: contain; display: block; margin: 0 auto; }
    .moe-left { text-align: left; font-size: 7.9pt; color: var(--sers-text-secondary); line-height: 1.4; }
    .doc-title-bar {
      background: var(--sers-header-gradient, var(--sers-primary));
      color: var(--sers-on-primary, #FFFFFF);
      text-align: center;
      padding: 2mm 4mm;
      border-radius: 4px;
    }
    .doc-title-bar h1 { margin: 0; font-size: 12pt; font-weight: 800; }
    .doc-title-bar p { margin: 0.6mm 0 0; font-size: 8.2pt; opacity: 0.92; }
    .meta-table, .sers-data-table { width: 100%; border-collapse: collapse; font-size: 8.2pt; }
    .meta-table th, .meta-table td, .sers-data-table th, .sers-data-table td {
      border: 1px solid var(--sers-border);
      padding: 1.2mm 2mm;
      text-align: right;
    }
    .meta-table th, .sers-data-table th {
      background: var(--sers-surface-muted);
      color: var(--sers-primary-dark);
      font-weight: 700;
    }
    .sers-kpi-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(28mm, 1fr)); gap: 2.2mm; }
    .sers-kpi-card {
      border: 1px solid var(--sers-border);
      background: var(--sers-surface-muted);
      border-radius: 4px;
      padding: 2mm;
      text-align: center;
    }
    .sers-kpi-val { font-size: 11.5pt; font-weight: 800; color: var(--sers-primary-dark); }
    .sers-kpi-lbl { font-size: 7.4pt; color: var(--sers-text-secondary); }
    .box { border: 1px solid var(--sers-border); border-radius: 4px; }
    .box-title {
      background: var(--sers-surface-muted);
      color: var(--sers-primary-dark);
      font-weight: 800;
      font-size: 8.5pt;
      padding: 1mm 2.5mm;
      border-bottom: 1px solid var(--sers-border);
      break-after: avoid;
    }
    .box-body { padding: 1.6mm 2.5mm; font-size: 8.5pt; }
    .box-body p { margin: 0 0 1mm; }
    .box-body p:last-child { margin-bottom: 0; }
    .official-footer-group {
      margin-top: auto;
      padding-top: 2.5mm;
      border-top: 1px solid var(--sers-border);
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 4mm;
      break-inside: avoid;
    }
    .sers-qr-inline { display: flex; align-items: center; gap: 2mm; border: 1px dashed var(--sers-primary); padding: 1.5mm; border-radius: 4px; background: var(--sers-surface-muted); }
    .sers-nowrap { white-space: nowrap; }
    .sers-commercial-issuer-title { font-size: 10pt; font-weight: 800; color: var(--sers-primary-dark); }
    .sers-commercial-issuer-sub { font-size: 7.6pt; font-weight: 600; color: var(--sers-text-secondary); }
    .sers-commercial-issuer-meta { font-size: 7.4pt; font-weight: 500; color: var(--sers-text-secondary); }
    .sers-commercial-badge { display: inline-block; border: 1.5px solid var(--sers-primary); border-radius: 6px; padding: 1.5mm 3.5mm; font-weight: 800; font-size: 10.5pt; letter-spacing: 0.08em; color: var(--sers-primary-dark); background: var(--sers-surface-muted); }
    ${buildThemeAndMasterCss({ themeId: theme.id, layoutMasterId: layout.id })}
  </style>
</head>
<body>
  <article class="sheet ${layout.cssClass}" data-sers-theme="${theme.id}" data-sers-layout="${layout.id}" data-sers-safe-height-mm="${safeHeightMm}" dir="rtl">
    <header class="moe-header" data-sers-header-mode="${isCommercialHeader ? "commercial" : "ministry"}">
      <div class="moe-right">
        ${
          isCommercialHeader
            ? `<div class="sers-commercial-issuer-title">${escapeHtmlBasic(fmt(input.commercialIssuer?.titleAr || "منصة سيرس SERS"))}</div>
        ${input.commercialIssuer?.subtitleAr ? `<div class="sers-commercial-issuer-sub">${escapeHtmlBasic(fmt(input.commercialIssuer.subtitleAr))}</div>` : ""}
        ${(input.commercialIssuer?.linesAr ?? []).map(line => `<div class="sers-commercial-issuer-meta">${escapeHtmlBasic(fmt(line))}</div>`).join("\n        ")}`
            : `<div>المملكة العربية السعودية</div>
        <div>وزارة التعليم</div>
        ${input.educationDepartment ? `<div>${escapeHtmlBasic(fmt(input.educationDepartment))}</div>` : ""}
        <div>${escapeHtmlBasic(fmt(input.schoolName))}</div>`
        }
      </div>
      <div class="moe-center">
        ${
          isCommercialHeader
            ? `<span class="sers-commercial-badge" dir="ltr">SERS</span>`
            : ministryLogoDataUrl
              ? `<img src="${ministryLogoDataUrl}" alt="شعار وزارة التعليم" />`
              : ""
        }
      </div>
      <div class="moe-left">
        ${input.code ? `<div><strong>الرمز:</strong> <bdi dir="ltr">${escapeHtmlBasic(input.code)}</bdi></div>` : ""}
        ${input.hijriDate ? `<div><strong>التاريخ:</strong> ${escapeHtmlBasic(fmt(input.hijriDate))}</div>` : ""}
        ${input.academicYear ? `<div><strong>العام:</strong> ${escapeHtmlBasic(fmt(input.academicYear))}</div>` : ""}
        ${input.academicTerm ? `<div><strong>الفصل:</strong> ${escapeHtmlBasic(fmt(input.academicTerm))}</div>` : ""}
      </div>
    </header>
    <div class="doc-title-bar">
      <h1>${escapeHtmlBasic(fmt(input.titleAr))}</h1>
      ${input.subtitleAr ? `<p>${escapeHtmlBasic(fmt(input.subtitleAr))}</p>` : ""}
    </div>
    ${metaRows.length > 0 ? `<table class="meta-table"><tbody>${metaRows.join("")}</tbody></table>` : ""}
    ${kpiHtml}
    ${sectionsHtml}
    ${tableHtml}
    ${photosHtml}
    <footer class="official-footer-group">
      ${signersHtml}
      ${stampHtml}
      ${qrHtml}
    </footer>
  </article>
  ${watermarkHtml}
</body>
</html>`;
}

export interface ThemedCertificateHtmlInput {
  certificateStructureId?: CertificateStructureId | string;
  themeId?: VisualThemeId | string;
  titleAr: string;
  recipientName: string;
  recipientRole?: string;
  bodyText: string;
  schoolName: string;
  educationDepartment?: string;
  issuedDate?: string;
  certificateNumber?: string;
  verifyCode12?: string;
  verifyUrl?: string;
  status?: "draft" | "issued";
  numeralMode?: NumeralMode;
  confidential?: boolean | ConfidentialDocumentMeta;
  enforceTruthSlots?: boolean;
  metrics?: Array<{ label: string; value: string }>;
  transcriptRows?: Array<{ topic: string; hours: string; date?: string }>;
  signers?: Array<{ roleTitle: string; name: string }>;
  stampSignature?: PdfStampSignatureBlock;
}

/**
 * Renders a 1-page A4 Arabic RTL certificate HTML document supporting all
 * 8 canonical visual themes × 6 genuinely distinct Certificate Structures (`S1..S6`).
 */
export function renderThemedCertificateHtml(input: ThemedCertificateHtmlInput): string {
  if (input.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(input);
  }
  const structure = getCertificateStructureById(input.certificateStructureId);
  const theme = getVisualThemeById(input.themeId ?? structure.defaultThemeId);
  const isPortrait = structure.orientation === "portrait";
  const safeHeightMm = isPortrait
    ? A4_SAFE_PRINTABLE_HEIGHT_MM
    : A4_LANDSCAPE_SAFE_PRINTABLE_HEIGHT_MM;
  const numeralMode = normalizeNumeralMode(input.numeralMode);
  const fmt = (raw: string) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(raw, "arabic_indic", { smartPreserve: true })
      : raw;

  const logos = reportInstitutionLogos({ ministryLogo: true, schoolLogo: "" });
  const ministryLogoDataUrl = logos[0]
    ? `data:image/png;base64,${logos[0].bytes.toString("base64")}`
    : "";

  const vars = resolveVisualThemeCssVars(theme.id);
  const cssVars = Object.entries(vars)
    .map(([k, v]) => `      ${k}: ${v};`)
    .join("\n");

  const isDraft = input.status === "draft";
  let verifyHtml = "";
  if (isDraft) {
    verifyHtml = `<div style="border:1.5px dashed #B45309;background:#FEF3C7;color:#92400E;padding:1.8mm 4mm;border-radius:4px;font-size:8.5pt;font-weight:700;">مسودة شهادة — غير مُصدرة رسميًا ولا تحمل رمز تحقق بعد.</div>`;
  } else if (input.verifyUrl) {
    const svg = createUtf8QrSvg(input.verifyUrl, { cellSize: 2, margin: 4, scalable: true });
    verifyHtml = `<div class="cert-verify-box" style="display:flex;align-items:center;gap:2.5mm;border:1px solid var(--sers-border);background:var(--sers-surface-muted);padding:1.8mm 2.5mm;border-radius:4px;">
      <div style="width:18mm;height:18mm;flex-shrink:0;">${svg}</div>
      <div style="font-size:7.4pt;text-align:right;line-height:1.35;">
        <strong style="color:var(--sers-primary-dark);">رمز التحقق المعتمد</strong>
        ${input.verifyCode12 ? `<div dir="ltr" style="font-family:monospace;font-weight:800;">${escapeHtmlBasic(input.verifyCode12)}</div>` : ""}
        <div dir="ltr" style="word-break:break-all;color:var(--sers-accent-text);">${escapeHtmlBasic(input.verifyUrl)}</div>
      </div>
    </div>`;
  }

  const metricsHtml =
    structure.hasMetricsStrip && (input.metrics?.length ?? 0) > 0
      ? `<div style="display:grid;grid-template-columns:repeat(${Math.min(4, input.metrics!.length)},1fr);gap:2.5mm;margin:2.5mm 0;">${input.metrics!
          .map(
            m =>
              `<div style="border:1px solid var(--sers-border);background:var(--sers-surface-muted);border-radius:4px;padding:1.8mm;text-align:center;"><div style="font-size:10.5pt;font-weight:800;color:var(--sers-primary-dark);">${escapeHtmlBasic(fmt(m.value))}</div><div style="font-size:7.5pt;color:var(--sers-text-secondary);">${escapeHtmlBasic(fmt(m.label))}</div></div>`,
          )
          .join("")}</div>`
      : "";

  const transcriptHtml =
    structure.hasTranscriptTable && (input.transcriptRows?.length ?? 0) > 0
      ? `<table style="width:100%;border-collapse:collapse;font-size:8.2pt;margin:2.5mm 0;"><thead><tr><th style="border:1px solid var(--sers-border);background:var(--sers-surface-muted);padding:1.5mm;text-align:right;">المحور / البرنامج</th><th style="border:1px solid var(--sers-border);background:var(--sers-surface-muted);padding:1.5mm;text-align:center;">الساعات</th><th style="border:1px solid var(--sers-border);background:var(--sers-surface-muted);padding:1.5mm;text-align:center;">التاريخ</th></tr></thead><tbody>${input.transcriptRows!
          .map(
            r =>
              `<tr><td style="border:1px solid var(--sers-border);padding:1.4mm;text-align:right;">${escapeHtmlBasic(fmt(r.topic))}</td><td style="border:1px solid var(--sers-border);padding:1.4mm;text-align:center;">${escapeHtmlBasic(fmt(r.hours))}</td><td style="border:1px solid var(--sers-border);padding:1.4mm;text-align:center;">${escapeHtmlBasic(fmt(r.date ?? "—"))}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";

  const medallionHtml = structure.hasMedallionSeal
    ? `<div class="cert-medallion" style="width:16mm;height:16mm;margin:0 auto 2mm;border-radius:50%;border:2.5px solid var(--sers-accent);background:var(--sers-surface-muted);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11pt;color:var(--sers-primary-dark);">★</div>`
    : "";

  const signersHtml = (input.signers ?? [])
    .map(
      s =>
        `<div style="flex:1;text-align:center;"><div style="font-weight:800;font-size:8.8pt;color:var(--sers-primary-dark);">${escapeHtmlBasic(fmt(s.roleTitle))}</div><div style="font-size:8.6pt;margin:1mm 0;">${escapeHtmlBasic(fmt(s.name))}</div></div>`,
    )
    .join("");

  const stampHtml = buildStampSignatureHtml(input.stampSignature);
  const watermarkPolicy = resolvePdfConfidentialWatermark(input.confidential);
  const watermarkHtml = watermarkPolicy
    ? `<div class="sers-confidential-watermark" data-watermark-policy="M-12" aria-hidden="true"><span>«${watermarkPolicy.watermarkText}»</span></div>`
    : "";

  const coreBodyHtml = `
    <div style="display:flex;flex-direction:column;justify-content:space-between;height:100%;padding:6mm 9mm;text-align:${structure.headerAlignment === "right" ? "right" : "center"};">
      <header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1.5px solid var(--sers-primary);padding-bottom:2.5mm;font-size:8.6pt;font-weight:700;color:var(--sers-primary-dark);">
        <div>المملكة العربية السعودية · وزارة التعليم${input.educationDepartment ? ` · ${escapeHtmlBasic(fmt(input.educationDepartment))}` : ""} · ${escapeHtmlBasic(fmt(input.schoolName))}</div>
        <div style="display:flex;align-items:center;gap:3mm;">
          ${input.certificateNumber ? `<bdi dir="ltr">${escapeHtmlBasic(input.certificateNumber)}</bdi>` : ""}
          ${input.issuedDate ? `<span>${escapeHtmlBasic(fmt(input.issuedDate))}</span>` : ""}
          ${ministryLogoDataUrl && !structure.hasSidebarRibbon ? `<img src="${ministryLogoDataUrl}" alt="شعار وزارة التعليم" style="max-height:11mm;object-fit:contain;" />` : ""}
        </div>
      </header>
      <main style="margin:auto 0;padding:3mm 0;">
        ${medallionHtml}
        <h1 style="margin:0 0 2mm;font-size:${input.titleAr.length > 55 ? "18pt" : "22pt"};font-weight:900;color:var(--sers-primary-dark);">${escapeHtmlBasic(fmt(input.titleAr))}</h1>
        <div style="font-size:${input.recipientName.length > 48 ? "15pt" : "18pt"};font-weight:800;color:var(--sers-accent-text);margin:2mm 0;">${escapeHtmlBasic(fmt(input.recipientName))}</div>
        ${input.recipientRole ? `<div style="font-size:9.5pt;color:var(--sers-text-secondary);margin-bottom:2mm;">${escapeHtmlBasic(fmt(input.recipientRole))}</div>` : ""}
        <p style="font-size:11pt;line-height:1.65;max-width:210mm;margin:2mm auto;">${escapeHtmlBasic(fmt(input.bodyText))}</p>
        ${metricsHtml}
        ${transcriptHtml}
      </main>
      <footer style="display:flex;align-items:flex-end;justify-content:space-between;gap:5mm;border-top:1px solid var(--sers-border);padding-top:2.5mm;">
        <div style="display:flex;gap:8mm;flex:1;justify-content:space-around;">${signersHtml}</div>
        ${stampHtml}
        ${!structure.hasSidebarRibbon ? verifyHtml : ""}
      </footer>
    </div>`;

  const innerContent = structure.hasSidebarRibbon
    ? `<aside style="background:var(--sers-header-gradient);color:var(--sers-on-primary);padding:6mm 4mm;display:flex;flex-direction:column;justify-content:space-between;align-items:center;text-align:center;">
        <div>${ministryLogoDataUrl ? `<img src="${ministryLogoDataUrl}" alt="شعار وزارة التعليم" style="max-height:16mm;background:#FFFFFF;padding:1.5mm;border-radius:4px;" />` : ""}<div style="margin-top:3mm;font-weight:800;font-size:9.5pt;">${escapeHtmlBasic(fmt(input.schoolName))}</div></div>
        <div>${verifyHtml}</div>
      </aside>${coreBodyHtml}`
    : coreBodyHtml;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtmlBasic(fmt(input.titleAr))}</title>
  <style>
    ${getEmbeddedFontFaceCss()}
    :root {
${cssVars}
    }
    @page { size: A4 ${isPortrait ? "portrait" : "landscape"}; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: var(--sers-font-family, 'Cairo', 'Tajawal', sans-serif);
      direction: rtl;
      background: #FFFFFF;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .standalone-certificate {
      width: ${isPortrait ? "190mm" : "277mm"};
      height: ${safeHeightMm}mm;
      max-height: ${safeHeightMm}mm;
      overflow: hidden;
      position: relative;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    ${buildThemeAndMasterCss({ themeId: theme.id, certificateStructureId: structure.id })}
  </style>
</head>
<body>
  <article class="standalone-certificate ${structure.cssClass}" data-sers-theme="${theme.id}" data-sers-cert-structure="${structure.id}" data-cert-geometry="${structure.geometry}" data-certificate-status="${isDraft ? "draft" : "issued"}" dir="rtl">
    ${innerContent}
  </article>
  ${watermarkHtml}
</body>
</html>`;
}

/** Legacy visual DOCX uses the same queue and isolated PDF pipeline. Native
 * editable WorkVersion DOCX is separate and does not rasterize its text. */
export async function renderHtmlToDocxPuppeteer(
  htmlContent: string
): Promise<Buffer> {
  assertRenderInput(htmlContent);
  return withDocumentRenderBudget(async signal => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "docx-export-"));
    try {
      const pdfBuffer = await renderPdf(
        htmlContent,
        {
          format: "A4",
          printBackground: true,
          margin: { top: "0", right: "0", bottom: "0", left: "0" },
          scale: 1,
          embedOnlyFonts: true,
        },
        signal,
        RENDER_LIMITS.visualDocxPages
      );
      const pdfPath = path.join(tmpDir, "export.pdf");
      await fs.writeFile(pdfPath, pdfBuffer, { mode: 0o600 });
      const pages = pdfPageCount(
        await runPoppler("pdfinfo", [pdfPath], signal),
        RENDER_LIMITS.visualDocxPages
      );
      const pageImages: Buffer[] = [];
      let totalBytes = 0;
      // Rasterize one bounded page at a time. No shell, no blocking child, no
      // unbounded directory of 300-DPI files before the byte limit is checked.
      for (let page = 1; page <= pages; page++) {
        requireActive(signal);
        const outputPrefix = path.join(tmpDir, `page-${page}`);
        await runPoppler(
          "pdftoppm",
          [
            "-f",
            String(page),
            "-l",
            String(page),
            "-singlefile",
            "-png",
            "-r",
            "150",
            "-scale-to",
            "2200",
            pdfPath,
            outputPrefix,
          ],
          signal
        );
        const filename = `${outputPrefix}.png`,
          info = await fs.stat(filename);
        totalBytes += info.size;
        if (
          !info.isFile() ||
          info.size > RENDER_LIMITS.rasterPageBytes ||
          totalBytes > RENDER_LIMITS.visualDocxImageBytes
        )
          throw new ResourceLimitError(
            "Visual Word output exceeds the image limit",
            413
          );
        pageImages.push(await fs.readFile(filename));
        await fs.unlink(filename);
      }
      requireActive(signal);
      const {
        Document: Doc,
        Packer: Pack,
        Paragraph: Para,
        ImageRun: ImgRun,
        AlignmentType: Align,
        PageOrientation: Orient,
      } = await import("docx");
      const sections = pageImages.map(image => ({
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: Orient.PORTRAIT },
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
        children: [
          new Para({
            alignment: Align.CENTER,
            spacing: { before: 0, after: 0 },
            children: [
              new ImgRun({
                data: image,
                transformation: { width: 595, height: 842 },
                type: "png",
              }),
            ],
          }),
        ],
      }));
      const result = Buffer.from(await Pack.toBuffer(new Doc({ sections })));
      requireActive(signal);
      if (result.length > RENDER_LIMITS.visualDocxImageBytes)
        throw new ResourceLimitError(
          "Visual Word output exceeds the size limit",
          413
        );
      return result;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, RENDER_LIMITS.docxTimeoutMs);
}

export async function closeBrowser() {
  const browser = browserInstance ?? (await browserLaunch?.catch(() => null));
  if (browser) await boundedClose(() => browser.close(), browser);
  browserInstance = null;
}

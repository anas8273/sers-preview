import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer, { type Browser, type HTTPRequest, type LaunchOptions, type Page } from "puppeteer";

export const LOOPBACK_HOST_RESOLVER_RULE =
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost";

export const STANDARD_RTL_VIEWPORTS = {
  mobileSmall: { width: 360, height: 800 },
  mobileStandard: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
} as const;

export interface NetworkTracker {
  allRequests: Array<{ url: string; resourceType: string; external: boolean; fontHost: boolean }>;
  externalRequests: string[];
  fontRequests: string[];
  reset: () => void;
}

export interface ViewportRtlOptions {
  waitUntil?: "load" | "domcontentloaded" | "networkidle0" | "networkidle2";
  waitForText?: string;
  waitForSelector?: string;
  minInteractiveElements?: number;
  maxHitTestSamples?: number;
  checkKeyboard?: boolean;
  testEscape?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ViewportRtlReport {
  url: string;
  width: number;
  height: number;
  htmlDir: string;
  computedDirection: string;
  scrollWidth: number;
  innerWidth: number;
  overflowPx: number;
  hitTestedCount: number;
  hitTestFailures: string[];
  keyboard?: KeyboardNavReport;
}

export interface KeyboardNavReport {
  tabSteps: number;
  distinctFocusedTags: string[];
  movedFocus: boolean;
  escapeTested: boolean;
  dialogClosedOnEscape: boolean | null;
}

export interface OfflinePdfOptions {
  browser?: Browser;
  outputPath?: string;
  useServerWrapWithFonts?: boolean;
  wrapOfflineRtl?: boolean;
  blockExternal?: boolean;
  timeoutMs?: number;
  margin?: { top?: string; right?: string; bottom?: string; left?: string };
}

export interface OfflinePdfResult {
  pdfBuffer: Buffer;
  externalRequests: string[];
  fontRequests: string[];
  allRequests: string[];
}

export function isLoopbackOrInlineUrl(rawUrl: string): boolean {
  if (
    rawUrl === "about:blank" ||
    rawUrl.startsWith("data:") ||
    rawUrl.startsWith("blob:") ||
    rawUrl.startsWith("chrome-extension:")
  ) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function isExternalFontUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "fonts.googleapis.com" || host === "fonts.gstatic.com" || host.endsWith(".fonts.googleapis.com");
  } catch {
    return false;
  }
}

const activeBrowsers = new Set<{ browser: Browser; autoUserDataDir: string | null }>();
let exitCleanupRegistered = false;

export function killBrowserTree(browser: Browser): void {
  let pid: number | undefined;
  try {
    const proc = browser.process();
    pid = proc?.pid;
    if (proc && !proc.killed) {
      proc.kill("SIGKILL");
    }
  } catch {
    // Ignore process lookup/kill errors.
  }

  if (process.platform === "win32" && typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 5_000,
      });
    } catch {
      // Process tree may have already exited.
    }
  }
}

function cleanupAllActiveBrowsers(): void {
  for (const entry of Array.from(activeBrowsers)) {
    killBrowserTree(entry.browser);
    if (entry.autoUserDataDir) {
      try {
        rmSync(entry.autoUserDataDir, { recursive: true, force: true });
      } catch {
        // Ignore temp dir cleanup errors on exit.
      }
    }
  }
  activeBrowsers.clear();
}

function registerBrowserExitCleanup(): void {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  process.once("exit", cleanupAllActiveBrowsers);
  process.once("SIGINT", () => {
    cleanupAllActiveBrowsers();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    cleanupAllActiveBrowsers();
    process.exit(143);
  });
}

function buildIsolatedLaunchOptions(
  extraArgs: string[],
  overrides: LaunchOptions,
  userDataDir: string,
  pipeOverride?: boolean,
): LaunchOptions {
  const launchOpts: LaunchOptions = {
    headless: true,
    ...overrides,
    userDataDir,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--no-proxy-server",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      LOOPBACK_HOST_RESOLVER_RULE,
      ...extraArgs,
      ...(overrides.args ?? []),
    ],
  };
  if (pipeOverride !== undefined) {
    launchOpts.pipe = pipeOverride;
  }
  return launchOpts;
}

export async function launchIsolatedBrowser(
  extraArgs: string[] = [],
  overrides: LaunchOptions = {},
): Promise<Browser> {
  registerBrowserExitCleanup();
  const scratchRoot = process.env.SERS_E2E_SCRATCH_DIR || os.tmpdir();
  const ownsUserDataDir = !overrides.userDataDir;

  const createProfileDir = async (): Promise<string> => {
    if (overrides.userDataDir) {
      await mkdir(overrides.userDataDir, { recursive: true });
      return overrides.userDataDir;
    }
    await mkdir(scratchRoot, { recursive: true });
    return mkdtemp(path.join(scratchRoot, "sers-chrome-"));
  };

  let activeProfileDir = await createProfileDir();
  let browser: Browser;

  try {
    browser = await puppeteer.launch(buildIsolatedLaunchOptions(extraArgs, overrides, activeProfileDir));
  } catch (err) {
    if (overrides.pipe !== undefined) {
      if (ownsUserDataDir) {
        await rm(activeProfileDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw err;
    }
    if (ownsUserDataDir) {
      await rm(activeProfileDir, { recursive: true, force: true }).catch(() => undefined);
      activeProfileDir = await createProfileDir();
    }
    try {
      browser = await puppeteer.launch(buildIsolatedLaunchOptions(extraArgs, overrides, activeProfileDir, true));
    } catch (pipeErr) {
      if (ownsUserDataDir) {
        await rm(activeProfileDir, { recursive: true, force: true }).catch(() => undefined);
      }
      throw pipeErr;
    }
  }

  const autoUserDataDir = ownsUserDataDir ? activeProfileDir : null;
  const entry = { browser, autoUserDataDir };
  activeBrowsers.add(entry);

  const originalClose = browser.close.bind(browser);
  let closePromise: Promise<void> | null = null;

  const cleanupResources = async () => {
    activeBrowsers.delete(entry);
    killBrowserTree(browser);
    if (autoUserDataDir) {
      await rm(autoUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  browser.once("disconnected", () => {
    activeBrowsers.delete(entry);
    if (autoUserDataDir) {
      void rm(autoUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  browser.close = () => {
    if (!closePromise) {
      closePromise = (async () => {
        let timedOut = false;
        try {
          await Promise.race([
            originalClose().catch(() => undefined),
            new Promise<void>(resolve =>
              setTimeout(() => {
                timedOut = true;
                resolve();
              }, 2500),
            ),
          ]);
          if (timedOut) {
            await browser.disconnect().catch(() => undefined);
            killBrowserTree(browser);
          }
        } finally {
          await cleanupResources();
        }
      })();
    }
    return closePromise;
  };

  return browser;
}

export async function attachNetworkTracker(
  page: Page,
  options: { blockExternal?: boolean } = {},
): Promise<NetworkTracker> {
  const blockExternal = options.blockExternal ?? true;
  const allRequests: NetworkTracker["allRequests"] = [];
  const externalRequests: string[] = [];
  const fontRequests: string[] = [];

  await page.setRequestInterception(true);
  const onRequest = (req: HTTPRequest) => {
    const url = req.url();
    const local = isLoopbackOrInlineUrl(url);
    const fontHost = isExternalFontUrl(url);
    allRequests.push({
      url,
      resourceType: req.resourceType(),
      external: !local,
      fontHost,
    });
    if (!local) {
      externalRequests.push(url);
    }
    if (fontHost) {
      fontRequests.push(url);
    }
    if (!local && blockExternal) {
      void req.abort("blockedbyclient").catch(() => undefined);
    } else {
      void req.continue().catch(() => undefined);
    }
  };
  page.on("request", onRequest);

  return {
    allRequests,
    externalRequests,
    fontRequests,
    reset: () => {
      allRequests.length = 0;
      externalRequests.length = 0;
      fontRequests.length = 0;
    },
  };
}

export async function verifyKeyboardNavigation(
  page: Page,
  options: { maxTabs?: number; testEscape?: boolean } = {},
): Promise<KeyboardNavReport> {
  const maxTabs = options.maxTabs ?? 6;
  const tags: string[] = [];

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });

  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    const active = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      const label = el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 24) || el.id || "";
      return `${el.tagName.toLowerCase()}${label ? `[${label}]` : ""}`;
    });
    if (active) tags.push(active);
  }

  let dialogClosedOnEscape: boolean | null = null;
  if (options.testEscape) {
    const hadDialog = await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')));
    await page.keyboard.press("Escape");
    if (hadDialog) {
      await new Promise(r => setTimeout(r, 100));
      const stillOpen = await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')));
      dialogClosedOnEscape = !stillOpen;
    }
  }

  return {
    tabSteps: maxTabs,
    distinctFocusedTags: Array.from(new Set(tags)),
    movedFocus: tags.length > 0,
    escapeTested: Boolean(options.testEscape),
    dialogClosedOnEscape,
  };
}

export async function assertViewportRtl(
  page: Page,
  url: string,
  viewport: { width: number; height: number },
  options: ViewportRtlOptions = {},
): Promise<ViewportRtlReport> {
  const throwIfAborted = () => {
    if (options.signal?.aborted || page.isClosed()) {
      throw new Error("Viewport RTL check aborted");
    }
  };

  throwIfAborted();
  const timeoutMs = options.timeoutMs ?? 25_000;
  page.setDefaultTimeout(timeoutMs);
  await page.setViewport({ width: viewport.width, height: viewport.height });

  throwIfAborted();
  if (url) {
    await page.goto(url, { waitUntil: options.waitUntil ?? "domcontentloaded", timeout: timeoutMs });
  }

  throwIfAborted();
  await page.waitForFunction(
    () => {
      const text = document.body?.innerText?.trim() ?? "";
      return (
        text.length > 0 &&
        !text.includes("جاري التحميل...") &&
        !text.includes("جارٍ التحقق من الجلسة...") &&
        !text.includes("جارٍ فتح بياناتك الخاصة...") &&
        !text.includes("جاري تحميل مكتبتك...")
      );
    },
    { timeout: timeoutMs },
  );

  throwIfAborted();
  if (options.waitForSelector) {
    await page.waitForSelector(options.waitForSelector, { timeout: timeoutMs });
  }
  if (options.waitForText) {
    await page.waitForFunction(
      expected => document.body.innerText.includes(expected),
      { timeout: timeoutMs },
      options.waitForText,
    );
  }

  throwIfAborted();
  const minInteractive = options.minInteractiveElements ?? 1;
  if (minInteractive > 0) {
    await page
      .waitForFunction(
        (needed: number) => {
          const candidates = Array.from(
            document.querySelectorAll<HTMLElement>(
              'button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
            ),
          );
          const visible = candidates.filter(el => {
            const style = getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
            const rect = el.getBoundingClientRect();
            return (
              rect.width >= 8 &&
              rect.height >= 8 &&
              rect.top >= 0 &&
              rect.left >= 0 &&
              rect.right <= window.innerWidth + 1 &&
              rect.bottom <= window.innerHeight
            );
          });
          return visible.length >= needed;
        },
        { timeout: Math.min(timeoutMs, 8_000) },
        minInteractive,
      )
      .catch(() => undefined);
  }

  throwIfAborted();
  const maxHitTestSamples = options.maxHitTestSamples ?? 8;
  const metrics = await page.evaluate((maxSamples: number) => {
    const htmlDir = document.documentElement.dir || "";
    const target = document.querySelector("main") ?? document.body;
    const computedDirection = getComputedStyle(target).direction;
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;

    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
      ),
    );

    const visibleInViewport = candidates.filter(el => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return (
        rect.width >= 8 &&
        rect.height >= 8 &&
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.right <= window.innerWidth + 1 &&
        rect.bottom <= window.innerHeight
      );
    });

    const hitTestFailures: string[] = [];
    let hitTestedCount = 0;

    for (const el of visibleInViewport.slice(0, maxSamples)) {
      const rect = el.getBoundingClientRect();
      let cx = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
      let cy = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
      let hit = document.elementFromPoint(cx, cy);
      hitTestedCount += 1;

      let directMatch = Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
      if (!directMatch && hit) {
        let hitHasFixed = false;
        let cur: Element | null = hit;
        while (cur && cur !== document.documentElement) {
          if (getComputedStyle(cur).position === "fixed") {
            hitHasFixed = true;
            break;
          }
          cur = cur.parentElement;
        }
        let elHasFixed = false;
        cur = el;
        while (cur && cur !== document.documentElement) {
          if (getComputedStyle(cur).position === "fixed") {
            elHasFixed = true;
            break;
          }
          cur = cur.parentElement;
        }
        if (hitHasFixed && !elHasFixed) {
          const prevX = window.scrollX;
          const prevY = window.scrollY;
          el.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
          const rect2 = el.getBoundingClientRect();
          cx = Math.min(window.innerWidth - 1, Math.max(0, rect2.left + rect2.width / 2));
          cy = Math.min(window.innerHeight - 1, Math.max(0, rect2.top + rect2.height / 2));
          hit = document.elementFromPoint(cx, cy);
          window.scrollTo({ left: prevX, top: prevY, behavior: "instant" });
          directMatch = Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
        }
      }

      if (!directMatch) {
        const desc = el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 30) || el.tagName;
        hitTestFailures.push(`Element obscured at (${Math.round(cx)},${Math.round(cy)}): ${desc}`);
      }
    }

    return {
      htmlDir,
      computedDirection,
      scrollWidth,
      innerWidth,
      visibleInteractiveCount: visibleInViewport.length,
      hitTestedCount,
      hitTestFailures,
    };
  }, maxHitTestSamples);

  assert.ok(
    metrics.htmlDir === "rtl" || metrics.computedDirection === "rtl",
    `Expected RTL direction at ${url || page.url()} (${viewport.width}x${viewport.height}), got html.dir="${metrics.htmlDir}", computed="${metrics.computedDirection}"`,
  );

  const overflowPx = Math.max(0, metrics.scrollWidth - metrics.innerWidth);
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `Horizontal overflow at ${url || page.url()} (${viewport.width}x${viewport.height}): scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  );

  assert.ok(
    metrics.visibleInteractiveCount >= minInteractive,
    `Expected at least ${minInteractive} visible interactive element(s) inside viewport at ${url || page.url()}, found ${metrics.visibleInteractiveCount}`,
  );

  assert.deepEqual(
    metrics.hitTestFailures,
    [],
    `Interactive hit-testing failures at ${url || page.url()} (${viewport.width}x${viewport.height}): ${metrics.hitTestFailures.join("; ")}`,
  );

  let keyboard: KeyboardNavReport | undefined;
  if (options.checkKeyboard) {
    keyboard = await verifyKeyboardNavigation(page, { testEscape: options.testEscape });
    assert.equal(keyboard.movedFocus, true, `Expected Tab navigation to move focus at ${url || page.url()}`);
    if (options.testEscape && keyboard.dialogClosedOnEscape !== null) {
      assert.equal(keyboard.dialogClosedOnEscape, true, `Expected Escape to close dialog at ${url || page.url()}`);
    }
  }

  return {
    url: url || page.url(),
    width: viewport.width,
    height: viewport.height,
    htmlDir: metrics.htmlDir,
    computedDirection: metrics.computedDirection,
    scrollWidth: metrics.scrollWidth,
    innerWidth: metrics.innerWidth,
    overflowPx,
    hitTestedCount: metrics.hitTestedCount,
    hitTestFailures: metrics.hitTestFailures,
    keyboard,
  };
}

function wrapOfflineRtlHtml(fragment: string): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      direction: rtl;
      text-align: right;
      font-family: 'Cairo', 'Tajawal', 'Arial', 'Tahoma', sans-serif;
      background: #ffffff;
      color: #1a1a1a;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
  </style>
</head>
<body>${fragment}</body>
</html>`;
}

export async function renderHtmlToPdfOffline(
  html: string,
  options: OfflinePdfOptions = {},
): Promise<OfflinePdfResult> {
  let finalHtml = html;
  if (options.useServerWrapWithFonts) {
    const { wrapWithFonts } = await import("../../../server/pdf-renderer");
    finalHtml = wrapWithFonts(html);
  } else if (options.wrapOfflineRtl && !/<!doctype\s+html/i.test(html)) {
    finalHtml = wrapOfflineRtlHtml(html);
  }

  const ownsBrowser = !options.browser;
  const browser = options.browser ?? (await launchIsolatedBrowser());
  const page = await browser.newPage();

  try {
    const timeoutMs = options.timeoutMs ?? 30_000;
    page.setDefaultTimeout(timeoutMs);
    await page.setJavaScriptEnabled(false);
    const tracker = await attachNetworkTracker(page, { blockExternal: options.blockExternal ?? true });

    await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 3 });
    await page.setContent(finalHtml, { waitUntil: "load", timeout: timeoutMs });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const rawPdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      margin: options.margin ?? { top: "0", right: "0", bottom: "0", left: "0" },
      timeout: timeoutMs,
    });

    const pdfBuffer = Buffer.from(rawPdf);
    if (options.outputPath) {
      await mkdir(path.dirname(options.outputPath), { recursive: true });
      await writeFile(options.outputPath, pdfBuffer);
    }

    return {
      pdfBuffer,
      externalRequests: [...tracker.externalRequests],
      fontRequests: [...tracker.fontRequests],
      allRequests: tracker.allRequests.map(r => r.url),
    };
  } finally {
    await page.close().catch(() => undefined);
    if (ownsBrowser) {
      await browser.close().catch(() => undefined);
    }
  }
}

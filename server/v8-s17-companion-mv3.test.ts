import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SIGNED_SELECTOR_PACK,
  COMPANION_ALLOWED_HOST_PERMISSIONS,
} from "../shared/v8-s17-companion-contracts";

import {
  detectPiiTextNodes,
  joinHadoriWithFarisByNationalId,
  normalizeArabicNameForMatch,
  redactImageWithOffscreenCanvas,
  redactSaudiPiiText,
  scalePreviewBoxesToBitmap,
  scaleViewportBoxesToBitmap,
  scaleViewportBoxesToPreview,
} from "../extensions/sers-companion/lib/pii-redactor.js";
import {
  ALARM_NAMES,
  buildHadoriSyncRequestBody,
  companionApiFetch,
  computeBackoffDelayMs,
  DEFAULT_SELECTOR_PACK,
  isAuthOrCaptchaStop,
} from "../extensions/sers-companion/background/service-worker.js";
import {
  packageCompanionExtension,
  validateCompanionExtension,
} from "../scripts/package-companion-ext.mjs";

// Load classic content script (populates globalThis.__SERS_PORTAL_BRIDGE__)
import "../extensions/sers-companion/content/portal-bridge.js";

interface PortalBridgeApi {
  TRACK1_FALLBACK_NOTICE_AR: string;
  AUTH_PAUSED_NOTICE_AR: string;
  PREFILL_HIGHLIGHT_BG: string;
  PREFILL_HIGHLIGHT_BORDER: string;
  detectPortalFromUrl: (url: string) => string | null;
  detectAuthSessionState: (
    url: string,
    pageText?: string
  ) => { state: string; reason: string | null; messageAr: string | null };
  probePageSchema: (
    portal: string,
    selectorPack: unknown,
    rootDoc: unknown
  ) => {
    ok: boolean;
    score: number;
    matchedAnchors: number;
    totalAnchors: number;
    missingAnchors: string[];
    circuitBreakerTripped: boolean;
    zeroPartialWrites: boolean;
    fallbackNoticeAr: string | null;
  };
  processDomNodesInBatches: <T>(
    nodes: T[],
    fn: (node: T, idx: number) => void,
    batchSize?: number
  ) => Promise<{ processed: number; batches: number }>;
  isForbiddenSaveOrSubmitElement: (el: Record<string, unknown>) => boolean;
  assertNeverClickSubmitButton: (el: Record<string, unknown>) => {
    allowed: boolean;
    neverAutoClickSave: boolean;
  };
  planAssistedPrefill: (
    sourceRecords: Array<{ nationalId: string; score: number | string | null | undefined; maxScore?: number }>,
    targetRows: Array<{ nationalId: string; element?: Record<string, unknown>; maxScore?: number; fieldId?: string }>,
    options?: { expectedColumnMax?: number; humanConfirmed?: boolean }
  ) => {
    actions: Array<{ fieldId: string | null; action: string; value: string | null; element?: Record<string, unknown>; reason?: string }>;
    summary: {
      matchedCount: number;
      unmatchedCount: number;
      blankCellsSkipped: number;
      maxScoreMismatches: number;
      neverAutoClickSave: boolean;
      humanConfirmed: boolean;
      clickedSubmitCount: number;
    };
  };
  applyAssistedPrefillPlan: (
    plan: unknown,
    options: { humanConfirmed: boolean }
  ) => Promise<{
    ok: boolean;
    filledCount: number;
    batches: number;
    neverAutoClickSave: boolean;
    humanConfirmed: boolean;
    clickedSubmitCount: number;
  }>;
}

const portalBridge = (globalThis as unknown as { __SERS_PORTAL_BRIDGE__: PortalBridgeApi })
  .__SERS_PORTAL_BRIDGE__;

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const EXT_DIR = path.join(REPO_ROOT, "extensions", "sers-companion");

describe("v8.3-S17 Track B — Chrome Web Store MV3 Extension Compliance & Safety", () => {
  describe("1. Manifest V3, Icons & Static CWS Compliance", () => {
    it("enforces exact MV3 manifest structure, 5 host_permissions, zero activeTab, zero default_popup, and strict CSP", () => {
      const manifestPath = path.join(EXT_DIR, "manifest.json");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

      expect(manifest.manifest_version).toBe(3);
      expect(manifest.name).toBe("جسر سيرس المرافق — SERS Companion");
      expect(manifest.version).toBe("1.5.0");
      expect(manifest.description.length).toBeLessThanOrEqual(132);

      // Action & Side Panel
      expect(manifest.action).toBeDefined();
      expect(manifest.action.default_popup).toBeUndefined();
      expect(manifest.action.default_title).toBe("افتح جسر سيرس المرافق");
      expect(manifest.side_panel).toEqual({ default_path: "sidepanel/index.html" });

      // Background ES module service worker
      expect(manifest.background).toEqual({
        service_worker: "background/service-worker.js",
        type: "module",
      });

      // Permissions (NO activeTab!)
      expect(manifest.permissions).toEqual([
        "sidePanel",
        "tabs",
        "scripting",
        "storage",
        "alarms",
      ]);
      expect(manifest.permissions).not.toContain("activeTab");
      expect(manifest.optional_permissions).toEqual(["downloads"]);

      // Exact 5 host_permissions (NEVER <all_urls>)
      expect(manifest.host_permissions).toEqual([...COMPANION_ALLOWED_HOST_PERMISSIONS]);
      expect(manifest.host_permissions).toHaveLength(5);
      expect(manifest.host_permissions).not.toContain("<all_urls>");

      // Strict CSP
      expect(manifest.content_security_policy).toEqual({
        extension_pages: "script-src 'self'; object-src 'none'; base-uri 'none';",
      });
    });

    it("contains real valid PNG icons at exact 16x16, 48x48, and 128x128 pixel dimensions", () => {
      for (const size of [16, 48, 128]) {
        const iconPath = path.join(EXT_DIR, "icons", `icon-${size}.png`);
        expect(fs.existsSync(iconPath)).toBe(true);
        const buf = fs.readFileSync(iconPath);
        // PNG magic header
        expect(buf.subarray(0, 8)).toEqual(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        );
        const parsed = PNG.sync.read(buf);
        expect(parsed.width).toBe(size);
        expect(parsed.height).toBe(size);
      }
    });

    it("passes zero-violation static MV3 audit across all JS/HTML files", () => {
      const report = validateCompanionExtension(EXT_DIR);
      expect(report.errors).toEqual([]);
      expect(report.ok).toBe(true);

      const swSrc = fs.readFileSync(
        path.join(EXT_DIR, "background", "service-worker.js"),
        "utf8"
      );
      expect(swSrc).toContain("openPanelOnActionClick: true");
      expect(swSrc).not.toContain("openPanelOnActionIconClick");
      expect(swSrc).not.toContain("chrome.storage.sync");
      expect(swSrc).not.toContain("chrome.windows.query");
      expect(swSrc).not.toMatch(/\b(setTimeout|setInterval)\s*\(/);
      expect(swSrc).not.toMatch(/\.then\s*\(/);
      // Zero top-level mutable let/var declarations in service-worker.js
      const topLevelLines = swSrc.split("\n").filter((line) => /^(export\s+)?(let|var)\s+/.test(line));
      expect(topLevelLines).toEqual([]);

      const htmlSrc = fs.readFileSync(
        path.join(EXT_DIR, "sidepanel", "index.html"),
        "utf8"
      );
      expect(htmlSrc).toContain('<script type="module" src="sidepanel.js"></script>');
      expect(htmlSrc).not.toMatch(/\son(click|change|submit|input|load)\s*=/i);
      expect(htmlSrc).not.toMatch(/<input\b[^>]*type\s*=\s*["']?password/i);
      expect(htmlSrc).toContain("لن يتم النقر على زر حفظ تلقائياً");
    });
  });

  describe("2. Service Worker MV3 Runtime, Gesture Preservation & Backoff", () => {
    it("invokes chrome.permissions.request synchronously BEFORE any await on REQUEST_DOWNLOADS_PERMISSION and registers openPanelOnActionClick + alarms", async () => {
      const installedListeners: Array<() => Promise<void>> = [];
      const messageListeners: Array<
        (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean
      > = [];

      const setPanelBehavior = vi.fn().mockResolvedValue(undefined);
      const alarmsCreate = vi.fn().mockResolvedValue(undefined);
      const storageLocalGet = vi.fn().mockResolvedValue({});
      const storageLocalSet = vi.fn().mockResolvedValue(undefined);
      const permissionsRequest = vi.fn().mockResolvedValue(true);

      const prevChrome = (globalThis as Record<string, unknown>).chrome;
      (globalThis as Record<string, unknown>).chrome = {
        runtime: {
          onInstalled: { addListener: (fn: () => Promise<void>) => installedListeners.push(fn) },
          onMessage: {
            addListener: (
              fn: (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => boolean
            ) => messageListeners.push(fn),
          },
        },
        sidePanel: { setPanelBehavior },
        alarms: {
          create: alarmsCreate,
          onAlarm: { addListener: vi.fn() },
        },
        storage: {
          local: { get: storageLocalGet, set: storageLocalSet, remove: vi.fn() },
          session: { get: vi.fn().mockResolvedValue({}), set: vi.fn(), remove: vi.fn(), clear: vi.fn() },
        },
        permissions: {
          request: permissionsRequest,
          contains: vi.fn().mockResolvedValue(true),
        },
        tabs: { query: vi.fn().mockResolvedValue([]) },
      };

      try {
        vi.resetModules();
        await import("../extensions/sers-companion/background/service-worker.js");

        expect(installedListeners.length).toBe(1);
        await installedListeners[0]();

        expect(setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
        expect(alarmsCreate).toHaveBeenCalledWith(ALARM_NAMES.SELECTOR_PACK_REFRESH, {
          periodInMinutes: 360,
        });
        expect(alarmsCreate).toHaveBeenCalledWith(ALARM_NAMES.CACHE_CLEANUP, {
          periodInMinutes: 30,
        });

        expect(messageListeners.length).toBe(1);
        const responsePromise = new Promise<Record<string, unknown>>((resolve) => {
          const keepAlive = messageListeners[0](
            { type: "REQUEST_DOWNLOADS_PERMISSION" },
            {},
            (res) => resolve(res as Record<string, unknown>)
          );
          // MUST have been invoked synchronously BEFORE listener returned!
          expect(permissionsRequest).toHaveBeenCalledTimes(1);
          expect(permissionsRequest).toHaveBeenCalledWith({ permissions: ["downloads"] });
          expect(keepAlive).toBe(true);
        });

        const reply = await responsePromise;
        expect(reply.ok).toBe(true);
        expect(reply.granted).toBe(true);
      } finally {
        if (prevChrome === undefined) {
          delete (globalThis as Record<string, unknown>).chrome;
        } else {
          (globalThis as Record<string, unknown>).chrome = prevChrome;
        }
      }
    });

    it("applies exponential backoff on 429/503 and hard-stops immediately on CAPTCHA or auth redirect", async () => {
      expect(computeBackoffDelayMs(0)).toBe(1000);
      expect(computeBackoffDelayMs(1)).toBe(2000);
      expect(computeBackoffDelayMs(2)).toBe(4000);
      expect(computeBackoffDelayMs(10)).toBe(30000);

      expect(isAuthOrCaptchaStop({ status: 401, url: "https://app.sers.sa/api" }).hardStop).toBe(true);
      expect(
        isAuthOrCaptchaStop({
          status: 200,
          url: "https://noor.moe.gov.sa/Noor/Login.aspx",
        }).hardStop
      ).toBe(true);
      expect(
        isAuthOrCaptchaStop({
          status: 200,
          url: "https://app.sers.sa/api",
          bodyText: "<div class='cf-challenge'>Please verify</div>",
        }).hardStop
      ).toBe(true);

      // Exponential backoff retry on 429 -> 503 -> 200
      const delays: number[] = [];
      let callCount = 0;
      const mockFetch = vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          return { status: 429, ok: false, url: "https://app.sers.sa/api/companion/kpi-sync", headers: new Headers(), text: async () => "rate limited" };
        }
        if (callCount === 2) {
          return { status: 503, ok: false, url: "https://app.sers.sa/api/companion/kpi-sync", headers: new Headers(), text: async () => "unavailable" };
        }
        return { status: 200, ok: true, url: "https://app.sers.sa/api/companion/kpi-sync", headers: new Headers(), text: async () => JSON.stringify({ ok: true }) };
      });

      const retryRes = await companionApiFetch("/api/companion/kpi-sync", {
        method: "POST",
        body: { portal: "noor", metrics: { avg: 92 } },
        apiBaseUrl: "https://app.sers.sa",
        pairingToken: "sers_cmp_test_token_1234567890",
        fetchFn: mockFetch as unknown as typeof fetch,
        waitFn: async (ms: number) => {
          delays.push(ms);
        },
      });
      expect(retryRes.ok).toBe(true);
      expect(callCount).toBe(3);
      expect(delays).toEqual([1000, 2000]);

      // Immediate hard-stop on CAPTCHA (zero retries!)
      const captchaFetch = vi.fn(async () => ({
        status: 200,
        ok: true,
        url: "https://app.sers.sa/api/companion/selector-pack",
        headers: new Headers(),
        text: async () => "<html>cf-challenge captcha</html>",
      }));
      const stopRes = await companionApiFetch("/api/companion/selector-pack", {
        method: "GET",
        apiBaseUrl: "https://app.sers.sa",
        pairingToken: "sers_cmp_test_token_1234567890",
        fetchFn: captchaFetch as unknown as typeof fetch,
        waitFn: async () => {
          throw new Error("Should NEVER retry after CAPTCHA hard-stop");
        },
      });
      expect(stopRes.ok).toBe(false);
      expect(stopRes.hardStopped).toBe(true);
      expect(stopRes.authState).toBe("PAUSED_AUTH_REQUIRED");
      expect(captchaFetch).toHaveBeenCalledTimes(1);

      // Rejects forbidden credential fields locally
      const credRes = await companionApiFetch("/api/companion/kpi-sync", {
        method: "POST",
        body: { portal: "noor", password: "secret" },
        apiBaseUrl: "https://app.sers.sa",
        pairingToken: "sers_cmp_test_token_1234567890",
        fetchFn: captchaFetch as unknown as typeof fetch,
      });
      expect(credRes.ok).toBe(false);
      expect(credRes.error).toBe("FORBIDDEN_CREDENTIAL_FIELD_BLOCKED");
    });
  });

  describe("3. Local Saudi PII Redactor, OffscreenCanvas Masker & Hadori+Faris Joiner", () => {
    it("redacts Western & Arabic-Indic National/Iqama IDs (spaced/dashed/colon), Saudi mobiles, emails, IBANs, and Arabic names", () => {
      const sample = [
        "اسم الطالب: أحمد بن عبدالله العتيبي",
        "ولي الأمر: عبدالله محمد العتيبي",
        "اسم المدرسة: متوسطة الدرعية الأولى",
        "الهوية:1023456789",
        "الإقامة: ٢١٣٤٥٦٧٨٩٠",
        "السجل: 10 9876 5432 و 204-567-8912",
        "الجوال: +966 55 123 4567 و ٠٥٠٩٨٧٦٥٤٣",
        "البريد: student.parent@moe.gov.sa",
        "الآيبان: SA03 8000 0000 6080 1016 7519",
      ].join("\n");

      const cleaned = redactSaudiPiiText(sample);
      expect(cleaned).not.toContain("1023456789");
      expect(cleaned).not.toContain("٢١٣٤٥٦٧٨٩٠");
      expect(cleaned).not.toContain("10 9876 5432");
      expect(cleaned).not.toContain("204-567-8912");
      expect(cleaned).not.toContain("55 123 4567");
      expect(cleaned).not.toContain("٠٥٠٩٨٧٦٥٤٣");
      expect(cleaned).not.toContain("student.parent@moe.gov.sa");
      expect(cleaned).not.toContain("SA03 8000 0000 6080 1016 7519");
      expect(cleaned).not.toContain("أحمد بن عبدالله العتيبي");
      expect(cleaned).not.toContain("عبدالله محمد العتيبي");
      expect(cleaned).not.toContain("متوسطة الدرعية الأولى");

      expect(cleaned).toContain("[REDACTED_ID]");
      expect(cleaned).toContain("[REDACTED_PHONE]");
      expect(cleaned).toContain("[REDACTED_EMAIL]");
      expect(cleaned).toContain("[REDACTED_IBAN]");
      expect(cleaned).toContain("[REDACTED_NAME]");
      expect(cleaned).toContain("[REDACTED_SCHOOL]");
    });

    it("normalizes Arabic personal names for local fuzzy matching", () => {
      expect(normalizeArabicNameForMatch("أَحْمَدُ بن إِبْرَاهِيمَ العُتَيْبِيّ")).toBe(
        "احمد ابراهيم العتيبي"
      );
      expect(normalizeArabicNameForMatch("آمنة بنت سارة المالكى")).toBe(
        "امنه ساره المالكي"
      );
    });

    it("detects PII text nodes and applies irreversible solid & pixelated redaction boxes on pixel buffers", async () => {
      const boxes = detectPiiTextNodes([
        { text: "نسبة الحضور 96%", x: 5, y: 5, width: 80, height: 16 },
        { text: "الهوية: 1023456789", x: 10, y: 10, width: 12, height: 10 },
        { text: "طالب", x: 2, y: 2, width: 6, height: 6, fieldType: "student_name" },
      ]);

      expect(boxes).toHaveLength(2);
      expect(boxes[0].matchedTypes).toContain("saudi_national_id");
      expect(boxes[1].matchedTypes).toContain("student_name");

      // Build a 32x32 bright white RGBA test image (255, 255, 255, 255)
      const width = 32;
      const height = 32;
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = 250;
        pixels[i + 1] = 240;
        pixels[i + 2] = 230;
        pixels[i + 3] = 255;
      }

      const solidRes = await redactImageWithOffscreenCanvas(
        { width, height, data: pixels },
        [{ x: 8, y: 8, width: 8, height: 8 }],
        "solid"
      );

      expect(solidRes.irreversible).toBe(true);
      expect(solidRes.redactedBoxCount).toBe(1);
      expect(solidRes.data).toBeDefined();

      // Pixel inside redacted box (10, 10) must be irreversibly overwritten to #0F172A (15, 23, 42, 255)
      const insideIdx = (10 * width + 10) * 4;
      expect(Array.from(solidRes.data!.subarray(insideIdx, insideIdx + 4))).toEqual([
        15, 23, 42, 255,
      ]);

      // Pixel outside box (1, 1) must stay untouched
      const outsideIdx = (1 * width + 1) * 4;
      expect(Array.from(solidRes.data!.subarray(outsideIdx, outsideIdx + 4))).toEqual([
        250, 240, 230, 255,
      ]);

      // Pixelate mode test: checkerboard pattern inside box becomes uniform averaged color
      const checker = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const idx = (y * width + x) * 4;
          const val = (x + y) % 2 === 0 ? 200 : 100;
          checker[idx] = val;
          checker[idx + 1] = val;
          checker[idx + 2] = val;
          checker[idx + 3] = 255;
        }
      }
      const pixRes = await redactImageWithOffscreenCanvas(
        { width, height, data: checker },
        [{ x: 0, y: 0, width: 8, height: 8 }],
        "pixelate"
      );
      expect(pixRes.mode).toBe("pixelate");
      // Every pixel in the 8x8 block should equal the average (150)
      expect(pixRes.data![0]).toBe(150);
      expect(pixRes.data![4]).toBe(150);
    });

    it("joins Hadori attendance with Faris approved permissions locally by National ID and strips ALL raw National IDs", () => {
      const hadoriRows = [
        { nationalId: "1023456789", status: "late", lateMinutes: 45, periodCount: 2 },
        { nationalId: "١٠٩٨٧٦٥٤٣٢", status: "absent", periodCount: 5 },
        { nationalId: "2045678912", status: "absent", periodCount: 4 },
        { nationalId: "1055555555", status: "late", checkInTime: "07:25", expectedStartTime: "07:00", periodCount: 1 },
      ];
      const farisRows = [
        // Approved 30-min permission -> net lateness drops from 45 to 15 min
        { nationalId: "1023456789", approved: true, permissionMinutes: 30, permissionType: "استئذان" },
        // Approved full-day leave -> absence becomes excused
        { nationalId: "1098765432", approved: true, permissionType: "إجازة" },
        // Unapproved request -> ignored!
        { nationalId: "2045678912", approved: false, permissionType: "full_day" },
        // Approved 30-min permission -> net lateness drops from 25 to 0 -> excused
        { nationalId: "1055555555", approved: true, permissionMinutes: 30, permissionType: "partial" },
      ];

      const joined = joinHadoriWithFarisByNationalId(hadoriRows, farisRows);
      expect(joined.summary.rawNationalIdsStripped).toBe(true);
      expect(joined.summary.totalStaff).toBe(4);
      expect(joined.summary.absentCount).toBe(1); // 2045678912 only
      expect(joined.summary.lateCount).toBe(1); // 1023456789 with 15 min net
      expect(joined.summary.excusedCount).toBe(2); // 1098765432 & 1055555555
      expect(joined.summary.approvedPermissionsCount).toBe(3);
      expect(joined.summary.totalNetLateMinutes).toBe(15);
      expect(joined.summary.waitingSlotsSuggested).toBe(9); // 5 (full-day excused still absent from class) + 4 (unexcused absent)

      // Masked staff refs only
      expect(joined.records.map((r) => r.staffRef)).toEqual([
        "STF-001",
        "STF-002",
        "STF-003",
        "STF-004",
      ]);

      // CRITICAL: ZERO raw 10-digit National IDs anywhere in serialized payload
      const serialized = JSON.stringify(joined);
      expect(serialized).not.toMatch(/[12]\d{9}/);
      expect(serialized).not.toContain("1023456789");
      expect(serialized).not.toContain("1098765432");
      expect(serialized).not.toContain("2045678912");
      expect(serialized).not.toContain("1055555555");
    });

    it("REGRESSION (Blocker #1): scales HiDPI autoBoxes (viewport 1440x900 -> 2880x1800) and manualBoxes (canvas 960x600 -> 2880x1800) accurately for preview & OffscreenCanvas", async () => {
      const viewport = { dpr: 2, viewportWidth: 1440, viewportHeight: 900 };
      const bitmap = { width: 2880, height: 1800 };
      const preview = { width: 960, height: 600 };

      // Auto-detected box in CSS viewport coordinates (1440x900)
      const autoBoxCss = [{ x: 120, y: 90, width: 180, height: 30, reason: "saudi_national_id" }];
      // Manual box drawn on Side Panel preview canvas (960x600)
      const manualBoxPreview = [{ x: 300, y: 200, width: 100, height: 40, reason: "manual_educator_box" }];

      // 1. Scale autoBox to full HiDPI bitmap pixels (scale = 2x)
      const scaledAutoBitmap = scaleViewportBoxesToBitmap(autoBoxCss, viewport, bitmap);
      expect(scaledAutoBitmap).toEqual([
        { x: 240, y: 180, width: 360, height: 60, reason: "saudi_national_id" },
      ]);

      // 2. Scale manualBox from 960x600 preview canvas to 2880x1800 full bitmap (scale = 3x)
      const scaledManualBitmap = scalePreviewBoxesToBitmap(manualBoxPreview, preview, bitmap);
      expect(scaledManualBitmap).toEqual([
        { x: 900, y: 600, width: 300, height: 120, reason: "manual_educator_box" },
      ]);

      // 3. Scale autoBox from 1440x900 viewport to 960x600 preview canvas (scale = 2/3)
      const scaledAutoPreview = scaleViewportBoxesToPreview(autoBoxCss, viewport, preview, bitmap);
      expect(scaledAutoPreview).toEqual([
        { x: 80, y: 60, width: 120, height: 20, reason: "saudi_national_id" },
      ]);

      // 4. Verify BRIDGE_COLLECT_PII_BOXES in portal-bridge.js returns dpr, viewportWidth, viewportHeight
      const bridgeSrc = fs.readFileSync(
        path.join(EXT_DIR, "content", "portal-bridge.js"),
        "utf8"
      );
      expect(bridgeSrc).toContain("viewportWidth");
      expect(bridgeSrc).toContain("viewportHeight");
      expect(bridgeSrc).toContain("devicePixelRatio");

      // 5. End-to-end pixel redaction verification on a scaled 60x40 HiDPI buffer (viewport 30x20, preview 15x10)
      const hiResW = 60;
      const hiResH = 40;
      const buf = new Uint8ClampedArray(hiResW * hiResH * 4).fill(255);
      const miniAuto = scaleViewportBoxesToBitmap(
        [{ x: 10, y: 5, width: 5, height: 4 }],
        { dpr: 2, viewportWidth: 30, viewportHeight: 20 },
        { width: hiResW, height: hiResH }
      );
      const miniManual = scalePreviewBoxesToBitmap(
        [{ x: 10, y: 5, width: 2, height: 2 }],
        { width: 15, height: 10 },
        { width: hiResW, height: hiResH }
      );
      const redacted = await redactImageWithOffscreenCanvas(
        { width: hiResW, height: hiResH, data: buf },
        [...miniAuto, ...miniManual],
        "solid"
      );
      // Auto box scaled to (20..30, 10..18)
      const autoPixelIdx = (12 * hiResW + 22) * 4;
      expect(Array.from(redacted.data!.subarray(autoPixelIdx, autoPixelIdx + 4))).toEqual([
        15, 23, 42, 255,
      ]);
      // Manual box scaled 4x to (40..48, 20..28)
      const manualPixelIdx = (22 * hiResW + 42) * 4;
      expect(Array.from(redacted.data!.subarray(manualPixelIdx, manualPixelIdx + 4))).toEqual([
        15, 23, 42, 255,
      ]);
      // Original unscaled coords (10, 5) MUST remain white (unredacted!)
      const unscaledIdx = (5 * hiResW + 10) * 4;
      expect(Array.from(redacted.data!.subarray(unscaledIdx, unscaledIdx + 4))).toEqual([
        255, 255, 255, 255,
      ]);
    });

    it("REGRESSION (Blocker #4): SUBMIT_HADORI_SYNC excludes present staff from maskedStaffRefs instead of misclassifying them as late", () => {
      const { body, joinedSummary } = buildHadoriSyncRequestBody({
        hadoriRows: [
          { nationalId: "1010000001", status: "present", lateMinutes: 0 },
          { nationalId: "1010000002", status: "present" },
          { nationalId: "1010000003", status: "late", lateMinutes: 25, periodCount: 1 },
          { nationalId: "1010000004", status: "absent", periodCount: 4 },
          { nationalId: "1010000005", status: "absent", periodCount: 3 },
        ],
        farisRows: [
          { nationalId: "1010000005", approved: true, permissionType: "full_day" },
        ],
        dateIso: "2026-12-29",
      });

      expect(joinedSummary.totalStaff).toBe(5);
      expect(body.absentCount).toBe(1);
      expect(body.lateCount).toBe(1);
      expect(body.approvedPermissionsCount).toBe(1);

      // Only the 3 non-present staff (late, absent, excused_permission) appear in maskedStaffRefs!
      expect(body.maskedStaffRefs).toHaveLength(3);
      expect(body.maskedStaffRefs).toEqual([
        { staffRef: "STF-003", status: "late", lateMinutes: 25 },
        { staffRef: "STF-004", status: "absent", lateMinutes: 0 },
        { staffRef: "STF-005", status: "excused_permission", lateMinutes: 0 },
      ]);

      // Zero present staff misclassified as late with 0 minutes
      expect(body.maskedStaffRefs.some((r: { status: string; lateMinutes: number }) => r.status === "late" && r.lateMinutes === 0)).toBe(false);
      // Zero raw National IDs in request body
      expect(JSON.stringify(body)).not.toMatch(/[12]\d{9}/);
    });
  });

  describe("4. Portal Bridge Canary Circuit Breaker, Batching & Never-Auto-Click-Save Safety", () => {
    it("passes Pre-Flight DOM Canary when 3 semantic anchor tiers match and trips circuit breaker with calm Track-1 Arabic fallback when score < 1.0", () => {
      const healthyDoc = {
        selectors: ["[role='table']", "table.GridView"],
        bodyText: "نظام نور - كشف الدرجات - رقم الهوية - اسم الطالب",
      };

      const passRes = portalBridge.probePageSchema("noor", DEFAULT_SIGNED_SELECTOR_PACK, healthyDoc);
      expect(passRes.ok).toBe(true);
      expect(passRes.score).toBe(1);
      expect(passRes.circuitBreakerTripped).toBe(false);
      expect(passRes.fallbackNoticeAr).toBeNull();

      // Layout changed: structural CSS disappeared -> score = 2/3 < 1.0 -> circuit breaker trips!
      const brokenDoc = {
        selectors: ["[role='table']"],
        bodyText: "نظام نور - رقم الهوية",
      };
      const failRes = portalBridge.probePageSchema("noor", DEFAULT_SELECTOR_PACK, brokenDoc);
      expect(failRes.ok).toBe(false);
      expect(failRes.score).toBeLessThan(1.0);
      expect(failRes.circuitBreakerTripped).toBe(true);
      expect(failRes.zeroPartialWrites).toBe(true);
      expect(failRes.fallbackNoticeAr).toContain("تغيّر تخطيط هذه الصفحة");
      expect(failRes.fallbackNoticeAr).toContain("Excel");
    });

    it("transitions to PAUSED_AUTH_REQUIRED on session expiry / Nafath / Microsoft SSO redirects", () => {
      expect(
        portalBridge.detectAuthSessionState("https://noor.moe.gov.sa/Noor/Login.aspx").state
      ).toBe("PAUSED_AUTH_REQUIRED");
      expect(
        portalBridge.detectAuthSessionState("https://login.microsoftonline.com/common/oauth2").state
      ).toBe("PAUSED_AUTH_REQUIRED");
      expect(
        portalBridge.detectAuthSessionState("https://iam.gov.sa/authservice").state
      ).toBe("PAUSED_AUTH_REQUIRED");
      expect(
        portalBridge.detectAuthSessionState("https://noor.moe.gov.sa/Noor/Grades.aspx", "كشف الدرجات").state
      ).toBe("ACTIVE_SESSION");
    });

    it("processes DOM updates in non-blocking chunks of 20 nodes and calls scheduler.yield()", async () => {
      const yieldSpy = vi.fn().mockResolvedValue(undefined);
      const prevScheduler = (globalThis as Record<string, unknown>).scheduler;
      (globalThis as Record<string, unknown>).scheduler = { yield: yieldSpy };

      try {
        const items = Array.from({ length: 45 }, (_, i) => i);
        const visited: number[] = [];
        const res = await portalBridge.processDomNodesInBatches(items, (n) => visited.push(n), 20);
        expect(res.processed).toBe(45);
        expect(res.batches).toBe(3); // 20 + 20 + 5
        expect(visited).toHaveLength(45);
        expect(yieldSpy).toHaveBeenCalledTimes(3);
      } finally {
        if (prevScheduler === undefined) {
          delete (globalThis as Record<string, unknown>).scheduler;
        } else {
          (globalThis as Record<string, unknown>).scheduler = prevScheduler;
        }
      }
    });

    it("HARD SAFETY INVARIANT: blocks clicking ALL Save / Submit / Approve / Final Confirm buttons", () => {
      const forbiddenControls: Array<Record<string, unknown>> = [
        { tagName: "BUTTON", type: "submit", textContent: "التالي" },
        { tagName: "INPUT", type: "submit", value: "OK" },
        { tagName: "INPUT", type: "button", value: "حفظ" },
        { tagName: "BUTTON", type: "button", textContent: "حفظ الدرجات" },
        { tagName: "BUTTON", type: "button", textContent: "اعتماد النتيجة" },
        { tagName: "BUTTON", type: "button", textContent: "إرسال الكشف" },
        { tagName: "A", textContent: "ترحيل الدرجات" },
        { tagName: "BUTTON", type: "button", textContent: "تأكيد نهائي" },
        { tagName: "BUTTON", type: "button", ariaLabel: "Save Grades" },
      ];

      for (const control of forbiddenControls) {
        expect(portalBridge.isForbiddenSaveOrSubmitElement(control)).toBe(true);
        expect(() => portalBridge.assertNeverClickSubmitButton(control)).toThrow(
          /SAFETY_VIOLATION_NEVER_CLICK_SAVE/
        );
      }

      // Regular score input MUST be allowed
      const scoreInput = { tagName: "INPUT", type: "number", id: "txtMark_1", value: "" };
      expect(portalBridge.isForbiddenSaveOrSubmitElement(scoreInput)).toBe(false);
      expect(portalBridge.assertNeverClickSubmitButton(scoreInput)).toEqual({
        allowed: true,
        neverAutoClickSave: true,
      });
    });

    it("matches strictly by 10-digit National ID (never row index), preserves blank cells (SKIP_EMPTY), validates max score, and highlights #ECFDF5", async () => {
      const makeInput = (id: string, max: string) => ({
        tagName: "INPUT",
        type: "number",
        id,
        max,
        value: "",
        style: {} as Record<string, string>,
        attrs: {} as Record<string, string>,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
      });

      const elStudentB = makeInput("score-B", "20");
      const elStudentA = makeInput("score-A", "20");
      const elBlankStudent = makeInput("score-Blank", "20");
      const elMaxMismatch = makeInput("score-Mismatch", "10");
      const elUnmatched = makeInput("score-Unmatched", "20");

      const sourceRecords = [
        { nationalId: "1011111111", score: 19 }, // Student A
        { nationalId: "1022222222", score: 15 }, // Student B
        { nationalId: "1033333333", score: "" }, // Blank -> SKIP_EMPTY (NEVER 0!)
        { nationalId: "1044444444", score: 18 }, // Max mismatch (target max=10 vs expected 20)
      ];

      // Intentionally reversed/shuffled row order vs sourceRecords to prove National-ID-only matching!
      const targetRows = [
        { nationalId: "1022222222", element: elStudentB, fieldId: "score-B", maxScore: 20 },
        { nationalId: "1011111111", element: elStudentA, fieldId: "score-A", maxScore: 20 },
        { nationalId: "1033333333", element: elBlankStudent, fieldId: "score-Blank", maxScore: 20 },
        { nationalId: "1044444444", element: elMaxMismatch, fieldId: "score-Mismatch", maxScore: 10 },
        { nationalId: "1099999999", element: elUnmatched, fieldId: "score-Unmatched", maxScore: 20 },
      ];

      const plan = portalBridge.planAssistedPrefill(sourceRecords, targetRows, {
        expectedColumnMax: 20,
        humanConfirmed: true,
      });

      expect(plan.summary.matchedCount).toBe(2);
      expect(plan.summary.unmatchedCount).toBe(1);
      expect(plan.summary.blankCellsSkipped).toBe(1);
      expect(plan.summary.maxScoreMismatches).toBe(1);
      expect(plan.summary.neverAutoClickSave).toBe(true);
      expect(plan.summary.clickedSubmitCount).toBe(0);

      // Must refuse if humanConfirmed is false
      await expect(
        portalBridge.applyAssistedPrefillPlan(plan, { humanConfirmed: false })
      ).rejects.toThrow(/HUMAN_CONFIRMATION_REQUIRED/);

      const applied = await portalBridge.applyAssistedPrefillPlan(plan, {
        humanConfirmed: true,
      });

      expect(applied.ok).toBe(true);
      expect(applied.filledCount).toBe(2);
      expect(applied.neverAutoClickSave).toBe(true);
      expect(applied.clickedSubmitCount).toBe(0);

      // Matched by National ID, NOT row position!
      expect(elStudentA.value).toBe("19");
      expect(elStudentB.value).toBe("15");
      expect(elStudentA.style.backgroundColor).toBe("#ECFDF5");
      expect(elStudentB.style.backgroundColor).toBe("#ECFDF5");

      // Blank cell preserved (NEVER wrote "0"!)
      expect(elBlankStudent.value).toBe("");
      // Max mismatch & unmatched rows untouched
      expect(elMaxMismatch.value).toBe("");
      expect(elUnmatched.value).toBe("");
    });
  });

  describe("5. Chrome Web Store Docs & Clean ZIP Packager", () => {
    it("documents every permission in CHROMEWEBSTORE.md without implementation jargon in store copy and includes SDAIA PDPL PRIVACY_POLICY.md", () => {
      const cwsDoc = fs.readFileSync(path.join(EXT_DIR, "CHROMEWEBSTORE.md"), "utf8");
      const privacyDoc = fs.readFileSync(path.join(EXT_DIR, "PRIVACY_POLICY.md"), "utf8");

      // Extract user-facing Store Listing section (between "## Store Listing" and "## Graphics & Assets")
      const listingStart = cwsDoc.indexOf("## Store Listing");
      const listingEnd = cwsDoc.indexOf("## Graphics & Assets");
      const storeListingCopy = cwsDoc.slice(listingStart, listingEnd);

      expect(storeListingCopy).not.toMatch(/MutationObserver/i);
      expect(storeListingCopy).not.toMatch(/service worker/i);
      expect(storeListingCopy).not.toMatch(/Shadow DOM/i);
      expect(storeListingCopy).not.toMatch(/declarativeNetRequest/i);
      expect(storeListingCopy).not.toMatch(/OffscreenCanvas/i);
      expect(storeListingCopy).not.toMatch(/chrome\.storage/i);

      // Every permission & host_permission must be justified
      for (const perm of [
        "`sidePanel`",
        "`tabs`",
        "`scripting`",
        "`storage`",
        "`alarms`",
        "`downloads`",
        ...COMPANION_ALLOWED_HOST_PERMISSIONS.map((h) => `\`${h}\``),
      ]) {
        expect(cwsDoc).toContain(perm);
      }

      // Privacy Policy aligns with SDAIA PDPL & CWS
      expect(privacyDoc).toContain("PDPL");
      expect(privacyDoc).toContain("chrome.storage.sync");
      expect(privacyDoc).toContain("STF-001");
      expect(privacyDoc).toContain("privacy@sers.sa");
    });

    it("validates via CLI --verify-only and produces a clean ZIP excluding dev/store docs", async () => {
      const cliOut = execFileSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts", "package-companion-ext.mjs"), "--verify-only"],
        { encoding: "utf8" }
      );
      expect(cliOut).toContain("VERIFY OK");
      expect(cliOut).toContain("16=16x16");
      expect(cliOut).toContain("48=48x48");
      expect(cliOut).toContain("128=128x128");

      const tmpZip = path.join(os.tmpdir(), `sers-companion-test-${Date.now()}.zip`);
      try {
        const pkgRes = await packageCompanionExtension({ outFile: tmpZip });
        expect(pkgRes.ok).toBe(true);
        expect(pkgRes.zipBytes).toBeGreaterThan(1000);

        const zip = await JSZip.loadAsync(fs.readFileSync(tmpZip));
        const entries = Object.keys(zip.files);
        expect(entries).toContain("manifest.json");
        expect(entries).toContain("icons/icon-16.png");
        expect(entries).toContain("icons/icon-48.png");
        expect(entries).toContain("icons/icon-128.png");
        expect(entries).toContain("background/service-worker.js");
        expect(entries).toContain("lib/pii-redactor.js");
        expect(entries).toContain("content/portal-bridge.js");
        expect(entries).toContain("sidepanel/index.html");
        expect(entries).toContain("sidepanel/sidepanel.css");
        expect(entries).toContain("sidepanel/sidepanel.js");

        // Excluded files must NEVER be packaged
        expect(entries).not.toContain("CHROMEWEBSTORE.md");
        expect(entries).not.toContain("PRIVACY_POLICY.md");
        expect(entries.some((e) => e.startsWith(".git/") || e.startsWith("node_modules/"))).toBe(
          false
        );
      } finally {
        if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
      }
    });
  });
});

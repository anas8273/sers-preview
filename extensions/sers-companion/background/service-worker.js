/**
 * SERS Companion — Manifest V3 Background Service Worker (ESM)
 *
 * Strict MV3 & Security Compliance:
 * - Zero mutable top-level state (only immutable `const` definitions; all state persisted in local or session storage).
 * - Opens Side Panel via `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` in `chrome.runtime.onInstalled`.
 * - Periodic work strictly via `chrome.alarms` (`selector-pack-refresh` every 360 min; `cache-cleanup` every 30 min).
 * - Synchronous `chrome.permissions.request({ permissions: ["downloads"] })` BEFORE any `await` on `REQUEST_DOWNLOADS_PERMISSION` to preserve user gesture.
 * - Pure `async/await` everywhere, `return true` for async `onMessage` handlers.
 * - Uses `chrome.tabs.query` for active tab lookup.
 * - Exponential backoff on 429/503 and immediate hard-stop on CAPTCHA / auth redirect.
 */

import {
  detectSaudiPiiTypes,
  joinHadoriWithFarisByNationalId,
} from "../lib/pii-redactor.js";

export const EXTENSION_VERSION = "1.5.0";
export const DEFAULT_API_BASE_URL = "https://app.sers.sa";

export const ALARM_NAMES = Object.freeze({
  SELECTOR_PACK_REFRESH: "selector-pack-refresh",
  CACHE_CLEANUP: "cache-cleanup",
  COMPANION_RETRY: "companion-retry",
});

export const STORAGE_KEYS = Object.freeze({
  API_BASE_URL: "sers_api_base_url",
  PAIRING_TOKEN: "sers_pairing_token",
  SELECTOR_PACK: "sers_selector_pack",
  SELECTOR_PACK_SIG: "sers_selector_pack_sig",
  CHECKPOINTS: "sers_checkpoints",
  DOWNLOADS_GRANTED: "sers_downloads_granted",
  SESSION_AUTH_STATE: "sers_session_auth_state",
  SESSION_PENDING_RETRY: "sers_session_pending_retry",
  SESSION_CAPTURE_DRAFT: "sers_session_capture_draft",
});

export const ALLOWED_PORTAL_HOSTS = Object.freeze({
  "schools.madrasati.sa": "madrasati",
  "noor.moe.gov.sa": "noor",
  "hather-ui.moe.gov.sa": "hadori",
  "sshr.moe.gov.sa": "faris",
});

export const FORBIDDEN_CREDENTIAL_KEY_SET = Object.freeze(
  new Set([
    "password",
    "passwd",
    "otp",
    "cookie",
    "cookies",
    "sessioncookie",
    "authorization",
    "nafathcode",
    "access_token",
    "refresh_token",
  ])
);

export const DEFAULT_SELECTOR_PACK = Object.freeze({
  version: "2026.12.1",
  canaryThreshold: 1.0,
  executableCodeAllowed: false,
  neverAutoClickSave: true,
  updatedAtIso: "2026-12-29T00:00:00Z",
  portals: {
    noor: {
      portal: "noor",
      hostPattern: "https://noor.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: ["/Login.aspx", "iam.gov.sa", "login.microsoftonline.com"],
      forbiddenSubmitLabelsAr: ["حفظ", "اعتماد", "إرسال", "ترحيل", "تأكيد نهائي"],
      anchors: {
        tier1SemanticAria: ["[role='table']", "[aria-label*='الدرجات']", "[aria-label*='نور']"],
        tier2ArabicLabelText: ["رقم الهوية", "السجل المدني", "اسم الطالب", "الدرجة", "المادة"],
        tier3StructuralCss: ["table.GridView", "table[id*='gv']", "input[id*='txtMark']"],
      },
      piiLabelAnchorsAr: ["رقم الهوية", "السجل المدني", "اسم الطالب", "رقم الجوال", "ولي الأمر"],
    },
    madrasati: {
      portal: "madrasati",
      hostPattern: "https://schools.madrasati.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: ["login.microsoftonline.com", "/Account/Login", "iam.gov.sa"],
      forbiddenSubmitLabelsAr: ["حفظ", "اعتماد", "إرسال", "ترحيل", "تأكيد نهائي"],
      anchors: {
        tier1SemanticAria: ["[role='main']", "[aria-label*='التقارير']", "[aria-label*='الإحصائيات']"],
        tier2ArabicLabelText: ["التقرير الإحصائي", "نسبة الإنجاز", "الدروس الافتراضية", "الواجبات", "رقم الهوية"],
        tier3StructuralCss: [".dashboard-kpi-card", "table.madrasati-report", "[data-report-summary]"],
      },
      piiLabelAnchorsAr: ["رقم الهوية", "السجل المدني", "اسم الطالب", "البريد الإلكتروني"],
    },
    hadori: {
      portal: "hadori",
      hostPattern: "https://hather-ui.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: ["iam.gov.sa", "login.microsoftonline.com", "/login"],
      forbiddenSubmitLabelsAr: ["حفظ", "اعتماد", "إرسال", "ترحيل", "تأكيد نهائي"],
      anchors: {
        tier1SemanticAria: ["[role='table']", "[aria-label*='الحضور']", "[aria-label*='حضوري']"],
        tier2ArabicLabelText: ["رقم الهوية", "السجل المدني", "الحضور والانصراف", "التأخر", "الغياب"],
        tier3StructuralCss: ["table[data-hadori-attendance]", ".attendance-grid", ".hadori-summary-bar"],
      },
      piiLabelAnchorsAr: ["رقم الهوية", "السجل المدني", "اسم الموظف", "رقم الجوال"],
    },
    faris: {
      portal: "faris",
      hostPattern: "https://sshr.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: ["iam.gov.sa", "/OA_HTML/AppsLocalLogin.jsp", "login.microsoftonline.com"],
      forbiddenSubmitLabelsAr: ["حفظ", "اعتماد", "إرسال", "ترحيل", "تأكيد نهائي"],
      anchors: {
        tier1SemanticAria: ["[role='table']", "[aria-label*='الاستئذان']", "[aria-label*='الإجازات']"],
        tier2ArabicLabelText: ["السجل المدني", "رقم الهوية", "الاستئذانات", "الإجازات المعتمدة", "حالة الطلب"],
        tier3StructuralCss: ["table.x1h", "table[id*='LeaveTbl']", ".faris-permissions-table"],
      },
      piiLabelAnchorsAr: ["السجل المدني", "رقم الهوية", "اسم الموظف", "الآيبان"],
    },
  },
});

const AUTH_OR_CAPTCHA_MARKERS = Object.freeze([
  "/login.aspx",
  "login.microsoftonline.com",
  "iam.gov.sa",
  "cf-challenge",
  "hcaptcha",
  "recaptcha",
  "captcha",
]);

/**
 * Computes capped exponential backoff delay in milliseconds (attempt 0 -> 1s, 1 -> 2s, 2 -> 4s, ...).
 * @param {number} attempt
 * @param {number} [baseMs=1000]
 * @param {number} [maxMs=30000]
 * @returns {number}
 */
export function computeBackoffDelayMs(attempt, baseMs = 1000, maxMs = 30000) {
  const safeAttempt = Math.max(0, Math.floor(Number(attempt) || 0));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
}

/**
 * Checks whether an HTTP response indicates a CAPTCHA gate or authentication redirect requiring immediate hard-stop.
 * @param {{ status?: number, url?: string, redirected?: boolean, bodyText?: string }} responseInfo
 * @returns {{ hardStop: boolean, reason: string | null }}
 */
export function isAuthOrCaptchaStop(responseInfo) {
  const status = Number(responseInfo?.status ?? 0);
  const urlLower = String(responseInfo?.url ?? "").toLowerCase();
  const bodyLower = String(responseInfo?.bodyText ?? "").toLowerCase();

  if (status === 401 || status === 403) {
    return { hardStop: true, reason: `http_auth_status_${status}` };
  }

  for (const marker of AUTH_OR_CAPTCHA_MARKERS) {
    if (urlLower.includes(marker)) {
      return { hardStop: true, reason: `redirect_or_url_marker:${marker}` };
    }
    if (bodyLower.includes(marker)) {
      return { hardStop: true, reason: `captcha_or_auth_body_marker:${marker}` };
    }
  }

  return { hardStop: false, reason: null };
}

/**
 * Recursively checks an object for forbidden credential keys before sending anything over the network.
 * @param {unknown} obj
 * @param {number} [depth=0]
 * @returns {boolean}
 */
export function hasForbiddenCredentialField(obj, depth = 0) {
  if (depth > 10 || obj === null || typeof obj !== "object") return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasForbiddenCredentialField(item, depth + 1));
  }
  for (const [key, value] of Object.entries(obj)) {
    const normalized = key.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (
      FORBIDDEN_CREDENTIAL_KEY_SET.has(key.trim().toLowerCase()) ||
      FORBIDDEN_CREDENTIAL_KEY_SET.has(normalized)
    ) {
      return true;
    }
    if (hasForbiddenCredentialField(value, depth + 1)) return true;
  }
  return false;
}

/**
 * Validates that an API base URL targets `https://*.sers.sa` (or `https://sers.sa`).
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeSersApiBaseUrl(rawUrl) {
  const candidate = String(rawUrl || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, "");
  const parsed = new URL(candidate);
  const host = parsed.hostname.toLowerCase();
  const isAllowedSersHost =
    parsed.protocol === "https:" && (host === "sers.sa" || host.endsWith(".sers.sa"));

  if (!isAllowedSersHost) {
    throw new Error("INVALID_SERS_HOST: Only https://*.sers.sa endpoints are permitted");
  }
  return `${parsed.protocol}//${parsed.host}`;
}

/**
 * Generates an idempotency key without mutating top-level state.
 * @param {string} prefix
 * @returns {string}
 */
export function createIdempotencyKey(prefix) {
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `cmp_${prefix}_${randomPart}`;
}

/**
 * Clean `/api/companion/*` HTTP client with:
 * - Bearer pairing token injection
 * - Immediate hard-stop on CAPTCHA / auth redirect (zero retries!)
 * - Exponential backoff on 429 / 503 (via injected waitFn in tests or chrome.alarms in SW)
 *
 * @param {string} endpointPath
 * @param {{
 *   method?: "GET" | "POST",
 *   body?: object,
 *   apiBaseUrl?: string,
 *   pairingToken?: string,
 *   maxRetries?: number,
 *   fetchFn?: typeof fetch,
 *   waitFn?: (ms: number) => Promise<void> | null,
 *   scheduleAlarmRetry?: (delayMs: number, meta: object) => Promise<void>
 * }} options
 */
export async function companionApiFetch(endpointPath, options = {}) {
  const method = options.method ?? "GET";
  const body = options.body;

  if (body && hasForbiddenCredentialField(body)) {
    return {
      ok: false,
      status: 400,
      error: "FORBIDDEN_CREDENTIAL_FIELD_BLOCKED",
    };
  }

  const baseUrl = normalizeSersApiBaseUrl(options.apiBaseUrl ?? DEFAULT_API_BASE_URL);
  const token = String(options.pairingToken ?? "").trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "PAIRING_TOKEN_MISSING",
      authState: "PAUSED_AUTH_REQUIRED",
    };
  }

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  const maxRetries = Math.max(0, Math.min(4, Number(options.maxRetries ?? 3)));
  const url = `${baseUrl}${endpointPath}`;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Sers-Companion-Version": EXTENSION_VERSION,
      },
      body: method === "POST" && body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "follow",
    });

    const rawText = await response.text();
    const stopCheck = isAuthOrCaptchaStop({
      status: response.status,
      url: response.url || url,
      redirected: response.redirected,
      bodyText: rawText,
    });

    if (stopCheck.hardStop) {
      return {
        ok: false,
        status: response.status,
        hardStopped: true,
        authState: "PAUSED_AUTH_REQUIRED",
        reason: stopCheck.reason,
      };
    }

    if (response.status === 429 || response.status === 503) {
      const retryAfterHeader = response.headers?.get?.("Retry-After");
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs = Number.isFinite(retryAfterSeconds)
        ? Math.min(60000, Math.max(500, retryAfterSeconds * 1000))
        : computeBackoffDelayMs(attempt);

      if (attempt < maxRetries && typeof options.waitFn === "function") {
        await options.waitFn(delayMs);
        continue;
      }

      if (typeof options.scheduleAlarmRetry === "function") {
        await options.scheduleAlarmRetry(delayMs, {
          endpointPath,
          method,
          body,
          attempt: attempt + 1,
        });
      }

      return {
        ok: false,
        status: response.status,
        retryScheduled: true,
        retryAfterMs: delayMs,
        attempt: attempt + 1,
      };
    }

    let parsedData = null;
    try {
      parsedData = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsedData = { rawText };
    }

    return {
      ok: response.ok,
      status: response.status,
      data: parsedData,
    };
  }

  return { ok: false, status: 503, error: "MAX_RETRIES_EXCEEDED" };
}

/**
 * Reads stored pairing config strictly from device-local storage.
 */
async function readPairingConfig() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.API_BASE_URL,
    STORAGE_KEYS.PAIRING_TOKEN,
    STORAGE_KEYS.SELECTOR_PACK,
    STORAGE_KEYS.SELECTOR_PACK_SIG,
    STORAGE_KEYS.DOWNLOADS_GRANTED,
    STORAGE_KEYS.CHECKPOINTS,
  ]);
  return {
    apiBaseUrl: stored[STORAGE_KEYS.API_BASE_URL] || DEFAULT_API_BASE_URL,
    pairingToken: stored[STORAGE_KEYS.PAIRING_TOKEN] || "",
    selectorPack: stored[STORAGE_KEYS.SELECTOR_PACK] || DEFAULT_SELECTOR_PACK,
    selectorPackSig: stored[STORAGE_KEYS.SELECTOR_PACK_SIG] || "",
    downloadsGranted: Boolean(stored[STORAGE_KEYS.DOWNLOADS_GRANTED]),
    checkpoints: stored[STORAGE_KEYS.CHECKPOINTS] || {},
  };
}

/**
 * Persists retry metadata in chrome.storage.session and creates a chrome.alarms retry timer.
 */
async function scheduleSwAlarmRetry(delayMs, meta) {
  await chrome.storage.session.set({
    [STORAGE_KEYS.SESSION_PENDING_RETRY]: {
      ...meta,
      scheduledAtIso: new Date().toISOString(),
    },
  });
  const delayInMinutes = Math.max(0.5, delayMs / 60000);
  await chrome.alarms.create(ALARM_NAMES.COMPANION_RETRY, { delayInMinutes });
}

/**
 * Refreshes the declarative JSON selector pack from GET /api/companion/selector-pack.
 */
async function refreshSelectorPack() {
  const cfg = await readPairingConfig();
  if (!cfg.pairingToken) {
    return { ok: false, skipped: true, reason: "not_paired" };
  }

  const res = await companionApiFetch("/api/companion/selector-pack", {
    method: "GET",
    apiBaseUrl: cfg.apiBaseUrl,
    pairingToken: cfg.pairingToken,
    scheduleAlarmRetry: scheduleSwAlarmRetry,
  });

  if (res.hardStopped) {
    await chrome.storage.session.set({
      [STORAGE_KEYS.SESSION_AUTH_STATE]: {
        state: "PAUSED_AUTH_REQUIRED",
        reason: res.reason,
        updatedAtIso: new Date().toISOString(),
      },
    });
    return res;
  }

  const manifest = res.data?.manifest ?? res.data?.selectorPack?.manifest ?? null;
  const signatureHex = res.data?.signatureHex ?? res.data?.selectorPack?.signatureHex ?? "";
  if (res.ok && manifest && manifest.executableCodeAllowed === false && manifest.portals) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SELECTOR_PACK]: manifest,
      [STORAGE_KEYS.SELECTOR_PACK_SIG]: signatureHex,
    });
  }
  return res;
}

/**
 * Inspects the currently active tab in the current window via chrome.tabs.query.
 */
async function getActivePortalTabInfo() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || !activeTab.url) {
    return { tabId: null, url: null, portal: null, supported: false };
  }
  try {
    const parsed = new URL(activeTab.url);
    const portal = ALLOWED_PORTAL_HOSTS[parsed.hostname.toLowerCase()] ?? null;
    return {
      tabId: activeTab.id ?? null,
      windowId: activeTab.windowId ?? null,
      url: activeTab.url,
      title: activeTab.title ?? "",
      portal,
      supported: portal !== null,
    };
  } catch {
    return { tabId: activeTab.id ?? null, url: activeTab.url, portal: null, supported: false };
  }
}

/**
 * Builds the anonymized `/api/companion/hadori-sync` payload from raw local Hadori + Faris rows.
 * Filters out `present` staff so only `absent`, `late`, and `excused_permission` entries appear in `maskedStaffRefs`.
 * @param {object} payload
 */
export function buildHadoriSyncRequestBody(payload = {}) {
  const joined = joinHadoriWithFarisByNationalId(
    payload.hadoriRows ?? [],
    payload.farisRows ?? []
  );

  const maskedStaffRefs = joined.records
    .filter((r) => r.status !== "present")
    .map((r) => ({
      staffRef: r.staffRef,
      status:
        r.status === "excused"
          ? "excused_permission"
          : r.status === "absent"
            ? "absent"
            : "late",
      lateMinutes: r.netLateMinutes,
    }));

  const body = {
    portal: "hadori",
    idempotencyKey: payload.idempotencyKey || createIdempotencyKey("had"),
    schoolMinistryCode: payload.schoolMinistryCode ?? null,
    dateIso: payload.dateIso || new Date().toISOString().slice(0, 10),
    absentCount: joined.summary.absentCount,
    lateCount: joined.summary.lateCount,
    approvedPermissionsCount: joined.summary.approvedPermissionsCount,
    waitingSlotsSuggested: joined.summary.waitingSlotsSuggested,
    maskedStaffRefs,
    piiRedactedCount: joined.summary.totalStaff,
    summaryAr: `ملخص حضوري وفارس المرمّز (${joined.summary.absentCount} غياب، ${joined.summary.lateCount} تأخر صافي، ${joined.summary.waitingSlotsSuggested} حصص انتظار مقترحة)`,
  };

  return { body, joinedSummary: joined.summary };
}

/**
 * Handles async messages routed from the Side Panel or Content Script.
 */
async function handleAsyncMessage(message) {
  const cfg = await readPairingConfig();

  if (message.type === "GET_COMPANION_STATE") {
    const sessionData = await chrome.storage.session.get([
      STORAGE_KEYS.SESSION_AUTH_STATE,
    ]);
    const activePortal = await getActivePortalTabInfo();
    const downloadsGranted = await chrome.permissions.contains({
      permissions: ["downloads"],
    });
    return {
      ok: true,
      version: EXTENSION_VERSION,
      paired: Boolean(cfg.pairingToken),
      tokenPrefix: cfg.pairingToken ? cfg.pairingToken.slice(0, 14) : "",
      apiBaseUrl: cfg.apiBaseUrl,
      selectorPack: cfg.selectorPack,
      selectorPackSig: cfg.selectorPackSig,
      downloadsGranted,
      authState: sessionData[STORAGE_KEYS.SESSION_AUTH_STATE] || { state: "ACTIVE_SESSION" },
      activePortal,
      checkpoints: cfg.checkpoints,
    };
  }

  if (message.type === "SET_PAIRING_CONFIG") {
    const rawToken = String(message.pairingToken ?? "").trim();
    if (!rawToken.startsWith("sers_cmp_") || rawToken.length < 20) {
      return {
        ok: false,
        error: "يجب أن يبدأ رمز الربط بـ sers_cmp_ ويُصدر من صفحة /account/companion داخل سيرس.",
      };
    }
    const normalizedBase = normalizeSersApiBaseUrl(message.apiBaseUrl ?? DEFAULT_API_BASE_URL);
    await chrome.storage.local.set({
      [STORAGE_KEYS.API_BASE_URL]: normalizedBase,
      [STORAGE_KEYS.PAIRING_TOKEN]: rawToken,
    });
    await chrome.storage.session.set({
      [STORAGE_KEYS.SESSION_AUTH_STATE]: { state: "ACTIVE_SESSION" },
    });
    const packResult = await refreshSelectorPack();
    return { ok: true, apiBaseUrl: normalizedBase, tokenPrefix: rawToken.slice(0, 14), packResult };
  }

  if (message.type === "DISCONNECT_PAIRING") {
    await chrome.storage.local.remove([STORAGE_KEYS.PAIRING_TOKEN]);
    await chrome.storage.session.clear();
    return { ok: true, paired: false };
  }

  if (message.type === "GET_ACTIVE_PORTAL") {
    const activePortal = await getActivePortalTabInfo();
    return { ok: true, activePortal };
  }

  if (message.type === "CAPTURE_VISIBLE_TAB") {
    const activePortal = await getActivePortalTabInfo();
    if (!activePortal.supported || activePortal.windowId === null) {
      return {
        ok: false,
        error: "يرجى فتح إحدى البوابات الوزارية المعتمدة (نور، مدرستي، حضوري، فارس) قبل الالتقاط.",
      };
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(activePortal.windowId, {
      format: "png",
    });
    return { ok: true, dataUrl, activePortal };
  }

  if (message.type === "REFRESH_SELECTOR_PACK") {
    return await refreshSelectorPack();
  }

  if (message.type === "SUBMIT_EVIDENCE_CAPTURE") {
    const payload = message.payload ?? {};
    if (payload.piiRedactedConfirmed !== true) {
      return {
        ok: false,
        error: "PII_REDACTION_CONFIRMATION_REQUIRED: يجب تأكيد طمس الهويات محلياً قبل الإرسال.",
      };
    }
    const body = {
      portal: payload.portal,
      idempotencyKey: payload.idempotencyKey || createIdempotencyKey("ev"),
      titleAr: payload.titleAr || "شاهد ملتقط عبر جسر سيرس",
      imageDataUrl: payload.imageDataUrl,
      piiRedactedConfirmed: true,
      piiRedactedCount: Number(payload.piiRedactedCount ?? 0),
      schoolMinistryCode: payload.schoolMinistryCode ?? null,
      standardKeys: Array.isArray(payload.standardKeys) ? payload.standardKeys : [],
      notesAr: payload.notesAr ?? "",
    };
    return await companionApiFetch("/api/companion/evidence-capture", {
      method: "POST",
      body,
      apiBaseUrl: cfg.apiBaseUrl,
      pairingToken: cfg.pairingToken,
      scheduleAlarmRetry: scheduleSwAlarmRetry,
    });
  }

  if (message.type === "SUBMIT_KPI_SYNC") {
    const payload = message.payload ?? {};
    const piiCheck = detectSaudiPiiTypes(JSON.stringify(payload.metrics ?? {}));
    if (piiCheck.hasPii) {
      return {
        ok: false,
        status: 422,
        error: `LOCAL_PII_FIREWALL_BLOCKED:${piiCheck.matchedTypes.join(",")}`,
      };
    }
    const body = {
      portal: payload.portal,
      idempotencyKey: payload.idempotencyKey || createIdempotencyKey("kpi"),
      schoolMinistryCode: payload.schoolMinistryCode ?? null,
      periodLabelAr: payload.periodLabelAr ?? "",
      metrics: payload.metrics ?? {},
      itemCount: Number(payload.itemCount ?? 0),
      piiRedactedCount: Number(payload.piiRedactedCount ?? 0),
      summaryAr: payload.summaryAr ?? "مزامنة مؤشرات إجمالية فقط (AGGREGATES_ONLY)",
    };
    return await companionApiFetch("/api/companion/kpi-sync", {
      method: "POST",
      body,
      apiBaseUrl: cfg.apiBaseUrl,
      pairingToken: cfg.pairingToken,
      scheduleAlarmRetry: scheduleSwAlarmRetry,
    });
  }

  if (message.type === "SUBMIT_HADORI_SYNC") {
    const payload = message.payload ?? {};
    const { body, joinedSummary } = buildHadoriSyncRequestBody(payload);
    const apiRes = await companionApiFetch("/api/companion/hadori-sync", {
      method: "POST",
      body,
      apiBaseUrl: cfg.apiBaseUrl,
      pairingToken: cfg.pairingToken,
      scheduleAlarmRetry: scheduleSwAlarmRetry,
    });
    return { ...apiRes, joinedSummary };
  }

  if (message.type === "SUBMIT_PREFILL_AUDIT") {
    const payload = message.payload ?? {};
    if (payload.neverAutoClickSave !== true || payload.humanConfirmed !== true) {
      return {
        ok: false,
        status: 400,
        error: "SAFETY_INVARIANT_REQUIRED: neverAutoClickSave and humanConfirmed must both be true",
      };
    }
    const body = {
      portal: payload.portal,
      idempotencyKey: payload.idempotencyKey || createIdempotencyKey("prf"),
      schoolMinistryCode: payload.schoolMinistryCode ?? null,
      neverAutoClickSave: true,
      humanConfirmed: true,
      matchedCount: Number(payload.matchedCount ?? 0),
      unmatchedCount: Number(payload.unmatchedCount ?? 0),
      blankCellsSkipped: Number(payload.blankCellsSkipped ?? 0),
      maxScoreMismatchCount: Number(payload.maxScoreMismatchCount ?? 0),
      summaryAr:
        payload.summaryAr ||
        "توثيق تعبئة مساعدة مؤكدة بشرياً — بدون النقر على زر الحفظ إطلاقاً",
    };
    return await companionApiFetch("/api/companion/prefill-audit", {
      method: "POST",
      body,
      apiBaseUrl: cfg.apiBaseUrl,
      pairingToken: cfg.pairingToken,
      scheduleAlarmRetry: scheduleSwAlarmRetry,
    });
  }

  if (message.type === "REPORT_CANARY_ALERT") {
    const payload = message.payload ?? {};
    const body = {
      portal: payload.portal,
      idempotencyKey: payload.idempotencyKey || createIdempotencyKey("cnr"),
      selectorPackVersion: payload.selectorPackVersion || cfg.selectorPack.version,
      canaryScore: Number(payload.canaryScore ?? 0),
      failedAnchors: Array.isArray(payload.failedAnchors) ? payload.failedAnchors : [],
      schoolMinistryCode: payload.schoolMinistryCode ?? null,
      pagePath: payload.pagePath ?? "",
      summaryAr: payload.summaryAr || "تفعيل قاطع الدائرة لتغيّر تخطيط الصفحة",
    };
    return await companionApiFetch("/api/companion/canary-alert", {
      method: "POST",
      body,
      apiBaseUrl: cfg.apiBaseUrl,
      pairingToken: cfg.pairingToken,
      scheduleAlarmRetry: scheduleSwAlarmRetry,
    });
  }

  return { ok: false, error: `UNKNOWN_MESSAGE_TYPE:${String(message.type)}` };
}

// ─── Top-Level Synchronous Chrome MV3 Event Listener Registration ───────────

if (typeof chrome !== "undefined" && chrome.runtime) {
  chrome.runtime.onInstalled.addListener(async () => {
    try {
      // Open Side Panel when user clicks extension action icon
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

      const existing = await chrome.storage.local.get([
        STORAGE_KEYS.API_BASE_URL,
        STORAGE_KEYS.SELECTOR_PACK,
      ]);

      const defaultsToSet = {};
      if (!existing[STORAGE_KEYS.API_BASE_URL]) {
        defaultsToSet[STORAGE_KEYS.API_BASE_URL] = DEFAULT_API_BASE_URL;
      }
      if (!existing[STORAGE_KEYS.SELECTOR_PACK]) {
        defaultsToSet[STORAGE_KEYS.SELECTOR_PACK] = DEFAULT_SELECTOR_PACK;
      }
      if (Object.keys(defaultsToSet).length > 0) {
        await chrome.storage.local.set(defaultsToSet);
      }

      await chrome.alarms.create(ALARM_NAMES.SELECTOR_PACK_REFRESH, {
        periodInMinutes: 360,
      });
      await chrome.alarms.create(ALARM_NAMES.CACHE_CLEANUP, {
        periodInMinutes: 30,
      });
    } catch (error) {
      console.error("[SERS Companion] onInstalled error:", error);
    }
  });

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    try {
      if (alarm.name === ALARM_NAMES.SELECTOR_PACK_REFRESH) {
        await refreshSelectorPack();
        return;
      }

      if (alarm.name === ALARM_NAMES.CACHE_CLEANUP) {
        await chrome.storage.session.remove([STORAGE_KEYS.SESSION_CAPTURE_DRAFT]);
        return;
      }

      if (alarm.name === ALARM_NAMES.COMPANION_RETRY) {
        const stored = await chrome.storage.session.get([
          STORAGE_KEYS.SESSION_PENDING_RETRY,
        ]);
        const pending = stored[STORAGE_KEYS.SESSION_PENDING_RETRY];
        await chrome.storage.session.remove([STORAGE_KEYS.SESSION_PENDING_RETRY]);
        if (pending && pending.endpointPath) {
          const cfg = await readPairingConfig();
          await companionApiFetch(pending.endpointPath, {
            method: pending.method || "POST",
            body: pending.body,
            apiBaseUrl: cfg.apiBaseUrl,
            pairingToken: cfg.pairingToken,
            maxRetries: 0,
          });
        }
      }
    } catch (error) {
      console.error("[SERS Companion] onAlarm error:", error);
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    // CRITICAL MV3 RULE: Invoke chrome.permissions.request() synchronously BEFORE any await
    // to preserve the user gesture propagated from the Side Panel click!
    if (message.type === "REQUEST_DOWNLOADS_PERMISSION") {
      const permissionPromise = chrome.permissions.request({
        permissions: ["downloads"],
      });
      (async () => {
        try {
          const granted = Boolean(await permissionPromise);
          await chrome.storage.local.set({
            [STORAGE_KEYS.DOWNLOADS_GRANTED]: granted,
          });
          sendResponse({ ok: true, granted });
        } catch (error) {
          sendResponse({
            ok: false,
            granted: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();
      return true;
    }

    (async () => {
      try {
        const result = await handleAsyncMessage(message);
        sendResponse(result);
      } catch (error) {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return true;
  });
}

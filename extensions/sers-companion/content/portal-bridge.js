/**
 * SERS Companion — Portal Content Bridge (Classic MV3 Content Script + Vitest Dual-Mode)
 *
 * Security & Safety Invariants:
 * 1. Pre-Flight DOM Canary & Circuit Breaker (>= 3 semantic anchors; score < 1.0 -> zero partial writes + calm Arabic Track-1 fallback).
 * 2. Non-Blocking DOM Batching (requestAnimationFrame chunks of 20 nodes + scheduler.yield()).
 * 3. Session-Expiry / Auth-Redirect Detection -> PAUSED_AUTH_REQUIRED (zero password/credential handling).
 * 4. HARD SAFETY INVARIANT (assertNeverClickSubmitButton): strictly blocks clicking ANY submit/button/save/approve element.
 * 5. Assisted Pre-Fill matches strictly by 10-digit National ID (never positional index), preserves blank cells (SKIP_EMPTY),
 *    checks column max score, and highlights filled inputs with #ECFDF5.
 *
 * Note: Written as a classic IIFE script (no top-level `export`) so Chrome MV3 `content_scripts` and
 * `chrome.scripting.executeScript` load it with zero SyntaxError, while also attaching pure helpers onto
 * `globalThis.__SERS_PORTAL_BRIDGE__` for automated Vitest verification.
 */
(function initSersPortalBridge(globalScope) {
  "use strict";

  const TRACK1_FALLBACK_NOTICE_AR =
    "تغيّر تخطيط هذه الصفحة في البوابة الرسمية — أوقفنا القراءة والتعبئة تلقائياً حمايةً لبياناتك. استخدم تصدير Excel الرسمي في المسار الأول داخل سيرس.";

  const AUTH_PAUSED_NOTICE_AR =
    "توقّف جسر سيرس مؤقتاً لحين تجديد جلستك الرسمية داخل البوابة. سيرس لا يطلب كلمات مرور الوزارات أبداً.";

  const PREFILL_HIGHLIGHT_BG = "#ECFDF5";
  const PREFILL_HIGHLIGHT_BORDER = "#059669";

  const AUTH_REDIRECT_URL_MARKERS = [
    "/login.aspx",
    "login.microsoftonline.com",
    "iam.gov.sa",
    "nafath",
    "/account/login",
    "/sso/",
  ];

  const AUTH_PAGE_TEXT_MARKERS = [
    "انتهت الجلسة",
    "يرجى تسجيل الدخول",
    "رمز التحقق المرئي",
    "cf-challenge",
    "g-recaptcha",
    "hcaptcha",
  ];

  const FORBIDDEN_SAVE_ARABIC_TERMS = [
    "حفظ",
    "اعتماد",
    "إرسال",
    "ارسال",
    "ترحيل",
    "تأكيد نهائي",
    "تاكيد نهائي",
  ];

  const FORBIDDEN_SAVE_ENGLISH_TERMS = [
    "save",
    "submit",
    "approve",
    "final confirm",
    "commit",
    "post grades",
  ];

  const PORTAL_HOST_MAP = {
    "schools.madrasati.sa": "madrasati",
    "noor.moe.gov.sa": "noor",
    "hather-ui.moe.gov.sa": "hadori",
    "sshr.moe.gov.sa": "faris",
  };

  const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
  const PERSIAN_INDIC = "۰۱۲۳۴۵۶۷۸۹";

  function toWesternDigitsLocal(input) {
    if (typeof input !== "string") return "";
    let out = "";
    for (let i = 0; i < input.length; i += 1) {
      const ch = input[i];
      const ar = ARABIC_INDIC.indexOf(ch);
      if (ar !== -1) {
        out += String(ar);
      } else {
        const fa = PERSIAN_INDIC.indexOf(ch);
        out += fa !== -1 ? String(fa) : ch;
      }
    }
    return out;
  }

  function extractTenDigitIdLocal(value) {
    if (value === null || value === undefined) return null;
    const digits = toWesternDigitsLocal(String(value)).replace(/\D+/g, "");
    if (digits.length === 10 && (digits.startsWith("1") || digits.startsWith("2"))) {
      return digits;
    }
    return null;
  }

  /**
   * Maps a portal URL to its SERS companion portal identifier.
   * @param {string} urlString
   * @returns {"madrasati" | "noor" | "hadori" | "faris" | null}
   */
  function detectPortalFromUrl(urlString) {
    if (typeof urlString !== "string" || !urlString) return null;
    try {
      const parsed = new URL(urlString);
      if (parsed.protocol !== "https:") return null;
      return PORTAL_HOST_MAP[parsed.hostname.toLowerCase()] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Detects session expiry, SSO/Nafath login redirects, or CAPTCHA gates.
   * Immediately transitions to PAUSED_AUTH_REQUIRED with zero retries.
   * @param {string} url
   * @param {string} [pageText=""]
   */
  function detectAuthSessionState(url, pageText = "") {
    const lowerUrl = String(url ?? "").toLowerCase();
    const lowerText = String(pageText ?? "").toLowerCase();

    for (const marker of AUTH_REDIRECT_URL_MARKERS) {
      if (lowerUrl.includes(marker)) {
        return {
          state: "PAUSED_AUTH_REQUIRED",
          reason: `auth_url_marker:${marker}`,
          messageAr: AUTH_PAUSED_NOTICE_AR,
        };
      }
    }

    for (const marker of AUTH_PAGE_TEXT_MARKERS) {
      if (lowerText.includes(marker.toLowerCase())) {
        return {
          state: "PAUSED_AUTH_REQUIRED",
          reason: `auth_dom_marker:${marker}`,
          messageAr: AUTH_PAUSED_NOTICE_AR,
        };
      }
    }

    return {
      state: "ACTIVE_SESSION",
      reason: null,
      messageAr: null,
    };
  }

  /**
   * Checks a single semantic anchor against a DOM-like root document.
   * Supports CSS selector anchors and Arabic text anchors (declarative JSON only — zero executable code!).
   * @param {object} anchor
   * @param {Document | { querySelector?: Function, bodyText?: string, selectors?: string[] }} rootDoc
   */
  function checkSemanticAnchor(anchor, rootDoc) {
    if (!anchor || typeof anchor !== "object" || !rootDoc) return false;

    if (typeof anchor.selector === "string" && anchor.selector.length > 0) {
      if (typeof rootDoc.querySelector === "function") {
        const el = rootDoc.querySelector(anchor.selector);
        if (el) {
          if (typeof anchor.textIncludes === "string" && anchor.textIncludes.length > 0) {
            const elText = String(el.textContent ?? "");
            if (elText.includes(anchor.textIncludes)) return true;
          } else {
            return true;
          }
        }
      } else if (Array.isArray(rootDoc.selectors) && rootDoc.selectors.includes(anchor.selector)) {
        return true;
      }
    }

    if (typeof anchor.textIncludes === "string" && anchor.textIncludes.length > 0 && !anchor.selector) {
      const bodyText =
        typeof rootDoc.bodyText === "string"
          ? rootDoc.bodyText
          : String(rootDoc.body?.textContent ?? "");
      if (bodyText.includes(anchor.textIncludes)) return true;
    }

    return false;
  }

  /**
   * Evaluates a 3-tier anchor object ({ tier1SemanticAria, tier2ArabicLabelText, tier3StructuralCss })
   * where each tier passes if at least one declarative selector/label matches.
   * @param {{ tier1SemanticAria?: string[], tier2ArabicLabelText?: string[], tier3StructuralCss?: string[] }} tiered
   * @param {object} rootDoc
   */
  function evaluateThreeTierAnchors(tiered, rootDoc) {
    const bodyText =
      typeof rootDoc?.bodyText === "string"
        ? rootDoc.bodyText
        : String(rootDoc?.body?.textContent ?? "");

    const checkSelectorAny = (selectors) => {
      if (!Array.isArray(selectors) || selectors.length === 0) return false;
      for (const sel of selectors) {
        if (typeof rootDoc?.querySelector === "function" && rootDoc.querySelector(sel)) {
          return true;
        }
        if (Array.isArray(rootDoc?.selectors) && rootDoc.selectors.includes(sel)) {
          return true;
        }
      }
      return false;
    };

    const checkTextAny = (labels) => {
      if (!Array.isArray(labels) || labels.length === 0) return false;
      return labels.some((label) => typeof label === "string" && bodyText.includes(label));
    };

    const checks = [
      { id: "tier1SemanticAria", ok: checkSelectorAny(tiered.tier1SemanticAria) },
      { id: "tier2ArabicLabelText", ok: checkTextAny(tiered.tier2ArabicLabelText) },
      { id: "tier3StructuralCss", ok: checkSelectorAny(tiered.tier3StructuralCss) },
    ];

    const matchedAnchors = checks.filter((c) => c.ok).length;
    const missingAnchors = checks.filter((c) => !c.ok).map((c) => c.id);
    return { matchedAnchors, totalAnchors: checks.length, missingAnchors };
  }

  /**
   * Pre-Flight DOM Canary & Circuit Breaker.
   * Checks >= 3 semantic anchors from the signed declarative JSON selector pack
   * (supports both 3-tier packs and flat anchor arrays).
   * If score < threshold (default 1.0), trips the circuit breaker with ZERO partial writes
   * and returns the calm Arabic Track-1 Excel fallback notice.
   *
   * @param {string} portal
   * @param {object} selectorPack
   * @param {object} rootDoc
   */
  function probePageSchema(portal, selectorPack, rootDoc) {
    const portalSpec = selectorPack?.portals?.[portal];
    const rawAnchors = portalSpec?.anchors;
    const threshold =
      typeof selectorPack?.canaryThreshold === "number" ? selectorPack.canaryThreshold : 1.0;

    // 3-tier declarative pack format (shared/v8-s17-companion-contracts.ts)
    if (rawAnchors && !Array.isArray(rawAnchors) && typeof rawAnchors === "object") {
      const { matchedAnchors, totalAnchors, missingAnchors } = evaluateThreeTierAnchors(
        rawAnchors,
        rootDoc
      );
      const score = Number((matchedAnchors / totalAnchors).toFixed(4));
      const passed = score >= threshold;
      return {
        ok: passed,
        portal,
        score,
        matchedAnchors,
        totalAnchors,
        missingAnchors,
        circuitBreakerTripped: !passed,
        zeroPartialWrites: true,
        fallbackNoticeAr: passed ? null : TRACK1_FALLBACK_NOTICE_AR,
      };
    }

    const anchors = Array.isArray(rawAnchors) ? rawAnchors : [];
    if (anchors.length < 3) {
      return {
        ok: false,
        portal,
        score: 0,
        matchedAnchors: 0,
        totalAnchors: anchors.length,
        missingAnchors: ["insufficient_semantic_anchors_min_3"],
        circuitBreakerTripped: true,
        zeroPartialWrites: true,
        fallbackNoticeAr: TRACK1_FALLBACK_NOTICE_AR,
      };
    }

    let matchedAnchors = 0;
    const missingAnchors = [];

    for (const anchor of anchors) {
      if (checkSemanticAnchor(anchor, rootDoc)) {
        matchedAnchors += 1;
      } else {
        missingAnchors.push(String(anchor.id ?? anchor.selector ?? anchor.textIncludes ?? "unknown"));
      }
    }

    const score = Number((matchedAnchors / anchors.length).toFixed(4));
    const passed = score >= threshold;

    return {
      ok: passed,
      portal,
      score,
      matchedAnchors,
      totalAnchors: anchors.length,
      missingAnchors,
      circuitBreakerTripped: !passed,
      zeroPartialWrites: true,
      fallbackNoticeAr: passed ? null : TRACK1_FALLBACK_NOTICE_AR,
    };
  }

  /**
   * Non-Blocking DOM Batching using requestAnimationFrame chunks of 20 nodes + scheduler.yield().
   * @template T
   * @param {T[]} nodes
   * @param {(node: T, index: number) => void} fn
   * @param {number} [batchSize=20]
   * @returns {Promise<{ processed: number, batches: number }>}
   */
  async function processDomNodesInBatches(nodes, fn, batchSize = 20) {
    const list = Array.isArray(nodes) ? nodes : [];
    const safeBatchSize = Math.max(1, Number(batchSize) || 20);
    let batches = 0;

    for (let i = 0; i < list.length; i += safeBatchSize) {
      const slice = list.slice(i, i + safeBatchSize);
      batches += 1;

      await new Promise((resolve) => {
        const runBatch = () => {
          for (let j = 0; j < slice.length; j += 1) {
            fn(slice[j], i + j);
          }
          resolve();
        };

        if (typeof globalScope.requestAnimationFrame === "function") {
          globalScope.requestAnimationFrame(runBatch);
        } else {
          queueMicrotask(runBatch);
        }
      });

      if (globalScope.scheduler?.yield) {
        await globalScope.scheduler.yield();
      }
    }

    return { processed: list.length, batches };
  }

  /**
   * Returns true if the element represents ANY Save / Submit / Approve / Final Confirm control.
   * @param {object} element
   * @returns {boolean}
   */
  function isForbiddenSaveOrSubmitElement(element) {
    if (!element || typeof element !== "object") return false;

    const tag = String(element.tagName ?? element.nodeName ?? "").toLowerCase();
    const typeAttr = String(
      typeof element.getAttribute === "function"
        ? element.getAttribute("type") ?? element.type ?? ""
        : element.type ?? ""
    ).toLowerCase();

    if (typeAttr === "submit") return true;
    if (tag === "input" && typeAttr === "button") return true;
    if (tag === "input" && typeAttr === "image") return true;

    const ariaLabel = String(
      typeof element.getAttribute === "function"
        ? element.getAttribute("aria-label") ?? ""
        : element.ariaLabel ?? ""
    );
    const idAttr = String(
      typeof element.getAttribute === "function"
        ? element.getAttribute("id") ?? element.id ?? ""
        : element.id ?? ""
    );
    const nameAttr = String(
      typeof element.getAttribute === "function"
        ? element.getAttribute("name") ?? element.name ?? ""
        : element.name ?? ""
    );
    const valueAttr = String(element.value ?? "");
    const textContent = String(element.textContent ?? element.innerText ?? "");

    const combinedText = `${textContent} ${valueAttr} ${ariaLabel} ${idAttr} ${nameAttr}`.trim();
    const lowerCombined = combinedText.toLowerCase();

    for (const arTerm of FORBIDDEN_SAVE_ARABIC_TERMS) {
      if (combinedText.includes(arTerm)) return true;
    }

    for (const enTerm of FORBIDDEN_SAVE_ENGLISH_TERMS) {
      if (lowerCombined.includes(enTerm)) return true;
    }

    return false;
  }

  /**
   * HARD SAFETY INVARIANT: Blocks clicking ANY save/submit/approve button.
   * Throws SAFETY_VIOLATION_NEVER_CLICK_SAVE if violated.
   * @param {object} element
   */
  function assertNeverClickSubmitButton(element) {
    if (isForbiddenSaveOrSubmitElement(element)) {
      const label = String(
        element?.textContent ?? element?.value ?? element?.type ?? element?.tagName ?? "unknown"
      ).trim();
      throw new Error(
        `SAFETY_VIOLATION_NEVER_CLICK_SAVE: Assisted Pre-Fill is strictly forbidden from clicking save/submit control (${label})`
      );
    }
    return { allowed: true, neverAutoClickSave: true };
  }

  /**
   * Plans Human-Confirmed Assisted Pre-Fill operations.
   * - Matches students STRICTLY by 10-digit National ID (NEVER positional row index!).
   * - Preserves blank cells with SKIP_EMPTY (NEVER writes 0 for missing grades!).
   * - Validates column max score before filling.
   * - Enforces neverAutoClickSave === true.
   *
   * @param {Array<{ nationalId: string | number, score: number | string | null | undefined, maxScore?: number }>} sourceRecords
   * @param {Array<{ nationalId: string | number, element?: object, maxScore?: number, fieldId?: string }>} targetRows
   * @param {{ expectedColumnMax?: number, humanConfirmed?: boolean }} [options]
   */
  function planAssistedPrefill(sourceRecords = [], targetRows = [], options = {}) {
    const sourceByNationalId = new Map();
    const invalidSourceIds = [];

    for (const rec of Array.isArray(sourceRecords) ? sourceRecords : []) {
      if (!rec || typeof rec !== "object") continue;
      const nid = extractTenDigitIdLocal(rec.nationalId);
      if (!nid) {
        invalidSourceIds.push(String(rec.nationalId ?? ""));
        continue;
      }
      sourceByNationalId.set(nid, rec);
    }

    const actions = [];
    let matchedCount = 0;
    let unmatchedCount = 0;
    let blankCellsSkipped = 0;
    let maxScoreMismatches = 0;
    const expectedColumnMax =
      typeof options.expectedColumnMax === "number" ? options.expectedColumnMax : null;

    for (const target of Array.isArray(targetRows) ? targetRows : []) {
      if (!target || typeof target !== "object") continue;

      // Guard target element against accidental submit controls
      if (target.element) {
        assertNeverClickSubmitButton(target.element);
      }

      const targetNid = extractTenDigitIdLocal(target.nationalId);
      if (!targetNid || !sourceByNationalId.has(targetNid)) {
        unmatchedCount += 1;
        actions.push({
          fieldId: target.fieldId ?? null,
          action: "UNMATCHED_NATIONAL_ID",
          value: null,
          reason: targetNid ? "id_not_in_source" : "invalid_target_national_id",
        });
        continue;
      }

      const sourceRec = sourceByNationalId.get(targetNid);
      const rawScore = sourceRec.score;

      // Preserve blank cells: NEVER write 0 for null / undefined / empty string!
      if (
        rawScore === null ||
        rawScore === undefined ||
        (typeof rawScore === "string" && rawScore.trim() === "")
      ) {
        blankCellsSkipped += 1;
        actions.push({
          fieldId: target.fieldId ?? null,
          action: "SKIP_EMPTY",
          value: null,
          reason: "blank_score_preserved",
        });
        continue;
      }

      const numericScore = Number(toWesternDigitsLocal(String(rawScore)));
      if (!Number.isFinite(numericScore) || numericScore < 0) {
        maxScoreMismatches += 1;
        actions.push({
          fieldId: target.fieldId ?? null,
          action: "SKIP_INVALID_SCORE",
          value: null,
          reason: "non_numeric_or_negative_score",
        });
        continue;
      }

      const targetMax =
        typeof target.maxScore === "number"
          ? target.maxScore
          : typeof target.element?.max === "string" && target.element.max !== ""
            ? Number(target.element.max)
            : null;

      // Check column max score mismatch before filling
      if (
        expectedColumnMax !== null &&
        targetMax !== null &&
        Number.isFinite(targetMax) &&
        targetMax !== expectedColumnMax
      ) {
        maxScoreMismatches += 1;
        actions.push({
          fieldId: target.fieldId ?? null,
          action: "SKIP_MAX_MISMATCH",
          value: null,
          reason: `column_max_mismatch:expected_${expectedColumnMax}_got_${targetMax}`,
        });
        continue;
      }

      const effectiveMax = targetMax ?? expectedColumnMax ?? sourceRec.maxScore ?? null;
      if (effectiveMax !== null && Number.isFinite(effectiveMax) && numericScore > effectiveMax) {
        maxScoreMismatches += 1;
        actions.push({
          fieldId: target.fieldId ?? null,
          action: "SKIP_EXCEEDS_MAX",
          value: null,
          reason: `score_${numericScore}_exceeds_max_${effectiveMax}`,
        });
        continue;
      }

      matchedCount += 1;
      actions.push({
        fieldId: target.fieldId ?? null,
        element: target.element ?? null,
        action: "FILL",
        value: String(numericScore),
        highlightBackground: PREFILL_HIGHLIGHT_BG,
        highlightBorder: PREFILL_HIGHLIGHT_BORDER,
      });
    }

    return {
      actions,
      summary: {
        matchedCount,
        unmatchedCount,
        blankCellsSkipped,
        maxScoreMismatches,
        invalidSourceIdsCount: invalidSourceIds.length,
        neverAutoClickSave: true,
        humanConfirmed: Boolean(options.humanConfirmed),
        clickedSubmitCount: 0,
      },
    };
  }

  /**
   * Applies planned pre-fill actions in non-blocking batches of 20 nodes and highlights
   * filled inputs in #ECFDF5. NEVER clicks any Save/Submit button!
   * @param {ReturnType<typeof planAssistedPrefill>} plan
   * @param {{ humanConfirmed: boolean }} options
   */
  async function applyAssistedPrefillPlan(plan, options = { humanConfirmed: false }) {
    if (!options?.humanConfirmed) {
      throw new Error(
        "HUMAN_CONFIRMATION_REQUIRED: Assisted Pre-Fill requires explicit human confirmation before writing inputs"
      );
    }

    const fillActions = (plan?.actions ?? []).filter(
      (item) => item.action === "FILL" && item.element
    );

    const batchStats = await processDomNodesInBatches(
      fillActions,
      (item) => {
        const el = item.element;
        assertNeverClickSubmitButton(el);

        el.value = item.value;
        if (el.style) {
          el.style.backgroundColor = PREFILL_HIGHLIGHT_BG;
          el.style.borderColor = PREFILL_HIGHLIGHT_BORDER;
          el.style.borderWidth = "2px";
          el.style.borderStyle = "solid";
        }
        if (typeof el.setAttribute === "function") {
          el.setAttribute("data-sers-prefilled", "true");
        }
        if (typeof el.dispatchEvent === "function" && typeof globalScope.Event === "function") {
          el.dispatchEvent(new globalScope.Event("input", { bubbles: true }));
          el.dispatchEvent(new globalScope.Event("change", { bubbles: true }));
        }
      },
      20
    );

    return {
      ok: true,
      filledCount: batchStats.processed,
      batches: batchStats.batches,
      neverAutoClickSave: true,
      humanConfirmed: true,
      clickedSubmitCount: 0,
      summary: plan.summary,
    };
  }

  /**
   * Collects PII bounding boxes in the active DOM using TreeWalker (never regex on innerHTML).
   * @param {Document} rootDoc
   */
  function collectPiiBoundingBoxes(rootDoc) {
    if (!rootDoc || typeof rootDoc.createTreeWalker !== "function" || !rootDoc.body) {
      return [];
    }

    const nodeFilterShowText = globalScope.NodeFilter?.SHOW_TEXT ?? 4;
    const walker = rootDoc.createTreeWalker(rootDoc.body, nodeFilterShowText);
    const boxes = [];

    const idPattern = /[12\u0661\u0662](?:[\s-]?[0-9\u0660-\u0669]){9}/;
    const phonePattern = /(?:(?:\+|00)966[\s-]?|0)5(?:[\s-]?[0-9]){8}/;
    const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
    const ibanPattern = /\bSA(?:[\s-]?[0-9]){22}\b/i;

    let current = walker.nextNode();
    while (current) {
      const text = String(current.nodeValue ?? "").trim();
      if (text.length >= 6) {
        const reasons = [];
        if (idPattern.test(text)) reasons.push("saudi_national_id");
        if (phonePattern.test(text)) reasons.push("saudi_mobile");
        if (emailPattern.test(text)) reasons.push("email");
        if (ibanPattern.test(text)) reasons.push("saudi_iban");

        const parentEl = current.parentElement;
        const colHeader = String(parentEl?.getAttribute?.("data-sers-pii") ?? "");
        if (colHeader) reasons.push(colHeader);

        if (reasons.length > 0 && typeof rootDoc.createRange === "function") {
          const range = rootDoc.createRange();
          range.selectNodeContents(current);
          const rect = range.getBoundingClientRect();
          if (rect && rect.width > 0 && rect.height > 0) {
            boxes.push({
              x: Math.max(0, Math.floor(rect.left - 2)),
              y: Math.max(0, Math.floor(rect.top - 2)),
              width: Math.ceil(rect.width + 4),
              height: Math.ceil(rect.height + 4),
              reason: reasons.join(","),
              matchedTypes: reasons,
            });
          }
        }
      }
      current = walker.nextNode();
    }

    return boxes;
  }

  /**
   * Extracts AGGREGATES_ONLY portal metrics (zero raw student IDs or names) after Canary & Auth checks.
   * @param {string} portal
   * @param {object} selectorPack
   * @param {Document} rootDoc
   * @param {string} currentUrl
   */
  function extractPortalAggregates(portal, selectorPack, rootDoc, currentUrl) {
    const bodyText = String(rootDoc?.body?.textContent ?? rootDoc?.bodyText ?? "");
    const authState = detectAuthSessionState(currentUrl, bodyText);
    if (authState.state === "PAUSED_AUTH_REQUIRED") {
      return {
        ok: false,
        authState,
        aggregates: null,
        piiBoxCount: 0,
      };
    }

    const canary = probePageSchema(portal, selectorPack, rootDoc);
    if (canary.circuitBreakerTripped) {
      return {
        ok: false,
        authState,
        canary,
        aggregates: null,
        fallbackNoticeAr: canary.fallbackNoticeAr,
      };
    }

    const rows =
      typeof rootDoc?.querySelectorAll === "function"
        ? Array.from(rootDoc.querySelectorAll("table tbody tr"))
        : [];

    const piiBoxes = collectPiiBoundingBoxes(rootDoc);

    return {
      ok: true,
      portal,
      privacyMode: "AGGREGATES_ONLY",
      authState,
      canary,
      aggregates: {
        detectedTableRows: rows.length,
        piiNodesFlaggedForLocalMasking: piiBoxes.length,
        capturedAtIso: new Date().toISOString(),
      },
      piiBoxes,
    };
  }

  const bridgeApi = {
    TRACK1_FALLBACK_NOTICE_AR,
    AUTH_PAUSED_NOTICE_AR,
    PREFILL_HIGHLIGHT_BG,
    PREFILL_HIGHLIGHT_BORDER,
    detectPortalFromUrl,
    detectAuthSessionState,
    probePageSchema,
    processDomNodesInBatches,
    isForbiddenSaveOrSubmitElement,
    assertNeverClickSubmitButton,
    planAssistedPrefill,
    applyAssistedPrefillPlan,
    collectPiiBoundingBoxes,
    extractPortalAggregates,
  };

  globalScope.__SERS_PORTAL_BRIDGE__ = bridgeApi;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = bridgeApi;
  }

  // Register Chrome content-script listener once when running inside an extension tab
  if (
    typeof chrome !== "undefined" &&
    chrome.runtime &&
    chrome.runtime.onMessage &&
    !globalScope.__SERS_PORTAL_BRIDGE_LISTENER_ATTACHED__
  ) {
    globalScope.__SERS_PORTAL_BRIDGE_LISTENER_ATTACHED__ = true;

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== "string") return false;

      if (message.type === "BRIDGE_PROBE_AND_EXTRACT") {
        const currentUrl = globalScope.location?.href ?? "";
        const portal = message.portal || detectPortalFromUrl(currentUrl);
        const result = extractPortalAggregates(
          portal,
          message.selectorPack,
          globalScope.document,
          currentUrl
        );
        sendResponse(result);
        return false;
      }

      if (message.type === "BRIDGE_COLLECT_PII_BOXES") {
        const currentUrl = globalScope.location?.href ?? "";
        const authState = detectAuthSessionState(
          currentUrl,
          globalScope.document?.body?.textContent ?? ""
        );
        const dpr = Number(globalScope.devicePixelRatio) > 0 ? Number(globalScope.devicePixelRatio) : 1;
        const viewportWidth = Number(globalScope.innerWidth) || 0;
        const viewportHeight = Number(globalScope.innerHeight) || 0;
        if (authState.state === "PAUSED_AUTH_REQUIRED") {
          sendResponse({
            ok: false,
            authState,
            boxes: [],
            dpr,
            viewportWidth,
            viewportHeight,
          });
          return false;
        }
        const boxes = collectPiiBoundingBoxes(globalScope.document);
        sendResponse({
          ok: true,
          authState,
          boxes,
          dpr,
          viewportWidth,
          viewportHeight,
        });
        return false;
      }

      if (message.type === "BRIDGE_ASSISTED_PREFILL") {
        (async () => {
          try {
            const currentUrl = globalScope.location?.href ?? "";
            const portal = message.portal || detectPortalFromUrl(currentUrl);
            const authState = detectAuthSessionState(
              currentUrl,
              globalScope.document?.body?.textContent ?? ""
            );
            if (authState.state === "PAUSED_AUTH_REQUIRED") {
              sendResponse({ ok: false, authState });
              return;
            }

            const canary = probePageSchema(portal, message.selectorPack, globalScope.document);
            if (canary.circuitBreakerTripped) {
              sendResponse({
                ok: false,
                canary,
                fallbackNoticeAr: canary.fallbackNoticeAr,
              });
              return;
            }

            // Collect target rows strictly by National ID attribute/cell text — NEVER by row index
            const rowElements = Array.from(
              globalScope.document?.querySelectorAll?.("tr[data-national-id], table tbody tr") ?? []
            );
            const targetRows = [];

            for (let idx = 0; idx < rowElements.length; idx += 1) {
              const tr = rowElements[idx];
              const inputEl = tr.querySelector?.(
                'input[type="number"], input[type="text"], input:not([type])'
              );
              if (!inputEl) continue;
              if (isForbiddenSaveOrSubmitElement(inputEl)) continue;

              const rawNid =
                tr.getAttribute?.("data-national-id") ??
                tr.querySelector?.("[data-national-id]")?.getAttribute?.("data-national-id") ??
                tr.textContent ??
                "";

              const nidMatch = toWesternDigitsLocal(rawNid).match(/[12]\d{9}/);
              if (!nidMatch) continue;

              targetRows.push({
                nationalId: nidMatch[0],
                element: inputEl,
                fieldId: inputEl.id || inputEl.name || `field-${idx}`,
                maxScore: inputEl.max ? Number(inputEl.max) : undefined,
              });
            }

            const plan = planAssistedPrefill(message.records, targetRows, {
              expectedColumnMax: message.expectedColumnMax,
              humanConfirmed: Boolean(message.humanConfirmed),
            });

            if (message.dryRun) {
              sendResponse({
                ok: true,
                dryRun: true,
                summary: plan.summary,
              });
              return;
            }

            const applied = await applyAssistedPrefillPlan(plan, {
              humanConfirmed: Boolean(message.humanConfirmed),
            });
            sendResponse(applied);
          } catch (error) {
            sendResponse({
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        })();
        return true;
      }

      return false;
    });
  }
})(globalThis);

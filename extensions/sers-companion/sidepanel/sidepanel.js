/**
 * SERS Companion Side Panel Controller (ESM, Zero inline handlers, Pure async/await)
 * Coordinates pairing token setup, active portal detection, local OffscreenCanvas redaction with
 * manual blur boxes, AGGREGATES_ONLY KPI sync, Hadori+Faris local join, and Human-Confirmed Assisted Pre-Fill.
 */

import {
  joinHadoriWithFarisByNationalId,
  redactImageWithOffscreenCanvas,
  scalePreviewBoxesToBitmap,
  scaleViewportBoxesToBitmap,
  scaleViewportBoxesToPreview,
} from "../lib/pii-redactor.js";

const PORTAL_LABELS_AR = Object.freeze({
  noor: "نظام نور",
  madrasati: "منصة مدرستي",
  hadori: "نظام حضوري",
  faris: "نظام فارس",
});

const uiState = {
  activePortal: null,
  selectorPack: null,
  capturedImageBitmap: null,
  captureViewport: { dpr: 1, viewportWidth: 0, viewportHeight: 0 },
  autoBoxes: [],
  manualBoxes: [],
  redactedDataUrl: "",
  lastKpiPayload: null,
  lastHadoriJoin: null,
  lastPrefillDryRun: null,
  dragStart: null,
};

function byId(id) {
  return document.getElementById(id);
}

async function sendSwMessage(payload) {
  return await chrome.runtime.sendMessage(payload);
}

function showBanner(message, visible = true) {
  const banner = byId("alert-banner");
  if (!banner) return;
  banner.textContent = message || "";
  banner.hidden = !visible || !message;
}

function renderActivePortal(portalInfo, authState) {
  const badge = byId("active-portal-badge");
  if (!badge) return;

  if (authState?.state === "PAUSED_AUTH_REQUIRED") {
    badge.className = "portal-badge portal-badge--paused";
    badge.textContent = "متوقف مؤقتاً — يلزم تجديد الجلسة";
    showBanner(
      "توقّف الجسر مؤقتاً لحين تجديد جلستك الرسمية في البوابة. سيرس لا يطلب كلمات مرور الوزارات أبداً.",
      true
    );
    return;
  }

  if (portalInfo?.supported && portalInfo.portal) {
    badge.className = "portal-badge portal-badge--active";
    badge.textContent = `البوابة النشطة: ${PORTAL_LABELS_AR[portalInfo.portal] ?? portalInfo.portal}`;
    const prefillPortalInput = byId("input-prefill-portal");
    if (prefillPortalInput) {
      prefillPortalInput.value = portalInfo.portal;
    }
    showBanner("", false);
  } else {
    badge.className = "portal-badge portal-badge--idle";
    badge.textContent = "افتح نور أو مدرستي أو حضوري أو فارس";
  }
}

function renderPairingStatus(state) {
  const pill = byId("pairing-status-pill");
  const disconnectBtn = byId("btn-disconnect");
  const apiInput = byId("input-api-base");
  const packVersionEl = byId("selector-pack-version");
  const downloadsLabel = byId("downloads-perm-label");

  if (apiInput && state.apiBaseUrl) {
    apiInput.value = state.apiBaseUrl;
  }
  if (packVersionEl && state.selectorPack?.version) {
    packVersionEl.textContent = `Pack v${state.selectorPack.version}`;
  }
  if (downloadsLabel) {
    downloadsLabel.textContent = state.downloadsGranted
      ? "إذن التنزيلات الاختياري: مفعّل"
      : "إذن التنزيلات الاختياري: غير مفعّل";
  }

  if (!pill || !disconnectBtn) return;
  if (state.paired) {
    pill.className = "status-pill status-pill--connected";
    pill.textContent = `مرتبط (${state.tokenPrefix}…)`;
    disconnectBtn.hidden = false;
  } else {
    pill.className = "status-pill status-pill--disconnected";
    pill.textContent = "غير مرتبط";
    disconnectBtn.hidden = true;
  }
}

// ─── Accessible RTL Tabs (Keyboard + hidden="until-found" beforematch sync) ─

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

  function selectTab(targetTab, focusTab = false) {
    for (const tab of tabs) {
      const selected = tab === targetTab;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
    }

    const panelId = targetTab.dataset.panel;
    for (const panel of panels) {
      if (panel.id === panelId) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", "until-found");
      }
    }

    if (typeof targetTab.scrollIntoView === "function") {
      targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (focusTab) {
      targetTab.focus();
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => selectTab(tab, false));
    tab.addEventListener("keydown", (event) => {
      const idx = tabs.indexOf(tab);
      let nextIdx = idx;
      // In RTL, ArrowLeft advances forward and ArrowRight moves backward
      if (event.key === "ArrowLeft") nextIdx = (idx + 1) % tabs.length;
      else if (event.key === "ArrowRight") nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = tabs.length - 1;
      else return;

      event.preventDefault();
      selectTab(tabs[nextIdx], true);
    });
  }

  for (const panel of panels) {
    panel.addEventListener("beforematch", () => {
      const ownerTab = tabs.find((t) => t.dataset.panel === panel.id);
      if (ownerTab) selectTab(ownerTab, false);
    });
  }
}

// ─── Tab 1: Evidence Capture + Manual Redaction Boxes ───────────────────────

function redrawEvidencePreview() {
  const canvas = byId("evidence-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (uiState.capturedImageBitmap) {
    ctx.drawImage(uiState.capturedImageBitmap, 0, 0, canvas.width, canvas.height);
  } else {
    ctx.fillStyle = "#0F172A";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Scale CSS-viewport autoBoxes into preview canvas coords; manualBoxes are already in preview canvas coords
  const previewAutoBoxes = scaleViewportBoxesToPreview(
    uiState.autoBoxes,
    uiState.captureViewport,
    { width: canvas.width, height: canvas.height },
    uiState.capturedImageBitmap
      ? { width: uiState.capturedImageBitmap.width, height: uiState.capturedImageBitmap.height }
      : {}
  );
  const allPreviewBoxes = [...previewAutoBoxes, ...uiState.manualBoxes];
  for (const box of allPreviewBoxes) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
    ctx.fillRect(box.x, box.y, box.width, box.height);
    ctx.strokeStyle = "#D4AF37";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(box.x, box.y, box.width, box.height);
  }
}

async function blobToDataUrl(blob) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result || "")));
    reader.addEventListener("error", () => reject(new Error("BLOB_READ_FAILED")));
    reader.readAsDataURL(blob);
  });
}

function setupEvidenceHandlers() {
  const canvas = byId("evidence-canvas");
  const captureBtn = byId("btn-capture-screen");
  const clearBtn = byId("btn-clear-boxes");
  const applyBtn = byId("btn-apply-redaction");
  const uploadBtn = byId("btn-upload-evidence");
  const confirmChk = byId("chk-pii-confirmed");
  const output = byId("evidence-output");

  function syncUploadReady() {
    if (uploadBtn) {
      uploadBtn.disabled = !(uiState.redactedDataUrl && confirmChk?.checked);
    }
  }

  confirmChk?.addEventListener("change", syncUploadReady);

  canvas?.addEventListener("pointerdown", (ev) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    uiState.dragStart = {
      x: (ev.clientX - rect.left) * scaleX,
      y: (ev.clientY - rect.top) * scaleY,
    };
  });

  canvas?.addEventListener("pointerup", (ev) => {
    if (!uiState.dragStart) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const endX = (ev.clientX - rect.left) * scaleX;
    const endY = (ev.clientY - rect.top) * scaleY;
    const x = Math.min(uiState.dragStart.x, endX);
    const y = Math.min(uiState.dragStart.y, endY);
    const width = Math.abs(endX - uiState.dragStart.x);
    const height = Math.abs(endY - uiState.dragStart.y);
    uiState.dragStart = null;

    if (width >= 6 && height >= 6) {
      uiState.manualBoxes.push({ x, y, width, height, reason: "manual_educator_box" });
      uiState.redactedDataUrl = "";
      redrawEvidencePreview();
      syncUploadReady();
      if (output) {
        output.textContent = `تمت إضافة مربع طمس يدوي (الإجمالي: ${uiState.autoBoxes.length + uiState.manualBoxes.length}).`;
      }
    }
  });

  clearBtn?.addEventListener("click", () => {
    uiState.manualBoxes = [];
    uiState.redactedDataUrl = "";
    redrawEvidencePreview();
    syncUploadReady();
  });

  captureBtn?.addEventListener("click", async () => {
    if (output) output.textContent = "جاري التقاط الشاشة وفحص عناصر الهوية...";
    const res = await sendSwMessage({ type: "CAPTURE_VISIBLE_TAB" });
    if (!res?.ok || !res.dataUrl) {
      if (output) output.textContent = res?.error || "تعذّر التقاط الشاشة.";
      return;
    }

    const fetchRes = await fetch(res.dataUrl);
    const blob = await fetchRes.blob();
    const bitmap = await createImageBitmap(blob);
    uiState.capturedImageBitmap = bitmap;
    uiState.activePortal = res.activePortal;
    uiState.redactedDataUrl = "";

    if (canvas) {
      canvas.width = Math.min(bitmap.width, 960);
      canvas.height = Math.round((bitmap.height / bitmap.width) * canvas.width);
    }

    // Request auto-detected PII boxes + viewport metrics from active tab's content script
    uiState.autoBoxes = [];
    uiState.captureViewport = { dpr: 1, viewportWidth: 0, viewportHeight: 0 };
    if (res.activePortal?.tabId !== null && res.activePortal?.tabId !== undefined) {
      try {
        const boxRes = await chrome.tabs.sendMessage(res.activePortal.tabId, {
          type: "BRIDGE_COLLECT_PII_BOXES",
        });
        if (boxRes?.ok && Array.isArray(boxRes.boxes)) {
          uiState.autoBoxes = boxRes.boxes;
          uiState.captureViewport = {
            dpr: Number(boxRes.dpr) > 0 ? Number(boxRes.dpr) : 1,
            viewportWidth: Number(boxRes.viewportWidth) || 0,
            viewportHeight: Number(boxRes.viewportHeight) || 0,
          };
        }
      } catch {
        // Content script may not be loaded on transitional pages; manual boxes remain available
      }
    }

    redrawEvidencePreview();
    syncUploadReady();
    if (output) {
      output.textContent = `تم الالتقاط بنجاح (${uiState.autoBoxes.length} مربع طمس تلقائي). اسحب لإضافة طمس يدوي ثم اضغط «تطبيق الطمس المحلي».`;
    }
  });

  applyBtn?.addEventListener("click", async () => {
    if (!uiState.capturedImageBitmap) {
      if (output) output.textContent = "التقط الشاشة أولاً قبل تطبيق الطمس.";
      return;
    }
    const mode = byId("select-redaction-mode")?.value === "pixelate" ? "pixelate" : "solid";
    const bitmapDims = {
      width: uiState.capturedImageBitmap.width,
      height: uiState.capturedImageBitmap.height,
    };
    const previewDims = {
      width: canvas?.width || bitmapDims.width,
      height: canvas?.height || bitmapDims.height,
    };

    // Scale BOTH autoBoxes (CSS viewport -> full bitmap) and manualBoxes (preview canvas -> full bitmap)
    const scaledAutoBoxes = scaleViewportBoxesToBitmap(
      uiState.autoBoxes,
      uiState.captureViewport,
      bitmapDims
    );
    const scaledManualBoxes = scalePreviewBoxesToBitmap(
      uiState.manualBoxes,
      previewDims,
      bitmapDims
    );
    const allBitmapBoxes = [...scaledAutoBoxes, ...scaledManualBoxes];

    const result = await redactImageWithOffscreenCanvas(
      uiState.capturedImageBitmap,
      allBitmapBoxes,
      mode
    );
    if (result.blob) {
      uiState.redactedDataUrl = await blobToDataUrl(result.blob);
    }
    syncUploadReady();
    if (output) {
      output.textContent = `تم الطمس المحلي غير القابل للعكس لـ ${result.redactedBoxCount} منطقة (${mode}).`;
    }
  });

  uploadBtn?.addEventListener("click", async () => {
    if (!uiState.redactedDataUrl || !confirmChk?.checked) return;
    if (output) output.textContent = "جاري رفع الشاهد المطموس إلى سيرس...";
    const stdKey = String(byId("input-standard-key")?.value ?? "").trim();
    const res = await sendSwMessage({
      type: "SUBMIT_EVIDENCE_CAPTURE",
      payload: {
        portal: uiState.activePortal?.portal || "noor",
        titleAr: String(byId("input-evidence-title")?.value ?? "").trim() || "شاهد ملتقط عبر جسر سيرس",
        imageDataUrl: uiState.redactedDataUrl,
        piiRedactedConfirmed: true,
        piiRedactedCount: uiState.autoBoxes.length + uiState.manualBoxes.length,
        standardKeys: stdKey ? [stdKey] : [],
      },
    });
    if (output) {
      output.textContent = res?.ok
        ? `تم حفظ الشاهد بنجاح في مكتبة الشواهد (#${res.data?.assetId ?? "OK"}).`
        : `تعذّر الرفع: ${res?.error || res?.reason || res?.status}`;
    }
  });
}

// ─── Tab 2: KPI Sync (AGGREGATES_ONLY) ──────────────────────────────────────

function setupKpiHandlers() {
  const probeBtn = byId("btn-probe-kpi");
  const syncBtn = byId("btn-sync-kpi");
  const rowsVal = byId("kpi-rows-val");
  const piiVal = byId("kpi-pii-val");
  const output = byId("kpi-output");

  probeBtn?.addEventListener("click", async () => {
    if (!uiState.activePortal?.supported || uiState.activePortal.tabId === null) {
      if (output) output.textContent = "يرجى فتح بوابة مدرستي أو نور أولاً.";
      return;
    }

    try {
      const res = await chrome.tabs.sendMessage(uiState.activePortal.tabId, {
        type: "BRIDGE_PROBE_AND_EXTRACT",
        portal: uiState.activePortal.portal,
        selectorPack: uiState.selectorPack,
      });

      if (res?.canary?.circuitBreakerTripped) {
        showBanner(res.fallbackNoticeAr, true);
        if (output) output.textContent = res.fallbackNoticeAr;
        await sendSwMessage({
          type: "REPORT_CANARY_ALERT",
          payload: {
            portal: uiState.activePortal.portal,
            canaryScore: res.canary.score,
            failedAnchors: res.canary.missingAnchors,
          },
        });
        return;
      }

      if (!res?.ok) {
        if (output) output.textContent = res?.authState?.messageAr || "تعذّر الفحص.";
        return;
      }

      uiState.lastKpiPayload = {
        portal: uiState.activePortal.portal,
        metrics: {
          detectedTableRows: res.aggregates?.detectedTableRows ?? 0,
        },
        itemCount: res.aggregates?.detectedTableRows ?? 0,
        piiRedactedCount: res.aggregates?.piiNodesFlaggedForLocalMasking ?? 0,
      };
      if (rowsVal) rowsVal.textContent = String(uiState.lastKpiPayload.itemCount);
      if (piiVal) piiVal.textContent = String(uiState.lastKpiPayload.piiRedactedCount);
      if (syncBtn) syncBtn.disabled = false;
      if (output) output.textContent = "تم فحص المؤشرات الإجمالية بنجاح — جاهز للمزامنة.";
    } catch {
      if (output) output.textContent = "أعد تحميل تبويب البوابة ثم حاول مرة أخرى.";
    }
  });

  syncBtn?.addEventListener("click", async () => {
    if (!uiState.lastKpiPayload) return;
    const res = await sendSwMessage({
      type: "SUBMIT_KPI_SYNC",
      payload: uiState.lastKpiPayload,
    });
    if (output) {
      output.textContent = res?.ok
        ? "تمت مزامنة المؤشرات الإجمالية بنجاح (AGGREGATES_ONLY)."
        : `تعذّرت المزامنة: ${res?.error || res?.status}`;
    }
  });
}

// ─── Tab 3: Hadori + Faris Local Join Bridge ────────────────────────────────

function setupHadoriHandlers() {
  const permBtn = byId("btn-request-downloads");
  const joinBtn = byId("btn-join-hadori");
  const syncBtn = byId("btn-sync-hadori");
  const summaryBox = byId("hadori-summary-box");
  const output = byId("hadori-output");

  // Direct click gesture -> SW invokes chrome.permissions.request synchronously before any await
  permBtn?.addEventListener("click", async () => {
    const res = await sendSwMessage({ type: "REQUEST_DOWNLOADS_PERMISSION" });
    const label = byId("downloads-perm-label");
    if (label) {
      label.textContent = res?.granted
        ? "إذن التنزيلات الاختياري: مفعّل"
        : "إذن التنزيلات الاختياري: لم يُمنح";
    }
  });

  joinBtn?.addEventListener("click", () => {
    try {
      const hadoriText = String(byId("textarea-hadori-json")?.value ?? "[]").trim() || "[]";
      const farisText = String(byId("textarea-faris-json")?.value ?? "[]").trim() || "[]";
      const hadoriRows = JSON.parse(hadoriText);
      const farisRows = JSON.parse(farisText);

      const joined = joinHadoriWithFarisByNationalId(hadoriRows, farisRows);
      uiState.lastHadoriJoin = { hadoriRows, farisRows, joined };

      if (summaryBox) {
        summaryBox.hidden = false;
        summaryBox.textContent = `إجمالي الكوادر: ${joined.summary.totalStaff} | غياب: ${joined.summary.absentCount} | تأخر صافي: ${joined.summary.lateCount} (${joined.summary.totalNetLateMinutes} د) | استئذانات فارس المخصومة: ${joined.summary.approvedPermissionsCount} | حصص الانتظار المقترحة: ${joined.summary.waitingSlotsSuggested} | رموز مقنّعة: ${joined.records.map((r) => r.staffRef).join("، ")}`;
      }
      if (syncBtn) syncBtn.disabled = false;
      if (output) output.textContent = "تم الدمج محلياً وتقنيع جميع أرقام الهوية (٠ هوية خام).";
    } catch {
      if (output) output.textContent = "تأكد من صحة صيغة JSON المدخلة لحضوري وفارس.";
    }
  });

  syncBtn?.addEventListener("click", async () => {
    if (!uiState.lastHadoriJoin) return;
    const res = await sendSwMessage({
      type: "SUBMIT_HADORI_SYNC",
      payload: {
        hadoriRows: uiState.lastHadoriJoin.hadoriRows,
        farisRows: uiState.lastHadoriJoin.farisRows,
      },
    });
    if (output) {
      output.textContent = res?.ok
        ? "تم إرسال ملخص حضوري وفارس المرمّز إلى سيرس بنجاح."
        : `تعذّر الإرسال: ${res?.error || res?.status}`;
    }
  });
}

// ─── Tab 4: Human-Confirmed Assisted Pre-Fill (NEVER clicks Save) ───────────

function setupPrefillHandlers() {
  const dryRunBtn = byId("btn-prefill-dryrun");
  const applyBtn = byId("btn-prefill-apply");
  const confirmChk = byId("chk-human-confirm");
  const summaryBox = byId("prefill-summary-box");
  const output = byId("prefill-output");

  function syncApplyReady() {
    if (applyBtn) {
      applyBtn.disabled = !(uiState.lastPrefillDryRun && confirmChk?.checked);
    }
  }

  confirmChk?.addEventListener("change", syncApplyReady);

  async function runPrefill(dryRun) {
    if (!uiState.activePortal?.supported || uiState.activePortal.tabId === null) {
      if (output) output.textContent = "يرجى فتح صفحة رصد الدرجات في نظام نور أولاً.";
      return;
    }

    let records = [];
    try {
      const raw = String(byId("textarea-prefill-json")?.value ?? "[]").trim() || "[]";
      records = JSON.parse(raw);
    } catch {
      if (output) output.textContent = "تأكد من صحة صيغة JSON لكشف الدرجات.";
      return;
    }

    const expectedColumnMax = Number(byId("input-expected-max")?.value ?? 20);
    const res = await chrome.tabs.sendMessage(uiState.activePortal.tabId, {
      type: "BRIDGE_ASSISTED_PREFILL",
      portal: uiState.activePortal.portal,
      selectorPack: uiState.selectorPack,
      records,
      expectedColumnMax,
      dryRun,
      humanConfirmed: Boolean(confirmChk?.checked),
    });

    if (res?.canary?.circuitBreakerTripped) {
      showBanner(res.fallbackNoticeAr, true);
      if (output) output.textContent = res.fallbackNoticeAr;
      return;
    }

    if (!res?.ok) {
      if (output) output.textContent = res?.error || "تعذّر تنفيذ التعبئة المساعدة.";
      return;
    }

    const s = res.summary;
    if (summaryBox && s) {
      summaryBox.hidden = false;
      summaryBox.textContent = `مطابقة برقم الهوية: ${s.matchedCount} | غير متطابق: ${s.unmatchedCount} | خلايا فارغة محفوظة (SKIP_EMPTY): ${s.blankCellsSkipped} | تعارض درجة عظمى: ${s.maxScoreMismatches} | النقر على حفظ: 0 (محظور برمجياً)`;
    }

    if (dryRun) {
      uiState.lastPrefillDryRun = s;
      syncApplyReady();
      if (output) output.textContent = "اكتملت المعاينة — فعّل الإقرار البشري ثم انقر «تعبئة الحقول (بدون حفظ)».";
    } else {
      await sendSwMessage({
        type: "SUBMIT_PREFILL_AUDIT",
        payload: {
          portal: uiState.activePortal.portal,
          neverAutoClickSave: true,
          humanConfirmed: true,
          matchedCount: s.matchedCount,
          unmatchedCount: s.unmatchedCount,
          blankCellsSkipped: s.blankCellsSkipped,
          maxScoreMismatchCount: s.maxScoreMismatches,
        },
      });
      if (output) {
        output.textContent = "تمت التعبئة وتظليل الحقول بالأخضر الفاتح — يرجى المراجعة والنقر على «حفظ» يدوياً داخل البوابة.";
      }
    }
  }

  dryRunBtn?.addEventListener("click", async () => await runPrefill(true));
  applyBtn?.addEventListener("click", async () => await runPrefill(false));
}

// ─── Initialization ─────────────────────────────────────────────────────────

async function refreshState() {
  const state = await sendSwMessage({ type: "GET_COMPANION_STATE" });
  if (!state?.ok) return;
  uiState.activePortal = state.activePortal;
  uiState.selectorPack = state.selectorPack;
  renderPairingStatus(state);
  renderActivePortal(state.activePortal, state.authState);
}

function setupPairingHandlers() {
  const form = byId("pairing-form");
  const disconnectBtn = byId("btn-disconnect");
  const refreshPortalBtn = byId("btn-refresh-portal");

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const apiBaseUrl = String(byId("input-api-base")?.value ?? "").trim();
    const pairingToken = String(byId("input-pairing-token")?.value ?? "").trim();
    const res = await sendSwMessage({
      type: "SET_PAIRING_CONFIG",
      apiBaseUrl,
      pairingToken,
    });
    if (!res?.ok) {
      showBanner(res?.error || "تعذّر حفظ رمز الربط.", true);
      return;
    }
    const tokenInput = byId("input-pairing-token");
    if (tokenInput) tokenInput.value = "";
    showBanner("", false);
    await refreshState();
  });

  disconnectBtn?.addEventListener("click", async () => {
    await sendSwMessage({ type: "DISCONNECT_PAIRING" });
    await refreshState();
  });

  refreshPortalBtn?.addEventListener("click", async () => {
    await refreshState();
  });
}

async function bootstrapSidePanel() {
  setupTabs();
  setupPairingHandlers();
  setupEvidenceHandlers();
  setupKpiHandlers();
  setupHadoriHandlers();
  setupPrefillHandlers();
  await refreshState();
}

document.addEventListener("DOMContentLoaded", () => {
  bootstrapSidePanel();
});

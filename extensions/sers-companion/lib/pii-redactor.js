/**
 * SERS Companion — Local Saudi PII Redactor, OffscreenCanvas Masker & Hadori+Faris Joiner
 * Runs 100% locally on-device (Side Panel / Service Worker / Node Vitest) before any byte leaves the browser.
 * Pure ESM with zero external dependencies and zero remote calls.
 */

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_INDIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

const DIGIT_CLASS = "[0-9\\u0660-\\u0669\\u06F0-\\u06F9]";
const ID_LEAD_CLASS = "[12\\u0661\\u0662\\u06F1\\u06F2]";
const FIVE_CLASS = "[5\\u0665\\u06F5]";
const ZERO_CLASS = "[0\\u0660\\u06F0]";
const NINE_CLASS = "[9\\u0669\\u06F9]";
const SIX_CLASS = "[6\\u0666\\u06F6]";

// Saudi IBAN: SA followed by 22 digits (allowing spaces/hyphens)
const SAUDI_IBAN_REGEX = new RegExp(
  `\\bSA(?:[\\s-]?${DIGIT_CLASS}){22}\\b`,
  "gi"
);

// Emails
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// Saudi Mobile Numbers: +966 5X XXX XXXX, 00966 5X XXX XXXX, 05X-XXX-XXXX, 9665XXXXXXXX
const SAUDI_PHONE_REGEX = new RegExp(
  `(?:(?:\\+|${ZERO_CLASS}{2})${NINE_CLASS}${SIX_CLASS}${SIX_CLASS}[\\s-]?|${NINE_CLASS}${SIX_CLASS}${SIX_CLASS}[\\s-]?|${ZERO_CLASS})${FIVE_CLASS}(?:[\\s-]?${DIGIT_CLASS}){8}(?!${DIGIT_CLASS})`,
  "g"
);

// Saudi National / Iqama ID: 10 digits starting with 1 or 2, optional spaces/dashes between digit groups,
// optionally preceded by a colon or Arabic label separator
const SAUDI_NATIONAL_ID_REGEX = new RegExp(
  `(?<!${DIGIT_CLASS})${ID_LEAD_CLASS}(?:[\\s-]?${DIGIT_CLASS}){9}(?!${DIGIT_CLASS})`,
  "g"
);

// Contextual Arabic student / guardian / employee names (2 to 5 Arabic name tokens following label, single-line safe)
const ARABIC_NAME_LABEL_REGEX =
  /(اسم[ \t]+الطالبة?|الطالبة?|ولي[ \t]+الأمر|اسم[ \t]+ولي[ \t]+الأمر|الوالد|الوالدة|اسم[ \t]+المعلمة?|المعلمة?|اسم[ \t]+الموظفة?)([ \t]*[:：\-][ \t]*)([\u0621-\u064A\u0671-\u06D3]+(?:[ \t]+[\u0621-\u064A\u0671-\u06D3]+){1,4})/g;

// Contextual Arabic school name (single-line safe)
const ARABIC_SCHOOL_LABEL_REGEX =
  /(اسم[ \t]+المدرسة|المدرسة)([ \t]*[:：\-][ \t]*)([\u0621-\u064A\u0671-\u06D30-9\u0660-\u0669]+(?:[ \t]+[\u0621-\u064A\u0671-\u06D30-9\u0660-\u0669]+){0,5})/g;

/**
 * Converts Arabic-Indic and Eastern Arabic digits into ASCII 0-9.
 * @param {string} input
 * @returns {string}
 */
export function toWesternDigits(input) {
  if (typeof input !== "string") return "";
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const arIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (arIdx !== -1) {
      out += String(arIdx);
      continue;
    }
    const faIdx = PERSIAN_INDIC_DIGITS.indexOf(ch);
    if (faIdx !== -1) {
      out += String(faIdx);
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Extracts a normalized 10-digit Saudi National/Iqama ID if present, otherwise returns null.
 * @param {string | number | null | undefined} value
 * @returns {string | null}
 */
export function extractTenDigitNationalId(value) {
  if (value === null || value === undefined) return null;
  const western = toWesternDigits(String(value));
  const digits = western.replace(/\D+/g, "");
  if (digits.length === 10 && (digits.startsWith("1") || digits.startsWith("2"))) {
    return digits;
  }
  return null;
}

/**
 * Normalizes Arabic personal names for fuzzy local comparison:
 * - أ / إ / آ / ٱ -> ا
 * - ة -> ه
 * - ى -> ي
 * - Strips tashkeel diacritics & tatweel
 * - Strips standalone patronymic connectors (بن / بنت / ابن / ابنة)
 * @param {string} name
 * @returns {string}
 */
export function normalizeArabicNameForMatch(name) {
  if (typeof name !== "string") return "";
  return name
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/(?:^|\s)(?:بن|بنت|ابن|ابنه)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Strips Saudi PII from arbitrary text (National/Iqama IDs in Western & Arabic-Indic digits,
 * Saudi mobile numbers, email addresses, Saudi IBANs, and labeled Arabic student/guardian/school names).
 * @param {string} text
 * @returns {string}
 */
export function redactSaudiPiiText(text) {
  if (typeof text !== "string" || text.length === 0) return "";

  let redacted = text;
  // 1. IBAN before phone/ID so 22-digit IBAN segments are matched as a single token
  redacted = redacted.replace(SAUDI_IBAN_REGEX, "[REDACTED_IBAN]");
  // 2. Emails
  redacted = redacted.replace(EMAIL_REGEX, "[REDACTED_EMAIL]");
  // 3. Saudi mobile numbers before generic 10-digit IDs
  redacted = redacted.replace(SAUDI_PHONE_REGEX, "[REDACTED_PHONE]");
  // 4. Saudi National / Iqama 10-digit IDs (including spaced, dashed, colon-prefixed, Arabic-Indic)
  redacted = redacted.replace(SAUDI_NATIONAL_ID_REGEX, "[REDACTED_ID]");
  // 5. Labeled Arabic student / guardian / staff names
  redacted = redacted.replace(
    ARABIC_NAME_LABEL_REGEX,
    (_full, label, sep) => `${label}${sep}[REDACTED_NAME]`
  );
  // 6. Labeled Arabic school names
  redacted = redacted.replace(
    ARABIC_SCHOOL_LABEL_REGEX,
    (_full, label, sep) => `${label}${sep}[REDACTED_SCHOOL]`
  );

  return redacted;
}

/**
 * Inspects text for any Saudi PII and reports match categories.
 * @param {string} text
 * @returns {{ hasPii: boolean, matchedTypes: string[] }}
 */
export function detectSaudiPiiTypes(text) {
  if (typeof text !== "string" || text.length === 0) {
    return { hasPii: false, matchedTypes: [] };
  }
  const matchedTypes = [];
  if (new RegExp(SAUDI_IBAN_REGEX.source, "i").test(text)) {
    matchedTypes.push("saudi_iban");
  }
  if (new RegExp(EMAIL_REGEX.source).test(text)) {
    matchedTypes.push("email");
  }
  if (new RegExp(SAUDI_PHONE_REGEX.source).test(text)) {
    matchedTypes.push("saudi_mobile");
  }
  if (new RegExp(SAUDI_NATIONAL_ID_REGEX.source).test(text)) {
    matchedTypes.push("saudi_national_id");
  }
  if (new RegExp(ARABIC_NAME_LABEL_REGEX.source).test(text)) {
    matchedTypes.push("arabic_person_name");
  }
  if (new RegExp(ARABIC_SCHOOL_LABEL_REGEX.source).test(text)) {
    matchedTypes.push("arabic_school_name");
  }
  return { hasPii: matchedTypes.length > 0, matchedTypes };
}

/**
 * Flags text entries containing Saudi PII and returns padded bounding boxes for OffscreenCanvas redaction.
 * @param {Array<{
 *   text?: string,
 *   x?: number,
 *   y?: number,
 *   width?: number,
 *   height?: number,
 *   rect?: { x?: number, y?: number, left?: number, top?: number, width?: number, height?: number },
 *   fieldType?: string
 * }>} entries
 * @returns {Array<{ x: number, y: number, width: number, height: number, reason: string, matchedTypes: string[] }>}
 */
export function detectPiiTextNodes(entries) {
  if (!Array.isArray(entries)) return [];
  const boxes = [];
  const pad = 2;

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const text = typeof entry.text === "string" ? entry.text : "";
    const detection = detectSaudiPiiTypes(text);
    const forcedTypes = [];

    if (
      entry.fieldType === "student_name" ||
      entry.fieldType === "guardian_name" ||
      entry.fieldType === "national_id" ||
      entry.fieldType === "school_name" ||
      entry.fieldType === "phone" ||
      entry.fieldType === "email"
    ) {
      forcedTypes.push(entry.fieldType);
    }

    const combinedTypes = Array.from(new Set([...detection.matchedTypes, ...forcedTypes]));
    if (combinedTypes.length === 0) continue;

    const r = entry.rect ?? entry;
    const rawX = Number(r.x ?? r.left ?? 0);
    const rawY = Number(r.y ?? r.top ?? 0);
    const rawW = Number(r.width ?? 0);
    const rawH = Number(r.height ?? 0);

    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
      continue;
    }

    boxes.push({
      x: Math.max(0, Math.floor(rawX - pad)),
      y: Math.max(0, Math.floor(rawY - pad)),
      width: Math.ceil(rawW + pad * 2),
      height: Math.ceil(rawH + pad * 2),
      reason: combinedTypes.join(","),
      matchedTypes: combinedTypes,
    });
  }

  return boxes;
}

/**
 * Scales redaction bounding boxes by (scaleX, scaleY) and clamps to optional destination bounds.
 * Ensures HiDPI and downscaled preview canvases map auto & manual PII boxes to exact pixel coordinates.
 *
 * @param {Array<{ x: number, y: number, width: number, height: number, reason?: string, matchedTypes?: string[] }>} boxes
 * @param {number} scaleX
 * @param {number} scaleY
 * @param {number} [maxWidth]
 * @param {number} [maxHeight]
 */
export function scaleRedactionBoxes(boxes, scaleX, scaleY, maxWidth, maxHeight) {
  if (!Array.isArray(boxes) || boxes.length === 0) return [];
  const sx = Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1;
  const sy = Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1;
  const hasMaxW = Number.isFinite(maxWidth) && maxWidth > 0;
  const hasMaxH = Number.isFinite(maxHeight) && maxHeight > 0;

  const scaled = [];
  for (const box of boxes) {
    if (!box || typeof box !== "object") continue;
    const rawX = Math.max(0, Math.floor(Number(box.x ?? 0) * sx));
    const rawY = Math.max(0, Math.floor(Number(box.y ?? 0) * sy));
    const rawW = Math.ceil(Number(box.width ?? 0) * sx);
    const rawH = Math.ceil(Number(box.height ?? 0) * sy);
    const clampedX = hasMaxW ? Math.min(rawX, maxWidth) : rawX;
    const clampedY = hasMaxH ? Math.min(rawY, maxHeight) : rawY;
    const clampedW = hasMaxW ? Math.min(rawW, Math.max(0, maxWidth - clampedX)) : rawW;
    const clampedH = hasMaxH ? Math.min(rawH, Math.max(0, maxHeight - clampedY)) : rawH;
    if (clampedW <= 0 || clampedH <= 0) continue;

    scaled.push({
      ...box,
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    });
  }
  return scaled;
}

/**
 * Scales CSS-viewport auto-detected PII boxes into full captured bitmap pixel coordinates.
 * Uses bitmapWidth / viewportWidth when viewport metrics are available, falling back to DPR.
 *
 * @param {Array<{ x: number, y: number, width: number, height: number, reason?: string }>} boxes
 * @param {{ dpr?: number, viewportWidth?: number, viewportHeight?: number }} viewport
 * @param {{ width: number, height: number }} bitmap
 */
export function scaleViewportBoxesToBitmap(boxes, viewport = {}, bitmap = { width: 0, height: 0 }) {
  const dpr = Number(viewport?.dpr) > 0 ? Number(viewport.dpr) : 1;
  const vw = Number(viewport?.viewportWidth) || 0;
  const vh = Number(viewport?.viewportHeight) || 0;
  const bw = Number(bitmap?.width) || 0;
  const bh = Number(bitmap?.height) || 0;

  const scaleX = vw > 0 && bw > 0 ? bw / vw : dpr;
  const scaleY = vh > 0 && bh > 0 ? bh / vh : dpr;
  return scaleRedactionBoxes(boxes, scaleX, scaleY, bw > 0 ? bw : undefined, bh > 0 ? bh : undefined);
}

/**
 * Scales manual redaction boxes drawn on the downscaled Side Panel preview canvas
 * into full captured bitmap pixel coordinates.
 *
 * @param {Array<{ x: number, y: number, width: number, height: number, reason?: string }>} boxes
 * @param {{ width: number, height: number }} preview
 * @param {{ width: number, height: number }} bitmap
 */
export function scalePreviewBoxesToBitmap(
  boxes,
  preview = { width: 0, height: 0 },
  bitmap = { width: 0, height: 0 }
) {
  const pw = Number(preview?.width) || 0;
  const ph = Number(preview?.height) || 0;
  const bw = Number(bitmap?.width) || 0;
  const bh = Number(bitmap?.height) || 0;

  const scaleX = pw > 0 && bw > 0 ? bw / pw : 1;
  const scaleY = ph > 0 && bh > 0 ? bh / ph : 1;
  return scaleRedactionBoxes(boxes, scaleX, scaleY, bw > 0 ? bw : undefined, bh > 0 ? bh : undefined);
}

/**
 * Scales CSS-viewport auto-detected PII boxes into Side Panel preview canvas coordinates
 * so educators see exact redaction overlay alignment before applying irreversible masking.
 *
 * @param {Array<{ x: number, y: number, width: number, height: number, reason?: string }>} boxes
 * @param {{ dpr?: number, viewportWidth?: number, viewportHeight?: number }} viewport
 * @param {{ width: number, height: number }} preview
 * @param {{ width?: number, height?: number }} [bitmap]
 */
export function scaleViewportBoxesToPreview(
  boxes,
  viewport = {},
  preview = { width: 0, height: 0 },
  bitmap = {}
) {
  const pw = Number(preview?.width) || 0;
  const ph = Number(preview?.height) || 0;
  const vw = Number(viewport?.viewportWidth) || 0;
  const vh = Number(viewport?.viewportHeight) || 0;
  const bw = Number(bitmap?.width) || 0;
  const bh = Number(bitmap?.height) || 0;
  const dpr = Number(viewport?.dpr) > 0 ? Number(viewport.dpr) : 1;

  const scaleX =
    vw > 0 && pw > 0
      ? pw / vw
      : bw > 0 && pw > 0
        ? (dpr * pw) / bw
        : 1;
  const scaleY =
    vh > 0 && ph > 0
      ? ph / vh
      : bh > 0 && ph > 0
        ? (dpr * ph) / bh
        : 1;

  return scaleRedactionBoxes(boxes, scaleX, scaleY, pw > 0 ? pw : undefined, ph > 0 ? ph : undefined);
}

/**
 * Pure-JS RGBA buffer redaction for Node/Vitest or fallback environments.
 * Overwrites pixel bytes irreversibly so zero original pixels survive inside redacted boxes.
 * @param {Uint8ClampedArray | Uint8Array} data
 * @param {number} width
 * @param {number} height
 * @param {Array<{ x: number, y: number, width: number, height: number }>} boxes
 * @param {"solid" | "pixelate"} mode
 * @returns {Uint8ClampedArray}
 */
function redactRgbaBufferInPlace(data, width, height, boxes, mode) {
  const out = new Uint8ClampedArray(data);
  const blockSize = 8;

  for (const box of boxes) {
    const x0 = Math.max(0, Math.min(width, Math.floor(box.x)));
    const y0 = Math.max(0, Math.min(height, Math.floor(box.y)));
    const x1 = Math.max(x0, Math.min(width, Math.ceil(box.x + box.width)));
    const y1 = Math.max(y0, Math.min(height, Math.ceil(box.y + box.height)));

    if (mode === "pixelate") {
      for (let by = y0; by < y1; by += blockSize) {
        for (let bx = x0; bx < x1; bx += blockSize) {
          const bxEnd = Math.min(x1, bx + blockSize);
          const byEnd = Math.min(y1, by + blockSize);
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let sumA = 0;
          let count = 0;

          for (let py = by; py < byEnd; py += 1) {
            for (let px = bx; px < bxEnd; px += 1) {
              const idx = (py * width + px) * 4;
              sumR += out[idx];
              sumG += out[idx + 1];
              sumB += out[idx + 2];
              sumA += out[idx + 3];
              count += 1;
            }
          }

          if (count === 0) continue;
          const avgR = Math.round(sumR / count);
          const avgG = Math.round(sumG / count);
          const avgB = Math.round(sumB / count);
          const avgA = Math.round(sumA / count);

          for (let py = by; py < byEnd; py += 1) {
            for (let px = bx; px < bxEnd; px += 1) {
              const idx = (py * width + px) * 4;
              out[idx] = avgR;
              out[idx + 1] = avgG;
              out[idx + 2] = avgB;
              out[idx + 3] = avgA;
            }
          }
        }
      }
    } else {
      // Irreversible solid opaque slate-ink mask (#0F172A)
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const idx = (py * width + px) * 4;
          out[idx] = 15;
          out[idx + 1] = 23;
          out[idx + 2] = 42;
          out[idx + 3] = 255;
        }
      }
    }
  }

  return out;
}

/**
 * Applies irreversible solid or pixelated redaction rectangles on OffscreenCanvas
 * (with pure-JS RGBA buffer fallback for headless/Node test environments) BEFORE any byte leaves the device.
 *
 * @param {ImageBitmap | HTMLCanvasElement | OffscreenCanvas | { width: number, height: number, data: Uint8ClampedArray | Uint8Array }} imageBitmapOrCanvas
 * @param {Array<{ x: number, y: number, width: number, height: number, reason?: string }>} boxes
 * @param {"solid" | "pixelate"} [mode="solid"]
 * @returns {Promise<{
 *   width: number,
 *   height: number,
 *   mode: "solid" | "pixelate",
 *   redactedBoxCount: number,
 *   irreversible: true,
 *   canvas?: OffscreenCanvas,
 *   blob?: Blob,
 *   data?: Uint8ClampedArray
 * }>}
 */
export async function redactImageWithOffscreenCanvas(
  imageBitmapOrCanvas,
  boxes = [],
  mode = "solid"
) {
  if (!imageBitmapOrCanvas || typeof imageBitmapOrCanvas !== "object") {
    throw new Error("INVALID_IMAGE_SOURCE: expected ImageBitmap, Canvas, or RGBA pixel buffer");
  }
  const normalizedMode = mode === "pixelate" ? "pixelate" : "solid";
  const safeBoxes = Array.isArray(boxes)
    ? boxes.filter((b) => b && Number(b.width) > 0 && Number(b.height) > 0)
    : [];

  const width = Number(imageBitmapOrCanvas.width);
  const height = Number(imageBitmapOrCanvas.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("INVALID_IMAGE_DIMENSIONS: width and height must be positive numbers");
  }

  // Browser / Worker OffscreenCanvas path
  const isRawBuffer =
    "data" in imageBitmapOrCanvas &&
    (imageBitmapOrCanvas.data instanceof Uint8ClampedArray ||
      imageBitmapOrCanvas.data instanceof Uint8Array);

  if (!isRawBuffer && typeof globalThis.OffscreenCanvas === "function") {
    const canvas = new globalThis.OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("OFFSCREEN_CANVAS_2D_UNAVAILABLE");
    }
    ctx.drawImage(imageBitmapOrCanvas, 0, 0, width, height);

    if (normalizedMode === "pixelate") {
      const imageData = ctx.getImageData(0, 0, width, height);
      const masked = redactRgbaBufferInPlace(
        imageData.data,
        width,
        height,
        safeBoxes,
        "pixelate"
      );
      imageData.data.set(masked);
      ctx.putImageData(imageData, 0, 0);
    } else {
      for (const box of safeBoxes) {
        const bx = Math.max(0, Math.floor(box.x));
        const by = Math.max(0, Math.floor(box.y));
        const bw = Math.min(width - bx, Math.ceil(box.width));
        const bh = Math.min(height - by, Math.ceil(box.height));
        if (bw <= 0 || bh <= 0) continue;
        ctx.fillStyle = "#0F172A";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = "#D4AF37";
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1));
      }
    }

    const blob =
      typeof canvas.convertToBlob === "function"
        ? await canvas.convertToBlob({ type: "image/png" })
        : undefined;

    return {
      width,
      height,
      mode: normalizedMode,
      redactedBoxCount: safeBoxes.length,
      irreversible: true,
      canvas,
      blob,
    };
  }

  // Pure-JS RGBA buffer fallback (Node / Vitest)
  if (!isRawBuffer) {
    throw new Error("OFFSCREEN_CANVAS_UNAVAILABLE_FOR_NON_BUFFER_SOURCE");
  }

  const redactedData = redactRgbaBufferInPlace(
    imageBitmapOrCanvas.data,
    width,
    height,
    safeBoxes,
    normalizedMode
  );

  return {
    width,
    height,
    mode: normalizedMode,
    redactedBoxCount: safeBoxes.length,
    irreversible: true,
    data: redactedData,
  };
}

/**
 * Parses HH:MM (24-hour) into minutes since midnight.
 * @param {string | undefined} hhmm
 * @returns {number | null}
 */
function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const western = toWesternDigits(hhmm).trim();
  const m = western.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Local National-ID join between Hadori attendance records and Faris approved permissions/leaves.
 * - Subtracts approved Faris permissions (الاستئذانات) and approved full-day leaves from lateness/absence.
 * - Emits ONLY masked staff references (`STF-001`, `STF-002`, ...) so ZERO raw National IDs leave the device!
 *
 * @param {Array<{
 *   nationalId?: string | number,
 *   idNumber?: string | number,
 *   status?: "present" | "absent" | "late" | "excused" | string,
 *   lateMinutes?: number,
 *   checkInTime?: string,
 *   expectedStartTime?: string,
 *   periodCount?: number
 * }>} hadoriRows
 * @param {Array<{
 *   nationalId?: string | number,
 *   idNumber?: string | number,
 *   approved?: boolean,
 *   status?: string,
 *   permissionMinutes?: number,
 *   approvedMinutes?: number,
 *   permissionType?: "partial" | "full_day" | "استئذان" | "إجازة" | string
 * }>} farisRows
 */
export function joinHadoriWithFarisByNationalId(hadoriRows = [], farisRows = []) {
  const farisById = new Map();

  for (const row of Array.isArray(farisRows) ? farisRows : []) {
    if (!row || typeof row !== "object") continue;
    const nid = extractTenDigitNationalId(row.nationalId ?? row.idNumber);
    if (!nid) continue;

    const statusLower = String(row.status ?? "approved").toLowerCase();
    const isApproved =
      row.approved === true ||
      (row.approved !== false &&
        (statusLower === "approved" ||
          statusLower === "معتمد" ||
          statusLower === "مقبول"));

    if (!isApproved) continue;

    const prev = farisById.get(nid) ?? {
      approvedPermissionMinutes: 0,
      hasFullDayLeave: false,
      approvedCount: 0,
    };

    const typeStr = String(row.permissionType ?? "partial").toLowerCase();
    const isFullDay =
      typeStr === "full_day" ||
      typeStr === "leave" ||
      typeStr.includes("إجازة") ||
      typeStr.includes("اجازة") ||
      typeStr.includes("كامل");

    const mins = Math.max(
      0,
      Number(row.permissionMinutes ?? row.approvedMinutes ?? 0) || 0
    );

    farisById.set(nid, {
      approvedPermissionMinutes: prev.approvedPermissionMinutes + mins,
      hasFullDayLeave: prev.hasFullDayLeave || isFullDay,
      approvedCount: prev.approvedCount + 1,
    });
  }

  const normalizedHadori = [];
  for (const row of Array.isArray(hadoriRows) ? hadoriRows : []) {
    if (!row || typeof row !== "object") continue;
    const nid = extractTenDigitNationalId(row.nationalId ?? row.idNumber);
    if (!nid) continue;
    normalizedHadori.push({ nid, row });
  }

  // Sort deterministically by internal National ID hash order (or ID string) BEFORE discarding raw IDs
  normalizedHadori.sort((a, b) => a.nid.localeCompare(b.nid));

  const records = [];
  let absentCount = 0;
  let lateCount = 0;
  let excusedCount = 0;
  let approvedPermissionsCount = 0;
  let totalNetLateMinutes = 0;
  let waitingSlotsSuggested = 0;

  for (let i = 0; i < normalizedHadori.length; i += 1) {
    const { nid, row } = normalizedHadori[i];
    const staffRef = `STF-${String(i + 1).padStart(3, "0")}`;
    const farisMatch = farisById.get(nid) ?? {
      approvedPermissionMinutes: 0,
      hasFullDayLeave: false,
      approvedCount: 0,
    };

    let rawLateMinutes = Math.max(0, Number(row.lateMinutes ?? 0) || 0);
    if (rawLateMinutes === 0 && row.checkInTime && row.expectedStartTime) {
      const checkIn = parseTimeToMinutes(row.checkInTime);
      const expected = parseTimeToMinutes(row.expectedStartTime);
      if (checkIn !== null && expected !== null && checkIn > expected) {
        rawLateMinutes = checkIn - expected;
      }
    }

    const rawStatus = String(row.status ?? "present").toLowerCase();
    const isAbsentRaw = rawStatus === "absent" || rawStatus === "غائب" || rawStatus === "غياب";

    let effectiveStatus = "present";
    let netLateMinutes = 0;
    let excusedByFaris = false;

    if (farisMatch.approvedCount > 0) {
      approvedPermissionsCount += farisMatch.approvedCount;
    }

    if (isAbsentRaw) {
      if (farisMatch.hasFullDayLeave) {
        effectiveStatus = "excused";
        excusedByFaris = true;
        excusedCount += 1;
      } else {
        effectiveStatus = "absent";
        absentCount += 1;
      }
    } else if (rawLateMinutes > 0 || rawStatus === "late" || rawStatus === "متأخر") {
      netLateMinutes = Math.max(0, rawLateMinutes - farisMatch.approvedPermissionMinutes);
      if (netLateMinutes === 0 && farisMatch.approvedPermissionMinutes > 0) {
        effectiveStatus = "excused";
        excusedByFaris = true;
        excusedCount += 1;
      } else if (netLateMinutes > 0) {
        effectiveStatus = "late";
        lateCount += 1;
        totalNetLateMinutes += netLateMinutes;
      } else {
        effectiveStatus = "present";
      }
    } else if (rawStatus === "excused" || rawStatus === "مستأذن") {
      effectiveStatus = "excused";
      excusedCount += 1;
    }

    const periodCount = Math.max(0, Number(row.periodCount ?? (isAbsentRaw ? 4 : 1)) || 0);
    const needsWaitingCoverage =
      isAbsentRaw || (effectiveStatus === "late" && netLateMinutes >= 30);

    if (needsWaitingCoverage) {
      waitingSlotsSuggested += Math.max(1, periodCount);
    }

    // Strict Zero-Raw-PII output object: NO nationalId, NO staffName
    records.push({
      staffRef,
      status: effectiveStatus,
      rawLateMinutes,
      approvedPermissionMinutes: farisMatch.approvedPermissionMinutes,
      netLateMinutes,
      excusedByFaris,
      needsWaitingCoverage,
      suggestedWaitingSlots: needsWaitingCoverage ? Math.max(1, periodCount) : 0,
    });
  }

  return {
    summary: {
      totalStaff: records.length,
      absentCount,
      lateCount,
      excusedCount,
      approvedPermissionsCount,
      totalNetLateMinutes,
      waitingSlotsSuggested,
      rawNationalIdsStripped: true,
    },
    records,
  };
}

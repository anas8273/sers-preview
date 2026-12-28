import qrcode from "qrcode-generator";

const DEFAULT_PUBLIC_VERIFY_ORIGIN = "https://sers.edu.sa";
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const utf8Encoder = new TextEncoder();

/**
 * Encodes a JavaScript string into exact RFC 3629 UTF-8 byte values (without BOM)
 * so Arabic names, titles, and URLs embedded in QR codes never degrade into
 * Latin-1 (`charCodeAt & 0xff`) mojibake.
 */
export function encodeQrUtf8Bytes(text: string): number[] {
  return Array.from(utf8Encoder.encode(String(text ?? "")));
}

// Configure qrcode-generator globally to emit UTF-8 byte payloads instead of Latin-1 truncation.
qrcode.stringToBytes = encodeQrUtf8Bytes;

/**
 * Creates a UTF-8 QR code instance using explicit 8-bit Byte mode.
 */
export function createUtf8QRCode(
  text: string,
  errorCorrectionLevel: "L" | "M" | "Q" | "H" = "M",
) {
  qrcode.stringToBytes = encodeQrUtf8Bytes;
  const qr = qrcode(0, errorCorrectionLevel);
  qr.addData(String(text ?? ""), "Byte");
  qr.make();
  return qr;
}

/**
 * Generates a data URL QR image encoding the provided string as valid UTF-8 bytes.
 */
export function generateQRDataURL(text: string, cellSize: number = 4): string {
  const qr = createUtf8QRCode(text, "M");
  return qr.createDataURL(cellSize, 0);
}

/**
 * Normalizes a 12-character public verification code:
 * - Converts Arabic-Indic (`٠-٩`) and Persian (`۰-۹`) numerals to ASCII digits (`0-9`)
 * - Strips hyphens, whitespace, BiDi directional marks, and non-alphanumeric separators
 * - Uppercases Latin letters
 */
export function normalizePublicVerifyCode12(raw: string): string {
  const normalizedDigits = String(raw ?? "").replace(/[٠-٩۰-۹]/g, ch => {
    const arIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (arIdx !== -1) return String(arIdx);
    const faIdx = EASTERN_PERSIAN_DIGITS.indexOf(ch);
    if (faIdx !== -1) return String(faIdx);
    return ch;
  });
  let compact = normalizedDigits
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();

  // Visually prefixed 16-char form like "SERS-A1B2-C3D4-E5F6" -> 12-char code "A1B2C3D4E5F6"
  if (compact.length === 16 && compact.startsWith("SERS")) {
    compact = compact.slice(4);
  }
  return compact;
}

/**
 * Formats a verification code cleanly into 4-character hyphenated groups (`XXXX-XXXX-XXXX`).
 */
export function formatVerifyCode12Display(raw: string): string {
  const clean = normalizePublicVerifyCode12(raw).slice(0, 12);
  if (!clean) return "";
  return clean.replace(/(.{4})(?=.)/g, "$1-");
}

function resolvePublicVerifyOrigin(origin?: string): string {
  const explicit = typeof origin === "string" ? origin.trim() : "";
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Fall through to safe default
    }
  }
  if (
    typeof window !== "undefined" &&
    typeof window.location?.origin === "string" &&
    /^https:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(window.location.origin)
  ) {
    return window.location.origin;
  }
  return DEFAULT_PUBLIC_VERIFY_ORIGIN;
}

/**
 * Builds the canonical public `/verify/:code` URL for a 12-character verification code.
 */
export function buildPublicVerifyUrl(code12: string, origin?: string): string {
  const baseOrigin = resolvePublicVerifyOrigin(origin);
  const canonical = normalizePublicVerifyCode12(code12);
  if (!canonical) {
    return `${baseOrigin}/verify`;
  }
  return `${baseOrigin}/verify/${encodeURIComponent(canonical)}`;
}


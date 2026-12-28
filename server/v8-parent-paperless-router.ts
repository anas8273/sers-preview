/**
 * SERS v8.1-S10a — Paperless School (`KS-06`), Parent Action Portal (`/p/action/:token`)
 * & PDPL Parent Disclosure Privacy Wall (`parent_disclosure_packets`) Backend tRPC Router.
 *
 * Locked security, PDPL & Saudi MoE invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org procedures.
 * - Cross-org IDOR isolation: every packet, student alias, and absence excuse lookup filters strictly
 *   by `organizationId`.
 * - Privacy Wall (`LOG-05, 07, 26`): `createDisclosurePacket` AND `getPublicActionPacket` AND
 *   `exportSignedReceiptPdf` enforce `containsMedicalDiagnosisLeak` (zero raw clinical diagnoses)
 *   and block raw 10-digit National/Iqama IDs in parent-facing payloads.
 * - Zero internal notes / zero internal user IDs exposed on `/p/action/:token`.
 * - Atomic double-sign lock (`409 CONFLICT`): `submitParentSignature` computes SHA-256 over the
 *   sanitized SVG signature and performs an atomic conditional MySQL `UPDATE ... WHERE status = 'pending'
 *   AND signedAt IS NULL` so sequential or concurrent `Promise.all` double-signs yield EXACTLY 1 success
 *   and 1 clean `CONFLICT` (`PACKET_ALREADY_SIGNED`).
 * - Public endpoints (`getPublicActionPacket`, `submitParentSignature`, `submitParentAbsenceExcuse`)
 *   are strictly rate-limited via `createPublicOutputRateLimiter`.
 * - Signed PDF receipts use independent `headerMode: "commercial"` & `showMinistryLogo: false`
 *   (zero MoE impersonation, zero deprecated school titles).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  parentAbsenceExcuses,
  parentDisclosurePackets,
  type ParentAbsenceExcuse,
  type ParentDisclosurePacket,
} from "../drizzle/launch-ops";
import { auditLogs } from "../drizzle/schema";
import { schoolStudentAliases } from "../drizzle/school-health";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  buildParentActionPath,
  createDisclosurePacketInputSchema,
  MAX_SIGNATURE_SVG_CHARS,
  PAPERLESS_ALREADY_SIGNED_CODE,
  PAPERLESS_DIAGNOSIS_LEAK_CODE,
  PAPERLESS_PACKET_UNAVAILABLE_CODE,
  PAPERLESS_TOOL_BY_KIND,
  PAPERLESS_TOOL_CATALOG_10,
  PAPERLESS_TOOL_KINDS_10,
  PARENT_ABSENCE_EXCUSE_CATEGORIES,
  PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR,
  PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR,
  PARENT_ABSENCE_EXCUSE_STATUSES,
  PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR,
  PARENT_DISCLOSURE_PACKET_STATUSES,
  reviewAbsenceExcuseInputSchema,
  submitParentAbsenceExcuseInputSchema,
  submitParentSignatureInputSchema,
  type ParentDisclosurePacketStatus,
} from "../shared/launch-ops-contracts";
import {
  containsMedicalDiagnosisLeak,
  findMedicalDiagnosisLeaks,
} from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Rate Limiters (Public `/p/action/:token` Endpoints) ─────────────────────

function createPaperlessReadLimiter(maxIpAttempts = 90, maxTokenAttempts = 45) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

function createPaperlessWriteLimiter(maxIpAttempts = 30, maxTokenAttempts = 15) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let paperlessReadLimiter = createPaperlessReadLimiter();
let paperlessSignLimiter = createPaperlessWriteLimiter();
let paperlessExcuseLimiter = createPaperlessWriteLimiter();

/** Test-only helper to configure/reset Paperless public rate limiters deterministically. */
export function resetPaperlessRateLimitersForTests(options?: {
  readMaxIp?: number;
  readMaxToken?: number;
  signMaxIp?: number;
  signMaxToken?: number;
  excuseMaxIp?: number;
  excuseMaxToken?: number;
}) {
  paperlessReadLimiter = createPaperlessReadLimiter(
    options?.readMaxIp ?? 90,
    options?.readMaxToken ?? 45,
  );
  paperlessSignLimiter = createPaperlessWriteLimiter(
    options?.signMaxIp ?? 30,
    options?.signMaxToken ?? 15,
  );
  paperlessExcuseLimiter = createPaperlessWriteLimiter(
    options?.excuseMaxIp ?? 30,
    options?.excuseMaxToken ?? 15,
  );
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const SAUDI_NATIONAL_ID_RE =
  /(?<![0-9])[12][0-9]{3}[\s\-]?[0-9]{3}[\s\-]?[0-9]{3}(?![0-9])/;
const BARE_SVG_PATH_D_RE = /^[MmZzLlHhVvCcSsQqTtAa0-9.,\s+-]+$/;
const SVG_POINTS_RE = /^[0-9.,\s+-]+$/;
const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const SAFE_FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00)$/;
const SAFE_FONT_FAMILY_TOKENS = new Set([
  "amiri",
  "tajawal",
  "cairo",
  "serif",
  "sans-serif",
  "cursive",
  "monospace",
]);
const ALLOWED_LINECAP = new Set(["round", "butt", "square"]);
const ALLOWED_LINEJOIN = new Set(["round", "miter", "bevel"]);
const ALLOWED_TEXT_ANCHOR = new Set(["start", "middle", "end"]);
const ALLOWED_DIRECTION = new Set(["rtl", "ltr"]);
const ALLOWED_FONT_STYLE = new Set(["normal", "italic"]);
const MAX_SVG_CHILD_ELEMENTS = 200;

function normalizeDigitsToWestern(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0));
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function decodeBasicXmlEntities(raw: string): string {
  return raw
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function parseStrictXmlAttributes(attrSource: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const trimmed = attrSource.trim();
  if (!trimmed) return attrs;

  let cursor = 0;
  const attrRe = /^([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
  while (cursor < trimmed.length) {
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor]!)) {
      cursor += 1;
    }
    if (cursor >= trimmed.length) break;
    const match = attrRe.exec(trimmed.slice(cursor));
    if (!match) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "يحتوي التوقيع على خصائص XML غير صالحة وتم رفضه.",
      });
    }
    const key = match[1]!.toLowerCase();
    const val = match[2] ?? match[3] ?? "";
    if (attrs.has(key)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "يحتوي التوقيع على خصائص مكررة غير صالحة.",
      });
    }
    attrs.set(key, val);
    cursor += match[0].length;
  }

  return attrs;
}

function parseFiniteSvgNumber(
  raw: string,
  min: number,
  max: number,
  allowPxSuffix = false,
): string {
  const cleaned = allowPxSuffix ? raw.trim().replace(/px$/i, "") : raw.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "قيمة رقمية غير صالحة داخل التوقيع SVG.",
    });
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "إحداثيات أو أبعاد التوقيع SVG خارج النطاق المسموح.",
    });
  }
  return String(Math.round(num * 1000) / 1000);
}

function parseSafeSvgColor(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "none") return "none";
  if (SAFE_HEX_COLOR_RE.test(trimmed)) return trimmed;
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: "لون غير مسموح داخل التوقيع SVG.",
  });
}

function parseSafeSvgFontFamily(raw: string): string {
  const tokens = raw
    .split(",")
    .map(t => t.trim().replace(/^['"]|['"]$/g, "").trim())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 5) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "نوع خط غير مسموح داخل التوقيع النصي SVG.",
    });
  }
  const rebuilt: string[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (!SAFE_FONT_FAMILY_TOKENS.has(lower)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "نوع خط غير مسموح داخل التوقيع النصي SVG.",
      });
    }
    rebuilt.push(lower);
  }
  return rebuilt.join(", ");
}

function buildSafePaintAttrs(
  attrs: Map<string, string>,
  consumedKeys: Set<string>,
): string[] {
  const out: string[] = [];
  if (attrs.has("fill")) {
    consumedKeys.add("fill");
    out.push(`fill="${parseSafeSvgColor(attrs.get("fill")!)}"`);
  }
  if (attrs.has("stroke")) {
    consumedKeys.add("stroke");
    out.push(`stroke="${parseSafeSvgColor(attrs.get("stroke")!)}"`);
  }
  if (attrs.has("stroke-width")) {
    consumedKeys.add("stroke-width");
    out.push(
      `stroke-width="${parseFiniteSvgNumber(attrs.get("stroke-width")!, 0.1, 40)}"`,
    );
  }
  if (attrs.has("stroke-linecap")) {
    consumedKeys.add("stroke-linecap");
    const cap = attrs.get("stroke-linecap")!.trim().toLowerCase();
    if (!ALLOWED_LINECAP.has(cap)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "قيمة stroke-linecap غير صالحة في التوقيع SVG.",
      });
    }
    out.push(`stroke-linecap="${cap}"`);
  }
  if (attrs.has("stroke-linejoin")) {
    consumedKeys.add("stroke-linejoin");
    const join = attrs.get("stroke-linejoin")!.trim().toLowerCase();
    if (!ALLOWED_LINEJOIN.has(join)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "قيمة stroke-linejoin غير صالحة في التوقيع SVG.",
      });
    }
    out.push(`stroke-linejoin="${join}"`);
  }
  for (const opKey of ["opacity", "stroke-opacity", "fill-opacity"] as const) {
    if (attrs.has(opKey)) {
      consumedKeys.add(opKey);
      out.push(
        `${opKey}="${parseFiniteSvgNumber(attrs.get(opKey)!, 0, 1)}"`,
      );
    }
  }
  return out;
}

function assertNoUnknownAttrs(
  attrs: Map<string, string>,
  consumedKeys: Set<string>,
  tagName: string,
): void {
  for (const key of Array.from(attrs.keys())) {
    if (!consumedKeys.has(key)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `خاصية غير مسموحة (${key}) في عنصر التوقيع <${tagName}>.`,
      });
    }
  }
}

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
}

function getTodayRiyadhDateIso(): string {
  const riyadhMs = Date.now() + 3 * 60 * 60 * 1000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function generateParentActionToken(): string {
  return `ppl_${randomBytes(18).toString("hex")}`;
}

function generateVerifyCode12(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += chars[bytes[i]! % chars.length];
  }
  return out;
}

function formatVerifyCode12Display(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (clean.length !== 12) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-paperless";
}

function extractAffectedRows(result: unknown): number {
  if (!result) return 0;
  if (Array.isArray(result) && result[0] && typeof result[0] === "object") {
    const first = result[0] as { affectedRows?: unknown };
    if (typeof first.affectedRows === "number") return first.affectedRows;
  }
  if (typeof result === "object") {
    const obj = result as { affectedRows?: unknown };
    if (typeof obj.affectedRows === "number") return obj.affectedRows;
  }
  return 0;
}

/**
 * Strict allowlist SVG parser & clean rebuilder for finger/typed signatures.
 * NEVER passes through raw XML: parses ONLY a single root `<svg>` containing
 * strictly allowlisted drawing primitives (`path`, `polyline`, `line`, `circle`, `text`)
 * with validated numeric/hex-color/safe-`d`/XML-escaped attributes, then rebuilds a
 * fresh canonical `<svg xmlns="http://www.w3.org/2000/svg">...</svg>` string.
 * Blocks HTML breakout (`</svg><div>`), `<a>`, `<image>`, `<use>`, `<set>`, `<animate>`,
 * `<script>`, `<foreignObject>`, `href`, `style=`, `on*`, `javascript:`, `data:`, and entity obfuscation.
 */
export function sanitizeAndValidateSignatureSvg(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > MAX_SIGNATURE_SVG_CHARS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "بيانات التوقيع الإلكتروني غير صالحة أو تتجاوز الحد المسموح.",
    });
  }

  // Bare SVG path `d` string shorthand (e.g., "M 10 20 L 80 60")
  if (!trimmed.startsWith("<")) {
    if (BARE_SVG_PATH_D_RE.test(trimmed) && /[Mm]/.test(trimmed)) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 140"><path d="${trimmed}" fill="none" stroke="#0f3d2e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يرجى رسم التوقيع بالإصبع أو إدخال توقيع SVG صالح قبل الإرسال.",
    });
  }

  // Reject XML comments, CDATA, processing instructions, DOCTYPE/ENTITY declarations
  if (/<!--|<!\[CDATA\[|<\?|<!DOCTYPE|<!ENTITY/i.test(trimmed)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يحتوي التوقيع المرسل على ترويسات XML غير مسموحة وتم رفضه.",
    });
  }

  // Strictly match a SINGLE root <svg ...>...</svg>
  const rootMatch = /^<svg(\s[^<>]*)?>([\s\S]*)<\/svg>$/i.exec(trimmed);
  if (!rootMatch) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "صيغة التوقيع SVG غير مكتملة أو غير صالحة.",
    });
  }

  const rootAttrRaw = rootMatch[1] ?? "";
  const innerBody = rootMatch[2] ?? "";

  // Prevent HTML/SVG breakout (e.g., `</svg><div>...</div><svg></svg>`)
  if (/<\s*\/?\s*svg\b/i.test(innerBody)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يحتوي التوقيع على وسوم SVG متداخلة أو محاولة كسر بنية HTML وتم رفضه.",
    });
  }

  // Parse & strictly validate root <svg> attributes
  const rootAttrs = parseStrictXmlAttributes(rootAttrRaw);
  const consumedRoot = new Set<string>();
  const rebuiltRootAttrs: string[] = ['xmlns="http://www.w3.org/2000/svg"'];

  if (rootAttrs.has("xmlns")) {
    consumedRoot.add("xmlns");
    if (rootAttrs.get("xmlns")!.trim() !== "http://www.w3.org/2000/svg") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "نطاق xmlns في التوقيع SVG غير مسموح.",
      });
    }
  }

  if (rootAttrs.has("viewbox")) {
    consumedRoot.add("viewbox");
    const vbParts = rootAttrs
      .get("viewbox")!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (vbParts.length !== 4) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "قيمة viewBox في التوقيع SVG غير صالحة.",
      });
    }
    const minX = parseFiniteSvgNumber(vbParts[0]!, -4000, 4000);
    const minY = parseFiniteSvgNumber(vbParts[1]!, -4000, 4000);
    const vbW = parseFiniteSvgNumber(vbParts[2]!, 1, 4000);
    const vbH = parseFiniteSvgNumber(vbParts[3]!, 1, 4000);
    rebuiltRootAttrs.push(`viewBox="${minX} ${minY} ${vbW} ${vbH}"`);
  } else {
    rebuiltRootAttrs.push('viewBox="0 0 600 200"');
  }

  if (rootAttrs.has("width")) {
    consumedRoot.add("width");
    rebuiltRootAttrs.push(
      `width="${parseFiniteSvgNumber(rootAttrs.get("width")!, 1, 4000, true)}"`,
    );
  }
  if (rootAttrs.has("height")) {
    consumedRoot.add("height");
    rebuiltRootAttrs.push(
      `height="${parseFiniteSvgNumber(rootAttrs.get("height")!, 1, 4000, true)}"`,
    );
  }
  if (rootAttrs.has("role")) {
    consumedRoot.add("role");
    if (rootAttrs.get("role")!.trim().toLowerCase() !== "img") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "قيمة role في التوقيع SVG غير مسموحة.",
      });
    }
    rebuiltRootAttrs.push('role="img"');
  }
  if (rootAttrs.has("aria-label")) {
    consumedRoot.add("aria-label");
    const rawLabel = rootAttrs.get("aria-label")!.trim().slice(0, 100);
    if (/[<>]/.test(rawLabel)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "قيمة aria-label في التوقيع SVG تحتوي على رموز غير مسموحة.",
      });
    }
    rebuiltRootAttrs.push(`aria-label="${escapeXmlAttr(rawLabel)}"`);
  }

  assertNoUnknownAttrs(rootAttrs, consumedRoot, "svg");

  // Tokenize & rebuild 100% of child elements from strict allowlist
  const rebuiltChildren: string[] = [];
  let cursor = 0;
  const childTagRe =
    /^<(path|polyline|line|circle|text)(\s[^<>]*)?(?:(\/>)|>([^<>]*)<\/\1>)/i;

  while (cursor < innerBody.length) {
    while (cursor < innerBody.length && /\s/.test(innerBody[cursor]!)) {
      cursor += 1;
    }
    if (cursor >= innerBody.length) break;

    if (rebuiltChildren.length >= MAX_SVG_CHILD_ELEMENTS) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "تجاوز التوقيع SVG الحد الأقصى لعدد العناصر المسموح بها.",
      });
    }

    const match = childTagRe.exec(innerBody.slice(cursor));
    if (!match) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "يحتوي التوقيع المرسل على وسوم أو عناصر غير مسموحة وتم رفضه.",
      });
    }

    const tagName = match[1]!.toLowerCase();
    const attrRaw = match[2] ?? "";
    const isSelfClosing = Boolean(match[3]);
    const rawTextBody = match[4] ?? "";
    const attrs = parseStrictXmlAttributes(attrRaw);
    const consumed = new Set<string>();

    if (tagName === "path") {
      if (!isSelfClosing && rawTextBody.trim().length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <path> لا يقبل نصًا داخليًا.",
        });
      }
      const dRaw = attrs.get("d")?.trim() ?? "";
      if (!dRaw || dRaw.length > 32_000 || !BARE_SVG_PATH_D_RE.test(dRaw)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "مسار التوقيع <path d> غير صالح.",
        });
      }
      consumed.add("d");
      const paint = buildSafePaintAttrs(attrs, consumed);
      assertNoUnknownAttrs(attrs, consumed, "path");
      const attrStr = [`d="${dRaw}"`, ...paint].join(" ");
      rebuiltChildren.push(`<path ${attrStr}/>`);
    } else if (tagName === "polyline") {
      if (!isSelfClosing && rawTextBody.trim().length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <polyline> لا يقبل نصًا داخليًا.",
        });
      }
      const pts = attrs.get("points")?.trim() ?? "";
      if (!pts || pts.length > 16_000 || !SVG_POINTS_RE.test(pts)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "نقاط التوقيع <polyline points> غير صالحة.",
        });
      }
      consumed.add("points");
      const paint = buildSafePaintAttrs(attrs, consumed);
      assertNoUnknownAttrs(attrs, consumed, "polyline");
      rebuiltChildren.push(
        `<polyline ${[`points="${pts}"`, ...paint].join(" ")}/>`,
      );
    } else if (tagName === "line") {
      if (!isSelfClosing && rawTextBody.trim().length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <line> لا يقبل نصًا داخليًا.",
        });
      }
      const lineAttrs: string[] = [];
      for (const coordKey of ["x1", "y1", "x2", "y2"] as const) {
        if (attrs.has(coordKey)) {
          consumed.add(coordKey);
          lineAttrs.push(
            `${coordKey}="${parseFiniteSvgNumber(attrs.get(coordKey)!, -4000, 4000)}"`,
          );
        }
      }
      const paint = buildSafePaintAttrs(attrs, consumed);
      assertNoUnknownAttrs(attrs, consumed, "line");
      rebuiltChildren.push(`<line ${[...lineAttrs, ...paint].join(" ")}/>`);
    } else if (tagName === "circle") {
      if (!isSelfClosing && rawTextBody.trim().length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <circle> لا يقبل نصًا داخليًا.",
        });
      }
      const circleAttrs: string[] = [];
      for (const coordKey of ["cx", "cy"] as const) {
        if (attrs.has(coordKey)) {
          consumed.add(coordKey);
          circleAttrs.push(
            `${coordKey}="${parseFiniteSvgNumber(attrs.get(coordKey)!, -4000, 4000)}"`,
          );
        }
      }
      if (!attrs.has("r")) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <circle> يتطلب نصف قطر صالح.",
        });
      }
      consumed.add("r");
      circleAttrs.push(
        `r="${parseFiniteSvgNumber(attrs.get("r")!, 0.1, 2000)}"`,
      );
      const paint = buildSafePaintAttrs(attrs, consumed);
      assertNoUnknownAttrs(attrs, consumed, "circle");
      rebuiltChildren.push(
        `<circle ${[...circleAttrs, ...paint].join(" ")}/>`,
      );
    } else if (tagName === "text") {
      if (isSelfClosing) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "عنصر <text> فارغ في التوقيع SVG.",
        });
      }
      // Reject numeric/hex entity obfuscation inside text body
      if (/&#(?:x[0-9a-f]+|\d+);/i.test(rawTextBody.replaceAll("&#39;", ""))) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "كيانات رقمية غير مسموحة داخل نص التوقيع SVG.",
        });
      }
      const decodedText = decodeBasicXmlEntities(rawTextBody).trim();
      if (!decodedText || decodedText.length > 120) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "نص التوقيع <text> فارغ أو يتجاوز الحد المسموح.",
        });
      }
      const textAttrs: string[] = [];
      for (const coordKey of ["x", "y"] as const) {
        if (attrs.has(coordKey)) {
          consumed.add(coordKey);
          textAttrs.push(
            `${coordKey}="${parseFiniteSvgNumber(attrs.get(coordKey)!, -4000, 4000)}"`,
          );
        }
      }
      if (attrs.has("text-anchor")) {
        consumed.add("text-anchor");
        const anchor = attrs.get("text-anchor")!.trim().toLowerCase();
        if (!ALLOWED_TEXT_ANCHOR.has(anchor)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "قيمة text-anchor غير صالحة في التوقيع SVG.",
          });
        }
        textAttrs.push(`text-anchor="${anchor}"`);
      }
      if (attrs.has("direction")) {
        consumed.add("direction");
        const dir = attrs.get("direction")!.trim().toLowerCase();
        if (!ALLOWED_DIRECTION.has(dir)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "قيمة direction غير صالحة في التوقيع SVG.",
          });
        }
        textAttrs.push(`direction="${dir}"`);
      }
      if (attrs.has("font-family")) {
        consumed.add("font-family");
        textAttrs.push(
          `font-family="${escapeXmlAttr(parseSafeSvgFontFamily(attrs.get("font-family")!))}"`,
        );
      }
      if (attrs.has("font-size")) {
        consumed.add("font-size");
        textAttrs.push(
          `font-size="${parseFiniteSvgNumber(attrs.get("font-size")!, 6, 120, true)}"`,
        );
      }
      if (attrs.has("font-style")) {
        consumed.add("font-style");
        const styleVal = attrs.get("font-style")!.trim().toLowerCase();
        if (!ALLOWED_FONT_STYLE.has(styleVal)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "قيمة font-style غير صالحة في التوقيع SVG.",
          });
        }
        textAttrs.push(`font-style="${styleVal}"`);
      }
      if (attrs.has("font-weight")) {
        consumed.add("font-weight");
        const weightVal = attrs.get("font-weight")!.trim().toLowerCase();
        if (!SAFE_FONT_WEIGHT_RE.test(weightVal)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "قيمة font-weight غير صالحة في التوقيع SVG.",
          });
        }
        textAttrs.push(`font-weight="${weightVal}"`);
      }
      const paint = buildSafePaintAttrs(attrs, consumed);
      assertNoUnknownAttrs(attrs, consumed, "text");
      const allAttrs = [...textAttrs, ...paint].join(" ");
      rebuiltChildren.push(
        `<text${allAttrs ? ` ${allAttrs}` : ""}>${escapeXmlAttr(decodedText)}</text>`,
      );
    }

    cursor += match[0].length;
  }

  if (rebuiltChildren.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "التوقيع SVG فارغ ولا يحتوي على مسارات رسم صالحة.",
    });
  }

  return `<svg ${rebuiltRootAttrs.join(" ")}>${rebuiltChildren.join("")}</svg>`;
}

export function computeSignatureSvgHash(sanitizedSvg: string): string {
  return createHash("sha256").update(sanitizedSvg, "utf8").digest("hex");
}

/**
 * Enforces the PDPL Parent Disclosure Privacy Wall (`LOG-05, 07, 26`):
 * - Strictly ZERO raw student medical diagnoses (`containsMedicalDiagnosisLeak`).
 * - Strictly ZERO raw 10-digit Saudi National/Iqama IDs (Western, Arabic-Indic, Persian, dashed, or spaced).
 */
export function assertParentDisclosurePrivacyWall(fields: {
  titleAr?: string | null;
  approvedParentSummaryAr?: string | null;
  studentAliasLabel?: string | null;
  gradeSectionLabel?: string | null;
  guardianNoteAr?: string | null;
}): void {
  const entries: Array<[string, string | null | undefined]> = [
    ["titleAr", fields.titleAr],
    ["approvedParentSummaryAr", fields.approvedParentSummaryAr],
    ["studentAliasLabel", fields.studentAliasLabel],
    ["gradeSectionLabel", fields.gradeSectionLabel],
    ["guardianNoteAr", fields.guardianNoteAr],
  ];

  for (const [fieldName, value] of entries) {
    if (!value) continue;
    if (containsMedicalDiagnosisLeak(value)) {
      const leaks = findMedicalDiagnosisLeaks(value);
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `${PAPERLESS_DIAGNOSIS_LEAK_CODE}: يُحظر تضمين أي تشخيص طبي أو ألفاظ سريرية في حزم إفصاح ولي الأمر أو الروابط العامة (${fieldName}: ${leaks.length}).`,
      });
    }
    const normalizedDigits = normalizeDigitsToWestern(value);
    if (SAUDI_NATIONAL_ID_RE.test(normalizedDigits)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `${PAPERLESS_DIAGNOSIS_LEAK_CODE}: يُحظر تضمين أرقام الهوية الوطنية أو الإقامة المكشوفة في روابط ولي الأمر العامة (${fieldName}).`,
      });
    }
  }
}

async function assertActiveOrgMembership(
  db: DbLike,
  organizationId: number,
  userId: number,
) {
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "المدرسة المطلوبة غير موجودة.",
    });
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك عضوية نشطة في هذه المدرسة.",
    });
  }

  return { org, membership };
}

async function resolveActiveOrg(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
): Promise<{
  org: { id: number; name: string };
  membership: { id: number; role: string; status: string };
}> {
  if (requestedOrganizationId !== undefined) {
    return assertActiveOrgMembership(db, requestedOrganizationId, userId);
  }

  const [first] = await db
    .select({
      orgId: organizations.id,
      orgName: organizations.name,
      membershipId: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(eq(memberships.userId, userId), eq(memberships.status, "active")),
    )
    .orderBy(asc(memberships.id))
    .limit(1);

  if (!first) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا توجد مدرسة نشطة مرتبطة بحسابك حالياً.",
    });
  }

  return {
    org: { id: first.orgId, name: first.orgName },
    membership: {
      id: first.membershipId,
      role: first.role,
      status: first.status,
    },
  };
}

async function writePaperlessAuditLog(
  db: DbLike,
  params: {
    actorUserId: number;
    action: string;
    resourceType: string;
    resourceId?: string | number | null;
    metadata?: Record<string, string | number | boolean | null>;
  },
) {
  await db.insert(auditLogs).values({
    actorUserId: params.actorUserId,
    action: params.action.slice(0, 128),
    resourceType: params.resourceType.slice(0, 64),
    resourceId:
      params.resourceId !== undefined && params.resourceId !== null
        ? String(params.resourceId)
        : null,
    metadata: params.metadata ?? null,
  });
}

function resolveEffectivePacketStatus(
  row: Pick<ParentDisclosurePacket, "status" | "expiresAt">,
  now = new Date(),
): ParentDisclosurePacketStatus {
  if (row.status === "pending" && row.expiresAt.getTime() <= now.getTime()) {
    return "expired";
  }
  return row.status;
}

function formatDisclosurePacketDto(
  row: ParentDisclosurePacket,
  now = new Date(),
) {
  const effectiveStatus = resolveEffectivePacketStatus(row, now);
  const toolMeta = PAPERLESS_TOOL_BY_KIND[row.toolKind];
  return {
    id: row.id,
    organizationId: row.organizationId,
    studentAliasId: row.studentAliasId,
    studentAliasLabel: row.studentAliasLabel,
    gradeSectionLabel: row.gradeSectionLabel,
    toolKind: row.toolKind,
    toolCode: toolMeta.code,
    toolTitleAr: toolMeta.titleAr,
    toolShortTitleAr: toolMeta.shortTitleAr,
    toolCategoryAr: toolMeta.categoryAr,
    titleAr: row.titleAr,
    approvedParentSummaryAr: row.approvedParentSummaryAr,
    actionDateIso: row.actionDateIso,
    actionToken: row.actionToken,
    publicActionPath: buildParentActionPath(row.actionToken),
    verifyCode12: row.verifyCode12,
    verifyCodeDisplay: formatVerifyCode12Display(row.verifyCode12),
    status: effectiveStatus,
    statusLabelAr: PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR[effectiveStatus],
    expiresAtIso: row.expiresAt.toISOString(),
    isSigned: effectiveStatus === "signed",
    signedByName: row.signedByName,
    guardianRelationAr: row.guardianRelationAr,
    guardianNoteAr: row.guardianNoteAr,
    signatureSvgHash: row.signatureSvgHash,
    signedAtIso: row.signedAt ? row.signedAt.toISOString() : null,
    revokedAtIso: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
  };
}

function formatAbsenceExcuseDto(row: ParentAbsenceExcuse) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    packetId: row.packetId,
    studentAliasId: row.studentAliasId,
    studentAliasLabel: row.studentAliasLabel,
    excuseCategory: row.excuseCategory,
    excuseCategoryLabelAr:
      PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[row.excuseCategory],
    absenceDateIso: row.absenceDateIso,
    guardianName: row.guardianName,
    guardianNoteAr: row.guardianNoteAr,
    attachmentMeta: row.attachmentMetaJson ?? null,
    status: row.status,
    statusLabelAr: PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR[row.status],
    reviewedByUserId: row.reviewedByUserId,
    reviewNoteAr: row.reviewNoteAr,
    reviewedAtIso: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
  };
}

// ─── Signed Receipt PDF Builder (`headerMode: "commercial"`) ─────────────────

export function buildPaperlessReceiptPdfHtml(input: {
  schoolNameAr: string;
  packet: Pick<
    ParentDisclosurePacket,
    | "toolKind"
    | "titleAr"
    | "approvedParentSummaryAr"
    | "studentAliasLabel"
    | "gradeSectionLabel"
    | "actionDateIso"
    | "verifyCode12"
    | "status"
    | "expiresAt"
    | "signedByName"
    | "guardianRelationAr"
    | "guardianNoteAr"
    | "signatureSvg"
    | "signatureSvgHash"
    | "signedAt"
  >;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  // Defense-in-depth PDPL Privacy Wall check before PDF generation
  assertParentDisclosurePrivacyWall({
    titleAr: input.packet.titleAr,
    approvedParentSummaryAr: input.packet.approvedParentSummaryAr,
    studentAliasLabel: input.packet.studentAliasLabel,
    gradeSectionLabel: input.packet.gradeSectionLabel,
    guardianNoteAr: input.packet.guardianNoteAr,
  });

  const toolMeta = PAPERLESS_TOOL_BY_KIND[input.packet.toolKind];
  const effectiveStatus = resolveEffectivePacketStatus(input.packet);
  const statusLabelAr =
    PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR[effectiveStatus];
  const verifyCodeDisplay = formatVerifyCode12Display(input.packet.verifyCode12);
  const signedAtFormatted = input.packet.signedAt
    ? input.packet.signedAt.toISOString().replace("T", " ").slice(0, 19) + " UTC"
    : "بانتظار التوقيع";

  const sections: Array<{ title: string; body: string }> = [
    {
      title: "ملخص الإفصاح المعتمد لولي الأمر (حزمة مدرسة بلا ورق)",
      body: input.packet.approvedParentSummaryAr,
    },
    {
      title: "بيانات التوثيق الإلكتروني وبصمة التحقق الرقمي",
      body: [
        `• نوع النموذج: ${toolMeta.titleAr} (${toolMeta.code})`,
        `• حالة التوثيق: ${statusLabelAr}`,
        `• رمز التحقق المرجعي (12 خانة): ${verifyCodeDisplay}`,
        `• الموقّع: ${input.packet.signedByName ?? "لم يُوقّع بعد"}${input.packet.guardianRelationAr ? ` (${input.packet.guardianRelationAr})` : ""}`,
        `• وقت التوقيع: ${signedAtFormatted}`,
        `• بصمة التوقيع الرقمية (SHA-256): ${input.packet.signatureSvgHash ?? "—"}`,
      ].join("\n"),
    },
  ];

  if (input.packet.guardianNoteAr?.trim()) {
    sections.push({
      title: "ملاحظة ولي الأمر",
      body: input.packet.guardianNoteAr.trim(),
    });
  }

  sections.push({
    title: "الإقرار النظامي وضوابط حماية البيانات الشخصية (PDPL)",
    body: toolMeta.legalFooterAr,
  });

  const baseHtml = renderSmartDocumentHtml({
    code: toolMeta.code,
    titleAr: input.packet.titleAr,
    subtitleAr: `${toolMeta.titleAr} — إيصال توثيق إلكتروني (مدرسة بلا ورق)`,
    schoolName: input.schoolNameAr,
    academicYear: "1448هـ",
    hijriDate: input.packet.actionDateIso,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    verifyCode12: verifyCodeDisplay,
    commercialIssuer: {
      titleAr: input.schoolNameAr,
      subtitleAr: "حزمة مدرسة بلا ورق (KS-06) — إيصال توقيع إلكتروني موثّق عبر منصة SERS",
      linesAr: [
        `التصنيف: ${toolMeta.categoryAr} · رمز النموذج: ${toolMeta.code}`,
        `رمز التحقق: ${verifyCodeDisplay}`,
      ],
    },
    metaFields: [
      { label: "رمز / تعريف الطالب", value: input.packet.studentAliasLabel },
      ...(input.packet.gradeSectionLabel
        ? [{ label: "الصف والشعبة", value: input.packet.gradeSectionLabel }]
        : []),
      { label: "تاريخ الإجراء", value: input.packet.actionDateIso },
      { label: "حالة التوقيع", value: statusLabelAr },
      { label: "رمز التحقق", value: verifyCodeDisplay },
    ],
    kpis: [
      { label: "رمز الأداة", value: toolMeta.code },
      { label: "الحالة", value: effectiveStatus === "signed" ? "موقّع" : "معلّق" },
      { label: "تشفير التوقيع", value: "SHA-256" },
      { label: "خصوصية PDPL", value: "مفحوص" },
    ],
    sections,
    stampSignature:
      effectiveStatus === "signed"
        ? {
            signerName: input.packet.signedByName ?? "ولي الأمر",
            signerRole: input.packet.guardianRelationAr ?? "ولي الأمر",
            showStampSlot: true,
          }
        : undefined,
    signers: [
      {
        roleTitle: input.packet.guardianRelationAr ?? "ولي الأمر",
        name: input.packet.signedByName ?? "توقيع ولي الأمر",
      },
      {
        roleTitle: "مدير / مديرة المدرسة",
        name: "اعتماد إدارة المدرسة",
      },
    ],
  });

  if (effectiveStatus === "signed" && input.packet.signatureSvg) {
    const safeSvg = sanitizeAndValidateSignatureSvg(input.packet.signatureSvg);
    const sigSection = `<section class="box" data-paperless-signature-svg="true" style="margin-top:3mm;text-align:center;"><div class="box-title">التوقيع الإلكتروني بالإصبع الموثّق (SHA-256)</div><div class="box-body" style="display:flex;justify-content:center;align-items:center;padding:2mm;"><div style="max-width:72mm;max-height:24mm;overflow:hidden;">${safeSvg}</div></div></section>`;
    return baseHtml.replace("<footer class=\"official-footer-group\">", `${sigSection}<footer class="official-footer-group">`);
  }

  return baseHtml;
}

// ─── Paperless Router ────────────────────────────────────────────────────────

export const paperlessRouter = router({
  /** Returns all 10 Paperless School Finger-Signature Tools (`KS-06`) & excuse categories. */
  getToolCatalog: publicProcedure.query(() => ({
    tools: PAPERLESS_TOOL_CATALOG_10,
    excuseCategories: PARENT_ABSENCE_EXCUSE_CATEGORIES.map(id => ({
      id,
      labelAr: PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[id],
    })),
  })),

  /**
   * Creates a PDPL-safe parent disclosure packet (`/p/action/:token`).
   * Strictly enforces active org membership, cross-org `studentAliasId` check,
   * and `containsMedicalDiagnosisLeak` privacy wall (`LOG-05, 07, 26`).
   */
  createDisclosurePacket: protectedProcedure
    .input(createDisclosurePacketInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      // Privacy wall BEFORE any DB write!
      try {
        assertParentDisclosurePrivacyWall({
          titleAr: input.titleAr,
          approvedParentSummaryAr: input.approvedParentSummaryAr,
          studentAliasLabel: input.studentAliasLabel,
          gradeSectionLabel: input.gradeSectionLabel,
        });
      } catch (err) {
        // Log blocked PDPL attempt WITHOUT storing raw leaked text
        try {
          await writePaperlessAuditLog(db, {
            actorUserId: ctx.user.id,
            action: "paperless.packet_diagnosis_blocked",
            resourceType: "parent_disclosure_packets",
            metadata: {
              organizationId: org.id,
              toolKind: input.toolKind,
              blocked: true,
            },
          });
        } catch {
          // Do not mask FORBIDDEN error
        }
        throw err;
      }

      // Cross-org IDOR guard on optional studentAliasId
      if (input.studentAliasId != null) {
        const [aliasRow] = await db
          .select({ id: schoolStudentAliases.id })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.id, input.studentAliasId),
              eq(schoolStudentAliases.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!aliasRow) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رمز الطالب غير موجود ضمن نطاق هذه المدرسة.",
          });
        }
      }

      const actionToken = generateParentActionToken();
      const verifyCode12 = generateVerifyCode12();
      const actionDateIso = input.actionDateIso ?? getTodayRiyadhDateIso();
      const expiresAt = new Date(
        Date.now() + input.expiresInHours * 60 * 60 * 1000,
      );

      const inserted = await db.transaction(async tx => {
        const [res] = await tx.insert(parentDisclosurePackets).values({
          organizationId: org.id,
          studentAliasId: input.studentAliasId ?? null,
          studentAliasLabel: input.studentAliasLabel,
          gradeSectionLabel: input.gradeSectionLabel ?? null,
          toolKind: input.toolKind,
          titleAr: input.titleAr,
          approvedParentSummaryAr: input.approvedParentSummaryAr,
          actionDateIso,
          actionToken,
          verifyCode12,
          status: "pending",
          expiresAt,
          createdByUserId: ctx.user.id,
        });

        const packetId = Number(res.insertId);
        const [created] = await tx
          .select()
          .from(parentDisclosurePackets)
          .where(eq(parentDisclosurePackets.id, packetId))
          .limit(1);

        if (!created) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "تعذّر إنشاء حزمة الإفصاح الإلكتروني.",
          });
        }

        await writePaperlessAuditLog(tx, {
          actorUserId: ctx.user.id,
          action: "paperless.packet_created",
          resourceType: "parent_disclosure_packets",
          resourceId: created.id,
          metadata: {
            organizationId: org.id,
            toolKind: created.toolKind,
            verifyCode12: created.verifyCode12,
          },
        });

        return created;
      });

      return {
        packet: formatDisclosurePacketDto(inserted),
        schoolNameAr: org.name,
      };
    }),

  /** Lists disclosure packets strictly scoped to the active user's organization. */
  listDisclosurePackets: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          toolKind: z.enum(PAPERLESS_TOOL_KINDS_10).optional(),
          status: z.enum(PARENT_DISCLOSURE_PACKET_STATUSES).optional(),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(parentDisclosurePackets.organizationId, org.id)];
      if (input?.toolKind) {
        conditions.push(eq(parentDisclosurePackets.toolKind, input.toolKind));
      }

      const rows = await db
        .select()
        .from(parentDisclosurePackets)
        .where(and(...conditions))
        .orderBy(desc(parentDisclosurePackets.id))
        .limit(input?.limit ?? 50);

      const now = new Date();
      const formattedAll = rows.map(r => formatDisclosurePacketDto(r, now));
      const countsByStatus: Record<ParentDisclosurePacketStatus, number> = {
        pending: 0,
        signed: 0,
        revoked: 0,
        expired: 0,
      };
      for (const item of formattedAll) {
        countsByStatus[item.status] += 1;
      }

      const items = input?.status
        ? formattedAll.filter(i => i.status === input.status)
        : formattedAll;

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        items,
        countsByStatus,
        toolsCatalog: PAPERLESS_TOOL_CATALOG_10,
      };
    }),

  /** Revokes a pending disclosure packet so its public `/p/action/:token` link immediately stops working. */
  revokeDisclosurePacket: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        packetId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(parentDisclosurePackets)
        .where(
          and(
            eq(parentDisclosurePackets.id, input.packetId),
            eq(parentDisclosurePackets.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "وثيقة الإفصاح المطلوبة غير موجودة ضمن نطاق هذه المدرسة.",
        });
      }

      if (existing.status === "signed" || existing.signedAt !== null) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "لا يمكن إلغاء وثيقة تم توقيعها وتوثيقها إلكترونيًا من ولي الأمر.",
        });
      }

      if (existing.status === "revoked") {
        return { packet: formatDisclosurePacketDto(existing) };
      }

      const revokedAt = new Date();
      await db.transaction(async tx => {
        const updateResult = await tx
          .update(parentDisclosurePackets)
          .set({
            status: "revoked",
            revokedAt,
            revokedByUserId: ctx.user.id,
          })
          .where(
            and(
              eq(parentDisclosurePackets.id, existing.id),
              eq(parentDisclosurePackets.organizationId, org.id),
              eq(parentDisclosurePackets.status, "pending"),
              isNull(parentDisclosurePackets.signedAt),
            ),
          );

        if (extractAffectedRows(updateResult) !== 1) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "لا يمكن إلغاء الوثيقة لتغيّر حالتها أو توقيعها بالتزامن مع هذا الطلب.",
          });
        }

        await writePaperlessAuditLog(tx, {
          actorUserId: ctx.user.id,
          action: "paperless.packet_revoked",
          resourceType: "parent_disclosure_packets",
          resourceId: existing.id,
          metadata: {
            organizationId: org.id,
            verifyCode12: existing.verifyCode12,
          },
        });
      });

      const [updated] = await db
        .select()
        .from(parentDisclosurePackets)
        .where(eq(parentDisclosurePackets.id, existing.id))
        .limit(1);

      return { packet: formatDisclosurePacketDto(updated ?? existing) };
    }),

  /** Exports a real RTL A4 PDF receipt (`headerMode: "commercial"`) with embedded finger signature & SHA-256 hash. */
  exportSignedReceiptPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        packetId: z.number().int().positive(),
        numeralMode: z.enum(["arabic_indic", "western"]).optional(),
        themeId: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [packet] = await db
        .select()
        .from(parentDisclosurePackets)
        .where(
          and(
            eq(parentDisclosurePackets.id, input.packetId),
            eq(parentDisclosurePackets.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!packet) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "وثيقة الإفصاح المطلوبة غير موجودة ضمن نطاق هذه المدرسة.",
        });
      }

      const html = buildPaperlessReceiptPdfHtml({
        schoolNameAr: org.name,
        packet,
        numeralMode: input.numeralMode,
        themeId: input.themeId,
      });

      const pdfBuffer = await renderHtmlToPdf(html);
      const filename = `sers-paperless-${sanitizeFilenameSegment(packet.toolKind)}-${packet.verifyCode12}.pdf`;

      await writePaperlessAuditLog(db, {
        actorUserId: ctx.user.id,
        action: "paperless.receipt_pdf_exported",
        resourceType: "parent_disclosure_packets",
        resourceId: packet.id,
        metadata: {
          organizationId: org.id,
          verifyCode12: packet.verifyCode12,
          byteLength: pdfBuffer.byteLength,
        },
      });

      return {
        filename,
        mimeType: "application/pdf" as const,
        pdfBase64: pdfBuffer.toString("base64"),
        byteLength: pdfBuffer.byteLength,
        verifyCode12: packet.verifyCode12,
        verifyCodeDisplay: formatVerifyCode12Display(packet.verifyCode12),
        signatureSvgHash: packet.signatureSvgHash,
      };
    }),

  /**
   * Public zero-login endpoint backing `/p/action/:token`.
   * Rate-limited, returns ONLY approved parent-facing summary — ZERO internal notes,
   * ZERO internal user IDs, ZERO medical diagnoses (`LOG-05, 07, 26`).
   */
  getPublicActionPacket: publicProcedure
    .input(z.object({ token: z.string().trim().min(12).max(128) }))
    .query(async ({ ctx, input }) => {
      if (
        !paperlessReadLimiter.allow(
          getClientIp(ctx),
          `paperless:read:${input.token}`,
        )
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لطلبات عرض الرابط، يرجى المحاولة لاحقًا.",
        });
      }

      const db = await requireDb();
      const [row] = await db
        .select({
          packet: parentDisclosurePackets,
          schoolNameAr: organizations.name,
        })
        .from(parentDisclosurePackets)
        .innerJoin(
          organizations,
          eq(organizations.id, parentDisclosurePackets.organizationId),
        )
        .where(eq(parentDisclosurePackets.actionToken, input.token))
        .limit(1);

      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: الرابط غير صالح أو منتهي الصلاحية.`,
        });
      }

      const now = new Date();
      const effectiveStatus = resolveEffectivePacketStatus(row.packet, now);
      if (effectiveStatus === "revoked" || effectiveStatus === "expired") {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: هذا الرابط ملغى أو منتهي الصلاحية.`,
        });
      }

      // Defense-in-depth PDPL privacy wall before releasing to public client
      assertParentDisclosurePrivacyWall({
        titleAr: row.packet.titleAr,
        approvedParentSummaryAr: row.packet.approvedParentSummaryAr,
        studentAliasLabel: row.packet.studentAliasLabel,
        gradeSectionLabel: row.packet.gradeSectionLabel,
      });

      const toolMeta = PAPERLESS_TOOL_BY_KIND[row.packet.toolKind];
      return {
        token: row.packet.actionToken,
        schoolNameAr: row.schoolNameAr,
        toolKind: row.packet.toolKind,
        toolCode: toolMeta.code,
        toolTitleAr: toolMeta.titleAr,
        toolCategoryAr: toolMeta.categoryAr,
        legalFooterAr: toolMeta.legalFooterAr,
        titleAr: row.packet.titleAr,
        approvedParentSummaryAr: row.packet.approvedParentSummaryAr,
        studentAliasLabel: row.packet.studentAliasLabel,
        gradeSectionLabel: row.packet.gradeSectionLabel,
        actionDateIso: row.packet.actionDateIso,
        status: effectiveStatus,
        statusLabelAr: PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR[effectiveStatus],
        verifyCode12: row.packet.verifyCode12,
        verifyCodeDisplay: formatVerifyCode12Display(row.packet.verifyCode12),
        expiresAtIso: row.packet.expiresAt.toISOString(),
        isSigned: effectiveStatus === "signed",
        signedByName: row.packet.signedByName,
        guardianRelationAr: row.packet.guardianRelationAr,
        signedAtIso: row.packet.signedAt
          ? row.packet.signedAt.toISOString()
          : null,
        signatureSvgHash: row.packet.signatureSvgHash,
        allowsAbsenceExcuse: true,
        excuseCategories: PARENT_ABSENCE_EXCUSE_CATEGORIES.map(id => ({
          id,
          labelAr: PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[id],
        })),
      };
    }),

  /**
   * Public zero-login finger-signature submission (`KS-06`).
   * Rate-limited, validates & sanitizes SVG, computes SHA-256 hash, and enforces
   * an atomic MySQL conditional update so double-sign (sequential or concurrent) returns 409 CONFLICT.
   */
  submitParentSignature: publicProcedure
    .input(submitParentSignatureInputSchema)
    .mutation(async ({ ctx, input }) => {
      if (
        !paperlessSignLimiter.allow(
          getClientIp(ctx),
          `paperless:sign:${input.token}`,
        )
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لمحاولات التوقيع، يرجى المحاولة لاحقًا.",
        });
      }

      const sanitizedSvg = sanitizeAndValidateSignatureSvg(input.signatureSvg);
      if (input.guardianNoteAr?.trim()) {
        assertParentDisclosurePrivacyWall({
          guardianNoteAr: input.guardianNoteAr,
        });
      }
      const signatureSvgHash = computeSignatureSvgHash(sanitizedSvg);

      const db = await requireDb();
      const signedAt = new Date();

      const signedRow = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(parentDisclosurePackets)
          .where(eq(parentDisclosurePackets.actionToken, input.token))
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: الرابط غير صالح أو غير موجود.`,
          });
        }

        const effectiveStatus = resolveEffectivePacketStatus(existing, signedAt);
        if (effectiveStatus === "revoked" || effectiveStatus === "expired") {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: هذا الرابط ملغى أو منتهي الصلاحية ولا يمكن توقيعه.`,
          });
        }

        if (effectiveStatus === "signed" || existing.signedAt !== null) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${PAPERLESS_ALREADY_SIGNED_CODE}: تم توقيع هذه الوثيقة مسبقًا ولا يمكن إعادة التوقيع.`,
          });
        }

        const updateResult = await tx
          .update(parentDisclosurePackets)
          .set({
            status: "signed",
            signedByName: input.signedByName,
            guardianRelationAr: input.guardianRelationAr,
            guardianNoteAr: input.guardianNoteAr?.trim() || null,
            signatureSvg: sanitizedSvg,
            signatureSvgHash,
            signedAt,
          })
          .where(
            and(
              eq(parentDisclosurePackets.id, existing.id),
              eq(parentDisclosurePackets.status, "pending"),
              isNull(parentDisclosurePackets.signedAt),
            ),
          );

        if (extractAffectedRows(updateResult) !== 1) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${PAPERLESS_ALREADY_SIGNED_CODE}: تم توقيع هذه الوثيقة مسبقًا في طلب متزامن.`,
          });
        }

        return {
          packetId: existing.id,
          verifyCode12: existing.verifyCode12,
        };
      });

      return {
        ok: true as const,
        packetId: signedRow.packetId,
        status: "signed" as const,
        statusLabelAr: PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR.signed,
        verifyCode12: signedRow.verifyCode12,
        verifyCodeDisplay: formatVerifyCode12Display(signedRow.verifyCode12),
        signatureSvgHash,
        signedByName: input.signedByName,
        guardianRelationAr: input.guardianRelationAr,
        signedAtIso: signedAt.toISOString(),
      };
    }),

  /**
   * Public zero-login parent absence excuse submission tied to an active disclosure token.
   * Rate-limited; stores excuse in school review inbox (`pending`).
   */
  submitParentAbsenceExcuse: publicProcedure
    .input(submitParentAbsenceExcuseInputSchema)
    .mutation(async ({ ctx, input }) => {
      if (
        !paperlessExcuseLimiter.allow(
          getClientIp(ctx),
          `paperless:excuse:${input.token}`,
        )
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message:
            "تم تجاوز الحد المسموح لإرسال الأعذار، يرجى المحاولة لاحقًا.",
        });
      }

      const db = await requireDb();
      const [packet] = await db
        .select()
        .from(parentDisclosurePackets)
        .where(eq(parentDisclosurePackets.actionToken, input.token))
        .limit(1);

      if (!packet) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: الرابط غير صالح أو غير موجود.`,
        });
      }

      const effectiveStatus = resolveEffectivePacketStatus(packet);
      if (effectiveStatus === "revoked" || effectiveStatus === "expired") {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${PAPERLESS_PACKET_UNAVAILABLE_CODE}: هذا الرابط ملغى أو منتهي الصلاحية.`,
        });
      }

      const [res] = await db.insert(parentAbsenceExcuses).values({
        organizationId: packet.organizationId,
        packetId: packet.id,
        studentAliasId: packet.studentAliasId,
        studentAliasLabel: packet.studentAliasLabel,
        excuseCategory: input.excuseCategory,
        absenceDateIso: input.absenceDateIso,
        guardianName: input.guardianName,
        guardianNoteAr: input.guardianNoteAr,
        attachmentMetaJson: input.attachmentMeta ?? null,
        status: "pending",
      });

      const excuseId = Number(res.insertId);
      return {
        ok: true as const,
        excuseId,
        packetId: packet.id,
        status: "pending" as const,
        statusLabelAr: PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR.pending,
        excuseCategory: input.excuseCategory,
        excuseCategoryLabelAr:
          PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[input.excuseCategory],
        absenceDateIso: input.absenceDateIso,
        submittedAtIso: new Date().toISOString(),
      };
    }),

  /** Lists parent absence excuses strictly scoped to the active user's organization. */
  listAbsenceExcuses: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          status: z.enum(PARENT_ABSENCE_EXCUSE_STATUSES).optional(),
          excuseCategory: z.enum(PARENT_ABSENCE_EXCUSE_CATEGORIES).optional(),
          limit: z.number().int().min(1).max(200).default(50),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(parentAbsenceExcuses.organizationId, org.id)];
      if (input?.status) {
        conditions.push(eq(parentAbsenceExcuses.status, input.status));
      }
      if (input?.excuseCategory) {
        conditions.push(
          eq(parentAbsenceExcuses.excuseCategory, input.excuseCategory),
        );
      }

      const rows = await db
        .select()
        .from(parentAbsenceExcuses)
        .where(and(...conditions))
        .orderBy(desc(parentAbsenceExcuses.id))
        .limit(input?.limit ?? 50);

      const items = rows.map(formatAbsenceExcuseDto);
      const countsByStatus = {
        pending: 0,
        approved: 0,
        rejected: 0,
      };
      for (const item of items) {
        countsByStatus[item.status] += 1;
      }

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        items,
        countsByStatus,
      };
    }),

  /** Approves or rejects a parent absence excuse strictly within the active user's organization. */
  reviewAbsenceExcuse: protectedProcedure
    .input(reviewAbsenceExcuseInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(parentAbsenceExcuses)
        .where(
          and(
            eq(parentAbsenceExcuses.id, input.excuseId),
            eq(parentAbsenceExcuses.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "عذر الغياب المطلوب غير موجود ضمن نطاق هذه المدرسة.",
        });
      }

      const reviewedAt = new Date();
      await db.transaction(async tx => {
        await tx
          .update(parentAbsenceExcuses)
          .set({
            status: input.decision,
            reviewedByUserId: ctx.user.id,
            reviewNoteAr: input.reviewNoteAr?.trim() || null,
            reviewedAt,
          })
          .where(
            and(
              eq(parentAbsenceExcuses.id, existing.id),
              eq(parentAbsenceExcuses.organizationId, org.id),
            ),
          );

        await writePaperlessAuditLog(tx, {
          actorUserId: ctx.user.id,
          action: `paperless.excuse_${input.decision}`,
          resourceType: "parent_absence_excuses",
          resourceId: existing.id,
          metadata: {
            organizationId: org.id,
            decision: input.decision,
            absenceDateIso: existing.absenceDateIso,
          },
        });
      });

      const [updated] = await db
        .select()
        .from(parentAbsenceExcuses)
        .where(eq(parentAbsenceExcuses.id, existing.id))
        .limit(1);

      return {
        excuse: formatAbsenceExcuseDto(updated ?? existing),
      };
    }),
});

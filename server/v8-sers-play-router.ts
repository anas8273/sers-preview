/**
 * SERS v8.2-S14 — SERS-PLAY, SERS-Cards, PhET, QR Whiteboard (`C-04`),
 * Flipbook & Nafis (`KS-15`), Dual RTL PPTX Exporter, `D007` Evidence Linking,
 * and Zero-Login Family/Student Portals (`/p/family/:token`, `/p/student/:token`) Router.
 *
 * Locked security, PDPL & Saudi MoE invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org procedures.
 * - Cross-org IDOR isolation: every deck, whiteboard, student alias, and portal token filters strictly
 *   by `organizationId`.
 * - Strict Saudi PDPL zero-diagnosis guarantee (`containsMedicalDiagnosisLeak` + `assertZeroMedicalDiagnosisLeak`)
 *   on Family/Student Portals AND QR Whiteboard (`C-04`), plus Saudi 10-digit National/Iqama ID blocking.
 * - Public whiteboard (`C-04`): rate-limited, XSS/PDPL sanitized, atomic InnoDB `.for("update")` lock check
 *   returning `409 CONFLICT` (`WHITEBOARD_LOCKED`) whenever locked by teacher.
 * - Public Family & Student portals: rate-limited, atomic `accessCount + 1`, strict `portalKind` match,
 *   `NOT_FOUND` on revoked/expired/kind-mismatch tokens.
 * - PhET simulations strictly verified via `isAllowedPhetUrl(url)` (`https://phet.colorado.edu/sims/html/...`).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import PptxGenJSModule from "pptxgenjs";
import { z } from "zod";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  evidenceCaptureInbox,
  evidenceMultiStandardLinks,
} from "../drizzle/evidence-interlink";
import { auditLogs } from "../drizzle/schema";
import {
  schoolStudentAliases,
  studentSafetyBadges,
} from "../drizzle/school-health";
import {
  familyStudentPortalTokens,
  sersPlayDecks,
  sersPlayWhiteboards,
  type SersPlayDeck,
  type SersPlayWhiteboard,
} from "../drizzle/sers-play";
import { actClubSessions, behCaseRecords } from "../drizzle/specialist-deepening";
import {
  assertZeroMedicalDiagnosisLeak,
  containsMedicalDiagnosisLeak,
  sanitizeNonDiagnosticGuidanceAr,
} from "../shared/school-health-contracts";
import {
  buildFamilyOrStudentPortalPath,
  buildPublicWhiteboardPath,
  buildSersPlayD007EvidenceSummary,
  createPortalTokenInputSchema,
  createWhiteboardInputSchema,
  D007_EVIDENCE_FRAMEWORK,
  D007_EVIDENCE_INDICATOR_CODE,
  D007_EVIDENCE_STANDARD_CODE,
  exportDualPptxInputSchema,
  FAMILY_STUDENT_PORTAL_KINDS,
  isAllowedPhetUrl,
  linkDeckEvidenceD007InputSchema,
  NAFIS_DOMAIN_LABELS_AR,
  PHET_SIMULATIONS_CATALOG,
  PHET_SUBJECT_KEYS,
  PHET_SUBJECT_LABELS_AR,
  PORTAL_PDPL_GUARD_BANNER_AR,
  revokePortalTokenInputSchema,
  sanitizeWhiteboardText,
  saveSersPlayDeckInputSchema,
  SERS_PLAY_GAME_KIND_META,
  SERS_PLAY_GAME_KINDS_6,
  SERS_PLAY_SAMPLE_DECKS,
  submitWhiteboardCardInputSchema,
  toggleWhiteboardLockInputSchema,
  WHITEBOARD_LOCKED_ERROR_CODE,
  WHITEBOARD_PDPL_BLOCKED_CODE,
  type FamilyStudentPortalKind,
  type PortalRecommendedDeckDto,
  type PortalSafeSafetyBadgeDto,
  type PublicFamilyPortalDto,
  type PublicStudentPortalDto,
  type SersPlayDeckPayload,
  type WhiteboardCard,
} from "../shared/sers-play-contracts";
import { getVisualThemeById } from "../shared/visual-themes-registry";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { requireActive } from "./bounded-work";
import { getDb } from "./db";
import { PPTX_MIME_TYPE, PPTX_ORIENTATION_DIMENSIONS, type PptxOrientation } from "./pptx-exporter";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { withDocumentRenderBudget } from "./render-limits";

// ─── Rate Limiters (Public Whiteboard & Family/Student Portals) ──────────────

function createPlayPublicLimiter(maxIpAttempts = 90, maxTokenAttempts = 45) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let whiteboardReadLimiter = createPlayPublicLimiter(120, 60);
let whiteboardWriteLimiter = createPlayPublicLimiter(45, 30);
let portalReadLimiter = createPlayPublicLimiter(90, 45);

/** Deterministic test helper to configure/reset S14 public rate limiters. */
export function resetSersPlayRateLimitersForTests(options?: {
  whiteboardReadMaxIp?: number;
  whiteboardReadMaxToken?: number;
  whiteboardWriteMaxIp?: number;
  whiteboardWriteMaxToken?: number;
  portalReadMaxIp?: number;
  portalReadMaxToken?: number;
}): void {
  whiteboardReadLimiter = createPlayPublicLimiter(
    options?.whiteboardReadMaxIp ?? 120,
    options?.whiteboardReadMaxToken ?? 60,
  );
  whiteboardWriteLimiter = createPlayPublicLimiter(
    options?.whiteboardWriteMaxIp ?? 45,
    options?.whiteboardWriteMaxToken ?? 30,
  );
  portalReadLimiter = createPlayPublicLimiter(
    options?.portalReadMaxIp ?? 90,
    options?.portalReadMaxToken ?? 45,
  );
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const SAUDI_NATIONAL_ID_RE =
  /(?<![0-9])[12][0-9]{3}[\s\-]?[0-9]{3}[\s\-]?[0-9]{3}(?![0-9])/;

function normalizeDigitsToWestern(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0));
}

function containsSaudiNationalId(text: string): boolean {
  return SAUDI_NATIONAL_ID_RE.test(normalizeDigitsToWestern(text));
}

function resolveClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function enforceRateLimit(
  limiter: ReturnType<typeof createPublicOutputRateLimiter>,
  ctx: TrpcContext,
  tokenKey: string,
): void {
  const allowed = limiter.allow(resolveClientIp(ctx), tokenKey);
  if (!allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "تم تجاوز الحد المسموح من المحاولات المؤقتة؛ يرجى المحاولة بعد قليل.",
    });
  }
}

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حاليًا.",
    });
  }
  return db;
}

async function requireActiveOrgMembership(
  db: DbInstance,
  userId: number,
  organizationId: number,
): Promise<{ organizationName: string; role: string }> {
  const rows = await db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      organizationName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "الوصول محصور بالأعضاء النشطين في المدرسة المحددة فقط.",
    });
  }

  return {
    organizationName: match.organizationName,
    role: match.role,
  };
}

function resolvePptxConstructor(): typeof PptxGenJSModule {
  const mod = PptxGenJSModule as unknown as { default?: typeof PptxGenJSModule };
  return typeof PptxGenJSModule === "function" ? PptxGenJSModule : mod.default!;
}

function stripHex(hex: string, fallback = "006D5E"): string {
  const cleaned = hex.trim().replace(/^#/, "");
  return /^[0-9A-Fa-f]{6}$/.test(cleaned) ? cleaned.toUpperCase() : fallback;
}

function sanitizeSlideText(raw: string | null | undefined, maxLen = 600): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, maxLen);
}

function countDeckItems(payload: SersPlayDeckPayload): number {
  return (
    payload.questions.length +
    payload.trueFalseItems.length +
    payload.memoryPairs.length +
    payload.scrambleItems.length +
    payload.flashcards.length +
    payload.flipbookPages.length
  );
}

function toDeckDto(row: SersPlayDeck) {
  const payload = row.payloadJson;
  return {
    id: row.id,
    organizationId: row.organizationId,
    createdByUserId: row.createdByUserId,
    titleAr: row.titleAr,
    subjectAr: row.subjectAr,
    gradeAr: row.gradeAr,
    gameKind: row.gameKind,
    gameKindLabelAr: SERS_PLAY_GAME_KIND_META[row.gameKind].titleAr,
    descriptionAr: row.descriptionAr ?? null,
    payload,
    itemCount: countDeckItems(payload),
    linkedWorkItemId: row.linkedWorkItemId ?? null,
    linkedInboxId: row.linkedInboxId ?? null,
    d007LinkedAtIso: row.d007LinkedAt ? row.d007LinkedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function toWhiteboardDto(row: SersPlayWhiteboard) {
  const cards = Array.isArray(row.cardsJson) ? row.cardsJson : [];
  return {
    id: row.id,
    organizationId: row.organizationId,
    joinToken: row.joinToken,
    publicPath: buildPublicWhiteboardPath(row.joinToken),
    titleAr: row.titleAr,
    promptAr: row.promptAr,
    subjectAr: row.subjectAr ?? null,
    gradeAr: row.gradeAr ?? null,
    isLocked: row.isLocked,
    maxCards: row.maxCards,
    cards,
    cardCount: cards.length,
    lockedAtIso: row.lockedAt ? row.lockedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function extractAffectedRows(result: unknown): number {
  if (Array.isArray(result) && result.length > 0) {
    const first = result[0] as { affectedRows?: number } | undefined;
    if (typeof first?.affectedRows === "number") return first.affectedRows;
  }
  const obj = result as { affectedRows?: number } | undefined;
  return typeof obj?.affectedRows === "number" ? obj.affectedRows : 0;
}

// ─── Real Dual RTL Arabic PPTX Generator (`pptxgenjs`) ───────────────────────

async function buildSersPlayDualPptx(params: {
  readonly deck: SersPlayDeck;
  readonly schoolNameAr: string;
  readonly orientation: PptxOrientation;
  readonly includeTeacherNotesSlide: boolean;
  readonly themeId?: string;
}): Promise<{
  readonly filename: string;
  readonly mimeType: typeof PPTX_MIME_TYPE;
  readonly base64: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly slideCount: number;
  readonly orientation: PptxOrientation;
  readonly includesTeacherNotesSlide: boolean;
}> {
  const { deck, schoolNameAr, orientation, includeTeacherNotesSlide } = params;
  const dims = PPTX_ORIENTATION_DIMENSIONS[orientation];
  const isPortrait = orientation === "portrait";
  const theme = getVisualThemeById(params.themeId ?? "diriyah_emerald");
  const kindMeta = SERS_PLAY_GAME_KIND_META[deck.gameKind];
  const payload = deck.payloadJson;

  const primary = stripHex(theme.palette.primary, "006D5E");
  const primaryDark = stripHex(theme.palette.primaryDark, "004D42");
  const accent = stripHex(theme.palette.accent, "C8A951");
  const surface = stripHex(theme.palette.surface, "FFFFFF");
  const surfaceMuted = stripHex(theme.palette.surfaceMuted, "F5F9F7");
  const border = stripHex(theme.palette.border, "B5D6CE");
  const textPrimary = stripHex(theme.palette.textPrimary, "0F172A");
  const textSecondary = stripHex(theme.palette.textSecondary, "334155");
  const onPrimary = stripHex(theme.palette.onPrimary, "FFFFFF");

  return withDocumentRenderBudget(async signal => {
    requireActive(signal);
    const PptxGenJS = resolvePptxConstructor();
    const pres = new PptxGenJS();
    pres.defineLayout({
      name: dims.layoutName,
      width: dims.widthIn,
      height: dims.heightIn,
    });
    pres.layout = dims.layoutName;
    pres.rtlMode = true;
    pres.title = sanitizeSlideText(deck.titleAr, 200);
    pres.author = sanitizeSlideText(schoolNameAr, 160) || "SERS-PLAY";
    pres.subject = `${kindMeta.titleAr} — ${deck.subjectAr}`;

    let slideCount = 0;
    const marginX = isPortrait ? 0.55 : 0.7;
    const contentW = dims.widthIn - marginX * 2;

    const addHeaderBand = (
      slide: ReturnType<InstanceType<typeof PptxGenJSModule>["addSlide"]>,
      headingAr: string,
      badgeAr: string,
    ) => {
      slide.background = { color: surface };
      slide.addShape(pres.ShapeType.rect, {
        x: 0,
        y: 0,
        w: dims.widthIn,
        h: 0.85,
        fill: { color: primaryDark },
        line: { type: "none" },
      });
      slide.addShape(pres.ShapeType.rect, {
        x: 0,
        y: 0.85,
        w: dims.widthIn,
        h: 0.08,
        fill: { color: accent },
        line: { type: "none" },
      });
      slide.addText(sanitizeSlideText(headingAr, 140), {
        x: marginX,
        y: 0.14,
        w: contentW - 2.3,
        h: 0.56,
        fontSize: isPortrait ? 18 : 20,
        bold: true,
        color: onPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
      slide.addText(sanitizeSlideText(badgeAr, 48), {
        x: marginX,
        y: 0.22,
        w: 2.1,
        h: 0.42,
        fontSize: 11,
        bold: true,
        color: primaryDark,
        fill: { color: accent },
        align: "center",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
      });
    };

    // ── Slide 1: Cover Slide ──
    const cover = pres.addSlide();
    slideCount += 1;
    cover.background = { color: surfaceMuted };
    cover.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: dims.widthIn,
      h: isPortrait ? 0.55 : 0.42,
      fill: { color: primaryDark },
      line: { type: "none" },
    });
    cover.addShape(pres.ShapeType.rect, {
      x: 0,
      y: isPortrait ? 0.55 : 0.42,
      w: dims.widthIn,
      h: 0.1,
      fill: { color: accent },
      line: { type: "none" },
    });
    cover.addText(`SERS-PLAY  •  ${kindMeta.titleAr}`, {
      x: marginX,
      y: isPortrait ? 1.15 : 1.0,
      w: contentW,
      h: 0.5,
      fontSize: 15,
      bold: true,
      color: primary,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
    });
    cover.addText(sanitizeSlideText(deck.titleAr, 180), {
      x: marginX,
      y: isPortrait ? 1.8 : 1.65,
      w: contentW,
      h: 1.4,
      fontSize: isPortrait ? 28 : 32,
      bold: true,
      color: primaryDark,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
      fit: "shrink",
    });
    cover.addText(
      `المادة: ${deck.subjectAr}  |  الصف: ${deck.gradeAr}  |  ${schoolNameAr}`,
      {
        x: marginX,
        y: isPortrait ? 3.5 : 3.35,
        w: contentW,
        h: 0.65,
        fontSize: 15,
        color: textSecondary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
      },
    );
    if (deck.descriptionAr) {
      cover.addText(sanitizeSlideText(deck.descriptionAr, 360), {
        x: marginX,
        y: isPortrait ? 4.4 : 4.2,
        w: contentW,
        h: 1.4,
        fontSize: 13.5,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
    }

    // ── Interactive Content Slides: Questions (Quiz Race / Nafis KS-15) ──
    const questionsSlice = payload.questions.slice(0, 18);
    for (let idx = 0; idx < questionsSlice.length; idx += 1) {
      const q = questionsSlice[idx]!;
      requireActive(signal);
      const slide = pres.addSlide();
      slideCount += 1;
      const domainBadge = q.nafisDomain
        ? `نافس • ${NAFIS_DOMAIN_LABELS_AR[q.nafisDomain]}`
        : `سؤال ${idx + 1}`;
      addHeaderBand(slide, `السؤال ${idx + 1} من ${payload.questions.length}`, domainBadge);

      slide.addShape(pres.ShapeType.roundRect, {
        x: marginX,
        y: 1.2,
        w: contentW,
        h: 1.55,
        fill: { color: surfaceMuted },
        line: { color: border, pt: 1 },
        rectRadius: 0.08,
      });
      slide.addText(sanitizeSlideText(q.promptAr, 420), {
        x: marginX + 0.2,
        y: 1.32,
        w: contentW - 0.4,
        h: 1.3,
        fontSize: isPortrait ? 16 : 18,
        bold: true,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });

      const letters = ["أ", "ب", "ج", "د", "هـ", "و"];
      const optionsText = q.optionsAr
        .map((opt, optIdx) => `${letters[optIdx] ?? String(optIdx + 1)}) ${opt}`)
        .join("\n");
      slide.addText(optionsText, {
        x: marginX + 0.15,
        y: 3.05,
        w: contentW - 0.3,
        h: isPortrait ? 4.8 : 3.4,
        fontSize: isPortrait ? 15 : 16,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        paraSpaceAfter: 10,
      });
    }

    // ── True / False Sprint Slides ──
    for (let i = 0; i < Math.min(payload.trueFalseItems.length, 16); i += 2) {
      const chunk = payload.trueFalseItems.slice(i, i + 2);
      const slide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(slide, `جولة صح أم خطأ (${i + 1}–${i + chunk.length})`, "سباق سريع");
      chunk.forEach((item, cIdx) => {
        const topY = 1.3 + cIdx * 2.5;
        slide.addShape(pres.ShapeType.roundRect, {
          x: marginX,
          y: topY,
          w: contentW,
          h: 2.15,
          fill: { color: surfaceMuted },
          line: { color: border, pt: 1 },
          rectRadius: 0.08,
        });
        slide.addText(`${i + cIdx + 1}. ${sanitizeSlideText(item.statementAr, 340)}`, {
          x: marginX + 0.2,
          y: topY + 0.2,
          w: contentW - 0.4,
          h: 1.15,
          fontSize: 16,
          bold: true,
          color: textPrimary,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
          fit: "shrink",
        });
        slide.addText("الخيارات:   [  ✓ صح  ]     [  ✗ خطأ  ]", {
          x: marginX + 0.2,
          y: topY + 1.48,
          w: contentW - 0.4,
          h: 0.45,
          fontSize: 13.5,
          bold: true,
          color: primary,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
        });
      });
    }

    // ── Memory Match Pairs Slide(s) ──
    for (let i = 0; i < Math.min(payload.memoryPairs.length, 16); i += 4) {
      const chunk = payload.memoryPairs.slice(i, i + 4);
      const slide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(slide, "تحدي مطابقة الذاكرة — صِل المصطلح بما يناسبه", "مطابقة الذاكرة");
      const lines = chunk.map(
        (pair, pIdx) => `${i + pIdx + 1}. ${pair.termAr}  ⟵  ${pair.matchAr}`,
      );
      slide.addText(lines.join("\n\n"), {
        x: marginX,
        y: 1.35,
        w: contentW,
        h: dims.heightIn - 2.0,
        fontSize: 15,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
      });
    }

    // ── Word Scramble Slides ──
    for (let i = 0; i < Math.min(payload.scrambleItems.length, 12); i += 2) {
      const chunk = payload.scrambleItems.slice(i, i + 2);
      const slide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(slide, "ترتيب الكلمات والمفاهيم العلمية", "ترتيب الكلمات");
      chunk.forEach((item, cIdx) => {
        const topY = 1.35 + cIdx * 2.55;
        const scrambled =
          item.scrambledSegmentsAr?.join("  •  ") ||
          item.targetWordAr.split(" ").reverse().join("  •  ");
        slide.addShape(pres.ShapeType.roundRect, {
          x: marginX,
          y: topY,
          w: contentW,
          h: 2.2,
          fill: { color: surfaceMuted },
          line: { color: border, pt: 1 },
          rectRadius: 0.08,
        });
        slide.addText(`المقاطع المبعثرة: ${scrambled}`, {
          x: marginX + 0.2,
          y: topY + 0.18,
          w: contentW - 0.4,
          h: 0.75,
          fontSize: 17,
          bold: true,
          color: primaryDark,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
        });
        slide.addText(`تلميح: ${sanitizeSlideText(item.hintAr, 240)}`, {
          x: marginX + 0.2,
          y: topY + 1.05,
          w: contentW - 0.4,
          h: 0.95,
          fontSize: 13.5,
          color: textSecondary,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
        });
      });
    }

    // ── SERS-Cards SRS Flashcard Slides ──
    const flashcardsSlice = payload.flashcards.slice(0, 12);
    for (let idx = 0; idx < flashcardsSlice.length; idx += 1) {
      const card = flashcardsSlice[idx]!;
      const slide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(slide, `بطاقة SERS-Cards رقم ${idx + 1}`, `صندوق SRS ${card.srsBox}`);
      slide.addShape(pres.ShapeType.roundRect, {
        x: marginX,
        y: 1.35,
        w: contentW,
        h: 2.1,
        fill: { color: surfaceMuted },
        line: { color: primary, pt: 1.5 },
        rectRadius: 0.1,
      });
      slide.addText(`الوجه الأمامي:\n${sanitizeSlideText(card.frontAr, 280)}`, {
        x: marginX + 0.2,
        y: 1.5,
        w: contentW - 0.4,
        h: 1.8,
        fontSize: 17,
        bold: true,
        color: primaryDark,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
      slide.addShape(pres.ShapeType.roundRect, {
        x: marginX,
        y: 3.75,
        w: contentW,
        h: 2.4,
        fill: { color: surface },
        line: { color: accent, pt: 1.5 },
        rectRadius: 0.1,
      });
      slide.addText(`الوجه الخلفي (الإجابة):\n${sanitizeSlideText(card.backAr, 420)}`, {
        x: marginX + 0.2,
        y: 3.9,
        w: contentW - 0.4,
        h: 2.1,
        fontSize: 15,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
    }

    // ── Flipbook RTL Spread Slides ──
    for (const page of payload.flipbookPages.slice(0, 12)) {
      const slide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(
        slide,
        `الكتاب التفاعلي — صفحة ${page.pageNumber}: ${sanitizeSlideText(page.titleAr, 110)}`,
        "Flipbook",
      );
      slide.addText(sanitizeSlideText(page.bodyAr, 1100), {
        x: marginX,
        y: 1.35,
        w: contentW,
        h: 3.2,
        fontSize: 15.5,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
      if (page.calloutAr) {
        slide.addShape(pres.ShapeType.roundRect, {
          x: marginX,
          y: 4.85,
          w: contentW,
          h: 1.25,
          fill: { color: surfaceMuted },
          line: { color: accent, pt: 1.5 },
          rectRadius: 0.08,
        });
        slide.addText(`💡 ${sanitizeSlideText(page.calloutAr, 260)}`, {
          x: marginX + 0.2,
          y: 5.0,
          w: contentW - 0.4,
          h: 0.95,
          fontSize: 14,
          bold: true,
          color: primaryDark,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
        });
      }
    }

    // ── Optional PhET Simulation Slide (Strictly Allowlisted URL) ──
    if (payload.phetSimulationId) {
      const matchedSim = PHET_SIMULATIONS_CATALOG.find(
        sim => sim.id === payload.phetSimulationId && isAllowedPhetUrl(sim.embedUrl),
      );
      if (matchedSim) {
        const slide = pres.addSlide();
        slideCount += 1;
        addHeaderBand(slide, `معمل PhET الافتراضي المرافق: ${matchedSim.titleAr}`, "PhET HTML5");
        slide.addText(
          [
            `المادة: ${matchedSim.subjectAr} (${matchedSim.gradeBandAr})`,
            `الوصف: ${matchedSim.summaryAr}`,
            ...matchedSim.learningObjectivesAr.map(obj => `• ${obj}`),
            `الرابط المعتمد: ${matchedSim.embedUrl}`,
          ].join("\n\n"),
          {
            x: marginX,
            y: 1.35,
            w: contentW,
            h: dims.heightIn - 2.0,
            fontSize: 14.5,
            color: textPrimary,
            align: "right",
            rtlMode: true,
            lang: "ar-SA",
            fontFace: "Cairo",
          },
        );
      }
    }

    // ── Dual PPTX Teacher-Notes Slide (Included when includeTeacherNotesSlide=true) ──
    if (includeTeacherNotesSlide) {
      const notesSlide = pres.addSlide();
      slideCount += 1;
      addHeaderBand(notesSlide, "ملاحظات المعلم وإرشادات التنفيذ الصفي (العرض المزدوج)", "دليل التنفيذ");

      const answerDigestLines: string[] = [];
      payload.questions.slice(0, 6).forEach((q, idx) => {
        const correctOpt = q.optionsAr[q.correctIndex] ?? "";
        answerDigestLines.push(`• سؤال ${idx + 1}: ${correctOpt}`);
      });
      payload.trueFalseItems.slice(0, 6).forEach((item, idx) => {
        answerDigestLines.push(`• عبارة ${idx + 1}: ${item.isTrue ? "صح ✓" : "خطأ ✗"}`);
      });

      const teacherGuidanceLines = [
        `الاستراتيجية: ${kindMeta.titleAr} (الزمن المقترح: ${kindMeta.defaultDurationMinutes} دقائق).`,
        payload.teacherNotesAr
          ? `توجيهات المعلم: ${sanitizeSlideText(payload.teacherNotesAr, 700)}`
          : "توجيهات المعلم: ابدأ بتهيئة قصيرة، ثم أدر جولة تفاعلية جماعية واختم بتلخيص نواتج التعلم وتوثيق الشاهد تحت المعيار D007.",
        answerDigestLines.length > 0
          ? `ملخص التصحيح السريع للمعلم:\n${answerDigestLines.join("\n")}`
          : "ملاحظة التقييم: راقب تفاعل الطلاب عبر سبورة الفصل بـ QR لضمان مشاركة جميع الطلبة.",
      ];

      notesSlide.addShape(pres.ShapeType.roundRect, {
        x: marginX,
        y: 1.25,
        w: contentW,
        h: dims.heightIn - 1.9,
        fill: { color: surfaceMuted },
        line: { color: primary, pt: 1.2 },
        rectRadius: 0.08,
      });
      notesSlide.addText(teacherGuidanceLines.join("\n\n"), {
        x: marginX + 0.2,
        y: 1.45,
        w: contentW - 0.4,
        h: dims.heightIn - 2.3,
        fontSize: 14,
        color: textPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
      notesSlide.addNotes(
        sanitizeSlideText(
          payload.teacherNotesAr ||
            `إرشادات المعلم لحزمة ${deck.titleAr} (${kindMeta.titleAr})`,
          1000,
        ),
      );
    }

    const rawOut = await pres.write({ outputType: "nodebuffer" });
    const buffer = Buffer.isBuffer(rawOut) ? rawOut : Buffer.from(rawOut as Uint8Array);
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const safeSlug = deck.titleAr
      .normalize("NFKC")
      .replace(/[^A-Za-z0-9\u0600-\u06FF_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);

    return {
      filename: `SERS-PLAY-${safeSlug || deck.id}-${orientation}.pptx`,
      mimeType: PPTX_MIME_TYPE,
      base64: buffer.toString("base64"),
      sha256,
      byteLength: buffer.byteLength,
      slideCount,
      orientation,
      includesTeacherNotesSlide: includeTeacherNotesSlide,
    };
  });
}

// ─── Shared Public Portal Lookup (Atomic accessCount + 1 & PDPL Zero-Diagnosis) ─

async function loadPublicPortalContext(
  db: DbInstance,
  token: string,
  expectedKind: FamilyStudentPortalKind,
): Promise<{
  readonly organizationId: number;
  readonly schoolNameAr: string;
  readonly studentAliasId: number;
  readonly studentAliasCode: string;
  readonly gradeAr: string;
  readonly sectionAr: string;
  readonly labelAr: string | null;
  readonly accessCount: number;
  readonly expiresAtIso: string;
}> {
  const now = new Date();
  const updateRes = await db
    .update(familyStudentPortalTokens)
    .set({
      accessCount: sql`${familyStudentPortalTokens.accessCount} + 1`,
      lastAccessedAt: now,
    })
    .where(
      and(
        eq(familyStudentPortalTokens.token, token),
        eq(familyStudentPortalTokens.portalKind, expectedKind),
        eq(familyStudentPortalTokens.isRevoked, false),
        gt(familyStudentPortalTokens.expiresAt, now),
      ),
    );

  if (extractAffectedRows(updateRes) !== 1) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "رابط البوابة غير صالح أو منتهي الصلاحية أو غير مطابق لنوع البوابة.",
    });
  }

  const rows = await db
    .select({
      organizationId: familyStudentPortalTokens.organizationId,
      studentAliasId: familyStudentPortalTokens.studentAliasId,
      labelAr: familyStudentPortalTokens.labelAr,
      accessCount: familyStudentPortalTokens.accessCount,
      expiresAt: familyStudentPortalTokens.expiresAt,
      schoolNameAr: organizations.name,
      studentAliasCode: schoolStudentAliases.aliasCode,
      gradeAr: schoolStudentAliases.grade,
      sectionAr: schoolStudentAliases.section,
    })
    .from(familyStudentPortalTokens)
    .innerJoin(
      organizations,
      eq(organizations.id, familyStudentPortalTokens.organizationId),
    )
    .innerJoin(
      schoolStudentAliases,
      and(
        eq(schoolStudentAliases.id, familyStudentPortalTokens.studentAliasId),
        eq(
          schoolStudentAliases.organizationId,
          familyStudentPortalTokens.organizationId,
        ),
      ),
    )
    .where(
      and(
        eq(familyStudentPortalTokens.token, token),
        eq(familyStudentPortalTokens.portalKind, expectedKind),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "تعذّر العثور على بيانات البوابة المطلوبة.",
    });
  }

  return {
    organizationId: row.organizationId,
    schoolNameAr: row.schoolNameAr,
    studentAliasId: row.studentAliasId,
    studentAliasCode: row.studentAliasCode,
    gradeAr: row.gradeAr,
    sectionAr: row.sectionAr,
    labelAr:
      row.labelAr && !containsMedicalDiagnosisLeak(row.labelAr)
        ? row.labelAr
        : null,
    accessCount: row.accessCount,
    expiresAtIso: row.expiresAt.toISOString(),
  };
}

// ─── Main SERS-PLAY & Portals Router ─────────────────────────────────────────

export const sersPlayRouter = router({
  // ── 1. Interactive Decks (6 Games + SERS-Cards + Flipbook + Nafis KS-15) ──
  decks: router({
    list: protectedProcedure
      .input(
        z.object({
          organizationId: z.number().int().positive(),
          gameKind: z.enum(SERS_PLAY_GAME_KINDS_6).optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const whereClause = input.gameKind
          ? and(
              eq(sersPlayDecks.organizationId, input.organizationId),
              eq(sersPlayDecks.gameKind, input.gameKind),
            )
          : eq(sersPlayDecks.organizationId, input.organizationId);

        const rows = await db
          .select()
          .from(sersPlayDecks)
          .where(whereClause)
          .orderBy(desc(sersPlayDecks.updatedAt))
          .limit(100);

        return {
          decks: rows.map(toDeckDto),
          sampleDecks: SERS_PLAY_SAMPLE_DECKS,
          gameKindsMeta: SERS_PLAY_GAME_KIND_META,
        };
      }),

    save: protectedProcedure
      .input(saveSersPlayDeckInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        if (input.payload.phetSimulationId) {
          const sim = PHET_SIMULATIONS_CATALOG.find(
            s => s.id === input.payload.phetSimulationId,
          );
          if (!sim || !isAllowedPhetUrl(sim.embedUrl)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "معرّف محاكاة PhET المختار غير مدرج ضمن القائمة المعتمدة.",
            });
          }
        }

        if (input.deckId) {
          const existing = await db
            .select()
            .from(sersPlayDecks)
            .where(
              and(
                eq(sersPlayDecks.id, input.deckId),
                eq(sersPlayDecks.organizationId, input.organizationId),
              ),
            )
            .limit(1);

          if (!existing[0]) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "الحقيبة التفاعلية غير موجودة في هذه المدرسة.",
            });
          }

          await db
            .update(sersPlayDecks)
            .set({
              titleAr: input.titleAr,
              subjectAr: input.subjectAr,
              gradeAr: input.gradeAr,
              gameKind: input.gameKind,
              descriptionAr: input.descriptionAr ?? null,
              payloadJson: input.payload,
            })
            .where(
              and(
                eq(sersPlayDecks.id, input.deckId),
                eq(sersPlayDecks.organizationId, input.organizationId),
              ),
            );

          const [updated] = await db
            .select()
            .from(sersPlayDecks)
            .where(eq(sersPlayDecks.id, input.deckId))
            .limit(1);

          await db.insert(auditLogs).values({
            actorUserId: ctx.user.id,
            action: "sers_play.deck_updated",
            resourceType: "sers_play_deck",
            resourceId: String(input.deckId),
            metadata: {
              organizationId: input.organizationId,
              gameKind: input.gameKind,
            },
          });

          return { deck: toDeckDto(updated!) };
        }

        const [insertRes] = await db.insert(sersPlayDecks).values({
          organizationId: input.organizationId,
          createdByUserId: ctx.user.id,
          titleAr: input.titleAr,
          subjectAr: input.subjectAr,
          gradeAr: input.gradeAr,
          gameKind: input.gameKind,
          descriptionAr: input.descriptionAr ?? null,
          payloadJson: input.payload,
        });

        const insertedId = Number((insertRes as { insertId?: number }).insertId);
        const [created] = await db
          .select()
          .from(sersPlayDecks)
          .where(eq(sersPlayDecks.id, insertedId))
          .limit(1);

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.deck_created",
          resourceType: "sers_play_deck",
          resourceId: String(insertedId),
          metadata: {
            organizationId: input.organizationId,
            gameKind: input.gameKind,
          },
        });

        return { deck: toDeckDto(created!) };
      }),

    delete: protectedProcedure
      .input(
        z.object({
          organizationId: z.number().int().positive(),
          deckId: z.number().int().positive(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const delRes = await db
          .delete(sersPlayDecks)
          .where(
            and(
              eq(sersPlayDecks.id, input.deckId),
              eq(sersPlayDecks.organizationId, input.organizationId),
            ),
          );

        if (extractAffectedRows(delRes) !== 1) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "تعذّر العثور على الحقيبة المطلوب حذفها داخل هذه المدرسة.",
          });
        }

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.deck_deleted",
          resourceType: "sers_play_deck",
          resourceId: String(input.deckId),
          metadata: { organizationId: input.organizationId },
        });

        return { ok: true as const, deletedId: input.deckId };
      }),

    exportDualPptx: protectedProcedure
      .input(exportDualPptxInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const org = await requireActiveOrgMembership(
          db,
          ctx.user.id,
          input.organizationId,
        );

        const [deck] = await db
          .select()
          .from(sersPlayDecks)
          .where(
            and(
              eq(sersPlayDecks.id, input.deckId),
              eq(sersPlayDecks.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!deck) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الحقيبة التفاعلية غير موجودة داخل المدرسة المحددة.",
          });
        }

        const result = await buildSersPlayDualPptx({
          deck,
          schoolNameAr: org.organizationName,
          orientation: input.orientation,
          includeTeacherNotesSlide: input.includeTeacherNotesSlide,
          themeId: input.themeId,
        });

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.export_dual_pptx",
          resourceType: "sers_play_deck",
          resourceId: String(deck.id),
          metadata: {
            organizationId: input.organizationId,
            slideCount: result.slideCount,
            orientation: result.orientation,
            includesTeacherNotesSlide: result.includesTeacherNotesSlide,
          },
        });

        return result;
      }),

    linkEvidenceD007: protectedProcedure
      .input(linkDeckEvidenceD007InputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const [deck] = await db
          .select()
          .from(sersPlayDecks)
          .where(
            and(
              eq(sersPlayDecks.id, input.deckId),
              eq(sersPlayDecks.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!deck) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الحقيبة التفاعلية غير موجودة داخل المدرسة المحددة.",
          });
        }

        if (
          input.classroomSummaryAr &&
          containsMedicalDiagnosisLeak(input.classroomSummaryAr)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "يُحظر تضمين ألفاظ تشخيصية طبية داخل ملخص الشاهد التربوي وفق ضوابط PDPL.",
          });
        }

        const summary = buildSersPlayD007EvidenceSummary({
          deckTitleAr: deck.titleAr,
          subjectAr: deck.subjectAr,
          gradeAr: deck.gradeAr,
          gameKind: deck.gameKind,
          itemCount: countDeckItems(deck.payloadJson),
          participatingStudentsCount: input.participatingStudentsCount,
          classroomSummaryAr: input.classroomSummaryAr,
        });

        const now = new Date();
        const linked = await db.transaction(async tx => {
          let workItemId = deck.linkedWorkItemId ?? null;
          if (!workItemId) {
            const [wiRes] = await tx.insert(workItems).values({
              creatorUserId: ctx.user.id,
              ownerType: "organization",
              ownerOrganizationId: input.organizationId,
              type: "report",
              title: summary.titleAr,
              status: "draft",
              metadata: {
                sourceModule: "SERS-PLAY",
                standardCode: D007_EVIDENCE_STANDARD_CODE,
                indicatorCode: D007_EVIDENCE_INDICATOR_CODE,
                deckId: deck.id,
                gameKind: deck.gameKind,
                summaryAr: summary.summaryAr,
              },
            });
            workItemId = Number((wiRes as { insertId?: number }).insertId);
          } else {
            await tx
              .update(workItems)
              .set({
                title: summary.titleAr,
                metadata: {
                  sourceModule: "SERS-PLAY",
                  standardCode: D007_EVIDENCE_STANDARD_CODE,
                  indicatorCode: D007_EVIDENCE_INDICATOR_CODE,
                  deckId: deck.id,
                  gameKind: deck.gameKind,
                  summaryAr: summary.summaryAr,
                },
              })
              .where(eq(workItems.id, workItemId));
          }

          let inboxId = deck.linkedInboxId ?? null;
          if (!inboxId) {
            const [inboxRes] = await tx.insert(evidenceCaptureInbox).values({
              organizationId: input.organizationId,
              userId: ctx.user.id,
              sourceChannel: "module_auto",
              sourceModuleCode: "SERS-PLAY",
              sourceRecordId: String(deck.id),
              titleAr: summary.titleAr,
              summaryAr: summary.summaryAr,
              triageStatus: "linked",
              suggestedStandardCodesJson: [...summary.suggestedStandardCodes],
              linkedWorkItemId: workItemId,
            });
            inboxId = Number((inboxRes as { insertId?: number }).insertId);
          } else {
            await tx
              .update(evidenceCaptureInbox)
              .set({
                titleAr: summary.titleAr,
                summaryAr: summary.summaryAr,
                triageStatus: "linked",
                linkedWorkItemId: workItemId,
              })
              .where(eq(evidenceCaptureInbox.id, inboxId));
          }

          const existingLink = await tx
            .select({ id: evidenceMultiStandardLinks.id })
            .from(evidenceMultiStandardLinks)
            .where(
              and(
                eq(evidenceMultiStandardLinks.organizationId, input.organizationId),
                eq(evidenceMultiStandardLinks.workItemId, workItemId),
                eq(evidenceMultiStandardLinks.framework, D007_EVIDENCE_FRAMEWORK),
                eq(
                  evidenceMultiStandardLinks.standardCode,
                  D007_EVIDENCE_STANDARD_CODE,
                ),
                eq(
                  evidenceMultiStandardLinks.indicatorCode,
                  D007_EVIDENCE_INDICATOR_CODE,
                ),
              ),
            )
            .limit(1);

          let multiStandardLinkId = existingLink[0]?.id ?? null;
          if (!multiStandardLinkId) {
            const [linkRes] = await tx.insert(evidenceMultiStandardLinks).values({
              organizationId: input.organizationId,
              workItemId,
              sourceModuleCode: "SERS-PLAY",
              sourceRecordId: String(deck.id),
              framework: D007_EVIDENCE_FRAMEWORK,
              standardCode: D007_EVIDENCE_STANDARD_CODE,
              indicatorCode: D007_EVIDENCE_INDICATOR_CODE,
              weightContribution: 10,
              verifiedByUserId: ctx.user.id,
              verifiedAt: now,
            });
            multiStandardLinkId = Number(
              (linkRes as { insertId?: number }).insertId,
            );
          }

          await tx
            .update(sersPlayDecks)
            .set({
              linkedWorkItemId: workItemId,
              linkedInboxId: inboxId,
              d007LinkedAt: now,
            })
            .where(eq(sersPlayDecks.id, deck.id));

          return { workItemId, inboxId, multiStandardLinkId };
        });

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.link_evidence_d007",
          resourceType: "sers_play_deck",
          resourceId: String(deck.id),
          metadata: {
            organizationId: input.organizationId,
            standardCode: D007_EVIDENCE_STANDARD_CODE,
            workItemId: linked.workItemId,
            inboxId: linked.inboxId,
            multiStandardLinkId: linked.multiStandardLinkId,
          },
        });

        return {
          ok: true as const,
          standardCode: D007_EVIDENCE_STANDARD_CODE,
          indicatorCode: D007_EVIDENCE_INDICATOR_CODE,
          workItemId: linked.workItemId,
          inboxId: linked.inboxId,
          multiStandardLinkId: linked.multiStandardLinkId,
          titleAr: summary.titleAr,
          summaryAr: summary.summaryAr,
          linkedAtIso: now.toISOString(),
        };
      }),
  }),

  // ── 2. QR Classroom Whiteboard (`C-04` Zero-Login + Teacher Lock 409) ────
  whiteboard: router({
    create: protectedProcedure
      .input(createWhiteboardInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const cleanTitle = sanitizeWhiteboardText(input.titleAr, 160);
        const cleanPrompt = sanitizeWhiteboardText(input.promptAr, 400);
        if (!cleanTitle || !cleanPrompt) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "عنوان السبورة وسؤال النشاط مطلوبان بعد التنقية.",
          });
        }

        if (
          containsMedicalDiagnosisLeak(cleanTitle) ||
          containsMedicalDiagnosisLeak(cleanPrompt) ||
          containsSaudiNationalId(cleanTitle) ||
          containsSaudiNationalId(cleanPrompt)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `يُحظر تضمين بيانات طبية تشخيصية أو أرقام هوية في سبورة الفصل (${WHITEBOARD_PDPL_BLOCKED_CODE}).`,
          });
        }

        const joinToken = `wb_${randomBytes(12).toString("hex")}`;
        const [insertRes] = await db.insert(sersPlayWhiteboards).values({
          organizationId: input.organizationId,
          createdByUserId: ctx.user.id,
          joinToken,
          titleAr: cleanTitle,
          promptAr: cleanPrompt,
          subjectAr: input.subjectAr ? sanitizeWhiteboardText(input.subjectAr, 100) : null,
          gradeAr: input.gradeAr ? sanitizeWhiteboardText(input.gradeAr, 100) : null,
          isLocked: false,
          maxCards: input.maxCards,
          cardsJson: [],
        });

        const insertedId = Number((insertRes as { insertId?: number }).insertId);
        const [created] = await db
          .select()
          .from(sersPlayWhiteboards)
          .where(eq(sersPlayWhiteboards.id, insertedId))
          .limit(1);

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.whiteboard_created",
          resourceType: "sers_play_whiteboard",
          resourceId: String(insertedId),
          metadata: { organizationId: input.organizationId },
        });

        return { whiteboard: toWhiteboardDto(created!) };
      }),

    list: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const rows = await db
          .select()
          .from(sersPlayWhiteboards)
          .where(eq(sersPlayWhiteboards.organizationId, input.organizationId))
          .orderBy(desc(sersPlayWhiteboards.createdAt))
          .limit(50);

        return {
          whiteboards: rows.map(toWhiteboardDto),
        };
      }),

    getPublicBoard: publicProcedure
      .input(z.object({ joinToken: z.string().trim().min(8).max(96) }))
      .query(async ({ ctx, input }) => {
        enforceRateLimit(whiteboardReadLimiter, ctx, input.joinToken);
        const db = await requireDb();

        const rows = await db
          .select({
            joinToken: sersPlayWhiteboards.joinToken,
            titleAr: sersPlayWhiteboards.titleAr,
            promptAr: sersPlayWhiteboards.promptAr,
            subjectAr: sersPlayWhiteboards.subjectAr,
            gradeAr: sersPlayWhiteboards.gradeAr,
            isLocked: sersPlayWhiteboards.isLocked,
            maxCards: sersPlayWhiteboards.maxCards,
            cardsJson: sersPlayWhiteboards.cardsJson,
            schoolNameAr: organizations.name,
            updatedAt: sersPlayWhiteboards.updatedAt,
          })
          .from(sersPlayWhiteboards)
          .innerJoin(
            organizations,
            eq(organizations.id, sersPlayWhiteboards.organizationId),
          )
          .where(eq(sersPlayWhiteboards.joinToken, input.joinToken))
          .limit(1);

        const row = rows[0];
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط سبورة الفصل غير صالح أو لم يعد متاحًا.",
          });
        }

        const safeCards = (Array.isArray(row.cardsJson) ? row.cardsJson : []).filter(
          card =>
            !containsMedicalDiagnosisLeak(card.content) &&
            !containsMedicalDiagnosisLeak(card.studentAlias),
        );

        const payload = {
          joinToken: row.joinToken,
          schoolNameAr: row.schoolNameAr,
          titleAr: row.titleAr,
          promptAr: row.promptAr,
          subjectAr: row.subjectAr ?? null,
          gradeAr: row.gradeAr ?? null,
          isLocked: row.isLocked,
          maxCards: row.maxCards,
          cards: safeCards,
          cardCount: safeCards.length,
          pdplNoticeAr: PORTAL_PDPL_GUARD_BANNER_AR,
          updatedAtIso: row.updatedAt.toISOString(),
        };

        assertZeroMedicalDiagnosisLeak(
          JSON.stringify(payload),
          "public_whiteboard_read",
        );

        return { whiteboard: payload };
      }),

    submitStudentCard: publicProcedure
      .input(submitWhiteboardCardInputSchema)
      .mutation(async ({ ctx, input }) => {
        enforceRateLimit(whiteboardWriteLimiter, ctx, input.joinToken);
        const db = await requireDb();

        const cleanAlias = sanitizeWhiteboardText(input.studentAlias, 60);
        const cleanContent = sanitizeWhiteboardText(input.content, 280);
        if (!cleanAlias || !cleanContent) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يرجى إدخال اسم رمزي ومشاركة نصية صالحة خالية من الوسوم البرمجية.",
          });
        }

        if (
          containsMedicalDiagnosisLeak(cleanAlias) ||
          containsMedicalDiagnosisLeak(cleanContent) ||
          containsSaudiNationalId(cleanAlias) ||
          containsSaudiNationalId(cleanContent)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `تم حجب المشاركة حفاظًا على الخصوصية (PDPL): يُمنع إدخال تشخيصات طبية أو أرقام هوية (${WHITEBOARD_PDPL_BLOCKED_CODE}).`,
          });
        }

        const result = await db.transaction(async tx => {
          const [board] = await tx
            .select()
            .from(sersPlayWhiteboards)
            .where(eq(sersPlayWhiteboards.joinToken, input.joinToken))
            .for("update")
            .limit(1);

          if (!board) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "سبورة الفصل غير موجودة.",
            });
          }

          if (board.isLocked) {
            throw new TRPCError({
              code: "CONFLICT",
              message: `السبورة مقفلة حاليًا من قِبل المعلم ولا تقبل مشاركات جديدة (${WHITEBOARD_LOCKED_ERROR_CODE}).`,
            });
          }

          const existingCards = Array.isArray(board.cardsJson)
            ? [...board.cardsJson]
            : [];
          if (existingCards.length >= board.maxCards) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "اكتمل الحد الأقصى لعدد البطاقات في هذه السبورة.",
            });
          }

          const newCard: WhiteboardCard = {
            id: `card_${randomBytes(6).toString("hex")}`,
            studentAlias: cleanAlias,
            content: cleanContent,
            color: input.color,
            createdAtIso: new Date().toISOString(),
          };

          const updatedCards = [...existingCards, newCard];
          await tx
            .update(sersPlayWhiteboards)
            .set({ cardsJson: updatedCards })
            .where(eq(sersPlayWhiteboards.id, board.id));

          return {
            ok: true as const,
            card: newCard,
            totalCards: updatedCards.length,
          };
        });

        return result;
      }),

    toggleLock: protectedProcedure
      .input(toggleWhiteboardLockInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const now = new Date();
        const updRes = await db
          .update(sersPlayWhiteboards)
          .set({
            isLocked: input.isLocked,
            lockedAt: input.isLocked ? now : null,
          })
          .where(
            and(
              eq(sersPlayWhiteboards.id, input.whiteboardId),
              eq(sersPlayWhiteboards.organizationId, input.organizationId),
            ),
          );

        if (extractAffectedRows(updRes) !== 1) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "سبورة الفصل غير موجودة داخل المدرسة المحددة.",
          });
        }

        const [updated] = await db
          .select()
          .from(sersPlayWhiteboards)
          .where(eq(sersPlayWhiteboards.id, input.whiteboardId))
          .limit(1);

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: input.isLocked
            ? "sers_play.whiteboard_locked"
            : "sers_play.whiteboard_unlocked",
          resourceType: "sers_play_whiteboard",
          resourceId: String(input.whiteboardId),
          metadata: {
            organizationId: input.organizationId,
            isLocked: input.isLocked,
          },
        });

        return { whiteboard: toWhiteboardDto(updated!) };
      }),
  }),

  // ── 3. Zero-Login Family & Student Portals (`/p/family`, `/p/student`) ───
  portals: router({
    createToken: protectedProcedure
      .input(createPortalTokenInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        if (
          input.labelAr &&
          (containsMedicalDiagnosisLeak(input.labelAr) ||
            containsSaudiNationalId(input.labelAr))
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "يُحظر تضمين تشخيص طبي أو رقم هوية وطنية في تسمية رابط البوابة.",
          });
        }

        // Strict cross-org IDOR guard: student alias MUST belong to organizationId
        const [student] = await db
          .select({
            id: schoolStudentAliases.id,
            aliasCode: schoolStudentAliases.aliasCode,
            grade: schoolStudentAliases.grade,
            section: schoolStudentAliases.section,
          })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.id, input.studentAliasId),
              eq(schoolStudentAliases.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!student) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الرمز التعريفي للطالب غير موجود داخل هذه المدرسة.",
          });
        }

        const prefix = input.portalKind === "family" ? "fam" : "stu";
        const token = `${prefix}_${randomBytes(16).toString("hex")}`;
        const expiresAt = new Date(
          Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000,
        );

        const [insertRes] = await db.insert(familyStudentPortalTokens).values({
          organizationId: input.organizationId,
          createdByUserId: ctx.user.id,
          studentAliasId: student.id,
          portalKind: input.portalKind,
          token,
          labelAr: input.labelAr ?? null,
          isRevoked: false,
          expiresAt,
          accessCount: 0,
        });

        const insertedId = Number((insertRes as { insertId?: number }).insertId);

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.portal_token_created",
          resourceType: "family_student_portal_token",
          resourceId: String(insertedId),
          metadata: {
            organizationId: input.organizationId,
            portalKind: input.portalKind,
            studentAliasId: student.id,
          },
        });

        return {
          portalToken: {
            id: insertedId,
            organizationId: input.organizationId,
            portalKind: input.portalKind,
            token,
            publicPath: buildFamilyOrStudentPortalPath(input.portalKind, token),
            studentAliasId: student.id,
            studentAliasCode: student.aliasCode,
            gradeAr: student.grade,
            sectionAr: student.section,
            labelAr: input.labelAr ?? null,
            isRevoked: false,
            accessCount: 0,
            expiresAtIso: expiresAt.toISOString(),
            createdAtIso: new Date().toISOString(),
          },
        };
      }),

    listTokens: protectedProcedure
      .input(
        z.object({
          organizationId: z.number().int().positive(),
          portalKind: z.enum(FAMILY_STUDENT_PORTAL_KINDS).optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const whereClause = input.portalKind
          ? and(
              eq(familyStudentPortalTokens.organizationId, input.organizationId),
              eq(familyStudentPortalTokens.portalKind, input.portalKind),
            )
          : eq(familyStudentPortalTokens.organizationId, input.organizationId);

        const [tokenRows, studentRows] = await Promise.all([
          db
            .select({
              id: familyStudentPortalTokens.id,
              organizationId: familyStudentPortalTokens.organizationId,
              portalKind: familyStudentPortalTokens.portalKind,
              token: familyStudentPortalTokens.token,
              studentAliasId: familyStudentPortalTokens.studentAliasId,
              labelAr: familyStudentPortalTokens.labelAr,
              isRevoked: familyStudentPortalTokens.isRevoked,
              accessCount: familyStudentPortalTokens.accessCount,
              expiresAt: familyStudentPortalTokens.expiresAt,
              createdAt: familyStudentPortalTokens.createdAt,
              studentAliasCode: schoolStudentAliases.aliasCode,
              gradeAr: schoolStudentAliases.grade,
              sectionAr: schoolStudentAliases.section,
            })
            .from(familyStudentPortalTokens)
            .innerJoin(
              schoolStudentAliases,
              eq(schoolStudentAliases.id, familyStudentPortalTokens.studentAliasId),
            )
            .where(whereClause)
            .orderBy(desc(familyStudentPortalTokens.createdAt))
            .limit(100),
          db
            .select({
              id: schoolStudentAliases.id,
              aliasCode: schoolStudentAliases.aliasCode,
              grade: schoolStudentAliases.grade,
              section: schoolStudentAliases.section,
            })
            .from(schoolStudentAliases)
            .where(
              and(
                eq(schoolStudentAliases.organizationId, input.organizationId),
                eq(schoolStudentAliases.status, "active"),
              ),
            )
            .orderBy(desc(schoolStudentAliases.id))
            .limit(100),
        ]);

        return {
          tokens: tokenRows.map(row => ({
            id: row.id,
            organizationId: row.organizationId,
            portalKind: row.portalKind,
            token: row.token,
            publicPath: buildFamilyOrStudentPortalPath(row.portalKind, row.token),
            studentAliasId: row.studentAliasId,
            studentAliasCode: row.studentAliasCode,
            gradeAr: row.gradeAr,
            sectionAr: row.sectionAr,
            labelAr: row.labelAr ?? null,
            isRevoked: row.isRevoked,
            accessCount: row.accessCount,
            expiresAtIso: row.expiresAt.toISOString(),
            createdAtIso: row.createdAt.toISOString(),
          })),
          studentAliases: studentRows,
        };
      }),

    revokeToken: protectedProcedure
      .input(revokePortalTokenInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

        const now = new Date();
        const updRes = await db
          .update(familyStudentPortalTokens)
          .set({ isRevoked: true, revokedAt: now })
          .where(
            and(
              eq(familyStudentPortalTokens.id, input.tokenId),
              eq(familyStudentPortalTokens.organizationId, input.organizationId),
            ),
          );

        if (extractAffectedRows(updRes) !== 1) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط البوابة غير موجود داخل هذه المدرسة.",
          });
        }

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sers_play.portal_token_revoked",
          resourceType: "family_student_portal_token",
          resourceId: String(input.tokenId),
          metadata: { organizationId: input.organizationId },
        });

        return {
          ok: true as const,
          tokenId: input.tokenId,
          revokedAtIso: now.toISOString(),
        };
      }),

    getPublicFamilyPortal: publicProcedure
      .input(z.object({ token: z.string().trim().min(8).max(96) }))
      .query(async ({ ctx, input }): Promise<PublicFamilyPortalDto> => {
        enforceRateLimit(portalReadLimiter, ctx, input.token);
        const db = await requireDb();

        const base = await loadPublicPortalContext(db, input.token, "family");

        const [badgeRows, deckRows, clubRows, positiveBehRows] =
          await Promise.all([
            db
              .select({
                badgeCategory: studentSafetyBadges.badgeCategory,
                badgeLabelAr: studentSafetyBadges.badgeLabelAr,
                safeActionGuidanceAr: studentSafetyBadges.safeActionGuidanceAr,
              })
              .from(studentSafetyBadges)
              .where(
                and(
                  eq(studentSafetyBadges.organizationId, base.organizationId),
                  eq(studentSafetyBadges.studentAliasId, base.studentAliasId),
                  eq(studentSafetyBadges.isActive, true),
                ),
              )
              .limit(10),
            db
              .select({
                id: sersPlayDecks.id,
                titleAr: sersPlayDecks.titleAr,
                subjectAr: sersPlayDecks.subjectAr,
                gradeAr: sersPlayDecks.gradeAr,
                gameKind: sersPlayDecks.gameKind,
              })
              .from(sersPlayDecks)
              .where(eq(sersPlayDecks.organizationId, base.organizationId))
              .orderBy(desc(sersPlayDecks.updatedAt))
              .limit(6),
            db
              .select({ id: actClubSessions.id })
              .from(actClubSessions)
              .where(eq(actClubSessions.organizationId, base.organizationId))
              .limit(50),
            db
              .select({ id: behCaseRecords.id })
              .from(behCaseRecords)
              .where(
                and(
                  eq(behCaseRecords.organizationId, base.organizationId),
                  eq(behCaseRecords.studentAliasId, base.studentAliasCode),
                  gt(behCaseRecords.excellenceBonusPoints, 0),
                ),
              )
              .limit(50),
          ]);

        // Strict PDPL zero-diagnosis sanitization on every safety badge
        const safetyGuidanceBadges: PortalSafeSafetyBadgeDto[] = badgeRows
          .filter(b => !containsMedicalDiagnosisLeak(b.badgeLabelAr))
          .map(b => ({
            badgeCategory: b.badgeCategory,
            badgeLabelAr: b.badgeLabelAr,
            safeActionGuidanceAr: sanitizeNonDiagnosticGuidanceAr(
              b.safeActionGuidanceAr,
              b.badgeCategory,
            ),
          }));

        const featuredDecks: PortalRecommendedDeckDto[] = deckRows
          .filter(
            d =>
              !containsMedicalDiagnosisLeak(d.titleAr) &&
              !containsMedicalDiagnosisLeak(d.subjectAr),
          )
          .map(d => ({
            id: d.id,
            titleAr: d.titleAr,
            subjectAr: d.subjectAr,
            gradeAr: d.gradeAr,
            gameKind: d.gameKind,
            gameKindLabelAr: SERS_PLAY_GAME_KIND_META[d.gameKind].shortLabelAr,
          }));

        const dto: PublicFamilyPortalDto = {
          portalKind: "family",
          schoolNameAr: base.schoolNameAr,
          studentAliasCode: base.studentAliasCode,
          gradeAr: base.gradeAr,
          sectionAr: base.sectionAr,
          labelAr: base.labelAr,
          accessCount: base.accessCount,
          expiresAtIso: base.expiresAtIso,
          pdplNoticeAr: PORTAL_PDPL_GUARD_BANNER_AR,
          zeroDiagnosisVerified: true,
          safetyGuidanceBadges,
          engagementSummary: {
            activeInteractiveDecksCount: featuredDecks.length,
            activeClubMembershipsCount: clubRows.length,
            positiveCareSupportCount:
              safetyGuidanceBadges.length + positiveBehRows.length,
          },
          featuredDecks,
        };

        assertZeroMedicalDiagnosisLeak(
          JSON.stringify(dto),
          "public_family_portal_dto",
        );

        return dto;
      }),

    getPublicStudentPortal: publicProcedure
      .input(z.object({ token: z.string().trim().min(8).max(96) }))
      .query(async ({ ctx, input }): Promise<PublicStudentPortalDto> => {
        enforceRateLimit(portalReadLimiter, ctx, input.token);
        const db = await requireDb();

        const base = await loadPublicPortalContext(db, input.token, "student");

        const [deckRows, clubRows] = await Promise.all([
          db
            .select({
              id: sersPlayDecks.id,
              titleAr: sersPlayDecks.titleAr,
              subjectAr: sersPlayDecks.subjectAr,
              gradeAr: sersPlayDecks.gradeAr,
              gameKind: sersPlayDecks.gameKind,
            })
            .from(sersPlayDecks)
            .where(eq(sersPlayDecks.organizationId, base.organizationId))
            .orderBy(desc(sersPlayDecks.updatedAt))
            .limit(12),
          db
            .select({ id: actClubSessions.id })
            .from(actClubSessions)
            .where(eq(actClubSessions.organizationId, base.organizationId))
            .limit(50),
        ]);

        const activeChallengeDecks: PortalRecommendedDeckDto[] = deckRows
          .filter(
            d =>
              !containsMedicalDiagnosisLeak(d.titleAr) &&
              !containsMedicalDiagnosisLeak(d.subjectAr),
          )
          .map(d => ({
            id: d.id,
            titleAr: d.titleAr,
            subjectAr: d.subjectAr,
            gradeAr: d.gradeAr,
            gameKind: d.gameKind,
            gameKindLabelAr: SERS_PLAY_GAME_KIND_META[d.gameKind].shortLabelAr,
          }));

        const curatedPhetSimulations = PHET_SIMULATIONS_CATALOG.filter(sim =>
          isAllowedPhetUrl(sim.embedUrl),
        )
          .slice(0, 6)
          .map(sim => ({
            id: sim.id,
            titleAr: sim.titleAr,
            subjectAr: sim.subjectAr,
            embedUrl: sim.embedUrl,
          }));

        const dto: PublicStudentPortalDto = {
          portalKind: "student",
          schoolNameAr: base.schoolNameAr,
          studentAliasCode: base.studentAliasCode,
          gradeAr: base.gradeAr,
          sectionAr: base.sectionAr,
          labelAr: base.labelAr,
          accessCount: base.accessCount,
          expiresAtIso: base.expiresAtIso,
          pdplNoticeAr: PORTAL_PDPL_GUARD_BANNER_AR,
          zeroDiagnosisVerified: true,
          activeChallengeDecks,
          curatedPhetSimulations,
          motivationSummary: {
            availableDecksCount: activeChallengeDecks.length,
            nafisDecksCount: activeChallengeDecks.filter(
              d => d.gameKind === "nafis_challenge",
            ).length,
            activeClubsCount: clubRows.length,
          },
        };

        assertZeroMedicalDiagnosisLeak(
          JSON.stringify(dto),
          "public_student_portal_dto",
        );

        return dto;
      }),
  }),

  // ── 4. PhET Interactive HTML5 Catalog (`publicProcedure`, strict allowlist) ─
  phet: router({
    listSimulations: publicProcedure
      .input(
        z
          .object({
            subjectKey: z.enum(PHET_SUBJECT_KEYS).optional(),
            searchAr: z.string().trim().max(100).optional(),
          })
          .optional(),
      )
      .query(({ input }) => {
        const queryText = (input?.searchAr ?? "").trim().toLowerCase();
        const filtered = PHET_SIMULATIONS_CATALOG.filter(sim => {
          if (!isAllowedPhetUrl(sim.embedUrl)) return false;
          if (input?.subjectKey && sim.subjectKey !== input.subjectKey) {
            return false;
          }
          if (queryText) {
            const haystack =
              `${sim.titleAr} ${sim.titleEn} ${sim.subjectAr} ${sim.summaryAr}`.toLowerCase();
            return haystack.includes(queryText);
          }
          return true;
        });

        return {
          simulations: filtered,
          subjectLabelsAr: PHET_SUBJECT_LABELS_AR,
          totalCount: filtered.length,
        };
      }),
  }),
});

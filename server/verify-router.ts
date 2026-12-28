import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  assets,
  memberships,
  organizations,
  outputs,
  type OrganizationLetterheadHeader,
} from "../drizzle/domain-core";
import { certItems } from "../drizzle/school-modules";
import { auditLogs, users } from "../drizzle/schema";
import {
  normalizeNumeralMode,
  toWesternDigits,
  type NumeralMode,
} from "../shared/arabic-plural";
import { hasForbiddenMinistryClaim } from "../shared/report-appearance";
import {
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  listLiveSmartDocuments,
  searchSmartDocumentsArabic,
  SMART_DOCUMENT_DOMAIN_IDS,
  SMART_DOCUMENT_DOMAINS,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
} from "../shared/smart-documents-catalog";
import {
  PHOTO_CONSENT_4_CLAUSES_AR,
  PHOTO_CONSENT_4_CLAUSES_STRUCTURED,
  resolveConfidentialWatermarkPolicy,
  scanUnresolvedTruthSlots,
  TruthSlotConflictError,
} from "../shared/truth-slots";
import {
  CANONICAL_VISUAL_THEMES_8,
  CERTIFICATE_STRUCTURES_6,
  DEFAULT_VISUAL_THEME_ID,
  getCertificateStructureById,
  getLayoutMasterById,
  getVisualThemeById,
  LAYOUT_MASTERS_5,
  VISUAL_THEME_IDS,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import {
  liveCertificateRegistry,
  type CertificateLifecycleRegistry,
} from "./certificate-lifecycle";
import { getDb } from "./db";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Errors ──────────────────────────────────────────────────────────────────

export class VerifyAccessError extends Error {
  readonly code = "FORBIDDEN" as const;
  constructor(message: string) {
    super(message);
    this.name = "VerifyAccessError";
  }
}

export class VerifyValidationError extends Error {
  readonly code = "BAD_REQUEST" as const;
  constructor(message: string) {
    super(message);
    this.name = "VerifyValidationError";
  }
}

// ─── 12-Character Alphanumeric Verification Code Utilities ───────────────────

const BIDI_MARKS_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const CANONICAL_CODE12_RE = /^[A-Z0-9]{12}$/;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Generates a canonical 12-character uppercase alphanumeric verification code (`[A-Z0-9]{12}`).
 * - Given a 64-char SHA-256 hex digest: returns its first 12 uppercase characters (100% parity with `certificate-lifecycle.ts`).
 * - Given any other non-empty raw token/seed: computes SHA-256 and takes the first 12 uppercase characters.
 * - Given no seed: derives 12 uppercase alphanumeric characters from cryptographically secure random bytes.
 */
export function generateVerificationCode12(seedOrToken?: string): string {
  const trimmed = seedOrToken?.trim();
  if (!trimmed) {
    return sha256Hex(randomBytes(24).toString("hex")).slice(0, 12).toUpperCase();
  }
  if (SHA256_HEX_RE.test(trimmed)) {
    return trimmed.slice(0, 12).toUpperCase();
  }
  return sha256Hex(trimmed).slice(0, 12).toUpperCase();
}

/**
 * Normalizes user-entered verification codes from `/verify` or `/verify/:code`:
 * - Converts Arabic-Indic (`٠-٩`) and Extended Arabic-Indic (`۰-۹`) digits to Western `0-9`
 * - Strips BiDi control characters, hyphens, spaces, underscores, dots, and slashes
 * - Supports both 12-char forms (`SERS-XXXX-XXXX` -> `SERSXXXXXXXX`, `A1B2-C3D4-E5F6` -> `A1B2C3D4E5F6`)
 *   and visually prefixed 16-char forms (`SERS-A1B2-C3D4-E5F6` -> `A1B2C3D4E5F6`)
 * Returns `null` if the normalized result is not a valid 12-char alphanumeric code.
 */
export function normalizeVerificationCode12(rawInput: string): string | null {
  if (typeof rawInput !== "string") return null;
  const western = toWesternDigits(rawInput.replace(BIDI_MARKS_RE, ""));
  let compact = western.replace(/[\s\-_./]+/g, "").toUpperCase();

  // Visually prefixed 16-char form like "SERS-A1B2-C3D4-E5F6" -> 12-char code "A1B2C3D4E5F6"
  if (compact.length === 16 && compact.startsWith("SERS")) {
    compact = compact.slice(4);
  }

  if (!CANONICAL_CODE12_RE.test(compact)) {
    return null;
  }
  return compact;
}

/**
 * Formats a canonical 12-char code as grouped `XXXX-XXXX-XXXX` for crisp RTL `<bdi dir="ltr">` display.
 */
export function formatVerificationCode12Display(code12: string): string {
  const normalized = normalizeVerificationCode12(code12);
  if (!normalized) return code12.trim().toUpperCase();
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}`;
}

// ─── PII-Safe Public Document Verification (`authentic` | `revoked` | `not_found`) ──

export type PublicVerificationStatus = "authentic" | "revoked" | "not_found";

export interface PublicVerifiedDocumentMetadata {
  readonly documentType: "certificate" | "official_output";
  readonly certificateNumber?: string;
  readonly documentTitleAr: string;
  readonly issuingSchoolName: string;
  readonly issuedDate: string;
  readonly issuedAt: string;
  readonly versionNumber: number;
  readonly verificationCode12: string;
  readonly isSuperseded?: boolean;
  readonly revokedAt?: string | null;
  readonly revokedReasonAr?: string | null;
  /** Explicitly certifies that zero student/teacher personal identifiers are returned. */
  readonly piiRedacted: true;
}

export interface PublicDocumentVerificationResult {
  readonly valid: boolean;
  readonly status: PublicVerificationStatus;
  readonly httpStatus: 200 | 404 | 410;
  readonly normalizedCode12: string | null;
  readonly formattedCode12: string | null;
  readonly messageAr: string;
  readonly checkedAt: string;
  readonly document?: PublicVerifiedDocumentMetadata;
}

/**
 * Public 12-char verification lookup backed by `liveCertificateRegistry` and MySQL `cert_items` / `outputs`.
 * Strictly redacts all student/teacher/authority PII (never exposes recipientName, authorityName, email, phone, or national ID).
 */
export async function verifyDocumentByCode12(
  rawCode: string,
  registry: CertificateLifecycleRegistry = liveCertificateRegistry,
): Promise<PublicDocumentVerificationResult> {
  const checkedAt = new Date().toISOString();
  const normalizedCode12 = normalizeVerificationCode12(rawCode);

  if (!normalizedCode12) {
    return {
      valid: false,
      status: "not_found",
      httpStatus: 404,
      normalizedCode12: null,
      formattedCode12: null,
      messageAr: "صيغة رمز التحقق غير صالحة؛ يجب أن يتكون الرمز من 12 خانة.",
      checkedAt,
    };
  }

  const formattedCode12 = formatVerificationCode12Display(normalizedCode12);

  // 1. Fast path: live in-memory certificate lifecycle registry
  const regRecord = registry.getByTokenOrCode(normalizedCode12);
  if (regRecord) {
    const isRevoked = regRecord.status === "revoked" || regRecord.status === "superseded";
    const isSuperseded = regRecord.status === "superseded";
    const safeDocument: PublicVerifiedDocumentMetadata = {
      documentType: "certificate",
      certificateNumber: regRecord.certificateNumber,
      documentTitleAr: regRecord.title || "شهادة رسمية معتمدة",
      issuingSchoolName: regRecord.schoolName || "الجهة المدرسية المصدرة",
      issuedDate: regRecord.issuedDate,
      issuedAt: regRecord.issuedAt,
      versionNumber: regRecord.versionNumber,
      verificationCode12: regRecord.verificationCode12,
      isSuperseded,
      revokedAt: regRecord.revokedAt ?? null,
      revokedReasonAr: isRevoked
        ? regRecord.revokedReasonAr ?? "تم إبطال هذه الشهادة من الجهة المصدرة."
        : null,
      piiRedacted: true,
    };

    if (isRevoked) {
      return {
        valid: false,
        status: "revoked",
        httpStatus: 410,
        normalizedCode12,
        formattedCode12,
        messageAr: isSuperseded
          ? "تم إبطال هذه النسخة واستبدالها بنسخة محدثة من الجهة المصدرة."
          : regRecord.revokedReasonAr || "تم إبطال هذه الوثيقة من الجهة المصدرة ولا تعد سارية.",
        checkedAt,
        document: safeDocument,
      };
    }

    return {
      valid: true,
      status: "authentic",
      httpStatus: 200,
      normalizedCode12,
      formattedCode12,
      messageAr: "وثيقة رسمية موثّقة وسارية.",
      checkedAt,
      document: safeDocument,
    };
  }

  // 2. Persistent MySQL lookup (`cert_items` joined with `outputs` + `organizations`, then direct `outputs`)
  try {
    const db = await getDb();
    if (db) {
      // Strictly select ONLY non-PII columns (NEVER select `certItems.recipientName`!)
      const [certRow] = await db
        .select({
          itemId: certItems.id,
          certTitle: certItems.certTitle,
          issuedDate: certItems.issuedDate,
          outputToken: certItems.outputToken,
          createdAt: certItems.createdAt,
          revokedAt: outputs.revokedAt,
          expiresAt: outputs.expiresAt,
          schoolName: organizations.name,
        })
        .from(certItems)
        .innerJoin(outputs, eq(certItems.outputId, outputs.id))
        .leftJoin(organizations, eq(certItems.organizationId, organizations.id))
        .where(
          or(
            sql`UPPER(LEFT(SHA2(${certItems.outputToken}, 256), 12)) = ${normalizedCode12}`,
            sql`UPPER(REPLACE(${certItems.outputToken}, '-', '')) = ${normalizedCode12}`,
          ),
        )
        .limit(1);

      if (certRow) {
        const isExpired =
          certRow.expiresAt !== null && certRow.expiresAt.getTime() <= Date.now();
        const isRevoked = certRow.revokedAt !== null || isExpired;
        const safeDocument: PublicVerifiedDocumentMetadata = {
          documentType: "certificate",
          certificateNumber: String(certRow.itemId),
          documentTitleAr: certRow.certTitle || "شهادة رسمية معتمدة",
          issuingSchoolName: certRow.schoolName || "الجهة المدرسية المصدرة",
          issuedDate:
            certRow.issuedDate ?? certRow.createdAt.toISOString().slice(0, 10),
          issuedAt: certRow.createdAt.toISOString(),
          versionNumber: 1,
          verificationCode12: normalizedCode12,
          isSuperseded: false,
          revokedAt: certRow.revokedAt ? certRow.revokedAt.toISOString() : null,
          revokedReasonAr: certRow.revokedAt
            ? "تم إبطال هذه الشهادة من الجهة المصدرة."
            : isExpired
              ? "انتهت صلاحية رمز التحقق لهذه الشهادة."
              : null,
          piiRedacted: true,
        };

        if (isRevoked) {
          return {
            valid: false,
            status: "revoked",
            httpStatus: 410,
            normalizedCode12,
            formattedCode12,
            messageAr: safeDocument.revokedReasonAr ?? "تم إبطال هذه الوثيقة ولا تعد سارية.",
            checkedAt,
            document: safeDocument,
          };
        }

        return {
          valid: true,
          status: "authentic",
          httpStatus: 200,
          normalizedCode12,
          formattedCode12,
          messageAr: "وثيقة رسمية موثّقة وسارية.",
          checkedAt,
          document: safeDocument,
        };
      }

      // Direct `outputs` table fallback (non-certificate official exports with verification tokens)
      const [outputRow] = await db
        .select({
          id: outputs.id,
          type: outputs.type,
          token: outputs.token,
          revokedAt: outputs.revokedAt,
          expiresAt: outputs.expiresAt,
          createdAt: outputs.createdAt,
        })
        .from(outputs)
        .where(
          and(
            sql`${outputs.token} IS NOT NULL`,
            or(
              sql`UPPER(LEFT(SHA2(${outputs.token}, 256), 12)) = ${normalizedCode12}`,
              sql`UPPER(REPLACE(${outputs.token}, '-', '')) = ${normalizedCode12}`,
            ),
          ),
        )
        .limit(1);

      if (outputRow) {
        const isExpired =
          outputRow.expiresAt !== null && outputRow.expiresAt.getTime() <= Date.now();
        const isRevoked = outputRow.revokedAt !== null || isExpired;
        const safeDocument: PublicVerifiedDocumentMetadata = {
          documentType: "official_output",
          documentTitleAr: "مخرج مدرسي رسمي موثّق",
          issuingSchoolName: "الجهة المدرسية المصدرة",
          issuedDate: outputRow.createdAt.toISOString().slice(0, 10),
          issuedAt: outputRow.createdAt.toISOString(),
          versionNumber: 1,
          verificationCode12: normalizedCode12,
          isSuperseded: false,
          revokedAt: outputRow.revokedAt ? outputRow.revokedAt.toISOString() : null,
          revokedReasonAr: outputRow.revokedAt
            ? "تم إبطال هذا المخرج من الجهة المصدرة."
            : isExpired
              ? "انتهت صلاحية رمز التحقق لهذا المخرج."
              : null,
          piiRedacted: true,
        };

        if (isRevoked) {
          return {
            valid: false,
            status: "revoked",
            httpStatus: 410,
            normalizedCode12,
            formattedCode12,
            messageAr: safeDocument.revokedReasonAr ?? "تم إبطال هذا المخرج ولا يعد ساريًا.",
            checkedAt,
            document: safeDocument,
          };
        }

        return {
          valid: true,
          status: "authentic",
          httpStatus: 200,
          normalizedCode12,
          formattedCode12,
          messageAr: "وثيقة رسمية موثّقة وسارية.",
          checkedAt,
          document: safeDocument,
        };
      }
    }
  } catch {
    // Graceful fallback to not_found when DB is unreachable without exposing internal SQL details
  }

  return {
    valid: false,
    status: "not_found",
    httpStatus: 404,
    normalizedCode12,
    formattedCode12,
    messageAr: "لم يتم العثور على وثيقة مطابقة لرمز التحقق المدخل.",
    checkedAt,
  };
}

// ─── Active Organization Membership Guards ───────────────────────────────────

export type MembershipRoleCheckResult = {
  organizationId: number;
  role: "owner" | "admin" | "reviewer" | "member" | "system_admin";
};

/**
 * Verifies active membership in an active organization before attaching an optional
 * `organizationId` to a certificate issuance (closes S2 minor security note on `certificates.issueSingle`).
 * Fails closed when DB is unavailable for non-admin callers.
 */
export async function assertActiveOrgMembershipForCertificate(
  userId: number,
  organizationId: number,
  options: { isSystemAdmin?: boolean; requiredRoles?: readonly ("owner" | "admin" | "reviewer" | "member")[] } = {},
): Promise<MembershipRoleCheckResult> {
  const db = await getDb();
  if (!db) {
    if (options.isSystemAdmin) {
      return { organizationId, role: "system_admin" };
    }
    throw new VerifyAccessError(
      "تعذّر التحقق من عضويتك النشطة في المدرسة المطلوبة؛ حاول مرة أخرى بعد تهيئة الاتصال.",
    );
  }

  const [org] = await db
    .select({ id: organizations.id, status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.status !== "active") {
    throw new VerifyAccessError("المدرسة المحددة غير موجودة أو غير نشطة.");
  }

  if (options.isSystemAdmin) {
    return { organizationId: org.id, role: "system_admin" };
  }

  const conditions = [
    eq(memberships.organizationId, organizationId),
    eq(memberships.userId, userId),
    eq(memberships.status, "active"),
  ];
  if (options.requiredRoles && options.requiredRoles.length > 0) {
    conditions.push(inArray(memberships.role, [...options.requiredRoles]));
  }

  const [member] = await db
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .where(and(...conditions))
    .limit(1);

  if (!member) {
    throw new VerifyAccessError(
      options.requiredRoles && options.requiredRoles.length > 0
        ? "لا تملك صلاحية الإدارة النشطة في هذه المدرسة لتعديل هذه الإعدادات."
        : "لا تملك عضوية نشطة في المدرسة المحددة لإصدار هذه الشهادة.",
    );
  }

  return { organizationId: org.id, role: member.role };
}

// ─── Branding & Letterhead / Stamp / Signature Validation & Persistence ──────

const SAFE_RASTER_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const OBSOLETE_MINISTRY_RE = /وزارة\s+التربية\s+والتعليم/;
const DEPRECATED_LEADER_RE = /\u0642\u0627\u0626\u062F\u0629?\s+\u0645\u062F\u0631\u0633\u0629/;

function assertCleanOfficialBrandingText(value: string | undefined, fieldLabelAr: string): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!cleaned) return undefined;
  if (hasForbiddenMinistryClaim(cleaned)) {
    throw new VerifyValidationError(
      `لا يجوز إدراج ادعاء «معتمد من الوزارة» في حقل ${fieldLabelAr}.`,
    );
  }
  if (OBSOLETE_MINISTRY_RE.test(cleaned)) {
    throw new VerifyValidationError(
      `يُرجى استخدام المسمى الرسمي «وزارة التعليم» بدلًا من المسمى السابق في حقل ${fieldLabelAr}.`,
    );
  }
  if (DEPRECATED_LEADER_RE.test(cleaned)) {
    throw new VerifyValidationError(
      `يُرجى استخدام المسمى الرسمي «مدير المدرسة / مديرة المدرسة» في حقل ${fieldLabelAr}.`,
    );
  }
  return cleaned;
}

function assertSafeRasterDataUrl(
  value: string | null | undefined,
  fieldLabelAr: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value.trim() === "") return null;
  const trimmed = value.trim();
  if (trimmed.length > 1_500_000) {
    throw new VerifyValidationError(`حجم صورة ${fieldLabelAr} يتجاوز الحد المسموح.`);
  }
  if (!SAFE_RASTER_IMAGE_DATA_URL_RE.test(trimmed)) {
    throw new VerifyValidationError(
      `صيغة ${fieldLabelAr} غير مدعومة؛ يُسمح بصور PNG أو JPEG أو WebP الآمنة فقط.`,
    );
  }
  return trimmed;
}

const letterheadInputSchema = z.object({
  ministryLine: z.string().trim().max(160).optional(),
  educationRegion: z.string().trim().max(200).optional(),
  educationOffice: z.string().trim().max(200).optional(),
  schoolName: z.string().trim().max(200).optional(),
  schoolCode: z.string().trim().max(64).optional(),
  principalName: z.string().trim().max(200).optional(),
  schoolLogoDataUrl: z.string().max(1_500_000).nullable().optional(),
  transparentStampDataUrl: z.string().max(1_500_000).nullable().optional(),
  footerContact: z.string().trim().max(240).optional(),
});

export const saveLetterheadStampInputSchema = z.object({
  organizationId: z.number().int().positive().optional(),
  letterhead: letterheadInputSchema.optional(),
  transparentStampAssetId: z.number().int().positive().nullable().optional(),
  transparentStampDataUrl: z.string().max(1_500_000).nullable().optional(),
  defaultVisualThemeId: z.enum(VISUAL_THEME_IDS).optional(),
  defaultNumeralMode: z.enum(["arabic_indic", "western"]).optional(),
  signatureAssetId: z.number().int().positive().nullable().optional(),
  signatureDataUrl: z.string().max(1_500_000).nullable().optional(),
  preferredVisualThemeId: z.enum(VISUAL_THEME_IDS).optional(),
  preferredNumeralMode: z.enum(["arabic_indic", "western"]).optional(),
});

export type SaveLetterheadStampInput = z.infer<typeof saveLetterheadStampInputSchema>;

export interface BrandingSettingsResponse {
  readonly persisted: boolean;
  readonly user: {
    readonly signatureAssetId: number | null;
    readonly signatureDataUrl: string | null;
    readonly preferredVisualThemeId: VisualThemeId;
    readonly preferredNumeralMode: NumeralMode;
  };
  readonly organization: {
    readonly organizationId: number;
    readonly schoolName: string;
    readonly letterheadHeader: OrganizationLetterheadHeader | null;
    readonly transparentStampAssetId: number | null;
    readonly defaultVisualThemeId: VisualThemeId;
    readonly defaultNumeralMode: NumeralMode;
  } | null;
}

function resolveValidThemeId(raw: string | null | undefined): VisualThemeId {
  return getVisualThemeById(raw).id;
}

export async function getBrandingSettingsForUser(
  userId: number,
  options: { organizationId?: number; isSystemAdmin?: boolean } = {},
): Promise<BrandingSettingsResponse> {
  if (options.organizationId !== undefined) {
    await assertActiveOrgMembershipForCertificate(userId, options.organizationId, {
      isSystemAdmin: options.isSystemAdmin,
    });
  }

  const db = await getDb();
  if (!db) {
    return {
      persisted: false,
      user: {
        signatureAssetId: null,
        signatureDataUrl: null,
        preferredVisualThemeId: DEFAULT_VISUAL_THEME_ID,
        preferredNumeralMode: "western",
      },
      organization: null,
    };
  }

  const [userRow] = await db
    .select({
      signatureAssetId: users.signatureAssetId,
      signatureDataUrl: users.signatureDataUrl,
      preferredVisualThemeId: users.preferredVisualThemeId,
      preferredNumeralMode: users.preferredNumeralMode,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  let orgPayload: BrandingSettingsResponse["organization"] = null;
  if (options.organizationId !== undefined) {
    const [orgRow] = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        letterheadHeaderJson: organizations.letterheadHeaderJson,
        transparentStampAssetId: organizations.transparentStampAssetId,
        defaultVisualThemeId: organizations.defaultVisualThemeId,
        defaultNumeralMode: organizations.defaultNumeralMode,
      })
      .from(organizations)
      .where(eq(organizations.id, options.organizationId))
      .limit(1);

    if (orgRow) {
      orgPayload = {
        organizationId: orgRow.id,
        schoolName: orgRow.name,
        letterheadHeader: orgRow.letterheadHeaderJson ?? null,
        transparentStampAssetId: orgRow.transparentStampAssetId ?? null,
        defaultVisualThemeId: resolveValidThemeId(orgRow.defaultVisualThemeId),
        defaultNumeralMode: normalizeNumeralMode(orgRow.defaultNumeralMode),
      };
    }
  }

  return {
    persisted: true,
    user: {
      signatureAssetId: userRow?.signatureAssetId ?? null,
      signatureDataUrl: userRow?.signatureDataUrl ?? null,
      preferredVisualThemeId: resolveValidThemeId(userRow?.preferredVisualThemeId),
      preferredNumeralMode: normalizeNumeralMode(userRow?.preferredNumeralMode),
    },
    organization: orgPayload,
  };
}

export async function saveLetterheadStampForUser(
  userId: number,
  input: SaveLetterheadStampInput,
  options: { isSystemAdmin?: boolean } = {},
): Promise<BrandingSettingsResponse> {
  // Sanitize & validate text and raster data URLs up front
  const sanitizedSignatureUrl = assertSafeRasterDataUrl(input.signatureDataUrl, "التوقيع الشخصي");
  const sanitizedTopStampUrl = assertSafeRasterDataUrl(
    input.transparentStampDataUrl,
    "الختم الشفاف",
  );

  let sanitizedLetterhead: OrganizationLetterheadHeader | undefined;
  if (input.letterhead || sanitizedTopStampUrl !== undefined) {
    const lh = input.letterhead ?? {};
    const sanitizedLogoUrl = assertSafeRasterDataUrl(lh.schoolLogoDataUrl, "شعار المدرسة");
    const sanitizedLhStampUrl = assertSafeRasterDataUrl(
      lh.transparentStampDataUrl,
      "الختم الشفاف",
    );
    const effectiveStampUrl =
      sanitizedTopStampUrl !== undefined ? sanitizedTopStampUrl : sanitizedLhStampUrl;

    sanitizedLetterhead = {
      ...(lh.ministryLine !== undefined
        ? { ministryLine: assertCleanOfficialBrandingText(lh.ministryLine, "ترويسة الوزارة") }
        : {}),
      ...(lh.educationRegion !== undefined
        ? { educationRegion: assertCleanOfficialBrandingText(lh.educationRegion, "إدارة التعليم") }
        : {}),
      ...(lh.educationOffice !== undefined
        ? { educationOffice: assertCleanOfficialBrandingText(lh.educationOffice, "مكتب التعليم") }
        : {}),
      ...(lh.schoolName !== undefined
        ? { schoolName: assertCleanOfficialBrandingText(lh.schoolName, "اسم المدرسة") }
        : {}),
      ...(lh.schoolCode !== undefined
        ? { schoolCode: assertCleanOfficialBrandingText(lh.schoolCode, "الرقم الوزاري للمدرسة") }
        : {}),
      ...(lh.principalName !== undefined
        ? { principalName: assertCleanOfficialBrandingText(lh.principalName, "مدير المدرسة") }
        : {}),
      ...(lh.footerContact !== undefined
        ? { footerContact: assertCleanOfficialBrandingText(lh.footerContact, "بيانات التواصل") }
        : {}),
      ...(sanitizedLogoUrl !== undefined
        ? { schoolLogoDataUrl: sanitizedLogoUrl ?? undefined }
        : {}),
      ...(effectiveStampUrl !== undefined
        ? { transparentStampDataUrl: effectiveStampUrl ?? undefined }
        : {}),
    };
  }

  // Enforce strict owner/admin org authorization BEFORE touching any org state
  if (input.organizationId !== undefined) {
    await assertActiveOrgMembershipForCertificate(userId, input.organizationId, {
      isSystemAdmin: options.isSystemAdmin,
      requiredRoles: ["owner", "admin"],
    });
  }

  const db = await getDb();
  if (!db) {
    if (input.organizationId !== undefined) {
      throw new VerifyAccessError("تعذّر حفظ إعدادات المدرسة لعدم توفر اتصال قاعدة البيانات.");
    }
    return {
      persisted: false,
      user: {
        signatureAssetId: input.signatureAssetId ?? null,
        signatureDataUrl: sanitizedSignatureUrl ?? null,
        preferredVisualThemeId: resolveValidThemeId(input.preferredVisualThemeId),
        preferredNumeralMode: normalizeNumeralMode(input.preferredNumeralMode),
      },
      organization: null,
    };
  }

  // Validate referenced asset ownership before writing foreign keys
  if (input.signatureAssetId !== undefined && input.signatureAssetId !== null) {
    const [sigAsset] = await db
      .select({
        id: assets.id,
        ownerUserId: assets.ownerUserId,
        creatorUserId: assets.creatorUserId,
      })
      .from(assets)
      .where(eq(assets.id, input.signatureAssetId))
      .limit(1);
    if (
      !sigAsset ||
      (!options.isSystemAdmin &&
        sigAsset.ownerUserId !== userId &&
        sigAsset.creatorUserId !== userId)
    ) {
      throw new VerifyAccessError("لا تملك صلاحية ربط ملف التوقيع المحدد.");
    }
  }

  if (
    input.organizationId !== undefined &&
    input.transparentStampAssetId !== undefined &&
    input.transparentStampAssetId !== null
  ) {
    const [stampAsset] = await db
      .select({
        id: assets.id,
        ownerOrganizationId: assets.ownerOrganizationId,
        ownerUserId: assets.ownerUserId,
      })
      .from(assets)
      .where(eq(assets.id, input.transparentStampAssetId))
      .limit(1);
    if (
      !stampAsset ||
      (!options.isSystemAdmin &&
        stampAsset.ownerOrganizationId !== input.organizationId &&
        stampAsset.ownerUserId !== userId)
    ) {
      throw new VerifyAccessError("لا تملك صلاحية ربط ملف الختم المحدد بهذه المدرسة.");
    }
  }

  await db.transaction(async tx => {
    const userPatch: Partial<typeof users.$inferInsert> = {};
    if (input.signatureAssetId !== undefined) {
      userPatch.signatureAssetId = input.signatureAssetId;
    }
    if (sanitizedSignatureUrl !== undefined) {
      userPatch.signatureDataUrl = sanitizedSignatureUrl;
    }
    if (input.preferredVisualThemeId !== undefined) {
      userPatch.preferredVisualThemeId = input.preferredVisualThemeId;
    }
    if (input.preferredNumeralMode !== undefined) {
      userPatch.preferredNumeralMode = input.preferredNumeralMode;
    }

    if (Object.keys(userPatch).length > 0) {
      await tx.update(users).set(userPatch).where(eq(users.id, userId));
    }

    if (input.organizationId !== undefined) {
      const [existingOrg] = await tx
        .select({
          id: organizations.id,
          letterheadHeaderJson: organizations.letterheadHeaderJson,
        })
        .from(organizations)
        .where(eq(organizations.id, input.organizationId))
        .limit(1)
        .for("update");

      if (!existingOrg) {
        throw new VerifyAccessError("المدرسة المحددة غير موجودة.");
      }

      const orgPatch: Partial<typeof organizations.$inferInsert> = {};
      if (sanitizedLetterhead !== undefined) {
        const merged: OrganizationLetterheadHeader = {
          ...(existingOrg.letterheadHeaderJson ?? {}),
          ...sanitizedLetterhead,
        };
        if (sanitizedTopStampUrl === null || input.letterhead?.transparentStampDataUrl === null) {
          delete merged.transparentStampDataUrl;
        }
        if (input.letterhead?.schoolLogoDataUrl === null) {
          delete merged.schoolLogoDataUrl;
        }
        orgPatch.letterheadHeaderJson = merged;
      }
      if (input.transparentStampAssetId !== undefined) {
        orgPatch.transparentStampAssetId = input.transparentStampAssetId;
      }
      if (input.defaultVisualThemeId !== undefined) {
        orgPatch.defaultVisualThemeId = input.defaultVisualThemeId;
      }
      if (input.defaultNumeralMode !== undefined) {
        orgPatch.defaultNumeralMode = input.defaultNumeralMode;
      }

      if (Object.keys(orgPatch).length > 0) {
        await tx
          .update(organizations)
          .set(orgPatch)
          .where(eq(organizations.id, input.organizationId));
      }
    }

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action:
        input.organizationId !== undefined
          ? "branding.letterhead_stamp_saved"
          : "branding.user_preferences_saved",
      resourceType: input.organizationId !== undefined ? "organization" : "user",
      resourceId: String(input.organizationId ?? userId),
      metadata: {
        organizationId: input.organizationId ?? null,
        hasLetterhead: Boolean(sanitizedLetterhead),
        hasStampAsset: Boolean(input.transparentStampAssetId),
        hasStampDataUrl: Boolean(sanitizedLetterhead?.transparentStampDataUrl),
        hasSignature: Boolean(sanitizedSignatureUrl || input.signatureAssetId),
        themeId: input.defaultVisualThemeId ?? input.preferredVisualThemeId ?? null,
        numeralMode: input.defaultNumeralMode ?? input.preferredNumeralMode ?? null,
      },
    });
  });

  return getBrandingSettingsForUser(userId, {
    organizationId: input.organizationId,
    isSystemAdmin: options.isSystemAdmin,
  });
}

// ─── Rate Limiter for Public `/verify` Endpoint ──────────────────────────────

const publicVerifyCode12Limiter = createPublicOutputRateLimiter({
  windowMs: 60_000,
  maxIpAttempts: 60,
  maxTokenAttempts: 20,
});

// ─── Live tRPC Routers (`verify`, `smartDocs`, `branding`) ───────────────────

export const verifyRouter = router({
  byCode12: publicProcedure
    .input(
      z.object({
        code: z.string().trim().min(4).max(64),
      }),
    )
    .query(async ({ ctx, input }) => {
      const clientIp = ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
      const rateLimitKey = normalizeVerificationCode12(input.code) ?? input.code.trim().toUpperCase();
      if (!publicVerifyCode12Limiter.allow(clientIp, rateLimitKey)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "محاولات تحقق كثيرة خلال دقيقة واحدة؛ حاول لاحقًا.",
        });
      }
      return verifyDocumentByCode12(input.code);
    }),
});

export const smartDocsRouter = router({
  listCatalog: publicProcedure
    .input(
      z
        .object({
          domain: z.enum([...SMART_DOCUMENT_DOMAIN_IDS, "all"]).optional(),
          roleId: z.string().trim().max(64).optional(),
          query: z.string().trim().max(160).optional(),
          confidentialOnly: z.boolean().optional(),
          certificatesOnly: z.boolean().optional(),
          photoConsentOnly: z.boolean().optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      const filter = {
        domain: input?.domain,
        roleId: input?.roleId,
        confidentialOnly: input?.confidentialOnly,
        certificatesOnly: input?.certificatesOnly,
        photoConsentOnly: input?.photoConsentOnly,
      };
      const documents = input?.query?.trim()
        ? searchSmartDocumentsArabic(input.query, filter)
        : input
          ? filterSmartDocumentsByDomainOrRole(filter)
          : [...listLiveSmartDocuments()];

      return {
        documents,
        totalCount: documents.length,
        domains: SMART_DOCUMENT_DOMAINS,
        roadmapCounts: SMART_DOCUMENTS_ROADMAP_COUNTS,
      };
    }),

  listThemes: publicProcedure.query(() => ({
    themes: CANONICAL_VISUAL_THEMES_8,
    defaultThemeId: DEFAULT_VISUAL_THEME_ID,
    layoutMasters: LAYOUT_MASTERS_5,
    certificateStructures: CERTIFICATE_STRUCTURES_6,
  })),

  getByCode: publicProcedure
    .input(z.object({ code: z.string().trim().min(2).max(64) }))
    .query(({ input }) => {
      const document = getSmartDocumentByCode(input.code);
      if (!document) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "لم يتم العثور على النموذج الذكي المطلوب.",
        });
      }
      return {
        document,
        defaultTheme: getVisualThemeById(document.defaultThemeId),
        defaultLayout: getLayoutMasterById(document.defaultLayoutId),
        certificateStructure: document.certificateStructureId
          ? getCertificateStructureById(document.certificateStructureId)
          : null,
        watermarkPolicy: resolveConfidentialWatermarkPolicy({
          domain: document.domain,
          documentCode: document.code,
          confidentialDefault: document.confidentialDefault,
        }),
        photoConsentClauses: document.requiresPhotoConsent4Clauses
          ? PHOTO_CONSENT_4_CLAUSES_AR
          : [],
        photoConsentClausesStructured: document.requiresPhotoConsent4Clauses
          ? PHOTO_CONSENT_4_CLAUSES_STRUCTURED
          : [],
      };
    }),

  preflightTruthSlots: publicProcedure
    .input(
      z.object({
        payload: z.unknown(),
        documentCode: z.string().trim().max(64).optional(),
        domain: z.string().trim().max(64).optional(),
        isConfidential: z.boolean().optional(),
        enforceStrict: z.boolean().default(false),
        blockOptional: z.boolean().default(false),
      }),
    )
    .query(({ input }) => {
      const doc = input.documentCode ? getSmartDocumentByCode(input.documentCode) : undefined;
      const scan = scanUnresolvedTruthSlots(input.payload, {
        blockOptional: input.blockOptional,
      });
      const watermarkPolicy = resolveConfidentialWatermarkPolicy({
        domain: input.domain ?? doc?.domain,
        documentCode: input.documentCode ?? doc?.code,
        confidentialDefault: doc?.confidentialDefault,
        isConfidential: input.isConfidential,
      });

      if (input.enforceStrict && !scan.valid) {
        const blocking = input.blockOptional
          ? scan.unresolvedSlots
          : scan.unresolvedSlots.filter(slot => slot.required);
        const err = new TruthSlotConflictError(blocking);
        throw new TRPCError({
          code: "CONFLICT",
          message: err.message,
          cause: err,
        });
      }

      return {
        ...scan,
        httpStatus: scan.valid ? (200 as const) : (409 as const),
        watermarkPolicy,
      };
    }),
});

export const brandingRouter = router({
  getSettings: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getBrandingSettingsForUser(ctx.user.id, {
          organizationId: input?.organizationId,
          isSystemAdmin: ctx.user.role === "admin",
        });
      } catch (error) {
        if (error instanceof VerifyAccessError) {
          throw new TRPCError({ code: "FORBIDDEN", message: error.message });
        }
        if (error instanceof VerifyValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),

  saveLetterheadStamp: protectedProcedure
    .input(saveLetterheadStampInputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await saveLetterheadStampForUser(ctx.user.id, input, {
          isSystemAdmin: ctx.user.role === "admin",
        });
      } catch (error) {
        if (error instanceof VerifyAccessError) {
          throw new TRPCError({ code: "FORBIDDEN", message: error.message });
        }
        if (error instanceof VerifyValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),
});

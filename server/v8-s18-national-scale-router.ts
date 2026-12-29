/**
 * SERS v8.3-S18 — National Scale, WebAuthn Passkeys (`KS-15`) &
 * SDAIA/NCA/SAIP Compliance Pack tRPC Router (`trpc.nationalScale.*`).
 *
 * Security & Governance Invariants:
 * - Zero `any`.
 * - Passkeys registration/list/revoke strictly scoped to `ctx.user.id` (zero cross-user IDOR).
 * - Passkey authentication sets a real SERS HTTP-only session cookie via `sdk.createSessionToken`
 *   + `ctx.res.cookie(COOKIE_NAME, token, getSessionCookieOptions(ctx.req))`.
 * - National scale adapter status, Faris-week 500-teacher load simulation, compliance attestations,
 *   and Compliance Pack PDF export are strictly gated by `adminProcedure`.
 * - Compliance Pack PDF uses independent commercial identity (`headerMode: "commercial"`,
 *   `showMinistryLogo: false`) with zero unauthorized ministry emblems.
 */

import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import {
  COMPLIANCE_PILLAR_LABELS_AR,
  COMPLIANCE_PILLARS,
  COMPLIANCE_STATUS_LABELS_AR,
  COMPLIANCE_STATUSES,
  PASSKEY_TRANSPORTS,
  type CompliancePackPdfExportDto,
  type PasskeyAuthSuccessDto,
} from "../shared/v8-s18-national-scale-contracts";
import { getSessionCookieOptions } from "./_core/cookies";
import { AUTH_SESSION_TTL_MS } from "./_core/env";
import { sdk } from "./_core/sdk";
import {
  adminProcedure,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { runFarisWeekLoadSimulation } from "./v8-s18-faris-load-harness";
import {
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  getComplianceSummary,
  listMyPasskeys,
  revokePasskeyForUser,
  upsertComplianceAttestation,
} from "./v8-s18-passkeys-db";
import { createNationalScaleAdapters } from "./v8-s18-vector-cache-adapter";

const passkeyTransportSchema = z.enum(PASSKEY_TRANSPORTS);
const compliancePillarSchema = z.enum(COMPLIANCE_PILLARS);
const complianceStatusSchema = z.enum(COMPLIANCE_STATUSES);

const sharedNationalScaleAdapters = createNationalScaleAdapters();

function extractRequestOrigin(req: {
  headers?: Record<string, string | string[] | undefined>;
}): string | null {
  const originHeader = req.headers?.origin;
  if (typeof originHeader === "string" && originHeader.trim()) {
    return originHeader.trim();
  }
  const hostHeader = req.headers?.host;
  if (typeof hostHeader === "string" && hostHeader.trim()) {
    const protoHeader = req.headers?.["x-forwarded-proto"];
    const firstProto =
      typeof protoHeader === "string"
        ? protoHeader.split(",")[0]?.trim().toLowerCase()
        : "";
    const hostClean = hostHeader.trim();
    const isLocal =
      hostClean.startsWith("localhost") ||
      hostClean.startsWith("127.0.0.1") ||
      hostClean.startsWith("[::1]");
    const proto =
      firstProto === "https" || (!isLocal && firstProto !== "http")
        ? "https"
        : "http";
    return `${proto}://${hostClean}`;
  }
  return null;
}

export function buildCompliancePackHtml(params: {
  entityNameAr: string;
  generatedAtIso: string;
  summary: Awaited<ReturnType<typeof getComplianceSummary>>;
  adapterStatus: Awaited<ReturnType<typeof sharedNationalScaleAdapters.getStatus>>;
}): string {
  const { entityNameAr, generatedAtIso, summary, adapterStatus } = params;
  const dateLabel = generatedAtIso.slice(0, 10);

  const tableRows = summary.controls.map(ctrl => [
    ctrl.codeLabel,
    COMPLIANCE_PILLAR_LABELS_AR[ctrl.pillar],
    ctrl.titleAr,
    COMPLIANCE_STATUS_LABELS_AR[ctrl.status],
    ctrl.evidenceRef,
  ]);

  const pillarSections = summary.pillars.map(p => ({
    title: `${p.labelAr} — جاهزية ${p.readinessPercent}%`,
    body: `إجمالي الضوابط: ${p.total} | مُتحقق برمجياً: ${p.verified} | قيد المراجعة: ${p.inReview} | بانتظار إجراء خارجي من المالك: ${p.pendingExternal}.`,
  }));

  const externalPendingItems = summary.controls
    .filter(c => c.status !== "verified" && c.ownerActionAr)
    .map(c => `• [${c.codeLabel}] ${c.titleAr}: ${c.ownerActionAr}`)
    .join("\n");

  const sections = [
    ...pillarSections,
    {
      title: "حالة التوسع الوطني والمحولات السحابية (Multi-Replica Readiness)",
      body: `محرك المتجهات: ${adapterStatus.vectorBackend} (${adapterStatus.vectorHealthy ? "سليم" : "متوقف"}) | الذاكرة الموزعة: ${adapterStatus.cacheBackend} (${adapterStatus.cacheHealthy ? "سليم" : "متوقف"}) | ${adapterStatus.notesAr}`,
    },
    ...(externalPendingItems
      ? [
          {
            title: "الإجراءات التنظيمية الخارجية المطلوبة من المالك قبل الإطلاق التجاري",
            body: externalPendingItems,
          },
        ]
      : []),
  ];

  return renderSmartDocumentHtml({
    code: "SERS-COMP-PACK-V83",
    titleAr: "حزمة أدلة الامتثال الوطني والأمن السيبراني (SDAIA / NCA / SAIP)",
    subtitleAr:
      "تقرير الجاهزية التنظيمية والبرمجية لمنصة سيرس التعليمية v8.3 قبل الإطلاق الوطني",
    schoolName: entityNameAr,
    hijriDate: dateLabel,
    themeId: "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: entityNameAr,
      subtitleAr: "حوكمة البيانات والأمن السيبراني والامتثال التنظيمي — منصة سيرس",
      linesAr: [
        `تاريخ الإصدار: ${dateLabel} · الإصدار التشغيلي: v8.3-S18`,
        "وثيقة تجارية وحوكمية مستقلة (خالية من الشعارات الوزارية الرسمية)",
      ],
    },
    metaFields: [
      { label: "الجهة المصدرة", value: entityNameAr },
      { label: "الأطر المرجعية", value: "SDAIA PDPL · NCA ECC/CCC · SAIP / MoE" },
      { label: "إجمالي الضوابط", value: String(summary.totalControls) },
      { label: "نسبة الجاهزية البرمجية", value: `${summary.readinessPercent}%` },
      { label: "محول البحث المتجه", value: adapterStatus.vectorBackend },
      { label: "محول التخزين المؤقت", value: adapterStatus.cacheBackend },
    ],
    kpis: [
      { label: "نسبة الجاهزية", value: `${summary.readinessPercent}%` },
      { label: "مُتحقق برمجياً", value: String(summary.verifiedCount) },
      { label: "قيد المراجعة", value: String(summary.inReviewCount) },
      { label: "إجراء خارجي للمالك", value: String(summary.pendingExternalCount) },
    ],
    table: {
      headers: ["الرمز", "المحور التنظيمي", "عنوان الضابط", "الحالة", "مرجع الدليل البرمجي"],
      rows: tableRows,
    },
    sections,
  });
}

export const nationalScaleRouter = router({
  // ─── 1. WebAuthn Passkeys (`KS-15`) ────────────────────────────────────────
  passkeys: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      return listMyPasskeys(ctx.user.id);
    }),

    beginRegistration: protectedProcedure
      .input(
        z
          .object({
            deviceLabelAr: z.string().trim().min(2).max(120).optional(),
          })
          .optional(),
      )
      .mutation(async ({ ctx }) => {
        return beginPasskeyRegistration({
          user: ctx.user,
          requestOrigin: extractRequestOrigin(ctx.req),
        });
      }),

    finishRegistration: protectedProcedure
      .input(
        z.object({
          challenge: z.string().trim().min(16).max(128),
          credentialId: z.string().trim().min(8).max(255),
          publicKeySpkiPem: z.string().trim().min(64).max(4096),
          coseAlgorithm: z
            .number()
            .int()
            .refine(alg => alg === -7 || alg === -257, {
              message: "الخوارزمية المدعومة هي ES256 (-7) أو RS256 (-257) فقط",
            }),
          clientDataJsonBase64Url: z.string().trim().min(16).max(8192),
          authenticatorDataBase64Url: z.string().trim().min(48).max(8192),
          transports: z.array(passkeyTransportSchema).max(5).optional(),
          deviceLabelAr: z.string().trim().min(2).max(120),
          aaguid: z.string().trim().max(64).nullable().optional(),
          backedUp: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return finishPasskeyRegistration({
          userId: ctx.user.id,
          challenge: input.challenge,
          credentialId: input.credentialId,
          publicKeySpkiPem: input.publicKeySpkiPem,
          coseAlgorithm: input.coseAlgorithm,
          clientDataJsonBase64Url: input.clientDataJsonBase64Url,
          authenticatorDataBase64Url: input.authenticatorDataBase64Url,
          transports: input.transports,
          deviceLabelAr: input.deviceLabelAr,
          aaguid: input.aaguid ?? null,
          backedUp: input.backedUp,
        });
      }),

    beginAuthentication: publicProcedure
      .input(
        z
          .object({
            email: z.string().trim().max(320).optional(),
          })
          .optional(),
      )
      .mutation(async ({ ctx, input }) => {
        return beginPasskeyAuthentication({
          email: input?.email ?? null,
          requestOrigin: extractRequestOrigin(ctx.req),
        });
      }),

    finishAuthentication: publicProcedure
      .input(
        z.object({
          challenge: z.string().trim().min(16).max(128),
          credentialId: z.string().trim().min(8).max(255),
          clientDataJsonBase64Url: z.string().trim().min(16).max(8192),
          authenticatorDataBase64Url: z.string().trim().min(48).max(8192),
          signatureBase64Url: z.string().trim().min(32).max(4096),
        }),
      )
      .mutation(async ({ ctx, input }): Promise<PasskeyAuthSuccessDto> => {
        const verified = await finishPasskeyAuthentication(input);

        const sessionToken = await sdk.createSessionToken(
          verified.user.openId,
          {
            name: verified.user.name ?? "",
            expiresInMs: AUTH_SESSION_TTL_MS,
          },
        );
        ctx.res.cookie(COOKIE_NAME, sessionToken, {
          ...getSessionCookieOptions(ctx.req),
          maxAge: AUTH_SESSION_TTL_MS,
        });

        return {
          authenticated: true,
          passkeyId: verified.passkeyId,
          signCount: verified.signCount,
          user: {
            id: verified.user.id,
            name: verified.user.name ?? null,
            email: verified.user.email ?? null,
            role: verified.user.role,
          },
        };
      }),

    revoke: protectedProcedure
      .input(
        z.object({
          passkeyId: z.number().int().positive(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return revokePasskeyForUser({
          userId: ctx.user.id,
          passkeyId: input.passkeyId,
        });
      }),
  }),

  // ─── 2. National Scale Adapters & 500-Teacher Faris-Week Load Simulation ──
  scale: router({
    getAdapterStatus: adminProcedure.query(async () => {
      return sharedNationalScaleAdapters.getStatus();
    }),

    runFarisWeekSimulation: adminProcedure
      .input(
        z
          .object({
            teacherCount: z.number().int().min(10).max(1000).optional(),
            schoolCount: z.number().int().min(1).max(25).optional(),
            pdfMaxConcurrent: z.number().int().min(1).max(16).optional(),
            pdfMaxQueued: z.number().int().min(4).max(200).optional(),
          })
          .optional(),
      )
      .mutation(async ({ input }) => {
        return runFarisWeekLoadSimulation(input);
      }),
  }),

  // ─── 3. SDAIA PDPL / NCA ECC / SAIP Compliance Pack (18 Controls) ──────────
  compliance: router({
    getSummary: adminProcedure
      .input(
        z
          .object({
            organizationId: z.number().int().min(0).optional(),
            pillar: compliancePillarSchema.optional(),
          })
          .optional(),
      )
      .query(async ({ input }) => {
        return getComplianceSummary({
          organizationId: input?.organizationId ?? 0,
          pillar: input?.pillar,
        });
      }),

    updateAttestation: adminProcedure
      .input(
        z.object({
          organizationId: z.number().int().min(0).optional(),
          controlId: z.string().trim().min(2).max(64),
          status: complianceStatusSchema,
          evidenceRef: z.string().trim().min(2).max(255).optional(),
          notesAr: z.string().trim().max(2000).nullable().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return upsertComplianceAttestation({
          organizationId: input.organizationId ?? 0,
          controlId: input.controlId,
          status: input.status,
          evidenceRef: input.evidenceRef,
          notesAr: input.notesAr,
          updatedByUserId: ctx.user.id,
        });
      }),

    exportCompliancePackPdf: adminProcedure
      .input(
        z
          .object({
            organizationId: z.number().int().min(0).optional(),
            entityNameAr: z.string().trim().min(2).max(160).optional(),
          })
          .optional(),
      )
      .mutation(async ({ input }): Promise<CompliancePackPdfExportDto> => {
        const organizationId = input?.organizationId ?? 0;
        const entityNameAr =
          input?.entityNameAr?.trim() || "منصة سيرس التعليمية (SERS)";
        const generatedAtIso = new Date().toISOString();

        const [summary, adapterStatus] = await Promise.all([
          getComplianceSummary({ organizationId }),
          sharedNationalScaleAdapters.getStatus(),
        ]);

        const html = buildCompliancePackHtml({
          entityNameAr,
          generatedAtIso,
          summary,
          adapterStatus,
        });

        const pdfBuffer = await renderHtmlToPdf(html, {
          format: "A4",
          landscape: false,
          printBackground: true,
        });

        return {
          fileName: `sers-compliance-pack-${generatedAtIso.slice(0, 10)}.pdf`,
          mimeType: "application/pdf",
          base64: pdfBuffer.toString("base64"),
          byteLength: pdfBuffer.byteLength,
          generatedAtIso,
          readinessPercent: summary.readinessPercent,
        };
      }),
  }),
});

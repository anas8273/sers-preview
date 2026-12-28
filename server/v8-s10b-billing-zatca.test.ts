/**
 * SERS v8.1-S10b — Billing, Dual-Mode ZATCA Adapter, Signed Webhooks,
 * 21-Day Grace Period & Permanent Read-Only Faris Evidence Archive Test Suite.
 *
 * Covers:
 * 1. Hermetic tests:
 *    - ZATCA Phase 1 strict binary TLV Base64 encode/decode roundtrip (Tags 1–5, Arabic UTF-8)
 *    - Inline ZATCA QR SVG generation
 *    - ZATCA Phase 2 UBL 2.1 Simplified/Standard XML, SHA-256 hash & ICV/PIH cryptographic chain
 *    - Real Chromium commercial RTL A4 ZATCA Tax Invoice PDF rendering (ZERO MoE branding,
 *      visibly marked CR/VAT placeholders when unset, embedded ZATCA TLV QR SVG)
 *    - 21-day grace period & permanent Faris read-only archive lifecycle transitions
 *    - HMAC-SHA256 constant-time webhook signature verification
 * 2. Live MySQL 8.4 (`sers_qa`) integration tests (gated with `describe.skipIf(!process.env.DATABASE_URL)`):
 *    - Moyasar / Tamara (4 installments) / School PO (`bank_po`) checkout + 3 mandatory consents
 *    - Signed webhook verification (invalid rejected `UNAUTHORIZED`) + replay idempotency (`UNIQUE(provider, eventId)`)
 *    - Admin-only `approvePurchaseOrder` (non-admin `FORBIDDEN`, double approval `CONFLICT`)
 *    - Owner/org-admin scoped `exportInvoicePdf` (real Chromium PDF) & cross-user/cross-org/suspended-member IDOR negatives
 *    - 21-day grace countdown + Permanent Read-Only Faris Evidence Archive ZERO lock-out after expiry & cancellation
 */
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import { evidenceCaptureInbox } from "../drizzle/evidence-interlink";
import {
  billingInvoices,
  billingSubscriptions,
  billingWebhookEvents,
} from "../drizzle/launch-commerce";
import { auditLogs, portfolios, users } from "../drizzle/schema";
import {
  BILLING_GRACE_DAYS,
  computeSubscriptionLifecycleState,
} from "../shared/launch-commerce-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  computePaymentWebhookSignature,
  createBillingRouter,
  verifyPaymentWebhookSignature,
} from "./v8-billing-router";
import {
  buildZatcaPhase2UblXml,
  buildZatcaTaxInvoiceHtml,
  computeHalalaVatSplit,
  createZatcaAdapter,
  decodeZatcaPhase1TlvQr,
  encodeZatcaPhase1TlvQr,
  renderZatcaQrSvg,
  renderZatcaTaxInvoicePdf,
  ZATCA_GENESIS_PIH,
  ZATCA_PLACEHOLDER_CR_AR,
  ZATCA_PLACEHOLDER_VAT_AR,
} from "./v8-zatca-adapter";

const TEST_WEBHOOK_SECRET = "sers-test-webhook-secret-v8-s10b-hmac-256";
const DAY_MS = 24 * 60 * 60 * 1000;

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.100.10.22",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s10b-billing-${user.id}`,
          name: user.name,
          email: `s10b-billing-${user.id}@sers.test`,
          loginMethod: "standalone",
          role: user.role ?? "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as TrpcContext["user"])
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

// ─── 1. Hermetic Unit & Chromium PDF Tests ───────────────────────────────────

describe("SERS v8.1-S10b — ZATCA Adapter (Phase 1 TLV QR + Phase 2 UBL 2.1 + Commercial PDF)", () => {
  it("encodes and decodes strict binary ZATCA Phase 1 TLV Tags 1–5 with Arabic UTF-8 byte lengths", () => {
    const sellerName = "منصة سيرس التقنية — SERS";
    const vatNumber = "310123456700003";
    const timestampIso = "2026-12-28T12:00:00Z";
    const split149 = computeHalalaVatSplit(149);
    expect(split149.netHalalas + split149.vatHalalas).toBe(14900);
    expect(split149.totalDecimal).toBe("149.00");
    expect(split149.vatDecimal).toBe("19.43");

    const base64 = encodeZatcaPhase1TlvQr({
      sellerName,
      vatNumber,
      timestampIso,
      invoiceTotalWithVat: split149.totalDecimal,
      vatAmount: split149.vatDecimal,
    });

    // Verify raw binary TLV tag 1 uses exact UTF-8 byte length (not JS UTF-16 code unit count)
    const rawBuf = Buffer.from(base64, "base64");
    expect(rawBuf[0]).toBe(1);
    expect(rawBuf[1]).toBe(Buffer.byteLength(sellerName, "utf8"));
    expect(rawBuf[1]).toBeGreaterThan(sellerName.length); // Arabic UTF-8 is multi-byte

    const decoded = decodeZatcaPhase1TlvQr(base64);
    expect(decoded.sellerName).toBe(sellerName);
    expect(decoded.vatNumber).toBe(vatNumber);
    expect(decoded.timestampIso).toBe(timestampIso);
    expect(decoded.invoiceTotalWithVat).toBe("149.00");
    expect(decoded.vatAmount).toBe("19.43");
    expect(decoded.tags).toHaveLength(5);
    expect(decoded.tags.map(t => t.tag)).toEqual([1, 2, 3, 4, 5]);

    const svg = renderZatcaQrSvg(base64);
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");
    expect(svg).toContain("<path");
  });

  it("rejects malformed ZATCA Phase 1 inputs and truncated TLV payloads", () => {
    expect(() =>
      encodeZatcaPhase1TlvQr({
        sellerName: "SERS",
        vatNumber: "12345", // must be 15 digits
        timestampIso: "2026-12-28T12:00:00Z",
        invoiceTotalWithVat: "149.00",
        vatAmount: "19.43",
      }),
    ).toThrow(/15 digits/);

    expect(() =>
      encodeZatcaPhase1TlvQr({
        sellerName: "SERS",
        vatNumber: "310123456700003",
        timestampIso: "2026-12-28T12:00:00Z",
        invoiceTotalWithVat: "149", // missing .00
        vatAmount: "19.43",
      }),
    ).toThrow(/0\.00/);

    const truncated = Buffer.from([1, 20, 0x41, 0x42]).toString("base64");
    expect(() => decodeZatcaPhase1TlvQr(truncated)).toThrow(/Truncated|short/);
  });

  it("generates Phase 2 UBL 2.1 XML with deterministic SHA-256 hash & ICV/PIH chain across simplified & standard invoices", () => {
    const adapter = createZatcaAdapter({
      sellerNameAr: "منصة سيرس التقنية — SERS",
      sellerVatNumber: "310987654300003",
      sellerVatDisplayAr: "310987654300003",
      sellerCrNumber: "1010555999",
      sellerCrDisplayAr: "1010555999",
      vatPlaceholderActive: false,
      crPlaceholderActive: false,
      defaultMode: "phase2_ubl_sandbox",
    });

    const inv1 = adapter.issueInvoice({
      invoiceNumber: "SERS-INV-202612-0001",
      icv: 1,
      previousInvoiceHash: null,
      issuedAt: new Date("2026-12-28T09:00:00Z"),
      planId: "pro",
      planNameAr: "المعلم المحترف",
      provider: "moyasar",
      buyerNameAr: "أ. عبدالله الشهري <معلم>",
      totalSar: 149,
    });

    expect(inv1.zatcaMode).toBe("phase2_ubl_sandbox");
    expect(inv1.invoiceKind).toBe("simplified");
    expect(inv1.icv).toBe(1);
    expect(inv1.pih).toBe(ZATCA_GENESIS_PIH);
    expect(inv1.clearanceStatus).toBe("sandbox_reported");
    expect(inv1.ublXml).toContain('xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"');
    expect(inv1.ublXml).toContain('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>');
    expect(inv1.ublXml).toContain("<cbc:ID>ICV</cbc:ID>");
    expect(inv1.ublXml).toContain("<cbc:UUID>1</cbc:UUID>");
    expect(inv1.ublXml).toContain(ZATCA_GENESIS_PIH);
    expect(inv1.ublXml).toContain("&lt;معلم&gt;"); // XML-escaped buyer name!
    expect(inv1.invoiceXmlHash).toBe(
      createHash("sha256").update(inv1.ublXml, "utf8").digest("base64"),
    );

    // Chained Invoice #2 (Standard B2B school invoice with 15-digit buyer VAT)
    const inv2 = adapter.issueInvoice({
      invoiceNumber: "SERS-INV-202612-0002",
      icv: 2,
      previousInvoiceHash: inv1.invoiceXmlHash,
      issuedAt: new Date("2026-12-28T10:30:00Z"),
      planId: "school_full_ops_40",
      planNameAr: "المدرسة الرقمية الكاملة 40",
      provider: "bank_po",
      buyerNameAr: "مدارس الدرعية الأهلية",
      buyerVatNumber: "300444555600003",
      totalSar: 1495,
    });

    expect(inv2.invoiceKind).toBe("standard");
    expect(inv2.clearanceStatus).toBe("sandbox_cleared");
    expect(inv2.icv).toBe(2);
    expect(inv2.pih).toBe(inv1.invoiceXmlHash);
    expect(inv2.ublXml).toContain('<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>');
    expect(inv2.ublXml).toContain("<cbc:CompanyID>300444555600003</cbc:CompanyID>");
    expect(inv2.netHalalas).toBe(130000);
    expect(inv2.vatHalalas).toBe(19500);
    expect(inv2.totalHalalas).toBe(149500);

    // Explicit Phase 1 mode clearance envelope
    const phase1Ubl = buildZatcaPhase2UblXml({
      invoiceNumber: "SERS-INV-202612-0003",
      icv: 3,
      pih: inv2.invoiceXmlHash,
      issuedAt: new Date("2026-12-28T11:00:00Z"),
      invoiceKind: "simplified",
      sellerNameAr: adapter.seller.sellerNameAr,
      sellerVatNumber: adapter.seller.sellerVatNumber,
      sellerCrNumber: adapter.seller.sellerCrNumber,
      buyerNameAr: "أ. سارة العتيبي",
      lineDescriptionAr: "اشتراك المعلم المحترف",
      netHalalas: 12957,
      vatHalalas: 1943,
      totalHalalas: 14900,
      tlvQrBase64: inv1.tlvQrBase64,
      mode: "phase1_tlv_qr",
    });
    expect(phase1Ubl.clearanceEnvelope.environment).toBe("phase1_local");
    expect(phase1Ubl.clearanceEnvelope.clearanceStatus).toBe("phase1_local_issued");
  });

  it(
    "renders a real Chromium commercial A4 RTL ZATCA Tax Invoice PDF with embedded TLV QR SVG, marked placeholders & ZERO MoE branding",
    async () => {
      const adapter = createZatcaAdapter({
        vatPlaceholderActive: true,
        crPlaceholderActive: true,
        sellerVatNumber: "300000000000003",
        sellerVatDisplayAr: ZATCA_PLACEHOLDER_VAT_AR,
        sellerCrNumber: ZATCA_PLACEHOLDER_CR_AR,
        sellerCrDisplayAr: ZATCA_PLACEHOLDER_CR_AR,
      });

      const issued = adapter.issueInvoice({
        invoiceNumber: "SERS-INV-202612-PDF1",
        icv: 1,
        issuedAt: new Date("2026-12-28T12:00:00Z"),
        planId: "school_full_ops_40",
        planNameAr: "المدرسة الرقمية الكاملة 40",
        provider: "bank_po",
        providerRef: "PO-202612-SCHOOL01",
        buyerNameAr: "مدرسة الملك عبدالعزيز الابتدائية",
        totalSar: 1495,
      });

      const html = buildZatcaTaxInvoiceHtml(issued);
      expect(html).toContain("فاتورة ضريبية مبسطة");
      expect(html).toContain(ZATCA_PLACEHOLDER_CR_AR);
      expect(html).toContain(ZATCA_PLACEHOLDER_VAT_AR);
      expect(html).toContain('data-zatca-qr-svg="true"');
      expect(html).toContain("<svg");
      expect(html).toContain("1,495.00");
      expect(html).toContain("195.00");
      expect(html).toContain("1,300.00");
      // Strictly ZERO Ministry of Education branding & ZERO forbidden terms
      expect(html).not.toContain("وزارة التعليم");
      expect(html).not.toContain("إبلاس");
      expect(html).not.toContain("إي بلس");
      expect(html).not.toContain("قائد مدرسة");

      const rendered = await renderZatcaTaxInvoicePdf(issued);
      expect(rendered.mimeType).toBe("application/pdf");
      expect(rendered.filename).toBe("sers-zatca-invoice-SERS-INV-202612-PDF1.pdf");
      expect(rendered.bytes).toBeGreaterThan(5000);
      expect(rendered.pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    },
    30_000,
  );

  it("evaluates 21-day grace period transitions & guarantees permanent read-only Faris Archive accessibility", () => {
    const periodEnd = new Date("2026-12-01T00:00:00Z");

    // 1. Active before expiry
    const activeState = computeSubscriptionLifecycleState({
      status: "active",
      currentPeriodEndAt: periodEnd,
      now: new Date("2026-11-25T00:00:00Z"),
    });
    expect(activeState.effectiveStatus).toBe("active");
    expect(activeState.isWritable).toBe(true);
    expect(activeState.inGracePeriod).toBe(false);
    expect(activeState.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

    // 2. Day +5 past expiry -> grace_21d (16 days remaining)
    const graceDay5 = computeSubscriptionLifecycleState({
      status: "active",
      currentPeriodEndAt: periodEnd,
      now: new Date(periodEnd.getTime() + 5 * DAY_MS),
    });
    expect(graceDay5.effectiveStatus).toBe("grace_21d");
    expect(graceDay5.isWritable).toBe(true);
    expect(graceDay5.inGracePeriod).toBe(true);
    expect(graceDay5.graceDaysRemaining).toBe(BILLING_GRACE_DAYS - 5);
    expect(graceDay5.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

    // 3. Day +22 past expiry -> faris_archive_readonly (still ALWAYS readable!)
    const afterGrace = computeSubscriptionLifecycleState({
      status: "active",
      currentPeriodEndAt: periodEnd,
      now: new Date(periodEnd.getTime() + 22 * DAY_MS),
    });
    expect(afterGrace.effectiveStatus).toBe("faris_archive_readonly");
    expect(afterGrace.isWritable).toBe(false);
    expect(afterGrace.inGracePeriod).toBe(false);
    expect(afterGrace.graceDaysRemaining).toBe(0);
    expect(afterGrace.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

    // 4. Canceled -> canceled (still ALWAYS readable!)
    const canceledState = computeSubscriptionLifecycleState({
      status: "canceled",
      currentPeriodEndAt: periodEnd,
      now: new Date("2026-11-20T00:00:00Z"),
    });
    expect(canceledState.effectiveStatus).toBe("canceled");
    expect(canceledState.isWritable).toBe(false);
    expect(canceledState.farisArchiveReadOnlyAlwaysAccessible).toBe(true);
  });

  it("verifies HMAC-SHA256 payment webhook signatures in constant time and fails closed on tampering", () => {
    const raw = JSON.stringify({ eventId: "evt_01", amount: 14900 });
    const sig = computePaymentWebhookSignature(raw, TEST_WEBHOOK_SECRET);

    expect(
      verifyPaymentWebhookSignature({
        provider: "moyasar",
        rawPayload: raw,
        signature: sig,
        secret: TEST_WEBHOOK_SECRET,
      }),
    ).toBe(true);

    expect(
      verifyPaymentWebhookSignature({
        provider: "moyasar",
        rawPayload: raw,
        signature: `sha256=${sig}`,
        secret: TEST_WEBHOOK_SECRET,
      }),
    ).toBe(true);

    // Tampered payload
    expect(
      verifyPaymentWebhookSignature({
        provider: "moyasar",
        rawPayload: raw.replace("14900", "100"),
        signature: sig,
        secret: TEST_WEBHOOK_SECRET,
      }),
    ).toBe(false);

    // Wrong secret / malformed hex / empty secret
    expect(
      verifyPaymentWebhookSignature({
        provider: "moyasar",
        rawPayload: raw,
        signature: sig,
        secret: "wrong-secret",
      }),
    ).toBe(false);
    expect(
      verifyPaymentWebhookSignature({
        provider: "moyasar",
        rawPayload: raw,
        signature: "not-hex-signature",
        secret: TEST_WEBHOOK_SECRET,
      }),
    ).toBe(false);
  });
});

// ─── 2. Live MySQL 8.4 Integration Tests ─────────────────────────────────────

describe.skipIf(!process.env.DATABASE_URL)(
  "SERS v8.1-S10b — Live MySQL 8.4 Billing, Webhooks, PO Approval, ZATCA PDF & Permanent Faris Archive",
  () => {
    const runTag = randomUUID().slice(0, 8);
    let currentClock = new Date("2026-12-28T12:00:00Z");

    const testBillingRouter = createBillingRouter({
      webhookSecret: TEST_WEBHOOK_SECRET,
      now: () => currentClock,
    });

    let teacherId = 0;
    let principalId = 0;
    let outsiderId = 0;
    let suspendedMemberId = 0;
    let platformAdminId = 0;
    let schoolOrgId = 0;
    let otherOrgId = 0;

    let teacherPortfolioId = 0;
    let teacherWorkItemId = 0;
    let teacherInboxId = 0;

    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];
    const createdSubIds: number[] = [];
    const createdWebhookEventIds: string[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      async function seedUser(suffix: string, name: string, role: "user" | "admin" = "user") {
        const [ins] = await db!
          .insert(users)
          .values({
            openId: `s10b-bill-${runTag}-${suffix}`,
            name,
            email: `s10b-bill-${runTag}-${suffix}@sers.test`,
            loginMethod: "standalone",
            role,
          })
          .$returningId();
        createdUserIds.push(ins!.id);
        return ins!.id;
      }

      teacherId = await seedUser("teacher", "أ. محمد الغامدي");
      principalId = await seedUser("principal", "أ. خالد الحربي — مدير المدرسة");
      outsiderId = await seedUser("outsider", "أ. طارق الزهراني");
      suspendedMemberId = await seedUser("suspended", "أ. ماجد القحطاني");
      platformAdminId = await seedUser("admin", "مشرف المنصة", "admin");

      const [org1] = await db
        .insert(organizations)
        .values({ name: `مدرسة التميز الاختبارية ${runTag}`, status: "active" })
        .$returningId();
      schoolOrgId = org1!.id;
      createdOrgIds.push(schoolOrgId);

      const [org2] = await db
        .insert(organizations)
        .values({ name: `مدرسة أخرى معزولة ${runTag}`, status: "active" })
        .$returningId();
      otherOrgId = org2!.id;
      createdOrgIds.push(otherOrgId);

      await db.insert(memberships).values([
        {
          organizationId: schoolOrgId,
          userId: principalId,
          role: "owner",
          status: "active",
          invitationAccepted: true,
        },
        {
          organizationId: schoolOrgId,
          userId: teacherId,
          role: "member",
          status: "active",
          invitationAccepted: true,
        },
        {
          organizationId: schoolOrgId,
          userId: suspendedMemberId,
          role: "admin",
          status: "suspended",
          invitationAccepted: true,
        },
        {
          organizationId: otherOrgId,
          userId: outsiderId,
          role: "owner",
          status: "active",
          invitationAccepted: true,
        },
      ]);

      // Seed real Faris evidence artifacts owned by teacherId so we prove Permanent Faris Archive
      const [pf] = await db
        .insert(portfolios)
        .values({
          userId: teacherId,
          jobId: "teacher",
          jobTitle: `ملف شواهد فارس — معلم رياضيات ${runTag}`,
          personalInfo: { fullName: "أ. محمد الغامدي" },
          criteriaData: { c1: { completed: true } },
          status: "approved",
          completionPercentage: 96,
        })
        .$returningId();
      teacherPortfolioId = pf!.id;

      const [wi] = await db
        .insert(workItems)
        .values({
          creatorUserId: teacherId,
          ownerType: "personal",
          ownerUserId: teacherId,
          ownerOrganizationId: null,
          type: "portfolio",
          title: `شاهد الأداء الوظيفي 1448هـ ${runTag}`,
          status: "approved",
          currentVersionNumber: 2,
        })
        .$returningId();
      teacherWorkItemId = wi!.id;

      const [ev] = await db
        .insert(evidenceCaptureInbox)
        .values({
          organizationId: schoolOrgId,
          userId: teacherId,
          sourceChannel: "web_upload",
          sourceModuleCode: "PERF-FARIS",
          sourceRecordId: `faris-${runTag}-01`,
          titleAr: `شاهد حصة نموذجية معتمد في فارس ${runTag}`,
          triageStatus: "linked",
          linkedWorkItemId: teacherWorkItemId,
        })
        .$returningId();
      teacherInboxId = ev!.id;
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      if (createdWebhookEventIds.length > 0) {
        await db
          .delete(billingWebhookEvents)
          .where(inArray(billingWebhookEvents.eventId, createdWebhookEventIds))
          .catch(() => undefined);
      }
      if (createdSubIds.length > 0) {
        await db
          .delete(billingInvoices)
          .where(inArray(billingInvoices.subscriptionId, createdSubIds))
          .catch(() => undefined);
        await db
          .delete(billingSubscriptions)
          .where(inArray(billingSubscriptions.id, createdSubIds))
          .catch(() => undefined);
      }
      if (teacherInboxId) {
        await db
          .delete(evidenceCaptureInbox)
          .where(eq(evidenceCaptureInbox.id, teacherInboxId))
          .catch(() => undefined);
      }
      if (teacherWorkItemId) {
        await db
          .delete(workItems)
          .where(eq(workItems.id, teacherWorkItemId))
          .catch(() => undefined);
      }
      if (teacherPortfolioId) {
        await db
          .delete(portfolios)
          .where(eq(portfolios.id, teacherPortfolioId))
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds))
          .catch(() => undefined);
      }
      if (createdOrgIds.length > 0) {
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds))
          .catch(() => undefined);
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds))
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
    });

    it("enforces all 3 mandatory legal consents and plan/provider eligibility on initiateCheckout", async () => {
      const teacherCaller = testBillingRouter.createCaller(
        makeCtx({ id: teacherId, name: "أ. محمد الغامدي" }),
      );

      // Missing digital_exception consent
      await expect(
        teacherCaller.initiateCheckout({
          planId: "pro",
          provider: "moyasar",
          consents: { terms: true, refund: true, digital_exception: false },
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Free plan cannot checkout
      await expect(
        teacherCaller.initiateCheckout({
          planId: "free",
          provider: "moyasar",
          consents: { terms: true, refund: true, digital_exception: true },
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Individual plan does not accept bank_po
      await expect(
        teacherCaller.initiateCheckout({
          planId: "pro",
          provider: "bank_po",
          consents: { terms: true, refund: true, digital_exception: true },
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Non-admin member cannot initiate school plan checkout
      await expect(
        teacherCaller.initiateCheckout({
          planId: "school_full_ops_40",
          provider: "bank_po",
          organizationId: schoolOrgId,
          consents: { terms: true, refund: true, digital_exception: true },
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it(
      "completes Moyasar checkout + HMAC-SHA256 webhook activation + replay idempotency + ZATCA invoice PDF & IDOR checks",
      async () => {
        currentClock = new Date("2026-12-28T12:00:00Z");
        const teacherCaller = testBillingRouter.createCaller(
          makeCtx({ id: teacherId, name: "أ. محمد الغامدي" }),
        );
        const publicCaller = testBillingRouter.createCaller(makeCtx(null));
        const outsiderCaller = testBillingRouter.createCaller(
          makeCtx({ id: outsiderId, name: "أ. طارق الزهراني" }),
        );

        const checkout = await teacherCaller.initiateCheckout({
          planId: "pro",
          provider: "moyasar",
          consents: { terms: true, refund: true, digital_exception: true },
        });
        createdSubIds.push(checkout.subscriptionId);

        expect(checkout.totalHalalas).toBe(14900);
        expect(checkout.netHalalas).toBe(12957);
        expect(checkout.vatHalalas).toBe(1943);
        expect(checkout.moyasarIntent?.supportedMethods).toContain("mada");

        const eventId = `moy-evt-${runTag}-paid-1`;
        createdWebhookEventIds.push(eventId);
        const rawPayload = JSON.stringify({
          eventId,
          eventType: "payment.paid",
          providerCheckoutRef: checkout.providerCheckoutRef,
          amountHalalas: 14900,
        });

        // 1. Invalid HMAC signature MUST be rejected UNAUTHORIZED
        await expect(
          publicCaller.processPaymentWebhook({
            provider: "moyasar",
            eventId,
            eventType: "payment.paid",
            providerCheckoutRef: checkout.providerCheckoutRef,
            rawPayload,
            signature: "0".repeat(64),
          }),
        ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

        // 2. Valid HMAC signature activates subscription and issues ZATCA Tax Invoice
        const validSig = computePaymentWebhookSignature(rawPayload, TEST_WEBHOOK_SECRET);
        const whResult = await publicCaller.processPaymentWebhook({
          provider: "moyasar",
          eventId,
          eventType: "payment.paid",
          providerCheckoutRef: checkout.providerCheckoutRef,
          rawPayload,
          signature: validSig,
          zatcaMode: "phase2_ubl_sandbox",
        });

        expect(whResult.ok).toBe(true);
        expect(whResult.idempotentReplay).toBe(false);
        expect(whResult.invoice).not.toBeNull();
        expect(whResult.invoice!.icv).toBe(1);
        expect(whResult.invoice!.pih).toBe(ZATCA_GENESIS_PIH);
        expect(whResult.invoice!.totalHalalas).toBe(14900);
        expect(whResult.invoice!.zatcaMode).toBe("phase2_ubl_sandbox");

        const decodedTlv = decodeZatcaPhase1TlvQr(whResult.invoice!.tlvQrBase64);
        expect(decodedTlv.invoiceTotalWithVat).toBe("149.00");
        expect(decodedTlv.vatAmount).toBe("19.43");

        // 3. Replay identical webhook event -> idempotentReplay = true, ZERO duplicate invoices!
        const replayResult = await publicCaller.processPaymentWebhook({
          provider: "moyasar",
          eventId,
          eventType: "payment.paid",
          providerCheckoutRef: checkout.providerCheckoutRef,
          rawPayload,
          signature: validSig,
        });
        expect(replayResult.ok).toBe(true);
        expect(replayResult.idempotentReplay).toBe(true);
        expect(replayResult.invoiceId).toBe(whResult.invoiceId);

        const db = await getDb();
        const invoiceRows = await db!
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.subscriptionId, checkout.subscriptionId));
        expect(invoiceRows).toHaveLength(1);

        // 4. Cross-user IDOR negative on invoice PDF & ZATCA artifact
        await expect(
          outsiderCaller.exportInvoicePdf({ invoiceId: whResult.invoiceId! }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(
          outsiderCaller.getInvoiceZatcaArtifact({ invoiceId: whResult.invoiceId! }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });

        // 5. Owner exports real Chromium ZATCA Tax Invoice PDF
        const exported = await teacherCaller.exportInvoicePdf({ invoiceId: whResult.invoiceId! });
        expect(exported.mimeType).toBe("application/pdf");
        expect(exported.bytes).toBeGreaterThan(5000);
        expect(Buffer.from(exported.base64, "base64").subarray(0, 5).toString("ascii")).toBe("%PDF-");

        // 6. Test 21-day grace period transition AND Permanent Read-Only Faris Archive accessibility
        const periodEnd = new Date("2027-12-28T12:00:00Z");
        // Move clock to Day +6 past expiry -> grace_21d (15 days remaining)
        currentClock = new Date(periodEnd.getTime() + 6 * DAY_MS);
        const graceOverview = await teacherCaller.getSubscriptionOverview();
        expect(graceOverview.lifecycle.effectiveStatus).toBe("grace_21d");
        expect(graceOverview.lifecycle.inGracePeriod).toBe(true);
        expect(graceOverview.lifecycle.graceDaysRemaining).toBe(15);
        expect(graceOverview.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

        // Move clock to Day +25 past expiry -> faris_archive_readonly (ZERO lock-out!)
        currentClock = new Date(periodEnd.getTime() + 25 * DAY_MS);
        const expiredOverview = await teacherCaller.getSubscriptionOverview();
        expect(expiredOverview.lifecycle.effectiveStatus).toBe("faris_archive_readonly");
        expect(expiredOverview.lifecycle.isWritable).toBe(false);
        expect(expiredOverview.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

        const archiveExpired = await teacherCaller.getFarisPermanentArchive();
        expect(archiveExpired.alwaysAccessible).toBe(true);
        expect(archiveExpired.readOnlyMode).toBe(true);
        expect(archiveExpired.subscriptionStatus).toBe("faris_archive_readonly");
        expect(archiveExpired.summary.portfoliosCount).toBeGreaterThanOrEqual(1);
        expect(archiveExpired.summary.workItemsCount).toBeGreaterThanOrEqual(1);
        expect(archiveExpired.summary.evidenceInboxCount).toBeGreaterThanOrEqual(1);
        expect(archiveExpired.portfolios.some(p => p.id === teacherPortfolioId)).toBe(true);
        expect(archiveExpired.workItems.some(w => w.id === teacherWorkItemId)).toBe(true);
        expect(archiveExpired.evidenceItems.some(e => e.id === teacherInboxId)).toBe(true);

        // Trigger payment.refunded webhook -> status = "canceled", Faris Archive STILL 100% accessible!
        const refundEventId = `moy-evt-${runTag}-refund-1`;
        createdWebhookEventIds.push(refundEventId);
        const refundRaw = JSON.stringify({
          eventId: refundEventId,
          eventType: "payment.refunded",
          providerCheckoutRef: checkout.providerCheckoutRef,
        });
        await publicCaller.processPaymentWebhook({
          provider: "moyasar",
          eventId: refundEventId,
          eventType: "payment.refunded",
          providerCheckoutRef: checkout.providerCheckoutRef,
          rawPayload: refundRaw,
          signature: computePaymentWebhookSignature(refundRaw, TEST_WEBHOOK_SECRET),
        });

        const archiveCanceled = await teacherCaller.getFarisPermanentArchive();
        expect(archiveCanceled.alwaysAccessible).toBe(true);
        expect(archiveCanceled.readOnlyMode).toBe(true);
        expect(archiveCanceled.subscriptionStatus).toBe("canceled");
        expect(archiveCanceled.portfolios.some(p => p.id === teacherPortfolioId)).toBe(true);
      },
      30_000,
    );

    it("supports Tamara 4-installment checkout & School Bank PO with admin-only approval and org IDOR enforcement", async () => {
      currentClock = new Date("2026-12-28T14:00:00Z");
      const principalCaller = testBillingRouter.createCaller(
        makeCtx({ id: principalId, name: "أ. خالد الحربي — مدير المدرسة" }),
      );
      const adminCaller = testBillingRouter.createCaller(
        makeCtx({ id: platformAdminId, name: "مشرف المنصة", role: "admin" }),
      );
      const suspendedCaller = testBillingRouter.createCaller(
        makeCtx({ id: suspendedMemberId, name: "أ. ماجد القحطاني" }),
      );
      const outsiderCaller = testBillingRouter.createCaller(
        makeCtx({ id: outsiderId, name: "أ. طارق الزهراني" }),
      );

      // 1. Tamara 4-installment checkout for Creator (219 SAR -> 54.75 x 4)
      const tamaraCheckout = await principalCaller.initiateCheckout({
        planId: "creator",
        provider: "tamara",
        consents: { terms: true, refund: true, digital_exception: true },
      });
      createdSubIds.push(tamaraCheckout.subscriptionId);
      expect(tamaraCheckout.tamaraInstallments?.installmentsCount).toBe(4);
      expect(tamaraCheckout.tamaraInstallments?.perInstallmentSar).toBe(54.75);
      expect(tamaraCheckout.netHalalas + tamaraCheckout.vatHalalas).toBe(21900);

      // 2. School PO checkout for school_full_ops_40 (1,495 SAR)
      const poCheckout = await principalCaller.initiateCheckout({
        planId: "school_full_ops_40",
        provider: "bank_po",
        organizationId: schoolOrgId,
        buyerVatNumber: "300777888900003",
        poDocumentRef: `PO-MOE-${runTag}`,
        consents: { terms: true, refund: true, digital_exception: true },
      });
      createdSubIds.push(poCheckout.subscriptionId);
      expect(poCheckout.providerPaymentStatus).toBe("pending_po_verification");
      expect(poCheckout.bankPoInstructions?.pendingVerification).toBe(true);
      expect(poCheckout.totalHalalas).toBe(149500);
      expect(poCheckout.netHalalas).toBe(130000);
      expect(poCheckout.vatHalalas).toBe(19500);

      // Non-admin CANNOT approve PO
      await expect(
        principalCaller.approvePurchaseOrder({ subscriptionId: poCheckout.subscriptionId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Platform admin approves PO -> activates school subscription + issues Standard B2B ZATCA Invoice
      const approved = await adminCaller.approvePurchaseOrder({
        subscriptionId: poCheckout.subscriptionId,
        zatcaMode: "phase2_ubl_sandbox",
      });
      expect(approved.ok).toBe(true);
      expect(approved.status).toBe("active");
      expect(approved.invoice.invoiceKind).toBe("standard");
      expect(approved.invoice.buyerVatNumber).toBe("300777888900003");
      expect(approved.invoice.totalHalalas).toBe(149500);

      // Second PO approval MUST reject CONFLICT (prevents duplicate invoice)
      await expect(
        adminCaller.approvePurchaseOrder({ subscriptionId: poCheckout.subscriptionId }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Active org owner sees org subscription overview & ZATCA artifact
      const orgOverview = await principalCaller.getSubscriptionOverview({
        organizationId: schoolOrgId,
      });
      expect(orgOverview.subscription?.effectiveStatus).toBe("active");
      expect(orgOverview.invoices.some(i => i.id === approved.invoice.id)).toBe(true);

      const artifact = await principalCaller.getInvoiceZatcaArtifact({
        invoiceId: approved.invoice.id,
      });
      expect(artifact.qrSvg).toContain("<svg");
      expect(artifact.ublXml).toContain('<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>');

      // Active non-admin org member (role: "member") sees high-level plan/status ONLY —
      // NEVER org financial invoices or sensitive PO/VAT/checkout refs (P1 #3 regression guard)
      const memberCaller = testBillingRouter.createCaller(
        makeCtx({ id: teacherId, name: "أ. محمد الغامدي" }),
      );
      const memberOrgOverview = await memberCaller.getSubscriptionOverview({
        organizationId: schoolOrgId,
      });
      expect(memberOrgOverview.isOrgAdmin).toBe(false);
      expect(memberOrgOverview.activePlan.id).toBe("school_full_ops_40");
      expect(memberOrgOverview.subscription?.effectiveStatus).toBe("active");
      expect(memberOrgOverview.invoices).toEqual([]);
      expect(memberOrgOverview.subscription?.providerCheckoutRef).toBeNull();
      expect(memberOrgOverview.subscription?.poDocumentRef).toBeNull();
      expect(memberOrgOverview.subscription?.buyerVatNumber).toBeNull();
      expect(memberOrgOverview.subscription?.buyerNameAr).toBeNull();
      await expect(
        memberCaller.exportInvoicePdf({ invoiceId: approved.invoice.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        memberCaller.getInvoiceZatcaArtifact({ invoiceId: approved.invoice.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Suspended org admin & cross-org outsider MUST be strictly rejected FORBIDDEN
      await expect(
        suspendedCaller.getSubscriptionOverview({ organizationId: schoolOrgId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        suspendedCaller.exportInvoicePdf({ invoiceId: approved.invoice.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.getSubscriptionOverview({ organizationId: schoolOrgId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.getFarisPermanentArchive({ organizationId: schoolOrgId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("enforces concurrent webhook replay idempotency, renewal ICV/PIH hash chaining, and blocks bank_po on public webhook", async () => {
      currentClock = new Date("2026-12-28T16:00:00Z");
      const principalCaller = testBillingRouter.createCaller(
        makeCtx({ id: principalId, name: "أ. خالد الحربي — مدير المدرسة" }),
      );
      const publicCaller = testBillingRouter.createCaller(makeCtx(null));

      // 1. bank_po MUST be rejected on public webhook
      await expect(
        publicCaller.processPaymentWebhook({
          provider: "bank_po",
          eventId: `po-spoof-${runTag}`,
          eventType: "payment.paid",
          providerCheckoutRef: "PO-202612-FAKE0001",
          rawPayload: JSON.stringify({
            eventId: `po-spoof-${runTag}`,
            eventType: "payment.paid",
            providerCheckoutRef: "PO-202612-FAKE0001",
          }),
          signature: "a".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // 2. Tamara checkout -> concurrent parallel webhook delivery of exact same eventId
      const tamaraSub = await principalCaller.initiateCheckout({
        planId: "pro",
        provider: "tamara",
        consents: { terms: true, refund: true, digital_exception: true },
      });
      createdSubIds.push(tamaraSub.subscriptionId);

      const evt1 = `tam-evt-${runTag}-race-1`;
      createdWebhookEventIds.push(evt1);
      const raw1 = JSON.stringify({
        eventId: evt1,
        eventType: "payment.paid",
        providerCheckoutRef: tamaraSub.providerCheckoutRef,
      });
      const sig1 = computePaymentWebhookSignature(raw1, TEST_WEBHOOK_SECRET);

      const [rA, rB] = await Promise.all([
        publicCaller.processPaymentWebhook({
          provider: "tamara",
          eventId: evt1,
          eventType: "payment.paid",
          providerCheckoutRef: tamaraSub.providerCheckoutRef,
          rawPayload: raw1,
          signature: sig1,
          zatcaMode: "phase2_ubl_sandbox",
        }),
        publicCaller.processPaymentWebhook({
          provider: "tamara",
          eventId: evt1,
          eventType: "payment.paid",
          providerCheckoutRef: tamaraSub.providerCheckoutRef,
          rawPayload: raw1,
          signature: sig1,
          zatcaMode: "phase2_ubl_sandbox",
        }),
      ]);

      const replayFlags = [rA.idempotentReplay, rB.idempotentReplay].sort();
      expect(replayFlags).toEqual([false, true]);
      const inv1 = rA.invoice ?? rB.invoice;
      expect(inv1).not.toBeNull();
      expect(inv1!.icv).toBe(1);
      expect(inv1!.pih).toBe(ZATCA_GENESIS_PIH);

      // 3. Subsequent annual renewal webhook with new eventId chains ICV=2 & PIH = inv1.invoiceXmlHash
      currentClock = new Date("2027-12-20T16:00:00Z");
      const evt2 = `tam-evt-${runTag}-renew-2`;
      createdWebhookEventIds.push(evt2);
      const raw2 = JSON.stringify({
        eventId: evt2,
        eventType: "payment.paid",
        providerCheckoutRef: tamaraSub.providerCheckoutRef,
      });
      const sig2 = computePaymentWebhookSignature(raw2, TEST_WEBHOOK_SECRET);

      const r2 = await publicCaller.processPaymentWebhook({
        provider: "tamara",
        eventId: evt2,
        eventType: "payment.paid",
        providerCheckoutRef: tamaraSub.providerCheckoutRef,
        rawPayload: raw2,
        signature: sig2,
        zatcaMode: "phase2_ubl_sandbox",
      });

      expect(r2.ok).toBe(true);
      expect(r2.idempotentReplay).toBe(false);
      expect(r2.invoice).not.toBeNull();
      expect(r2.invoice!.icv).toBe(2);
      expect(r2.invoice!.pih).toBe(inv1!.invoiceXmlHash);

      const db = await getDb();
      const rows = await db!
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.subscriptionId, tamaraSub.subscriptionId));
      expect(rows).toHaveLength(2);

      // 4. Verify live appRouter.billing registration end-to-end
      const appCaller = appRouter.createCaller(
        makeCtx({ id: principalId, name: "أ. خالد الحربي — مدير المدرسة" }),
      );
      const liveOverview = await appCaller.billing.getSubscriptionOverview({
        organizationId: schoolOrgId,
      });
      expect(liveOverview.farisArchiveReadOnlyAlwaysAccessible).toBe(true);
      expect(liveOverview.graceDaysPolicy).toBe(21);
      expect(liveOverview.providers.map(p => p.provider)).toEqual([
        "moyasar",
        "tamara",
        "bank_po",
      ]);
    });
  },
);

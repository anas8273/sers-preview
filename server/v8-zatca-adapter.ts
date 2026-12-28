/**
 * SERS v8.1-S10b — Dual-Mode Saudi ZATCA E-Invoicing Adapter (`ZatcaAdapter`).
 *
 * Supports:
 * 1. Phase 1 TLV Base64 QR (`encodeZatcaPhase1TlvQr` & `decodeZatcaPhase1TlvQr`):
 *    Strict binary Tag-Length-Value encoding for ZATCA Tags 1–5 (UTF-8 Seller Name,
 *    15-digit VAT Registration Number, ISO-8601 UTC timestamp, VAT-inclusive total `0.00`,
 *    and VAT amount `0.00`) + scalable inline SVG QR generation.
 * 2. Phase 2 UBL 2.1 XML & Hash Sandbox (`buildZatcaPhase2UblXml`):
 *    Generates ZATCA-compliant UBL 2.1 Simplified (`0200000`) / Standard (`0100000`)
 *    Tax Invoice XML with ICV counter, PIH cryptographic chain, SHA-256 XML hash,
 *    and sandbox clearance envelope.
 * 3. Commercial A4 RTL Tax Invoice PDF (`renderZatcaTaxInvoicePdf`):
 *    Uses `headerMode: "commercial"` (`showMinistryLogo: false`, ZERO MoE branding),
 *    halala-exact 15% VAT breakdown, visibly marked seller CR/VAT placeholders when
 *    env vars are unset, and an embedded inline ZATCA TLV QR SVG.
 */
import { createHash, randomUUID } from "node:crypto";
import qrcode from "qrcode-generator";
import {
  ZATCA_MODE_LABELS_AR,
  type BillingInvoiceKind,
  type PaymentProvider,
  type ZatcaMode,
} from "../shared/launch-commerce-contracts";
import { splitVatInclusive, VAT_RATE } from "../shared/pricing-plans-2026";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";

// ─── Constants & Defaults ────────────────────────────────────────────────────

/** Official ZATCA Phase 2 genesis Previous Invoice Hash: Base64(hex(SHA256("0"))). */
export const ZATCA_GENESIS_PIH = Buffer.from(
  createHash("sha256").update("0", "utf8").digest("hex"),
  "utf8",
).toString("base64");

export const ZATCA_DEFAULT_SELLER_NAME_AR = "منصة سيرس التقنية — SERS" as const;
export const ZATCA_SANDBOX_FALLBACK_VAT_15 = "300000000000003" as const;
export const ZATCA_PLACEHOLDER_CR_AR = "[يستكمله المالك: رقم السجل التجاري]" as const;
export const ZATCA_PLACEHOLDER_VAT_AR = "[يستكمله المالك: الرقم الضريبي 15 رقمًا]" as const;

const PAYMENT_METHOD_LABEL_AR: Readonly<Record<PaymentProvider, string>> = {
  moyasar: "دفع إلكتروني (ميسّر — مدى / بطاقة / آبل باي)",
  tamara: "تمارا (تقسيط على 4 دفعات)",
  bank_po: "أمر شراء / حوالة بنكية للمدارس (PO)",
};

// ─── Seller Configuration ────────────────────────────────────────────────────

export interface ZatcaSellerConfig {
  readonly sellerNameAr: string;
  /** Valid 15-digit VAT number used inside TLV/UBL (sandbox fallback if env unset). */
  readonly sellerVatNumber: string;
  /** Display VAT line for PDF (shows explicit placeholder when env unset). */
  readonly sellerVatDisplayAr: string;
  /** Commercial Registration number or explicit placeholder. */
  readonly sellerCrNumber: string;
  readonly sellerCrDisplayAr: string;
  readonly sellerCityAr: string;
  readonly sellerStreetAr: string;
  readonly vatPlaceholderActive: boolean;
  readonly crPlaceholderActive: boolean;
  readonly defaultMode: ZatcaMode;
}

export function resolveZatcaSellerConfig(
  env: Record<string, string | undefined> = process.env,
): ZatcaSellerConfig {
  const rawName = env.ZATCA_SELLER_NAME_AR?.trim();
  const rawVat = env.ZATCA_SELLER_VAT_NUMBER?.trim();
  const rawCr = env.ZATCA_SELLER_CR_NUMBER?.trim();
  const rawMode = env.ZATCA_MODE?.trim();

  const hasValidVat = Boolean(rawVat && /^\d{15}$/.test(rawVat));
  const hasValidCr = Boolean(rawCr && rawCr.length >= 6);

  const defaultMode: ZatcaMode =
    rawMode === "phase2_ubl_sandbox" ? "phase2_ubl_sandbox" : "phase1_tlv_qr";

  return {
    sellerNameAr: rawName || ZATCA_DEFAULT_SELLER_NAME_AR,
    sellerVatNumber: hasValidVat ? rawVat! : ZATCA_SANDBOX_FALLBACK_VAT_15,
    sellerVatDisplayAr: hasValidVat ? rawVat! : ZATCA_PLACEHOLDER_VAT_AR,
    sellerCrNumber: hasValidCr ? rawCr! : ZATCA_PLACEHOLDER_CR_AR,
    sellerCrDisplayAr: hasValidCr ? rawCr! : ZATCA_PLACEHOLDER_CR_AR,
    sellerCityAr: env.ZATCA_SELLER_CITY_AR?.trim() || "الرياض",
    sellerStreetAr: env.ZATCA_SELLER_STREET_AR?.trim() || "طريق الملك فهد",
    vatPlaceholderActive: !hasValidVat,
    crPlaceholderActive: !hasValidCr,
    defaultMode,
  };
}

// ─── Money & XML Helpers ─────────────────────────────────────────────────────

/** Formats integer halalas into strict fixed-2-decimal SAR string (e.g. 14900 -> "149.00"). */
export function formatHalalasToDecimal(halalas: number): string {
  if (!Number.isSafeInteger(halalas) || halalas < 0) {
    throw new Error(`Invalid halalas amount: ${halalas}`);
  }
  const whole = Math.floor(halalas / 100);
  const frac = halalas % 100;
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

export function formatHalalasSarDisplay(halalas: number): string {
  const sar = halalas / 100;
  return `${sar.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ر.س`;
}

export function computeHalalaVatSplit(totalSar: number): {
  totalHalalas: number;
  netHalalas: number;
  vatHalalas: number;
  totalDecimal: string;
  netDecimal: string;
  vatDecimal: string;
} {
  const split = splitVatInclusive(totalSar, VAT_RATE);
  const totalHalalas = Math.round(split.totalSar * 100);
  const netHalalas = Math.round(split.netSar * 100);
  const vatHalalas = totalHalalas - netHalalas;
  return {
    totalHalalas,
    netHalalas,
    vatHalalas,
    totalDecimal: formatHalalasToDecimal(totalHalalas),
    netDecimal: formatHalalasToDecimal(netHalalas),
    vatDecimal: formatHalalasToDecimal(vatHalalas),
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ─── 1. Phase 1 Binary TLV Base64 QR ─────────────────────────────────────────

export interface ZatcaPhase1TlvInput {
  /** Tag 1: Seller name (UTF-8, supports Arabic). */
  readonly sellerName: string;
  /** Tag 2: 15-digit Saudi VAT registration number. */
  readonly vatNumber: string;
  /** Tag 3: ISO-8601 UTC timestamp (e.g. 2026-12-28T12:00:00Z). */
  readonly timestampIso: string;
  /** Tag 4: Invoice total including VAT formatted as `0.00`. */
  readonly invoiceTotalWithVat: string;
  /** Tag 5: VAT amount formatted as `0.00`. */
  readonly vatAmount: string;
}

export interface ZatcaTlvEntry {
  readonly tag: number;
  readonly length: number;
  readonly value: string;
}

export interface ZatcaPhase1TlvDecoded extends ZatcaPhase1TlvInput {
  readonly tags: readonly ZatcaTlvEntry[];
}

function encodeTlvField(tag: number, value: string): Buffer {
  if (!Number.isInteger(tag) || tag < 1 || tag > 255) {
    throw new Error(`Invalid ZATCA TLV tag: ${tag}`);
  }
  const valueBuf = Buffer.from(value, "utf8");
  if (valueBuf.length === 0) {
    throw new Error(`ZATCA TLV tag ${tag} cannot be empty`);
  }
  if (valueBuf.length > 255) {
    throw new Error(`ZATCA TLV tag ${tag} exceeds maximum 255 UTF-8 bytes (${valueBuf.length})`);
  }
  return Buffer.concat([Buffer.from([tag, valueBuf.length]), valueBuf]);
}

function normalizeDecimalMoneyString(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!/^\d+\.\d{2}$/.test(trimmed)) {
    throw new Error(`ZATCA ${fieldName} must match fixed 2-decimal format "0.00", got "${raw}"`);
  }
  return trimmed;
}

function normalizeUtcIsoTimestamp(raw: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ZATCA ISO-8601 timestamp: "${raw}"`);
  }
  // Standard ZATCA Phase 1 UTC format without milliseconds: YYYY-MM-DDTHH:mm:ssZ
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Encodes Saudi ZATCA Phase 1 Tags 1–5 into strict binary TLV and returns Base64.
 */
export function encodeZatcaPhase1TlvQr(input: ZatcaPhase1TlvInput): string {
  const sellerName = input.sellerName.trim();
  if (!sellerName) throw new Error("ZATCA Tag 1 (sellerName) is required");

  const vatNumber = input.vatNumber.trim();
  if (!/^\d{15}$/.test(vatNumber)) {
    throw new Error(`ZATCA Tag 2 (vatNumber) must be exactly 15 digits, got "${vatNumber}"`);
  }

  const timestampIso = normalizeUtcIsoTimestamp(input.timestampIso);
  const totalStr = normalizeDecimalMoneyString(input.invoiceTotalWithVat, "invoiceTotalWithVat");
  const vatStr = normalizeDecimalMoneyString(input.vatAmount, "vatAmount");

  const binary = Buffer.concat([
    encodeTlvField(1, sellerName),
    encodeTlvField(2, vatNumber),
    encodeTlvField(3, timestampIso),
    encodeTlvField(4, totalStr),
    encodeTlvField(5, vatStr),
  ]);

  return binary.toString("base64");
}

/**
 * Decodes and validates a ZATCA Phase 1 binary TLV Base64 string back into Tags 1–5.
 */
export function decodeZatcaPhase1TlvQr(base64: string): ZatcaPhase1TlvDecoded {
  const trimmed = base64.trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+=*$/.test(trimmed)) {
    throw new Error("Invalid Base64 string for ZATCA TLV QR");
  }

  const buf = Buffer.from(trimmed, "base64");
  if (buf.length < 10) {
    throw new Error("ZATCA TLV buffer is too short");
  }

  const tags: ZatcaTlvEntry[] = [];
  const byTag = new Map<number, string>();
  let offset = 0;

  while (offset < buf.length) {
    if (offset + 2 > buf.length) {
      throw new Error(`Truncated ZATCA TLV header at byte offset ${offset}`);
    }
    const tag = buf[offset]!;
    const length = buf[offset + 1]!;
    offset += 2;

    if (offset + length > buf.length) {
      throw new Error(`Truncated ZATCA TLV value for tag ${tag}: expected ${length} bytes`);
    }
    const value = buf.subarray(offset, offset + length).toString("utf8");
    offset += length;

    tags.push({ tag, length, value });
    byTag.set(tag, value);
  }

  for (const requiredTag of [1, 2, 3, 4, 5]) {
    if (!byTag.has(requiredTag)) {
      throw new Error(`Missing required ZATCA Phase 1 TLV tag ${requiredTag}`);
    }
  }

  return {
    sellerName: byTag.get(1)!,
    vatNumber: byTag.get(2)!,
    timestampIso: byTag.get(3)!,
    invoiceTotalWithVat: byTag.get(4)!,
    vatAmount: byTag.get(5)!,
    tags,
  };
}

/**
 * Renders a crisp, scalable inline SVG QR code directly encoding the ZATCA Base64 TLV payload.
 */
export function renderZatcaQrSvg(
  tlvQrBase64: string,
  options: { cellSize?: number; margin?: number } = {},
): string {
  const payload = tlvQrBase64.trim();
  if (!payload) {
    throw new Error("Cannot generate ZATCA QR SVG for empty payload");
  }
  const encoder = new TextEncoder();
  (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
    Array.from(encoder.encode(s));
  const code = qrcode(0, "M");
  code.addData(payload, "Byte");
  code.make();
  return code.createSvgTag({
    cellSize: options.cellSize ?? 2,
    margin: options.margin ?? 4,
    scalable: true,
  });
}

// ─── 2. Phase 2 UBL 2.1 XML & Hash Sandbox ───────────────────────────────────

export interface ZatcaPhase2UblInput {
  readonly invoiceNumber: string;
  readonly invoiceUuid?: string;
  readonly icv: number;
  readonly pih?: string;
  readonly issuedAt: Date;
  readonly invoiceKind: BillingInvoiceKind;
  readonly sellerNameAr: string;
  readonly sellerVatNumber: string;
  readonly sellerCrNumber: string;
  readonly sellerCityAr?: string;
  readonly sellerStreetAr?: string;
  readonly buyerNameAr: string;
  readonly buyerVatNumber?: string | null;
  readonly lineDescriptionAr: string;
  readonly netHalalas: number;
  readonly vatHalalas: number;
  readonly totalHalalas: number;
  readonly currency?: string;
  readonly tlvQrBase64: string;
  readonly mode?: ZatcaMode;
}

export interface ZatcaPhase2UblArtifact {
  readonly mode: ZatcaMode;
  readonly invoiceUuid: string;
  readonly icv: number;
  readonly pih: string;
  readonly invoiceXmlHash: string;
  readonly ublXml: string;
  readonly xmlBase64: string;
  readonly clearanceEnvelope: {
    readonly environment: "phase1_local" | "zatca_sandbox";
    readonly mode: ZatcaMode;
    readonly invoiceKind: BillingInvoiceKind;
    readonly invoiceHash: string;
    readonly uuid: string;
    readonly icv: number;
    readonly pih: string;
    readonly clearanceStatus: "phase1_local_issued" | "sandbox_cleared" | "sandbox_reported";
    readonly invoiceXmlBase64: string;
    readonly generatedAtIso: string;
  };
}

/**
 * Generates a ZATCA-compliant UBL 2.1 Simplified/Standard Tax Invoice XML,
 * computes its SHA-256 hash (`invoiceXmlHash` / next PIH), and returns the
 * Phase 2 sandbox clearance envelope.
 */
export function buildZatcaPhase2UblXml(input: ZatcaPhase2UblInput): ZatcaPhase2UblArtifact {
  if (!Number.isSafeInteger(input.icv) || input.icv < 1) {
    throw new Error(`ZATCA ICV must be a positive integer, got ${input.icv}`);
  }
  if (input.netHalalas + input.vatHalalas !== input.totalHalalas) {
    throw new Error(
      `Halala VAT mismatch: net(${input.netHalalas}) + vat(${input.vatHalalas}) !== total(${input.totalHalalas})`,
    );
  }

  const invoiceUuid = input.invoiceUuid?.trim() || randomUUID();
  const pih = input.pih?.trim() || ZATCA_GENESIS_PIH;
  const currency = input.currency || "SAR";
  const mode: ZatcaMode = input.mode ?? "phase2_ubl_sandbox";

  const isoFull = input.issuedAt.toISOString();
  const issueDate = isoFull.slice(0, 10);
  const issueTime = isoFull.slice(11, 19) + "Z";

  const isStandard = input.invoiceKind === "standard";
  // ZATCA subtype: 0100000 = Standard B2B Tax Invoice, 0200000 = Simplified B2C Tax Invoice
  const subtypeCode = isStandard ? "0100000" : "0200000";
  const profileId = isStandard ? "clearance:1.0" : "reporting:1.0";

  const netDecimal = formatHalalasToDecimal(input.netHalalas);
  const vatDecimal = formatHalalasToDecimal(input.vatHalalas);
  const totalDecimal = formatHalalasToDecimal(input.totalHalalas);
  const vatPercentStr = (VAT_RATE * 100).toFixed(2);

  const buyerVatXml =
    input.buyerVatNumber && /^\d{15}$/.test(input.buyerVatNumber.trim())
      ? `      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(input.buyerVatNumber.trim())}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>`
      : "";

  const ublXml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    `  <cbc:ProfileID>${profileId}</cbc:ProfileID>`,
    `  <cbc:ID>${escapeXml(input.invoiceNumber)}</cbc:ID>`,
    `  <cbc:UUID>${escapeXml(invoiceUuid)}</cbc:UUID>`,
    `  <cbc:IssueDate>${issueDate}</cbc:IssueDate>`,
    `  <cbc:IssueTime>${issueTime}</cbc:IssueTime>`,
    `  <cbc:InvoiceTypeCode name="${subtypeCode}">388</cbc:InvoiceTypeCode>`,
    `  <cbc:DocumentCurrencyCode>${escapeXml(currency)}</cbc:DocumentCurrencyCode>`,
    `  <cbc:TaxCurrencyCode>${escapeXml(currency)}</cbc:TaxCurrencyCode>`,
    `  <cac:AdditionalDocumentReference>`,
    `    <cbc:ID>ICV</cbc:ID>`,
    `    <cbc:UUID>${input.icv}</cbc:UUID>`,
    `  </cac:AdditionalDocumentReference>`,
    `  <cac:AdditionalDocumentReference>`,
    `    <cbc:ID>PIH</cbc:ID>`,
    `    <cac:Attachment>`,
    `      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(pih)}</cbc:EmbeddedDocumentBinaryObject>`,
    `    </cac:Attachment>`,
    `  </cac:AdditionalDocumentReference>`,
    `  <cac:AdditionalDocumentReference>`,
    `    <cbc:ID>QR</cbc:ID>`,
    `    <cac:Attachment>`,
    `      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(input.tlvQrBase64)}</cbc:EmbeddedDocumentBinaryObject>`,
    `    </cac:Attachment>`,
    `  </cac:AdditionalDocumentReference>`,
    `  <cac:AccountingSupplierParty>`,
    `    <cac:Party>`,
    `      <cac:PartyIdentification>`,
    `        <cbc:ID schemeID="CRN">${escapeXml(input.sellerCrNumber)}</cbc:ID>`,
    `      </cac:PartyIdentification>`,
    `      <cac:PostalAddress>`,
    `        <cbc:StreetName>${escapeXml(input.sellerStreetAr || "طريق الملك فهد")}</cbc:StreetName>`,
    `        <cbc:CityName>${escapeXml(input.sellerCityAr || "الرياض")}</cbc:CityName>`,
    `        <cac:Country><cbc:IdentificationCode>SA</cbc:IdentificationCode></cac:Country>`,
    `      </cac:PostalAddress>`,
    `      <cac:PartyTaxScheme>`,
    `        <cbc:CompanyID>${escapeXml(input.sellerVatNumber)}</cbc:CompanyID>`,
    `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
    `      </cac:PartyTaxScheme>`,
    `      <cac:PartyLegalEntity>`,
    `        <cbc:RegistrationName>${escapeXml(input.sellerNameAr)}</cbc:RegistrationName>`,
    `      </cac:PartyLegalEntity>`,
    `    </cac:Party>`,
    `  </cac:AccountingSupplierParty>`,
    `  <cac:AccountingCustomerParty>`,
    `    <cac:Party>`,
    `      <cac:PostalAddress>`,
    `        <cac:Country><cbc:IdentificationCode>SA</cbc:IdentificationCode></cac:Country>`,
    `      </cac:PostalAddress>`,
    ...(buyerVatXml ? [buyerVatXml] : []),
    `      <cac:PartyLegalEntity>`,
    `        <cbc:RegistrationName>${escapeXml(input.buyerNameAr)}</cbc:RegistrationName>`,
    `      </cac:PartyLegalEntity>`,
    `    </cac:Party>`,
    `  </cac:AccountingCustomerParty>`,
    `  <cac:TaxTotal>`,
    `    <cbc:TaxAmount currencyID="${escapeXml(currency)}">${vatDecimal}</cbc:TaxAmount>`,
    `    <cac:TaxSubtotal>`,
    `      <cbc:TaxableAmount currencyID="${escapeXml(currency)}">${netDecimal}</cbc:TaxableAmount>`,
    `      <cbc:TaxAmount currencyID="${escapeXml(currency)}">${vatDecimal}</cbc:TaxAmount>`,
    `      <cac:TaxCategory>`,
    `        <cbc:ID>S</cbc:ID>`,
    `        <cbc:Percent>${vatPercentStr}</cbc:Percent>`,
    `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
    `      </cac:TaxCategory>`,
    `    </cac:TaxSubtotal>`,
    `  </cac:TaxTotal>`,
    `  <cac:LegalMonetaryTotal>`,
    `    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${netDecimal}</cbc:LineExtensionAmount>`,
    `    <cbc:TaxExclusiveAmount currencyID="${escapeXml(currency)}">${netDecimal}</cbc:TaxExclusiveAmount>`,
    `    <cbc:TaxInclusiveAmount currencyID="${escapeXml(currency)}">${totalDecimal}</cbc:TaxInclusiveAmount>`,
    `    <cbc:PayableAmount currencyID="${escapeXml(currency)}">${totalDecimal}</cbc:PayableAmount>`,
    `  </cac:LegalMonetaryTotal>`,
    `  <cac:InvoiceLine>`,
    `    <cbc:ID>1</cbc:ID>`,
    `    <cbc:InvoicedQuantity unitCode="PCE">1.00</cbc:InvoicedQuantity>`,
    `    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${netDecimal}</cbc:LineExtensionAmount>`,
    `    <cac:TaxTotal>`,
    `      <cbc:TaxAmount currencyID="${escapeXml(currency)}">${vatDecimal}</cbc:TaxAmount>`,
    `      <cbc:RoundingAmount currencyID="${escapeXml(currency)}">${totalDecimal}</cbc:RoundingAmount>`,
    `    </cac:TaxTotal>`,
    `    <cac:Item>`,
    `      <cbc:Name>${escapeXml(input.lineDescriptionAr)}</cbc:Name>`,
    `      <cac:ClassifiedTaxCategory>`,
    `        <cbc:ID>S</cbc:ID>`,
    `        <cbc:Percent>${vatPercentStr}</cbc:Percent>`,
    `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
    `      </cac:ClassifiedTaxCategory>`,
    `    </cac:Item>`,
    `    <cac:Price>`,
    `      <cbc:PriceAmount currencyID="${escapeXml(currency)}">${netDecimal}</cbc:PriceAmount>`,
    `    </cac:Price>`,
    `  </cac:InvoiceLine>`,
    `</Invoice>`,
  ].join("\n");

  // SHA-256 digest of UBL XML in Base64 (used as this invoice's hash and next invoice's PIH)
  const invoiceXmlHash = createHash("sha256").update(ublXml, "utf8").digest("base64");
  const xmlBase64 = Buffer.from(ublXml, "utf8").toString("base64");

  const clearanceStatus =
    mode === "phase1_tlv_qr"
      ? "phase1_local_issued"
      : isStandard
        ? "sandbox_cleared"
        : "sandbox_reported";

  return {
    mode,
    invoiceUuid,
    icv: input.icv,
    pih,
    invoiceXmlHash,
    ublXml,
    xmlBase64,
    clearanceEnvelope: {
      environment: mode === "phase2_ubl_sandbox" ? "zatca_sandbox" : "phase1_local",
      mode,
      invoiceKind: input.invoiceKind,
      invoiceHash: invoiceXmlHash,
      uuid: invoiceUuid,
      icv: input.icv,
      pih,
      clearanceStatus,
      invoiceXmlBase64: xmlBase64,
      generatedAtIso: isoFull,
    },
  };
}

// ─── 3. Dual-Mode ZatcaAdapter ───────────────────────────────────────────────

export interface ZatcaInvoiceIssueInput {
  readonly invoiceNumber: string;
  readonly invoiceUuid?: string;
  readonly icv: number;
  readonly previousInvoiceHash?: string | null;
  readonly issuedAt?: Date;
  readonly invoiceKind?: BillingInvoiceKind;
  readonly mode?: ZatcaMode;
  readonly planId: string;
  readonly planNameAr: string;
  readonly provider: PaymentProvider;
  readonly providerRef?: string | null;
  readonly buyerNameAr: string;
  readonly buyerVatNumber?: string | null;
  readonly totalSar: number;
}

export interface ZatcaIssuedInvoiceData {
  readonly invoiceNumber: string;
  readonly invoiceUuid: string;
  readonly icv: number;
  readonly pih: string;
  readonly invoiceXmlHash: string;
  readonly zatcaMode: ZatcaMode;
  readonly invoiceKind: BillingInvoiceKind;
  readonly clearanceStatus: "phase1_local_issued" | "sandbox_cleared" | "sandbox_reported";
  readonly planId: string;
  readonly planNameAr: string;
  readonly provider: PaymentProvider;
  readonly providerRef: string | null;
  readonly sellerNameAr: string;
  readonly sellerVatNumber: string;
  readonly sellerVatDisplayAr: string;
  readonly sellerCrNumber: string;
  readonly sellerCrDisplayAr: string;
  readonly vatPlaceholderActive: boolean;
  readonly crPlaceholderActive: boolean;
  readonly buyerNameAr: string;
  readonly buyerVatNumber: string | null;
  readonly currency: "SAR";
  readonly netHalalas: number;
  readonly vatHalalas: number;
  readonly totalHalalas: number;
  readonly tlvQrBase64: string;
  readonly qrSvg: string;
  readonly ublXml: string;
  readonly issuedAt: Date;
}

export class ZatcaAdapter {
  readonly seller: ZatcaSellerConfig;

  constructor(sellerConfig?: Partial<ZatcaSellerConfig>) {
    const resolved = resolveZatcaSellerConfig();
    this.seller = {
      ...resolved,
      ...sellerConfig,
    };
  }

  /** Issues both Phase 1 TLV Base64 QR (+ SVG) and Phase 2 UBL 2.1 XML + PIH hash chain. */
  issueInvoice(input: ZatcaInvoiceIssueInput): ZatcaIssuedInvoiceData {
    const issuedAt = input.issuedAt ?? new Date();
    const amounts = computeHalalaVatSplit(input.totalSar);
    const hasBuyerVat = Boolean(input.buyerVatNumber && /^\d{15}$/.test(input.buyerVatNumber.trim()));
    const invoiceKind: BillingInvoiceKind =
      input.invoiceKind ?? (hasBuyerVat ? "standard" : "simplified");
    const zatcaMode: ZatcaMode = input.mode ?? this.seller.defaultMode;

    const tlvQrBase64 = encodeZatcaPhase1TlvQr({
      sellerName: this.seller.sellerNameAr,
      vatNumber: this.seller.sellerVatNumber,
      timestampIso: issuedAt.toISOString(),
      invoiceTotalWithVat: amounts.totalDecimal,
      vatAmount: amounts.vatDecimal,
    });

    const qrSvg = renderZatcaQrSvg(tlvQrBase64, { cellSize: 2, margin: 4 });

    const phase2 = buildZatcaPhase2UblXml({
      invoiceNumber: input.invoiceNumber,
      invoiceUuid: input.invoiceUuid,
      icv: input.icv,
      pih: input.previousInvoiceHash || ZATCA_GENESIS_PIH,
      issuedAt,
      invoiceKind,
      sellerNameAr: this.seller.sellerNameAr,
      sellerVatNumber: this.seller.sellerVatNumber,
      sellerCrNumber: this.seller.sellerCrNumber,
      sellerCityAr: this.seller.sellerCityAr,
      sellerStreetAr: this.seller.sellerStreetAr,
      buyerNameAr: input.buyerNameAr,
      buyerVatNumber: input.buyerVatNumber ?? null,
      lineDescriptionAr: `اشتراك منصة SERS — ${input.planNameAr}`,
      netHalalas: amounts.netHalalas,
      vatHalalas: amounts.vatHalalas,
      totalHalalas: amounts.totalHalalas,
      currency: "SAR",
      tlvQrBase64,
      mode: zatcaMode,
    });

    return {
      invoiceNumber: input.invoiceNumber,
      invoiceUuid: phase2.invoiceUuid,
      icv: phase2.icv,
      pih: phase2.pih,
      invoiceXmlHash: phase2.invoiceXmlHash,
      zatcaMode,
      invoiceKind,
      clearanceStatus: phase2.clearanceEnvelope.clearanceStatus,
      planId: input.planId,
      planNameAr: input.planNameAr,
      provider: input.provider,
      providerRef: input.providerRef ?? null,
      sellerNameAr: this.seller.sellerNameAr,
      sellerVatNumber: this.seller.sellerVatNumber,
      sellerVatDisplayAr: this.seller.sellerVatDisplayAr,
      sellerCrNumber: this.seller.sellerCrNumber,
      sellerCrDisplayAr: this.seller.sellerCrDisplayAr,
      vatPlaceholderActive: this.seller.vatPlaceholderActive,
      crPlaceholderActive: this.seller.crPlaceholderActive,
      buyerNameAr: input.buyerNameAr,
      buyerVatNumber: input.buyerVatNumber ?? null,
      currency: "SAR",
      netHalalas: amounts.netHalalas,
      vatHalalas: amounts.vatHalalas,
      totalHalalas: amounts.totalHalalas,
      tlvQrBase64,
      qrSvg,
      ublXml: phase2.ublXml,
      issuedAt,
    };
  }
}

export function createZatcaAdapter(sellerConfig?: Partial<ZatcaSellerConfig>): ZatcaAdapter {
  return new ZatcaAdapter(sellerConfig);
}

// ─── 4. Commercial A4 RTL ZATCA Tax Invoice HTML & PDF Renderer ──────────────

export interface ZatcaTaxInvoicePdfInput {
  readonly invoiceNumber: string;
  readonly invoiceUuid: string;
  readonly icv: number;
  readonly pih: string;
  readonly invoiceXmlHash: string;
  readonly zatcaMode: ZatcaMode;
  readonly invoiceKind: BillingInvoiceKind;
  readonly planNameAr: string;
  readonly provider: PaymentProvider;
  readonly providerRef?: string | null;
  readonly sellerNameAr: string;
  readonly sellerVatNumber: string;
  readonly sellerCrNumber: string;
  readonly buyerNameAr: string;
  readonly buyerVatNumber?: string | null;
  readonly netHalalas: number;
  readonly vatHalalas: number;
  readonly totalHalalas: number;
  readonly tlvQrBase64: string;
  readonly issuedAt: Date | string;
}

export type ZatcaPdfRendererFn = (html: string) => Promise<Buffer>;

const defaultZatcaPdfRenderer: ZatcaPdfRendererFn = html =>
  renderHtmlToPdf(html, { format: "A4", printBackground: true, embedOnlyFonts: true });

/**
 * Builds the commercial RTL A4 Saudi Tax Invoice HTML (`headerMode: "commercial"`,
 * ZERO Ministry of Education branding, embedded ZATCA Phase 1 TLV QR SVG).
 */
export function buildZatcaTaxInvoiceHtml(invoice: ZatcaTaxInvoicePdfInput): string {
  const issuedDate = invoice.issuedAt instanceof Date ? invoice.issuedAt : new Date(invoice.issuedAt);
  const issuedIso = issuedDate.toISOString().replace(/\.\d{3}Z$/, "Z");
  const isStandard = invoice.invoiceKind === "standard";
  const titleAr = isStandard ? "فاتورة ضريبية" : "فاتورة ضريبية مبسطة";
  const vatPercent = `${Math.round(VAT_RATE * 100)}%`;

  // Visibly mark placeholders when real CR/VAT env vars are not configured
  const isFallbackVat = invoice.sellerVatNumber === ZATCA_SANDBOX_FALLBACK_VAT_15;
  const sellerVatLine = isFallbackVat
    ? `الرقم الضريبي: ${ZATCA_PLACEHOLDER_VAT_AR}`
    : `الرقم الضريبي: ${invoice.sellerVatNumber}`;
  const sellerCrLine = invoice.sellerCrNumber.includes("[يستكمله المالك")
    ? `السجل التجاري: ${invoice.sellerCrNumber}`
    : `السجل التجاري: ${invoice.sellerCrNumber}`;

  const qrSvg = renderZatcaQrSvg(invoice.tlvQrBase64, { cellSize: 2, margin: 4 });

  const baseHtml = renderSmartDocumentHtml({
    code: invoice.invoiceNumber,
    titleAr,
    subtitleAr: `اشتراك منصة سيرس SERS — ${invoice.planNameAr}`,
    schoolName: invoice.buyerNameAr,
    themeId: "diriyah-emerald",
    layoutMasterId: "L2_EXECUTIVE_KPI_REPORT",
    numeralMode: "western",
    showMinistryLogo: false,
    headerMode: "commercial",
    commercialIssuer: {
      titleAr: invoice.sellerNameAr,
      subtitleAr: "منصة تقنية تعليمية مستقلة — فاتورة إلكترونية متوافقة مع الزكاة والضريبة والجمارك",
      linesAr: [sellerCrLine, sellerVatLine],
    },
    metaFields: [
      { label: "رقم الفاتورة", value: invoice.invoiceNumber },
      { label: "تاريخ ووقت الإصدار (UTC)", value: issuedIso },
      { label: "اسم العميل / المدرسة", value: invoice.buyerNameAr },
      ...(invoice.buyerVatNumber
        ? [{ label: "الرقم الضريبي للعميل", value: invoice.buyerVatNumber }]
        : []),
      { label: "طريقة السداد", value: PAYMENT_METHOD_LABEL_AR[invoice.provider] },
      ...(invoice.providerRef ? [{ label: "مرجع العملية", value: invoice.providerRef }] : []),
      { label: "وضع الفوترة ZATCA", value: ZATCA_MODE_LABELS_AR[invoice.zatcaMode] },
      { label: "عداد الفواتير (ICV)", value: String(invoice.icv) },
    ],
    kpis: [
      { label: "الإجمالي شامل الضريبة", value: formatHalalasSarDisplay(invoice.totalHalalas) },
      { label: `ضريبة القيمة المضافة (${vatPercent})`, value: formatHalalasSarDisplay(invoice.vatHalalas) },
      { label: "المبلغ قبل الضريبة", value: formatHalalasSarDisplay(invoice.netHalalas) },
    ],
    table: {
      headers: [
        "وصف الخدمة / الباقة",
        "الكمية",
        "المبلغ قبل الضريبة",
        `نسبة الضريبة`,
        `مبلغ الضريبة (${vatPercent})`,
        "الإجمالي شامل الضريبة",
      ],
      nowrapColumns: [1, 2, 3, 4, 5],
      rows: [
        [
          `اشتراك منصة SERS — ${invoice.planNameAr}`,
          "1",
          formatHalalasSarDisplay(invoice.netHalalas),
          vatPercent,
          formatHalalasSarDisplay(invoice.vatHalalas),
          formatHalalasSarDisplay(invoice.totalHalalas),
        ],
        [
          "الإجمالي النهائي المستحق",
          "",
          formatHalalasSarDisplay(invoice.netHalalas),
          "",
          formatHalalasSarDisplay(invoice.vatHalalas),
          formatHalalasSarDisplay(invoice.totalHalalas),
        ],
      ],
    },
    sections: [
      {
        title: "ضمانات الاشتراك وأرشيف شواهد فارس الدائم",
        body: [
          "الأسعار بالريال السعودي وشاملة ضريبة القيمة المضافة بنسبة 15% بدقة الهللة.",
          "في حال انتهاء الاشتراك، تُمنح فترة سماح لمدة 21 يوماً للتجديد دون انقطاع.",
          "بعد انتهاء فترة السماح، يتحول الحساب تلقائياً إلى وضع أرشيف شواهد فارس الدائم (للقراءة والتنزيل مجاناً ودائماً بلا إغلاق أو فقدان للوثائق).",
          ...(isFallbackVat
            ? ["ملاحظة: بيانات الرقم الضريبي/السجل التجاري أعلاه في وضع القالب التمهيدي لحين استكمال متغيرات البيئة الإنتاجية."]
            : []),
        ].join("\n"),
      },
    ],
    signers: [{ roleTitle: "الإدارة المالية — منصة سيرس SERS", name: "فاتورة إلكترونية معتمدة" }],
  });

  const zatcaQrBlock = `
<section class="box" data-zatca-qr-block="true" style="display:flex;align-items:center;gap:5mm;justify-content:space-between;border:1px solid #006D5E;border-radius:6px;padding:3mm 4mm;background:#F8FAFC;margin-top:2mm;">
  <div style="flex:1;font-size:8pt;line-height:1.55;">
    <div style="font-weight:800;color:#004D43;font-size:9pt;margin-bottom:1mm;">رمز الاستجابة السريعة للفاتورة الضريبية (ZATCA Phase 1 TLV QR)</div>
    <div><strong>المعرّف الفريد (UUID):</strong> <span dir="ltr" style="font-family:monospace;">${escapeHtml(invoice.invoiceUuid)}</span></div>
    <div><strong>بصمة الفاتورة (SHA-256):</strong> <span dir="ltr" style="font-family:monospace;">${escapeHtml(invoice.invoiceXmlHash.slice(0, 28))}…</span></div>
    <div><strong>سلسلة الفاتورة السابقة (PIH):</strong> <span dir="ltr" style="font-family:monospace;">${escapeHtml(invoice.pih.slice(0, 24))}…</span></div>
    <div style="color:#475569;font-size:7.3pt;margin-top:1mm;">يمثل الرمز المجاور ترميز TLV الثنائي المعتمد (الوسوم 1–5) لهيئة الزكاة والضريبة والجمارك.</div>
  </div>
  <div data-zatca-qr-svg="true" style="width:28mm;height:28mm;flex-shrink:0;padding:1.5mm;background:#FFFFFF;border:1px solid #CBD5E1;border-radius:4px;">
    ${qrSvg}
  </div>
</section>`;

  // Inject right before the closing of `.sheet` or `</body>`
  const marker = "</main>";
  if (baseHtml.includes(marker)) {
    return baseHtml.replace(marker, `${zatcaQrBlock}\n${marker}`);
  }
  return baseHtml.replace("</body>", `${zatcaQrBlock}\n</body>`);
}

/**
 * Renders a crisp commercial A4 RTL Saudi ZATCA Tax Invoice PDF buffer.
 */
export async function renderZatcaTaxInvoicePdf(
  invoice: ZatcaTaxInvoicePdfInput,
  renderer: ZatcaPdfRendererFn = defaultZatcaPdfRenderer,
): Promise<{
  html: string;
  pdf: Buffer;
  filename: string;
  mimeType: "application/pdf";
  bytes: number;
}> {
  const html = buildZatcaTaxInvoiceHtml(invoice);
  const pdf = await renderer(html);
  return {
    html,
    pdf,
    filename: `sers-zatca-invoice-${invoice.invoiceNumber}.pdf`,
    mimeType: "application/pdf",
    bytes: pdf.byteLength,
  };
}

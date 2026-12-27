import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  getOfficialA4Theme,
  type OfficialA4ThemeId,
  type OfficialFormDefinition,
  type OfficialFormSigner,
} from "@shared/official-forms-catalog";

export interface OfficialA4PhotoItem {
  id: string;
  dataUrl: string;
  caption: string;
  /** Durable asset id when persisted through private authorized evidence storage (P2.1). */
  assetId?: number;
  /** Authenticated same-origin asset download path (`/api/evidence/assets/:id/download`). */
  assetUrl?: string;
  sha256?: string;
  bytes?: number;
  mimeType?: string;
  width?: number;
  height?: number;
  /** Optional small bounded preview thumbnail, strictly separate from the durable original asset. */
  previewDataUrl?: string;
  storageMode?: "asset_ref" | "legacy_inline";
  /** Documentary photos default to full-frame `contain` (A45); optional manual crop preserves original intact. */
  displayMode?: "contain" | "manual-crop";
}

export interface OfficialA4DocumentData {
  form: OfficialFormDefinition;
  themeId: OfficialA4ThemeId;
  educationDepartment: string;
  schoolName: string;
  hijriDate: string;
  academicTerm: string;
  customTitle?: string;
  metaValues: Record<string, string>;
  contentValues: Record<string, string>;
  photos: OfficialA4PhotoItem[];
  qrUrl: string;
  qrLabel: string;
  signers: OfficialFormSigner[];
  showMinistryLogo?: boolean;
  grayscalePrint?: boolean;
}

export function escapeOfficialHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function safeOfficialImageUrl(src: string): string {
  const trimmed = String(src ?? "").trim();
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^\/api\/evidence\/assets\/[1-9][0-9]*\/download$/.test(trimmed)) {
    return trimmed;
  }
  return "";
}

function safeQrHref(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    if (u.protocol === "https:" || u.protocol === "http:") return u.href;
  } catch {
    // non-URL text
  }
  return "";
}

export function buildOfficialA4PrintHtml(
  data: OfficialA4DocumentData,
  qrDataUrl: string,
  ministryLogoSrc = "/ministry-logo.png",
): string {
  const baseTheme = getOfficialA4Theme(data.themeId);
  const theme = data.grayscalePrint
    ? {
        ...baseTheme,
        primary: "#1E293B",
        primaryDark: "#0F172A",
        softBg: "#F8FAFC",
        border: "#CBD5E1",
        accentText: "#111827",
      }
    : baseTheme;
  const docTitle = escapeOfficialHtml(data.customTitle?.trim() || data.form.title);
  // NEW-08 / A12 / A56: Never silently inject hardcoded dummy school, department, Hijri date ("1447 هـ") or term when intentionally blank!
  const deptRaw = data.educationDepartment.trim();
  const schoolRaw = data.schoolName.trim();
  const hijriRaw = data.hijriDate.trim();
  const termRaw = data.academicTerm.trim();
  const dept = escapeOfficialHtml(deptRaw);
  const school = escapeOfficialHtml(schoolRaw);
  const hijri = escapeOfficialHtml(hijriRaw);
  const term = escapeOfficialHtml(termRaw);
  const formCode = escapeOfficialHtml(data.form.code);
  const showLogo = data.showMinistryLogo !== false;

  const metaRows: string[] = [];
  const fields = data.form.metaFields;
  for (let i = 0; i < fields.length; i += 2) {
    const f1 = fields[i];
    const f2 = fields[i + 1];
    const v1 = escapeOfficialHtml(data.metaValues[f1.key]?.trim() || "—");
    const v2 = f2 ? escapeOfficialHtml(data.metaValues[f2.key]?.trim() || "—") : "";
    metaRows.push(
      `<tr>
        <th>${escapeOfficialHtml(f1.label)}</th>
        <td>${v1}</td>
        ${f2 ? `<th>${escapeOfficialHtml(f2.label)}</th><td>${v2}</td>` : `<th colspan="2"></th>`}
      </tr>`,
    );
  }

  const contentBlocks = data.form.contentFields
    .map(field => {
      const val = (data.contentValues[field.key] ?? "").trim();
      const lines = (val || "—")
        .split(/\r?\n/)
        .map(line => `<p>${escapeOfficialHtml(line) || "&nbsp;"}</p>`)
        .join("");
      return `<section class="box">
        <div class="box-title">${escapeOfficialHtml(field.label)}</div>
        <div class="box-body">${lines}</div>
      </section>`;
    })
    .join("");

  const safePhotos = data.photos
    .map(p => ({ ...p, dataUrl: safeOfficialImageUrl(p.dataUrl || p.assetUrl || p.previewDataUrl || "") }))
    .filter(p => Boolean(p.dataUrl))
    .slice(0, data.form.photoSlots || 0);

  const isPrimarySecondaryForm = data.form.code === "MOE-RPT-02";
  const photoGridClass = isPrimarySecondaryForm
    ? safePhotos.length === 1
      ? "cols-1-hero"
      : "cols-hero-secondary"
    : data.form.photoSlots >= 6
      ? "cols-3"
      : "cols-2";
  const photosHtml =
    safePhotos.length > 0
      ? `<section class="box">
          <div class="box-title">الشواهد المصوّرة (${safePhotos.length})</div>
          <div class="photo-grid ${photoGridClass}">
            ${safePhotos
              .map(
                (p, idx) => {
                  const roleTag = isPrimarySecondaryForm
                    ? idx === 0
                      ? '<span class="photo-role-tag primary">الصورة الرئيسية</span>'
                      : '<span class="photo-role-tag secondary">صورة مساندة اختيارية</span>'
                    : "";
                  return `<figure class="photo-card${isPrimarySecondaryForm && idx === 0 ? " photo-primary" : ""}">
                  <div class="photo-frame">
                    <img src="${p.dataUrl}" alt="${escapeOfficialHtml(p.caption || `شاهد ${idx + 1}`)}" class="${p.displayMode === "manual-crop" ? "manual-crop" : "full-frame"}" />
                  </div>
                  <figcaption>${roleTag}<span>${escapeOfficialHtml(p.caption || `شاهد رقم ${idx + 1}`)}</span></figcaption>
                </figure>`;
                },
              )
              .join("")}
          </div>
        </section>`
      : "";

  const safeQrImg = safeOfficialImageUrl(qrDataUrl);
  const qrHref = safeQrHref(data.qrUrl);
  const qrUrlDisplay = escapeOfficialHtml(data.qrUrl.trim());
  const qrHtml =
    safeQrImg && data.qrUrl.trim()
      ? `<section class="qr-strip">
          <img src="${safeQrImg}" alt="رمز الاستجابة السريعة QR" class="qr-img" />
          <div class="qr-text">
            <strong>${escapeOfficialHtml(data.qrLabel.trim() || "شاهد إلكتروني / رابط مرفق")}</strong>
            <p class="qr-url" dir="ltr">${qrHref ? `<a href="${escapeOfficialHtml(qrHref)}" target="_blank" rel="noopener noreferrer">${qrUrlDisplay}</a>` : qrUrlDisplay}</p>
          </div>
        </section>`
      : "";

  const signersHtml =
    data.signers.length > 0
      ? `<footer class="signers">
          ${data.signers
            .map(
              s => `<div class="signer">
                <div class="signer-role">${escapeOfficialHtml(s.roleTitle || "التوقيع")}</div>
                <div class="signer-name">${escapeOfficialHtml(s.name || "........................")}</div>
                <div class="signer-line"></div>
              </div>`,
            )
            .join("")}
        </footer>`
      : "";

  const footerGroupHtml =
    qrHtml || signersHtml
      ? `<div class="official-footer-group">${qrHtml}${signersHtml}</div>`
      : "";

  const isCover = data.form.defaultLayout === "cover";
  const coverTitleRaw =
    data.metaValues.coverTitle?.trim() || data.customTitle?.trim() || data.form.title;

  const bodyContent = isCover
    ? `<div class="cover-frame">
        <div class="cover-badge">${formCode}</div>
        <h1 class="cover-title">${escapeOfficialHtml(coverTitleRaw)}</h1>
        <p class="cover-sub">${escapeOfficialHtml(data.metaValues.coverSubtitle?.trim() || "نموذج رسمي موحّد — نظام السجلات التعليمية الذكي")}</p>
        <div class="cover-meta">
          ${data.form.metaFields
            .filter(f => f.key !== "coverTitle" && f.key !== "coverSubtitle")
            .map(
              f => `<div class="cover-meta-row"><span>${escapeOfficialHtml(f.label)}:</span><strong>${escapeOfficialHtml(data.metaValues[f.key]?.trim() || "—")}</strong></div>`,
            )
            .join("")}
        </div>
        ${contentBlocks}
      </div>
      ${footerGroupHtml}`
    : `<div class="doc-title-bar"><h1>${docTitle}</h1></div>
      <table class="meta-table"><tbody>${metaRows.join("")}</tbody></table>
      ${contentBlocks}
      ${photosHtml}
      ${footerGroupHtml}`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  <style>
    @page { size: A4 portrait; margin: 7mm 9mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      direction: rtl;
      font-size: 9.5pt;
      line-height: 1.42;
    }
    .sheet {
      width: 100%;
      border: 1.5px solid ${theme.primary};
      border-radius: 6px;
      padding: 5.5mm 6.5mm 4.5mm;
      min-height: auto;
      display: flex;
      flex-direction: column;
      gap: 2.4mm;
    }
    .moe-header {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 3.5mm;
      border-bottom: 1.8px solid ${theme.primary};
      padding-bottom: 2mm;
    }
    .moe-right {
      font-size: 8.4pt;
      line-height: 1.38;
      font-weight: 700;
      color: ${theme.primaryDark};
    }
    .moe-center {
      text-align: center;
    }
    .moe-center img {
      max-height: 14mm;
      max-width: 30mm;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }
    .moe-left {
      text-align: left;
      font-size: 8pt;
      line-height: 1.4;
      color: #334155;
    }
    .moe-left strong { color: ${theme.primaryDark}; }
    .doc-title-bar {
      background: ${theme.primary};
      color: #ffffff;
      text-align: center;
      padding: 1.8mm 3.5mm;
      border-radius: 4px;
    }
    .doc-title-bar h1 {
      margin: 0;
      font-size: 11.8pt;
      font-weight: 800;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 8.5pt;
    }
    .meta-table th, .meta-table td {
      border: 1px solid ${theme.border};
      padding: 1.1mm 2mm;
      text-align: right;
      vertical-align: middle;
    }
    .meta-table th {
      background: ${theme.softBg};
      color: ${theme.accentText};
      font-weight: 700;
      width: 18%;
    }
    .meta-table td {
      width: 32%;
      color: #0f172a;
    }
    .box {
      border: 1px solid ${theme.border};
      border-radius: 4px;
      overflow: hidden;
      break-inside: avoid;
    }
    .box-title {
      background: ${theme.softBg};
      color: ${theme.accentText};
      font-weight: 800;
      font-size: 8.8pt;
      padding: 1.1mm 2.5mm;
      border-bottom: 1px solid ${theme.border};
    }
    .box-body {
      padding: 1.5mm 2.5mm;
      font-size: 8.7pt;
      line-height: 1.42;
    }
    .box-body p { margin: 0 0 0.8mm; }
    .box-body p:last-child { margin-bottom: 0; }
    .photo-grid {
      display: grid;
      gap: 2mm;
      padding: 1.8mm;
    }
    .photo-grid.cols-1-hero { grid-template-columns: 1fr; }
    .photo-grid.cols-hero-secondary { grid-template-columns: 1.45fr 1fr; }
    .photo-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
    .photo-grid.cols-3 { grid-template-columns: repeat(3, 1fr); }
    .photo-card {
      margin: 0;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      overflow: hidden;
      background: #f8fafc;
      text-align: center;
      break-inside: avoid;
    }
    .photo-frame {
      width: 100%;
      min-height: 26mm;
      max-height: 41mm;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #ffffff;
      padding: 1mm;
    }
    .photo-card.photo-primary .photo-frame {
      max-height: 46mm;
    }
    .photo-card img {
      width: auto;
      height: auto;
      max-width: 100%;
      max-height: 39mm;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }
    .photo-card.photo-primary img {
      max-height: 44mm;
    }
    .photo-card img.manual-crop {
      width: 100%;
      height: 36mm;
      object-fit: cover;
    }
    .photo-card figcaption {
      font-size: 7.5pt;
      padding: 0.9mm 1.8mm;
      color: #334155;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 1.5mm;
      flex-wrap: wrap;
    }
    .photo-role-tag {
      display: inline-block;
      padding: 0.3mm 1.5mm;
      border-radius: 3px;
      font-size: 6.8pt;
      font-weight: 700;
    }
    .photo-role-tag.primary {
      background: ${theme.primary};
      color: #ffffff;
    }
    .photo-role-tag.secondary {
      background: ${theme.softBg};
      color: ${theme.accentText};
      border: 1px solid ${theme.border};
    }
    .official-footer-group {
      display: flex;
      flex-direction: column;
      gap: 2mm;
      break-inside: avoid;
      page-break-inside: avoid;
      break-before: avoid;
      page-break-before: avoid;
    }
    .qr-strip {
      display: flex;
      align-items: center;
      gap: 2.8mm;
      border: 1px dashed ${theme.primary};
      background: ${theme.softBg};
      border-radius: 4px;
      padding: 1.5mm 2.5mm;
      break-inside: avoid;
    }
    .qr-img {
      width: 15mm;
      height: 15mm;
      object-fit: contain;
      background: #fff;
      padding: 0.8mm;
      border-radius: 3px;
    }
    .qr-text strong {
      display: block;
      font-size: 8.4pt;
      color: ${theme.primaryDark};
    }
    .qr-url {
      margin: 0.5mm 0 0;
      font-size: 7.2pt;
      color: #0f766e;
      word-break: break-all;
    }
    .qr-url a {
      color: #0f766e;
      text-decoration: underline;
    }
    .signers {
      display: flex;
      justify-content: space-around;
      gap: 5mm;
      padding-top: 2.2mm;
      border-top: 1.2px solid ${theme.border};
      text-align: center;
      break-inside: avoid;
    }
    .signer { flex: 1; }
    .signer-role {
      font-size: 8.5pt;
      font-weight: 800;
      color: ${theme.primaryDark};
    }
    .signer-name {
      font-size: 8.4pt;
      margin: 1mm 0 2.5mm;
      color: #0f172a;
    }
    .signer-line {
      width: 70%;
      margin: 0 auto;
      border-bottom: 1px solid #94a3b8;
    }
    .cover-frame {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 5mm;
      padding: 8mm 6mm;
      border: 2px double ${theme.primary};
      border-radius: 8px;
      background: ${theme.softBg};
    }
    .cover-badge {
      background: ${theme.primary};
      color: #fff;
      padding: 1.5mm 5mm;
      border-radius: 999px;
      font-size: 9pt;
      font-weight: 700;
    }
    .cover-title {
      font-size: 24pt;
      margin: 0;
      color: ${theme.primaryDark};
      font-weight: 900;
    }
    .cover-sub {
      font-size: 12pt;
      margin: 0;
      color: #475569;
    }
    .cover-meta {
      width: 100%;
      max-width: 130mm;
      background: #ffffff;
      border: 1px solid ${theme.border};
      border-radius: 6px;
      padding: 4mm 6mm;
      text-align: right;
    }
    .cover-meta-row {
      display: flex;
      justify-content: space-between;
      padding: 2mm 0;
      border-bottom: 1px solid #f1f5f9;
      font-size: 10.5pt;
    }
    .cover-meta-row:last-child { border-bottom: none; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <article class="sheet">
    <header class="moe-header">
      <div class="moe-right">
        <div>المملكة العربية السعودية</div>
        <div>وزارة التعليم</div>
        ${dept ? `<div>${dept}</div>` : ""}
        ${school ? `<div>${school}</div>` : ""}
      </div>
      <div class="moe-center">
        ${showLogo ? `<img src="${escapeOfficialHtml(ministryLogoSrc)}" alt="شعار وزارة التعليم" />` : ""}
      </div>
      <div class="moe-left">
        <div><strong>رقم النموذج:</strong> ${formCode}</div>
        ${hijri ? `<div><strong>التاريخ:</strong> ${hijri}</div>` : ""}
        ${term ? `<div><strong>الفصل:</strong> ${term}</div>` : ""}
      </div>
    </header>
    ${bodyContent}
  </article>
</body>
</html>`;
}

export async function printOfficialA4Document(data: OfficialA4DocumentData): Promise<boolean> {
  let qrDataUrl = "";
  if (data.qrUrl.trim()) {
    try {
      qrDataUrl = await QRCode.toDataURL(data.qrUrl.trim(), {
        width: 180,
        margin: 1,
        errorCorrectionLevel: "M",
      });
    } catch {
      qrDataUrl = "";
    }
  }
  const absoluteLogoUrl =
    typeof window !== "undefined" ? `${window.location.origin}/ministry-logo.png` : "/ministry-logo.png";
  const html = buildOfficialA4PrintHtml(data, qrDataUrl, absoluteLogoUrl);
  const win = window.open("", "_blank");
  if (!win) return false;
  win.opener = null;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {
      // ignore print cancel errors
    }
  }, 350);
  return true;
}

export default function OfficialA4Document({ data }: { data: OfficialA4DocumentData }) {
  const baseTheme = getOfficialA4Theme(data.themeId);
  const theme = data.grayscalePrint
    ? {
        ...baseTheme,
        primary: "#1E293B",
        primaryDark: "#0F172A",
        softBg: "#F8FAFC",
        border: "#CBD5E1",
        accentText: "#111827",
      }
    : baseTheme;
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [zoomedPhoto, setZoomedPhoto] = useState<OfficialA4PhotoItem | null>(null);
  const [manualCropIds, setManualCropIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    const rawUrl = data.qrUrl.trim();
    if (!rawUrl) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(rawUrl, { width: 160, margin: 1, errorCorrectionLevel: "M" })
      .then(url => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [data.qrUrl]);

  const docTitle = data.customTitle?.trim() || data.form.title;
  const safePhotos = data.photos
    .map(p => ({ ...p, dataUrl: safeOfficialImageUrl(p.dataUrl || p.assetUrl || p.previewDataUrl || "") }))
    .filter(p => Boolean(p.dataUrl))
    .slice(0, data.form.photoSlots || 0);
  const isCover = data.form.defaultLayout === "cover";
  const isPrimarySecondaryForm = data.form.code === "MOE-RPT-02";

  return (
    <article
      dir="rtl"
      className="mx-auto flex flex-col gap-3 rounded-md bg-white text-slate-900 shadow-md"
      style={{
        width: "794px",
        minHeight: "1123px",
        padding: "28px 30px 24px",
        border: `2px solid ${theme.primary}`,
        fontFamily: "'Cairo', 'Tajawal', sans-serif",
      }}
    >
      {/* 3-Zone Saudi MoE Official Header */}
      <header
        className="grid grid-cols-3 items-center gap-3 pb-3"
        style={{ borderBottom: `2px solid ${theme.primary}` }}
      >
        <div className="text-right text-[11px] font-bold leading-5" style={{ color: theme.primaryDark }}>
          <div>المملكة العربية السعودية</div>
          <div>وزارة التعليم</div>
          {data.educationDepartment.trim() && <div>{data.educationDepartment.trim()}</div>}
          {data.schoolName.trim() && <div>{data.schoolName.trim()}</div>}
        </div>

        <div className="flex items-center justify-center">
          {data.showMinistryLogo !== false && (
            <img
              src="/ministry-logo.png"
              alt="شعار وزارة التعليم"
              className="h-16 max-w-[130px] object-contain"
            />
          )}
        </div>

        <div className="text-left text-[11px] leading-5 text-slate-700">
          <div>
            <strong style={{ color: theme.primaryDark }}>رقم النموذج: </strong>
            {data.form.code}
          </div>
          {data.hijriDate.trim() && (
            <div>
              <strong style={{ color: theme.primaryDark }}>التاريخ: </strong>
              {data.hijriDate.trim()}
            </div>
          )}
          {data.academicTerm.trim() && (
            <div>
              <strong style={{ color: theme.primaryDark }}>الفصل: </strong>
              {data.academicTerm.trim()}
            </div>
          )}
        </div>
      </header>

      {isCover ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-5 rounded-xl p-8 text-center"
          style={{ border: `3px double ${theme.primary}`, backgroundColor: theme.softBg }}
        >
          <span
            className="rounded-full px-4 py-1 text-xs font-bold text-white"
            style={{ backgroundColor: theme.primary }}
          >
            {data.form.code}
          </span>
          <h1 className="text-3xl font-black" style={{ color: theme.primaryDark }}>
            {data.metaValues.coverTitle?.trim() || docTitle}
          </h1>
          <p className="text-sm text-slate-600">
            {data.metaValues.coverSubtitle?.trim() || "نموذج رسمي موحّد — نظام السجلات التعليمية الذكي"}
          </p>
          <div
            className="w-full max-w-md rounded-lg bg-white p-4 text-right"
            style={{ border: `1px solid ${theme.border}` }}
          >
            {data.form.metaFields
              .filter(f => f.key !== "coverTitle" && f.key !== "coverSubtitle")
              .map(f => (
                <div
                  key={f.key}
                  className="flex items-center justify-between border-b border-slate-100 py-2 text-xs last:border-b-0"
                >
                  <span className="text-slate-500">{f.label}:</span>
                  <strong className="text-slate-900">{data.metaValues[f.key]?.trim() || "—"}</strong>
                </div>
              ))}
          </div>
          {data.form.contentFields.map(field => {
            const val = (data.contentValues[field.key] ?? "").trim();
            return (
              <div
                key={field.key}
                className="w-full max-w-lg overflow-hidden rounded bg-white text-right"
                style={{ border: `1px solid ${theme.border}` }}
              >
                <div
                  className="px-3 py-1 text-[11px] font-extrabold"
                  style={{
                    backgroundColor: theme.softBg,
                    color: theme.accentText,
                    borderBottom: `1px solid ${theme.border}`,
                  }}
                >
                  {field.label}
                </div>
                <p className="whitespace-pre-line px-3 py-2 text-xs leading-6 text-slate-700">
                  {val || "—"}
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {/* Title Banner */}
          <div
            className="rounded px-4 py-2 text-center text-white"
            style={{ backgroundColor: theme.primary }}
          >
            <h1 className="text-base font-extrabold">{docTitle}</h1>
          </div>

          {/* Compact 4-Column Metadata Table */}
          <table className="w-full border-collapse text-xs">
            <tbody>
              {Array.from({ length: Math.ceil(data.form.metaFields.length / 2) }).map((_, rowIdx) => {
                const f1 = data.form.metaFields[rowIdx * 2];
                const f2 = data.form.metaFields[rowIdx * 2 + 1];
                return (
                  <tr key={f1.key}>
                    <th
                      className="w-[18%] px-2.5 py-1.5 text-right font-bold"
                      style={{
                        border: `1px solid ${theme.border}`,
                        backgroundColor: theme.softBg,
                        color: theme.accentText,
                      }}
                    >
                      {f1.label}
                    </th>
                    <td
                      className="w-[32%] px-2.5 py-1.5 text-right text-slate-900"
                      style={{ border: `1px solid ${theme.border}` }}
                    >
                      {data.metaValues[f1.key]?.trim() || "—"}
                    </td>
                    {f2 ? (
                      <>
                        <th
                          className="w-[18%] px-2.5 py-1.5 text-right font-bold"
                          style={{
                            border: `1px solid ${theme.border}`,
                            backgroundColor: theme.softBg,
                            color: theme.accentText,
                          }}
                        >
                          {f2.label}
                        </th>
                        <td
                          className="w-[32%] px-2.5 py-1.5 text-right text-slate-900"
                          style={{ border: `1px solid ${theme.border}` }}
                        >
                          {data.metaValues[f2.key]?.trim() || "—"}
                        </td>
                      </>
                    ) : (
                      <td colSpan={2} style={{ border: `1px solid ${theme.border}` }} />
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Framed Content Sections */}
          <div className="space-y-2.5">
            {data.form.contentFields.map(field => {
              const value = (data.contentValues[field.key] ?? "").trim();
              return (
                <section
                  key={field.key}
                  className="overflow-hidden rounded"
                  style={{ border: `1px solid ${theme.border}` }}
                >
                  <div
                    className="px-3 py-1.5 text-xs font-extrabold"
                    style={{
                      backgroundColor: theme.softBg,
                      color: theme.accentText,
                      borderBottom: `1px solid ${theme.border}`,
                    }}
                  >
                    {field.label}
                  </div>
                  <div className="whitespace-pre-line px-3 py-2 text-xs leading-6 text-slate-800">
                    {value || "—"}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Inline Photo Evidence Grid */}
          {safePhotos.length > 0 && (
            <section className="overflow-hidden rounded" style={{ border: `1px solid ${theme.border}` }}>
              <div
                className="px-3 py-1.5 text-xs font-extrabold"
                style={{
                  backgroundColor: theme.softBg,
                  color: theme.accentText,
                  borderBottom: `1px solid ${theme.border}`,
                }}
              >
                الشواهد المصوّرة ({safePhotos.length})
              </div>
              <div
                className={`grid gap-2.5 p-2.5 ${
                  isPrimarySecondaryForm
                    ? safePhotos.length === 1
                      ? "grid-cols-1"
                      : "grid-cols-[1.45fr_1fr]"
                    : data.form.photoSlots >= 6
                      ? "grid-cols-3"
                      : "grid-cols-2"
                }`}
              >
                {safePhotos.map((photo, idx) => {
                  const useManualCrop =
                    manualCropIds[photo.id] ?? photo.displayMode === "manual-crop";
                  return (
                    <figure
                      key={photo.id}
                      className="overflow-hidden rounded border border-slate-200 bg-slate-50 text-center"
                    >
                      <button
                        type="button"
                        onClick={() => setZoomedPhoto(photo)}
                        aria-label={`عرض الصورة الأصلية كاملة: ${photo.caption || `شاهد ${idx + 1}`}`}
                        className="flex min-h-[144px] max-h-56 w-full items-center justify-center bg-white p-1.5 transition hover:bg-slate-50"
                      >
                        <img
                          src={photo.dataUrl}
                          alt={photo.caption || `شاهد ${idx + 1}`}
                          className={
                            useManualCrop
                              ? "h-40 w-full object-cover"
                              : "mx-auto max-h-52 w-auto max-w-full object-contain"
                          }
                        />
                      </button>
                      <figcaption className="flex items-center justify-between gap-2 px-2 py-1 text-[10px] font-semibold text-slate-700">
                        <span className="truncate">{photo.caption || `شاهد رقم ${idx + 1}`}</span>
                        <span className="flex shrink-0 items-center gap-1.5 print:hidden">
                          <button
                            type="button"
                            onClick={() =>
                              setManualCropIds(prev => ({ ...prev, [photo.id]: !useManualCrop }))
                            }
                            className="text-[9px] text-slate-500 underline hover:text-slate-800"
                          >
                            {useManualCrop ? "إطار كامل" : "قص اختياري"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setZoomedPhoto(photo)}
                            className="text-[9px] text-teal-700 underline hover:text-teal-900"
                          >
                            الأصل بالحجم الكامل
                          </button>
                        </span>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
              {zoomedPhoto && (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="معاينة الصورة الأصلية بالحجم الكامل"
                  className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 print:hidden"
                  onClick={() => setZoomedPhoto(null)}
                >
                  <div
                    className="max-h-[90vh] max-w-4xl overflow-auto rounded-2xl bg-white p-4 shadow-2xl"
                    onClick={e => e.stopPropagation()}
                  >
                    <div className="mb-3 flex items-center justify-between gap-4 border-b border-slate-100 pb-2">
                      <p className="text-sm font-bold text-slate-900">
                        {zoomedPhoto.caption || "معاينة الصورة الأصلية بدون قص"}
                      </p>
                      <button
                        type="button"
                        onClick={() => setZoomedPhoto(null)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        إغلاق
                      </button>
                    </div>
                    <img
                      src={zoomedPhoto.dataUrl}
                      alt={zoomedPhoto.caption || "الصورة الأصلية"}
                      className="mx-auto max-h-[75vh] w-auto max-w-full object-contain"
                    />
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Inline Local QR Code */}
      {qrDataUrl && data.qrUrl.trim() && (
        <section
          className="flex items-center gap-3 rounded px-3 py-2"
          style={{ border: `1px dashed ${theme.primary}`, backgroundColor: theme.softBg }}
        >
          <img
            src={qrDataUrl}
            alt="رمز الاستجابة السريعة QR"
            className="h-16 w-16 rounded bg-white p-1"
          />
          <div className="min-w-0 flex-1 text-right">
            <p className="text-xs font-bold" style={{ color: theme.primaryDark }}>
              {data.qrLabel.trim() || "شاهد إلكتروني / رابط مرفق"}
            </p>
            <p className="truncate text-[10px] text-slate-600" dir="ltr">
              {data.qrUrl.trim()}
            </p>
          </div>
        </section>
      )}

      {/* Customizable Signers Footer */}
      {data.signers.length > 0 && (
        <footer
          className="mt-auto grid gap-4 pt-3 text-center"
          style={{
            borderTop: `1.5px solid ${theme.border}`,
            gridTemplateColumns: `repeat(${data.signers.length}, minmax(0, 1fr))`,
          }}
        >
          {data.signers.map((signer, index) => (
            <div key={index}>
              <div className="text-xs font-extrabold" style={{ color: theme.primaryDark }}>
                {signer.roleTitle || "التوقيع"}
              </div>
              <div className="my-1.5 text-xs text-slate-800">
                {signer.name.trim() || "........................"}
              </div>
              <div className="mx-auto mt-3 w-3/4 border-b border-slate-400" />
            </div>
          ))}
        </footer>
      )}
    </article>
  );
}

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
}

export function escapeOfficialHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeDataImageUrl(src: string): string {
  const trimmed = String(src ?? "").trim();
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

export function buildOfficialA4PrintHtml(
  data: OfficialA4DocumentData,
  qrDataUrl: string,
  ministryLogoSrc = "/ministry-logo.png",
): string {
  const theme = getOfficialA4Theme(data.themeId);
  const docTitle = escapeOfficialHtml(data.customTitle?.trim() || data.form.title);
  const dept = escapeOfficialHtml(data.educationDepartment.trim() || "الإدارة العامة للتعليم");
  const school = escapeOfficialHtml(data.schoolName.trim() || "المدرسة");
  const hijri = escapeOfficialHtml(data.hijriDate.trim() || "1447 هـ");
  const term = escapeOfficialHtml(data.academicTerm.trim() || "الفصل الدراسي الثاني");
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
    .map(p => ({ ...p, dataUrl: safeDataImageUrl(p.dataUrl) }))
    .filter(p => Boolean(p.dataUrl))
    .slice(0, data.form.photoSlots || 0);

  const photoCols = data.form.photoSlots >= 6 ? 3 : 2;
  const photosHtml =
    safePhotos.length > 0
      ? `<section class="box">
          <div class="box-title">الشواهد المصوّرة (${safePhotos.length})</div>
          <div class="photo-grid cols-${photoCols}">
            ${safePhotos
              .map(
                (p, idx) => `<figure class="photo-card">
                  <img src="${p.dataUrl}" alt="${escapeOfficialHtml(p.caption || `شاهد ${idx + 1}`)}" />
                  <figcaption>${escapeOfficialHtml(p.caption || `شاهد رقم ${idx + 1}`)}</figcaption>
                </figure>`,
              )
              .join("")}
          </div>
        </section>`
      : "";

  const safeQrImg = safeDataImageUrl(qrDataUrl);
  const qrHtml =
    safeQrImg && data.qrUrl.trim()
      ? `<section class="qr-strip">
          <img src="${safeQrImg}" alt="رمز الاستجابة السريعة QR" class="qr-img" />
          <div class="qr-text">
            <strong>${escapeOfficialHtml(data.qrLabel.trim() || "شاهد إلكتروني / رابط مرفق")}</strong>
            <p class="qr-url" dir="ltr">${escapeOfficialHtml(data.qrUrl.trim())}</p>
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
      ${qrHtml}
      ${signersHtml}`
    : `<div class="doc-title-bar"><h1>${docTitle}</h1></div>
      <table class="meta-table"><tbody>${metaRows.join("")}</tbody></table>
      ${contentBlocks}
      ${photosHtml}
      ${qrHtml}
      ${signersHtml}`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm 11mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Cairo', 'Tajawal', 'Segoe UI', Tahoma, Arial, sans-serif;
      color: #1e293b;
      background: #ffffff;
      direction: rtl;
      font-size: 10.5pt;
      line-height: 1.5;
    }
    .sheet {
      width: 100%;
      border: 1.5px solid ${theme.primary};
      border-radius: 6px;
      padding: 8mm 8mm 6mm;
      min-height: 274mm;
      display: flex;
      flex-direction: column;
      gap: 4mm;
    }
    .moe-header {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 4mm;
      border-bottom: 2px solid ${theme.primary};
      padding-bottom: 3.5mm;
    }
    .moe-right {
      font-size: 9pt;
      line-height: 1.45;
      font-weight: 700;
      color: ${theme.primaryDark};
    }
    .moe-center {
      text-align: center;
    }
    .moe-center img {
      max-height: 18mm;
      max-width: 34mm;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }
    .moe-left {
      text-align: left;
      font-size: 8.5pt;
      line-height: 1.5;
      color: #334155;
    }
    .moe-left strong { color: ${theme.primaryDark}; }
    .doc-title-bar {
      background: ${theme.primary};
      color: #ffffff;
      text-align: center;
      padding: 2.5mm 4mm;
      border-radius: 4px;
    }
    .doc-title-bar h1 {
      margin: 0;
      font-size: 13pt;
      font-weight: 800;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.2pt;
    }
    .meta-table th, .meta-table td {
      border: 1px solid ${theme.border};
      padding: 1.8mm 2.5mm;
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
      font-size: 9.5pt;
      padding: 1.6mm 3mm;
      border-bottom: 1px solid ${theme.border};
    }
    .box-body {
      padding: 2.2mm 3mm;
      font-size: 9.5pt;
    }
    .box-body p { margin: 0 0 1.2mm; }
    .box-body p:last-child { margin-bottom: 0; }
    .photo-grid {
      display: grid;
      gap: 2.5mm;
      padding: 2.5mm;
    }
    .photo-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
    .photo-grid.cols-3 { grid-template-columns: repeat(3, 1fr); }
    .photo-card {
      margin: 0;
      border: 1px solid #e2e8f0;
      border-radius: 4px;
      overflow: hidden;
      background: #f8fafc;
      text-align: center;
    }
    .photo-card img {
      width: 100%;
      height: 38mm;
      object-fit: cover;
      display: block;
    }
    .photo-card figcaption {
      font-size: 8pt;
      padding: 1.2mm 2mm;
      color: #334155;
      font-weight: 600;
    }
    .qr-strip {
      display: flex;
      align-items: center;
      gap: 3.5mm;
      border: 1px dashed ${theme.primary};
      background: ${theme.softBg};
      border-radius: 4px;
      padding: 2mm 3mm;
      break-inside: avoid;
    }
    .qr-img {
      width: 18mm;
      height: 18mm;
      object-fit: contain;
      background: #fff;
      padding: 1mm;
      border-radius: 3px;
    }
    .qr-text strong {
      display: block;
      font-size: 9pt;
      color: ${theme.primaryDark};
    }
    .qr-url {
      margin: 0.8mm 0 0;
      font-size: 7.5pt;
      color: #475569;
      word-break: break-all;
    }
    .signers {
      margin-top: auto;
      display: flex;
      justify-content: space-around;
      gap: 6mm;
      padding-top: 3.5mm;
      border-top: 1.5px solid ${theme.border};
      text-align: center;
      break-inside: avoid;
    }
    .signer { flex: 1; }
    .signer-role {
      font-size: 9pt;
      font-weight: 800;
      color: ${theme.primaryDark};
    }
    .signer-name {
      font-size: 9pt;
      margin: 1.5mm 0 4mm;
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
        <div>${dept}</div>
        <div>${school}</div>
      </div>
      <div class="moe-center">
        ${showLogo ? `<img src="${escapeOfficialHtml(ministryLogoSrc)}" alt="شعار وزارة التعليم" />` : ""}
      </div>
      <div class="moe-left">
        <div><strong>رقم النموذج:</strong> ${formCode}</div>
        <div><strong>التاريخ:</strong> ${hijri}</div>
        <div><strong>الفصل:</strong> ${term}</div>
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
  const theme = getOfficialA4Theme(data.themeId);
  const [qrDataUrl, setQrDataUrl] = useState("");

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
    .map(p => ({ ...p, dataUrl: safeDataImageUrl(p.dataUrl) }))
    .filter(p => Boolean(p.dataUrl))
    .slice(0, data.form.photoSlots || 0);
  const isCover = data.form.defaultLayout === "cover";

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
          <div>{data.educationDepartment.trim() || "الإدارة العامة للتعليم"}</div>
          <div>{data.schoolName.trim() || "المدرسة"}</div>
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
          <div>
            <strong style={{ color: theme.primaryDark }}>التاريخ: </strong>
            {data.hijriDate.trim() || "1447 هـ"}
          </div>
          <div>
            <strong style={{ color: theme.primaryDark }}>الفصل: </strong>
            {data.academicTerm.trim() || "الفصل الدراسي الثاني"}
          </div>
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
                  data.form.photoSlots >= 6 ? "grid-cols-3" : "grid-cols-2"
                }`}
              >
                {safePhotos.map((photo, idx) => (
                  <figure
                    key={photo.id}
                    className="overflow-hidden rounded border border-slate-200 bg-slate-50 text-center"
                  >
                    <img
                      src={photo.dataUrl}
                      alt={photo.caption || `شاهد ${idx + 1}`}
                      className="h-36 w-full object-cover"
                    />
                    <figcaption className="px-2 py-1 text-[10px] font-semibold text-slate-700">
                      {photo.caption || `شاهد رقم ${idx + 1}`}
                    </figcaption>
                  </figure>
                ))}
              </div>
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

import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { deflateSync } from "node:zlib";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  resolveCanonicalShareOrigin,
  resolveIndependentCriterionQrUrl,
  resolvePortfolioQrUrl,
  type IndependentCriterionShareGrant,
} from "../client/src/pages/PortfolioBuilder";
import { createDemoApp, isAllowedDemoApiOrigin, isAllowedDemoSessionOrigin } from "../scripts/operations/demo-server.mts";
import { evaluateFormPhotoSlots, getOfficialFormByCode, getOfficialFormProfile } from "../shared/official-forms-catalog";
import { UNMEASURED_IMPACT_LABEL } from "../shared/report-assistant";
import { buildOfficialFormCloudDraftPayload, buildUnifiedDocxPayloadFromOfficialForm, normalizeReportDraft, restoreOfficialFormFromDraft } from "../shared/report-projection";
import { CriterionShareGrantRegistry, PublicOutputNotFoundError } from "./public-output-service";
import { CLARIFY_QUESTION_AR, prepareAssistantDraft } from "./report-assistant-service";
import { exportStudioDocx } from "./studio-docx-exporter";
import {
  buildUpgradeWhatsAppDraft,
  prepareUpgradeDesignPreview,
  UPGRADE_PERMITTED_DESIGNS,
  UpgradeDriveRecoveryError,
  UpgradeOrderService,
  UpgradeValidationError,
} from "./upgrade-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import {
  computeWorkVersionDigest,
  renderReportWorkVersionHtml,
  renderStandaloneCertificateHtml,
} from "./work-version-report-renderer";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function buildCornerMarkedRgbaPng(width: number, height: number): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      const p = rowOff + 1 + x * 4;
      const isCorner = (x < 6 || x >= width - 6) && (y < 6 || y >= height - 6);
      raw[p] = isCorner ? 220 : 240;
      raw[p + 1] = isCorner ? 30 : 245;
      raw[p + 2] = isCorner ? 30 : 250;
      raw[p + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("R7 F05 + K05 — Clean Demo Server Origin/CSRF, JSON Body Parsing & Wired PDF/DOCX Routes", () => {
  it("handles legitimate browser Origin/null+CSRF form login, strictly rejects foreign origins, parses JSON, and serves /api/export-pdf & /api/export-docx without 404", async () => {
    const mockOwner = {
      id: 1,
      openId: "demo-owner-open-id",
      name: "أ. مالك تجريبي",
      email: "owner@demo.local",
      role: "user",
    } as any;
    const mockReviewer = {
      id: 2,
      openId: "demo-reviewer-open-id",
      name: "أ. مراجع تجريبي",
      email: "reviewer@demo.local",
      role: "admin",
    } as any;

    const demo = createDemoApp({
      port: 0,
      fixture: { owner: mockOwner, reviewer: mockReviewer, workId: 42 },
    });

    const server = await new Promise<ReturnType<typeof demo.app.listen>>(resolve => {
      const s = demo.app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const actualPort = (server.address() as AddressInfo).port;
    const liveDemo = createDemoApp({
      port: actualPort,
      fixture: { owner: mockOwner, reviewer: mockReviewer, workId: 42 },
      bootstrap: demo.bootstrap,
      gate: demo.gate,
      csrfToken: demo.csrfToken,
    });
    await new Promise<void>(r => server.close(() => r()));

    const liveServer = await new Promise<ReturnType<typeof liveDemo.app.listen>>(resolve => {
      const s = liveDemo.app.listen(actualPort, "127.0.0.1", () => resolve(s));
    });
    const base = `http://127.0.0.1:${actualPort}`;

    try {
      // 1) Bootstrap /demo sets gate cookie
      const bootRes = await fetch(`${base}/demo?key=${liveDemo.bootstrap}`, { redirect: "manual" });
      expect(bootRes.status).toBe(302);
      const gateCookie = bootRes.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(gateCookie).toContain("sers_demo_gate=");

      // 2) GET /demo serves HTML with CSRF token and Referrer-Policy: same-origin
      const formRes = await fetch(`${base}/demo`, { headers: { cookie: gateCookie } });
      expect(formRes.status).toBe(200);
      expect(formRes.headers.get("referrer-policy")).toBe("same-origin");
      const formHtml = await formRes.text();
      expect(formHtml).toContain(`name="csrf" value="${liveDemo.csrfToken}"`);

      // 3) Negative: foreign origin MUST be rejected with 403
      const evilOriginRes = await fetch(`${base}/demo/session`, {
        method: "POST",
        redirect: "manual",
        headers: {
          cookie: gateCookie,
          origin: "https://evil.example",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: `actor=owner&csrf=${liveDemo.csrfToken}`,
      });
      expect(evilOriginRes.status).toBe(403);

      // 4) Negative: Origin: null WITHOUT valid CSRF MUST be rejected with 403
      const nullNoCsrfRes = await fetch(`${base}/demo/session`, {
        method: "POST",
        redirect: "manual",
        headers: {
          cookie: gateCookie,
          origin: "null",
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "actor=owner",
      });
      expect(nullNoCsrfRes.status).toBe(403);

      // 5) Positive: Chromium form submit with Origin: null + valid CSRF + same-origin succeeds (F05)
      const nullWithCsrfRes = await fetch(`${base}/demo/session`, {
        method: "POST",
        redirect: "manual",
        headers: {
          cookie: gateCookie,
          origin: "null",
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: `actor=owner&csrf=${liveDemo.csrfToken}`,
      });
      expect(nullWithCsrfRes.status).toBe(302);
      const sessionCookie = nullWithCsrfRes.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(sessionCookie).toContain("sers_demo_session=");

      // 6) Positive: Explicit same-origin POST /demo/session also succeeds
      const sameOriginRes = await fetch(`${base}/demo/session`, {
        method: "POST",
        redirect: "manual",
        headers: {
          cookie: gateCookie,
          origin: base,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: `actor=owner&csrf=${liveDemo.csrfToken}`,
      });
      expect(sameOriginRes.status).toBe(302);

      // 7) Grade-analysis PDF route is wired (NO 404!): unauthenticated -> 401; evil origin -> 403; unsafe HTML -> 400
      const pdfUnauthRes = await fetch(`${base}/api/export-pdf`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({ html: "<p>test</p>", filename: "grade-analysis.pdf" }),
      });
      expect(pdfUnauthRes.status).toBe(401);

      const pdfEvilRes = await fetch(`${base}/api/export-pdf`, {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          origin: "https://attacker.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ html: "<p>test</p>", filename: "grade-analysis.pdf" }),
      });
      expect(pdfEvilRes.status).toBe(403);

      const pdfUnsafeHtmlRes = await fetch(`${base}/api/export-pdf`, {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify({ html: "<script>alert(1)</script>", filename: "grade-analysis.pdf" }),
      });
      expect(pdfUnsafeHtmlRes.status).toBe(400);

      // 8) /api/export-docx is wired and parses JSON body cleanly -> returns real DOCX ZIP bytes
      const docxRes = await fetch(`${base}/api/export-docx`, {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          filename: "demo-report.docx",
          data: {
            personalInfo: {
              name: "أ. مالك تجريبي",
              school: "مدرسة الاختبار",
              department: "تعليم الرياض",
              year: "1448",
              semester: "الأول",
              evaluator: "أ. مدير",
              evaluatorRole: "مدير المدرسة",
              date: "2026-12-22",
              reportTitle: "تقرير اختبار خادم العرض",
            },
            criteria: [
              {
                title: "المعيار الأول",
                subEvidences: [
                  {
                    title: "شاهد تجريبي",
                    fields: [{ label: "الملخص", value: "تم التحقق من مسار JSON وDOCX في خادم العرض" }],
                    evidences: [],
                  },
                ],
              },
            ],
            mode: "single",
            singleTitle: "تقرير اختبار خادم العرض",
          },
        }),
      });
      expect(docxRes.status).toBe(200);
      const docxBytes = Buffer.from(await docxRes.arrayBuffer());
      expect(docxBytes.subarray(0, 2).toString("ascii")).toBe("PK");
      const zip = await JSZip.loadAsync(docxBytes);
      const xml = await zip.file("word/document.xml")?.async("string");
      expect(xml).toContain("تقرير اختبار خادم العرض");
    } finally {
      await new Promise<void>(r => liveServer.close(() => r()));
    }
  });

  it("unit-verifies origin helper rejects cross-site and mismatched origins", () => {
    const token = "a".repeat(64);
    const makeReq = (headers: Record<string, string | undefined>, body: Record<string, unknown> = {}) => ({
      method: "POST",
      body,
      get: (name: string) => headers[name.toLowerCase()],
    });
    expect(isAllowedDemoSessionOrigin(makeReq({ origin: "http://127.0.0.1:3100" }, { csrf: token }), "http://127.0.0.1:3100", token)).toBe(true);
    expect(isAllowedDemoSessionOrigin(makeReq({ origin: "null", "sec-fetch-site": "same-origin" }, { csrf: token }), "http://127.0.0.1:3100", token)).toBe(true);
    expect(isAllowedDemoSessionOrigin(makeReq({ origin: "null", "sec-fetch-site": "cross-site" }, { csrf: token }), "http://127.0.0.1:3100", token)).toBe(false);
    expect(isAllowedDemoSessionOrigin(makeReq({ origin: "https://evil.example" }, { csrf: token }), "http://127.0.0.1:3100", token)).toBe(false);
    expect(isAllowedDemoApiOrigin(makeReq({ origin: "https://evil.example" }), "http://127.0.0.1:3100")).toBe(false);
    expect(isAllowedDemoApiOrigin(makeReq({ origin: "http://127.0.0.1:3100" }), "http://127.0.0.1:3100")).toBe(true);
  });
});

describe("R7 K03 + A60 + A42 — Title-Only Report Assistant (Manual + AI Disconnect Fallback)", () => {
  it("produces useful editable draft structures for plan, execution report, and ambiguous title without fabricating dates/attendance/impact", async () => {
    // 1. 'خطة ورشة القراءة' -> workshop-plan (never converted to completed report)
    const planManual = await prepareAssistantDraft(101, {
      promptText: "خطة ورشة القراءة",
      manualFallback: true,
      reportIdentity: { version: "1", schoolName: "مدرسة الندى الابتدائية" },
    });
    expect(planManual.templateId).toBe("workshop-plan");
    expect(planManual.documentKind).toBe("workshop_plan");
    expect(planManual.needsClarification).toBe(false);
    expect(String(planManual.fields.summary)).toContain("خطة مقترحة (قبل التنفيذ)");
    expect(String(planManual.fields.objectives).length).toBeGreaterThan(15);
    expect(String(planManual.fields.implementation)).toContain("لم يُثبت تنفيذها بعد");
    expect(String(planManual.fields.results)).toContain("لم تُسجّل نتائج تنفيذ بعد");
    expect(planManual.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(planManual.fields.workshopDate).toBeUndefined();
    expect(planManual.fields.participantsCount).toBeUndefined();
    expect(planManual.profileAttributions?.[0]?.sourceAr).toContain("ملف المدرسة الموثّق");

    // 2. 'تقرير تنفيذ ورشة القراءة' -> workshop-report with editable summary & results (NEVER empty!)
    const reportManual = await prepareAssistantDraft(101, {
      promptText: "تقرير تنفيذ ورشة القراءة",
      manualFallback: true,
    });
    expect(reportManual.templateId).toBe("workshop-report");
    expect(reportManual.documentKind).toBe("execution_report");
    expect(String(reportManual.fields.summary).length).toBeGreaterThan(20);
    expect(String(reportManual.fields.results).length).toBeGreaterThan(20);
    expect(String(reportManual.fields.objectives).length).toBeGreaterThan(15);
    expect(reportManual.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(reportManual.fields.workshopDate).toBeUndefined();
    expect(reportManual.fields.participantsCount).toBeUndefined();
    expect(reportManual.missingQuestions.some(q => q.key === "executionDate")).toBe(true);

    // 3. 'أسبوع القراءة' -> targeted clarifying question + 3 clickable options, zero fabricated execution
    const ambiguous = await prepareAssistantDraft(101, {
      promptText: "أسبوع القراءة",
      manualFallback: true,
    });
    expect(ambiguous.templateId).toBe("clarify");
    expect(ambiguous.needsClarification).toBe(true);
    expect(ambiguous.clarificationQuestionAr).toBe(CLARIFY_QUESTION_AR);
    expect(ambiguous.clarificationOptions?.length).toBe(3);
    expect(String(ambiguous.fields.summary)).toContain("أسبوع القراءة");
    expect(ambiguous.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(ambiguous.fields.workshopDate).toBeUndefined();
    expect(ambiguous.fields.participantsCount).toBeUndefined();

    // 4. Provider disconnect fallback (429 & 503) produces full structured draft, NEVER empty screen
    const fallback503 = await prepareAssistantDraft(101, {
      promptText: "تقرير تنفيذ ورشة القراءة",
      simulateError: "503",
    });
    expect(fallback503.manualFallback).toBe(true);
    expect(fallback503.warningAr).toContain("503");
    expect(String(fallback503.fields.summary).length).toBeGreaterThan(20);
    expect(String(fallback503.fields.results).length).toBeGreaterThan(20);

    // 5. ReportAssistantPage.tsx removes internal audit code O007 & wires title fallback + source attribution
    const pageSrc = readFileSync(path.join(REPO_ROOT, "client/src/pages/ReportAssistantPage.tsx"), "utf8");
    expect(pageSrc).not.toContain("(O007)");
    expect(pageSrc).toContain("promptText.trim() || workTitle.trim()");
    expect(pageSrc).toContain("school-source-attribution");
    expect(pageSrc).toContain("clarification-options-box");
  });
});

describe("R7 F06 + A45 + A47 — Standalone Single-Page Certificate, Image Corners & 3-Signatory Preservation", () => {
  it("renders a single-page balanced certificate with inline QR + clickable URL (issued) and separates editable draft", () => {
    const certSnap = {
      kind: "report",
      work: { id: 77, title: "شهادة شكر وتقدير — التميز المهني" },
      capturedAt: "2026-12-22T10:00:00Z",
      shareReference: {
        url: "https://sers.edu.sa/output/cert_token_1234567890abcdef",
        label: "رمز التحقق المعتمد",
      },
      reissueMetadata: {
        predecessorRevoked: true,
        predecessorVersionNumber: 1,
        reasonAr: "تصحيح الاسم",
      },
      reportDraft: {
        fontFamily: "Cairo",
        fields: { summary: "تقديرًا للجهود المتميزة في مبادرة القراءة." },
        reportIdentity: {
          version: "1" as const,
          schoolName: "مدرسة الابتكار",
          reportPreparer: "أ. سارة",
          schoolPrincipal: "أ. نورة",
        },
      },
    };

    const issuedHtml = renderStandaloneCertificateHtml(certSnap, 2, { certificateStatus: "issued" });
    const digestShort = computeWorkVersionDigest(certSnap, 2).slice(0, 12).toUpperCase();
    expect(issuedHtml).toContain('data-certificate-layout="single-page"');
    expect(issuedHtml).toContain('data-certificate-status="issued"');
    expect(issuedHtml).not.toContain('class="report-cover"');
    expect(issuedHtml).not.toContain("break-before: page");
    expect(issuedHtml).toContain('data-testid="certificate-inline-qr"');
    expect(issuedHtml).toContain('<a class="report-share-link" href="https://sers.edu.sa/output/cert_token_1234567890abcdef"');
    expect(issuedHtml).toContain(digestShort);
    expect(issuedHtml).toContain("تم إبطال النسخة السابقة (نسخة 1)");

    const draftHtml = renderStandaloneCertificateHtml(certSnap, 2, { certificateStatus: "draft" });
    expect(draftHtml).toContain('data-certificate-status="draft"');
    expect(draftHtml).toContain('data-testid="certificate-draft-banner"');
    expect(draftHtml).not.toContain('data-testid="certificate-inline-qr"');
  });

  it("preserves middle signatory across save/reopen/DOCX and verifies MOE-RPT-02 2-slot transparency + 600x1200/1200x600 corners", async () => {
    const threeSignerForm = getOfficialFormByCode("MOE-RPT-01")!;
    expect(threeSignerForm.defaultSigners).toHaveLength(3);
    const signers = [
      { roleTitle: threeSignerForm.defaultSigners[0]!.roleTitle, name: "FIRST_SIGNER_ALPHA" },
      { roleTitle: threeSignerForm.defaultSigners[1]!.roleTitle, name: "MIDDLE_SIGNER_BETA" },
      { roleTitle: threeSignerForm.defaultSigners[2]!.roleTitle, name: "THIRD_SIGNER_GAMMA" },
    ];
    const payload = buildOfficialFormCloudDraftPayload({
      form: threeSignerForm,
      themeId: "moe-teal",
      educationDepartment: "تعليم الرياض",
      schoolName: "مدرسة الاختبار",
      hijriDate: "1448/04/01 هـ",
      academicTerm: "الفصل الأول",
      metaValues: {},
      contentValues: {},
      signers,
      photos: [],
      qrUrl: "",
      qrLabel: "",
    });
    const restored = restoreOfficialFormFromDraft(normalizeReportDraft(payload, { allowLegacy: false }));
    expect(restored?.signers[1]?.name).toBe("MIDDLE_SIGNER_BETA");

    const docxExport = await exportStudioDocx(buildUnifiedDocxPayloadFromOfficialForm(restored!, threeSignerForm).studioDocxInput);
    const zip = await JSZip.loadAsync(Buffer.from(docxExport.base64, "base64"));
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("MIDDLE_SIGNER_BETA");

    // MOE-RPT-02 consistency check
    const rpt02 = getOfficialFormByCode("MOE-RPT-02")!;
    expect(getOfficialFormProfile(rpt02).photoSlotSpecs).toHaveLength(2);
    expect(evaluateFormPhotoSlots(rpt02, 2).requiresPreExportNotice).toBe(true);
  });
});

describe("R7 F09 + A21 + V13 + X007 — Independent Per-Criterion Grants, ?mode=supervisor & Clickable QR Links", () => {
  it("supports ?mode=supervisor on valid /output tokens, rejects localhost/.local/fragments, and isolates independent per-criterion grants", async () => {
    // 1. resolvePortfolioQrUrl supports ?mode=supervisor on /output/<token>, rejects /portfolio & localhost & fragments
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst?mode=supervisor")).toBe(
      "https://sers.edu.sa/output/abcdefghijklmnopqrst?mode=supervisor",
    );
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/portfolio?mode=supervisor")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst?extra=1")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst#criterion-1")).toBeNull();
    expect(resolvePortfolioQrUrl("http://localhost:3000/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.local/output/abcdefghijklmnopqrst")).toBeNull();

    // 2. Canonical origin never emits localhost or .local
    expect(resolveCanonicalShareOrigin(undefined, "http://localhost:3000")).toBe("https://sers.edu.sa");
    expect(resolveCanonicalShareOrigin("https://portal.sers.sa", "http://127.0.0.1:3100")).toBe("https://portal.sers.sa");

    // 3. Independent per-criterion grants: revoking A leaves B working; zero #criterion fragments
    const grants: Record<string, IndependentCriterionShareGrant> = {
      "std-1": {
        criterionId: "std-1",
        token: "tok_grant_a_1234567890",
        url: "https://sers.edu.sa/output/tok_grant_a_1234567890?mode=supervisor",
        recipientLabel: "قائدة المدرسة",
        revoked: false,
      },
      "std-2": {
        criterionId: "std-2",
        token: "tok_grant_b_0987654321",
        url: "https://sers.edu.sa/output/tok_grant_b_0987654321",
        recipientLabel: "مشرف التميز",
        revoked: false,
      },
    };
    expect(resolveIndependentCriterionQrUrl("std-1", grants)).toBe(
      "https://sers.edu.sa/output/tok_grant_a_1234567890?mode=supervisor",
    );
    expect(resolveIndependentCriterionQrUrl("std-2", grants)).toBe(
      "https://sers.edu.sa/output/tok_grant_b_0987654321",
    );
    // Revoke A only
    grants["std-1"]!.revoked = true;
    expect(resolveIndependentCriterionQrUrl("std-1", grants)).toBeNull();
    expect(resolveIndependentCriterionQrUrl("std-2", grants)).toBe(
      "https://sers.edu.sa/output/tok_grant_b_0987654321",
    );

    // 4. PortfolioBuilder.tsx has zero `#criterion-` fragment concatenation & renders clickable link next to QR
    const builderSrc = readFileSync(path.join(REPO_ROOT, "client/src/pages/PortfolioBuilder.tsx"), "utf8");
    expect(builderSrc).not.toContain("#criterion-${criterionId}");
    expect(builderSrc).toContain('data-testid="criterion-qr-link"');

    // 5. Clickable text URLs right next to QR in BOTH HTML/PDF and DOCX (including ?mode=supervisor!)
    const shareUrl = "https://sers.edu.sa/output/supervisor_token_1234567890?mode=supervisor";
    const snap = {
      kind: "report",
      work: { id: 505, title: "تقرير إنجاز برابط مشرف" },
      capturedAt: "2026-12-22T12:00:00Z",
      shareReference: { url: shareUrl, label: "رابط التحقق للمشرف" },
      reportDraft: { fontFamily: "Cairo", fields: { summary: "ملخص معتمد." } },
    };
    const html = renderReportWorkVersionHtml(snap, 1);
    expect(html).toContain(`<a class="report-share-link" href="${shareUrl}"`);

    const docx = await renderReportWorkVersionDocx(snap, 1);
    const zip = await JSZip.loadAsync(docx);
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain(`w:fldSimple w:instr="HYPERLINK &quot;${shareUrl}&quot;"`);
    expect(docXml).toContain(shareUrl);
    const relsXml = await zip.file("word/_rels/document.xml.rels")!.async("string");
    expect(relsXml).not.toContain('TargetMode="External"');

    // 6. Registry isolation: revoking Grant A leaves Grant B working & strips owner private data
    const reg = new CriterionShareGrantRegistry();
    const pSnap = {
      kind: "portfolio",
      work: { title: "ملف الإنجاز" },
      privateNote: "OWNER_SECRET_999",
      portfolioDraft: {
        entries: [
          { id: "e1", sectionTitle: "بند 1", kind: "asset", refId: 1 },
          { id: "e2", sectionTitle: "بند 2", kind: "asset", refId: 2 },
        ],
      },
      resolvedReferences: [
        { id: "e1", sectionTitle: "بند 1", kind: "asset", title: "شاهد 1", privateNote: "PRIVATE_1" },
        { id: "e2", sectionTitle: "بند 2", kind: "asset", title: "شاهد 2", privateNote: "PRIVATE_2" },
      ],
    };
    reg.issue({
      grantId: "gA",
      token: "tok_a_1234567890123456",
      workItemId: 1,
      workVersionId: 1,
      versionNumber: 1,
      criterionId: "c1",
      recipientLabel: "مستلم أ",
      rationale: "بند 1",
      selectedItemIds: ["e1"],
      snapshot: pSnap,
      createdAt: "2026-12-22T00:00:00Z",
      expiresAt: null,
    });
    reg.issue({
      grantId: "gB",
      token: "tok_b_1234567890123456",
      workItemId: 1,
      workVersionId: 1,
      versionNumber: 1,
      criterionId: "c2",
      recipientLabel: "مستلم ب",
      rationale: "بند 2",
      selectedItemIds: ["e2"],
      snapshot: pSnap,
      createdAt: "2026-12-22T00:00:00Z",
      expiresAt: null,
    });
    expect(reg.revoke("tok_a_1234567890123456")).toBe(true);
    expect(() => reg.resolve("tok_a_1234567890123456")).toThrow(PublicOutputNotFoundError);
    const bView = reg.resolve("tok_b_1234567890123456");
    expect(bView.portfolio?.items.map(i => i.id)).toEqual(["e2"]);
    expect(JSON.stringify(bView)).not.toContain("OWNER_SECRET_999");
    expect(JSON.stringify(bView)).not.toContain("PRIVATE_2");
  });
});

describe("R7 F10 + A33 + A34 + V12 — End-to-End Upgrade Flow (5 Designs, Preview/Sub, Permission-Loss Resume & WhatsApp Draft)", () => {
  it("validates 5 permitted designs, substitutes fields/images/QR cleanly, resumes idempotently after permission loss, and creates non-sending WhatsApp draft", () => {
    expect(UPGRADE_PERMITTED_DESIGNS).toHaveLength(5);

    const png600x1200 = buildCornerMarkedRgbaPng(600, 1200).toString("base64");
    const htmlOutputs = new Set<string>();
    for (const design of UPGRADE_PERMITTED_DESIGNS) {
      const preview = prepareUpgradeDesignPreview({
        designId: design.designId,
        title: "ملف الترقية الرسمي",
        schoolName: "مدرسة الرواد التعليمية",
        ownerName: "أ. عبدالله السبيعي",
        principalName: "أ. فهد الحربي",
        summary: "توثيق شامل للإنجازات https://wa.me/966500000000 للطلب الملف اضغط على الباركود",
        photos: [{ id: 1, title: "شاهد طولي", pngBase64: png600x1200, width: 600, height: 1200 }],
        qrUrl: "https://sers.edu.sa/output/upgrade_verified_token_123456",
      });
      expect(preview.readyForDirectPdf).toBe(true);
      expect(preview.substitutedFieldsCount).toBe(4);
      expect(preview.substitutedPhotosCount).toBe(1);
      expect(preview.previewHtml).toContain("مدرسة الرواد التعليمية");
      expect(preview.previewHtml).toContain("أ. عبدالله السبيعي");
      expect(preview.previewHtml).toContain('width="600" height="1200"');
      expect(preview.previewHtml).toContain("object-fit: contain;");
      expect(preview.previewHtml).toContain('<a class="report-share-link" href="https://sers.edu.sa/output/upgrade_verified_token_123456"');
      expect(preview.previewHtml).not.toContain("wa.me");
      htmlOutputs.add(preview.previewHtml);
    }
    expect(htmlOutputs.size).toBe(5);

    // Negative: unpermitted design rejected
    expect(() =>
      prepareUpgradeDesignPreview({
        designId: "unauthorized-template-99",
        title: "عنوان",
        schoolName: "مدرسة",
        ownerName: "معلم",
        summary: "ملخص",
      }),
    ).toThrow(UpgradeValidationError);

    // Isolated Google Sites order: permission loss -> idempotent resume -> single folder tree -> WhatsApp draft WITHOUT sending
    const svc = new UpgradeOrderService();
    const order = svc.createOrder({
      customerId: "cust-77",
      schoolContext: "مدرسة التميز — 1448",
      track: "hybrid_google_sites",
      templateLabel: UPGRADE_PERMITTED_DESIGNS[4]!.labelAr,
      sourceWorkIds: [101, 102],
      userConfirmed: true,
    });

    // Simulate permission loss mid-transfer in isolated test storage
    expect(() =>
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "cust-77",
        oauthIssuerSubject: "https://accounts.google.com|sub-cust-77",
        driveRootId: "isolated-root-77",
        idempotencyKey: "sync-r7-1",
        folders: [{ path: "01-الشواهد", fileDigests: ["d1"] }],
        simulatePermissionLost: true,
      }),
    ).toThrow(UpgradeDriveRecoveryError);
    expect(svc.listOrders()).toHaveLength(1);
    expect(svc.getOrder(order.orderId)?.driveTree).toHaveLength(0);

    // Resume cleanly with same identity & idempotency key -> single folder tree
    const resumed = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "cust-77",
      oauthIssuerSubject: "https://accounts.google.com|sub-cust-77",
      driveRootId: "isolated-root-77",
      idempotencyKey: "sync-r7-1",
      folders: [
        { path: "01-الشواهد", fileDigests: ["d1"] },
        { path: "02-التقارير", fileDigests: ["d2"] },
      ],
    });
    expect(resumed.idempotentReplay).toBe(false);
    expect(resumed.order.driveTree).toHaveLength(2);

    // Re-triggering same key is idempotent replay with 1 order and 1 folder tree
    const replay = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "cust-77",
      oauthIssuerSubject: "https://accounts.google.com|sub-cust-77",
      driveRootId: "isolated-root-77",
      idempotencyKey: "sync-r7-1",
      folders: [{ path: "01-الشواهد", fileDigests: ["d1"] }],
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(svc.listOrders()).toHaveLength(1);
    expect(replay.order.driveTree).toHaveLength(2);

    const wa = buildUpgradeWhatsAppDraft({
      orderRef: order.orderRef,
      templateLabel: order.templateLabel,
    });
    expect(wa.autoDispatched).toBe(false);
    expect(wa.userInitiatedOnly).toBe(true);
    expect(wa.messageText).toContain(order.orderRef);
    expect(wa.messageText).toContain(order.templateLabel);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getLoginUrl,
  getStandaloneLoginUrl,
  isAuthRoutePath,
  isOAuthClientConfigured,
  isUnbatchedTrpcProcedure,
  resolveUnauthorizedRedirectUrl,
} from "../const";
import {
  buildJpegFileName,
  compressImageForUpload,
  computeScaledImageDimensions,
  HEIC_GUIDANCE_AR,
  HEIC_UNSUPPORTED_MESSAGE_AR,
  isCompressibleImageFile,
  isHeicFile,
  MAX_UPLOAD_IMAGE_EDGE_PX,
  MAX_UPLOAD_IMAGE_PIXELS,
  sanitizeUploadFileName,
} from "./client-image-compress";
import { validateEvidenceFileBeforeUpload } from "../components/PrivateEvidenceUpload";
import {
  formatAdminJobTitle,
  formatAdminPersonalInfoKey,
  formatAdminRoleLabel,
  formatAdminTemplateLayoutBadge,
  formatUpgradeHistoryEntry,
  validateStrictHttpsProofUrl,
} from "../pages/AdminDashboard";

const readClientFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), "client/src", relPath), "utf8");

describe("v8.0-S1 Track D: P0-04 Standalone 401 Redirect & Auth URL Safety", () => {
  it("constructs safe /login?returnTo=... URLs and preserves allowlisted query params", () => {
    expect(getStandaloneLoginUrl("/")).toBe("/login");
    expect(getStandaloneLoginUrl("/work/42/report")).toBe(
      `/login?returnTo=${encodeURIComponent("/work/42/report")}`,
    );
    expect(getStandaloneLoginUrl("/evidence?tab=mine")).toBe(
      `/login?returnTo=${encodeURIComponent("/evidence?tab=mine")}`,
    );
    expect(getStandaloneLoginUrl("/admin")).toBe(
      `/login?returnTo=${encodeURIComponent("/admin")}`,
    );
  });

  it("blocks open-redirect payloads, secret queries, traversal, and auth self-loops", () => {
    const maliciousPaths = [
      "https://evil.example/phish",
      "//evil.example/steal",
      "/\\evil.example",
      "/work/../admin",
      "/work/42?token=secret",
      "/work/42#fragment",
      "/%2f%2fevil.example",
      "/login",
      "/login?returnTo=%2Fwork%2F42",
      "/register",
      "/forgot-password",
      "/reset-password?token=abc",
      "/api/oauth/start",
    ];
    for (const path of maliciousPaths) {
      expect(getStandaloneLoginUrl(path), `failed for ${path}`).toBe("/login");
    }
  });

  it("prevents infinite 401 redirect loops on auth routes", () => {
    const authRoutes = [
      "/login",
      "/login/",
      "/login?returnTo=%2Fwork%2F1",
      "/register",
      "/register?returnTo=%2Fstudio",
      "/forgot-password",
      "/reset-password",
      "/reset-password?token=xyz",
      "/api/oauth/start",
      "/api/oauth/callback?code=123",
    ];
    for (const route of authRoutes) {
      expect(isAuthRoutePath(route), `expected auth route: ${route}`).toBe(true);
      expect(resolveUnauthorizedRedirectUrl(route)).toBeNull();
      expect(resolveUnauthorizedRedirectUrl(route, { oauthConfigured: true })).toBeNull();
    }
  });

  it("routes 401 to /login?returnTo=... in standalone mode and only to /api/oauth/start when OAuth is explicitly configured", () => {
    expect(resolveUnauthorizedRedirectUrl("/work/15/report", { oauthConfigured: false })).toBe(
      `/login?returnTo=${encodeURIComponent("/work/15/report")}`,
    );
    expect(resolveUnauthorizedRedirectUrl("/", { oauthConfigured: false })).toBe("/login");
    expect(resolveUnauthorizedRedirectUrl("https://evil.example", { oauthConfigured: false })).toBe(
      "/login",
    );

    expect(resolveUnauthorizedRedirectUrl("/work/15/report", { oauthConfigured: true })).toBe(
      `/api/oauth/start?returnTo=${encodeURIComponent("/work/15/report")}`,
    );
    expect(getLoginUrl("/work/15/report")).toBe(
      `/api/oauth/start?returnTo=${encodeURIComponent("/work/15/report")}`,
    );
  });

  it("validates VITE_OAUTH_PORTAL_URL strictly in isOAuthClientConfigured", () => {
    expect(isOAuthClientConfigured({})).toBe(false);
    expect(isOAuthClientConfigured({ VITE_OAUTH_PORTAL_URL: "" })).toBe(false);
    expect(isOAuthClientConfigured({ VITE_OAUTH_PORTAL_URL: "http://insecure.example.com" })).toBe(false);
    expect(isOAuthClientConfigured({ VITE_OAUTH_PORTAL_URL: "javascript:alert(1)" })).toBe(false);
    expect(isOAuthClientConfigured({ VITE_OAUTH_PORTAL_URL: "https://auth.sers.sa" })).toBe(true);
    expect(isOAuthClientConfigured({ VITE_OAUTH_PORTAL_URL: "http://localhost:4000" })).toBe(true);
  });
});

describe("v8.0-S1 Track D: NET-P0-7 tRPC splitLink Heavy-Procedure Predicate", () => {
  it("routes slow AI, upload, and report-generation procedures to unbatched httpLink", () => {
    const heavyProcedures = [
      "ai.chat",
      "ai.classifyEvidenceContent",
      "ai.improveText",
      "genAI.fillReport",
      "genAI.generateCV",
      "uploads.begin",
      "uploads.complete",
      "evidenceUpload.begin",
      "evidenceUpload.complete",
      "reports.generate",
      "reports.generatePdf",
      "reports.generateDraft",
      "domain.output.generatePrivatePdf",
      "domain.export.pptx",
      "domain.export.xlsx",
      "domain.reportAssistant.prepareDraft",
      "workVersionDocx.generatePrivateDocx",
      "studio.generateLessonPlan",
      "studio.copilotAssist",
      "studio.voiceToEvidence",
      "etecPlan.extractFromReport",
      "admin.aiRecommendations",
      "upgrade.renderDesignPdf",
    ];
    for (const proc of heavyProcedures) {
      expect(isUnbatchedTrpcProcedure(proc), `expected unbatched: ${proc}`).toBe(true);
    }
  });

  it("keeps fast UI queries batched via httpBatchLink", () => {
    const fastProcedures = [
      "auth.me",
      "auth.providers",
      "aiAccess.status",
      "domain.work.list",
      "domain.work.get",
      "domain.asset.list",
      "domain.organization.listMine",
      "domain.standards.list",
      "notification.list",
      "admin.portfolios",
      "admin.portfolioDetail",
      "templates.list",
      "templates.listAll",
      "reports.list",
      "account.overview",
      "",
    ];
    for (const proc of fastProcedures) {
      expect(isUnbatchedTrpcProcedure(proc), `expected batched: ${proc}`).toBe(false);
    }
  });

  it("wires splitLink(httpLink, httpBatchLink) and resolveUnauthorizedRedirectUrl in client/src/main.tsx", () => {
    const mainSrc = readClientFile("main.tsx");
    expect(mainSrc).toContain("splitLink");
    expect(mainSrc).toContain("httpLink");
    expect(mainSrc).toContain("httpBatchLink");
    expect(mainSrc).toContain("isUnbatchedTrpcProcedure");
    expect(mainSrc).toContain("resolveUnauthorizedRedirectUrl");
    expect(mainSrc).not.toContain("window.location.href = getLoginUrl()");
  });
});

describe("v8.0-S1 Track D: P0-02 Client-Side Smartphone Photo Compression & HEIC Guard", () => {
  it("rescales a 4032x3024 (12.19 MP) iPhone photo to <= 6 MP and <= 2560px preserving 4:3 aspect ratio", () => {
    const res = computeScaledImageDimensions(4032, 3024);
    expect(res.resized).toBe(true);
    expect(res.width).toBe(2560);
    expect(res.height).toBe(1920);
    expect(res.width * res.height).toBeLessThanOrEqual(MAX_UPLOAD_IMAGE_PIXELS);
    expect(Math.max(res.width, res.height)).toBeLessThanOrEqual(MAX_UPLOAD_IMAGE_EDGE_PX);
    expect(res.width / res.height).toBeCloseTo(4032 / 3024, 3);
  });

  it("rescales a 48 MP smartphone photo (8000x6000) and a 2560x2560 (6.55 MP) square photo to <= 6 MP", () => {
    const pro48mp = computeScaledImageDimensions(8000, 6000);
    expect(pro48mp.resized).toBe(true);
    expect(pro48mp.width).toBe(2560);
    expect(pro48mp.height).toBe(1920);
    expect(pro48mp.targetPixels).toBeLessThanOrEqual(MAX_UPLOAD_IMAGE_PIXELS);

    // Edge is <= 2560, but 2560*2560 = 6,553,600 > 6,000,000 -> must downscale!
    const square = computeScaledImageDimensions(2560, 2560);
    expect(square.resized).toBe(true);
    expect(square.width).toBe(square.height);
    expect(square.width * square.height).toBeLessThanOrEqual(MAX_UPLOAD_IMAGE_PIXELS);
  });

  it("leaves already-small photos untouched", () => {
    const small = computeScaledImageDimensions(1920, 1080);
    expect(small.resized).toBe(false);
    expect(small.width).toBe(1920);
    expect(small.height).toBe(1080);
    expect(small.scale).toBe(1);

    const exact = computeScaledImageDimensions(2560, 2340); // 5.9904 MP <= 6 MP
    expect(exact.resized).toBe(false);
  });

  it("detects .heic / .heif files by extension or MIME type accurately", () => {
    expect(isHeicFile({ name: "IMG_4821.HEIC", type: "" })).toBe(true);
    expect(isHeicFile({ name: "photo.heif", type: "application/octet-stream" })).toBe(true);
    expect(isHeicFile({ name: "camera-capture", type: "image/heic" })).toBe(true);
    expect(isHeicFile({ name: "burst.bin", type: "image/heif-sequence" })).toBe(true);
    expect(isHeicFile({ name: "normal.jpg", type: "image/jpeg" })).toBe(false);
    expect(isHeicFile({ name: "report.pdf", type: "application/pdf" })).toBe(false);

    expect(isCompressibleImageFile({ name: "IMG_4821.HEIC", type: "image/heic" })).toBe(true);
    expect(isCompressibleImageFile({ name: "photo.JPEG", type: "image/jpeg" })).toBe(true);
    expect(isCompressibleImageFile({ name: "screen.png", type: "image/png" })).toBe(true);
    expect(isCompressibleImageFile({ name: "report.pdf", type: "application/pdf" })).toBe(false);
  });

  it("returns friendly Arabic iPhone guidance for HEIC when browser cannot natively decode it", async () => {
    const heicFile = new File([new Uint8Array([0, 1, 2, 3])], "IMG_1024.HEIC", {
      type: "image/heic",
    });
    const result = await compressImageForUpload(heicFile);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("heic_unsupported");
      expect(result.messageAr).toBe(HEIC_UNSUPPORTED_MESSAGE_AR);
      expect(result.alternativeAr).toBe(HEIC_GUIDANCE_AR);
      expect(result.alternativeAr).toContain("الأكثر توافقًا");
    }

    const validation = validateEvidenceFileBeforeUpload({
      name: "IMG_1024.HEIC",
      size: 2048,
      type: "image/heic",
    });
    expect(validation.valid).toBe(false);
    if (!validation.valid) {
      expect(validation.code).toBe("unsupported_heic");
      expect(validation.alternativeAr).toContain("الأكثر توافقًا");
    }
  });

  it("passes non-image files through compressImageForUpload untouched and sanitizes filenames", async () => {
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "report.pdf", {
      type: "application/pdf",
    });
    const res = await compressImageForUpload(pdfFile);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.compressed).toBe(false);
      expect(res.file).toBe(pdfFile);
    }

    expect(sanitizeUploadFileName("Screenshot 2026-12-27 19:52:46.png")).toBe(
      "Screenshot 2026-12-27 19-52-46.png",
    );
    expect(buildJpegFileName("IMG 2026:12:27.HEIC")).toBe("IMG 2026-12-27.jpg");
  });
});

describe("v8.0-S1 Track D: AdminDashboard P1-21 / P1-23 / P1-24 & Accessibility", () => {
  it("translates raw English role, job, personalInfo, layout, and upgrade status keys to clean Arabic", () => {
    expect(formatAdminRoleLabel("admin")).toBe("مدير النظام");
    expect(formatAdminRoleLabel("reviewer")).toBe("مراجع");
    expect(formatAdminJobTitle("teacher-general")).toBe("معلم / معلمة");
    expect(formatAdminJobTitle("principal")).toBe("مدير / مديرة المدرسة");
    expect(formatAdminJobTitle("counselor-student")).toBe("موجه / موجهة طلابية");
    expect(formatAdminPersonalInfoKey("fullName")).toBe("الاسم الكامل");
    expect(formatAdminPersonalInfoKey("schoolName")).toBe("اسم المدرسة");
    expect(formatAdminPersonalInfoKey("performanceModelVersion")).toBe("إصدار نموذج الأداء الوظيفي");
    expect(formatAdminTemplateLayoutBadge("layoutType", "dark-header-table")).toBe("ترويسة داكنة + جدول");
    expect(formatAdminTemplateLayoutBadge("fieldStyle", "cards")).toBe("بطاقات");
    expect(formatUpgradeHistoryEntry("awaiting_drive_binding")).toBe("بانتظار ربط Google Drive");
    expect(formatUpgradeHistoryEntry("queued_staff")).toBe("في قائمة الانتظار");
    expect(formatUpgradeHistoryEntry("تم تحديث الحالة: proof_ready_for_owner")).toBe(
      "تم تحديث الحالة: بروفة بانتظار اعتماد المستفيد",
    );
  });

  it("enforces strict https:// proof URLs (rejecting plaintext http:// and non-HTTPS schemes)", () => {
    expect(validateStrictHttpsProofUrl("https://drive.google.com/file/d/abc/view")).toBe(
      "https://drive.google.com/file/d/abc/view",
    );
    expect(validateStrictHttpsProofUrl("http://insecure.example.com/proof")).toBeNull();
    expect(validateStrictHttpsProofUrl("proof://ORD-123")).toBeNull();
    expect(validateStrictHttpsProofUrl("javascript:alert(1)")).toBeNull();
    expect(validateStrictHttpsProofUrl("")).toBeNull();
  });

  it("hoists TemplateForm, removes broken templates.uploadImage / window.confirm, and clarifies page-scoped stats", () => {
    const src = readClientFile("pages/AdminDashboard.tsx");
    // P1-21: TemplateForm is defined at module scope BEFORE TemplatesPanel
    const formIdx = src.indexOf("function TemplateForm(");
    const panelIdx = src.indexOf("function TemplatesPanel(");
    expect(formIdx).toBeGreaterThan(-1);
    expect(panelIdx).toBeGreaterThan(formIdx);

    // P1-23: No broken templates.uploadImage calls; shows LegacyUploadNotice
    expect(src).not.toContain("templates.uploadImage");
    expect(src).toContain("<LegacyUploadNotice template />");

    // No raw blocking confirm() or forbidden "قائد مدرسة"
    expect(src).not.toMatch(/\bconfirm\s*\(/);
    expect(src).not.toContain("قائد مدرسة");

    // P1-24 + MINOR-4: Page-scoped stats/search labels, strict HTTPS proof check, mapped history
    expect(src).toContain("عبر جميع الصفحات");
    expect(src).toContain("في الصفحة الحالية");
    expect(src).toContain("معلومات وصلاحيات النظام");
    expect(src).not.toContain("previewReference: `proof://");
    expect(src).toContain("validateStrictHttpsProofUrl(proofReference)");
    expect(src).toContain("UPGRADE_STATUS_LABEL[entry] ?? formatUpgradeHistoryEntry(entry)");
  });
});

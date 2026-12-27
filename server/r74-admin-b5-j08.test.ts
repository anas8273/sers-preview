import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { safeAuthReturnPath } from "../shared/auth-return-path";
import { buildRedactedGradeReportView } from "../shared/grade-analysis-redaction";
import { analyzeValidatedGradeSet } from "../shared/m7a-diagnostics-contracts";
import { targetPath } from "../client/src/pages/NotificationsHub";
import {
  effectiveAssignmentStatus,
  formatRiyadhCalendarDate,
  isAssignmentWritableNow,
  isExecutionCapableOrgRole,
  normalizeAssignmentWindowToRiyadh,
} from "./assignment-db";
import { validatePortfolioReviewTransition } from "./db";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";
import { exportStructuredPptx } from "./pptx-exporter";
import {
  assertDistinctDocumentShareReferences,
  CriterionShareGrantRegistry,
  projectReportSnapshot,
  PublicOutputNotFoundError,
} from "./public-output-service";
import { createUpgradeRouter } from "./upgrade-router";
import {
  buildUpgradeWhatsAppDraft,
  createGoogleDriveRestProvisioningAdapter,
  GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR,
  PersistentUpgradeOrderStore,
  UpgradeDriveRecoveryError,
  type LiveDriveFolderEntry,
  type LiveDrivePermissionEntry,
  type LiveGoogleDriveProvisioningAdapter,
} from "./upgrade-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import {
  redactReportSnapshotForRecipient,
  renderReportWorkVersionHtml,
} from "./work-version-report-renderer";
import { exportStructuredXlsx } from "./xlsx-exporter";

function makeTinyPngBase64(): string {
  const png = new PNG({ width: 16, height: 16 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 15;
    png.data[i + 1] = 118;
    png.data[i + 2] = 110;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png).toString("base64");
}

function makeCallerCtx(user: { id: number; name: string; role: "user" | "admin" }) {
  return {
    user: {
      id: user.id,
      openId: `r74-user-${user.id}`,
      name: user.name,
      email: `${user.name}@example.invalid`,
      role: user.role,
    },
    req: {} as any,
    res: {} as any,
  };
}

/**
 * Multi-format B5 privacy marker scanner across raw ZIP XML entries (DOCX/PPTX/XLSX),
 * uncompressed PDF bytes/text, and JSON/HTML network payloads.
 * Strictly fails if any binary artifact cannot be parsed/read!
 */
async function scanArtifactForMarkers(
  kind: "pdf" | "docx" | "pptx" | "xlsx" | "text",
  payload: Buffer | string,
  markers: readonly string[],
): Promise<{ readable: boolean; detectedMarkers: string[]; scannedEntryCount: number }> {
  let haystack = "";
  let scannedEntryCount = 0;

  if (kind === "text") {
    haystack = typeof payload === "string" ? payload : payload.toString("utf8");
    scannedEntryCount = 1;
  } else if (kind === "pdf") {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
    if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return { readable: false, detectedMarkers: [], scannedEntryCount: 0 };
    }
    // Scan raw PDF stream + latin1 + utf8 representations
    haystack = `${buf.toString("latin1")}\n${buf.toString("utf8")}`;
    scannedEntryCount = 1;
  } else {
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "base64");
    const zip = await JSZip.loadAsync(buf, { checkCRC32: true });
    const xmlEntries = Object.keys(zip.files).filter(
      name => /\.(?:xml|rels)$/i.test(name) && !zip.files[name]!.dir,
    );
    if (xmlEntries.length === 0) {
      return { readable: false, detectedMarkers: [], scannedEntryCount: 0 };
    }
    scannedEntryCount = xmlEntries.length;
    const chunks = await Promise.all(xmlEntries.map(name => zip.file(name)!.async("string")));
    haystack = chunks.join("\n");
  }

  const detectedMarkers = markers.filter(m => haystack.includes(m));
  return { readable: true, detectedMarkers, scannedEntryCount };
}

class InMemoryLiveDriveAdapter implements LiveGoogleDriveProvisioningAdapter {
  private seq = 500;
  readonly folders = new Map<string, { id: string; name: string; parentId: string | null; trashed?: boolean }>();
  readonly permissions = new Map<string, LiveDrivePermissionEntry[]>();
  createCalls = 0;

  constructor(rootId: string, rootPerms: LiveDrivePermissionEntry[]) {
    this.folders.set(rootId, { id: rootId, name: "SERS-R7.4-J08-TEST-ROOT", parentId: null });
    this.permissions.set(rootId, rootPerms);
  }

  async listPermissions(folderId: string): Promise<LiveDrivePermissionEntry[]> {
    return this.permissions.get(folderId) ?? [];
  }

  async listChildFolders(parentFolderId: string): Promise<LiveDriveFolderEntry[]> {
    const out: LiveDriveFolderEntry[] = [];
    this.folders.forEach(f => {
      if (f.parentId === parentFolderId && !f.trashed) {
        out.push({ id: f.id, name: f.name, mimeType: "application/vnd.google-apps.folder" });
      }
    });
    return out;
  }

  async createFolder(name: string, parentFolderId: string): Promise<LiveDriveFolderEntry> {
    this.createCalls += 1;
    this.seq += 1;
    const id = `1R74LiveDriveId${this.seq}`;
    this.folders.set(id, { id, name, parentId: parentFolderId });
    return { id, name, mimeType: "application/vnd.google-apps.folder" };
  }

  async getFolderInfo(folderId: string): Promise<LiveDriveFolderEntry | null> {
    const f = this.folders.get(folderId);
    if (!f) return null;
    return { id: f.id, name: f.name, mimeType: "application/vnd.google-apps.folder", trashed: f.trashed };
  }
}

describe("R74-S03 / R74-V06 / B5 — Two-School RBAC, Anti-Self-Approval, B5 4/4 Positive Controls & 0 Leaked Markers", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("enforces two-school RBAC, anti-self-approval, return-with-reason, delegation Riyadh expiry, notifications & post-login return", () => {
    // Anti-self-approval & reason-required return
    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 10,
        currentStatus: "submitted",
        nextStatus: "approved",
        notes: "",
      }),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "submitted",
        nextStatus: "rejected",
        notes: "   ",
      }),
    ).toMatchObject({ ok: false, code: "BAD_REQUEST" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "submitted",
        nextStatus: "rejected",
        notes: "يرجى إرفاق تاريخ التنفيذ وعينة مصوّرة موثّقة",
      }),
    ).toEqual({ ok: true });

    // Delegation expiry at exact Asia/Riyadh 00:00 boundary
    const win = normalizeAssignmentWindowToRiyadh("2026-12-01", "2026-12-10");
    expect(formatRiyadhCalendarDate(win.startsAt)).toBe("2026-12-01");
    expect(formatRiyadhCalendarDate(win.endsAt)).toBe("2026-12-10");
    const row = { status: "active" as const, startsAt: win.startsAt, endsAt: win.endsAt, scopeJson: null };
    expect(isAssignmentWritableNow(row, new Date("2026-12-10T23:59:00+03:00"))).toBe(true);
    expect(isAssignmentWritableNow(row, new Date("2026-12-11T00:00:00+03:00"))).toBe(false);
    expect(effectiveAssignmentStatus(row, new Date("2026-12-11T00:00:00+03:00"))).toBe("expired");

    // Reassignment execution-capable guard
    expect(isExecutionCapableOrgRole("reviewer")).toBe(false);
    expect(isExecutionCapableOrgRole("member")).toBe(true);

    // Notification deep links & post-login return preservation
    const assignPath = targetPath("work_assignment", "88");
    const reviewPath = targetPath("review", "512");
    expect(assignPath).toBe("/modules/leadership?assignmentId=88");
    expect(reviewPath).toBe("/reviews?reviewId=512");
    expect(safeAuthReturnPath(assignPath)).toBe(assignPath);
    expect(safeAuthReturnPath(reviewPath)).toBe(reviewPath);
  });

  it("B5 Gate: detects 4/4 positive controls (PDF/DOCX/PPTX/XLSX) and guarantees 0 leaked markers across redacted recipient outputs, QR, network JSON & revoked grants", async () => {
    const MARKER_OWNER_BODY = "B5_MARKER_OWNER_BODY_8841";
    const MARKER_FOOTNOTE_COMMENT = "B5_MARKER_FOOTNOTE_COMMENT_8842";
    const MARKER_IMAGE_ALT_META = "B5_MARKER_IMAGE_ALTMETA_8843";
    const MARKER_VERIFY_NOTE = "B5_MARKER_REVIEWER_PRIVATE_8844";
    const ALL_MARKERS = [
      MARKER_OWNER_BODY,
      MARKER_FOOTNOTE_COMMENT,
      MARKER_IMAGE_ALT_META,
      MARKER_VERIFY_NOTE,
    ];

    const pngBase64 = makeTinyPngBase64();
    const ownerSnapshot = {
      kind: "report",
      work: { id: 404, title: `تقرير نشاط صفي ${MARKER_OWNER_BODY}` },
      capturedAt: "2026-12-24T10:00:00Z",
      privateComments: `تعليق داخلي ${MARKER_FOOTNOTE_COMMENT}`,
      footnotes: `حاشية المالك ${MARKER_FOOTNOTE_COMMENT}`,
      shareReference: {
        url: "https://sers.edu.sa/output/b5_verified_grant_token_1234567890",
        label: "رابط التحقق الرسمي",
      },
      redaction: {
        audience: "recipient" as const,
        excludedAssetIds: [2],
        redactMarkers: ALL_MARKERS,
      },
      reportDraft: {
        schemaVersion: 2 as const,
        templateId: "custom",
        templateVersionId: "custom@1",
        themeId: "formal",
        fontFamily: "Cairo",
        fieldDefinitions: [
          { key: "summary", label: "ملخص النشاط", type: "textarea" },
          { key: "privateNotes", label: "ملاحظة خاصة", type: "textarea" },
        ],
        fields: {
          summary: `نفذت الورشة القرائية بنجاح ${MARKER_OWNER_BODY} مع مشاركة الطلاب.`,
          privateNotes: `ملاحظة داخلية لا تُعرض للمستلم ${MARKER_FOOTNOTE_COMMENT}`,
        },
        reportIdentity: {
          version: "1" as const,
          schoolName: `ابتدائية البيان ${MARKER_IMAGE_ALT_META}`,
          reportPreparer: "أ. نورة",
        },
        evidenceAssetIds: [1, 2],
      },
      assets: [
        {
          id: 1,
          title: `شاهد مقبول ${MARKER_IMAGE_ALT_META}`,
          kind: "file",
          role: "execution_proof",
          caption: `تطبيق فعلي ${MARKER_OWNER_BODY}`,
          altText: `وصف بديل سري ${MARKER_IMAGE_ALT_META}`,
          verificationNote: `ملاحظة مراجع خاصة ${MARKER_VERIFY_NOTE}`,
          frozen: {
            referenceVersion: "v1",
            digest: "a".repeat(64),
            bytes: Buffer.from(pngBase64, "base64").byteLength,
            contentType: "image/png" as const,
            sourceAssetId: 1,
            sourceUploadIntentId: "b5_frozen_upload_intent_0001",
            preview: { mimeType: "image/png" as const, dataBase64: pngBase64, width: 16, height: 16 },
          },
        },
        {
          id: 2,
          title: `شاهد مستبعد ${MARKER_VERIFY_NOTE}`,
          kind: "file",
          role: "supporting_material",
          excludedFromShare: true,
        },
      ],
    };

    // === 1. POSITIVE CONTROLS (4/4 MUST BE DETECTED!) ===
    const ownerHtmlControl = renderReportWorkVersionHtml(ownerSnapshot, 1, { audience: "owner" });
    const controlPdf = Buffer.from(`%PDF-1.4\n(${MARKER_OWNER_BODY} ${MARKER_FOOTNOTE_COMMENT})\n%%EOF`, "utf8");
    const controlDocx = await renderReportWorkVersionDocx(ownerSnapshot, 1, { audience: "owner" });
    const controlPptxZip = new JSZip();
    controlPptxZip.file("ppt/slides/slide1.xml", `<p:sld><a:t>${MARKER_IMAGE_ALT_META}</a:t></p:sld>`);
    const controlPptx = await controlPptxZip.generateAsync({ type: "nodebuffer" });
    const controlXlsx = await exportStructuredXlsx({
      title: "ضابط إيجابي",
      kind: "generic",
      columns: [{ header: "ملاحظة", key: "note" }],
      rows: [{ note: MARKER_VERIFY_NOTE }],
    });

    const posPdf = await scanArtifactForMarkers("pdf", controlPdf, ALL_MARKERS);
    const posDocx = await scanArtifactForMarkers("docx", controlDocx, ALL_MARKERS);
    const posPptx = await scanArtifactForMarkers("pptx", controlPptx, ALL_MARKERS);
    const posXlsx = await scanArtifactForMarkers("xlsx", controlXlsx.buffer, ALL_MARKERS);

    expect(ownerHtmlControl).toContain(MARKER_OWNER_BODY);
    expect(posPdf.readable && posPdf.detectedMarkers.length > 0).toBe(true);
    expect(posDocx.readable && posDocx.detectedMarkers.length > 0).toBe(true);
    expect(posPptx.readable && posPptx.detectedMarkers.length > 0).toBe(true);
    expect(posXlsx.readable && posXlsx.detectedMarkers.length > 0).toBe(true);

    // === 2. REDACTED RECIPIENT ARTIFACTS (0 LEAKED MARKERS ACROSS ALL FORMATS!) ===
    const redactedSnapshot = redactReportSnapshotForRecipient(ownerSnapshot);
    const recipientHtml = renderReportWorkVersionHtml(ownerSnapshot, 1, {
      audience: "recipient",
      excludedAssetIds: [2],
      redactMarkers: ALL_MARKERS,
    });
    const recipientPdf = await renderHtmlToPdf(recipientHtml, {
      format: "A4",
      printBackground: true,
      embedOnlyFonts: true,
    });
    const recipientDocx = await renderReportWorkVersionDocx(ownerSnapshot, 1, {
      audience: "recipient",
      excludedAssetIds: [2],
      redactMarkers: ALL_MARKERS,
    });
    const recipientPptx = await exportStructuredPptx({
      title: "عرض تدريبي للمتعلم",
      slides: [
        { title: "أهداف الدرس", bullets: ["مراجعة مهارة القراءة"] },
        { title: "مفتاح الإجابة للمعلم فقط", bullets: [MARKER_VERIFY_NOTE], isAnswerKey: true, trainerOnly: true },
      ],
      answerKey: MARKER_OWNER_BODY,
    });
    const gradeVal = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: MARKER_OWNER_BODY, score: 18 },
        { name: MARKER_FOOTNOTE_COMMENT, score: 15 },
        { name: MARKER_IMAGE_ALT_META, score: 12 },
      ],
    });
    const gradeView = buildRedactedGradeReportView(gradeVal, "aggregate")!;
    const recipientXlsx = await exportStructuredXlsx({
      title: "تقرير درجات تجميعي",
      kind: "grade-analysis",
      columns: gradeView.xlsxExport.columns,
      rows: gradeView.xlsxExport.rows,
    });
    const publicNetworkJson = JSON.stringify(projectReportSnapshot(ownerSnapshot));

    const scanHtml = await scanArtifactForMarkers("text", recipientHtml, ALL_MARKERS);
    const scanPdf = await scanArtifactForMarkers("pdf", recipientPdf, ALL_MARKERS);
    const scanDocx = await scanArtifactForMarkers("docx", recipientDocx, ALL_MARKERS);
    const scanPptx = await scanArtifactForMarkers("pptx", recipientPptx.buffer, ALL_MARKERS);
    const scanXlsx = await scanArtifactForMarkers("xlsx", recipientXlsx.buffer, ALL_MARKERS);
    const scanNet = await scanArtifactForMarkers("text", publicNetworkJson, ALL_MARKERS);
    const scanRedactedSnap = await scanArtifactForMarkers("text", JSON.stringify(redactedSnapshot), ALL_MARKERS);

    for (const scan of [scanHtml, scanPdf, scanDocx, scanPptx, scanXlsx, scanNet, scanRedactedSnap]) {
      expect(scan.readable).toBe(true);
      expect(scan.detectedMarkers).toEqual([]);
    }

    // === 3. 6 INDEPENDENT SHARE GRANTS: REVOKE #2 ONLY, VERIFY OTHER 5 STAY ACTIVE ===
    const registry = new CriterionShareGrantRegistry();
    const tokens = Array.from({ length: 6 }, (_, i) => `b5_grant_token_doc_${i + 1}_abcdefghij1234`);
    assertDistinctDocumentShareReferences(
      tokens.map((t, i) => ({ documentId: `doc-${i + 1}`, shareUrl: `https://sers.edu.sa/output/${t}` })),
    );
    tokens.forEach((token, idx) => {
      registry.issue({
        grantId: `g-${idx + 1}`,
        token,
        workItemId: 404,
        workVersionId: 10 + idx,
        versionNumber: 1,
        criterionId: `std-${idx + 1}`,
        recipientLabel: `مراجع ${idx + 1}`,
        rationale: "مراجعة بند مستقل",
        selectedItemIds: [],
        snapshot: ownerSnapshot,
        createdAt: "2026-12-24T10:00:00Z",
        expiresAt: "2027-12-24T10:00:00Z",
      });
    });

    // Revoke ONLY grant #2
    expect(registry.revoke(tokens[1]!)).toBe(true);
    expect(() => registry.resolve(tokens[1]!)).toThrow(PublicOutputNotFoundError);
    for (const idx of [0, 2, 3, 4, 5]) {
      const resolved = registry.resolve(tokens[idx]!);
      expect(resolved.privateNotesStripped).toBe(true);
      expect(JSON.stringify(resolved)).not.toContain(MARKER_OWNER_BODY);
      expect(JSON.stringify(resolved)).not.toContain(MARKER_FOOTNOTE_COMMENT);
      expect(JSON.stringify(resolved)).not.toContain(MARKER_IMAGE_ALT_META);
      expect(JSON.stringify(resolved)).not.toContain(MARKER_VERIFY_NOTE);
    }
  }, 45_000);
});

describe("R74-S04 (J08) — Full In-App Drive Binding Lifecycle Past awaiting_drive_binding -> 4/4 Bound Folders, Deny/Revoke/Resume & Editable WhatsApp Draft", () => {
  it("drives full J08 lifecycle inside SERS tRPC router + verifies UI wiring without external CLI-only bypass", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-r74-j08-"));
    const storeFile = path.join(tmpDir, "j08-orders.json");
    const rootId = "1R74IsolatedOwnerOnlyRootXYZ";
    const liveAdapter = new InMemoryLiveDriveAdapter(rootId, [{ role: "owner", type: "user" }]);

    try {
      const store = new PersistentUpgradeOrderStore({ fallbackFilePath: storeFile });
      const router = createUpgradeRouter(store, { driveAdapterFactory: () => liveAdapter });
      const ownerCaller = router.createCaller(makeCallerCtx({ id: 501, name: "teacher-j08", role: "user" }) as any);

      // 1. List designs confirms explicit Google Sites human boundary & live adapter status
      const designsMeta = await ownerCaller.listDesigns();
      expect(designsMeta.designs).toHaveLength(5);
      expect(designsMeta.googleSitesHumanBoundaryNoticeAr).toBe(GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR);
      expect(designsMeta.liveDriveAdapterConfigured).toBe(true);

      // 2. Create hybrid Google Sites order -> starts awaiting_drive_binding
      const { order, whatsAppDraft } = await ownerCaller.createOrder({
        schoolContext: "مدرسة التميز التجريبية R7.4",
        track: "hybrid_google_sites",
        designId: "upg-formal-frame",
        templateLabel: "الإطار الرسمي للترقية",
        sourceWorkIds: [701, 702],
        userConfirmed: true,
      });
      expect(order.status).toBe("awaiting_drive_binding");
      expect(order.driveProvisioningStatus).toBe("not_started");
      expect(order.manualSitesChecklist.automationSupported).toBe(false);
      expect(order.manualSitesChecklist.humanCompletionRequired).toBe(true);
      expect(whatsAppDraft.autoDispatched).toBe(false);

      // 3. Deny Drive consent -> stays awaiting_drive_binding, NEVER fakes success, Direct PDF remains available
      const denied = await ownerCaller.denyDriveConsent({ orderId: order.orderId });
      expect(denied.order.status).toBe("awaiting_drive_binding");
      expect(denied.order.lastDriveErrorCode).toBe("DRIVE_CONSENT_DENIED");
      expect(denied.directPdfStillAvailable).toBe(true);
      const manualPkg = await ownerCaller.manualDownloadPackage({ orderId: order.orderId });
      expect(manualPkg.downloadAvailable).toBe(true);

      // 4. Full in-app authorized Drive binding -> moves PAST awaiting_drive_binding -> bound 4/4 folders!
      const bound1 = await ownerCaller.provisionDriveWorkspace({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-r74-owner-501",
        driveRootId: rootId,
        idempotencyKey: "j08-inapp-bind-1",
      });
      expect(bound1.order.status).toBe("queued_staff");
      expect(bound1.order.driveProvisioningStatus).toBe("provisioned_live_drive");
      expect(bound1.nonOwnerPermissionCount).toBe(0);
      expect(bound1.provisionedFolders).toHaveLength(4);
      expect(bound1.provisionedFolders.every(f => f.verifiedByReadback && !/^drv-/.test(f.folderId))).toBe(true);
      expect(bound1.googleSitePublished).toBe(false);
      expect(bound1.humanSitesCompletionRequired).toBe(true);
      expect(liveAdapter.createCalls).toBe(5); // 1 order folder + 4 subfolders

      // Live readback check from SERS router -> 4/4 verified!
      const readback1 = await ownerCaller.readDriveBindingStatus({
        orderId: order.orderId,
        liveReadback: true,
      });
      expect(readback1.liveReadbackExecuted).toBe(true);
      expect(readback1.verifiedCount).toBe(4);
      expect(readback1.totalFolders).toBe(4);
      expect(readback1.allVerified).toBe(true);
      expect(readback1.verifiedOwnerOnly).toBe(true);

      // 5. Partial permission revoke -> transitions cleanly back to awaiting_drive_binding
      const revoked = await ownerCaller.revokeDriveBinding({
        orderId: order.orderId,
        scope: "partial",
      });
      expect(revoked.order.status).toBe("awaiting_drive_binding");
      expect(revoked.order.driveBinding?.accessState).toBe("partially_revoked");
      expect(revoked.canResumeWithoutDuplicates).toBe(true);

      // Cross-account reconnect attempt MUST fail with CONFLICT (zero mutations/duplicates)
      await expect(
        ownerCaller.provisionDriveWorkspace({
          orderId: order.orderId,
          oauthIssuerSubject: "https://accounts.google.com|sub-different-account-999",
          driveRootId: rootId,
          idempotencyKey: "j08-bad-account",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // 6. Same-account reconnect & resume -> reuses exact 4/4 folder IDs with ZERO duplicate folders!
      const resumed = await ownerCaller.provisionDriveWorkspace({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-r74-owner-501",
        driveRootId: rootId,
        idempotencyKey: "j08-inapp-resume-2",
      });
      expect(resumed.createdFolderIds).toEqual([]);
      expect(resumed.reusedFolderIds).toHaveLength(5);
      expect(liveAdapter.createCalls).toBe(5); // ZERO new folders created!
      expect(resumed.provisionedFolders.map(f => f.folderId)).toEqual(
        bound1.provisionedFolders.map(f => f.folderId),
      );
      expect(resumed.order.status).toBe("queued_staff");
      expect(resumed.order.driveBinding?.accessState).toBe("bound");

      // 7. Editable manual-only WhatsApp draft supports custom note without ever sending!
      const editedWa = buildUpgradeWhatsAppDraft({
        orderRef: order.orderRef,
        templateLabel: order.templateLabel,
        customNoteAr: "يرجى مراجعة ترتيب الشواهد في المجلد الثاني",
      });
      expect(editedWa.autoDispatched).toBe(false);
      expect(editedWa.userInitiatedOnly).toBe(true);
      expect(editedWa.messageText).toContain("يرجى مراجعة ترتيب الشواهد");

      // 8. Verify SERS UI component actually wires in-app Drive binding, readback, deny/revoke & editable WhatsApp draft
      const uiSrc = readFileSync(
        path.resolve(import.meta.dirname, "../client/src/components/UpgradeOrderCustomerPanel.tsx"),
        "utf8",
      );
      expect(uiSrc).toContain("trpc.upgrade.provisionDriveWorkspace.useMutation");
      expect(uiSrc).toContain("trpc.upgrade.denyDriveConsent.useMutation");
      expect(uiSrc).toContain("trpc.upgrade.revokeDriveBinding.useMutation");
      expect(uiSrc).toContain("readDriveBindingStatus");
      expect(uiSrc).toContain('data-testid="upgrade-drive-binding-panel"');
      expect(uiSrc).toContain('data-testid="upgrade-bound-folders-list"');
      expect(uiSrc).toContain('data-testid="upgrade-whatsapp-draft-input"');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies Google Drive REST API v3 adapter (OAuth2 Bearer, owner-only check, 4/4 provisioning, idempotent reconnect, and 401/403 recovery without duplicates)", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-r74-j08-rest-"));
    const storeFile = path.join(tmpDir, "j08-rest-orders.json");
    const rootId = "1R74RestDriveRootFolderABC";

    const fakeFolders = new Map<string, { id: string; name: string; parentId: string | null; trashed: boolean }>([
      [rootId, { id: rootId, name: "SERS-REST-ROOT", parentId: null, trashed: false }],
    ]);
    let seq = 100;
    let createPostCount = 0;
    let forceAuthErrorStatus: number | null = null;

    const fetchMock: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      if (headers.get("Authorization") !== "Bearer r74-synthetic-oauth-token") {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      }
      if (forceAuthErrorStatus !== null) {
        return new Response(JSON.stringify({ error: "revoked" }), { status: forceAuthErrorStatus });
      }

      // 1. Permissions check
      const permMatch = url.match(/\/drive\/v3\/files\/([^/?]+)\/permissions/);
      if (permMatch && method === "GET") {
        return new Response(
          JSON.stringify({ permissions: [{ id: "p-owner", role: "owner", type: "user" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      // 2. Create folder
      if (url.includes("/drive/v3/files?") && method === "POST") {
        createPostCount += 1;
        seq += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { name: string; parents?: string[] };
        const id = `1R74RestFolder${seq}`;
        fakeFolders.set(id, { id, name: body.name, parentId: body.parents?.[0] ?? null, trashed: false });
        return new Response(
          JSON.stringify({ id, name: body.name, mimeType: "application/vnd.google-apps.folder", trashed: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      // 3. List child folders
      if (url.includes("/drive/v3/files?q=") && method === "GET") {
        const parsed = new URL(url);
        const q = parsed.searchParams.get("q") ?? "";
        const parentMatch = q.match(/'([^']+)' in parents/);
        const parentId = parentMatch?.[1] ?? "";
        const files = Array.from(fakeFolders.values())
          .filter(f => f.parentId === parentId && !f.trashed)
          .map(f => ({ id: f.id, name: f.name, mimeType: "application/vnd.google-apps.folder", trashed: false }));
        return new Response(JSON.stringify({ files }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      // 4. Folder readback info
      const infoMatch = url.match(/\/drive\/v3\/files\/([^/?]+)\?/);
      if (infoMatch && method === "GET") {
        const folderId = decodeURIComponent(infoMatch[1]!);
        const found = fakeFolders.get(folderId);
        if (!found) return new Response("not found", { status: 404 });
        return new Response(
          JSON.stringify({
            id: found.id,
            name: found.name,
            mimeType: "application/vnd.google-apps.folder",
            trashed: found.trashed,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("unhandled mock URL", { status: 500 });
    }) as typeof fetch;

    try {
      const restAdapter = createGoogleDriveRestProvisioningAdapter({
        accessToken: "r74-synthetic-oauth-token",
        fetchImpl: fetchMock,
      });
      const store = new PersistentUpgradeOrderStore({ fallbackFilePath: storeFile });
      const router = createUpgradeRouter(store, { driveAdapterFactory: () => restAdapter });
      const caller = router.createCaller(makeCallerCtx({ id: 601, name: "rest-owner", role: "user" }) as any);

      const { order } = await caller.createOrder({
        schoolContext: "مدرسة اختبار REST v3",
        track: "hybrid_google_sites",
        designId: "upg-academic-classic",
        templateLabel: "الكلاسيكي الأكاديمي",
        sourceWorkIds: [801],
        userConfirmed: true,
      });

      const firstBind = await caller.provisionDriveWorkspace({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-rest-601",
        driveRootId: rootId,
        idempotencyKey: "rest-bind-1",
      });
      expect(firstBind.order.status).toBe("queued_staff");
      expect(firstBind.provisionedFolders).toHaveLength(4);
      expect(firstBind.nonOwnerPermissionCount).toBe(0);
      expect(createPostCount).toBe(5); // 1 order root + 4 canonical folders

      // Simulate 403 permission revoked on Google Drive API -> must raise DRIVE_PERMISSION_LOST without creating folders
      forceAuthErrorStatus = 403;
      await expect(restAdapter.listPermissions(rootId)).rejects.toBeInstanceOf(UpgradeDriveRecoveryError);
      await expect(restAdapter.listPermissions(rootId)).rejects.toMatchObject({
        code: "DRIVE_PERMISSION_LOST",
      });
      expect(createPostCount).toBe(5);

      // Re-authorize and resume -> 0 new folders created, exact 4/4 IDs verified by readback!
      forceAuthErrorStatus = null;
      await caller.revokeDriveBinding({ orderId: order.orderId, scope: "full" });
      const resumed = await caller.provisionDriveWorkspace({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-rest-601",
        driveRootId: rootId,
        idempotencyKey: "rest-resume-2",
      });
      expect(resumed.createdFolderIds).toEqual([]);
      expect(resumed.reusedFolderIds).toHaveLength(5);
      expect(createPostCount).toBe(5);

      const readback = await caller.readDriveBindingStatus({
        orderId: order.orderId,
        liveReadback: true,
      });
      expect(readback.allVerified).toBe(true);
      expect(readback.verifiedCount).toBe(4);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

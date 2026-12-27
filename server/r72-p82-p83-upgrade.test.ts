import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeBrowser } from "./pdf-renderer";
import { createUpgradeRouter } from "./upgrade-router";
import {
  buildUpgradeWhatsAppDraft,
  PersistentUpgradeOrderStore,
  prepareUpgradeDesignPreview,
  UPGRADE_PERMITTED_DESIGNS,
  UpgradeDriveIdentityMismatchError,
  UpgradeOrderService,
} from "./upgrade-service";

function makeCallerCtx(user: { id: number; name: string; role: "user" | "admin" }) {
  return {
    user: {
      id: user.id,
      openId: `u-${user.id}`,
      name: user.name,
      email: `${user.name}@sers.local`,
      role: user.role,
    },
    req: {} as any,
    res: {} as any,
  };
}

describe("R7.2 P8.2 & P8.3 Persistent Upgrade Designs & Electronic Order Service", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("P8.2 (A33/F10): all 5 permitted designs substitute fields/QR, strip promotional links, and render real PDF", async () => {
    expect(UPGRADE_PERMITTED_DESIGNS).toHaveLength(5);
    for (const design of UPGRADE_PERMITTED_DESIGNS) {
      const preview = prepareUpgradeDesignPreview({
        designId: design.designId,
        title: "ملف ترقية رسمي https://wa.me/966500000000",
        schoolName: "مدرسة التميز الابتدائية",
        ownerName: "أ. عبدالله الحربي",
        summary: "ملخص الإنجازات المعتمدة بدون روابط ترويجية salla.sa/promo",
        qrUrl: "https://sers.edu.sa/output/upgrade_verified_token_1234567890",
      });
      expect(preview.readyForDirectPdf).toBe(true);
      expect(preview.verifiedQrUrl).toBe("https://sers.edu.sa/output/upgrade_verified_token_1234567890");
      expect(preview.previewHtml).not.toContain("wa.me");
      expect(preview.previewHtml).not.toContain("salla.sa");
      expect(preview.previewHtml).toContain("مدرسة التميز الابتدائية");
    }

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-upg-pdf-"));
    try {
      const store = new PersistentUpgradeOrderStore({
        fallbackFilePath: path.join(tmpDir, "orders.json"),
      });
      const router = createUpgradeRouter(store);
      const userCaller = router.createCaller(makeCallerCtx({ id: 11, name: "teacher1", role: "user" }) as any);
      const pdfRes = await userCaller.renderDesignPdf({
        designId: UPGRADE_PERMITTED_DESIGNS[0]!.designId,
        title: "ملف الإنجاز الرسمي",
        schoolName: "مدرسة التميز",
        ownerName: "أ. عبدالله",
        summary: "ملخص منظم للترقية.",
        qrUrl: "https://sers.edu.sa/output/upgrade_pdf_token_1234567890ab",
      });
      expect(pdfRes.mimeType).toBe("application/pdf");
      expect(Buffer.from(pdfRes.base64, "base64").subarray(0, 5).toString("ascii")).toBe("%PDF-");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 45_000);

  it("P8.3 (A34/V12/J6): orders SURVIVE server restart, enforce Drive identity lock + owner-only proof approval, and build manual-only WhatsApp draft", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-upg-persist-"));
    const storeFile = path.join(tmpDir, "upgrade-orders.json");
    try {
      // 1) File-backed UpgradeOrderService restart persistence check
      const svcBefore = new UpgradeOrderService({ storageFilePath: storeFile });
      const created = svcBefore.createOrder({
        customerId: "42",
        schoolContext: "مدرسة الاختبار المعتمد",
        track: "hybrid_google_sites",
        templateLabel: UPGRADE_PERMITTED_DESIGNS[0]!.labelAr,
        sourceWorkIds: [101, 102],
        userConfirmed: true,
      });
      expect(created.orderRef).toBe("SERS-UPG-00001");

      // Simulate full server restart with a brand new instance pointing to the same storage file!
      const svcAfterRestart = new UpgradeOrderService({ storageFilePath: storeFile });
      const reloaded = svcAfterRestart.getOrder(created.orderId);
      expect(reloaded).toBeDefined();
      expect(reloaded?.orderRef).toBe("SERS-UPG-00001");
      expect(svcAfterRestart.listOrders()).toHaveLength(1);

      // 2) Full router lifecycle across customer & admin roles with restart persistence
      const store1 = new PersistentUpgradeOrderStore({ fallbackFilePath: path.join(tmpDir, "router-orders.json") });
      const router1 = createUpgradeRouter(store1);
      const customerCaller1 = router1.createCaller(makeCallerCtx({ id: 42, name: "owner", role: "user" }) as any);
      const adminCaller1 = router1.createCaller(makeCallerCtx({ id: 99, name: "designer", role: "admin" }) as any);

      const { order, whatsAppDraft } = await customerCaller1.createOrder({
        schoolContext: "ابتدائية النور",
        track: "hybrid_google_sites",
        designId: "upg-moe-card",
        templateLabel: "البطاقة التنظيمية المدرسية",
        sourceWorkIds: [55],
        userConfirmed: true,
      });
      expect(whatsAppDraft.autoDispatched).toBe(false);
      expect(whatsAppDraft.userInitiatedOnly).toBe(true);
      expect(whatsAppDraft.messageText).toBe(`مرجع الطلب: ${order.orderRef} | القالب: البطاقة التنظيمية المدرسية`);

      // Bind Drive with original OIDC identity (iss|sub)
      const bind1 = await customerCaller1.bindDrive({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-owner-42",
        driveRootId: "root-folder-1",
        idempotencyKey: "idem-sync-001",
        folders: [{ path: "01-الشواهد", fileDigests: ["sha-a", "sha-b"] }],
      });
      expect(bind1.reconciledFolderCount).toBe(1);

      // Idempotent retry creates ZERO duplicates
      const bindReplay = await customerCaller1.bindDrive({
        orderId: order.orderId,
        oauthIssuerSubject: "https://accounts.google.com|sub-owner-42",
        driveRootId: "root-folder-1",
        idempotencyKey: "idem-sync-001",
        folders: [{ path: "01-الشواهد", fileDigests: ["sha-a", "sha-b"] }],
      });
      expect(bindReplay.idempotentReplay).toBe(true);

      // Mid-transfer reconnect with DIFFERENT Google account MUST fail!
      await expect(
        customerCaller1.bindDrive({
          orderId: order.orderId,
          oauthIssuerSubject: "https://accounts.google.com|sub-attacker-999",
          driveRootId: "root-folder-2",
          idempotencyKey: "idem-sync-002",
          folders: [{ path: "02-مرفق", fileDigests: ["sha-x"] }],
        }),
      ).rejects.toThrow(/اختلاف حساب|Google/i);

      // Simulate process restart before admin workflow!
      const store2 = new PersistentUpgradeOrderStore({ fallbackFilePath: path.join(tmpDir, "router-orders.json") });
      const router2 = createUpgradeRouter(store2);
      const customerCaller2 = router2.createCaller(makeCallerCtx({ id: 42, name: "owner", role: "user" }) as any);
      const adminCaller2 = router2.createCaller(makeCallerCtx({ id: 99, name: "designer", role: "admin" }) as any);

      const queueAfterRestart = await adminCaller2.adminListQueue();
      expect(queueAfterRestart).toHaveLength(1);
      expect(queueAfterRestart[0]?.orderId).toBe(order.orderId);

      // Admin assigns, starts manual Sites assembly, submits proof
      await adminCaller2.adminAssign({ orderId: order.orderId });
      await adminCaller2.adminStartSitesAssembly({ orderId: order.orderId });
      await adminCaller2.adminSubmitProof({
        orderId: order.orderId,
        previewReference: "https://sites.google.com/view/sers-isolated-preview-only",
      });

      // Staff CANNOT self-approve proof or deliver before owner approval!
      await expect(adminCaller2.approveProof({ orderId: order.orderId })).rejects.toThrow(/OWNER_APPROVAL_REQUIRED/);
      await expect(adminCaller2.adminDeliverAndCleanup({ orderId: order.orderId })).rejects.toThrow(/اعتماد البروفة/);

      // Owner approves proof, then admin delivers & cleans up staff access
      const approved = await customerCaller2.approveProof({ orderId: order.orderId });
      expect(approved.status).toBe("approved_by_owner");

      const closed = await adminCaller2.adminDeliverAndCleanup({ orderId: order.orderId });
      expect(closed.status).toBe("access_cleaned_up");
      expect(closed.accessCleanup.cleanedUp).toBe(true);

      // Manual personal download works with ZERO Drive dependency
      const manualPkg = await customerCaller2.manualDownloadPackage({ orderId: order.orderId });
      expect(manualPkg.downloadAvailable).toBe(true);
      expect(manualPkg.includedWorkIds).toEqual([55]);

      // Pure WhatsApp draft contract check
      const draft = buildUpgradeWhatsAppDraft({ orderRef: order.orderRef, templateLabel: order.templateLabel });
      expect(draft.autoDispatched).toBe(false);
      expect(draft.messageText).not.toContain("ابتدائية النور");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

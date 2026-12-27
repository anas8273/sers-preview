import { describe, expect, it } from "vitest";
import {
  buildUpgradeWhatsAppDraft,
  GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR,
  prepareManualPersonalDownloadPackage,
  reconcileLiveGoogleDriveOrderTree,
  UpgradeDriveIdentityMismatchError,
  UpgradeOrderService,
  UpgradePermissionError,
  UpgradeValidationError,
  type LiveDriveFolderEntry,
  type LiveDrivePermissionEntry,
  type LiveGoogleDriveProvisioningAdapter,
} from "./upgrade-service";

class FakeLiveDriveAdapter implements LiveGoogleDriveProvisioningAdapter {
  private seq = 100;
  readonly folders = new Map<string, { id: string; name: string; parentId: string | null; trashed?: boolean }>();
  readonly permissions = new Map<string, LiveDrivePermissionEntry[]>();
  createCalls = 0;

  constructor(rootId: string, rootPerms: LiveDrivePermissionEntry[]) {
    this.folders.set(rootId, { id: rootId, name: "SERS-R7.3-J6-LIVE-TEST-ISOLATED", parentId: null });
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
    const id = `1RealLiveDriveFolderId${this.seq}`;
    this.folders.set(id, { id, name, parentId: parentFolderId });
    return { id, name, mimeType: "application/vnd.google-apps.folder" };
  }

  async getFolderInfo(folderId: string): Promise<LiveDriveFolderEntry | null> {
    const f = this.folders.get(folderId);
    if (!f) return null;
    return { id: f.id, name: f.name, mimeType: "application/vnd.google-apps.folder", trashed: f.trashed };
  }
}

describe("R7.3 J6 — Google Drive Provisioning Status Separation, Owner-Only Guard & Idempotent Live Reconciliation", () => {
  const J6_FOLDERS = [
    { path: "SERS-UPG-00001/01-الملف-المعتمد", fileDigests: ["sha256:aaa111"] },
    { path: "SERS-UPG-00001/02-الشواهد-والمرفقات", fileDigests: ["sha256:bbb222"] },
    { path: "SERS-UPG-00001/03-نسخ-التصدير-PDF-DOCX", fileDigests: ["sha256:ccc333"] },
    { path: "SERS-UPG-00001/04-بروفة-المراجعة-للمالك", fileDigests: [] },
  ];

  it("explicitly separates planned_local_only DB plans from verified provisioned_live_drive folders and enforces Google Sites human boundary", () => {
    const svc = new UpgradeOrderService();
    const order = svc.createOrder({
      customerId: "teacher-r73",
      schoolContext: "مدرسة تجريبية ر7.3",
      track: "hybrid_google_sites",
      templateLabel: "الإطار الرسمي للترقية",
      sourceWorkIds: [101],
      userConfirmed: true,
    });

    expect(order.driveProvisioningStatus).toBe("not_started");
    expect(order.manualSitesChecklist.automationSupported).toBe(false);
    expect(order.manualSitesChecklist.humanCompletionRequired).toBe(true);
    expect(order.manualSitesChecklist.boundaryNoticeAr).toBe(GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR);
    expect(order.manualSitesChecklist.publishedSiteUrl).toBeNull();

    // Default local DB reconcile MUST be marked planned_local_only (never pretends to be live Drive!)
    const planned = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "teacher-r73",
      oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
      driveRootId: "drv-local-plan-root",
      idempotencyKey: "plan-1",
      folders: J6_FOLDERS,
    });
    expect(planned.provisioningMode).toBe("planned_local");
    expect(planned.order.driveProvisioningStatus).toBe("planned_local_only");
    expect(planned.order.driveBinding?.provisioningMode).toBe("planned_local");
    expect(planned.order.driveBinding?.verifiedOwnerOnly).toBe(false);
    expect(planned.order.driveTree.every(n => n.provisioningMode === "planned_local" && !n.verifiedByDriveReadback)).toBe(true);

    // Reject claiming provisioned_live_drive with synthetic drv- root or without owner-only verification
    expect(() =>
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "teacher-r73",
        oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
        driveRootId: "drv-fake-root",
        idempotencyKey: "live-bad-1",
        provisioningMode: "provisioned_live_drive",
        verifiedOwnerOnly: false,
        folders: J6_FOLDERS,
      }),
    ).toThrow(UpgradeValidationError);

    expect(() =>
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "teacher-r73",
        oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
        driveRootId: "1RealRootFolderIdXYZ",
        idempotencyKey: "live-bad-2",
        provisioningMode: "provisioned_live_drive",
        verifiedOwnerOnly: true,
        verifiedNonOwnerCount: 0,
        folders: [{ path: "SERS-UPG-00001/01-الملف-المعتمد", fileDigests: [], liveDriveFolderId: "drv-synthetic-123", verifiedByDriveReadback: true }],
      }),
    ).toThrow(UpgradeValidationError);

    // Upgrading an existing planned_local_only order to provisioned_live_drive with real verified IDs succeeds cleanly
    const upgraded = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "teacher-r73",
      oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
      driveRootId: "1RealRootFolderIdXYZ",
      idempotencyKey: "live-upgrade-ok",
      provisioningMode: "provisioned_live_drive",
      verifiedOwnerOnly: true,
      verifiedNonOwnerCount: 0,
      folders: J6_FOLDERS.map((f, idx) => ({
        ...f,
        liveDriveFolderId: `1RealLeafFolderId${idx + 1}`,
        verifiedByDriveReadback: true,
      })),
    });
    expect(upgraded.order.driveProvisioningStatus).toBe("provisioned_live_drive");
    expect(upgraded.order.driveBinding?.driveRootId).toBe("1RealRootFolderIdXYZ");
    expect(upgraded.order.driveTree.every(n => n.provisioningMode === "provisioned_live_drive" && n.verifiedByDriveReadback)).toBe(true);

    // Manual personal download works independently without live Drive
    const dl = prepareManualPersonalDownloadPackage(order);
    expect(dl.downloadAvailable).toBe(true);
    // WhatsApp draft stays strictly manual & non-dispatched
    const wa = buildUpgradeWhatsAppDraft({ orderRef: order.orderRef, templateLabel: order.templateLabel });
    expect(wa.autoDispatched).toBe(false);
    expect(wa.userInitiatedOnly).toBe(true);
    expect(wa.messageText).toContain(order.orderRef);
  });

  it("blocks Drive provisioning BEFORE creating any subfolder when root folder has non-owner permissions", async () => {
    const svc = new UpgradeOrderService();
    const order = svc.createOrder({
      customerId: "teacher-r73",
      schoolContext: "مدرسة تجريبية ر7.3",
      track: "hybrid_google_sites",
      templateLabel: "شبكة ملف الإنجاز",
      sourceWorkIds: [202],
      userConfirmed: true,
    });
    const sharedRootAdapter = new FakeLiveDriveAdapter("1SharedRoot999", [
      { role: "owner", type: "user" },
      { role: "writer", type: "user" },
    ]);

    await expect(
      reconcileLiveGoogleDriveOrderTree({
        adapter: sharedRootAdapter,
        orderStore: svc,
        orderId: order.orderId,
        actorCustomerId: "teacher-r73",
        oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
        rootFolderId: "1SharedRoot999",
        idempotencyKey: "live-shared-blocked",
        folders: J6_FOLDERS,
      }),
    ).rejects.toThrow(UpgradePermissionError);
    expect(sharedRootAdapter.createCalls).toBe(0);
  });

  it("provisions real folder hierarchy once, reuses identically on idempotent resume (0 duplicates), and blocks cross-account identity swap", async () => {
    const svc = new UpgradeOrderService();
    const order = svc.createOrder({
      customerId: "teacher-r73",
      schoolContext: "مدرسة تجريبية ر7.3",
      track: "hybrid_google_sites",
      templateLabel: "الإطار الرسمي للترقية",
      sourceWorkIds: [303],
      userConfirmed: true,
    });
    const rootId = "1IsolatedOwnerOnlyRootR73";
    const adapter = new FakeLiveDriveAdapter(rootId, [{ role: "owner", type: "user" }]);

    // Run 1: Creates order folder + 4 subfolders (5 total)
    const run1 = await reconcileLiveGoogleDriveOrderTree({
      adapter,
      orderStore: svc,
      orderId: order.orderId,
      actorCustomerId: "teacher-r73",
      oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
      rootFolderId: rootId,
      idempotencyKey: "live-run-1",
      folders: J6_FOLDERS,
    });
    expect(run1.nonOwnerPermissionCount).toBe(0);
    expect(run1.createdFolderIds.length).toBe(5);
    expect(run1.reusedFolderIds.length).toBe(0);
    expect(run1.googleSitePublished).toBe(false);
    expect(run1.humanSitesCompletionRequired).toBe(true);
    expect(run1.order.driveProvisioningStatus).toBe("provisioned_live_drive");
    expect(run1.order.driveBinding?.verifiedOwnerOnly).toBe(true);
    expect(run1.order.driveTree.every(n => n.provisioningMode === "provisioned_live_drive" && n.verifiedByDriveReadback)).toBe(true);

    // Run 2: Idempotent resume on SAME tree with new key -> ZERO new folders created, 5/5 reused!
    const run2 = await reconcileLiveGoogleDriveOrderTree({
      adapter,
      orderStore: svc,
      orderId: order.orderId,
      actorCustomerId: "teacher-r73",
      oauthIssuerSubject: "https://accounts.google.com|sub-account-b",
      rootFolderId: rootId,
      idempotencyKey: "live-run-2-resume",
      folders: J6_FOLDERS,
    });
    expect(run2.createdFolderIds.length).toBe(0);
    expect(run2.reusedFolderIds.length).toBe(5);
    expect(run2.provisionedFolders.map(f => f.folderId)).toEqual(run1.provisionedFolders.map(f => f.folderId));
    expect(adapter.createCalls).toBe(5);

    // Cross-account Account A identity swap MUST throw UpgradeDriveIdentityMismatchError with zero mutations!
    await expect(
      reconcileLiveGoogleDriveOrderTree({
        adapter,
        orderStore: svc,
        orderId: order.orderId,
        actorCustomerId: "teacher-r73",
        oauthIssuerSubject: "https://accounts.google.com|sub-account-a-different",
        rootFolderId: rootId,
        idempotencyKey: "cross-account-attempt",
        folders: J6_FOLDERS,
      }),
    ).rejects.toThrow(UpgradeDriveIdentityMismatchError);
  });
});

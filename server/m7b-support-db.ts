import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import JSZip from "jszip";
import { evaluateLabReadinessGap } from "../shared/teacher-performance-model";
import { isAssignmentWritableNow } from "./assignment-db";
import {
  assets,
  contentBlocks,
  memberships,
  organizations,
  workItems,
} from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import {
  admCorrespondence,
  inventoryItems,
  inventoryTransactions,
  schoolModuleRecords,
  shareGrants,
  surveyPolls,
  surveyResponses,
  workAssignments,
} from "../drizzle/school-modules";
import {
  assertValidCorrespondenceTransition,
  buildSurveyReportResultsText,
  buildTrainingKitDeckInput,
  buildTrainingKitSnapshot,
  canAccessCorrespondenceRecord,
  collectTrainingKitSecrets,
  computeInventoryTransition,
  computeSurveyMetrics,
  INVISIBLE_BOM_AND_BIDI_RE,
  resolveSafetyEvidenceAssetId,
  scrubSecretsFromText,
  stripAnonymousSurveyTokens,
  stripSecretKeysDeep,
  SupportConflictError,
  SupportValidationError,
  validateCorrespondenceInput,
  type AdmCorrStatus,
  type InventoryBalanceState,
  type InventoryModuleCode,
  type InventoryTxType,
  type SurveyBatchSummary,
  type TrainingKitSource,
  type TrainingKitVariant,
} from "../shared/m7b-support-contracts";
import {
  normalizeReportDraft,
  REPORT_TEMPLATE_DEFINITIONS,
  ReportDocumentValidationError,
} from "../shared/report-projection";
import { getRolePack } from "../shared/role-pack-registry";
import {
  SCHOOL_MODULE_METADATA,
  sanitizeModuleReportIdentity,
  type RoleDiscoveryItem,
} from "../shared/school-modules-contracts";
import { getDb } from "./db";
import {
  containsAnswerKeyText,
  decodeXmlEntities,
  exportStructuredPptx,
} from "./pptx-exporter";
import { registerRoleDiscoveryProvider } from "./role-discovery-service";
import {
  assertOrgAssignmentExistsInTx,
  requireActiveOrgMemberInTx,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
  type DbTransaction,
} from "./school-modules-db";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { exportStructuredXlsx } from "./xlsx-exporter";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbLike = DbInstance | DbTransaction;

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
}

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

function rethrowSupportError(error: unknown): never {
  if (error instanceof SupportConflictError) {
    throw new SchoolModuleConflictError(error.message);
  }
  if (error instanceof SupportValidationError) {
    throw new SchoolModuleValidationError(error.message);
  }
  throw error;
}

const SUPPORT_MODULE_ALLOWED_PACKS: Readonly<Record<string, readonly string[]>> = {
  "LAB-INV": ["lab-technician", "deputy-school", "deputy-school-affairs", "principal"],
  "LRC-INV": ["lrc-librarian", "deputy-school", "deputy-school-affairs", "principal"],
  "ADM-CORR": ["admin-assistant", "deputy-school", "deputy-school-affairs", "principal"],
  "SURV-POLL": [
    "deputy-student",
    "counselor-student",
    "deputy-school",
    "deputy-school-affairs",
    "principal",
    "activity-leader",
    "admin-assistant",
  ],
  "SAFE-LOG": [
    "deputy-student",
    "deputy-school",
    "deputy-school-affairs",
    "counselor-health",
    "kindergarten-teacher",
    "lab-technician",
    "principal",
    "counselor-student",
  ],
  "THOUGHT-PLAN": [
    "deputy-student",
    "counselor-student",
    "counselor-health",
    "deputy-school",
    "deputy-school-affairs",
    "principal",
    "activity-leader",
  ],
  "TRN-KIT": [
    "teacher-distinguished",
    "lrc-librarian",
    "principal",
    "deputy-academic",
    "deputy-school",
    "deputy-school-affairs",
    "activity-leader",
  ],
};

const SYNTHETIC_SUPPORT_OPEN_ID_PACKS: Readonly<Record<string, readonly string[]>> = {
  "sahl-open-u-lab": ["lab-technician"],
  "sahl-open-u-lrc": ["lrc-librarian"],
  "sahl-open-u-adm": ["admin-assistant"],
  "sahl-open-u-dep-sc": ["deputy-school"],
  "sahl-open-u-dep-st": ["deputy-student"],
  "sahl-open-u-dep-ac": ["deputy-academic"],
  "sahl-open-u-prin": ["principal"],
  "sahl-open-u-csl": ["counselor-student"],
  "sahl-open-u-hlt": ["counselor-health"],
  "sahl-open-u-kg": ["kindergarten-teacher"],
  "sahl-open-u-act": ["activity-leader"],
  "sahl-open-u-tch2": ["teacher-distinguished"],
};

async function getActorActiveRolePacksInTx(
  db: DbLike,
  actorUserId: number,
  organizationId: number,
): Promise<{
  activeRolePackIds: string[];
  syntheticRolePackIds: string[];
}> {
  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );
  const activeRolePackIds = assignments
    .filter(a => isAssignmentWritableNow(a, now))
    .map(a => a.rolePackId);

  if (activeRolePackIds.length > 0) {
    return { activeRolePackIds, syntheticRolePackIds: [] };
  }

  if (process.env.NODE_ENV === "production" || assignments.length > 0) {
    return { activeRolePackIds: [], syntheticRolePackIds: [] };
  }

  const [u] = await db
    .select({ openId: users.openId })
    .from(users)
    .where(eq(users.id, actorUserId))
    .limit(1);
  const syntheticRolePackIds = u?.openId
    ? [...(SYNTHETIC_SUPPORT_OPEN_ID_PACKS[u.openId] ?? [])]
    : [];

  return { activeRolePackIds: [], syntheticRolePackIds };
}

async function assertSupportModuleScopeInTx(
  tx: DbTransaction,
  actorUserId: number,
  organizationId: number,
  moduleCode: keyof typeof SUPPORT_MODULE_ALLOWED_PACKS,
) {
  const { org, member } = await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
  if (member.role === "owner") {
    return { org, member, activeRolePackIds: [] as string[], syntheticRolePackIds: [] as string[] };
  }

  const allowedPacks = SUPPORT_MODULE_ALLOWED_PACKS[moduleCode] ?? [];
  const { activeRolePackIds, syntheticRolePackIds } = await getActorActiveRolePacksInTx(
    tx,
    actorUserId,
    organizationId,
  );

  if (activeRolePackIds.length > 0) {
    const allowed = activeRolePackIds.some(pack => allowedPacks.includes(pack));
    if (!allowed) {
      throw new SchoolModuleAccessError(
        `تكليفك الحالي لا يخولك إدارة وحدة ${moduleCode}`,
      );
    }
    return { org, member, activeRolePackIds, syntheticRolePackIds };
  }

  if (syntheticRolePackIds.some(pack => allowedPacks.includes(pack))) {
    return { org, member, activeRolePackIds, syntheticRolePackIds };
  }

  // Generic org admin without an explicit assignment or synthetic support persona falls back to
  // deputy-student baseline (never LAB-INV, LRC-INV, ADM-CORR, or TRN-KIT).
  if (member.role === "admin" && allowedPacks.includes("deputy-student")) {
    return { org, member, activeRolePackIds, syntheticRolePackIds };
  }

  throw new SchoolModuleAccessError(
    `لا تملك صلاحية الوصول إلى وحدة ${moduleCode}`,
  );
}

async function resolveOptionalExistingUserIdInTx(
  tx: DbTransaction,
  organizationId: number,
  candidateId?: number | null,
): Promise<number | null> {
  if (candidateId == null) {
    return null;
  }
  if (!Number.isInteger(candidateId) || candidateId <= 0) {
    throw new SchoolModuleValidationError("معرف المستخدم المعين غير صالح");
  }
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, candidateId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  if (!member) {
    throw new SchoolModuleAccessError(
      "المستخدم المعين ليس عضواً نشطاً في هذه المدرسة",
    );
  }
  return member.userId;
}

async function assertOrgAssetAccessInTx(
  tx: DbTransaction,
  actorUserId: number,
  organizationId: number,
  assetId: number,
) {
  const [asset] = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
    .limit(1);
  if (!asset) {
    throw new SchoolModuleValidationError("شاهد الإثبات المحدد غير موجود");
  }
  if (asset.ownerType === "organization") {
    if (asset.ownerOrganizationId !== organizationId) {
      throw new SchoolModuleAccessError("شاهد الإثبات يتبع مدرسة أخرى");
    }
    return asset;
  }
  if (asset.ownerType === "personal") {
    if (asset.ownerUserId === actorUserId) {
      return asset;
    }
    const now = new Date();
    const [grant] = await tx
      .select({ id: shareGrants.id })
      .from(shareGrants)
      .where(
        and(
          eq(shareGrants.sourceType, "asset"),
          eq(shareGrants.sourceId, asset.id),
          eq(shareGrants.granteeType, "user"),
          eq(shareGrants.granteeUserId, actorUserId),
          isNull(shareGrants.revokedAt),
          or(isNull(shareGrants.expiresAt), gt(shareGrants.expiresAt, now)),
          or(
            isNull(shareGrants.organizationId),
            eq(shareGrants.organizationId, organizationId),
          ),
        ),
      )
      .limit(1);
    if (!grant) {
      throw new SchoolModuleAccessError("لا تملك صلاحية ربط هذا الشاهد الشخصي");
    }
    return asset;
  }
  throw new SchoolModuleAccessError("لا تملك صلاحية ربط هذا الشاهد");
}

// ===========================================================================
// 1. LAB-INV & LRC-INV — Inventory Ledger
// ===========================================================================

export async function createInventoryItemForUser(
  actorUserId: number,
  moduleCode: InventoryModuleCode,
  input: {
    organizationId: number;
    itemCode: string;
    name: string;
    unit?: string;
    itemType?: string;
    openingBalance?: number;
    maintenanceStatus?: string;
  },
) {
  const itemCode = input.itemCode.trim();
  const name = input.name.trim();
  if (!itemCode || !name) {
    throw new SchoolModuleValidationError("رمز الصنف واسمه مطلوبان");
  }
  const opening = input.openingBalance ?? 0;
  if (!Number.isInteger(opening) || opening < 0) {
    throw new SchoolModuleValidationError("الرصيد الافتتاحي يجب أن يكون عدداً صحيحاً غير سالب");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, moduleCode);

      try {
        const [inserted] = await tx.insert(inventoryItems).values({
          organizationId: input.organizationId,
          moduleCode,
          itemCode,
          name: name.slice(0, 255),
          unit: input.unit?.trim() || "قطعة",
          itemType: input.itemType?.trim() || "standard",
          openingBalance: opening,
          availableBalance: opening,
          reservedQuantity: 0,
          issuedOutQuantity: 0,
          damagedQuantity: 0,
          maintenanceStatus: input.maintenanceStatus?.trim() || "operational",
          revision: 1,
        });
        const itemId = Number(inserted.insertId);
        if (opening > 0) {
          const receipt = {
            itemId,
            organizationId: input.organizationId,
            moduleCode,
            itemCode,
            itemName: name,
            txType: "set_opening",
            quantity: opening,
            balance: opening,
            availableBalance: opening,
            openingBalance: opening,
            reservedQuantity: 0,
            issuedOutQuantity: 0,
            damagedQuantity: 0,
          };
          await tx.insert(inventoryTransactions).values({
            itemId,
            organizationId: input.organizationId,
            moduleCode,
            requestedByUserId: actorUserId,
            handledByUserId: actorUserId,
            txType: "set_opening",
            quantity: opening,
            returnedQuantity: 0,
            status: "completed",
            idempotencyKey: `init-${itemCode}-${randomUUID().slice(0, 8)}`,
            purpose: "رصيد افتتاحي",
            receiptJson: receipt,
          });
        }
        return {
          id: itemId,
          organizationId: input.organizationId,
          moduleCode,
          itemCode,
          name,
          balance: opening,
          availableBalance: opening,
          openingBalance: opening,
          reservedQuantity: 0,
          issuedOutQuantity: 0,
          damagedQuantity: 0,
        };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new SchoolModuleConflictError("رمز الصنف مسجل مسبقاً في هذا المخزون");
        }
        throw err;
      }
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

export type InventoryTxReceipt = {
  itemId: number;
  organizationId: number;
  moduleCode: InventoryModuleCode;
  itemCode: string;
  itemName: string;
  txType: InventoryTxType;
  quantity: number;
  balance: number;
  availableBalance: number;
  openingBalance: number;
  reservedQuantity: number;
  issuedOutQuantity: number;
  damagedQuantity: number;
  maintenanceStatus: string;
  idempotencyKey: string;
};

export async function recordInventoryTxForUser(
  actorUserId: number,
  moduleCode: InventoryModuleCode,
  input: {
    organizationId: number;
    itemCode: string;
    itemName?: string;
    name?: string;
    unit?: string;
    itemType?: string;
    txType: InventoryTxType;
    quantity: number;
    idempotencyKey?: string;
    purpose?: string;
    requestedByUserId?: number;
    maintenanceStatus?: string;
  },
) {
  const itemCode = input.itemCode.trim();
  if (!itemCode) {
    throw new SchoolModuleValidationError("رمز الصنف مطلوب");
  }
  const dedupeKey =
    input.idempotencyKey?.trim() || `${moduleCode}:${itemCode}:${randomUUID().slice(0, 12)}`;

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, moduleCode);

      const [existingTx] = await tx
        .select()
        .from(inventoryTransactions)
        .where(
          and(
            eq(inventoryTransactions.organizationId, input.organizationId),
            eq(inventoryTransactions.moduleCode, moduleCode),
            eq(inventoryTransactions.idempotencyKey, dedupeKey),
          ),
        )
        .limit(1);

      if (existingTx) {
        return {
          ...(existingTx.receiptJson as InventoryTxReceipt),
          txId: existingTx.id,
          deduplicated: true,
        };
      }

      let [item] = await tx
        .select()
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.organizationId, input.organizationId),
            eq(inventoryItems.moduleCode, moduleCode),
            eq(inventoryItems.itemCode, itemCode),
          ),
        )
        .limit(1)
        .for("update");

      if (!item) {
        const resolvedName =
          input.itemName?.trim() || input.name?.trim() || `صنف ${itemCode}`;
        const [insertedItem] = await tx.insert(inventoryItems).values({
          organizationId: input.organizationId,
          moduleCode,
          itemCode,
          name: resolvedName.slice(0, 255),
          unit: input.unit?.trim() || "قطعة",
          itemType: input.itemType?.trim() || "standard",
          openingBalance: 0,
          availableBalance: 0,
          reservedQuantity: 0,
          issuedOutQuantity: 0,
          damagedQuantity: 0,
          maintenanceStatus: input.maintenanceStatus?.trim() || "operational",
          revision: 1,
        });
        const [loaded] = await tx
          .select()
          .from(inventoryItems)
          .where(eq(inventoryItems.id, Number(insertedItem.insertId)))
          .limit(1)
          .for("update");
        item = loaded!;
      }

      const restockedQuantity =
        item.availableBalance +
        item.reservedQuantity +
        item.issuedOutQuantity +
        item.damagedQuantity -
        item.openingBalance;

      const currentState: InventoryBalanceState = {
        openingBalance: item.openingBalance,
        restockedQuantity: Math.max(0, restockedQuantity),
        availableBalance: item.availableBalance,
        reservedQuantity: item.reservedQuantity,
        issuedOutQuantity: item.issuedOutQuantity,
        damagedQuantity: item.damagedQuantity,
      };

      const nextState = computeInventoryTransition(
        currentState,
        input.txType,
        input.quantity,
      );

      const nextMaintenanceStatus =
        input.maintenanceStatus?.trim() ||
        (nextState.damagedQuantity > 0 && nextState.availableBalance === 0
          ? "needs_maintenance"
          : item.maintenanceStatus);

      const updated = await tx
        .update(inventoryItems)
        .set({
          openingBalance: nextState.openingBalance,
          availableBalance: nextState.availableBalance,
          reservedQuantity: nextState.reservedQuantity,
          issuedOutQuantity: nextState.issuedOutQuantity,
          damagedQuantity: nextState.damagedQuantity,
          maintenanceStatus: nextMaintenanceStatus,
          revision: item.revision + 1,
        })
        .where(
          and(
            eq(inventoryItems.id, item.id),
            eq(inventoryItems.revision, item.revision),
          ),
        );

      if (getAffectedRows(updated) !== 1) {
        throw new SchoolModuleConflictError();
      }

      const resolvedRequester = await resolveOptionalExistingUserIdInTx(
        tx,
        input.organizationId,
        input.requestedByUserId,
      );

      const receipt: InventoryTxReceipt = {
        itemId: item.id,
        organizationId: input.organizationId,
        moduleCode,
        itemCode: item.itemCode,
        itemName: item.name,
        txType: input.txType,
        quantity: input.quantity,
        balance: nextState.availableBalance,
        availableBalance: nextState.availableBalance,
        openingBalance: nextState.openingBalance,
        reservedQuantity: nextState.reservedQuantity,
        issuedOutQuantity: nextState.issuedOutQuantity,
        damagedQuantity: nextState.damagedQuantity,
        maintenanceStatus: nextMaintenanceStatus,
        idempotencyKey: dedupeKey,
      };

      try {
        const [txInserted] = await tx.insert(inventoryTransactions).values({
          itemId: item.id,
          organizationId: input.organizationId,
          moduleCode,
          requestedByUserId: resolvedRequester,
          handledByUserId: actorUserId,
          txType: input.txType,
          quantity: input.quantity,
          returnedQuantity: input.txType === "return" ? input.quantity : 0,
          status: "completed",
          idempotencyKey: dedupeKey,
          purpose: input.purpose?.trim() || null,
          receiptJson: receipt,
        });

        return {
          txId: Number(txInserted.insertId),
          deduplicated: false,
          ...receipt,
        };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          const [replay] = await tx
            .select()
            .from(inventoryTransactions)
            .where(
              and(
                eq(inventoryTransactions.organizationId, input.organizationId),
                eq(inventoryTransactions.moduleCode, moduleCode),
                eq(inventoryTransactions.idempotencyKey, dedupeKey),
              ),
            )
            .limit(1);
          if (replay) {
            return {
              ...(replay.receiptJson as InventoryTxReceipt),
              txId: replay.id,
              deduplicated: true,
            };
          }
        }
        throw err;
      }
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

export async function getInventorySummaryForUser(
  actorUserId: number,
  moduleCode: InventoryModuleCode | "ALL",
  organizationId: number,
  readinessInput?: {
    requiredGroups?: number;
    usableKitsOverride?: number;
    hasInventoryReceipt?: boolean;
    hasOperationalCheck?: boolean;
    hasContingencyPlan?: boolean;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    if (moduleCode === "ALL") {
      await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
    } else {
      await assertSupportModuleScopeInTx(tx, actorUserId, organizationId, moduleCode);
    }
  });

  const rows = await db
    .select()
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.organizationId, organizationId),
        moduleCode === "ALL" ? undefined : eq(inventoryItems.moduleCode, moduleCode),
      ),
    )
    .orderBy(desc(inventoryItems.id));

  let totalAvailableBalance = 0;
  let totalReservedQuantity = 0;
  let totalIssuedOutQuantity = 0;
  let totalDamagedQuantity = 0;
  let operationalUsableKits = 0;
  for (const r of rows) {
    totalAvailableBalance += r.availableBalance;
    totalReservedQuantity += r.reservedQuantity;
    totalIssuedOutQuantity += r.issuedOutQuantity;
    totalDamagedQuantity += r.damagedQuantity;
    if (r.maintenanceStatus === "operational" || !r.maintenanceStatus) {
      operationalUsableKits += r.availableBalance;
    }
  }

  // A57: Authoritative Lab Readiness gap evaluation (MoE Guide 2nd Ed. p.40)
  // Inventory receipt alone NEVER marks readiness sufficient when usableKits < requiredGroups.
  const labReadiness =
    moduleCode === "LAB-INV" && readinessInput?.requiredGroups !== undefined
      ? evaluateLabReadinessGap({
          requiredGroups: readinessInput.requiredGroups,
          usableKits:
            readinessInput.usableKitsOverride !== undefined
              ? readinessInput.usableKitsOverride
              : operationalUsableKits,
          hasInventoryReceipt: readinessInput.hasInventoryReceipt ?? rows.length > 0,
          hasOperationalCheck: readinessInput.hasOperationalCheck ?? false,
          hasContingencyPlan: readinessInput.hasContingencyPlan ?? false,
        })
      : null;

  return {
    organizationId,
    moduleCode,
    totalItemsCount: rows.length,
    totalAvailableBalance,
    operationalUsableKits,
    totalReservedQuantity,
    totalIssuedOutQuantity,
    totalDamagedQuantity,
    ...(labReadiness ? { labReadiness } : {}),
    items: rows.map(r => ({
      ...r,
      balance: r.availableBalance,
    })),
  };
}

export async function evaluateLabReadinessForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    requiredGroups: number;
    usableKits?: number;
    hasInventoryReceipt?: boolean;
    hasOperationalCheck?: boolean;
    hasContingencyPlan?: boolean;
  },
) {
  const summary = await getInventorySummaryForUser(actorUserId, "LAB-INV", input.organizationId, {
    requiredGroups: input.requiredGroups,
    usableKitsOverride: input.usableKits,
    hasInventoryReceipt: input.hasInventoryReceipt,
    hasOperationalCheck: input.hasOperationalCheck,
    hasContingencyPlan: input.hasContingencyPlan,
  });
  return {
    organizationId: input.organizationId,
    operationalUsableKitsFromLedger: summary.operationalUsableKits,
    readiness:
      summary.labReadiness ??
      evaluateLabReadinessGap({
        requiredGroups: input.requiredGroups,
        usableKits: input.usableKits ?? summary.operationalUsableKits,
        hasInventoryReceipt: input.hasInventoryReceipt ?? summary.totalItemsCount > 0,
        hasOperationalCheck: input.hasOperationalCheck ?? false,
        hasContingencyPlan: input.hasContingencyPlan ?? false,
      }),
  };
}

export async function loadInventoryLedgerRowsForExport(
  actorUserId: number,
  organizationId: number,
  moduleCode: InventoryModuleCode | "ALL" = "ALL",
) {
  const summary = await getInventorySummaryForUser(actorUserId, moduleCode, organizationId);
  const columns = [
    { header: "القسم", key: "moduleCode", width: 14 },
    { header: "رمز الصنف", key: "itemCode", width: 18 },
    { header: "اسم الصنف", key: "name", width: 28 },
    { header: "الوحدة", key: "unit", width: 12 },
    { header: "الرصيد الافتتاحي", key: "openingBalance", width: 16 },
    { header: "الرصيد المتاح", key: "availableBalance", width: 16 },
    { header: "المحجوز", key: "reservedQuantity", width: 14 },
    { header: "المصروف / المعار", key: "issuedOutQuantity", width: 16 },
    { header: "التالف", key: "damagedQuantity", width: 14 },
    { header: "حالة الصيانة", key: "maintenanceStatus", width: 18 },
  ];
  const rows = summary.items.map(item => ({
    moduleCode: item.moduleCode,
    itemCode: item.itemCode,
    name: item.name,
    unit: item.unit,
    openingBalance: item.openingBalance,
    availableBalance: item.availableBalance,
    reservedQuantity: item.reservedQuantity,
    issuedOutQuantity: item.issuedOutQuantity,
    damagedQuantity: item.damagedQuantity,
    maintenanceStatus: item.maintenanceStatus,
  }));
  return {
    title:
      moduleCode === "LAB-INV"
        ? "سجل جرد وعهد المختبر"
        : moduleCode === "LRC-INV"
          ? "سجل جرد وإعارة مصادر التعلم"
          : "السجل الموحد لعهد المختبر ومصادر التعلم",
    columns,
    rows,
  };
}

export async function exportInventoryXlsxForUser(
  actorUserId: number,
  moduleCode: InventoryModuleCode | "ALL",
  organizationId: number,
) {
  const loaded = await loadInventoryLedgerRowsForExport(
    actorUserId,
    organizationId,
    moduleCode,
  );
  const result = await exportStructuredXlsx({
    title: loaded.title,
    kind: "inventory-ledger",
    columns: loaded.columns,
    rows: loaded.rows,
  });
  return {
    base64: result.base64,
    sha256: result.sha256,
    filename: result.filename,
    mimeType: result.mimeType,
    sheetNames: result.sheetNames,
    rowCount: result.rowCount,
  };
}

// ===========================================================================
// 2. ADM-CORR — Administrative Correspondence
// ===========================================================================

export async function registerCorrespondenceForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    registryNumber: string;
    corrType?: string;
    subject?: string;
    counterparty?: string;
    assigneeUserId?: number;
    assignedToUserId?: number;
    dueDate?: string;
    isConfidentialLeave?: boolean;
    attachmentAssetId?: number;
    assignmentId?: number;
    notes?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    const validated = validateCorrespondenceInput({
      registryNumber: input.registryNumber,
      subject: input.subject,
    });

    return await db.transaction(async tx => {
      const { org } = await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, "ADM-CORR");
      const { schoolName, reportIdentity } = sanitizeModuleReportIdentity(
        (org.settings as Record<string, unknown> | null)?.reportIdentity,
        org.name,
      );
      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
      }
      if (input.attachmentAssetId != null) {
        await assertOrgAssetAccessInTx(
          tx,
          actorUserId,
          input.organizationId,
          input.attachmentAssetId,
        );
      }

      const rawAssigneeId = input.assigneeUserId ?? input.assignedToUserId ?? null;
      const resolvedAssigneeId = await resolveOptionalExistingUserIdInTx(
        tx,
        input.organizationId,
        rawAssigneeId,
      );

      const parsedDueDate =
        input.dueDate && !Number.isNaN(Date.parse(input.dueDate))
          ? new Date(input.dueDate)
          : null;

      try {
        const [inserted] = await tx.insert(admCorrespondence).values({
          organizationId: input.organizationId,
          creatorUserId: actorUserId,
          assignmentId: input.assignmentId ?? null,
          registryNumber: validated.registryNumber,
          corrType: input.corrType?.trim() || "incoming",
          subject: validated.subject.slice(0, 500),
          counterparty: input.counterparty?.trim() || null,
          assignedToUserId: resolvedAssigneeId,
          dueDate: parsedDueDate,
          status: "registered",
          isConfidentialLeave: Boolean(input.isConfidentialLeave),
          attachmentAssetId: input.attachmentAssetId ?? null,
          payloadJson: {
            requestedAssigneeUserId: rawAssigneeId,
            notes: input.notes?.trim() || null,
            schoolName,
            ...(reportIdentity ? { reportIdentity } : {}),
          },
          revision: 1,
        });

        const id = Number(inserted.insertId);
        return {
          id,
          organizationId: input.organizationId,
          registryNumber: validated.registryNumber,
          corrType: input.corrType?.trim() || "incoming",
          subject: validated.subject,
          status: "registered" as const,
          assignedToUserId: resolvedAssigneeId,
          isConfidentialLeave: Boolean(input.isConfidentialLeave),
          schoolName,
          reportIdentity: reportIdentity ?? null,
        };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new SchoolModuleConflictError(
            `رقم القيد (${validated.registryNumber}) مسجل مسبقاً في هذه المدرسة`,
          );
        }
        throw err;
      }
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

async function resolveCorrespondenceTargetInTx(
  tx: DbTransaction,
  actorUserId: number,
  input: {
    id?: number;
    organizationId?: number;
    registryNumber?: string;
  },
) {
  if (input.id) {
    const [row] = await tx
      .select()
      .from(admCorrespondence)
      .where(eq(admCorrespondence.id, input.id))
      .limit(1)
      .for("update");
    if (!row) {
      throw new SchoolModuleNotFoundError("المعاملة الإدارية المطلوبة غير موجودة");
    }
    return row;
  }

  const reg = input.registryNumber?.trim();
  if (!reg) {
    throw new SchoolModuleValidationError("حدد معرف المعاملة أو رقم القيد");
  }

  if (input.organizationId) {
    const [row] = await tx
      .select()
      .from(admCorrespondence)
      .where(
        and(
          eq(admCorrespondence.organizationId, input.organizationId),
          eq(admCorrespondence.registryNumber, reg),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) {
      throw new SchoolModuleNotFoundError("المعاملة الإدارية المطلوبة غير موجودة");
    }
    return row;
  }

  const candidates = await tx
    .select()
    .from(admCorrespondence)
    .where(eq(admCorrespondence.registryNumber, reg))
    .orderBy(desc(admCorrespondence.id))
    .limit(10);

  if (candidates.length === 0) {
    throw new SchoolModuleNotFoundError("المعاملة الإدارية المطلوبة غير موجودة");
  }

  const actorMemberships = await tx
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, actorUserId), eq(memberships.status, "active")));
  const orgIds = new Set(actorMemberships.map(m => m.organizationId));
  const inActorOrg = candidates.find(c => orgIds.has(c.organizationId));
  if (!inActorOrg) {
    throw new SchoolModuleAccessError("لا تملك صلاحية الاطلاع على هذه المعاملة الإدارية");
  }
  return inActorOrg;
}

async function assertCorrespondenceRowAccessInTx(
  tx: DbTransaction,
  actorUserId: number,
  row: typeof admCorrespondence.$inferSelect,
) {
  const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, row.organizationId);
  const { activeRolePackIds, syntheticRolePackIds } = await getActorActiveRolePacksInTx(
    tx,
    actorUserId,
    row.organizationId,
  );
  const allowed = canAccessCorrespondenceRecord({
    isConfidentialLeave: row.isConfidentialLeave,
    membershipRole: member.role,
    actorUserId,
    creatorUserId: row.creatorUserId,
    assignedToUserId: row.assignedToUserId,
    activeRolePackIds,
    syntheticRolePackIds,
  });
  if (!allowed) {
    throw new SchoolModuleAccessError(
      "لا تملك صلاحية الوصول إلى هذه المعاملة الإدارية",
    );
  }
  return { member, activeRolePackIds, syntheticRolePackIds };
}

export async function referCorrespondenceForUser(
  actorUserId: number,
  input: {
    id?: number;
    organizationId?: number;
    registryNumber?: string;
    assigneeUserId?: number;
    assignedToUserId?: number;
    note?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      const row = await resolveCorrespondenceTargetInTx(tx, actorUserId, input);
      await assertSupportModuleScopeInTx(tx, actorUserId, row.organizationId, "ADM-CORR");
      assertValidCorrespondenceTransition(row.status as AdmCorrStatus, "referred");

      const rawAssigneeId = input.assigneeUserId ?? input.assignedToUserId ?? null;
      const resolvedAssigneeId = await resolveOptionalExistingUserIdInTx(
        tx,
        row.organizationId,
        rawAssigneeId,
      );

      const updated = await tx
        .update(admCorrespondence)
        .set({
          status: "referred",
          assignedToUserId: resolvedAssigneeId ?? row.assignedToUserId,
          payloadJson: {
            ...(row.payloadJson ?? {}),
            referralNote: input.note?.trim() || null,
            referredByUserId: actorUserId,
          },
          revision: row.revision + 1,
        })
        .where(
          and(
            eq(admCorrespondence.id, row.id),
            eq(admCorrespondence.revision, row.revision),
          ),
        );
      if (getAffectedRows(updated) !== 1) throw new SchoolModuleConflictError();

      return {
        id: row.id,
        organizationId: row.organizationId,
        registryNumber: row.registryNumber,
        status: "referred" as const,
        assignedToUserId: resolvedAssigneeId ?? row.assignedToUserId,
      };
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

export async function acknowledgeCorrespondenceForUser(
  actorUserId: number,
  input: {
    id?: number;
    organizationId?: number;
    registryNumber?: string;
    archive?: boolean;
    note?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      const row = await resolveCorrespondenceTargetInTx(tx, actorUserId, input);
      await assertCorrespondenceRowAccessInTx(tx, actorUserId, row);

      const nextStatus: AdmCorrStatus = input.archive ? "archived" : "acknowledged";
      assertValidCorrespondenceTransition(row.status as AdmCorrStatus, nextStatus);

      const now = new Date();
      const updated = await tx
        .update(admCorrespondence)
        .set({
          status: nextStatus,
          deliveredByUserId: actorUserId,
          deliveredAt: now,
          payloadJson: {
            ...(row.payloadJson ?? {}),
            ackNote: input.note?.trim() || null,
          },
          revision: row.revision + 1,
        })
        .where(
          and(
            eq(admCorrespondence.id, row.id),
            eq(admCorrespondence.revision, row.revision),
          ),
        );
      if (getAffectedRows(updated) !== 1) throw new SchoolModuleConflictError();

      return {
        id: row.id,
        organizationId: row.organizationId,
        registryNumber: row.registryNumber,
        status: nextStatus,
        deliveredAt: now.toISOString(),
      };
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

export async function getCorrespondenceForUser(
  actorUserId: number,
  input: {
    id?: number;
    organizationId?: number;
    registryNumber?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const row = await resolveCorrespondenceTargetInTx(tx, actorUserId, input);
    const { org } = await requireActiveOrgMemberInTx(tx, actorUserId, row.organizationId);
    await assertCorrespondenceRowAccessInTx(tx, actorUserId, row);
    const { schoolName, reportIdentity } = sanitizeModuleReportIdentity(
      (org.settings as Record<string, unknown> | null)?.reportIdentity ??
        (row.payloadJson as Record<string, unknown> | null)?.reportIdentity,
      org.name,
    );
    return {
      ...row,
      schoolName,
      reportIdentity: reportIdentity ?? null,
    };
  });
}

export async function listCorrespondenceForUser(
  actorUserId: number,
  input: { organizationId: number; status?: AdmCorrStatus },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org, member } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
    const { schoolName, reportIdentity } = sanitizeModuleReportIdentity(
      (org.settings as Record<string, unknown> | null)?.reportIdentity,
      org.name,
    );
    const { activeRolePackIds, syntheticRolePackIds } = await getActorActiveRolePacksInTx(
      tx,
      actorUserId,
      input.organizationId,
    );

    const rows = await tx
      .select()
      .from(admCorrespondence)
      .where(
        and(
          eq(admCorrespondence.organizationId, input.organizationId),
          input.status ? eq(admCorrespondence.status, input.status) : undefined,
        ),
      )
      .orderBy(desc(admCorrespondence.id))
      .limit(100);

    const items = rows
      .filter(row =>
        canAccessCorrespondenceRecord({
          isConfidentialLeave: row.isConfidentialLeave,
          membershipRole: member.role,
          actorUserId,
          creatorUserId: row.creatorUserId,
          assignedToUserId: row.assignedToUserId,
          activeRolePackIds,
          syntheticRolePackIds,
        }),
      )
      .map(row => ({
        ...row,
        schoolName,
        reportIdentity: reportIdentity ?? null,
      }));

    return { items };
  });
}

// ===========================================================================
// 3. SURV-POLL — Surveys, Anonymous Stripping & Report Integration
// ===========================================================================

export async function createSurveyPollForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title: string;
    purpose?: string;
    targetAudience?: string;
    anonymous?: boolean;
    isAnonymous?: boolean;
    invitedCount?: number | null;
    questions?: Array<Record<string, unknown>>;
    linkedWorkItemId?: number | null;
  },
) {
  const title = input.title.trim();
  if (!title) {
    throw new SchoolModuleValidationError("عنوان الاستبانة مطلوب");
  }
  const isAnonymous = input.isAnonymous ?? input.anonymous ?? true;
  const invitedCount =
    typeof input.invitedCount === "number" &&
    Number.isInteger(input.invitedCount) &&
    input.invitedCount > 0
      ? input.invitedCount
      : null;

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, "SURV-POLL");

    const [inserted] = await tx.insert(surveyPolls).values({
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      linkedWorkItemId: input.linkedWorkItemId ?? null,
      title: title.slice(0, 255),
      purpose: input.purpose?.trim() || null,
      targetAudience: input.targetAudience?.trim() || null,
      isAnonymous,
      invitedCount,
      questionsJson: input.questions ?? [],
      status: "published_open",
      batchSummaryJson: null,
    });

    const id = Number(inserted.insertId);
    return {
      id,
      pollId: id,
      organizationId: input.organizationId,
      title,
      isAnonymous,
      respondentsAnonymous: isAnonymous,
      invitedCount,
      status: "published_open" as const,
    };
  });
}

export async function publishSurveyPollForUser(
  actorUserId: number,
  pollId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [poll] = await tx
      .select()
      .from(surveyPolls)
      .where(eq(surveyPolls.id, pollId))
      .limit(1)
      .for("update");
    if (!poll) throw new SchoolModuleNotFoundError("الاستبانة المطلوبة غير موجودة");
    await assertSupportModuleScopeInTx(tx, actorUserId, poll.organizationId, "SURV-POLL");

    if (poll.status === "closed_analyzed" || poll.status === "archived") {
      throw new SchoolModuleConflictError("لا يمكن نشر استبانة مغلقة أو مؤرشفة");
    }
    await tx
      .update(surveyPolls)
      .set({ status: "published_open" })
      .where(eq(surveyPolls.id, poll.id));

    return { id: poll.id, pollId: poll.id, status: "published_open" as const };
  });
}

export async function submitSurveyResponseForUser(
  actorUserId: number,
  input: {
    pollId?: number;
    surveyId?: number;
    respondentToken?: string;
    idempotencyKey?: string;
    score?: number;
    isComplete?: boolean;
    answers?: Record<string, unknown>;
    responsesCount?: number;
    satisfactionPercent?: number;
  },
) {
  const targetPollId = input.pollId ?? input.surveyId;
  if (!targetPollId) {
    throw new SchoolModuleValidationError("حدد معرف الاستبانة (pollId)");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [poll] = await tx
      .select()
      .from(surveyPolls)
      .where(eq(surveyPolls.id, targetPollId))
      .limit(1)
      .for("update");
    if (!poll) throw new SchoolModuleNotFoundError("الاستبانة المطلوبة غير موجودة");

    await requireActiveOrgMemberInTx(tx, actorUserId, poll.organizationId);

    if (poll.status === "closed_analyzed" || poll.status === "archived") {
      throw new SchoolModuleConflictError("تم إغلاق الاستبانة ولا تقبل استجابات جديدة");
    }

    // Batch aggregate submission mode
    if (
      input.responsesCount !== undefined ||
      input.satisfactionPercent !== undefined
    ) {
      await assertSupportModuleScopeInTx(
        tx,
        actorUserId,
        poll.organizationId,
        "SURV-POLL",
      );
      if (input.responsesCount === undefined) {
        throw new SchoolModuleValidationError(
          "حدد عدد الاستجابات عند إرسال الملخص الإجمالي",
        );
      }
      if (!Number.isInteger(input.responsesCount) || input.responsesCount < 0) {
        throw new SchoolModuleValidationError("عدد الاستجابات غير صالح");
      }
      const batchSummary: SurveyBatchSummary = {
        responsesCount: input.responsesCount,
        satisfactionPercent:
          typeof input.satisfactionPercent === "number"
            ? input.satisfactionPercent
            : null,
      };
      await tx
        .update(surveyPolls)
        .set({ batchSummaryJson: batchSummary })
        .where(eq(surveyPolls.id, poll.id));

      return {
        pollId: poll.id,
        responseCount: input.responsesCount,
        responsesCount: input.responsesCount,
        satisfactionPercent: batchSummary.satisfactionPercent ?? null,
      };
    }

    // Individual response mode
    const rawToken =
      input.respondentToken?.trim() ||
      input.idempotencyKey?.trim() ||
      `anon-${actorUserId}-${randomUUID().slice(0, 12)}`;
    const respondentHash = createHash("sha256")
      .update(`${poll.id}:${rawToken}`)
      .digest("hex");
    const idempKey = input.idempotencyKey?.trim() || respondentHash;

    const cleanAnswers = stripAnonymousSurveyTokens(
      input.answers ?? {},
      poll.isAnonymous,
    );

    try {
      const [inserted] = await tx.insert(surveyResponses).values({
        pollId: poll.id,
        organizationId: poll.organizationId,
        respondentHash,
        idempotencyKey: idempKey,
        score: typeof input.score === "number" ? Math.round(input.score) : null,
        isComplete: input.isComplete ?? true,
        isDuplicate: false,
        answersJson: cleanAnswers,
      });

      const allResponses = await tx
        .select({
          score: surveyResponses.score,
          isComplete: surveyResponses.isComplete,
          isDuplicate: surveyResponses.isDuplicate,
        })
        .from(surveyResponses)
        .where(eq(surveyResponses.pollId, poll.id));

      const metrics = computeSurveyMetrics({
        invitedCount: poll.invitedCount,
        responses: allResponses,
        batchSummary: poll.batchSummaryJson as SurveyBatchSummary | null,
      });

      return {
        id: Number(inserted.insertId),
        pollId: poll.id,
        accepted: true,
        responseCount: metrics.validResponseCount,
        validResponseCount: metrics.validResponseCount,
      };
    } catch (err) {
      if (isMysqlDuplicateError(err)) {
        throw new SchoolModuleConflictError(
          "تم تسجيل استجابة مسبقة لهذا المستجيب في هذه الاستبانة",
        );
      }
      throw err;
    }
  });
}

export async function closeSurveyPollForUser(
  actorUserId: number,
  input: { pollId?: number; surveyId?: number; id?: number },
) {
  const targetPollId = input.pollId ?? input.surveyId ?? input.id;
  if (!targetPollId) {
    throw new SchoolModuleValidationError("حدد معرف الاستبانة");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [poll] = await tx
      .select()
      .from(surveyPolls)
      .where(eq(surveyPolls.id, targetPollId))
      .limit(1)
      .for("update");
    if (!poll) throw new SchoolModuleNotFoundError("الاستبانة المطلوبة غير موجودة");

    await assertSupportModuleScopeInTx(tx, actorUserId, poll.organizationId, "SURV-POLL");

    const rows = await tx
      .select()
      .from(surveyResponses)
      .where(eq(surveyResponses.pollId, poll.id));

    if (poll.isAnonymous) {
      for (const r of rows) {
        const stripped = stripAnonymousSurveyTokens(r.answersJson, true);
        if (JSON.stringify(stripped) !== JSON.stringify(r.answersJson)) {
          await tx
            .update(surveyResponses)
            .set({ answersJson: stripped })
            .where(eq(surveyResponses.id, r.id));
        }
      }
    }

    await tx
      .update(surveyPolls)
      .set({ status: "closed_analyzed" })
      .where(eq(surveyPolls.id, poll.id));

    const metrics = computeSurveyMetrics({
      invitedCount: poll.invitedCount,
      responses: rows,
      batchSummary: poll.batchSummaryJson as SurveyBatchSummary | null,
    });

    return {
      id: poll.id,
      pollId: poll.id,
      organizationId: poll.organizationId,
      title: poll.title,
      status: "closed_analyzed" as const,
      invitedCount: poll.invitedCount,
      validResponseCount: metrics.validResponseCount,
      responseRatePercent: metrics.responseRatePercent,
      responseRateLabel: metrics.responseRateLabel,
      satisfactionPercent: metrics.satisfactionPercent,
      respondentsAnonymous: poll.isAnonymous,
    };
  });
}

export async function linkSurveyPollToReportForUser(
  actorUserId: number,
  input: { surveyId?: number; pollId?: number; workItemId: number },
) {
  const targetPollId = input.pollId ?? input.surveyId;
  if (!targetPollId) {
    throw new SchoolModuleValidationError("حدد معرف الاستبانة");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [poll] = await tx
      .select()
      .from(surveyPolls)
      .where(eq(surveyPolls.id, targetPollId))
      .limit(1)
      .for("update");
    if (!poll) throw new SchoolModuleNotFoundError("الاستبانة المطلوبة غير موجودة");

    await assertSupportModuleScopeInTx(tx, actorUserId, poll.organizationId, "SURV-POLL");

    const [work] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, input.workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!work) throw new SchoolModuleNotFoundError("التقرير المستهدف غير موجود");
    if (work.type !== "report") {
      throw new SchoolModuleValidationError("الربط متاح لأعمال التقارير فقط");
    }
    if (
      work.ownerType === "organization" &&
      work.ownerOrganizationId !== poll.organizationId
    ) {
      throw new SchoolModuleAccessError("التقرير يتبع مدرسة أخرى");
    }
    if (work.ownerType === "personal" && work.ownerUserId !== actorUserId) {
      throw new SchoolModuleAccessError("لا تملك صلاحية تعديل هذا التقرير");
    }
    if (work.status === "archived") {
      throw new SupportConflictError("لا يمكن تعديل تقرير مؤرشف");
    }

    const responses = await tx
      .select({
        score: surveyResponses.score,
        isComplete: surveyResponses.isComplete,
        isDuplicate: surveyResponses.isDuplicate,
      })
      .from(surveyResponses)
      .where(eq(surveyResponses.pollId, poll.id));

    const metrics = computeSurveyMetrics({
      invitedCount: poll.invitedCount,
      responses,
      batchSummary: poll.batchSummaryJson as SurveyBatchSummary | null,
    });

    const resultsNote = buildSurveyReportResultsText({
      title: poll.title,
      validResponseCount: metrics.validResponseCount,
      invitedCount: poll.invitedCount,
      satisfactionPercent: metrics.satisfactionPercent,
      responseRatePercent: metrics.responseRatePercent,
    });

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(
        and(
          eq(contentBlocks.workItemId, work.id),
          eq(contentBlocks.blockType, "report_document"),
        ),
      )
      .limit(1)
      .for("update");

    let currentDraft;
    try {
      const initialDraftInput = block
        ? block.data
        : {
            schemaVersion: 2,
            templateId: "custom",
            templateVersionId: "custom@1",
            themeId: "classic",
            fontFamily: "Cairo",
            fields: {},
            evidenceAssetIds: [],
            fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS.custom.fields.map(f => ({
              key: f.key,
              label: f.label,
              type: f.type,
              ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
              ...(f.options !== undefined ? { options: [...f.options] } : {}),
              ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
              ...(f.rows !== undefined ? { rows: f.rows } : {}),
            })),
          };
      currentDraft = normalizeReportDraft(initialDraftInput);
    } catch (err) {
      if (err instanceof ReportDocumentValidationError) {
        throw new SchoolModuleValidationError(err.message);
      }
      throw err;
    }

    // Strictly target existing fieldDefinitions key ("results", fallback "summary", fallback first non-impact text/textarea)
    // and NEVER mutate fields.impact or inject unknown field keys.
    const allowedKeys = new Set(currentDraft.fieldDefinitions.map(d => d.key));
    const targetFieldKey = allowedKeys.has("results")
      ? "results"
      : allowedKeys.has("summary")
        ? "summary"
        : currentDraft.fieldDefinitions.find(
            d => d.key !== "impact" && (d.type === "text" || d.type === "textarea"),
          )?.key;

    if (!targetFieldKey) {
      throw new SchoolModuleValidationError(
        "لا يحتوي نموذج التقرير المستهدف على حقل نصي صالح لربط نتائج الاستبانة دون المساس بحقل الأثر",
      );
    }

    const targetFieldDef = currentDraft.fieldDefinitions.find(
      d => d.key === targetFieldKey,
    );
    const existingVal = currentDraft.fields[targetFieldKey];
    const existingText = typeof existingVal === "string" ? existingVal.trim() : "";
    const rawMergedText = existingText
      ? existingText.includes(resultsNote)
        ? existingText
        : `${existingText}\n${resultsNote}`
      : resultsNote;
    const mergedText =
      targetFieldDef?.maxLength && rawMergedText.length > targetFieldDef.maxLength
        ? rawMergedText.slice(0, targetFieldDef.maxLength)
        : rawMergedText;

    const currentDataObj =
      block?.data && typeof block.data === "object"
        ? (block.data as Record<string, unknown>)
        : {};
    const prevRevision =
      typeof currentDataObj.revision === "number" ? currentDataObj.revision : 0;

    const nextDraft = {
      ...currentDraft,
      ...(typeof currentDataObj.templateVersionId === "string"
        ? { templateVersionId: currentDataObj.templateVersionId }
        : {}),
      fields: {
        ...currentDraft.fields,
        [targetFieldKey]: mergedText,
      },
      revision: prevRevision + 1,
      updatedAt: new Date().toISOString(),
    };

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: nextDraft, updatedAt: new Date() })
        .where(eq(contentBlocks.id, block.id));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: work.id,
        blockType: "report_document",
        sortOrder: 0,
        data: nextDraft,
      });
    }

    await tx
      .update(surveyPolls)
      .set({ linkedWorkItemId: work.id })
      .where(eq(surveyPolls.id, poll.id));

    return {
      pollId: poll.id,
      workItemId: work.id,
      linkedField: targetFieldKey,
      validResponseCount: metrics.validResponseCount,
      satisfactionPercent: metrics.satisfactionPercent,
      responseRatePercent: metrics.responseRatePercent,
    };
  });
}

export async function getSurveyPollResultsForUser(
  actorUserId: number,
  pollId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [poll] = await tx
      .select()
      .from(surveyPolls)
      .where(eq(surveyPolls.id, pollId))
      .limit(1);
    if (!poll) throw new SchoolModuleNotFoundError("الاستبانة المطلوبة غير موجودة");
    await requireActiveOrgMemberInTx(tx, actorUserId, poll.organizationId);

    const rows = await tx
      .select({
        score: surveyResponses.score,
        isComplete: surveyResponses.isComplete,
        isDuplicate: surveyResponses.isDuplicate,
      })
      .from(surveyResponses)
      .where(eq(surveyResponses.pollId, poll.id));

    const metrics = computeSurveyMetrics({
      invitedCount: poll.invitedCount,
      responses: rows,
      batchSummary: poll.batchSummaryJson as SurveyBatchSummary | null,
    });

    return {
      id: poll.id,
      pollId: poll.id,
      organizationId: poll.organizationId,
      title: poll.title,
      status: poll.status,
      isAnonymous: poll.isAnonymous,
      respondentsAnonymous: poll.isAnonymous,
      invitedCount: poll.invitedCount,
      validResponseCount: metrics.validResponseCount,
      responseRatePercent: metrics.responseRatePercent,
      responseRateLabel: metrics.responseRateLabel,
      satisfactionPercent: metrics.satisfactionPercent,
      linkedWorkItemId: poll.linkedWorkItemId,
    };
  });
}

export async function exportSurveySummaryForUser(
  actorUserId: number,
  pollId: number,
) {
  const summary = await getSurveyPollResultsForUser(actorUserId, pollId);
  const snapshot = {
    schemaVersion: 1 as const,
    kind: "module_record" as const,
    moduleCode: "SURV-POLL",
    moduleTitleAr: "ملخص نتائج الاستبانة المدرسية",
    work: {
      id: summary.id,
      title: summary.title,
      ownerType: "organization" as const,
      ownerOrganizationId: summary.organizationId,
    },
    denominatorSummary: {
      label: "معدل الاستجابة",
      numerator: summary.validResponseCount,
      denominator: summary.invitedCount ?? 0,
      badge: summary.invitedCount
        ? `${summary.validResponseCount}/${summary.invitedCount}`
        : `${summary.validResponseCount}`,
      percent: summary.responseRatePercent,
    },
    sections: [
      {
        title: "المؤشرات التحليلية",
        items: [
          `عدد الاستجابات المعتمدة: ${summary.validResponseCount}`,
          `نسبة الاستجابة: ${summary.responseRateLabel}`,
          `نسبة الرضا: ${summary.satisfactionPercent !== null ? `${summary.satisfactionPercent}%` : "غير متوفرة"}`,
          `سرية المستجيبين: ${summary.respondentsAnonymous ? "مجهول الهوية (مجرّد من المعرفات)" : "محدد"}`,
        ],
      },
    ],
    capturedAt: new Date().toISOString(),
  };

  const buf = await renderReportWorkVersionDocx(snapshot, 1);
  return {
    pollId: summary.pollId,
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    filename: `survey-${summary.pollId}.docx`,
    base64: buf.toString("base64"),
    sha256: createHash("sha256").update(buf).digest("hex"),
  };
}

// ===========================================================================
// 4. SAFE-LOG & THOUGHT-PLAN — Safety Logs & Guidance Awareness Plans
// ===========================================================================

export async function createSafetyLogForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title?: string;
    finding?: string;
    hazardNote?: string;
    extinguishersReady?: string;
    severity?: string;
    assigneeUserId?: number;
    assignmentId?: number;
    notes?: string;
  },
) {
  const resolvedTitle =
    input.title?.trim() ||
    input.finding?.trim() ||
    input.hazardNote?.trim() ||
    "ملاحظة أمن وسلامة";

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, "SAFE-LOG");
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
    }

    const resolvedAssigneeId = await resolveOptionalExistingUserIdInTx(
      tx,
      input.organizationId,
      input.assigneeUserId,
    );

    const payload = {
      finding: input.finding?.trim() || resolvedTitle,
      hazardNote: input.hazardNote?.trim() || null,
      extinguishersReady: input.extinguishersReady?.trim() || null,
      severity: input.severity?.trim() || "medium",
      requestedAssigneeUserId: input.assigneeUserId ?? null,
      notes: input.notes?.trim() || null,
      proofAssetId: null as number | null,
      evidenceAssetId: null as number | null,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "SAFE-LOG",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assigneeUserId: resolvedAssigneeId,
      assignmentId: input.assignmentId ?? null,
      title: resolvedTitle.slice(0, 255),
      status: "open",
      revision: 1,
      payloadJson: payload,
    });

    const id = Number(inserted.insertId);
    return {
      id,
      organizationId: input.organizationId,
      moduleCode: "SAFE-LOG" as const,
      title: resolvedTitle,
      status: "open" as const,
      ...payload,
    };
  });
}

export async function assignSafetyHazardForUser(
  actorUserId: number,
  input: {
    id: number;
    assigneeUserId: number;
    severity?: string;
    notes?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("سجل السلامة المطلوب غير موجود");
    }

    await assertSupportModuleScopeInTx(tx, actorUserId, current.organizationId, "SAFE-LOG");
    if (current.status === "closed") {
      throw new SchoolModuleConflictError("لا يمكن إعادة إسناد ملاحظة سلامة مغلقة");
    }
    const resolvedAssigneeId = await resolveOptionalExistingUserIdInTx(
      tx,
      current.organizationId,
      input.assigneeUserId,
    );

    const payload = {
      ...((current.payloadJson as Record<string, unknown>) ?? {}),
      requestedAssigneeUserId: input.assigneeUserId,
      ...(input.severity ? { severity: input.severity.trim() } : {}),
      ...(input.notes ? { notes: input.notes.trim() } : {}),
    };

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        assigneeUserId: resolvedAssigneeId,
        payloadJson: payload,
        revision: current.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    if (getAffectedRows(updated) !== 1) throw new SchoolModuleConflictError();

    return {
      id: current.id,
      organizationId: current.organizationId,
      assigneeUserId: resolvedAssigneeId,
      status: current.status,
    };
  });
}

export async function closeSafetyLogForUser(
  actorUserId: number,
  input: {
    id: number;
    proofAssetId?: number | null;
    evidenceAssetId?: number | null;
    resolutionNote?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    const requestedAssetId = resolveSafetyEvidenceAssetId({
      proofAssetId: input.proofAssetId,
      evidenceAssetId: input.evidenceAssetId,
    });

    return await db.transaction(async tx => {
      const [current] = await tx
        .select()
        .from(schoolModuleRecords)
        .where(
          and(
            eq(schoolModuleRecords.id, input.id),
            eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
            isNull(schoolModuleRecords.deletedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!current || !current.organizationId) {
        throw new SchoolModuleNotFoundError("سجل السلامة المطلوب غير موجود");
      }

      await assertSupportModuleScopeInTx(tx, actorUserId, current.organizationId, "SAFE-LOG");
      if (current.status === "closed") {
        throw new SchoolModuleConflictError("تم إغلاق ملاحظة السلامة مسبقاً بشاهد إثبات موثق");
      }

      const asset = await assertOrgAssetAccessInTx(
        tx,
        actorUserId,
        current.organizationId,
        requestedAssetId,
      );

      const nextPayload = {
        ...((current.payloadJson as Record<string, unknown>) ?? {}),
        proofAssetId: asset.id,
        evidenceAssetId: asset.id,
        resolutionNote: input.resolutionNote?.trim() || "تم إغلاق الملاحظة بشاهد إثبات موثق",
        closedByUserId: actorUserId,
        closedAt: new Date().toISOString(),
      };

      const updated = await tx
        .update(schoolModuleRecords)
        .set({
          status: "closed",
          payloadJson: nextPayload,
          revision: current.revision + 1,
        })
        .where(
          and(
            eq(schoolModuleRecords.id, current.id),
            eq(schoolModuleRecords.revision, current.revision),
          ),
        );
      if (getAffectedRows(updated) !== 1) throw new SchoolModuleConflictError();

      return {
        id: current.id,
        organizationId: current.organizationId,
        status: "closed" as const,
        proofAssetId: asset.id,
        evidenceAssetId: asset.id,
      };
    });
  } catch (err) {
    rethrowSupportError(err);
  }
}

export async function getSafetyLogForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [row] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, id),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1);
    if (!row || !row.organizationId) {
      throw new SchoolModuleNotFoundError("سجل السلامة المطلوب غير موجود");
    }
    await assertSupportModuleScopeInTx(tx, actorUserId, row.organizationId, "SAFE-LOG");
    return row;
  });
}

export async function listSafetyLogsForUser(actorUserId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertSupportModuleScopeInTx(tx, actorUserId, organizationId, "SAFE-LOG");
    const items = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, organizationId),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .limit(100);
    return { items };
  });
}

export async function getSafetyReadinessForUser(
  actorUserId: number,
  organizationId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
    const rows = await tx
      .select({ status: schoolModuleRecords.status })
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, organizationId),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      );
    const totalCount = rows.length;
    const closedCount = rows.filter(
      r => r.status === "closed" || r.status === "resolved" || r.status === "completed",
    ).length;
    const openCount = totalCount - closedCount;
    return {
      organizationId,
      openCount,
      closedCount,
      totalCount,
      statusLabel:
        totalCount === 0
          ? "لا توجد ملاحظات سلامة مفتوحة"
          : openCount > 0
            ? `${openCount} حالة سلامة قيد المتابعة من أصل ${totalCount}`
            : `مكتملة (${closedCount}/${totalCount})`,
    };
  });
}

export async function createThoughtPlanForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title: string;
    targetAudience?: string;
    objectives?: string[];
    assignmentId?: number;
    notes?: string;
  },
) {
  const title = input.title.trim();
  if (!title) {
    throw new SchoolModuleValidationError("عنوان خطة التوعية الفكرية مطلوب");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertSupportModuleScopeInTx(tx, actorUserId, input.organizationId, "THOUGHT-PLAN");
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
    }

    const payload = {
      targetAudience: input.targetAudience?.trim() || "طلاب ومنسوبو المدرسة",
      objectives: input.objectives ?? [],
      notes: input.notes?.trim() || null,
      executions: [] as Array<Record<string, unknown>>,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "THOUGHT-PLAN",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assignmentId: input.assignmentId ?? null,
      title: title.slice(0, 255),
      status: "planned",
      revision: 1,
      payloadJson: payload,
    });

    const id = Number(inserted.insertId);
    return {
      id,
      organizationId: input.organizationId,
      moduleCode: "THOUGHT-PLAN" as const,
      title,
      status: "planned" as const,
      targetAudience: payload.targetAudience,
    };
  });
}

export async function logThoughtPlanExecutionForUser(
  actorUserId: number,
  input: {
    id: number;
    summary: string;
    participantsCount?: number;
    assetId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "THOUGHT-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التوعية الفكرية غير موجودة");
    }

    await assertSupportModuleScopeInTx(tx, actorUserId, current.organizationId, "THOUGHT-PLAN");
    if (input.assetId != null) {
      await assertOrgAssetAccessInTx(tx, actorUserId, current.organizationId, input.assetId);
    }

    const currPayload = (current.payloadJson as Record<string, unknown>) ?? {};
    const prevExecs = Array.isArray(currPayload.executions)
      ? (currPayload.executions as Array<Record<string, unknown>>)
      : [];
    const nextExecs = [
      ...prevExecs,
      {
        summary: input.summary.trim(),
        participantsCount: input.participantsCount ?? null,
        assetId: input.assetId ?? null,
        loggedByUserId: actorUserId,
        loggedAt: new Date().toISOString(),
      },
    ];

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        status: "executed",
        payloadJson: { ...currPayload, executions: nextExecs },
        revision: current.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    if (getAffectedRows(updated) !== 1) throw new SchoolModuleConflictError();

    return {
      id: current.id,
      organizationId: current.organizationId,
      status: "executed" as const,
      executionsCount: nextExecs.length,
    };
  });
}

export async function getThoughtPlanForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [row] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, id),
          eq(schoolModuleRecords.moduleCode, "THOUGHT-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1);
    if (!row || !row.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التوعية الفكرية غير موجودة");
    }
    await assertSupportModuleScopeInTx(tx, actorUserId, row.organizationId, "THOUGHT-PLAN");
    return row;
  });
}

export async function listThoughtPlansForUser(
  actorUserId: number,
  organizationId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertSupportModuleScopeInTx(tx, actorUserId, organizationId, "THOUGHT-PLAN");
    const items = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, organizationId),
          eq(schoolModuleRecords.moduleCode, "THOUGHT-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .limit(100);
    return { items };
  });
}

// ===========================================================================
// 5. TRN-KIT — Training Kits (3 Variants, Single Source, Secret Stripping)
// ===========================================================================

export async function createTrainingKitForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title: string;
    sessions?: number;
    activities?: number;
    objectives?: string[];
    targetAudience?: string;
    trainerAnswerKey?: string;
    answerKeys?: string[];
    schoolName?: string;
    presenter?: string;
    assignmentId?: number;
  },
) {
  const title = input.title.trim();
  if (!title) {
    throw new SchoolModuleValidationError("عنوان الحقيبة التدريبية مطلوب");
  }
  const sessions = Math.max(1, input.sessions ?? 3);
  const activities = Math.max(1, input.activities ?? 4);

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org } = await assertSupportModuleScopeInTx(
      tx,
      actorUserId,
      input.organizationId,
      "TRN-KIT",
    );
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
    }

    const payload = {
      sessions,
      activities,
      objectives: (input.objectives ?? []).map(o => o.trim()).filter(Boolean),
      targetAudience: input.targetAudience?.trim() || "منسوبو المدرسة",
      trainerAnswerKey: input.trainerAnswerKey?.trim() || null,
      answerKeys: (input.answerKeys ?? []).map(k => k.trim()).filter(Boolean),
      schoolName: input.schoolName?.trim() || org.name,
      presenter: input.presenter?.trim() || null,
      prgReportExecuted: false,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "TRN-KIT",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assignmentId: input.assignmentId ?? null,
      title: title.slice(0, 255),
      status: "ready",
      revision: 1,
      payloadJson: payload,
    });

    const id = Number(inserted.insertId);
    return {
      id,
      kitId: id,
      organizationId: input.organizationId,
      moduleCode: "TRN-KIT" as const,
      title,
      sessions,
      activities,
      prgReportExecuted: false as const,
      status: "ready" as const,
    };
  });
}

async function loadTrainingKitSourceForUser(
  actorUserId: number,
  kitId: number,
  options?: { requireTrainerScope?: boolean },
): Promise<{
  record: typeof schoolModuleRecords.$inferSelect;
  source: TrainingKitSource;
}> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, kitId),
          eq(schoolModuleRecords.moduleCode, "TRN-KIT"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1);
    if (!record || !record.organizationId) {
      throw new SchoolModuleNotFoundError("الحقيبة التدريبية المطلوبة غير موجودة");
    }

    const { org } = await requireActiveOrgMemberInTx(tx, actorUserId, record.organizationId);
    if (options?.requireTrainerScope && record.creatorUserId !== actorUserId) {
      await assertSupportModuleScopeInTx(tx, actorUserId, record.organizationId, "TRN-KIT");
    }
    const payload = (record.payloadJson as Record<string, unknown>) ?? {};
    const source: TrainingKitSource = {
      id: record.id,
      organizationId: record.organizationId,
      title: record.title,
      sessions: typeof payload.sessions === "number" ? payload.sessions : 3,
      activities: typeof payload.activities === "number" ? payload.activities : 4,
      objectives: Array.isArray(payload.objectives)
        ? payload.objectives.map(String)
        : undefined,
      targetAudience:
        typeof payload.targetAudience === "string"
          ? payload.targetAudience
          : undefined,
      trainerAnswerKey:
        typeof payload.trainerAnswerKey === "string"
          ? payload.trainerAnswerKey
          : null,
      answerKeys: Array.isArray(payload.answerKeys)
        ? payload.answerKeys.map(String)
        : undefined,
      schoolName:
        typeof payload.schoolName === "string" ? payload.schoolName : org.name,
      presenter:
        typeof payload.presenter === "string" ? payload.presenter : undefined,
    };

    return { record, source };
  });
}

async function assertDocxOmitsSecrets(
  buf: Buffer,
  secrets: readonly string[],
): Promise<void> {
  const zip = await JSZip.loadAsync(buf, { checkCRC32: true });
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) {
    throw new SchoolModuleValidationError("ملف DOCX الناتج غير مكتمل");
  }
  const plainText = decodeXmlEntities(docXml.replace(/<[^>]+>/g, " "));
  const compactText = decodeXmlEntities(docXml.replace(/<[^>]+>/g, ""));
  const normalizedPlain = plainText.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
  const normalizedCompact = compactText.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
  if (containsAnswerKeyText(plainText) || containsAnswerKeyText(normalizedPlain)) {
    throw new SchoolModuleValidationError("تضمنت نسخة المتدرب نصاً لمفتاح إجابة");
  }
  for (const s of secrets) {
    const normSecret = s.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
    if (
      normSecret &&
      (normalizedPlain.includes(normSecret) || normalizedCompact.includes(normSecret))
    ) {
      throw new SchoolModuleValidationError(
        "تضمنت نسخة المتدرب مفتاح إجابة خاص بالمدرب",
      );
    }
  }
}

async function assertPptxOmitsSecrets(
  buf: Buffer,
  secrets: readonly string[],
): Promise<void> {
  const zip = await JSZip.loadAsync(buf, { checkCRC32: true });
  const xmlFiles = Object.keys(zip.files).filter(
    name => /\.xml$/i.test(name) && !zip.files[name]?.dir,
  );
  for (const file of xmlFiles) {
    const xml = await zip.file(file)!.async("string");
    const plain = decodeXmlEntities(xml.replace(/<[^>]+>/g, " "));
    const compact = decodeXmlEntities(xml.replace(/<[^>]+>/g, ""));
    const normalizedPlain = plain.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
    const normalizedCompact = compact.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
    if (containsAnswerKeyText(plain) || containsAnswerKeyText(normalizedPlain)) {
      throw new SchoolModuleValidationError("تضمنت شرائح العرض نصاً لمفتاح إجابة");
    }
    for (const s of secrets) {
      const normSecret = s.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
      if (
        normSecret &&
        (normalizedPlain.includes(normSecret) || normalizedCompact.includes(normSecret))
      ) {
        throw new SchoolModuleValidationError(
          "تضمنت شرائح العرض مفتاح إجابة خاص بالمدرب",
        );
      }
    }
  }
}

export async function exportTrainingKitVariantForUser(
  actorUserId: number,
  input: { kitId: number; variant: TrainingKitVariant },
) {
  const { record, source } = await loadTrainingKitSourceForUser(
    actorUserId,
    input.kitId,
    { requireTrainerScope: input.variant === "TRN-TRAINER" },
  );
  const secrets = collectTrainingKitSecrets(source);

  if (input.variant === "TRN-DECK") {
    const deckInput = buildTrainingKitDeckInput(source);
    const result = await exportStructuredPptx(deckInput);
    await assertPptxOmitsSecrets(result.buffer, secrets);
    return stripSecretKeysDeep(
      {
        kitId: record.id,
        variant: input.variant,
        title: scrubSecretsFromText(source.title, secrets),
        mimeType: result.mimeType,
        filename: result.filename,
        base64: result.base64,
        sha256: result.sha256,
        slideCount: result.slideCount,
      },
      secrets,
    );
  }

  const snapshot = buildTrainingKitSnapshot(source, input.variant);
  const docxBuf = await renderReportWorkVersionDocx(snapshot, record.revision);
  if (input.variant === "TRN-LEARNER") {
    await assertDocxOmitsSecrets(docxBuf, secrets);
  }

  const payload = {
    kitId: record.id,
    variant: input.variant,
    title:
      input.variant === "TRN-TRAINER"
        ? source.title
        : scrubSecretsFromText(source.title, secrets),
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    filename: `training-kit-${record.id}-${input.variant.toLowerCase()}.docx`,
    base64: docxBuf.toString("base64"),
    sha256: createHash("sha256").update(docxBuf).digest("hex"),
  };

  return input.variant === "TRN-LEARNER"
    ? stripSecretKeysDeep(payload, secrets)
    : payload;
}

export async function exportTrainingKitPptxForDomainRouter(
  actorUserId: number,
  input: {
    kitId: number;
    organizationId?: number;
    title?: string;
    subtitle?: string;
    schoolName?: string;
    presenter?: string;
    filename?: string;
  },
) {
  const { record, source } = await loadTrainingKitSourceForUser(
    actorUserId,
    input.kitId,
  );
  if (input.organizationId && record.organizationId !== input.organizationId) {
    throw new SchoolModuleAccessError("الحقيبة التدريبية تتبع مدرسة أخرى");
  }
  const secrets = collectTrainingKitSecrets(source);
  const deckInput = buildTrainingKitDeckInput({
    ...source,
    title: input.title?.trim() || source.title,
    schoolName: input.schoolName?.trim() || source.schoolName,
    presenter: input.presenter?.trim() || source.presenter,
  });
  const result = await exportStructuredPptx({
    ...deckInput,
    ...(input.subtitle ? { subtitle: scrubSecretsFromText(input.subtitle, secrets) } : {}),
    ...(input.filename ? { filename: scrubSecretsFromText(input.filename, secrets) } : {}),
  });
  await assertPptxOmitsSecrets(result.buffer, secrets);
  return result;
}

// ===========================================================================
// 6. Role Discovery Provider for M7b-2 (Support Staff, Surveys, Safety, Kits)
// ===========================================================================

let supportProviderRegistered = false;

export function registerSupportRoleDiscoveryProvider(): void {
  if (supportProviderRegistered) return;
  supportProviderRegistered = true;

  registerRoleDiscoveryProvider(async ctx => {
    const db = await getDb();
    if (!db) return [];

    const items: RoleDiscoveryItem[] = [];
    const seenIds = new Set<string>();
    const pushUnique = (item: RoleDiscoveryItem) => {
      if (seenIds.has(item.id)) return;
      seenIds.add(item.id);
      items.push(item);
    };

    const { activeRolePackIds, syntheticRolePackIds } = await getActorActiveRolePacksInTx(
      db,
      ctx.userId,
      ctx.organizationId,
    );
    const effectivePacks =
      activeRolePackIds.length > 0
        ? activeRolePackIds
        : syntheticRolePackIds.length > 0
          ? syntheticRolePackIds
          : ctx.membershipRole === "admin"
            ? ["deputy-student"]
            : [];

    const hasModuleAccess = (mod: keyof typeof SUPPORT_MODULE_ALLOWED_PACKS) => {
      if (ctx.membershipRole === "owner") {
        return true;
      }
      const allowed = SUPPORT_MODULE_ALLOWED_PACKS[mod] ?? [];
      return effectivePacks.some(p => allowed.includes(p));
    };

    const matchAssignment = (modCode: string) =>
      ctx.assignments.find(a =>
        (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes(modCode),
      ) ?? null;

    // 1. Inventory (LAB-INV, LRC-INV)
    const invAllowed: InventoryModuleCode[] = [];
    if (hasModuleAccess("LAB-INV")) invAllowed.push("LAB-INV");
    if (hasModuleAccess("LRC-INV")) invAllowed.push("LRC-INV");
    if (invAllowed.length > 0) {
      const invRows = await db
        .select()
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.organizationId, ctx.organizationId),
            inArray(inventoryItems.moduleCode, invAllowed),
          ),
        )
        .orderBy(desc(inventoryItems.id))
        .limit(10);

      for (const inv of invRows) {
        const meta = SCHOOL_MODULE_METADATA[inv.moduleCode];
        if (!meta) continue;
        const assign = matchAssignment(inv.moduleCode);
        const fallbackPack =
          inv.moduleCode === "LAB-INV" ? "lab-technician" : "lrc-librarian";
        pushUnique({
          id: `inv-item:${inv.id}`,
          sourceKind: "module_record",
          assignment: assign,
          rolePackId: assign?.rolePackId ?? fallbackPack,
          workType: meta.workType,
          moduleCode: inv.moduleCode,
          title: `${inv.name} (${inv.itemCode})`,
          titleAr: `${inv.name} (${inv.itemCode})`,
          route: meta.routePath,
          routePath: meta.routePath,
          dueDate: null,
          status: inv.maintenanceStatus,
          denominatorBadge: `${inv.availableBalance}/${Math.max(1, inv.openingBalance, inv.availableBalance)}`,
          priorityRank: 2,
        });
      }
    }

    // 2. Administrative Correspondence (ADM-CORR)
    const corrRows = await db
      .select()
      .from(admCorrespondence)
      .where(eq(admCorrespondence.organizationId, ctx.organizationId))
      .orderBy(desc(admCorrespondence.id))
      .limit(10);

    for (const corr of corrRows) {
      const allowed = canAccessCorrespondenceRecord({
        isConfidentialLeave: corr.isConfidentialLeave,
        membershipRole: ctx.membershipRole,
        actorUserId: ctx.userId,
        creatorUserId: corr.creatorUserId,
        assignedToUserId: corr.assignedToUserId,
        activeRolePackIds,
        syntheticRolePackIds,
      });
      if (!allowed) continue;

      const meta = SCHOOL_MODULE_METADATA["ADM-CORR"]!;
      const assign = matchAssignment("ADM-CORR");
      pushUnique({
        id: `adm-corr:${corr.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? "admin-assistant",
        workType: meta.workType,
        moduleCode: "ADM-CORR",
        title: corr.isConfidentialLeave
          ? `معاملة إدارية مقيدة (${corr.registryNumber})`
          : `${corr.registryNumber}: ${corr.subject}`,
        titleAr: corr.isConfidentialLeave
          ? `معاملة إدارية مقيدة (${corr.registryNumber})`
          : `${corr.registryNumber}: ${corr.subject}`,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: corr.dueDate ? corr.dueDate.toISOString().slice(0, 10) : null,
        status: corr.status,
        denominatorBadge: corr.status === "archived" ? "1/1" : "0/1",
        priorityRank: 2,
      });
    }

    // 3. Survey Polls (SURV-POLL)
    if (hasModuleAccess("SURV-POLL")) {
      const polls = await db
        .select()
        .from(surveyPolls)
        .where(eq(surveyPolls.organizationId, ctx.organizationId))
        .orderBy(desc(surveyPolls.id))
        .limit(8);
      const meta = SCHOOL_MODULE_METADATA["SURV-POLL"]!;
      const assign = matchAssignment("SURV-POLL");
      for (const poll of polls) {
        pushUnique({
          id: `survey-poll:${poll.id}`,
          sourceKind: "module_record",
          assignment: assign,
          rolePackId: assign?.rolePackId ?? "deputy-student",
          workType: meta.workType,
          moduleCode: "SURV-POLL",
          title: poll.title,
          titleAr: poll.title,
          route: meta.routePath,
          routePath: meta.routePath,
          dueDate: null,
          status: poll.status,
          denominatorBadge: poll.invitedCount ? `0/${poll.invitedCount}` : "غير محسوبة",
          priorityRank: 2,
        });
      }
    }

    // 4. SAFE-LOG, THOUGHT-PLAN, TRN-KIT in school_module_records
    const allowedModuleCodes: string[] = [];
    if (hasModuleAccess("SAFE-LOG")) allowedModuleCodes.push("SAFE-LOG");
    if (hasModuleAccess("THOUGHT-PLAN")) allowedModuleCodes.push("THOUGHT-PLAN");
    if (hasModuleAccess("TRN-KIT")) allowedModuleCodes.push("TRN-KIT");

    if (allowedModuleCodes.length > 0) {
      const modRows = await db
        .select()
        .from(schoolModuleRecords)
        .where(
          and(
            eq(schoolModuleRecords.organizationId, ctx.organizationId),
            inArray(schoolModuleRecords.moduleCode, allowedModuleCodes),
            isNull(schoolModuleRecords.deletedAt),
          ),
        )
        .orderBy(desc(schoolModuleRecords.id))
        .limit(12);

      for (const rec of modRows) {
        const meta = SCHOOL_MODULE_METADATA[rec.moduleCode];
        if (!meta) continue;
        const assign = matchAssignment(rec.moduleCode);
        const fallbackPack =
          rec.moduleCode === "TRN-KIT"
            ? "lrc-librarian"
            : rec.moduleCode === "THOUGHT-PLAN"
              ? "counselor-student"
              : "deputy-school";
        pushUnique({
          id: `support-rec:${rec.id}`,
          sourceKind: "module_record",
          assignment: assign,
          rolePackId: assign?.rolePackId ?? fallbackPack,
          workType: meta.workType,
          moduleCode: rec.moduleCode,
          title: rec.title,
          titleAr: rec.title,
          route: meta.routePath,
          routePath: meta.routePath,
          dueDate: rec.dueDate ? rec.dueDate.toISOString().slice(0, 10) : null,
          status: rec.status,
          denominatorBadge:
            rec.status === "closed" || rec.status === "executed" || rec.status === "ready"
              ? "1/1"
              : "0/1",
          priorityRank: 2,
        });
      }
    }

    return items;
  });
}

registerSupportRoleDiscoveryProvider();

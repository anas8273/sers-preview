import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { entitlements, memberships, organizations, products, purchases, workItems } from "../drizzle/domain-core";
import { getDb } from "./db";

export type SupportedPaymentCurrency = "SAR";

export type PaymentCheckoutSessionInput = {
  purchaseId: number;
  userId: number;
  productId: number;
  amountMinor: number;
  currency: SupportedPaymentCurrency;
  vatRatePercent: number;
  idempotencyKey: string;
  returnUrl: string;
};

export type VerifiedPaymentWebhookEvent = {
  eventId: string;
  idempotencyKey: string;
  providerPaymentRef: string;
  state: "paid" | "failed" | "refunded";
  amountMinor: number;
  currency: SupportedPaymentCurrency;
};

/**
 * Pluggable payment gateway contract (`O001` — e.g. Moyasar / HyperPay / Tap SAR).
 * Live payment adapters remain disabled by default (`SERS_ENABLE_LIVE_PAYMENTS !== "1"`)
 * until merchant credentials, VAT registration, and commercial sign-off are provided.
 */
export interface PaymentProviderAdapter {
  readonly providerId: string;
  readonly isLive: boolean;
  createCheckoutSession(
    input: PaymentCheckoutSessionInput,
  ): Promise<{ checkoutUrl: string; providerPaymentRef: string }>;
  verifyWebhookEvent(rawBody: Buffer, signatureHeader: string): VerifiedPaymentWebhookEvent;
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier for payment provider callbacks (`F15`).
 * Accepts ONLY a raw `Buffer` (never a parsed/re-serialized JSON string) and supports
 * optional replay-window timestamp validation (`timestampSeconds` signed as `${ts}.${rawBody}`).
 */
export function verifyWebhookHmacSha256(
  rawBody: Buffer,
  webhookSecret: string,
  providedHexSignature: string,
  options?: { timestampSeconds?: number; nowMs?: number; toleranceSeconds?: number },
): boolean {
  if (!Buffer.isBuffer(rawBody) || !webhookSecret || !providedHexSignature) return false;
  const normalizedSig = providedHexSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalizedSig)) return false;

  let signedPayload: Buffer = rawBody;
  if (options?.timestampSeconds !== undefined) {
    const ts = options.timestampSeconds;
    if (!Number.isSafeInteger(ts) || ts <= 0) return false;
    const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
    const tolerance = options.toleranceSeconds ?? 300;
    if (Math.abs(nowSeconds - ts) > tolerance) return false;
    signedPayload = Buffer.concat([Buffer.from(`${ts}.`, "utf8"), rawBody]);
  }

  const expected = createHmac("sha256", webhookSecret).update(signedPayload).digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");
  const providedBuf = Buffer.from(normalizedSig, "hex");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function getCommerceProviderStatus(env: NodeJS.ProcessEnv = process.env): {
  mode: "disabled" | "sandbox";
  currency: SupportedPaymentCurrency;
  vatRatePercent: number;
  livePaymentsAllowed: false;
} {
  return {
    mode: isCommerceSandboxEnabled(env) ? "sandbox" : "disabled",
    currency: "SAR",
    vatRatePercent: 15,
    livePaymentsAllowed: false,
  };
}

/**
 * Commerce sandbox is strictly disabled in production and off by default.
 * Real payments require explicit operator approval and provider integration (O001).
 */
export function isCommerceSandboxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== "production" && env.SERS_COMMERCE_SANDBOX === "1";
}

export async function listActiveProducts(user?: { id: number; role?: string | null }) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(desc(products.id));

  if (user?.role === "admin") {
    return rows;
  }

  let orgIdSet = new Set<number>();
  if (user?.id) {
    const orgRows = await db
      .select({ organizationId: memberships.organizationId })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(and(eq(memberships.userId, user.id), eq(memberships.status, "active"), eq(organizations.status, "active")));
    orgIdSet = new Set(orgRows.map(r => r.organizationId));
  }

  return rows.filter(row => {
    const compat = row.compatibility && typeof row.compatibility === "object" ? row.compatibility : null;
    const ownerOrgId = compat && typeof compat.ownerOrganizationId === "number" ? compat.ownerOrganizationId : null;
    if (ownerOrgId === null) return true;
    return orgIdSet.has(ownerOrgId);
  });
}

export class CommerceAccessError extends Error {
  readonly code: "FORBIDDEN" | "PRECONDITION_FAILED";

  constructor(
    message = "لا تملك صلاحية تنفيذ هذه العملية",
    code: "FORBIDDEN" | "PRECONDITION_FAILED" = "FORBIDDEN",
  ) {
    super(message);
    this.name = "CommerceAccessError";
    this.code = code;
  }
}

export class CommerceConflictError extends Error {
  constructor(message = "تعارض في حالة الطلب التجريبي") {
    super(message);
    this.name = "CommerceConflictError";
  }
}

export class CommerceNotFoundError extends Error {
  constructor(message = "المنتج أو الترخيص غير موجود") {
    super(message);
    this.name = "CommerceNotFoundError";
  }
}

export async function listUserEntitlements(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const now = new Date();
  const orgRows = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const orgIds = orgRows.map(r => r.organizationId);
  const ownerFilter = orgIds.length > 0
    ? or(eq(entitlements.userId, userId), inArray(entitlements.organizationId, orgIds))
    : eq(entitlements.userId, userId);

  return db
    .select({
      id: entitlements.id,
      productId: entitlements.productId,
      organizationId: entitlements.organizationId,
      purchaseId: entitlements.purchaseId,
      status: entitlements.status,
      grantedAt: entitlements.grantedAt,
      expiresAt: entitlements.expiresAt,
      productName: products.name,
      productType: products.productType,
    })
    .from(entitlements)
    .innerJoin(products, eq(entitlements.productId, products.id))
    .where(and(
      ownerFilter,
      eq(entitlements.status, "active"),
      or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
    ))
    .orderBy(desc(entitlements.grantedAt));
}

export async function createProductForUser(
  user: { id: number; role?: string | null; openId?: string | null },
  input: {
    organizationId?: number;
    title?: string;
    name?: string;
    kind?: string;
    productType?: "template" | "package";
    priceSar?: number;
    priceMinor?: number;
    description?: string;
  },
) {
  const isPlatformAdmin = user.role === "admin";
  if (!isPlatformAdmin && input.organizationId === undefined) {
    throw new CommerceAccessError("يتطلب إنشاء منتج عام في المتجر صلاحية مدير المنصة (admin)");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (input.organizationId !== undefined) {
    const [org] = await db
      .select({ id: organizations.id, status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);
    if (!org || org.status !== "active") {
      throw new CommerceNotFoundError("المدرسة غير موجودة أو غير نشطة");
    }
    if (!isPlatformAdmin) {
      const [mem] = await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, user.id),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1);
      if (!mem || !["owner", "admin"].includes(mem.role)) {
        throw new CommerceAccessError("يتطلب إنشاء منتج للمدرسة صلاحية مدير المدرسة أو مالكها");
      }
    }
  }

  const productName = (input.title ?? input.name ?? "").trim();
  if (productName.length < 2) throw new Error("عنوان المنتج قصير جدًا");
  const resolvedType: "template" | "package" =
    input.productType ?? (input.kind === "package" || input.kind === "pack" ? "package" : "template");
  const resolvedMinor =
    typeof input.priceMinor === "number"
      ? Math.max(0, Math.round(input.priceMinor))
      : Math.max(0, Math.round((input.priceSar ?? 0) * 100));
  const licenseKey = `sers-${resolvedType}-${randomBytes(6).toString("hex")}`;
  const compatibility =
    input.organizationId !== undefined
      ? { ownerOrganizationId: input.organizationId }
      : null;

  const [inserted] = await db.insert(products).values({
    name: productName,
    productType: resolvedType,
    priceMinor: resolvedMinor,
    currency: "SAR",
    compatibility,
    isActive: true,
    licenseKey,
  });

  return {
    id: Number(inserted.insertId),
    organizationId: input.organizationId ?? null,
    licenseKey,
    name: productName,
    productType: resolvedType,
    priceMinor: resolvedMinor,
    currency: "SAR" as const,
  };
}

function isBoundSandboxWebhookRawPayload(
  rawPayload: string,
  input: { productId: number; idempotencyKey: string; organizationId?: number },
): boolean {
  if (rawPayload === `${input.productId}:${input.idempotencyKey}`) {
    return true;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.productId !== input.productId || obj.idempotencyKey !== input.idempotencyKey) {
    return false;
  }
  if ("organizationId" in obj && obj.organizationId !== undefined) {
    const payloadOrgId = obj.organizationId === null ? undefined : obj.organizationId;
    if (payloadOrgId !== input.organizationId) {
      return false;
    }
  }
  return true;
}

export async function handleSandboxWebhookForUser(
  userId: number,
  input: {
    organizationId?: number;
    productId: number;
    idempotencyKey: string;
    signature?: string;
    rawPayload?: string;
    timestampSeconds?: number;
  },
) {
  if (process.env.NODE_ENV === "production" || !isCommerceSandboxEnabled()) {
    throw new CommerceAccessError(
      "بوابة الدفع التجريبية معطلة في وضع العرض أو بيئة الإنتاج (O001)",
      "PRECONDITION_FAILED",
    );
  }
  const secret = process.env.SERS_COMMERCE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new CommerceAccessError(
      "مفتاح التحقق من توقيع بوابة الدفع غير مهيأ",
      "PRECONDITION_FAILED",
    );
  }
  const sig = input.signature?.trim();
  if (!sig) {
    throw new CommerceAccessError("توقيع بوابة الدفع التجريبية مفقود", "FORBIDDEN");
  }
  if (input.rawPayload !== undefined && !isBoundSandboxWebhookRawPayload(input.rawPayload, input)) {
    throw new CommerceAccessError("محتوى إشعار الدفع لا يطابق بيانات الطلب", "FORBIDDEN");
  }
  const canonicalPayload = Buffer.from(input.rawPayload ?? `${input.productId}:${input.idempotencyKey}`, "utf8");
  const valid = verifyWebhookHmacSha256(canonicalPayload, secret, sig, {
    timestampSeconds: input.timestampSeconds,
  });
  if (!valid) {
    throw new CommerceAccessError("توقيع بوابة الدفع التجريبية غير صالح", "FORBIDDEN");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    if (input.organizationId !== undefined) {
      const [member] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
        .limit(1);
      if (!member) throw new CommerceAccessError("لا تملك صلاحية التفعيل لهذه المدرسة");
    }

    const [existingPurchase] = await tx
      .select()
      .from(purchases)
      .where(eq(purchases.idempotencyKey, input.idempotencyKey))
      .limit(1)
      .for("update");

    const scopeWhere = input.organizationId !== undefined
      ? and(eq(entitlements.organizationId, input.organizationId), eq(entitlements.productId, input.productId), eq(entitlements.status, "active"))
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId), eq(entitlements.productId, input.productId), eq(entitlements.status, "active"));

    if (existingPurchase) {
      if (existingPurchase.productId !== input.productId || existingPurchase.userId !== userId) {
        throw new CommerceConflictError("مفتاح التكرار مستخدم لطلب دفع مختلف");
      }
      const purchaseEnts = await tx
        .select()
        .from(entitlements)
        .where(eq(entitlements.purchaseId, existingPurchase.id));
      const expectedOrgId = input.organizationId ?? null;
      if (purchaseEnts.some(e => (e.organizationId ?? null) !== expectedOrgId)) {
        throw new CommerceConflictError("مفتاح التكرار مستخدم لنطاق مختلف (شخصي/مدرسي)");
      }
      const existingEnts = await tx.select().from(entitlements).where(scopeWhere);
      const ent = existingEnts[0];
      return {
        purchaseId: existingPurchase.id,
        entitlementId: ent?.id ?? 0,
        entitlementCount: existingEnts.length,
        state: existingPurchase.state,
        deduplicated: true as const,
      };
    }

    const [product] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.productId), eq(products.isActive, true)))
      .limit(1)
      .for("update");
    if (!product) throw new CommerceNotFoundError("المنتج غير موجود أو غير نشط");

    const productCompat =
      product.compatibility && typeof product.compatibility === "object"
        ? (product.compatibility as Record<string, unknown>)
        : null;
    const productOwnerOrgId =
      productCompat && typeof productCompat.ownerOrganizationId === "number"
        ? productCompat.ownerOrganizationId
        : null;
    if (productOwnerOrgId !== null && input.organizationId !== productOwnerOrgId) {
      throw new CommerceAccessError("هذا المنتج مخصص لمدرسة محددة ولا يمكن تفعيله خارج نطاقها");
    }

    const now = new Date();
    const activeScoped = await tx
      .select()
      .from(entitlements)
      .where(and(scopeWhere, or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now))))
      .for("update");
    if (activeScoped[0]) {
      return {
        purchaseId: activeScoped[0].purchaseId ?? 0,
        entitlementId: activeScoped[0].id,
        entitlementCount: activeScoped.length,
        state: "paid" as const,
        deduplicated: true as const,
      };
    }

    const [insertedPurchase] = await tx.insert(purchases).values({
      userId,
      productId: product.id,
      idempotencyKey: input.idempotencyKey,
      state: "paid",
      amountMinor: product.priceMinor,
      currency: product.currency,
      provider: "sandbox_webhook",
      providerPaymentRef: `wh:${input.idempotencyKey}`,
    });
    const purchaseId = Number(insertedPurchase.insertId);

    await tx
      .insert(entitlements)
      .values({
        userId: input.organizationId ? null : userId,
        organizationId: input.organizationId ?? null,
        productId: product.id,
        purchaseId,
        status: "active",
        expiresAt: null,
      })
      .onDuplicateKeyUpdate({
        set: { purchaseId, status: "active", expiresAt: null },
      });

    const [entRow] = await tx
      .select({ id: entitlements.id })
      .from(entitlements)
      .where(scopeWhere)
      .limit(1);
    const entitlementId = entRow?.id ?? 0;

    return {
      purchaseId,
      entitlementId,
      entitlementCount: 1,
      state: "paid" as const,
      deduplicated: false as const,
    };
  });
}

export async function verifyPaymentRedirectForUser(
  userId: number,
  input: { sessionId: string; idempotencyKey?: string },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const refCandidates = [input.sessionId, `wh:${input.sessionId}`];
  const [purchase] = await db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        or(
          inArray(purchases.providerPaymentRef, refCandidates),
          input.idempotencyKey ? eq(purchases.idempotencyKey, input.idempotencyKey) : eq(purchases.idempotencyKey, input.sessionId),
        ),
      ),
    )
    .limit(1);

  if (!purchase || purchase.state !== "paid") {
    return { granted: false as const, state: "unconfirmed" as const };
  }
  const now = new Date();
  const [ent] = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(
      and(
        eq(entitlements.purchaseId, purchase.id),
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    )
    .limit(1);
  if (!ent) {
    return { granted: false as const, state: "unconfirmed" as const };
  }
  return {
    granted: true as const,
    purchaseId: purchase.id,
    entitlementId: ent.id,
    state: purchase.state,
  };
}

export async function createFromLicensedTemplateForUser(
  userId: number,
  input: {
    organizationId?: number;
    productId?: number;
    templateId?: number;
    templateProductId?: number;
    title?: string;
    simulateExpiredEntitlement?: boolean;
  },
) {
  if (input.simulateExpiredEntitlement && process.env.NODE_ENV !== "production") {
    throw new CommerceAccessError("انتهت صلاحية ترخيص القالب التجاري؛ لا يمكن إنشاء عمل جديد (O003)");
  }
  const targetProductId = input.productId ?? input.templateId ?? input.templateProductId;
  if (!targetProductId) throw new CommerceNotFoundError("حدد معرّف القالب أو المنتج");

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (input.organizationId !== undefined) {
    const [mem] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.organizationId, input.organizationId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!mem || !["owner", "admin", "member"].includes(mem.role)) {
      throw new CommerceAccessError("لا تملك صلاحية إنشاء عمل لهذه المدرسة");
    }
  }

  const userOrgs = input.organizationId === undefined
    ? await db
        .select({ organizationId: memberships.organizationId })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
    : [];
  const orgIds = userOrgs.map(r => r.organizationId);

  const now = new Date();
  const scopeFilter = input.organizationId !== undefined
    ? eq(entitlements.organizationId, input.organizationId)
    : orgIds.length > 0
      ? or(
          and(eq(entitlements.userId, userId), isNull(entitlements.organizationId)),
          inArray(entitlements.organizationId, orgIds),
        )
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId));

  const [activeEnt] = await db
    .select()
    .from(entitlements)
    .where(
      and(
        eq(entitlements.productId, targetProductId),
        scopeFilter,
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    )
    .limit(1);

  if (!activeEnt) {
    throw new CommerceAccessError("لا يوجد ترخيص نشط لهذا القالب أو انتهت صلاحيته (O003)");
  }

  const [product] = await db.select().from(products).where(eq(products.id, targetProductId)).limit(1);
  const ownerType = input.organizationId !== undefined || activeEnt.organizationId ? "organization" : "personal";
  const resolvedOrgId = ownerType === "organization" ? (input.organizationId ?? activeEnt.organizationId!) : null;
  const prodCompat =
    product?.compatibility && typeof product.compatibility === "object"
      ? (product.compatibility as Record<string, unknown>)
      : null;
  const prodOwnerOrgId =
    prodCompat && typeof prodCompat.ownerOrganizationId === "number"
      ? prodCompat.ownerOrganizationId
      : null;
  if (prodOwnerOrgId !== null && resolvedOrgId !== prodOwnerOrgId) {
    throw new CommerceAccessError("هذا القالب مخصص لمدرسة محددة ولا يمكن استخدامه خارج نطاقها");
  }
  const workTitle = input.title?.trim() || `${product?.name ?? "قالب مرخص"} — نسخة عمل`;

  const [insertedWork] = await db.insert(workItems).values({
    creatorUserId: userId,
    ownerType,
    ownerUserId: ownerType === "personal" ? userId : null,
    ownerOrganizationId: resolvedOrgId,
    type: "report",
    title: workTitle,
    status: "draft",
    currentVersionNumber: 0,
    metadata: { sourceProductId: targetProductId, entitlementId: activeEnt.id },
  });

  return {
    workItemId: Number(insertedWork.insertId),
    productId: targetProductId,
    entitlementId: activeEnt.id,
  };
}

export async function checkExpiryPolicyForUser(
  userId: number,
  input: { organizationId: number; simulateExpiredO003?: boolean },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [mem] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.organizationId, input.organizationId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  if (!mem) throw new CommerceAccessError("لا تملك صلاحية فحص ترخيص هذه المدرسة");

  const now = new Date();
  const activeOrgEnts = await db
    .select({ id: entitlements.id })
    .from(entitlements)
    .where(
      and(
        eq(entitlements.organizationId, input.organizationId),
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    );
  const [workCountRow] = await db
    .select({ cnt: sql<number>`count(*)` })
    .from(workItems)
    .where(and(eq(workItems.ownerOrganizationId, input.organizationId), isNull(workItems.deletedAt)));

  const simulatedExpired = Boolean(input.simulateExpiredO003 && process.env.NODE_ENV !== "production");
  const expired = simulatedExpired || activeOrgEnts.length === 0;

  return {
    organizationId: input.organizationId,
    expired,
    canCreateNewFromLicensedTemplates: !expired,
    existingDocsReadable: true as const,
    personalAssetsRetained: true as const,
    existingWorkCount: Number(workCountRow?.cnt ?? 0),
  };
}

/**
 * Idempotent sandbox purchase + atomic entitlement grant (covers F15 & F16).
 * Only callable when `isCommerceSandboxEnabled()` is true.
 */
export async function executeSandboxPurchaseForUser(
  userId: number,
  input: { productId: number; idempotencyKey: string },
) {
  if (!isCommerceSandboxEnabled()) {
    throw new Error("COMMERCE_SANDBOX_DISABLED");
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(purchases)
      .where(eq(purchases.idempotencyKey, input.idempotencyKey))
      .limit(1)
      .for("update");
    if (existing) {
      if (existing.userId !== userId || existing.productId !== input.productId) {
        throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      }
      return {
        purchaseId: existing.id,
        productId: existing.productId,
        state: existing.state,
        deduplicated: true as const,
      };
    }

    const [product] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.productId), eq(products.isActive, true)))
      .limit(1)
      .for("update");
    if (!product) return undefined;

    // Prevent duplicate 'paid' purchase rows if the user already holds an active non-expired entitlement.
    const now = new Date();
    const [activeEntitlement] = await tx
      .select()
      .from(entitlements)
      .where(and(
        eq(entitlements.userId, userId),
        eq(entitlements.productId, product.id),
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ))
      .limit(1)
      .for("update");
    if (activeEntitlement) {
      return {
        purchaseId: activeEntitlement.purchaseId ?? 0,
        productId: product.id,
        state: "paid" as const,
        deduplicated: true as const,
      };
    }

    const [inserted] = await tx.insert(purchases).values({
      userId,
      productId: product.id,
      idempotencyKey: input.idempotencyKey,
      state: "paid",
      amountMinor: product.priceMinor,
      currency: product.currency,
      provider: "sandbox",
      providerPaymentRef: `sandbox:${input.idempotencyKey}`,
    });
    const purchaseId = Number(inserted.insertId);

    await tx
      .insert(entitlements)
      .values({
        userId,
        organizationId: null,
        productId: product.id,
        purchaseId,
        status: "active",
        expiresAt: null,
      })
      .onDuplicateKeyUpdate({
        set: { purchaseId, status: "active", expiresAt: null },
      });

    return {
      purchaseId,
      productId: product.id,
      state: "paid" as const,
      deduplicated: false as const,
    };
  });
}

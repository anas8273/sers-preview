import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  orgGovernancePolicies,
  ragKnowledgeDocuments,
  ragQueryAuditLogs,
} from "../drizzle/launch-commerce";
import { users } from "../drizzle/schema";
import {
  AI_OPT_OUT_SCOPES,
  BILLING_GRACE_DAYS,
  computeSubscriptionLifecycleState,
  CRYPTO_SHRED_CONFIRM_PHRASE,
  EXPORT_FORMATS,
  O009_GAP013_OFFICIAL_RAG_SEEDS,
  PAYMENT_PROVIDERS,
  RAG_STORE_CATALOG_4,
  RAG_STORE_KINDS_4,
  SETUP_WIZARD_STEP_IDS_6,
  SETUP_WIZARD_STEPS_6,
  SETUP_WIZARD_TOTAL_MINUTES,
  SUBSCRIPTION_STATUSES,
  VACATION_MODES,
  ZATCA_MODES,
} from "../shared/launch-commerce-contracts";
import type { TrpcContext } from "./_core/context";
import type { invokeAiRouter2026 } from "./ai-router-2026";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  assertPdplEgressClean,
  blurFacesLocallyInImageBuffer,
  createOnnxYuNetDetector,
  invokeAiRouter2026Guarded,
  PdplEgressViolationError,
  redactTextForAiEgress,
  scanPayloadForPdplViolations,
  type RgbaImageBuffer,
} from "./v8-rag-redaction";
import {
  setRagAiInvokerForTests,
  setRagYuNetDetectorForTests,
} from "./v8-rag-router";

function makeCtx(user: { id: number; name: string; role?: "user" | "admin" }): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s10b-rag-${user.id}`,
      name: user.name,
      email: `s10b-rag-${user.id}@sers.test`,
      loginMethod: "standalone",
      role: user.role ?? "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as TrpcContext["user"],
    req: {
      ip: "10.100.2.10",
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: "10.100.2.10" },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

function callRag(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).ragKnowledge;
}

function makeSyntheticPortraitRgba(width = 80, height = 80): RgbaImageBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  // Dark blue background (non-skin)
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 20;
    data[i * 4 + 1] = 45;
    data[i * 4 + 2] = 90;
    data[i * 4 + 3] = 255;
  }
  // Distinct skin-tone face rectangle [24..56, 20..60] with high-frequency eye/feature stripes
  for (let y = 20; y < 60; y += 1) {
    for (let x = 24; x < 56; x += 1) {
      const idx = (y * width + x) * 4;
      const pattern = ((x * 7 + y * 13) % 24) - 12;
      data[idx] = Math.min(255, Math.max(0, 212 + pattern));
      data[idx + 1] = Math.min(255, Math.max(0, 160 + Math.trunc(pattern / 2)));
      data[idx + 2] = Math.min(255, Math.max(0, 126 + Math.trunc(pattern / 3)));
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeSolidNonFaceRgba(width = 48, height = 48): RgbaImageBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 15;
    data[i * 4 + 1] = 61;
    data[i * 4 + 2] = 46; // Diriyah emerald
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

// ─── 1. Hermetic Shared Contracts, Redaction, Face-Blur & pdpl-egress-spy ────

describe("v8.1-S10b RAG-REDACTION — Shared Contracts & Locked Compliance", () => {
  it("exports canonical 4 Drive RAG stores, Billing/ZATCA enums, Governance S-03..S-06 & 30-min Wizard with zero forbidden terms", () => {
    expect(RAG_STORE_KINDS_4).toEqual([
      "moe_regulations_1448",
      "etec_evidence_rubrics",
      "school_operational_templates",
      "teacher_private_corpus",
    ]);
    expect(RAG_STORE_CATALOG_4).toHaveLength(4);
    expect(O009_GAP013_OFFICIAL_RAG_SEEDS.length).toBeGreaterThanOrEqual(4);

    expect(PAYMENT_PROVIDERS).toEqual(["moyasar", "tamara", "bank_po"]);
    expect(SUBSCRIPTION_STATUSES).toEqual([
      "trial",
      "active",
      "grace_21d",
      "faris_archive_readonly",
      "canceled",
    ]);
    expect(ZATCA_MODES).toEqual(["phase1_tlv_qr", "phase2_ubl_sandbox"]);
    expect(BILLING_GRACE_DAYS).toBe(21);

    expect(CRYPTO_SHRED_CONFIRM_PHRASE).toBe("إتلاف مفاتيح المدرسة نهائياً");
    expect(AI_OPT_OUT_SCOPES).toEqual(["organization", "user"]);
    expect(VACATION_MODES).toEqual(["off", "scheduled", "active"]);
    expect(EXPORT_FORMATS).toEqual(["json", "csv"]);
    expect(SETUP_WIZARD_STEP_IDS_6).toHaveLength(6);
    expect(SETUP_WIZARD_STEPS_6).toHaveLength(6);
    expect(
      SETUP_WIZARD_STEPS_6.reduce((sum, s) => sum + s.estimatedMinutes, 0),
    ).toBe(SETUP_WIZARD_TOTAL_MINUTES);
    const validWizardRoutes = new Set([
      "/account",
      "/support/timing",
      "/support/health",
      "/support/ai-knowledge",
      "/support/visit-readiness",
    ]);
    for (const step of SETUP_WIZARD_STEPS_6) {
      expect(validWizardRoutes.has(step.targetRoute)).toBe(true);
    }

    const serialized = JSON.stringify({
      RAG_STORE_CATALOG_4,
      O009_GAP013_OFFICIAL_RAG_SEEDS,
      SETUP_WIZARD_STEPS_6,
    });
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });

  it("enforces 21-day grace period transitions & permanent read-only Faris Archive across every subscription status", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const expired5DaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    const expired25DaysAgo = new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000);

    const inGrace = computeSubscriptionLifecycleState({
      status: "active",
      currentPeriodEndAt: expired5DaysAgo,
      now,
    });
    expect(inGrace.effectiveStatus).toBe("grace_21d");
    expect(inGrace.inGracePeriod).toBe(true);
    expect(inGrace.graceDaysRemaining).toBe(16);
    expect(inGrace.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

    const afterGrace = computeSubscriptionLifecycleState({
      status: "active",
      currentPeriodEndAt: expired25DaysAgo,
      now,
    });
    expect(afterGrace.effectiveStatus).toBe("faris_archive_readonly");
    expect(afterGrace.isWritable).toBe(false);
    expect(afterGrace.farisArchiveReadOnlyAlwaysAccessible).toBe(true);

    const canceled = computeSubscriptionLifecycleState({
      status: "canceled",
      currentPeriodEndAt: expired25DaysAgo,
      now,
    });
    expect(canceled.effectiveStatus).toBe("canceled");
    expect(canceled.farisArchiveReadOnlyAlwaysAccessible).toBe(true);
  });
});

describe("v8.1-S10b PDPL-EGRESS-SPY — Local Redaction & Outgoing Guard (LOG-26, 35)", () => {
  const POISONED_CORPUS = [
    "هوية وطنية غربية: 1023456789 وهوية بشرطات: 1023-456-789 وهوية بمسافات: 2 012 345 678",
    "إقامة بأرقام عربية-هندية: ٢٠٩٨٧٦٥٤٣٢ وهوية فارسية: ۱۰۸۷۶۵۴۳۲۱",
    "جوال سعودي: 0551234567 ودولي: +966 50 987 6543 وعربي: ٠٥٥٤٤٣٣٢٢١ و 00966-59-111-2222",
    "حساب آيبان: SA03 8000 0000 6080 1016 7519 و SA4420000001234567890123",
    "بريد إلكتروني: teacher.secret@moe.gov.sa و guardian@example.com",
    "تشخيصات طبية حساسة: يعاني الطالب من الربو المزمن والسكري وحساسية فول سوداني و epilepsy و diabetes",
    "بيانات آمنة يجب حفظها: مؤشر 1-1-1-1 الخطة التشغيلية 1448 هـ تاريخ 2026-12-28 14:30 مدير المدرسة",
  ].join("\n");

  it("strips ALL raw National IDs/Iqamas, Saudi mobiles, IBANs, emails, and medical diagnoses locally", () => {
    const result = redactTextForAiEgress(POISONED_CORPUS);

    expect(result.redactionsCount).toBeGreaterThanOrEqual(16);
    expect(result.categories).toEqual(
      expect.arrayContaining([
        "national_id",
        "saudi_mobile",
        "saudi_iban",
        "email",
        "medical_diagnosis",
      ]),
    );
    expect(result.stats.nationalIds).toBeGreaterThanOrEqual(5);
    expect(result.stats.saudiMobiles).toBeGreaterThanOrEqual(4);
    expect(result.stats.ibans).toBeGreaterThanOrEqual(2);
    expect(result.stats.emails).toBeGreaterThanOrEqual(2);
    expect(result.stats.medicalDiagnoses).toBeGreaterThanOrEqual(5);

    // Prove ZERO raw secrets remain in redactedText
    const rawProbes = [
      "1023456789",
      "1023-456-789",
      "2 012 345 678",
      "2098765432",
      "1087654321",
      "0551234567",
      "966 50 987 6543",
      "0554433221",
      "SA03",
      "SA4420000001234567890123",
      "teacher.secret@moe.gov.sa",
      "guardian@example.com",
      "الربو",
      "السكري",
      "فول سوداني",
      "epilepsy",
      "diabetes",
    ];
    for (const probe of rawProbes) {
      expect(result.redactedText).not.toContain(probe);
    }

    // Safe domain metadata & ISO timestamp preserved intact
    expect(result.redactedText).toContain("1-1-1-1");
    expect(result.redactedText).toContain("1448");
    expect(result.redactedText).toContain("2026-12-28 14:30");
    expect(result.redactedText).toContain("مدير المدرسة");

    // `assertPdplEgressClean` passes cleanly on the redacted output
    expect(() => assertPdplEgressClean(result.redactedText)).not.toThrow();
  });

  it("blocks and redacts colon-adjacent Saudi National IDs/Iqamas (هوية:1023456789, ID:1023456789:note) while preserving ISO timestamps", () => {
    const colonProbes = [
      { raw: "هوية:1023456789", secret: "1023456789" },
      { raw: "رقم الهوية:2109876543", secret: "2109876543" },
      { raw: "الهوية:١٠٢٣٤٥٦٧٨٩", secret: "1023456789" },
      { raw: "ID:1023456789:note", secret: "1023456789" },
      { raw: "السجل:1023-456-789:معتمد", secret: "1023-456-789" },
    ];

    for (const probe of colonProbes) {
      // Must fail `assertPdplEgressClean` BEFORE redaction
      expect(() => assertPdplEgressClean({ prompt: probe.raw }, "colon-probe")).toThrow(
        /PDPL_EGRESS_VIOLATION/,
      );

      // Must be stripped cleanly by `redactTextForAiEgress`
      const redacted = redactTextForAiEgress(probe.raw);
      expect(redacted.redactionsCount).toBeGreaterThanOrEqual(1);
      expect(redacted.categories).toContain("national_id");
      expect(redacted.redactedText).not.toContain(probe.secret);
      expect(redacted.redactedText).not.toContain("١٠٢٣٤٥٦٧٨٩");
      expect(() => assertPdplEgressClean(redacted.redactedText)).not.toThrow();
    }

    // ISO timestamp with colon MUST still remain intact and clean
    const safeTimestamp = "تاريخ التوثيق: 2026-12-28 14:30 وفق مؤشر 1-1-1-1";
    const tsRedacted = redactTextForAiEgress(safeTimestamp);
    expect(tsRedacted.redactionsCount).toBe(0);
    expect(tsRedacted.redactedText).toContain("2026-12-28 14:30");
    expect(() => assertPdplEgressClean(safeTimestamp)).not.toThrow();
  });

  it("throws PDPL_EGRESS_VIOLATION for EVERY individual raw leak category without echoing raw PII", () => {
    const leakPayloads: Array<{ label: string; category: string; payload: unknown; rawSecret: string }> = [
      {
        label: "Western National ID",
        category: "national_id",
        payload: { prompt: "السجل المدني للمعلم 1045678912" },
        rawSecret: "1045678912",
      },
      {
        label: "Arabic-Indic Iqama",
        category: "national_id",
        payload: { nested: [{ text: "رقم الإقامة ٢١٢٣٤٥٦٧٨٩" }] },
        rawSecret: "٢١٢٣٤٥٦٧٨٩",
      },
      {
        label: "Dashed National ID",
        category: "national_id",
        payload: { prompt: "الهوية 1023-456-789" },
        rawSecret: "1023-456-789",
      },
      {
        label: "Saudi Mobile",
        category: "saudi_mobile",
        payload: { prompt: "تواصل عبر +966 55 888 7766" },
        rawSecret: "55 888 7766",
      },
      {
        label: "Saudi IBAN",
        category: "saudi_iban",
        payload: { prompt: "التحويل على SA03 8000 0000 6080 1016 7519" },
        rawSecret: "6080 1016 7519",
      },
      {
        label: "Email",
        category: "email",
        payload: { prompt: "البريد student.parent@school.edu.sa" },
        rawSecret: "student.parent@school.edu.sa",
      },
      {
        label: "Arabic Medical Diagnosis",
        category: "medical_diagnosis",
        payload: { prompt: "الطالب مصاب بالصرع ويحتاج رعاية" },
        rawSecret: "الصرع",
      },
      {
        label: "English Medical Diagnosis",
        category: "medical_diagnosis",
        payload: { prompt: "Student has severe peanut anaphylaxis" },
        rawSecret: "peanut",
      },
    ];

    for (const item of leakPayloads) {
      let caught: unknown;
      try {
        assertPdplEgressClean(item.payload, item.label);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PdplEgressViolationError);
      const err = caught as PdplEgressViolationError;
      expect(err.code).toBe("PDPL_EGRESS_VIOLATION");
      expect(err.categories).toContain(item.category);
      // Error message MUST NOT echo the raw secret back into logs!
      expect(err.message).not.toContain(item.rawSecret);
    }
  });

  it("blocks invokeAiRouter2026Guarded BEFORE the underlying AI invoker is ever called when payload has raw PII", async () => {
    const spyCalls: unknown[] = [];
    const spyInvoker: typeof invokeAiRouter2026 = async input => {
      spyCalls.push(input);
      return {
        id: "mock-1",
        created: Math.floor(Date.now() / 1000),
        model: "gemini-helium",
        storeDisabled: true,
        taskClass: "fast_draft",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "إجابة منقّحة معتمدة" },
            finish_reason: "stop",
          },
        ],
      };
    };

    const controller = new AbortController();
    await expect(
      invokeAiRouter2026Guarded(
        {
          taskClass: "fast_draft",
          prompt: "راجع بيانات الطالب 1098765432 وجوال 0551234567 وحالة الربو",
          signal: controller.signal,
        },
        spyInvoker,
      ),
    ).rejects.toThrow(/PDPL_EGRESS_VIOLATION/);
    // Underlying AI transport was NEVER touched!
    expect(spyCalls).toHaveLength(0);

    // Clean redacted payload passes through to spyInvoker cleanly
    const cleanPrompt = redactTextForAiEgress(
      "راجع بيانات الخطة التشغيلية 1-1-1-1 للطالب 1098765432 وجوال 0551234567",
    ).redactedText;
    const okRes = await invokeAiRouter2026Guarded(
      {
        taskClass: "fast_draft",
        prompt: cleanPrompt,
        signal: controller.signal,
      },
      spyInvoker,
    );
    expect(spyCalls).toHaveLength(1);
    expect(okRes.choices[0]?.message?.content).toContain("إجابة منقّحة");
  });
});

describe("v8.1-S10b LOCAL FACE-BLUR — YuNet ONNX Hook & Deterministic Skin-Region Fallback", () => {
  it("irreversibly pixelates detected face regions deterministically via pluggable YuNet ONNX detector (0 cloud calls)", async () => {
    const original = makeSyntheticPortraitRgba(80, 80);
    const mockYuNet = createOnnxYuNetDetector({
      modelName: "face_detection_yunet_2023mar.onnx",
      runInference: () => [[24, 20, 32, 40, 0.97]],
    });

    const run1 = await blurFacesLocallyInImageBuffer(original, {
      detector: mockYuNet,
      blockSizePx: 8,
      expandRatio: 0,
    });
    const run2 = await blurFacesLocallyInImageBuffer(original, {
      detector: mockYuNet,
      blockSizePx: 8,
      expandRatio: 0,
    });

    expect(run1.summary.detectorUsed).toBe("onnx_yunet");
    expect(run1.summary.externalCloudCalls).toBe(0);
    expect(run1.summary.irreversiblePixelation).toBe(true);
    expect(run1.summary.facesDetected).toBe(1);
    expect(run1.summary.regionsBlurred).toBe(1);
    expect(run1.summary.afterSha256).not.toBe(run1.summary.beforeSha256);
    // Deterministic output across runs
    expect(run1.summary.afterSha256).toBe(run2.summary.afterSha256);

    // Verify pixels inside a pixelated 8x8 tile [24..31, 20..27] are uniform (irreversible mosaic)
    const tileIdx0 = (20 * 80 + 24) * 4;
    const tileR = run1.blurredImage.data[tileIdx0];
    const tileG = run1.blurredImage.data[tileIdx0 + 1];
    const tileB = run1.blurredImage.data[tileIdx0 + 2];
    for (let y = 20; y < 28; y += 1) {
      for (let x = 24; x < 32; x += 1) {
        const idx = (y * 80 + x) * 4;
        expect(run1.blurredImage.data[idx]).toBe(tileR);
        expect(run1.blurredImage.data[idx + 1]).toBe(tileG);
        expect(run1.blurredImage.data[idx + 2]).toBe(tileB);
      }
    }

    // Verify background pixel outside bounding box (0,0) was NOT altered
    expect(run1.blurredImage.data[0]).toBe(20);
    expect(run1.blurredImage.data[1]).toBe(45);
    expect(run1.blurredImage.data[2]).toBe(90);
  });

  it("falls back deterministically to local YCbCr skin-region detection when ONNX detector is omitted", async () => {
    const portrait = makeSyntheticPortraitRgba(80, 80);
    const blurred = await blurFacesLocallyInImageBuffer(portrait, { blockSizePx: 8 });

    expect(blurred.summary.detectorUsed).toBe("skin_region_fallback");
    expect(blurred.summary.externalCloudCalls).toBe(0);
    expect(blurred.summary.facesDetected).toBeGreaterThanOrEqual(1);
    expect(blurred.summary.regionsBlurred).toBeGreaterThanOrEqual(1);
    expect(blurred.summary.afterSha256).not.toBe(blurred.summary.beforeSha256);

    // Solid non-face image stays untouched
    const solid = makeSolidNonFaceRgba(48, 48);
    const cleanRes = await blurFacesLocallyInImageBuffer(solid);
    expect(cleanRes.summary.facesDetected).toBe(0);
    expect(cleanRes.summary.regionsBlurred).toBe(0);
    expect(cleanRes.summary.afterSha256).toBe(cleanRes.summary.beforeSha256);
  });
});

// ─── 2. Live MySQL 8.4 `sers_qa` Suite (4-Store Isolation, Spy Egress & AI Opt-Out) ─

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S10b LIVE MySQL 8.4 — 4-Store Drive RAG, pdpl-egress-spy, AI Opt-Out & Cross-Org IDOR",
  () => {
    const runTag = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let principalAId = 0;
    let teacherAId = 0;
    let teacherBId = 0;
    let suspendedUserId = 0;
    let adminUserId = 0;
    const createdDocIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const [orgA] = await db
        .insert(organizations)
        .values({
          name: `مدرسة الابتدائية الأولى RAG-${runTag}`,
          type: "school",
          status: "active",
        })
        .$returningId();
      orgAId = orgA.id;

      const [orgB] = await db
        .insert(organizations)
        .values({
          name: `مدرسة الثانوية الثانية RAG-${runTag}`,
          type: "school",
          status: "active",
        })
        .$returningId();
      orgBId = orgB.id;

      const insertUser = async (suffix: string, name: string, role: "user" | "admin" = "user") => {
        const [u] = await db
          .insert(users)
          .values({
            openId: `s10b-rag-${suffix}-${runTag}`,
            name,
            email: `s10b-rag-${suffix}-${runTag}@sers.test`,
            loginMethod: "standalone",
            role,
          })
          .$returningId();
        return u.id;
      };

      principalAId = await insertUser("prin-a", "مدير المدرسة أ");
      teacherAId = await insertUser("tchr-a", "المعلم أ");
      teacherBId = await insertUser("tchr-b", "المعلم ب");
      suspendedUserId = await insertUser("susp-a", "عضو موقوف أ");
      adminUserId = await insertUser("admin", "مشرف المنصة", "admin");

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: principalAId, role: "owner", status: "active" },
        { organizationId: orgAId, userId: teacherAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: suspendedUserId, role: "member", status: "suspended" },
        { organizationId: orgBId, userId: teacherBId, role: "owner", status: "active" },
      ]);
    });

    afterEach(() => {
      setRagAiInvokerForTests(null);
      setRagYuNetDetectorForTests(null);
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      const userIds = [principalAId, teacherAId, teacherBId, suspendedUserId, adminUserId].filter(
        Boolean,
      );
      if (createdDocIds.length > 0) {
        await db
          .delete(ragKnowledgeDocuments)
          .where(inArray(ragKnowledgeDocuments.id, createdDocIds));
      }
      if (userIds.length > 0) {
        await db
          .delete(ragQueryAuditLogs)
          .where(inArray(ragQueryAuditLogs.actorUserId, userIds));
        await db
          .delete(ragKnowledgeDocuments)
          .where(inArray(ragKnowledgeDocuments.ownerUserId, userIds));
      }
      const orgIds = [orgAId, orgBId].filter(Boolean);
      if (orgIds.length > 0) {
        await db
          .delete(orgGovernancePolicies)
          .where(
            inArray(orgGovernancePolicies.scopeKey, [
              `org:${orgAId}`,
              `org:${orgBId}`,
              `user:${teacherBId}`,
            ]),
          );
        await db.delete(organizations).where(inArray(organizations.id, orgIds));
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    });

    it("seeds all 4 stores (O009/GAP013), blocks non-admin writes to official stores, and stores ONLY locally redacted text in MySQL", async () => {
      const principalCaller = callRag(makeCtx({ id: principalAId, name: "مدير المدرسة أ" }));
      const storesRes = await principalCaller.listStores({ organizationId: orgAId });

      expect(storesRes.stores).toHaveLength(4);
      expect(storesRes.o009Closed).toBe(true);
      expect(storesRes.gap013Closed).toBe(true);
      const moeStore = storesRes.stores.find(s => s.kind === "moe_regulations_1448");
      const etecStore = storesRes.stores.find(s => s.kind === "etec_evidence_rubrics");
      expect(moeStore?.documentsCount).toBeGreaterThanOrEqual(3);
      expect(etecStore?.documentsCount).toBeGreaterThanOrEqual(1);

      // Non-admin CANNOT ingest into global official MoE store
      await expect(
        principalCaller.ingestDocument({
          storeKind: "moe_regulations_1448",
          titleAr: "محاولة إدخال رسمي",
          sourceLabelAr: "غير مصرح",
          rawText: "نص تجريبي غير مصرح للمخزن الرسمي المعتمد.",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Org A ingests a school template containing raw PII + medical diagnosis
      const rawSchoolText =
        `خطة المدرسة التشغيلية ${runTag} لمؤشر 1-1-1-1: مسؤول الخطة يحمل هوية 1045678912 ` +
        `وإقامة ٢٠٩٨٧٦٥٤٣٢ وجوال 0559876543 وآيبان SA03 8000 0000 6080 1016 7519 ` +
        `وبريد principal.a@school.sa وملاحظة طبية الربو والسكري.`;

      const ingested = await principalCaller.ingestDocument({
        storeKind: "school_operational_templates",
        organizationId: orgAId,
        titleAr: `الخطة التشغيلية ${runTag} (هوية 1045678912)`,
        sourceKind: "school_template",
        sourceLabelAr: `نماذج المدرسة أ — ${runTag}`,
        rawText: rawSchoolText,
        faceBlurApplied: true,
        facesDetectedCount: 2,
      });
      createdDocIds.push(ingested.documentId);

      expect(ingested.egressClean).toBe(true);
      expect(ingested.faceBlurApplied).toBe(true);
      expect(ingested.redactionStats.nationalIds).toBeGreaterThanOrEqual(2);
      expect(ingested.redactionStats.saudiMobiles).toBeGreaterThanOrEqual(1);
      expect(ingested.redactionStats.ibans).toBeGreaterThanOrEqual(1);
      expect(ingested.redactionStats.emails).toBeGreaterThanOrEqual(1);
      expect(ingested.redactionStats.medicalDiagnoses).toBeGreaterThanOrEqual(2);

      // Verify raw PII was NEVER persisted in MySQL `rag_knowledge_documents`!
      const db = await getDb();
      const [dbRow] = await db!
        .select()
        .from(ragKnowledgeDocuments)
        .where(eq(ragKnowledgeDocuments.id, ingested.documentId))
        .limit(1);
      expect(dbRow).toBeDefined();
      expect(() =>
        assertPdplEgressClean({
          titleAr: dbRow!.titleAr,
          redactedText: dbRow!.redactedText,
          redactedChunksJson: dbRow!.redactedChunksJson,
        }),
      ).not.toThrow();
      expect(dbRow!.redactedText).not.toContain("1045678912");
      expect(dbRow!.redactedText).not.toContain("0559876543");
      expect(dbRow!.redactedText).not.toContain("SA03");
      expect(dbRow!.redactedText).not.toContain("principal.a@school.sa");
      expect(dbRow!.redactedText).not.toContain("الربو");
      expect(dbRow!.redactedText).not.toContain("السكري");
    });

    it("enforces strict 4-store tenant/private isolation & cross-org / suspended-member IDOR negatives", async () => {
      const teacherACaller = callRag(makeCtx({ id: teacherAId, name: "المعلم أ" }));
      const teacherBCaller = callRag(makeCtx({ id: teacherBId, name: "المعلم ب" }));
      const suspendedCaller = callRag(makeCtx({ id: suspendedUserId, name: "عضو موقوف أ" }));

      // Teacher A ingests into teacher_private_corpus
      const privateDoc = await teacherACaller.ingestDocument({
        storeKind: "teacher_private_corpus",
        titleAr: `حقيبة خاصة للمعلم أ ${runTag}`,
        sourceKind: "teacher_upload",
        sourceLabelAr: "مسودة خاصة للمعلم أ",
        rawText: `كلمة سرية فريدة لحقيبة المعلم أ فقط: زبرجد_${runTag} مع خطة درس الكسور العشرية.`,
      });
      createdDocIds.push(privateDoc.documentId);

      // Teacher B CANNOT list or search Teacher A's private doc
      const listB = await teacherBCaller.listDocuments({ storeKind: "teacher_private_corpus" });
      expect(listB.documents.some(d => d.id === privateDoc.documentId)).toBe(false);

      const queryB = await teacherBCaller.queryWithCitations({
        query: `زبرجد_${runTag}`,
        stores: ["teacher_private_corpus"],
        useAiSynthesis: false,
      });
      expect(queryB.citations.some(c => c.documentId === privateDoc.documentId)).toBe(false);

      // Teacher B CANNOT delete Teacher A's private doc
      await expect(
        teacherBCaller.deleteDocument({ documentId: privateDoc.documentId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org IDOR: Org B owner (teacherB) CANNOT list/ingest/query/delete in Org A
      await expect(
        teacherBCaller.listStores({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        teacherBCaller.listDocuments({
          storeKind: "school_operational_templates",
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        teacherBCaller.ingestDocument({
          storeKind: "school_operational_templates",
          organizationId: orgAId,
          titleAr: "اختراق مدرسة أ",
          sourceLabelAr: "مدرسة ب",
          rawText: "محاولة حقن نص في مخزن مدرسة أخرى.",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        teacherBCaller.queryWithCitations({
          query: "الخطة التشغيلية",
          stores: ["school_operational_templates"],
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Suspended membership CANNOT access Org A's school store
      await expect(
        suspendedCaller.listStores({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        suspendedCaller.queryWithCitations({
          query: "الخطة التشغيلية",
          stores: ["school_operational_templates"],
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("pdpl-egress-spy: intercepts outgoing invokeAiRouter2026 payload proving ZERO raw PII/medical terms ever escape", async () => {
      const capturedPayloads: Array<{ prompt: unknown; systemInstruction?: string }> = [];
      setRagAiInvokerForTests(async input => {
        capturedPayloads.push({
          prompt: input.prompt,
          systemInstruction: input.systemInstruction,
        });
        return {
          id: `spy-${runTag}`,
          created: Math.floor(Date.now() / 1000),
          model: "gemini-helium",
          storeDisabled: true,
          taskClass: input.taskClass ?? "fast_draft",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content:
                  "بناءً على [مصدر 1] تُبنى الخطة التشغيلية وفق مؤشر 1-1-1-1 وتعتمد من مدير المدرسة.",
              },
              finish_reason: "stop",
            },
          ],
        };
      });

      const principalCaller = callRag(makeCtx({ id: principalAId, name: "مدير المدرسة أ" }));
      const poisonedQuery =
        `ما ضوابط الخطة التشغيلية 1-1-1-1 ومؤشرات 49/50/52 للطالب بهوية 1099887766 ` +
        `وإقامة ٢١١٢٢٣٣٤٤٥ وجوال 0551122334 و +966 50 444 5566 وآيبان SA03 8000 0000 6080 1016 7519 ` +
        `وبريد secret.parent@domain.sa المصاب بـ الربو و السكري و epilepsy؟`;

      const res = await principalCaller.queryWithCitations({
        query: poisonedQuery,
        stores: ["moe_regulations_1448", "etec_evidence_rubrics", "school_operational_templates"],
        organizationId: orgAId,
        useAiSynthesis: true,
      });

      expect(res.egressClean).toBe(true);
      expect(res.externalAiCalled).toBe(true);
      expect(res.executionMode).toBe("ai_grounded_redacted");
      expect(res.citations.length).toBeGreaterThanOrEqual(1);
      expect(capturedPayloads).toHaveLength(1);

      // MANDATORY `pdpl-egress-spy` ASSERTION ON INTERCEPTED PAYLOAD
      const scan = scanPayloadForPdplViolations(capturedPayloads[0]);
      expect(scan.clean).toBe(true);
      expect(scan.violations).toEqual([]);
      expect(() => assertPdplEgressClean(capturedPayloads[0], "spy-test")).not.toThrow();

      const serializedOutgoing = JSON.stringify(capturedPayloads[0]);
      for (const secret of [
        "1099887766",
        "٢١١٢٢٣٣٤٤٥",
        "2112233445",
        "0551122334",
        "444 5566",
        "SA03",
        "6080 1016 7519",
        "secret.parent@domain.sa",
        "الربو",
        "السكري",
        "epilepsy",
      ]) {
        expect(serializedOutgoing).not.toContain(secret);
      }

      // Verify anonymized audit log stored in MySQL `rag_query_audit_logs`
      expect(res.auditLogId).toBeGreaterThan(0);
      const db = await getDb();
      const [auditRow] = await db!
        .select()
        .from(ragQueryAuditLogs)
        .where(eq(ragQueryAuditLogs.id, res.auditLogId!))
        .limit(1);
      expect(auditRow).toBeDefined();
      expect(auditRow!.egressClean).toBe(true);
      expect(auditRow!.externalAiCalled).toBe(true);
      expect(auditRow!.queryRedactionsCount).toBeGreaterThanOrEqual(6);
      expect(auditRow!.queryHashSha256).toHaveLength(64);
    });

    it("enforces S-04 AI Opt-Out (org-level & user-level): forces 0 external AI calls and returns local grounded citations", async () => {
      const db = await getDb();
      // Enable org-wide AI Opt-Out for Org A
      await db!.insert(orgGovernancePolicies).values({
        scopeType: "organization",
        scopeKey: `org:${orgAId}`,
        organizationId: orgAId,
        userId: null,
        aiProcessingOptOut: true,
        aiOptOutReasonAr: "تفعيل الوضع المحلي الحتمي بالكامل للمدرسة أ",
        updatedByUserId: principalAId,
      });

      const spyCalls: unknown[] = [];
      setRagAiInvokerForTests(async input => {
        spyCalls.push(input);
        throw new Error("SHOULD_NEVER_BE_CALLED_WHEN_AI_OPTED_OUT");
      });

      const principalCaller = callRag(makeCtx({ id: principalAId, name: "مدير المدرسة أ" }));
      const optOutQuery = await principalCaller.queryWithCitations({
        query: "مؤشرات هيئة تقويم التعليم 49 و 50 و 52 والخطة التشغيلية 1-1-1-1",
        stores: ["etec_evidence_rubrics", "school_operational_templates"],
        organizationId: orgAId,
        useAiSynthesis: true,
      });

      expect(spyCalls).toHaveLength(0);
      expect(optOutQuery.aiOptOutActive).toBe(true);
      expect(optOutQuery.externalAiCalled).toBe(false);
      expect(optOutQuery.executionMode).toBe("ai_opt_out_local_only");
      expect(optOutQuery.egressClean).toBe(true);
      expect(optOutQuery.citations.length).toBeGreaterThanOrEqual(1);

      // External File Search sync must be rejected when opted out
      await expect(
        principalCaller.ingestDocument({
          storeKind: "school_operational_templates",
          organizationId: orgAId,
          titleAr: "مستند محظور مزامنته خارجياً",
          sourceLabelAr: "مدرسة أ",
          rawText: "نص محلي لا يجوز إرساله لمزود خارجي أثناء تفعيل خيار AI Opt-Out.",
          requireExternalFileSearchSync: true,
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // Defense-in-depth (P1 #2): active member of opted-out Org A querying global/private
      // stores WITHOUT passing `organizationId` MUST STILL have 0 external AI calls!
      const teacherACaller = callRag(makeCtx({ id: teacherAId, name: "المعلم أ" }));
      const omittedOrgQuery = await teacherACaller.queryWithCitations({
        query: "الدليل الإرشادي للأداء الوظيفي 1448 ومؤشرات 49/50/52",
        stores: ["moe_regulations_1448", "etec_evidence_rubrics", "teacher_private_corpus"],
        useAiSynthesis: true,
      });
      expect(spyCalls).toHaveLength(0);
      expect(omittedOrgQuery.aiOptOutActive).toBe(true);
      expect(omittedOrgQuery.externalAiCalled).toBe(false);
      expect(omittedOrgQuery.executionMode).toBe("ai_opt_out_local_only");
      expect(omittedOrgQuery.egressClean).toBe(true);
      expect(omittedOrgQuery.citations.length).toBeGreaterThanOrEqual(1);

      // External File Search sync must be rejected when opted out (even without organizationId)
      await expect(
        teacherACaller.ingestDocument({
          storeKind: "teacher_private_corpus",
          titleAr: "مستند خاص محظور مزامنته بسبب سياسة المدرسة",
          sourceLabelAr: "حقيبة المعلم أ",
          rawText: "نص خاص لا يجوز إرساله لمزود خارجي لأن المدرسة فعّلت AI Opt-Out.",
          requireExternalFileSearchSync: true,
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // User-level AI Opt-Out for Teacher B also forces 0 external calls
      await db!.insert(orgGovernancePolicies).values({
        scopeType: "user",
        scopeKey: `user:${teacherBId}`,
        organizationId: null,
        userId: teacherBId,
        aiProcessingOptOut: true,
        aiOptOutReasonAr: "إيقاف فردي للذكاء الخارجي",
        updatedByUserId: teacherBId,
      });

      const teacherBCaller = callRag(makeCtx({ id: teacherBId, name: "المعلم ب" }));
      const userOptOutRes = await teacherBCaller.queryWithCitations({
        query: "الدليل الإرشادي للأداء الوظيفي 1448",
        stores: ["moe_regulations_1448"],
        useAiSynthesis: true,
      });
      expect(spyCalls).toHaveLength(0);
      expect(userOptOutRes.aiOptOutActive).toBe(true);
      expect(userOptOutRes.externalAiCalled).toBe(false);
      expect(userOptOutRes.executionMode).toBe("ai_opt_out_local_only");
      expect(userOptOutRes.citations.length).toBeGreaterThanOrEqual(1);
    });

    it("previewRedactionAndFaceBlur executes 100% locally with synthetic demo & custom RGBA buffer", async () => {
      const caller = callRag(makeCtx({ id: adminUserId, name: "مشرف المنصة", role: "admin" }));
      const demo = await caller.previewRedactionAndFaceBlur({
        sampleText: "هوية 1023456789 جوال 0551234567 آيبان SA0380000000608010167519 مرض الربو",
        runSyntheticFaceDemo: true,
      });

      expect(demo.egressClean).toBe(true);
      expect(demo.externalCloudCalls).toBe(0);
      expect(demo.textRedaction.redactionsCount).toBeGreaterThanOrEqual(4);
      expect(demo.textRedaction.redactedText).not.toContain("1023456789");
      expect(demo.textRedaction.redactedText).not.toContain("SA0380000000608010167519");
      expect(demo.textRedaction.redactedText).not.toContain("الربو");
      expect(demo.faceBlurSummary).not.toBeNull();
      expect(demo.faceBlurSummary!.externalCloudCalls).toBe(0);
      expect(demo.faceBlurSummary!.facesDetected).toBeGreaterThanOrEqual(1);
      expect(demo.faceBlurSummary!.afterSha256).not.toBe(demo.faceBlurSummary!.beforeSha256);
      expect(demo.blurredRgbaBase64).toBeTruthy();

      // Verify SHA-256 of returned blurred RGBA matches summary.afterSha256
      const decoded = Buffer.from(demo.blurredRgbaBase64!, "base64");
      expect(createHash("sha256").update(decoded).digest("hex")).toBe(
        demo.faceBlurSummary!.afterSha256,
      );
    });
  },
);

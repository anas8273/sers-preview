import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  mediaCreditAccounts,
  mediaCreditLedger,
  mediaGenerationJobs,
  sharedMediaLibrary,
} from "../drizzle/v8-s16-media-studio";
import {
  MEDIA_CREDIT_COSTS,
  MEDIA_PROVIDER_MODELS,
  MEDIA_STUDIO_TOOLS,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SERS_MEDIA_STARTER_CREDITS,
  SHARED_COMMUNITY_MEDIA_SEEDS,
} from "../shared/v8-s16-media-studio-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";

function makeAuthCtx(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s16-test-${user.id}`,
      name: user.name,
      email: `s16-${user.id}@sers.test`,
      role: user.role ?? "user",
      loginMethod: "standalone",
      signatureAssetId: null,
      signatureDataUrl: null,
      preferredVisualThemeId: null,
      preferredNumeralMode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function callMediaStudio(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}) {
  return appRouter.createCaller(makeAuthCtx(user)).mediaStudio;
}

// ─── 1. Hermetic Contract & Seed Integrity Tests ─────────────────────────────

describe("v8.3-S16 Gemini Media Studio — Hermetic Contracts & Seeds", () => {
  it("matches exact weighted credit costs, Gemini models, retention constants, and zero banned terms", () => {
    expect(MEDIA_CREDIT_COSTS).toEqual({
      svg_infographic: 3,
      video_clip_10s: 25,
      arabic_tts: 2,
      lesson_transcribe: 5,
    });
    expect(MEDIA_PROVIDER_MODELS).toEqual({
      svg_infographic: "gemini-nano-banana-3",
      video_clip_10s: "gemini-omni-1.2-flash",
      arabic_tts: "gemini-3.8-flash-tts",
      lesson_transcribe: "gemini-transcribe-1",
    });
    expect(SERS_MEDIA_STARTER_CREDITS).toBe(100);
    expect(SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS).toBe(24);
    expect(MEDIA_STUDIO_TOOLS).toHaveLength(4);
    expect(SHARED_COMMUNITY_MEDIA_SEEDS).toHaveLength(6);

    const kindsCovered = new Set(SHARED_COMMUNITY_MEDIA_SEEDS.map((s) => s.mediaKind));
    expect(kindsCovered.size).toBe(4);

    for (const seed of SHARED_COMMUNITY_MEDIA_SEEDS) {
      expect(seed.creditCost).toBe(0);
      if (seed.sanitizedPayload.kind === "arabic_tts") {
        expect(seed.sanitizedPayload.audioDataUri.startsWith("data:audio/wav;base64,")).toBe(true);
        const raw = Buffer.from(
          seed.sanitizedPayload.audioDataUri.slice("data:audio/wav;base64,".length),
          "base64",
        );
        expect(raw.subarray(0, 4).toString("ascii")).toBe("RIFF");
        expect(raw.subarray(8, 12).toString("ascii")).toBe("WAVE");
      }
      if (seed.sanitizedPayload.kind === "video_clip_10s") {
        expect(seed.sanitizedPayload.webvttAr.startsWith("WEBVTT")).toBe(true);
        expect(seed.sanitizedPayload.scenes).toHaveLength(3);
      }
      if (seed.sanitizedPayload.kind === "lesson_transcribe") {
        expect(seed.sanitizedPayload.exitTicketQuestionsAr).toHaveLength(5);
      }
    }

    const serialized = JSON.stringify({
      MEDIA_STUDIO_TOOLS,
      SHARED_COMMUNITY_MEDIA_SEEDS,
    });
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL Atomic Credit Ledger, Refund, Shared Library & IDOR Tests ─

const HAS_DB = Boolean(process.env.DATABASE_URL);

describe.skipIf(!HAS_DB)(
  "v8.3-S16 Gemini Media Studio — Live MySQL Atomic Ledger, Refund, Shared Library & IDOR",
  () => {
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];
    const createdSharedAssetIds: number[] = [];

    let teacherA: { id: number; name: string };
    let teacherB: { id: number; name: string };
    let raceTeacher: { id: number; name: string };
    let orgAId: number;

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("Database unavailable for live MySQL S16 tests");

      const suffix = randomUUID().slice(0, 8);

      const insertUser = async (name: string) => {
        const res = await db.insert(users).values({
          openId: `s16-live-${suffix}-${randomUUID().slice(0, 6)}`,
          name,
          email: `s16-${suffix}-${randomUUID().slice(0, 5)}@sers.test`,
          role: "user",
          loginMethod: "standalone",
        });
        const id = Number(
          (Array.isArray(res) ? res[0] : res)?.insertId ?? 0,
        );
        createdUserIds.push(id);
        return { id, name };
      };

      teacherA = await insertUser("معلم اختبار S16 أ");
      teacherB = await insertUser("معلم اختبار S16 ب");
      raceTeacher = await insertUser("معلم اختبار التزامن S16");

      const orgRes = await db.insert(organizations).values({
        name: `مدرسة اختبار S16 ${suffix}`,
        slug: `s16-org-${suffix}`,
        type: "school",
        ownerUserId: teacherA.id,
      });
      orgAId = Number(
        (Array.isArray(orgRes) ? orgRes[0] : orgRes)?.insertId ?? 0,
      );
      createdOrgIds.push(orgAId);

      await db.insert(memberships).values({
        organizationId: orgAId,
        userId: teacherA.id,
        role: "owner",
        status: "active",
      });
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      if (createdSharedAssetIds.length > 0) {
        await db
          .delete(sharedMediaLibrary)
          .where(inArray(sharedMediaLibrary.id, createdSharedAssetIds));
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds));
        await db
          .delete(mediaGenerationJobs)
          .where(inArray(mediaGenerationJobs.ownerUserId, createdUserIds));
        await db
          .delete(mediaCreditAccounts)
          .where(inArray(mediaCreditAccounts.userId, createdUserIds));
      }
      if (createdOrgIds.length > 0) {
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("initializes starter wallet (100 credits) with grant ledger row and supports bounded top-up", async () => {
      const caller = callMediaStudio(teacherA);
      const initial = await caller.getWalletAndLedger();

      expect(initial.wallet.balanceCredits).toBe(100);
      expect(initial.wallet.reservedCredits).toBe(0);
      expect(initial.wallet.lifetimeDebitedCredits).toBe(0);
      expect(initial.wallet.lifetimeRefundedCredits).toBe(0);
      expect(initial.ledger.some((e) => e.entryType === "grant" && e.amountCredits === 100)).toBe(true);

      const topped = await caller.topUpCredits({
        amountCredits: 20,
        reasonAr: "شحن اختباري لوحدة S16",
      });
      expect(topped.wallet.balanceCredits).toBe(120);
      expect(topped.ledgerEntry.entryType).toBe("topup");
      expect(topped.ledgerEntry.amountCredits).toBe(20);
    });

    it("generates all 4 media kinds with weighted debits, 24h raw audio purge, and clean reserve+commit ledger", async () => {
      const caller = callMediaStudio(teacherA);
      const before = await caller.getWalletAndLedger();
      const startBalance = before.wallet.balanceCredits;

      const svgRes = await caller.generateMedia({
        mediaKind: "svg_infographic",
        promptAr: "إنفوجرافيك عن دورة الماء في الطبيعة للعلوم",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
      });
      expect(svgRes.refunded).toBe(false);
      expect(svgRes.job.status).toBe("succeeded");
      expect(svgRes.job.creditCost).toBe(3);
      expect(svgRes.job.outputPayload?.kind).toBe("svg_infographic");

      const ttsRes = await caller.generateMedia({
        mediaKind: "arabic_tts",
        promptAr: "شرح صوتي قصير لمفهوم الكسور في الرياضيات",
        subjectAr: "الرياضيات",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
        speakerMode: "single_teacher",
      });
      expect(ttsRes.refunded).toBe(false);
      expect(ttsRes.job.creditCost).toBe(2);
      expect(ttsRes.job.outputPayload?.kind).toBe("arabic_tts");

      const sttRes = await caller.generateMedia({
        mediaKind: "lesson_transcribe",
        promptAr:
          "شرحنا اليوم الخلية والتمثيل الضوئي واستعددنا لاختبارات نافس بمشاركة الطالب أحمد الشمري هوية:1023456789",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة المتوسطة",
      });
      expect(sttRes.refunded).toBe(false);
      expect(sttRes.job.creditCost).toBe(5);
      expect(sttRes.job.outputPayload?.kind).toBe("lesson_transcribe");
      expect(sttRes.job.piiRedactedCount).toBeGreaterThan(0);
      expect(sttRes.job.promptRedactedAr).not.toContain("1023456789");
      expect(sttRes.job.rawAudioExpiresAtIso).not.toBeNull();
      const purgeDeltaHours =
        (new Date(sttRes.job.rawAudioExpiresAtIso!).getTime() - Date.now()) /
        (1000 * 60 * 60);
      expect(purgeDeltaHours).toBeGreaterThan(23.5);
      expect(purgeDeltaHours).toBeLessThanOrEqual(24.5);

      const videoRes = await caller.generateMedia({
        mediaKind: "video_clip_10s",
        promptAr: "مقطع كرتوني يشرح الدائرة الكهربائية البسيطة",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة المتوسطة",
      });
      expect(videoRes.refunded).toBe(false);
      expect(videoRes.job.creditCost).toBe(25);
      expect(videoRes.job.outputPayload?.kind).toBe("video_clip_10s");

      const after = await caller.getWalletAndLedger({ limit: 50 });
      expect(after.wallet.balanceCredits).toBe(startBalance - (3 + 2 + 5 + 25));
      expect(after.wallet.reservedCredits).toBe(0);
      expect(after.wallet.lifetimeDebitedCredits).toBe(35);

      const commitKeys = after.ledger
        .filter((e) => e.entryType === "commit")
        .map((e) => e.idempotencyKey);
      expect(commitKeys).toContain(`commit:${svgRes.job.id}`);
      expect(commitKeys).toContain(`commit:${ttsRes.job.id}`);
      expect(commitKeys).toContain(`commit:${sttRes.job.id}`);
      expect(commitKeys).toContain(`commit:${videoRes.job.id}`);
    });

    it("guarantees 100% atomic auto-refund on provider failure (balance restored, reserved=0, refund ledger written)", async () => {
      const caller = callMediaStudio(teacherA);
      const before = await caller.getWalletAndLedger();

      const failed = await caller.generateMedia({
        mediaKind: "video_clip_10s",
        promptAr: "اختبار استرداد ذري عند تعطل المزوّد",
        subjectAr: "الفيزياء",
        gradeBandAr: "المرحلة الثانوية — المسار العام",
        simulateFailure: "provider_timeout",
      });

      expect(failed.refunded).toBe(true);
      expect(failed.job.status).toBe("failed_refunded");
      expect(failed.job.failureCode).toBe("provider_timeout");
      expect(failed.job.failureMessageAr).toBeTruthy();

      expect(failed.wallet.balanceCredits).toBe(before.wallet.balanceCredits);
      expect(failed.wallet.reservedCredits).toBe(0);
      expect(failed.wallet.lifetimeRefundedCredits).toBe(
        before.wallet.lifetimeRefundedCredits + 25,
      );

      const after = await caller.getWalletAndLedger({ limit: 50 });
      const reserveEntry = after.ledger.find(
        (e) => e.idempotencyKey === `reserve:${failed.job.id}`,
      );
      const refundEntry = after.ledger.find(
        (e) => e.idempotencyKey === `refund:${failed.job.id}`,
      );
      expect(reserveEntry?.entryType).toBe("reserve");
      expect(reserveEntry?.amountCredits).toBe(25);
      expect(refundEntry?.entryType).toBe("refund");
      expect(refundEntry?.amountCredits).toBe(25);
      expect(refundEntry?.balanceAfter).toBe(before.wallet.balanceCredits);
      expect(refundEntry?.reservedAfter).toBe(0);
    });

    it("enforces InnoDB FOR UPDATE concurrency safety: 25-credit wallet with 3 concurrent 25-credit jobs -> exactly 1 succeeds & 2 fail CONFLICT", async () => {
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      const caller = callMediaStudio(raceTeacher);

      // Initialize wallet then clamp balance to exactly 25 credits
      const init = await caller.getWalletAndLedger();
      await db
        .update(mediaCreditAccounts)
        .set({
          balanceCredits: 25,
          reservedCredits: 0,
          lifetimeDebitedCredits: 0,
          lifetimeRefundedCredits: 0,
        })
        .where(eq(mediaCreditAccounts.id, init.wallet.id));

      const results = await Promise.allSettled([
        caller.generateMedia({
          mediaKind: "video_clip_10s",
          promptAr: "سباق التزامن رقم 1 — الكسور المتكافئة",
          subjectAr: "الرياضيات",
          gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
        }),
        caller.generateMedia({
          mediaKind: "video_clip_10s",
          promptAr: "سباق التزامن رقم 2 — الكسور المتكافئة",
          subjectAr: "الرياضيات",
          gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
        }),
        caller.generateMedia({
          mediaKind: "video_clip_10s",
          promptAr: "سباق التزامن رقم 3 — الكسور المتكافئة",
          subjectAr: "الرياضيات",
          gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
        }),
      ]);

      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof caller.generateMedia>>> =>
          r.status === "fulfilled",
      );
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(fulfilled[0]!.value.job.status).toBe("succeeded");
      expect(fulfilled[0]!.value.refunded).toBe(false);

      expect(rejected).toHaveLength(2);
      for (const r of rejected) {
        expect((r.reason as { code?: string })?.code).toBe("CONFLICT");
      }

      const finalState = await caller.getWalletAndLedger();
      expect(finalState.wallet.balanceCredits).toBe(0);
      expect(finalState.wallet.reservedCredits).toBe(0);
      expect(finalState.wallet.lifetimeDebitedCredits).toBe(25);
    });

    it("blocks publishing unapproved jobs (412), scrubs PII on publish, blocks duplicate publish (409), and clones shared assets at 0 credits", async () => {
      const callerA = callMediaStudio(teacherA);
      const callerB = callMediaStudio(teacherB);

      const generated = await callerA.generateMedia({
        mediaKind: "svg_infographic",
        promptAr: "إنفوجرافيك عن حالات المادة الثلاث الصلبة والسائلة والغازية",
        subjectAr: "العلوم",
        gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
      });

      // 1) Unapproved job MUST be rejected with PRECONDITION_FAILED (412)
      await expect(
        callerA.publishToSharedLibrary({
          jobId: generated.job.id,
          titleAr: "حالات المادة الثلاث",
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // 2) Approve job then publish with injected Saudi PII
      const approved = await callerA.approveJob({ jobId: generated.job.id });
      expect(approved.teacherApproved).toBe(true);

      const published = await callerA.publishToSharedLibrary({
        jobId: generated.job.id,
        titleAr:
          "حالات المادة — الطالب سعود القحطاني هوية:1098765432 جوال 0551234567 مدرسة الرواد",
        tags: ["العلوم", "حالات المادة"],
      });
      createdSharedAssetIds.push(published.asset.id);

      expect(published.asset.creditCost).toBe(0);
      expect(published.asset.piiScrubbedVerified).toBe(true);
      expect(published.piiRedactedOnPublish).toBeGreaterThan(0);
      expect(published.asset.titleAr).not.toContain("1098765432");
      expect(published.asset.titleAr).not.toContain("0551234567");

      // 3) Duplicate publish of same sourceJobId MUST fail with CONFLICT (409)
      await expect(
        callerA.publishToSharedLibrary({
          jobId: generated.job.id,
          titleAr: "محاولة نشر مكررة",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // 4) List shared library includes 6 auto-seeded assets + newly published asset
      const libraryAll = await callerB.listSharedLibrary();
      expect(libraryAll.length).toBeGreaterThanOrEqual(7);
      const seededKeys = libraryAll
        .map((a) => a.seedKey)
        .filter((k): k is string => k !== null);
      expect(seededKeys.length).toBeGreaterThanOrEqual(6);

      // 5) Teacher B reuses shared asset at ZERO credits!
      const bWalletBefore = await callerB.getWalletAndLedger();
      const reused = await callerB.reuseSharedAsset({
        assetId: published.asset.id,
      });

      expect(reused.creditsDebited).toBe(0);
      expect(reused.clonedJob.creditCost).toBe(0);
      expect(reused.clonedJob.status).toBe("succeeded");
      expect(reused.clonedJob.teacherApproved).toBe(true);
      expect(reused.clonedJob.ownerUserId).toBe(teacherB.id);
      expect(reused.asset.reuseCount).toBe(1);
      expect(reused.wallet.balanceCredits).toBe(bWalletBefore.wallet.balanceCredits);

      const bWalletAfter = await callerB.getWalletAndLedger();
      expect(bWalletAfter.wallet.balanceCredits).toBe(
        bWalletBefore.wallet.balanceCredits,
      );

      // 6) Upvote increments count
      const upvoted = await callerB.upvoteSharedAsset({
        assetId: published.asset.id,
      });
      expect(upvoted.upvotesCount).toBe(1);
    });

    it("enforces strict cross-user and cross-org IDOR isolation across all endpoints", async () => {
      const callerA = callMediaStudio(teacherA);
      const callerB = callMediaStudio(teacherB);

      // Teacher A creates an org-scoped job
      const orgJob = await callerA.generateMedia({
        organizationId: orgAId,
        mediaKind: "arabic_tts",
        promptAr: "شرح صوتي مدرسي حول السلامة المرورية",
        subjectAr: "الدراسات الاجتماعية",
        gradeBandAr: "المرحلة المتوسطة",
      });
      expect(orgJob.job.organizationId).toBe(orgAId);

      // Teacher B (NOT member of orgA) is blocked on every org-scoped endpoint
      await expect(
        callerB.getStudioConfig({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerB.getWalletAndLedger({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerB.topUpCredits({ organizationId: orgAId, amountCredits: 10 }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerB.generateMedia({
          organizationId: orgAId,
          mediaKind: "arabic_tts",
          promptAr: "محاولة وصول غير مصرح بها للمدرسة",
          subjectAr: "العلوم",
          gradeBandAr: "المرحلة المتوسطة",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerB.listJobs({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Teacher B cannot approve or publish Teacher A's job (cross-user IDOR)
      await expect(
        callerB.approveJob({ jobId: orgJob.job.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        callerB.publishToSharedLibrary({
          jobId: orgJob.job.id,
          titleAr: "محاولة سرقة نشر",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Teacher A's org wallet is isolated from personal wallet
      const orgWallet = await callerA.getWalletAndLedger({
        organizationId: orgAId,
      });
      expect(orgWallet.wallet.organizationId).toBe(orgAId);
      expect(orgWallet.wallet.balanceCredits).toBe(98);

      const personalJobs = await callerA.listJobs();
      expect(personalJobs.some((j) => j.id === orgJob.job.id)).toBe(false);

      const orgJobs = await callerA.listJobs({ organizationId: orgAId });
      expect(orgJobs.some((j) => j.id === orgJob.job.id)).toBe(true);
    });
  },
);

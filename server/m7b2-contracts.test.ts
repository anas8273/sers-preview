import { describe, expect, it, vi } from "vitest";
import {
  admCorrespondence,
  inventoryItems,
  inventoryTransactions,
  surveyPolls,
  surveyResponses,
} from "../drizzle/school-modules";
import { normalizeArabicScoreText } from "../shared/m7a-diagnostics-contracts";
import {
  assertInventoryInvariant,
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
  TRAINING_KIT_REDACTED_PLACEHOLDER,
  validateCorrespondenceInput,
  type InventoryBalanceState,
} from "../shared/m7b-support-contracts";
import { containsAnswerKeyText } from "./pptx-exporter";
import { SCHOOL_MODULE_METADATA } from "../shared/school-modules-contracts";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { registerSupportRoleDiscoveryProvider } from "./m7b-support-db";

describe("M7b-2 Drizzle schema exports & SCHOOL_MODULE_METADATA routes", () => {
  it("exports inventory_items, inventory_transactions, adm_correspondence, survey_polls, and survey_responses", () => {
    expect(inventoryItems).toBeDefined();
    expect(inventoryTransactions).toBeDefined();
    expect(admCorrespondence).toBeDefined();
    expect(surveyPolls).toBeDefined();
    expect(surveyResponses).toBeDefined();
  });

  it("maps LAB-INV, LRC-INV, ADM-CORR, SURV-POLL, SAFE-LOG, THOUGHT-PLAN, and TRN-KIT to /modules/support?tab=...", () => {
    expect(SCHOOL_MODULE_METADATA["LAB-INV"]?.routePath).toBe("/modules/support?tab=lab-inv");
    expect(SCHOOL_MODULE_METADATA["LRC-INV"]?.routePath).toBe("/modules/support?tab=lrc-inv");
    expect(SCHOOL_MODULE_METADATA["ADM-CORR"]?.routePath).toBe("/modules/support?tab=adm-corr");
    expect(SCHOOL_MODULE_METADATA["SURV-POLL"]?.routePath).toBe("/modules/support?tab=surv-poll");
    expect(SCHOOL_MODULE_METADATA["SAFE-LOG"]?.routePath).toBe("/modules/support?tab=safe-log");
    expect(SCHOOL_MODULE_METADATA["THOUGHT-PLAN"]?.routePath).toBe("/modules/support?tab=safe-log");
    expect(SCHOOL_MODULE_METADATA["TRN-KIT"]?.routePath).toBe("/modules/support?tab=trn-kit");
  });

  it("exports duplicate-safe registerSupportRoleDiscoveryProvider", () => {
    expect(() => registerSupportRoleDiscoveryProvider()).not.toThrow();
  });
});

describe("M7b-2 LAB-INV & LRC-INV inventory state machine & invariants", () => {
  const emptyState: InventoryBalanceState = {
    openingBalance: 0,
    restockedQuantity: 0,
    availableBalance: 0,
    reservedQuantity: 0,
    issuedOutQuantity: 0,
    damagedQuantity: 0,
  };

  it("handles set_opening -> reserve -> cancel_reserve -> issue -> return -> broken/damaged keeping unreturned settlement exact", () => {
    let s = computeInventoryTransition(emptyState, "set_opening", 20);
    expect(s.availableBalance).toBe(20);

    s = computeInventoryTransition(s, "reserve", 5);
    expect(s.availableBalance).toBe(15);
    expect(s.reservedQuantity).toBe(5);

    s = computeInventoryTransition(s, "cancel_reserve", 5);
    expect(s.availableBalance).toBe(20);
    expect(s.reservedQuantity).toBe(0);

    s = computeInventoryTransition(s, "issue", 10);
    expect(s.availableBalance).toBe(10);
    expect(s.issuedOutQuantity).toBe(10);

    s = computeInventoryTransition(s, "return", 8);
    expect(s.availableBalance).toBe(18);
    expect(s.issuedOutQuantity).toBe(2);

    // Settling 2 unreturned issued units as broken keeps availableBalance at 18
    s = computeInventoryTransition(s, "broken", 2);
    expect(s.availableBalance).toBe(18);
    expect(s.issuedOutQuantity).toBe(0);
    expect(s.damagedQuantity).toBe(2);
    assertInventoryInvariant(s);

    // Additional standalone damage deducts from availableBalance
    s = computeInventoryTransition(s, "damaged", 3);
    expect(s.availableBalance).toBe(15);
    expect(s.damagedQuantity).toBe(5);
    assertInventoryInvariant(s);
  });

  it("throws INSUFFICIENT_STOCK conflict on over-issue, over-reserve, excess-damage, and validation error on over-return", () => {
    const s = computeInventoryTransition(emptyState, "set_opening", 3);
    expect(() => computeInventoryTransition(s, "issue", 5)).toThrow(SupportConflictError);
    expect(() => computeInventoryTransition(s, "reserve", 4)).toThrow(SupportConflictError);
    expect(() => computeInventoryTransition(s, "damaged", 4)).toThrow(SupportConflictError);

    const issued = computeInventoryTransition(s, "borrow", 2);
    expect(() => computeInventoryTransition(issued, "return", 3)).toThrow(
      SupportValidationError,
    );
  });
});

describe("M7b-2 ADM-CORR validation & confidential leave scoping", () => {
  it("requires non-empty registryNumber and enforces confidential leave RBAC", () => {
    expect(() => validateCorrespondenceInput({ registryNumber: "   " })).toThrow(
      SupportValidationError,
    );

    expect(
      canAccessCorrespondenceRecord({
        isConfidentialLeave: true,
        membershipRole: "member",
        actorUserId: 10,
        creatorUserId: 2,
        assignedToUserId: 3,
        activeRolePackIds: ["teacher-general"],
      }),
    ).toBe(false);

    expect(
      canAccessCorrespondenceRecord({
        isConfidentialLeave: true,
        membershipRole: "member",
        actorUserId: 10,
        creatorUserId: 2,
        assignedToUserId: 3,
        activeRolePackIds: ["admin-assistant"],
      }),
    ).toBe(true);

    // Generic org admin without assignment or synthetic support pack must NOT get ADM-CORR
    expect(
      canAccessCorrespondenceRecord({
        isConfidentialLeave: false,
        membershipRole: "admin",
        actorUserId: 10,
        creatorUserId: 2,
        assignedToUserId: 3,
        activeRolePackIds: [],
        syntheticRolePackIds: [],
      }),
    ).toBe(false);

    // Org owner (principal) retains unrestricted ADM-CORR access
    expect(
      canAccessCorrespondenceRecord({
        isConfidentialLeave: true,
        membershipRole: "owner",
        actorUserId: 10,
        creatorUserId: 2,
        assignedToUserId: 3,
        activeRolePackIds: [],
      }),
    ).toBe(true);
  });
});

describe("M7b-2 SURV-POLL, SAFE-LOG, TRN-KIT & M7a Bidi sanitizer contracts", () => {
  it("excludes incomplete/duplicate survey responses, handles null invitedCount, and strips anonymous tokens", () => {
    const withNullInvited = computeSurveyMetrics({
      invitedCount: null,
      responses: [{ score: 5, isComplete: true }],
    });
    expect(withNullInvited.validResponseCount).toBe(1);
    expect(withNullInvited.responseRatePercent).toBeNull();
    expect(withNullInvited.responseRateLabel).toBe("غير محسوبة");

    const with12 = computeSurveyMetrics({
      invitedCount: 12,
      responses: [
        ...Array.from({ length: 10 }, () => ({ score: 5, isComplete: true, isDuplicate: false })),
        { score: 1, isComplete: false, isDuplicate: false },
        { score: 1, isComplete: true, isDuplicate: true },
      ],
    });
    expect(with12.validResponseCount).toBe(10);
    expect(with12.responseRatePercent).toBe(83.3);
    expect(with12.satisfactionPercent).toBe(100);

    const stripped = stripAnonymousSurveyTokens(
      { respondentToken: "resp-1", answers: { q1: "ممتاز", respondentHash: "abc" } },
      true,
    );
    expect(JSON.stringify(stripped)).not.toContain("resp-1");
    expect(JSON.stringify(stripped)).not.toContain("respondentHash");

    const text = buildSurveyReportResultsText({
      title: "استبانة",
      validResponseCount: 10,
      invitedCount: 12,
      satisfactionPercent: 80,
      responseRatePercent: 83.3,
    });
    expect(text).toContain("80%");
    expect(text).toContain("10/12");
  });

  it("rejects null/missing evidence asset IDs for SAFE-LOG closure", () => {
    expect(() => resolveSafetyEvidenceAssetId({ proofAssetId: null })).toThrow(
      SupportValidationError,
    );
    expect(resolveSafetyEvidenceAssetId({ evidenceAssetId: 42 })).toBe(42);
  });

  it("builds 3 TRN-KIT variants from a single source and strips secret answer keys from learner & deck outputs", () => {
    const kit = {
      id: 7,
      organizationId: 1,
      title: "حقيبة ورشة القراءة",
      sessions: 3,
      activities: 4,
      trainerAnswerKey: "SECRET_KIT_KEY_1448",
      answerKeys: ["إجابة سرية للمدرب"],
    };

    const trainerSnap = buildTrainingKitSnapshot(kit, "TRN-TRAINER");
    expect(JSON.stringify(trainerSnap)).toContain("SECRET_KIT_KEY_1448");

    const learnerSnap = buildTrainingKitSnapshot(kit, "TRN-LEARNER");
    expect(JSON.stringify(learnerSnap)).not.toContain("SECRET_KIT_KEY_1448");
    expect(JSON.stringify(learnerSnap)).not.toContain("إجابة سرية للمدرب");

    const deck = buildTrainingKitDeckInput(kit);
    expect(deck.slides.length).toBeGreaterThanOrEqual(3); // + cover => >= 4 slides
    expect(JSON.stringify(deck)).not.toContain("SECRET_KIT_KEY_1448");
    expect(JSON.stringify(deck)).not.toContain("إجابة سرية للمدرب");

    const scrubbedObj = stripSecretKeysDeep(
      { trainerAnswerKey: "SECRET_KIT_KEY_1448", nested: { note: "إجابة سرية للمدرب" } },
      ["SECRET_KIT_KEY_1448", "إجابة سرية للمدرب"],
    );
    expect(JSON.stringify(scrubbedObj)).not.toContain("SECRET_KIT_KEY_1448");
    expect(JSON.stringify(scrubbedObj)).not.toContain("إجابة سرية للمدرب");
  });

  it("strips Arabic Letter Mark (U+061C) and Bidi Isolates (U+2066..U+2069) in normalizeArabicScoreText", () => {
    expect(normalizeArabicScoreText("\u061C\u2066٩٥٫٥\u2069")).toBe("95.5");
  });

  it("scrubs Bidi-interleaved secrets, prefix secrets, and targetAudience using a neutral non-triggering placeholder", () => {
    const secrets = collectTrainingKitSecrets({
      trainerAnswerKey: "SECRET",
      answerKeys: ["SECRET_KIT_KEY_1448", "إجابة سرية للمدرب"],
    });
    expect(secrets[0]).toBe("SECRET_KIT_KEY_1448");

    const obfuscated =
      "ورشة \u202ESECRET\u2066_KIT_KEY_1448\u2069 و إجابة\u061C سرية\u2066 للمدرب\u2069 للمعلمين";
    const scrubbed = scrubSecretsFromText(obfuscated, secrets);
    const stripped = scrubbed.replace(INVISIBLE_BOM_AND_BIDI_RE, "");
    expect(stripped).not.toContain("SECRET");
    expect(stripped).not.toContain("KIT_KEY_1448");
    expect(stripped).not.toContain("إجابة سرية للمدرب");
    expect(scrubbed).toContain(TRAINING_KIT_REDACTED_PLACEHOLDER);
    expect(scrubbed).toContain("ورشة");
    expect(scrubbed).toContain("للمعلمين");
    expect(containsAnswerKeyText(TRAINING_KIT_REDACTED_PLACEHOLDER)).toBe(false);

    // Reverse Bidi case: secret itself contains Bidi isolates while title text is clean
    const reverseScrubbed = scrubSecretsFromText(
      "عنوان SECRET_KIT_KEY_1448 نظيف",
      ["SECRET\u2066_KIT_KEY_1448\u2069"],
    );
    expect(reverseScrubbed).toBe(`عنوان ${TRAINING_KIT_REDACTED_PLACEHOLDER} نظيف`);

    const bidiKit = {
      id: 9,
      organizationId: 1,
      title: "ورشة SECRET\u2066_KIT_KEY_1448\u2069",
      targetAudience: "معلمون - SECRET_KIT_KEY_1448 - إجابة\u061C سرية\u2066 للمدرب\u2069",
      sessions: 3,
      activities: 4,
      trainerAnswerKey: "SECRET_KIT_KEY_1448",
      answerKeys: ["إجابة سرية للمدرب"],
    };
    const learnerJson = JSON.stringify(buildTrainingKitSnapshot(bidiKit, "TRN-LEARNER")).replace(
      INVISIBLE_BOM_AND_BIDI_RE,
      "",
    );
    expect(learnerJson).not.toContain("SECRET_KIT_KEY_1448");
    expect(learnerJson).not.toContain("إجابة سرية للمدرب");

    const deckJson = JSON.stringify(buildTrainingKitDeckInput(bidiKit)).replace(
      INVISIBLE_BOM_AND_BIDI_RE,
      "",
    );
    expect(deckJson).not.toContain("SECRET_KIT_KEY_1448");
    expect(deckJson).not.toContain("إجابة سرية للمدرب");
  });
});

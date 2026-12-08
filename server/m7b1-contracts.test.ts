import { describe, expect, it, vi } from "vitest";
import {
  memberships,
  organizations,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import {
  giftedNominations,
  specialistCaseEvents,
  specialistRecords,
  workAssignments,
} from "../drizzle/school-modules";
import {
  assertCanApplyBehaviorAction,
  buildBehaviorEventDedupeKey,
  buildSingleChildFamilySummary,
  buildSpedAiSuggestionDraft,
  computeBehaviorAggregateSummary,
  computeChildObservationProgress,
  computeGiftedNominationMetrics,
  evaluateBehaviorCase1447,
  normalizeChildObservationState,
  normalizeSpedIepInput,
  SpecialistConflictError,
  SpecialistValidationError,
} from "../shared/m7b-specialist-contracts";
import { SCHOOL_MODULE_METADATA } from "../shared/school-modules-contracts";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { evaluateAiDataPolicy, sanitizeMinorSpecialistPayload } from "./ai-data-policy";
import { AI_OPERATIONS } from "./ai-policy";
import { copyWorkToPersonalForUser } from "./domain-db";
import { registerSpecialistRoleDiscoveryProvider } from "./m7b-specialist-db";
import { createOutputForUser, OutputValidationError } from "./review-output-db";
import { isConfidentialMinorWork } from "./specialist-privacy";

describe("M7b-1 Drizzle schema exports & SCHOOL_MODULE_METADATA routes", () => {
  it("exports specialist_records, specialist_case_events, and gifted_nominations", () => {
    expect(specialistRecords).toBeDefined();
    expect(specialistCaseEvents).toBeDefined();
    expect(giftedNominations).toBeDefined();
  });

  it("maps BEH-CASE, OBS-CHILD, SPED-IEP, and GIFT-NOM to /modules/specialist?tab=...", () => {
    expect(SCHOOL_MODULE_METADATA["BEH-CASE"]?.routePath).toBe(
      "/modules/specialist?tab=beh-case",
    );
    expect(SCHOOL_MODULE_METADATA["OBS-CHILD"]?.routePath).toBe(
      "/modules/specialist?tab=obs-child",
    );
    expect(SCHOOL_MODULE_METADATA["SPED-IEP"]?.routePath).toBe(
      "/modules/specialist?tab=sped-iep",
    );
    expect(SCHOOL_MODULE_METADATA["GIFT-NOM"]?.routePath).toBe(
      "/modules/specialist?tab=gift-nom",
    );
  });
});

describe("M7b-1 BEH-CASE (1447H) contracts", () => {
  it("blocks discipline actions on unclassified absence under 1447H rules until classified", () => {
    const evalUnclassified = evaluateBehaviorCase1447({
      ruleBook: "1447",
      incidentType: "absence_unclassified",
    });
    expect(evalUnclassified.disciplineActionBlocked).toBe(true);
    expect(evalUnclassified.status).toBe("awaiting_absence_classification");

    expect(() =>
      assertCanApplyBehaviorAction(
        { disciplineActionBlocked: true },
        "discipline_action",
      ),
    ).toThrow(SpecialistConflictError);

    expect(() =>
      assertCanApplyBehaviorAction(
        { disciplineActionBlocked: true },
        "discipline_action",
        "unexcused",
      ),
    ).not.toThrow();
  });

  it("computes deterministic event dedupe keys and incident vs unique student counts", () => {
    expect(buildBehaviorEventDedupeKey(12, "classify_absence", "key-1")).toBe("key-1");
    expect(buildBehaviorEventDedupeKey(12, "classify_absence")).toBe(
      "beh:12:classify_absence",
    );

    const summary = computeBehaviorAggregateSummary([
      { moduleCode: "BEH-CASE", studentAliasCode: "STU-01" },
      { moduleCode: "BEH-CASE", studentAliasCode: "STU-01" },
      { moduleCode: "BEH-CASE", studentAliasCode: "STU-02" },
      { moduleCode: "HEALTH-NOTICE", studentAliasCode: "STU-03" },
    ]);
    expect(summary).toEqual({ incidentsCount: 3, uniqueStudentsCount: 2 });
  });
});

describe("M7b-1 OBS-CHILD (3-state) & single-child family summary contracts", () => {
  it("strictly excludes no_opportunity from both numerator and denominator while keeping in_progress in denominator", () => {
    expect(normalizeChildObservationState("achieved")).toBe("observed");
    expect(normalizeChildObservationState("observed")).toBe("observed");
    expect(normalizeChildObservationState("not_shown")).toBe("not_shown");
    expect(normalizeChildObservationState("in_progress")).toBe("not_shown");
    expect(normalizeChildObservationState("no_opportunity")).toBe("no_opportunity");

    const mixed = computeChildObservationProgress([
      { code: "I1", state: "achieved" },
      { code: "I2", state: "in_progress" },
      { code: "I3", state: "no_opportunity" },
    ]);
    expect(mixed.denominator).toBe(2);
    expect(mixed.achievedCount).toBe(1);
    expect(mixed.notShownCount).toBe(1);
    expect(mixed.noOpportunityCount).toBe(1);
    expect(mixed.progressPercent).toBe(50);

    const allNoOpp = computeChildObservationProgress([
      { code: "I1", state: "no_opportunity" },
      { code: "I2", state: "no_opportunity" },
    ]);
    expect(allNoOpp.denominator).toBe(0);
    expect(allNoOpp.achievedCount).toBe(0);
    expect(allNoOpp.progressPercent).toBeNull();
    expect(allNoOpp.statusLabel).toBe("لم تتح فرصة الملاحظة");
  });

  it("builds a single-child family summary stripping all other minors", () => {
    const summary = buildSingleChildFamilySummary({
      organizationId: 10,
      childCode: "KG-01",
      records: [
        {
          id: 1,
          organizationId: 10,
          moduleCode: "OBS-CHILD",
          studentAliasCode: "KG-01",
          payloadJson: {
            indicators: [
              { code: "A", title: "مهارة 1", state: "achieved" },
              { code: "B", title: "مهارة 2", state: "no_opportunity" },
            ],
          },
        },
        {
          id: 2,
          organizationId: 10,
          moduleCode: "OBS-CHILD",
          studentAliasCode: "KG-02",
          payloadJson: {
            indicators: [{ code: "C", title: "مهارة سرية لطفل آخر", state: "not_shown" }],
          },
        },
      ],
    });

    expect(summary.childCode).toBe("KG-01");
    expect(summary.denominator).toBe(1);
    expect(summary.achievedCount).toBe(1);
    expect(summary.progressPercent).toBe(100);
    expect(JSON.stringify(summary)).not.toContain("KG-02");
  });
});

describe("M7b-1 SPED-IEP & BEH-TRAIN Model-18 isolation & AI draft approval", () => {
  it("forces model18Fields to null on learning_disabilities and rejects non-null Model-18 input", () => {
    const ld = normalizeSpedIepInput({
      track: "learning_disabilities",
      familySummary: "خطة صعوبات تعلم",
      model18Fields: null,
    });
    expect(ld.model18Fields).toBeNull();

    expect(() =>
      normalizeSpedIepInput({
        track: "learning_disabilities",
        model18Fields: { pathway: "model_18" },
      }),
    ).toThrow(SpecialistValidationError);
  });

  it("populates model18Fields on early_intervention tracks and flags AI drafts for specialist approval", () => {
    const ei = normalizeSpedIepInput({
      track: "early_intervention_m18",
      familySummary: "خطة تدخل مبكر",
    });
    expect(ei.model18Fields).toMatchObject({ pathway: "model_18" });

    const draft = buildSpedAiSuggestionDraft({
      track: "early_intervention_m18",
      focusArea: "التواصل",
      goalsCount: 2,
    });
    expect(draft.aiSuggestedDraft).toBe(true);
    expect(draft.specialistApprovalRequired).toBe(true);
    expect(draft.approvedBySpecialistUserId).toBeNull();
    expect(draft.suggestedGoals).toHaveLength(2);
  });
});

describe("M7b-1 GIFT-NOM 3-stage metrics & 409 absent winner", () => {
  it("computes 1-decimal participation & win percentages and rejects absent winners", () => {
    const metrics = computeGiftedNominationMetrics({
      nominees: ["S1", "S2", "S3", "S4"],
      participants: ["S1", "S2", "S3"],
      winners: ["S1"],
    });
    expect(metrics.participationPercent).toBe(75);
    expect(metrics.participationRate).toBe(75);
    expect(metrics.winPercent).toBe(33.3);
    expect(metrics.winRate).toBe(33.3);

    expect(() =>
      computeGiftedNominationMetrics({
        nominees: ["S1", "S2", "S3", "S4"],
        participants: ["S1", "S2", "S3"],
        winners: ["S4"],
      }),
    ).toThrow(SpecialistConflictError);
  });
});

describe("M7b-1 PDPL guards, AI PII stripping & provider deduplication", () => {
  it("recognizes confidentialMinor works and blocks raw minor PII across AI operations", () => {
    expect(isConfidentialMinorWork({ metadata: { confidentialMinor: true } })).toBe(true);
    expect(isConfidentialMinorWork({ metadata: { module: "SPED-IEP" } })).toBe(true);
    expect(isConfidentialMinorWork({ metadata: { module: "PRG-REPORT" } })).toBe(false);

    expect(AI_OPERATIONS).toContain("specialistSuggestion");

    const blockedNonSpecialist = evaluateAiDataPolicy("suggest", {
      confidentialMinor: true,
      studentCode: "STU-01",
    });
    expect(blockedNonSpecialist.allowed).toBe(false);
    expect(blockedNonSpecialist.reason).toBe("minor_privacy_strip_required");

    const stripped = evaluateAiDataPolicy("specialistSuggestion", {
      track: "iep",
      studentCode: "STU-01",
      childCode: "KG-01",
      familySummary: "سر خاص",
      healthNote: "حالة صحية",
      focusArea: "دعم الطالب SP-01 والطفل EI-01 في القراءة",
    });
    expect(stripped.allowed).toBe(true);
    const json = JSON.stringify(stripped.sanitizedInput);
    expect(json).not.toContain("STU-01");
    expect(json).not.toContain("KG-01");
    expect(json).not.toContain("SP-01");
    expect(json).not.toContain("EI-01");
    expect(json).not.toContain("سر خاص");
    expect(json).not.toContain("حالة صحية");

    const directSanitized = sanitizeMinorSpecialistPayload({
      note: "حذف",
      prompt: "خطة للطالب STU-99",
    });
    expect(JSON.stringify(directSanitized)).not.toContain("STU-99");
  });

  it("blocks copyWorkToPersonalForUser and public outputs for confidentialMinor works", async () => {
    const fakeWork = {
      id: 901,
      creatorUserId: 10,
      ownerType: "organization" as const,
      ownerUserId: null,
      ownerOrganizationId: 50,
      type: "report" as const,
      title: "سجل سري",
      status: "draft" as const,
      currentVersionNumber: 1,
      academicYearId: null,
      academicTermId: null,
      assignmentId: null,
      academicContext: null,
      metadata: { confidentialMinor: true, module: "BEH-CASE" },
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const rowsForTable = (table: unknown): any[] => {
      if (table === workVersions) {
        return [{ work: fakeWork, version: { id: 1, workItemId: 901, versionNumber: 1 } }];
      }
      if (table === workItems) {
        return [fakeWork];
      }
      if (table === organizations) {
        return [{ id: 50, name: "مدرسة السهل", status: "active" }];
      }
      if (table === memberships) {
        return [{ id: 1, organizationId: 50, userId: 10, role: "admin", status: "active" }];
      }
      if (table === workAssignments) {
        return [
          {
            id: 77,
            organizationId: 50,
            assigneeUserId: 10,
            rolePackId: "deputy-student",
            status: "active",
            startsAt: new Date(Date.now() - 10_000),
            endsAt: new Date(Date.now() + 10_000),
            scopeJson: null,
          },
        ];
      }
      return [];
    };

    const tx = {
      select: vi.fn(() => {
        let targetTable: unknown = null;
        const makeResult = () => {
          const arr = rowsForTable(targetTable);
          (arr as any).for = () => Promise.resolve(arr);
          (arr as any).limit = () => makeResult();
          return arr;
        };
        const chain: any = {
          from: (t: unknown) => {
            targetTable = t;
            return chain;
          },
          innerJoin: () => chain,
          where: () => makeResult(),
          limit: () => makeResult(),
        };
        return chain;
      }),
    };

    mockGetDb.mockResolvedValue({
      select: tx.select,
      transaction: async (cb: any) => cb(tx),
    });

    const copied = await copyWorkToPersonalForUser(10, 901);
    expect(copied).toBeUndefined();

    await expect(
      createOutputForUser(10, {
        workVersionId: 1,
        type: "link",
        visibility: "public",
        token: "public_token_blocked_1234567890",
      }),
    ).rejects.toThrow(OutputValidationError);

    expect(() => registerSpecialistRoleDiscoveryProvider()).not.toThrow();
  });
});

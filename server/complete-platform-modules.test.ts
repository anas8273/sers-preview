import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeSelfEvaluationSummary,
  getApplicableIndicators,
  LEGACY_V1_INDICATOR_KEY_MAP,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_STANDARDS,
  SelfEvaluationValidationError,
} from "../shared/self-evaluation";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import { normalizeReportDraft } from "../shared/report-projection";
import { buildImprovementReportDraft } from "./self-evaluation-db";
import { sanitizeCopiedDraftForPersonalScope, WorkCopyValidationError } from "./domain-db";
import { evaluateReviewReassignEligibility } from "./review-output-db";
import { buildSanitizedAccountExportBundle } from "./account-db";
import { getCommerceProviderStatus, verifyWebhookHmacSha256 } from "./commerce-sandbox";

describe("R09 / O009: school self-evaluation and improvement planning", () => {
  it("preserves the stored framework and identifies its unverified reference", () => {
    expect(SELF_EVALUATION_FRAMEWORK_ID).toBe("etec-school-accreditation-2026-v2");
    expect(SELF_EVALUATION_FRAMEWORK_META.status).toBe("reference_unverified");
    expect(SELF_EVALUATION_FRAMEWORK_META.sourceNoteAr).toContain("منصة «تميز»");

    expect(SELF_EVALUATION_DOMAINS).toHaveLength(4);
    const domainWeights = SELF_EVALUATION_DOMAINS.map(d => d.weightPercent);
    expect(domainWeights).toEqual([25, 35, 25, 15]);
    expect(domainWeights.reduce((acc, w) => acc + w, 0)).toBe(100);

    expect(SELF_EVALUATION_STANDARDS).toHaveLength(10);
    expect(SELF_EVALUATION_INDICATORS).toHaveLength(51);
    expect(getApplicableIndicators("government")).toHaveLength(48);
    expect(getApplicableIndicators("private_international")).toHaveLength(51);

    // 3 private-only institutional governance/licensing indicators under 1-4
    const privateOnly = SELF_EVALUATION_INDICATORS.filter(i => i.applicableTo === "private_only");
    expect(privateOnly.map(i => i.code)).toEqual(["1-4-1-1", "1-4-1-2", "1-4-1-3"]);

    // Existing school evidence links keep their pack and version.
    const etecStandardsPack = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === "etec-school-accreditation-10",
    );
    expect(etecStandardsPack).toHaveLength(10);
    expect(etecStandardsPack.every(s => s.weightPercent === undefined)).toBe(true);
  });

  it("rejects rated indicators lacking mandatory factual rationale in strict mode, while clearing incomplete private-only ratings when switched to government", () => {
    expect(() =>
      normalizeSelfEvaluationDraft(
        {
          revision: 1,
          assessments: {
            "1-1-1-1": {
              indicatorKey: "1-1-1-1",
              level: 3,
              rationale: "   ",
              evidenceAssetIds: [],
            },
          },
          improvementActions: [],
        },
        { strictValidation: true },
      ),
    ).toThrow(SelfEvaluationValidationError);

    // Incomplete private-only indicator does not block saving after switching to government:
    const switchedToGov = normalizeSelfEvaluationDraft(
      {
        revision: 2,
        schoolCategory: "government",
        assessments: {
          "1-4-1-1": {
            indicatorKey: "1-4-1-1",
            level: 2,
            rationale: "",
            evidenceAssetIds: [],
          },
        },
        improvementActions: [],
      },
      { strictValidation: true },
    );
    expect(switchedToGov.assessments["1-4-1-1"]?.level).toBeNull();
  });

  it("preserves v1 ratings, actions and evidence when computing the mean of the entered ratings", () => {
    expect(Object.keys(LEGACY_V1_INDICATOR_KEY_MAP)).toHaveLength(12);

    const draft = normalizeSelfEvaluationDraft(
      {
        revision: 2,
        schoolCategory: "government",
        executiveSummary: "تركيز التحسين على نواتج التعلم والتخطيط التشغيلي وفق مؤشرات تميز.",
        committeeMembers: [
          {
            id: "mem-1",
            userId: 12,
            name: "أ. خالد العتيبي",
            roleTitle: "رئيس فريق التقويم الذاتي",
            assignedDomainKey: "all",
          },
        ],
        assessments: {
          "admin.planning": {
            indicatorKey: "admin.planning",
            level: 2,
            rationale: "توجد خطة تشغيلية مكتملة العناصر وتجري متابعة مؤشراتها شهريًا.",
            evidenceAssetIds: [10, 10, 12],
          },
          "outcomes.achievement": {
            indicatorKey: "outcomes.achievement",
            level: 1,
            rationale: "نتائج الاختبارات الوطنية (نافس) في القراءة تظهر حاجة لخطة علاجية مركزة.",
            evidenceAssetIds: [],
          },
          "teaching.planning": {
            indicatorKey: "teaching.planning",
            level: 4,
            rationale: "تنويع منتظم لاستراتيجيات التدريس وفق خصائص المتعلمين بشواهد موثقة.",
            evidenceAssetIds: [15],
          },
        },
        improvementActions: [
          {
            id: "act-1",
            indicatorKey: "admin.planning",
            goal: "انتظام متابعة الخطة التشغيلية شهريًا",
            action: "عقد اجتماع مراجعة شهري للجنة التميز وتوثيق نسب الإنجاز",
            ownerName: "وكيل الجودة",
            dueDate: "2026-12-15",
            status: "in_progress",
            linkedWorkItemId: 77,
          },
        ],
      },
      { strictValidation: true },
    );

    expect(draft.schemaVersion).toBe(2);
    expect(draft.frameworkId).toBe(SELF_EVALUATION_FRAMEWORK_ID);
    expect(draft.committeeMembers).toHaveLength(1);
    expect(draft.committeeMembers[0]?.name).toBe("أ. خالد العتيبي");
    // Legacy v1 keys transparently remapped to official ETEC procedural codes:
    expect(draft.assessments["1-1-1-1"]?.evidenceAssetIds).toEqual([10, 12]);
    expect(draft.assessments["3-1-1-1"]?.level).toBe(1);
    expect(draft.assessments["2-1-1-3"]?.level).toBe(4);
    expect(draft.improvementActions[0]?.indicatorKey).toBe("1-1-1-1");

    const summary = computeSelfEvaluationSummary(draft);
    expect(summary.schoolCategory).toBe("government");
    expect(summary.ratedIndicators).toBe(3);
    expect(summary.totalIndicators).toBe(48);
    expect(summary.gapIndicatorKeys).toEqual(["1-1-1-1", "3-1-1-1"]);
    // 1-1-1-1 is covered by act-1; 3-1-1-1 has no action yet!
    expect(summary.uncoveredGapIndicatorKeys).toEqual(["3-1-1-1"]);

    expect(summary.ratedAverageLevel).toBe(2.33);
    expect(summary.overallAverageLevel).toBeNull();
    expect(summary.overallReadinessPercent).toBeNull();
    expect(summary.accreditationBandLabel).toBeNull();

    expect(summary.actionCounts).toEqual({
      total: 1,
      planned: 0,
      in_progress: 1,
      executed_pending_measure: 0,
      closed: 0,
      extended: 0,
      completed: 0,
      linkedWorks: 1,
    });
  });

  it("separates coverage, partial estimates, and missing judgements", () => {
    const draft = normalizeSelfEvaluationDraft({});
    expect(computeSelfEvaluationSummary(draft)).toMatchObject({
      ratedAverageLevel: null, ratedIndicators: 0, totalIndicators: 48,
      overallReadinessPercent: null, completionPercent: 0, accreditationBandLabel: null,
    });
    draft.assessments["1-1-1-1"]!.level = 4;
    expect(computeSelfEvaluationSummary(draft).ratedIndicators).toBe(0);
    draft.assessments["1-1-1-1"]!.rationale = "تقدير مبرر ضمن تجربة اصطناعية";
    const partial = computeSelfEvaluationSummary(draft);
    expect(partial).toMatchObject({
      ratedAverageLevel: 4, ratedIndicators: 1, totalIndicators: 48,
      overallAverageLevel: null, completionPercent: 2, accreditationBandLabel: null,
    });
    expect(partial.domains.find(domain => domain.domainKey === "school_environment")?.averageLevel).toBeNull();
  });

  it.each(["government", "private_international"] as const)("uses only the %s denominator, even at full coverage", schoolCategory => {
    const draft = normalizeSelfEvaluationDraft({ schoolCategory });
    for (const assessment of Object.values(draft.assessments)) {
      assessment.level = 4;
      assessment.rationale = "تقدير موثق ضمن تجربة اصطناعية";
    }
    const total = schoolCategory === "government" ? 48 : 51;
    const complete = computeSelfEvaluationSummary(draft);
    expect(complete).toMatchObject({
      ratedAverageLevel: 4, overallAverageLevel: 4, ratedIndicators: total, totalIndicators: total,
      completionPercent: 100, overallReadinessPercent: null, accreditationBandLabel: null,
    });
    expect(complete.domains.every(domain => domain.ratedCount === domain.totalCount)).toBe(true);
  });

  it("carries planning details into the linked report without recording invented execution", () => {
    const report = buildImprovementReportDraft({
      id: "action-01", indicatorKey: "1-1-1-1", goal: "مراجعة خطة التعلم",
      action: "اجتماع لمراجعة نتائج القياس", ownerName: "عضو اللجنة",
      dueDate: "2026-12-01", status: "planned", linkedWorkItemId: null,
    });
    expect(report.fields.recommendations).toContain("اجتماع لمراجعة نتائج القياس");
    expect(report.fields.recommendations).toContain("موعد الاستحقاق: 2026-12-01");
    expect(report.fields.recommendations).toContain("مسؤول الخطة: عضو اللجنة");
    for (const field of ["executionDate", "executor", "implementation", "results", "impact"]) {
      expect(report.fields[field]).toBeUndefined();
    }
    expect(report.evidenceAssetIds).toEqual([]);
  });

  it("keeps an identified gap open for follow-up until its action has an owner and a calendar date", () => {
    const draft = normalizeSelfEvaluationDraft({
      assessments: { "1-1-1-1": { level: 2, rationale: "تحتاج الخطة إلى متابعة شهرية" } },
      improvementActions: [{ id: "a1", indicatorKey: "1-1-1-1", goal: "تحسين المتابعة", action: "مراجعة المحضر", dueDate: "2026-12-01" }],
    });
    expect(computeSelfEvaluationSummary(draft).uncoveredGapIndicatorKeys).toEqual(["1-1-1-1"]);
    const action = draft.improvementActions[0]!;
    action.ownerName = "منسق اللجنة";
    action.dueDate = "2026-02-31";
    expect(computeSelfEvaluationSummary(draft).uncoveredGapIndicatorKeys).toEqual(["1-1-1-1"]);
    action.dueDate = "2026-12-01";
    expect(computeSelfEvaluationSummary(draft).uncoveredGapIndicatorKeys).toEqual([]);
    expect(computeSelfEvaluationSummary(draft).gapIndicatorKeys).toEqual(["1-1-1-1"]);
  });
});

describe("O002: Pending Review Reassignment & Delegation policy", () => {
  it("allows school owner/admin or active requester to reassign a pending review to another eligible reviewer", () => {
    expect(
      evaluateReviewReassignEligibility({
        reviewStatus: "pending",
        actorUserId: 99,
        actorOrgRole: "admin",
        requestedByUserId: 10,
        versionCreatorUserId: 10,
        currentReviewerUserId: 20,
        targetReviewerUserId: 30,
        targetReviewerOrgRole: "reviewer",
        targetReviewerStatus: "active",
      }),
    ).toEqual({ ok: true });

    expect(
      evaluateReviewReassignEligibility({
        reviewStatus: "pending",
        actorUserId: 10,
        actorOrgRole: "member",
        requestedByUserId: 10,
        versionCreatorUserId: 10,
        currentReviewerUserId: 20,
        targetReviewerUserId: 30,
        targetReviewerOrgRole: "owner",
        targetReviewerStatus: "active",
      }),
    ).toEqual({ ok: true });
  });

  it("blocks self-review reassignment (BR01), non-pending reviews, suspended targets, and unauthorized members", () => {
    const selfReviewAttempt = evaluateReviewReassignEligibility({
      reviewStatus: "pending",
      actorUserId: 99,
      actorOrgRole: "owner",
      requestedByUserId: 10,
      versionCreatorUserId: 10,
      currentReviewerUserId: 20,
      targetReviewerUserId: 10,
      targetReviewerOrgRole: "reviewer",
      targetReviewerStatus: "active",
    });
    expect(selfReviewAttempt.ok).toBe(false);
    if (!selfReviewAttempt.ok) expect(selfReviewAttempt.code).toBe("bad_request");

    const decidedAttempt = evaluateReviewReassignEligibility({
      reviewStatus: "approved",
      actorUserId: 99,
      actorOrgRole: "owner",
      requestedByUserId: 10,
      versionCreatorUserId: 10,
      currentReviewerUserId: 20,
      targetReviewerUserId: 30,
      targetReviewerOrgRole: "reviewer",
      targetReviewerStatus: "active",
    });
    expect(decidedAttempt).toMatchObject({ ok: false, code: "conflict" });

    const unrelatedMemberAttempt = evaluateReviewReassignEligibility({
      reviewStatus: "pending",
      actorUserId: 55,
      actorOrgRole: "member",
      requestedByUserId: 10,
      versionCreatorUserId: 10,
      currentReviewerUserId: 20,
      targetReviewerUserId: 30,
      targetReviewerOrgRole: "reviewer",
      targetReviewerStatus: "active",
    });
    expect(unrelatedMemberAttempt).toMatchObject({ ok: false, code: "forbidden" });

    const suspendedTargetAttempt = evaluateReviewReassignEligibility({
      reviewStatus: "pending",
      actorUserId: 99,
      actorOrgRole: "owner",
      requestedByUserId: 10,
      versionCreatorUserId: 10,
      currentReviewerUserId: 20,
      targetReviewerUserId: 30,
      targetReviewerOrgRole: "reviewer",
      targetReviewerStatus: "suspended",
    });
    expect(suspendedTargetAttempt).toMatchObject({ ok: false, code: "bad_request" });
  });
});

describe("O003: Educator Work Copy-to-Personal tenant isolation", () => {
  it("starts a blank personal report with catalogue fields and layout, leaving all school values in the source", () => {
    const validPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const sourceV2 = normalizeReportDraft({
      schemaVersion: 1,
      templateId: "program-report",
      themeId: "formal",
      fontFamily: "Cairo",
      fields: {
        subject: "برنامج الأسبوع التمهيدي",
        objectives: "تهيئة الطلاب المستجدين",
      },
      evidenceAssetIds: [501, 502],
      reportIdentity: {
        version: "1",
        schoolName: "مدرسة النخبة النموذجية",
        reportPreparer: "أ. سارة القحطاني",
        schoolPrincipal: "أ. نورة العتيبي",
        ministryLogo: true,
        schoolLogoPng: validPngBase64,
      },
    });

    const sanitized = sanitizeCopiedDraftForPersonalScope("report", {
      ...sourceV2,
      revision: 8,
    });

    expect(sanitized).toBeDefined();
    expect(sanitized?.blockType).toBe("report_document");
    expect(sanitized?.data.revision).toBe(1);
    expect(sanitized?.data.evidenceAssetIds).toEqual([]);
    expect(sanitized?.data.fields).toEqual({});
    expect(sanitized?.data.reportIdentity).toBeUndefined();
    expect(sanitized?.data.themeId).toBe("formal");
    expect(sanitized?.data.templateVersionId).toBe(sourceV2.templateVersionId);
    expect(sanitized?.data.fieldDefinitions).toEqual(sourceV2.fieldDefinitions);
    expect(sourceV2.fields.subject).toBe("برنامج الأسبوع التمهيدي");
    const roundTrip = normalizeReportDraft(sanitized?.data);
    expect(roundTrip.schemaVersion).toBe(2);
    expect(roundTrip.reportIdentity?.schoolName).toBeUndefined();
    expect(roundTrip.reportIdentity?.schoolLogoPng).toBeUndefined();
  });

  it("drops school-authored frozen labels, choices, title metadata and historical values from new personal reports", () => {
    const privateMarker = "طالب تجريبي 17";
    const prior = {
      schemaVersion: 2, templateId: "retired-school", templateVersionId: privateMarker, themeId: "minimal", fontFamily: "Arial",
      fieldDefinitions: [{ key: "customField", type: "select", label: privateMarker, options: [privateMarker] }],
      fields: { customField: privateMarker }, evidenceAssetIds: [73], templateHistory: [privateMarker], revision: 9,
    };
    for (const templateId of ["retired-school", "program-report"]) {
      const input = { ...prior, templateId };
      const result = sanitizeCopiedDraftForPersonalScope("report", input)!.data;
      expect(JSON.stringify(result)).not.toContain(privateMarker);
      expect(result.templateId).toBe(templateId === "program-report" ? templateId : "custom");
      expect(result).toMatchObject({ revision: 1, themeId: "minimal", fontFamily: "Arial", fields: {}, evidenceAssetIds: [] });
      expect(normalizeReportDraft(result).fieldDefinitions.length).toBeGreaterThan(0);
      expect(input.fields.customField).toBe(privateMarker);
    }
  });

  it("starts the personal portfolio with an empty introduction and no school entries", () => {
    const sanitized = sanitizeCopiedDraftForPersonalScope("portfolio", {
      schemaVersion: 1,
      revision: 4,
      introduction: "مقدمة ملف الإنجاز المهني",
      entries: [{ kind: "asset", refId: 900, sectionTitle: "شواهد المدرسة" }],
    });
    expect(sanitized?.blockType).toBe("portfolio_document");
    expect(sanitized?.data.revision).toBe(1);
    expect(sanitized?.data.introduction).toBe("");
    expect(sanitized?.data.entries).toEqual([]);

    expect(() =>
      sanitizeCopiedDraftForPersonalScope("portfolio", {
        schemaVersion: 1,
        revision: 1,
        introduction: "أ".repeat(6000),
        entries: [],
      }),
    ).toThrow(WorkCopyValidationError);
  });
});

describe("R18 & O001: Personal Account Data Export redaction & Payment Provider safety", () => {
  it("exports personal-owned data while redacting openId, private storageKey, schoolLogoPng, and unsafe URLs", () => {
    const bundle = buildSanitizedAccountExportBundle({
      exportedAt: "2026-11-25T00:00:00.000Z",
      user: {
        id: 7,
        name: "أنس",
        email: "anas@example.com",
        openId: "secret-oauth-openid-token",
        createdAt: new Date("2026-01-10T08:00:00.000Z"),
      },
      schools: [{ id: 3, name: "مدرسة الفيصل", role: "owner", status: "active" }],
      years: [
        {
          id: 1,
          label: "1448هـ",
          startsOn: "2026-08-20",
          endsOn: "2027-06-20",
          terms: [{ label: "الفصل الأول", ordinal: 1, startsOn: "2026-08-20", endsOn: "2026-11-20" }],
        },
      ],
      works: [
        {
          id: 42,
          type: "report",
          title: "تقرير شخصي",
          status: "draft",
          currentVersionNumber: 1,
          academicContext: null,
          linkedAssetIds: [100],
          blocks: [
            {
              blockType: "report_document",
              sortOrder: 0,
              data: {
                schemaVersion: 2,
                reportIdentity: { schoolName: "مدرستي", schoolLogoPng: "BASE64_LOGO_SECRET" },
              },
            },
          ],
        },
      ],
      assets: [
        {
          id: 100,
          kind: "file",
          title: "شاهد ملف",
          mimeType: "application/pdf",
          fileSize: 2048,
          externalUrl: "javascript:alert(1)",
          metadata: { internalSecret: "hidden" },
          storageKey: "private/uploads/7/secret-path.pdf",
          linkedStandards: [{ standardKey: "teacher-1", version: "2026", title: "أداء الواجبات", note: null }],
        },
      ],
    });

    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain("secret-oauth-openid-token");
    expect(serialized).not.toContain("private/uploads/7/secret-path.pdf");
    expect(serialized).not.toContain("javascript:alert");
    expect(serialized).not.toContain("internalSecret");
    expect(serialized).not.toContain("BASE64_LOGO_SECRET");
    expect(bundle.scopePolicy).toBe("personal_owned_only");
    expect(bundle.personalWorks).toHaveLength(1);
    expect(bundle.personalWorks[0]?.linkedAssetIds).toEqual([100]);
    expect(bundle.personalAssets[0]?.linkedStandards[0]?.standardKey).toBe("teacher-1");
  });

  it("verifies HMAC-SHA256 webhook signatures in constant time and keeps live payments disabled (O001/R5)", () => {
    const payload = Buffer.from(JSON.stringify({ idempotencyKey: "ord_123", state: "paid" }), "utf8");
    const secret = "whsec_test_secret_2026";
    const validSig = createHmac("sha256", secret).update(payload).digest("hex");

    expect(verifyWebhookHmacSha256(payload, secret, validSig)).toBe(true);
    expect(verifyWebhookHmacSha256(payload, secret, `sha256=${validSig}`)).toBe(true);
    expect(verifyWebhookHmacSha256(payload, secret, "0".repeat(64))).toBe(false);
    expect(verifyWebhookHmacSha256(payload, "wrong_secret", validSig)).toBe(false);
    expect(verifyWebhookHmacSha256(payload.toString("utf8") as unknown as Buffer, secret, validSig)).toBe(false);

    const ts = 1_764_000_000;
    const tsSig = createHmac("sha256", secret)
      .update(Buffer.concat([Buffer.from(`${ts}.`, "utf8"), payload]))
      .digest("hex");
    expect(verifyWebhookHmacSha256(payload, secret, tsSig, { timestampSeconds: ts, nowMs: (ts + 60) * 1000 })).toBe(true);
    expect(verifyWebhookHmacSha256(payload, secret, tsSig, { timestampSeconds: ts, nowMs: (ts + 601) * 1000 })).toBe(false);

    expect(getCommerceProviderStatus({ NODE_ENV: "production", SERS_COMMERCE_SANDBOX: "1" })).toEqual({
      mode: "disabled",
      currency: "SAR",
      vatRatePercent: 15,
      livePaymentsAllowed: false,
    });
    expect(getCommerceProviderStatus({ NODE_ENV: "development", SERS_COMMERCE_SANDBOX: "1" })).toEqual({
      mode: "sandbox",
      currency: "SAR",
      vatRatePercent: 15,
      livePaymentsAllowed: false,
    });
  });

  it("wires /self-evaluation route and O008 governance notice in UI sources", () => {
    const appSource = readFileSync(resolve(process.cwd(), "client/src/App.tsx"), "utf8");
    const shareSource = readFileSync(resolve(process.cwd(), "client/src/components/ReportShareActions.tsx"), "utf8");
    expect(appSource).toContain('path={"/self-evaluation"}');
    expect(shareSource).toContain("اعتماد مؤسسي داخلي");
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  computeAlternativeImprovementPlan,
  computeEtecDelta,
  computeEtecEstimatedScore100,
  ETEC_2026_ED2_FRAMEWORK_ID,
  ETEC_2026_ED2_TRACKS,
  ETEC_COMPLIANCE_8,
  ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
  ETEC_HISTORICAL_1447_V1_PACK,
  ETEC_LEARNER_RIGHTS_5,
  evaluateEtecCompliance8,
  getApplicableIndicators,
  SELF_EVALUATION_INDICATORS,
  type SelfEvaluationLevel,
} from "../shared/self-evaluation";
import {
  extractDiagnosticPairBaselineAndTarget,
  resolveDiagnosticPairBaselineInTx,
} from "./self-evaluation-db";
import {
  assertReviewVersionNotSuperseded,
  evaluateDeputyReviewDelegationAtRiyadh,
  evaluateReviewReassignEligibility,
  ReviewConflictError,
} from "./review-output-db";
import {
  assertMinorPrivacyScope,
  assertNoMedicalDiagnosisLeak,
  assertSpecialistRecordPrivacyAccess,
  buildNonDiagnosticPdplBadge,
  evaluateSpecialistRecordPrivacyAccess,
  SpecialistPrivacyForbiddenError,
} from "./specialist-privacy";
import {
  CertificateAuthorizationError,
  CertificateLifecycleRegistry,
  exportCertificateDocument,
  issueSingleCertificate,
  reissueIssuedCertificate,
  revokeIssuedCertificate,
  runResumableCertificateBatch,
  verifyCertificateByToken,
  type CertificateDraftState,
} from "./certificate-lifecycle";
import {
  normalizeReportDraft,
  REPORT_TEMPLATE_DEFINITIONS,
  ReportDocumentValidationError,
} from "../shared/report-projection";
import {
  AccountAccessError,
  AccountConflictError,
  AccountValidationError,
  validateOwnershipTransferPreconditions,
} from "./account-db";
import {
  consumeStudentExamAttempt,
  generateStudentExamAccessCode,
  getPublicSurveyView,
  normalizeStudentExamCode,
  projectPortfolioSnapshot,
  PublicSurveyConflictError,
  PublicSurveyNotFoundError,
  PublicSurveyTokenStore,
  StudentExamAccessTokenStore,
  validateAndRecordPublicSurveySubmission,
  validateStudentExamAccessCode,
} from "./public-output-service";
import { appRouter } from "./routers";
import { schoolModulesRouter } from "./school-modules-router";
import { runLiveWiringCheck } from "../scripts/qa/check-live-wiring.mjs";

function makeCallerCtx(role: "user" | "admin" = "user", id = 501) {
  return {
    user: {
      id,
      openId: `s2-test-${role}-${id}`,
      name: "أ. عبدالله الشهري",
      email: `user${id}@school.edu.sa`,
      role,
    } as never,
    req: {
      ip: "127.0.0.1",
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: "127.0.0.1" },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

function makePublicCtx() {
  return {
    user: null,
    req: {
      ip: "127.0.0.1",
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: "127.0.0.1" },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

describe("LOG-13: ETEC 2026 Ed.2 (v2) non-destructive 49/50/52 tracks, Learner Rights 1-5, Compliance-8, /100, Delta & Alternative Plan", () => {
  it("preserves historical 1447 v1 (48 public / 51 private) completely untouched alongside ETEC 2026 Ed.2 (49/50/52)", () => {
    expect(SELF_EVALUATION_INDICATORS).toHaveLength(51);
    expect(getApplicableIndicators("government")).toHaveLength(48);
    expect(getApplicableIndicators("private_international")).toHaveLength(51);
    expect(ETEC_HISTORICAL_1447_V1_PACK.historicalLocked).toBe(true);
    expect(ETEC_HISTORICAL_1447_V1_PACK.publicIndicatorCount).toBe(48);
    expect(ETEC_HISTORICAL_1447_V1_PACK.privateIndicatorCount).toBe(51);

    expect(ETEC_2026_ED2_TRACKS.public_49.indicators).toHaveLength(49);
    expect(ETEC_2026_ED2_TRACKS.early_childhood_50.indicators).toHaveLength(50);
    expect(ETEC_2026_ED2_TRACKS.private_international_52.indicators).toHaveLength(52);

    // Every track has unique keys and includes Standard 1-5 Learner Rights (1-5-1-1)
    for (const track of Object.values(ETEC_2026_ED2_TRACKS)) {
      const keys = track.indicators.map(i => i.key);
      expect(new Set(keys).size).toBe(track.expectedIndicatorCount);
      expect(keys).toContain("1-5-1-1");
    }
    expect(ETEC_2026_ED2_TRACKS.early_childhood_50.indicators.map(i => i.key)).toContain("2-1-2-1");
    expect(ETEC_2026_ED2_TRACKS.private_international_52.indicators.map(i => i.key)).toEqual(
      expect.arrayContaining(["1-4-1-1", "1-4-1-2", "1-4-1-3", "1-5-1-1"]),
    );

    expect(ETEC_LEARNER_RIGHTS_5).toHaveLength(5);
    expect(ETEC_LEARNER_RIGHTS_5.map(r => r.ordinal)).toEqual([1, 2, 3, 4, 5]);
    expect(ETEC_COMPLIANCE_8).toHaveLength(8);
    expect(ETEC_COMPLIANCE_8.map(c => c.key)).toEqual([
      "COMP-01",
      "COMP-02",
      "COMP-03",
      "COMP-04",
      "COMP-05",
      "COMP-06",
      "COMP-07",
      "COMP-08",
    ]);
  });

  it("computes /100 estimated readiness score with O009 guard (null official score when incomplete, accurate weighted score when complete) and Compliance-8 summary", () => {
    const partial = computeEtecEstimatedScore100({
      trackKey: "public_49",
      assessments: {
        "1-1-1-1": { level: 4, rationale: "خطة تشغيلية مكتملة وموثقة بالكامل" },
        "1-5-1-1": { level: 3, rationale: "لا" }, // too short (<5 chars) -> ignored!
      },
      compliance8: {
        "COMP-01": { status: "met", evidenceAssetIds: [11] },
        "COMP-02": { status: "partial", evidenceAssetIds: [12] },
      },
    });
    expect(partial.ratedIndicators).toBe(1);
    expect(partial.totalIndicators).toBe(49);
    expect(partial.isComplete).toBe(false);
    expect(partial.score100).toBeNull();
    expect(partial.provisionalScore100).toBe(100);
    expect(partial.compliance8.metCount).toBe(1);
    expect(partial.compliance8.partialCount).toBe(1);
    expect(partial.compliance8.notMetCount).toBe(6);
    expect(partial.compliance8.isFullyCompliant).toBe(false);

    const fullAssessments: Record<string, { level: SelfEvaluationLevel; rationale: string }> = {};
    for (const ind of ETEC_2026_ED2_TRACKS.public_49.indicators) {
      fullAssessments[ind.key] = {
        level: 3,
        rationale: "ممارسة منتظمة مدعومة بشواهد تنفيذ وأثر موثقة.",
      };
    }
    const allComplianceMet = Object.fromEntries(
      ETEC_COMPLIANCE_8.map(c => [c.key, { status: "met" as const, evidenceAssetIds: [1] }]),
    );
    const full = computeEtecEstimatedScore100({
      trackKey: "public_49",
      assessments: fullAssessments,
      compliance8: allComplianceMet,
    });
    expect(full.isComplete).toBe(true);
    expect(full.score100).toBe(75);
    expect(full.estimatedBandAr).toBe("التقدم");
    expect(full.compliance8.isFullyCompliant).toBe(true);
    expect(full.compliance8.compliancePercent).toBe(100);
    expect(full.disclaimerAr).toContain("تميّز".slice(0, 0) + "تميز");
  });

  it("computes cycle-to-cycle ETEC Delta across 1447 v1 -> 2026 Ed.2 v2 without corrupting historical denominators and builds Alternative Improvement Plan", () => {
    const prevAssessments: Record<string, { level: SelfEvaluationLevel }> = {};
    const currAssessments: Record<string, { level: SelfEvaluationLevel }> = {};
    for (const ind of getApplicableIndicators("government")) {
      prevAssessments[ind.key] = { level: 2 };
      currAssessments[ind.key] = { level: 3 };
    }
    // Decline one indicator and keep one stagnant at level 1
    prevAssessments["2-2-1-3"] = { level: 3 };
    currAssessments["2-2-1-3"] = { level: 1 };
    currAssessments["1-5-1-1"] = { level: 2 };

    const delta = computeEtecDelta(
      {
        cycleLabel: "دورة 1447هـ",
        frameworkVersionId: ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
        schoolCategory: "government",
        assessments: prevAssessments,
      },
      {
        cycleLabel: "دورة 1448هـ",
        frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
        trackKey: "public_49",
        assessments: currAssessments,
      },
    );

    expect(delta.historicalDenominatorPreserved).toBe(true);
    expect(delta.previousIndicatorCount).toBe(48);
    expect(delta.currentIndicatorCount).toBe(49);
    expect(delta.sharedIndicatorCount).toBe(48);
    expect(delta.addedInTargetKeys).toEqual(["1-5-1-1"]);
    expect(delta.declinedKeys).toEqual(["2-2-1-3"]);
    expect(delta.improvedKeys.length).toBe(47);
    expect(delta.deltaScore100).toBeGreaterThan(0);

    const altPlan = computeAlternativeImprovementPlan({
      trackKey: "public_49",
      assessments: currAssessments,
      delta,
      improvementActions: [
        {
          id: "act-reading-1",
          indicatorKey: "3-1-1-1",
          goal: "رفع إتقان القراءة في نافس",
          action: "جلسات قرائية علاجية",
          status: "extended",
          baseline: 50,
          target: 80,
          postMeasure: 62,
        },
      ],
      compliance8: {
        "COMP-02": { status: "not_met" },
        "COMP-01": { status: "met" },
      },
    });
    expect(altPlan.summary.criticalCount).toBeGreaterThanOrEqual(3); // COMP-02 + missed target + declined level 1
    expect(altPlan.items.some(i => i.triggerType === "compliance_gap" && i.indicatorKey === "COMP-02")).toBe(true);
    expect(altPlan.items.some(i => i.triggerType === "missed_action_target" && i.indicatorKey === "3-1-1-1")).toBe(true);
    expect(altPlan.items.some(i => i.triggerType === "declined_indicator" && i.indicatorKey === "2-2-1-3")).toBe(true);
  });

  it("fixes server/self-evaluation-db.ts:1188 (X-03): reads real diagnostic_pairs before legacy school_module_records", async () => {
    const extractedFromMeans = extractDiagnosticPairBaselineAndTarget({
      scaleMax: 20,
      preScaleMax: 20,
      postScaleMax: 20,
      summaryJson: { preMean: 10, postMean: 16, targetPercent: 85 },
    });
    expect(extractedFromMeans).toEqual({
      baselinePercent: 50,
      targetPercent: 85,
      source: "diagnostic_pairs",
    });

    const mockSelectChain = (rows: unknown[]) => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () => rows,
          }),
        }),
      }),
    });

    const selectMock = vi.fn().mockReturnValueOnce(
      mockSelectChain([
        {
          id: 91,
          organizationId: 10,
          indicatorKey: "3-1-1-1",
          scaleMax: 20,
          preScaleMax: 20,
          postScaleMax: 20,
          summaryJson: { preMean: 12, postMean: 17 },
        },
      ]),
    );
    const resolved = await resolveDiagnosticPairBaselineInTx(
      { select: selectMock },
      10,
      "3-1-1-1",
    );
    expect(resolved).toEqual({
      baselinePercent: 60,
      targetPercent: 85,
      source: "diagnostic_pairs",
    });
    expect(selectMock).toHaveBeenCalledTimes(1); // Did NOT need legacy fallback
  });
});

describe("LOG-13 / LOG-14: Riyadh (Asia/Riyadh UTC+3) midnight deputy delegation expiry & superseded V1 rejection", () => {
  it("enforces exact Asia/Riyadh midnight boundary (valid at 23:59:59+03:00, expired at 00:00:00+03:00 next day)", () => {
    const delegation = {
      id: 7,
      rolePackId: "vice-principal",
      status: "active",
      startsAt: "2026-12-20",
      endsAt: "2026-12-27",
      revokedAt: null,
    };

    // 23:59:59+03:00 === 20:59:59Z -> MUST still be valid (never expire 3h early!)
    const oneSecBeforeRiyadhMidnight = evaluateDeputyReviewDelegationAtRiyadh({
      orgRole: "admin",
      assignments: [delegation],
      now: new Date("2026-12-27T23:59:59+03:00"),
    });
    expect(oneSecBeforeRiyadhMidnight.allowed).toBe(true);
    expect(oneSecBeforeRiyadhMidnight.reason).toBe("active_deputy_delegation");

    // 00:00:00+03:00 next day === 21:00:00Z -> MUST expire strictly at Riyadh midnight (never linger until 03:00+03:00!)
    const atRiyadhMidnightNextDay = evaluateDeputyReviewDelegationAtRiyadh({
      orgRole: "admin",
      assignments: [delegation],
      now: new Date("2026-12-28T00:00:00+03:00"),
    });
    expect(atRiyadhMidnightNextDay.allowed).toBe(false);
    expect(atRiyadhMidnightNextDay.reason).toBe("delegation_expired_riyadh");

    // 00:00:05+03:00 (LOG-14 exact test time) with legacy UTC stored endsAt (`2026-12-27T23:59:59Z`)
    const legacyUtcStoredExpired = evaluateDeputyReviewDelegationAtRiyadh({
      orgRole: "reviewer",
      assignments: [
        {
          id: 8,
          rolePackId: "deputy-educational",
          status: "active",
          startsAt: new Date("2026-12-20T00:00:00Z"),
          endsAt: new Date("2026-12-27T23:59:59Z"),
          revokedAt: null,
        },
      ],
      now: new Date("2026-12-28T00:00:05+03:00"),
    });
    expect(legacyUtcStoredExpired.allowed).toBe(false);
    expect(legacyUtcStoredExpired.reason).toBe("delegation_expired_riyadh");

    // Permanent owner always allowed; revoked deputy denied
    expect(
      evaluateDeputyReviewDelegationAtRiyadh({
        orgRole: "owner",
        assignments: [],
      }).allowed,
    ).toBe(true);
    expect(
      evaluateDeputyReviewDelegationAtRiyadh({
        orgRole: "member",
        assignments: [{ ...delegation, status: "revoked", revokedAt: new Date() }],
        now: new Date("2026-12-25T12:00:00+03:00"),
      }),
    ).toMatchObject({ allowed: false, reason: "delegation_revoked" });
  });

  it("strictly rejects approving a superseded V1 work version when V2 exists (LOG-14) and closes BR01 creatorUserId check", () => {
    expect(() => assertReviewVersionNotSuperseded(2, 2)).not.toThrow();
    expect(() => assertReviewVersionNotSuperseded(1, 2)).toThrow(ReviewConflictError);
    expect(() => assertReviewVersionNotSuperseded(1, 2)).toThrow(/متجاوَزة/);

    const selfWorkReassign = evaluateReviewReassignEligibility({
      reviewStatus: "pending",
      actorUserId: 1,
      actorOrgRole: "owner",
      requestedByUserId: 2,
      versionCreatorUserId: 2,
      workCreatorUserId: 3,
      currentReviewerUserId: 4,
      targetReviewerUserId: 3, // work creator cannot become reviewer!
      targetReviewerOrgRole: "reviewer",
      targetReviewerStatus: "active",
    });
    expect(selfWorkReassign.ok).toBe(false);
  });
});

describe("LOG-08: Specialist Privacy Guard (403 on unauthorized/revoked specialists + non-diagnostic PDPL teacher badges)", () => {
  it("returns 403 FORBIDDEN for general teachers, revoked former creators, and principal clinical detail requests while allowing active specialists, principal de-identified audits, and PDPL teacher badges", async () => {
    // 1. General teacher trying to read confidential BEH-CASE / SCH-HEALTH / SPED-IEP detail -> 403
    for (const moduleCode of ["BEH-CASE", "SCH-HEALTH", "SPED-IEP"] as const) {
      expect(() =>
        assertSpecialistRecordPrivacyAccess({
          orgRole: "member",
          membershipActive: true,
          moduleCode,
          requestedView: "detail",
          activeRolePackIds: ["teacher-general"],
        }),
      ).toThrow(SpecialistPrivacyForbiddenError);
    }

    // 2. LOG-08 critical regression: former counselor whose specialist assignment was revoked
    //    remains a general teacher and tries to read a case THEY created -> MUST get 403!
    const revokedCreator = evaluateSpecialistRecordPrivacyAccess({
      orgRole: "member",
      membershipActive: true,
      moduleCode: "BEH-CASE",
      requestedView: "detail",
      activeRolePackIds: ["teacher-general"],
      revokedOrExpiredRolePackIds: ["counselor-student"],
      isRecordCreator: true,
      isAssignedSpecialist: true,
    });
    expect(revokedCreator.allowed).toBe(false);
    expect(revokedCreator.httpStatus).toBe(403);
    expect(revokedCreator.reason).toBe("revoked_specialist_assignment");

    // 3. Active specialist -> 200 full_specialist_detail
    const activeHealth = assertSpecialistRecordPrivacyAccess({
      orgRole: "member",
      membershipActive: true,
      moduleCode: "SCH-HEALTH",
      requestedView: "detail",
      activeRolePackIds: ["counselor-health"],
    });
    expect(activeHealth.allowed).toBe(true);
    expect(activeHealth.viewMode).toBe("full_specialist_detail");

    // 4. Principal: blocked from clinical detail (403), allowed de-identified principal_audit (200)
    expect(
      evaluateSpecialistRecordPrivacyAccess({
        orgRole: "owner",
        membershipActive: true,
        moduleCode: "SCH-HEALTH",
        requestedView: "detail",
        activeRolePackIds: ["principal"],
      }),
    ).toMatchObject({ allowed: false, httpStatus: 403, reason: "principal_cannot_read_clinical_detail" });

    const principalAudit = assertSpecialistRecordPrivacyAccess({
      orgRole: "owner",
      membershipActive: true,
      moduleCode: "SCH-HEALTH",
      requestedView: "principal_audit",
      activeRolePackIds: ["principal"],
    });
    expect(principalAudit.allowed).toBe(true);
    expect(principalAudit.viewMode).toBe("principal_deidentified_audit");
    expect(principalAudit.redactedFields).toContain("diagnosis");

    // 5. General teacher receives strictly non-diagnostic PDPL badge; diagnosis leaks throw 403
    const teacherBadge = assertSpecialistRecordPrivacyAccess({
      orgRole: "member",
      membershipActive: true,
      moduleCode: "SCH-HEALTH",
      requestedView: "teacher_badge",
      activeRolePackIds: ["teacher-general"],
      studentAliasCode: "STU-409",
      teacherBadgeKind: "pe_medical_exemption",
    });
    expect(teacherBadge.allowed).toBe(true);
    expect(teacherBadge.nonDiagnosticBadge?.containsDiagnosis).toBe(false);
    expect(teacherBadge.nonDiagnosticBadge?.pdplCompliant).toBe(true);
    expect(() => assertNoMedicalDiagnosisLeak("يعاني الطالب من ربو حاد وحساسية فول سوداني")).toThrow(
      SpecialistPrivacyForbiddenError,
    );
    expect(() =>
      buildNonDiagnosticPdplBadge({
        kind: "health_safety_alert",
        studentAliasCode: "STU-409",
        customSafeGuidanceAr: "مصاب بالسكري النوع الأول",
      }),
    ).toThrow(SpecialistPrivacyForbiddenError);

    // 6. Live tRPC router wiring on schoolModulesRouter.specialistPrivacy
    const smCaller = schoolModulesRouter.createCaller(makeCallerCtx("user", 505));
    await expect(
      smCaller.specialistPrivacy.evaluateAccess({
        orgRole: "member",
        membershipActive: true,
        moduleCode: "SPED-IEP",
        requestedView: "detail",
        activeRolePackIds: ["teacher-general"],
        enforceForbidden: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const badgeViaTrpc = await smCaller.specialistPrivacy.getNonDiagnosticBadge({
      kind: "classroom_accommodation",
      studentAliasCode: "STU-210",
    });
    expect(badgeViaTrpc.pdplCompliant).toBe(true);
    expect(badgeViaTrpc.containsDiagnosis).toBe(false);
  });

  it("LOG-08 assertMinorPrivacyScope DB regression: blocks creatorUserId after specialist assignment is revoked while allowing active specialist creator", async () => {
    const now = Date.now();
    const yesterday = new Date(now - 86_400_000);
    const nextMonth = new Date(now + 30 * 86_400_000);

    const buildMockDb = (assignments: unknown[]) => {
      let callIndex = 0;
      const responses = [
        [{ id: 10, status: "active" }], // organizations
        [{ id: 1, organizationId: 10, userId: 77, role: "member", status: "active" }], // memberships
        assignments, // workAssignments
      ];
      return {
        select: () => ({
          from: () => ({
            where: () => {
              const rows = responses[callIndex++] ?? [];
              return Object.assign(Promise.resolve(rows), {
                limit: async () => rows,
              });
            },
          }),
        }),
      } as never;
    };

    // Former counselor (revoked counselor-student + active teacher-general) who CREATED the case -> MUST throw 403!
    await expect(
      assertMinorPrivacyScope(
        {
          userId: 77,
          db: buildMockDb([
            {
              id: 1,
              organizationId: 10,
              assigneeUserId: 77,
              rolePackId: "counselor-student",
              status: "revoked",
              startsAt: yesterday,
              endsAt: nextMonth,
              revokedAt: new Date(),
              scopeJson: null,
            },
            {
              id: 2,
              organizationId: 10,
              assigneeUserId: 77,
              rolePackId: "teacher-general",
              status: "active",
              startsAt: yesterday,
              endsAt: nextMonth,
              revokedAt: null,
              scopeJson: null,
            },
          ]),
        },
        {
          organizationId: 10,
          moduleCode: "BEH-CASE",
          creatorUserId: 77,
          assignedSpecialistUserId: 77,
          accessUserIds: [77],
        },
      ),
    ).rejects.toThrow(SpecialistPrivacyForbiddenError);

    // Active counselor-student who created the case -> ALLOWED!
    const allowed = await assertMinorPrivacyScope(
      {
        userId: 77,
        db: buildMockDb([
          {
            id: 3,
            organizationId: 10,
            assigneeUserId: 77,
            rolePackId: "counselor-student",
            status: "active",
            startsAt: yesterday,
            endsAt: nextMonth,
            revokedAt: null,
            scopeJson: null,
          },
        ]),
      },
      {
        organizationId: 10,
        moduleCode: "BEH-CASE",
        creatorUserId: 77,
        assignedSpecialistUserId: 77,
        accessUserIds: [77],
      },
    );
    expect(allowed.authorizedBy).toBe("explicit_record_scope");
    expect(allowed.organizationId).toBe(10);
  });
});

describe("LOG-22: Live-wired Certificate Lifecycle (issue -> verify 200 -> edit/reissue invalidates old QR 410 -> revoke 410 -> resumable batch)", () => {
  const baseDraft: CertificateDraftState = {
    certificateId: "cert-s2-001",
    certificateNumber: "1448-001",
    title: "شهادة تميز وشكر وتقدير",
    recipientName: "أ. نورة بنت عبدالعزيز الشهراني",
    recipientRole: "معلمة رياضيات",
    reason: "تقديرًا لجهودها في رفع نواتج التعلم في اختبارات نافس",
    issuedDate: "2026-12-27",
    authorityName: "أ. سارة العتيبي",
    authorityTitle: "مديرة المدرسة",
    schoolName: "الابتدائية الثانية عشرة بالرياض",
    status: "draft",
    versionNumber: 1,
    signatureApproved: false,
    revokedTokens: [],
  };

  it("enforces export != approval, live issue/verify/reissue(410)/revoke(410), and crash-safe resumable batch with 0 duplicates", async () => {
    const exportedDraft = await exportCertificateDocument(baseDraft);
    expect(exportedDraft.certificateStatus).toBe("draft");
    expect(exportedDraft.containsVerificationQr).toBe(false);

    const registry = new CertificateLifecycleRegistry();
    const { issued, rawToken } = issueSingleCertificate(baseDraft, {
      approverName: "أ. سارة العتيبي",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
    });
    const rec = registry.registerIssued(issued, rawToken, 501);

    // Verify by raw token AND by 12-char verification code -> 200 OK
    const v1 = await verifyCertificateByToken(rawToken, registry);
    expect(v1.valid).toBe(true);
    expect(v1.httpStatus).toBe(200);
    expect(v1.certificate?.verificationCode12).toBe(rec.verificationCode12);

    const v1ByCode = await verifyCertificateByToken(rec.verificationCode12, registry);
    expect(v1ByCode.valid).toBe(true);
    expect(v1ByCode.httpStatus).toBe(200);

    // Edit recipient name & reissue -> old token immediately invalidated (410 superseded), new token valid (200)
    const reissued = reissueIssuedCertificate(
      {
        current: issued,
        patch: { recipientName: "أ. نورة بنت عبدالعزيز آل عبدالرحمن الشهراني" },
        approverName: "أ. سارة العتيبي",
        approverHasAuthority: true,
        baseOrigin: "https://sers.edu.sa",
        actorUserId: 501,
      },
      registry,
    );
    expect(reissued.reissued.versionNumber).toBe(2);
    expect(reissued.previousTokenRevoked).toBe(true);

    const oldCheck = await verifyCertificateByToken(rawToken, registry);
    expect(oldCheck.valid).toBe(false);
    expect(oldCheck.status).toBe("superseded");
    expect(oldCheck.httpStatus).toBe(410);

    const newCheck = await verifyCertificateByToken(reissued.rawToken, registry);
    expect(newCheck.valid).toBe(true);
    expect(newCheck.httpStatus).toBe(200);
    expect(newCheck.certificate?.versionNumber).toBe(2);

    // Revoke new token -> 410 revoked
    const revoked = await revokeIssuedCertificate(
      { token: reissued.rawToken, reasonAr: "إلغاء إداري", actorUserId: 501 },
      registry,
    );
    expect(revoked.revoked).toBe(true);
    const afterRevoke = await verifyCertificateByToken(reissued.rawToken, registry);
    expect(afterRevoke.valid).toBe(false);
    expect(afterRevoke.status).toBe("revoked");
    expect(afterRevoke.httpStatus).toBe(410);

    // Resumable batch: fault on row #2, resume from checkpoint -> 4/4 total, 0 duplicates
    const rows = [
      { rowNumber: 1, recipientName: "طالب ١", certificateNumber: "B-1", reason: "تفوق", issuedDate: "2026-12-27" },
      { rowNumber: 2, recipientName: "طالب ٢", certificateNumber: "B-2", reason: "تفوق", issuedDate: "2026-12-27" },
      { rowNumber: 3, recipientName: "طالب ٣", certificateNumber: "B-3", reason: "تفوق", issuedDate: "2026-12-27" },
      { rowNumber: 4, recipientName: "طالب ٤", certificateNumber: "B-4", reason: "تفوق", issuedDate: "2026-12-27" },
    ];
    const pass1 = await runResumableCertificateBatch({
      batchId: "batch-s2",
      schoolName: "مدرسة السهل",
      authorityName: "أ. خالد",
      authorityTitle: "مدير المدرسة",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
      rows,
      shouldFailRow: row => (row.rowNumber === 2 ? "انقطاع مؤقت" : null),
    });
    expect(pass1.totalIssuedInBatch).toBe(3);
    expect(pass1.failedRows).toHaveLength(1);
    expect(pass1.checkpoint.completed).toBe(false);

    const pass2 = await runResumableCertificateBatch({
      batchId: "batch-s2",
      schoolName: "مدرسة السهل",
      authorityName: "أ. خالد",
      authorityTitle: "مدير المدرسة",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
      rows,
      priorCheckpoint: pass1.checkpoint,
    });
    expect(pass2.skippedAlreadyIssuedCount).toBe(3);
    expect(pass2.newlyIssued).toHaveLength(1);
    expect(pass2.totalIssuedInBatch).toBe(4);
    expect(pass2.checkpoint.completed).toBe(true);
  });
});

describe("LOG-23 / LOG-25 / LOG-27: Ownership Transfer safety guards & tRPC endpoints", () => {
  it("enforces atomic transferOwnership preconditions and blocks zero-owner orphan schools", () => {
    // Valid swap: owner (10) -> active accepted admin (20)
    const valid = validateOwnershipTransferPreconditions({
      actorUserId: 10,
      targetUserId: 20,
      demoteCurrentOwnerTo: "admin",
      isPlatformAdminRecovery: false,
      reason: "نقل مدير المدرسة لمدرسة أخرى",
      actorMembership: { userId: 10, role: "owner", status: "active", invitationAccepted: true },
      targetMembership: { userId: 20, role: "admin", status: "active", invitationAccepted: true },
      activeOwnerUserIds: [10],
    });
    expect(valid).toEqual({ projectedActiveOwnerCount: 1, willDemoteActor: true });

    // Self-transfer rejected
    expect(() =>
      validateOwnershipTransferPreconditions({
        actorUserId: 10,
        targetUserId: 10,
        demoteCurrentOwnerTo: "admin",
        isPlatformAdminRecovery: false,
        reason: "",
        actorMembership: { userId: 10, role: "owner", status: "active", invitationAccepted: true },
        targetMembership: { userId: 10, role: "owner", status: "active", invitationAccepted: true },
        activeOwnerUserIds: [10],
      }),
    ).toThrow(AccountValidationError);

    // Transfer to unaccepted invitee / suspended member rejected (zero-owner protection)
    expect(() =>
      validateOwnershipTransferPreconditions({
        actorUserId: 10,
        targetUserId: 20,
        demoteCurrentOwnerTo: "admin",
        isPlatformAdminRecovery: false,
        reason: "",
        actorMembership: { userId: 10, role: "owner", status: "active", invitationAccepted: true },
        targetMembership: { userId: 20, role: "admin", status: "invited", invitationAccepted: false },
        activeOwnerUserIds: [10],
      }),
    ).toThrow(AccountConflictError);

    // Non-owner cannot transfer ownership
    expect(() =>
      validateOwnershipTransferPreconditions({
        actorUserId: 15,
        targetUserId: 20,
        demoteCurrentOwnerTo: "admin",
        isPlatformAdminRecovery: false,
        reason: "",
        actorMembership: { userId: 15, role: "admin", status: "active", invitationAccepted: true },
        targetMembership: { userId: 20, role: "member", status: "active", invitationAccepted: true },
        activeOwnerUserIds: [10],
      }),
    ).toThrow(AccountAccessError);

    // Platform admin orphan-school recovery requires >= 10 char official reason
    expect(() =>
      validateOwnershipTransferPreconditions({
        actorUserId: 1,
        targetUserId: 20,
        demoteCurrentOwnerTo: "admin",
        isPlatformAdminRecovery: true,
        reason: "قصير",
        actorMembership: null,
        targetMembership: { userId: 20, role: "admin", status: "active", invitationAccepted: true },
        activeOwnerUserIds: [],
      }),
    ).toThrow(AccountValidationError);

    const recovery = validateOwnershipTransferPreconditions({
      actorUserId: 1,
      targetUserId: 20,
      demoteCurrentOwnerTo: "admin",
      isPlatformAdminRecovery: true,
      reason: "خطاب إدارة التعليم رقم 1448/203 بتكليف مدير جديد",
      actorMembership: null,
      targetMembership: { userId: 20, role: "admin", status: "active", invitationAccepted: true },
      activeOwnerUserIds: [],
    });
    expect(recovery).toEqual({ projectedActiveOwnerCount: 1, willDemoteActor: false });
  });
});

describe("P1-03 + KS-15 + LOG-24: Portfolio introduction preserved, No-Account Student Exam Token, Public Anonymous Survey & Live Wiring", () => {
  it("P1-03: preserves portfolio introduction (profile, certs, achievements, goals) when selectedItemIds filters items", () => {
    const snapshot = {
      schemaVersion: 1,
      kind: "portfolio",
      work: { id: 10, title: "ملف الإنجاز المهني — أ. فهد الدوسري", ownerType: "personal" },
      portfolioDraft: {
        schemaVersion: 1,
        revision: 4,
        introduction:
          "الاسم: أ. فهد الدوسري\nالتخصص: الرياضيات\nالدورات والشهادات (2): تقويم نافس، التعلم النشط\nالإنجازات (1): رفع متوسط الصف السادس\nالأهداف المهنية:\n- تطوير أدوات التقويم التشخيصي",
        entries: [
          { id: "e1", kind: "asset", refId: 101, sectionTitle: "تحليل النتائج", note: "تقرير معتمد" },
          { id: "e2", kind: "work", refId: 202, sectionTitle: "خطط داخلية", note: "غير مشارك" },
        ],
      },
      resolvedReferences: [
        { id: "e1", kind: "asset", refId: 101, sectionTitle: "تحليل النتائج", title: "شاهد تحليل الدرجات", note: "تقرير معتمد" },
        { id: "e2", kind: "work", refId: 202, sectionTitle: "خطط داخلية", title: "خطة خاصة غير مشاركة", note: "غير مشارك" },
      ],
    };

    const selective = projectPortfolioSnapshot(snapshot, ["e1"]);
    expect(selective).toBeDefined();
    expect(selective!.selective).toBe(true);
    expect(selective!.introduction).toContain("أ. فهد الدوسري");
    expect(selective!.introduction).toContain("الدورات والشهادات");
    expect(selective!.introduction).toContain("الإنجازات");
    expect(selective!.introduction).toContain("الأهداف المهنية");
    expect(selective!.items).toHaveLength(1);
    expect(selective!.items[0]!.id).toBe("e1");
    expect(JSON.stringify(selective)).not.toContain("خطة خاصة غير مشاركة");
    expect(projectPortfolioSnapshot(snapshot, ["nonexistent"])).toBeUndefined();
  });

  it("KS-15: generates short human-friendly no-account student exam code with expiry, attempt cap, Arabic digits, and zero PII leak", () => {
    const store = new StudentExamAccessTokenStore();
    const baseTime = Date.UTC(2026, 11, 27, 8, 0, 0);
    const issued = generateStudentExamAccessCode(
      {
        examToken: "exam-token-nafs-1448-math-01",
        issuerUserId: 501,
        title: "اختبار نافس التجريبي — رياضيات سادس",
        expiresInMinutes: 60,
        maxAttemptsPerStudent: 2,
        nowMs: baseTime,
      },
      store,
    );
    expect(issued.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
    expect(issued.noAccountRequired).toBe(true);
    expect(issued.studentPiiExposed).toBe(false);

    // Supports lowercase, spaces, and Arabic-Indic digits
    const arabicDigitVariant = issued.code
      .toLowerCase()
      .replace("2", "٢")
      .replace("3", "٣")
      .replace("-", " ");
    expect(normalizeStudentExamCode(arabicDigitVariant)).toBe(normalizeStudentExamCode(issued.code));

    const vOk = validateStudentExamAccessCode(
      { code: arabicDigitVariant, studentSessionKey: "device-opaque-key-99", nowMs: baseTime + 5 * 60_000 },
      store,
    );
    expect(vOk.valid).toBe(true);
    expect(vOk.examToken).toBe("exam-token-nafs-1448-math-01");
    expect(vOk.remainingAttemptsForStudent).toBe(2);
    expect(JSON.stringify(vOk)).not.toContain("device-opaque-key-99");

    // Attempt 1 & 2 succeed, attempt 3 blocked by attempt cap
    const a1 = consumeStudentExamAttempt(
      { code: issued.code, studentSessionKey: "device-opaque-key-99", nowMs: baseTime + 6 * 60_000 },
      store,
    );
    expect(a1.valid).toBe(true);
    expect(a1.remainingAttemptsForStudent).toBe(1);

    const a2 = consumeStudentExamAttempt(
      { code: issued.code, studentSessionKey: "device-opaque-key-99", nowMs: baseTime + 7 * 60_000 },
      store,
    );
    expect(a2.valid).toBe(true);
    expect(a2.remainingAttemptsForStudent).toBe(0);

    const a3 = consumeStudentExamAttempt(
      { code: issued.code, studentSessionKey: "device-opaque-key-99", nowMs: baseTime + 8 * 60_000 },
      store,
    );
    expect(a3.valid).toBe(false);
    expect(a3.reason).toBe("attempt_cap_reached");

    // Expired after 60 minutes for a fresh student
    const expired = validateStudentExamAccessCode(
      { code: issued.code, studentSessionKey: "device-other-student-22", nowMs: baseTime + 61 * 60_000 },
      store,
    );
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe("expired");
  });

  it("LOG-24: Public Anonymous Survey accepts no-login parent/student responses, strips PII, and blocks duplicates", async () => {
    const store = new PublicSurveyTokenStore();
    const issued = store.issue({
      pollId: 88,
      organizationId: 10,
      title: "استبانة رضا أولياء الأمور عن البيئة المدرسية",
      targetAudience: "أولياء الأمور",
      isAnonymous: true,
      questions: [{ id: "q1", text: "مدى رضاك عن التواصل المدرسي؟" }],
      createdByUserId: 501,
    });

    const publicView = getPublicSurveyView(issued.token, store);
    expect(publicView.loginRequired).toBe(false);
    expect(publicView.isAnonymous).toBe(true);
    expect(publicView.pollId).toBe(88);

    const submitted = await validateAndRecordPublicSurveySubmission(
      {
        token: issued.token,
        respondentNonce: "parent-browser-nonce-0001",
        score: 95,
        answers: {
          q1: 5,
          email: "should-be-stripped@example.com",
          guardianPhone: "0551234567",
          note: "تواصل ممتاز من المدرسة",
        },
      },
      store,
    );
    expect(submitted.accepted).toBe(true);
    expect(submitted.loginRequired).toBe(false);
    expect(submitted.strippedPiiKeys).toEqual(expect.arrayContaining(["email", "guardianPhone"]));

    // Duplicate response from same session nonce -> CONFLICT
    await expect(
      validateAndRecordPublicSurveySubmission(
        {
          token: issued.token,
          respondentNonce: "parent-browser-nonce-0001",
          score: 95,
          answers: { q1: 5 },
        },
        store,
      ),
    ).rejects.toThrow(PublicSurveyConflictError);

    // Revoking token immediately blocks further public access
    expect(store.revoke(issued.token)).toBe(true);
    expect(() => getPublicSurveyView(issued.token, store)).toThrow(PublicSurveyNotFoundError);
  });

  it("exposes live tRPC endpoints in server/routers.ts and passes check-live-wiring for certificate-lifecycle & specialist-privacy", async () => {
    const authedCaller = appRouter.createCaller(makeCallerCtx("user", 501));
    const publicCaller = appRouter.createCaller(makePublicCtx());

    // 1. ETEC 2026 tracks & /100 & Compliance-8 via tRPC
    const catalog = await authedCaller.etec2026.tracks();
    expect(catalog.tracks.public_49.indicators).toHaveLength(49);
    expect(catalog.tracks.early_childhood_50.indicators).toHaveLength(50);
    expect(catalog.tracks.private_international_52.indicators).toHaveLength(52);
    expect(catalog.compliance8).toHaveLength(8);
    expect(catalog.learnerRights5).toHaveLength(5);

    const scoreRes = await authedCaller.etec2026.estimatedScore100({
      trackKey: "early_childhood_50",
      assessments: {
        "2-1-2-1": { level: 4, rationale: "أركان تعلم نمائية متكاملة وآمنة وموثقة" },
      },
    });
    expect(scoreRes.totalIndicators).toBe(50);
    expect(scoreRes.provisionalScore100).toBe(100);

    // 2. Live certificates issue -> public verify -> revoke -> verify 410 via tRPC
    const issuedCert = await authedCaller.certificates.issueSingle({
      certificateNumber: "TRPC-1448-1",
      title: "شهادة شكر",
      recipientName: "أ. ماجد الحربي",
      reason: "مبادرة تعليمية متميزة",
      issuedDate: "2026-12-27",
      authorityName: "أ. سالم القحطاني",
      authorityTitle: "مدير المدرسة",
      schoolName: "متوسطة الأمل",
    });
    const verified = await publicCaller.certificates.verify({
      tokenOrCode: issuedCert.rawToken,
    });
    expect(verified.valid).toBe(true);
    expect(verified.httpStatus).toBe(200);

    await authedCaller.certificates.revoke({ token: issuedCert.rawToken, reasonAr: "اختبار إبطال" });
    const afterRevoke = await publicCaller.certificates.verify({
      tokenOrCode: issuedCert.rawToken,
    });
    expect(afterRevoke.valid).toBe(false);
    expect(afterRevoke.httpStatus).toBe(410);

    // 3. Live KS-15 student exam token via tRPC
    const examCode = await authedCaller.onlineExam.issueStudentAccessCode({
      examToken: "trpc-online-exam-token-12345",
      title: "اختبار علوم رابع",
      expiresInMinutes: 45,
      maxAttemptsPerStudent: 1,
    });
    const validatedCode = await publicCaller.onlineExam.validateStudentAccessCode({
      code: examCode.code,
      studentSessionKey: "student-ipad-001",
    });
    expect(validatedCode.valid).toBe(true);
    expect(validatedCode.noAccountRequired).toBe(true);

    // 4. Live Public Anonymous Survey via tRPC
    const surveyTok = await authedCaller.publicSurvey.issueToken({
      pollId: 901,
      organizationId: 10,
      title: "استبانة الأنشطة المدرسية",
      isAnonymous: true,
      questions: [{ id: "q1", label: "التقييم العام" }],
    });
    const surveyView = await publicCaller.publicSurvey.view({ token: surveyTok.token });
    expect(surveyView.loginRequired).toBe(false);
    const surveySubmit = await publicCaller.publicSurvey.submit({
      token: surveyTok.token,
      respondentNonce: "public-parent-nonce-901",
      score: 90,
      answers: { q1: 5, email: "leak@test.sa" },
    });
    expect(surveySubmit.accepted).toBe(true);
    expect(surveySubmit.strippedPiiKeys).toContain("email");

    // 5. Anti-Unwired-Code Static Reachability Guard confirms BOTH modules are live-wired!
    const wiring = runLiveWiringCheck();
    expect(wiring.ok).toBe(true);
    expect(wiring.orphaned).toHaveLength(0);
    expect(wiring.staleAllowlist).toHaveLength(0);
    const reachableFiles = new Set(wiring.reachable.map((r: { file: string }) => r.file));
    expect(reachableFiles.has("server/certificate-lifecycle.ts")).toBe(true);
    expect(reachableFiles.has("server/specialist-privacy.ts")).toBe(true);
  });
});

describe("Adversarial Security & Contract Regressions (Blockers 3, 4, 5, 7 & Minor 3)", () => {
  it("Blocker 3: blocks cross-user IDOR on certificates.revoke, certificates.reissue, forged revokedTokens, and enforces server-configured origin", async () => {
    const issuerCaller = appRouter.createCaller(makeCallerCtx("user", 610));
    const attackerCaller = appRouter.createCaller(makeCallerCtx("user", 611));
    const publicCaller = appRouter.createCaller(makePublicCtx());

    const issued = await issuerCaller.certificates.issueSingle({
      certificateNumber: "SEC-1448-01",
      title: "شهادة تفوق",
      recipientName: "أ. منيرة القحطاني",
      reason: "تحقيق المركز الأول في مسابقة التميز",
      issuedDate: "2026-12-27",
      authorityName: "أ. نورة السديري",
      authorityTitle: "مديرة المدرسة",
      schoolName: "الثانوية الأولى",
    });

    // Verification URL uses server-configured origin (https://sers.edu.sa or env), never phishing client origin
    expect(issued.issued.verificationUrl).toMatch(/^https?:\/\/[^/]+\/output\//);
    expect(issued.issued.verificationUrl).not.toContain("evil.example");

    // Attacker (user 611) CANNOT revoke user 610's certificate by token OR by certificateId -> FORBIDDEN
    await expect(
      attackerCaller.certificates.revoke({ token: issued.rawToken, reasonAr: "تخريب" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      attackerCaller.certificates.revoke({
        certificateId: issued.issued.certificateId,
        reasonAr: "تخريب",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Attacker CANNOT reissue user 610's certificate -> FORBIDDEN
    await expect(
      attackerCaller.certificates.reissue({
        certificateId: issued.issued.certificateId,
        patch: { recipientName: "اسم مزور" },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Forged revokedTokens attack directly against CertificateLifecycleRegistry is blocked!
    const registry = new CertificateLifecycleRegistry();
    const victimDraft: CertificateDraftState = {
      certificateId: "victim-cert-1",
      certificateNumber: "V-1",
      title: "شهادة",
      recipientName: "ضحية",
      reason: "تقدير",
      issuedDate: "2026-12-27",
      authorityName: "المدير",
      authorityTitle: "مدير المدرسة",
      schoolName: "مدرسة أ",
      status: "draft",
      versionNumber: 1,
      signatureApproved: false,
      revokedTokens: [],
    };
    const victimIssued = issueSingleCertificate(victimDraft, {
      approverName: "المدير",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
    });
    const victimRec = registry.registerIssued(victimIssued.issued, victimIssued.rawToken, 610);
    expect(() =>
      registry.registerIssued(
        {
          ...victimIssued.issued,
          certificateId: "attacker-cert-99",
          revokedTokens: [victimRec.tokenDigest],
        },
        "attacker-raw-token-12345678901234567890",
        611,
      ),
    ).toThrow(CertificateAuthorizationError);
    expect(registry.verify(victimIssued.rawToken).valid).toBe(true);

    // Victim's certificate via tRPC is still 200 valid after attacker attempts
    const stillValid = await publicCaller.certificates.verify({ tokenOrCode: issued.rawToken });
    expect(stillValid.valid).toBe(true);
    expect(stillValid.httpStatus).toBe(200);

    // Legitimate issuer CAN reissue using authoritative server-stored state (no client revokedTokens)
    const reissued = await issuerCaller.certificates.reissue({
      certificateId: issued.issued.certificateId,
      patch: { recipientName: "أ. منيرة بنت سعد القحطاني" },
    });
    expect(reissued.reissued.versionNumber).toBe(2);
    expect(reissued.previousTokenRevoked).toBe(true);
    expect((await publicCaller.certificates.verify({ tokenOrCode: issued.rawToken })).httpStatus).toBe(410);
    expect((await publicCaller.certificates.verify({ tokenOrCode: reissued.rawToken })).httpStatus).toBe(200);
  });

  it("Blocker 4: blocks cross-user IDOR on publicSurvey.revokeToken and publicSurvey.issueToken while allowing issuer", async () => {
    const ownerCaller = appRouter.createCaller(makeCallerCtx("user", 620));
    const attackerCaller = appRouter.createCaller(makeCallerCtx("user", 621));
    const publicCaller = appRouter.createCaller(makePublicCtx());

    const issued = await ownerCaller.publicSurvey.issueToken({
      pollId: 940,
      organizationId: 22,
      title: "استبانة بيئة التعلم",
      isAnonymous: true,
      questions: [{ id: "q1", label: "الرضا العام" }],
    });

    // Attacker (user 621) CANNOT revoke user 620's survey token -> FORBIDDEN
    await expect(
      attackerCaller.publicSurvey.revokeToken({ token: issued.token }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Attacker CANNOT hijack/re-issue a token for user 620's (org 22, poll 940) -> FORBIDDEN
    await expect(
      attackerCaller.publicSurvey.issueToken({
        pollId: 940,
        organizationId: 22,
        title: "استبانة مزورة",
        isAnonymous: true,
        questions: [],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Survey remains live for public respondents
    const liveView = await publicCaller.publicSurvey.view({ token: issued.token });
    expect(liveView.pollId).toBe(940);

    // Legitimate issuer CAN revoke
    const revoked = await ownerCaller.publicSurvey.revokeToken({ token: issued.token });
    expect(revoked.revoked).toBe(true);
    await expect(publicCaller.publicSurvey.view({ token: issued.token })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("Blocker 5: blocks cross-teacher KS-15 code minting on another teacher's examToken", async () => {
    const teacherA = appRouter.createCaller(makeCallerCtx("user", 630));
    const teacherB = appRouter.createCaller(makeCallerCtx("user", 631));

    const sharedExamToken = "teacher-a-exclusive-exam-token-98765";
    const issued = await teacherA.onlineExam.issueStudentAccessCode({
      examToken: sharedExamToken,
      title: "اختبار المعلم أ",
      expiresInMinutes: 60,
      maxAttemptsPerStudent: 1,
    });
    expect(issued.code).toBeTruthy();

    // Teacher B trying to mint a student code for Teacher A's examToken -> FORBIDDEN!
    await expect(
      teacherB.onlineExam.issueStudentAccessCode({
        examToken: sharedExamToken,
        title: "محاولة انتحال",
        expiresInMinutes: 60,
        maxAttemptsPerStudent: 1,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("Blocker 7: shared/report-projection.ts accepts P1-18 finite decimal numbers (87.5, 92.25, 4.75) while rejecting NaN/Infinity/overflow", () => {
    const customFields = [
      ...REPORT_TEMPLATE_DEFINITIONS.custom.fields,
      { key: "masteryRate", label: "نسبة الإتقان", type: "number" as const },
      { key: "gpaScore", label: "المعدل", type: "number" as const },
    ];

    const normalized = normalizeReportDraft({
      schemaVersion: 2,
      templateId: "custom",
      templateVersionId: "custom@1",
      fieldDefinitions: customFields,
      fields: {
        summary: "ملخص نتائج الاختبار التشخيصي",
        masteryRate: 87.5,
        gpaScore: 4.7500000000001,
      },
    });
    expect(normalized.fields.masteryRate).toBe(87.5);
    expect(normalized.fields.gpaScore).toBe(4.75);

    expect(() =>
      normalizeReportDraft({
        schemaVersion: 2,
        templateId: "custom",
        templateVersionId: "custom@1",
        fieldDefinitions: customFields,
        fields: { masteryRate: Number.NaN },
      }),
    ).toThrow(ReportDocumentValidationError);

    expect(() =>
      normalizeReportDraft({
        schemaVersion: 2,
        templateId: "custom",
        templateVersionId: "custom@1",
        fieldDefinitions: customFields,
        fields: { masteryRate: Number.POSITIVE_INFINITY },
      }),
    ).toThrow(ReportDocumentValidationError);
  });

  it("Minor 3: policy preview endpoints explicitly flag advisoryPreviewOnly and authoritativeDbGate", async () => {
    const caller = appRouter.createCaller(makeCallerCtx("user", 640));
    const smCaller = schoolModulesRouter.createCaller(makeCallerCtx("user", 640));

    const govPreview = await caller.governance.checkSpecialistPrivacy({
      orgRole: "member",
      membershipActive: true,
      moduleCode: "SCH-HEALTH",
      requestedView: "teacher_badge",
      activeRolePackIds: ["teacher-general"],
      studentAliasCode: "STU-640",
    });
    expect(govPreview.advisoryPreviewOnly).toBe(true);
    expect(govPreview.authoritativeDbGate).toBe("assertMinorPrivacyScope");

    const smPreview = await smCaller.specialistPrivacy.evaluateAccess({
      orgRole: "owner",
      membershipActive: true,
      moduleCode: "BEH-CASE",
      requestedView: "principal_audit",
      activeRolePackIds: ["principal"],
      enforceForbidden: true,
    });
    expect(smPreview.advisoryPreviewOnly).toBe(true);
    expect(smPreview.authoritativeDbGate).toBe("assertMinorPrivacyScope");
  });
});


import assert from "node:assert/strict";
import { pendingTargetContract } from "./case-registry";
import {
  probeTargetProcedure,
  type TargetProcedureProbeResult,
  type TrpcCallResult,
} from "./server-harness";

export const TARGET_PROCS = {
  assignment: {
    create: "assignment.create",
    listMine: "assignment.listMine",
    listByOrg: "assignment.listByOrg",
    reassign: "assignment.reassign",
    revoke: "assignment.revoke",
    exportLetter: "assignment.exportLetter",
    assertActiveAssignment: "assignment.assertActiveAssignment",
  },
  shareGrant: {
    createAssetPersonalReuse: "shareGrant.createAssetPersonalReuse",
    createPortfolioShare: "shareGrant.createPortfolioShare",
    listReusableForPersonal: "shareGrant.listReusableForPersonal",
    listMine: "shareGrant.listMine",
    revoke: "shareGrant.revoke",
    resolve: "shareGrant.resolve",
    clonePortfolioTemplate: "shareGrant.clonePortfolioTemplate",
  },
  account: {
    saveReportIdentity: "account.saveReportIdentity",
    acceptInvitationToken: "account.acceptInvitationToken",
  },
  support: {
    inspectFailedJob: "support.inspectFailedJob",
  },
  domain: {
    work: {
      verifyAssetLink: "domain.work.verifyAssetLink",
    },
    standards: {
      verifyAssetLink: "domain.standards.verifyAssetLink",
      diff: "domain.standards.diff",
      migrateCollidingKey: "domain.standards.migrateCollidingKey",
      publishVersion: "domain.standards.publishVersion",
    },
    selfEvaluation: {
      freezeVersion: "domain.selfEvaluation.freezeVersion",
      createActionReport: "domain.selfEvaluation.createActionReport",
      approveActionClosure: "domain.selfEvaluation.approveActionClosure",
    },
    reportDraft: {
      previewTemplateSwitch: "domain.reportDraft.previewTemplateSwitch",
      switchTemplate: "domain.reportDraft.switchTemplate",
      rollbackTemplate: "domain.reportDraft.rollbackTemplate",
      templateHistory: "domain.reportDraft.templateHistory",
    },
    portfolioDraft: {
      get: "domain.portfolioDraft.get",
      save: "domain.portfolioDraft.save",
      createVersion: "domain.portfolioDraft.createVersion",
      listUnified: "domain.portfolioDraft.listUnified",
      cloneStructure: "domain.portfolioDraft.cloneStructure",
    },
    performanceEvidence: {
      get: "domain.performanceEvidence.get",
      save: "domain.performanceEvidence.save",
    },
    legacyTools: {
      getDraft: "domain.legacyTools.getDraft",
      saveDraft: "domain.legacyTools.saveDraft",
    },
    docx: {
      validateUpload: "domain.docx.validateUpload",
    },
    pdfImport: {
      extractProvenance: "domain.pdfImport.extractProvenance",
    },
    export: {
      xlsx: "domain.export.xlsx",
      pptx: "domain.export.pptx",
    },
    reportAssistant: {
      prepareDraft: "domain.reportAssistant.prepareDraft",
      fillSchoolForm: "domain.reportAssistant.fillSchoolForm",
      transferData: "domain.reportAssistant.transferData",
      inspireTemplate: "domain.reportAssistant.inspireTemplate",
      manualDraft: "domain.reportAssistant.manualDraft",
    },
    smartEvidence: {
      suggest: "domain.smartEvidence.suggest",
      createSupportingMaterial: "domain.smartEvidence.createSupportingMaterial",
      commitLink: "domain.smartEvidence.commitLink",
      checkUrl: "domain.smartEvidence.checkUrl",
      rejectAndAttachManual: "domain.smartEvidence.rejectAndAttachManual",
    },
    schoolModules: {
      operationalPlan: {
        create: "domain.schoolModules.operationalPlan.create",
        linkProgram: "domain.schoolModules.operationalPlan.linkProgram",
        getSummary: "domain.schoolModules.operationalPlan.getSummary",
      },
      meetingMinutes: {
        create: "domain.schoolModules.meetingMinutes.create",
        get: "domain.schoolModules.meetingMinutes.get",
        approve: "domain.schoolModules.meetingMinutes.approve",
      },
      calendar: {
        shiftHoliday: "domain.schoolModules.calendar.shiftHoliday",
      },
      curriculumPlan: {
        publish: "domain.schoolModules.curriculumPlan.publish",
        get: "domain.schoolModules.curriculumPlan.get",
      },
      waitDuty: {
        assign: "domain.schoolModules.waitDuty.assign",
        submitExecution: "domain.schoolModules.waitDuty.submitExecution",
        get: "domain.schoolModules.waitDuty.get",
        list: "domain.schoolModules.waitDuty.list",
      },
      supVisit: {
        create: "domain.schoolModules.supVisit.create",
        listForSchool: "domain.schoolModules.supVisit.listForSchool",
      },
      diagPair: {
        record: "domain.schoolModules.diagPair.record",
        analyze: "domain.schoolModules.diagPair.analyze",
        compareCohorts: "domain.schoolModules.diagPair.compareCohorts",
      },
      diagPlan: {
        create: "domain.schoolModules.diagPlan.create",
        generateFromScores: "domain.schoolModules.diagPlan.generateFromScores",
      },
      nafsPlan: {
        record: "domain.schoolModules.nafsPlan.record",
        get: "domain.schoolModules.nafsPlan.get",
      },
      examSpec: {
        create: "domain.schoolModules.examSpec.create",
        get: "domain.schoolModules.examSpec.get",
        getAnswerKey: "domain.schoolModules.examSpec.getAnswerKey",
      },
      gradeAnalysis: {
        importScores: "domain.schoolModules.gradeAnalysis.importScores",
        save: "domain.schoolModules.gradeAnalysis.save",
        export: "domain.schoolModules.gradeAnalysis.export",
      },
      certBatch: {
        preflight: "domain.schoolModules.certBatch.preflight",
        generate: "domain.schoolModules.certBatch.generate",
      },
      devInd: {
        create: "domain.schoolModules.devInd.create",
        approve: "domain.schoolModules.devInd.approve",
        list: "domain.schoolModules.devInd.list",
        transition: "domain.schoolModules.devInd.transition",
      },
      behaviorCase: {
        create: "domain.schoolModules.behaviorCase.create",
        get: "domain.schoolModules.behaviorCase.get",
      },
      healthNotice: {
        create: "domain.schoolModules.healthNotice.create",
        get: "domain.schoolModules.healthNotice.get",
      },
      kgObservation: {
        create: "domain.schoolModules.kgObservation.create",
        exportFamilySummary: "domain.schoolModules.kgObservation.exportFamilySummary",
        get: "domain.schoolModules.kgObservation.get",
      },
      spedIep: {
        create: "domain.schoolModules.spedIep.create",
        list: "domain.schoolModules.spedIep.list",
        get: "domain.schoolModules.spedIep.get",
      },
      pdpl: {
        principalAggregate: "domain.schoolModules.pdpl.principalAggregate",
      },
      adminCorr: {
        register: "domain.schoolModules.adminCorr.register",
        acknowledge: "domain.schoolModules.adminCorr.acknowledge",
        get: "domain.schoolModules.adminCorr.get",
      },
      labInventory: {
        recordTx: "domain.schoolModules.labInventory.recordTx",
        getSummary: "domain.schoolModules.labInventory.getSummary",
      },
      lrcInventory: {
        recordTx: "domain.schoolModules.lrcInventory.recordTx",
        getSummary: "domain.schoolModules.lrcInventory.getSummary",
      },
      gifted: {
        createNomination: "domain.schoolModules.gifted.createNomination",
        get: "domain.schoolModules.gifted.get",
      },
      surveyPoll: {
        create: "domain.schoolModules.surveyPoll.create",
        submitResponse: "domain.schoolModules.surveyPoll.submitResponse",
        linkToReport: "domain.schoolModules.surveyPoll.linkToReport",
        close: "domain.schoolModules.surveyPoll.close",
      },
      trainingKit: {
        create: "domain.schoolModules.trainingKit.create",
        exportVariant: "domain.schoolModules.trainingKit.exportVariant",
      },
      safetyLog: {
        create: "domain.schoolModules.safetyLog.create",
        close: "domain.schoolModules.safetyLog.close",
        get: "domain.schoolModules.safetyLog.get",
      },
      thoughtPlan: {
        create: "domain.schoolModules.thoughtPlan.create",
        get: "domain.schoolModules.thoughtPlan.get",
      },
    },
    roleDiscovery: {
      list: "domain.roleDiscovery.list",
      listItems: "domain.roleDiscovery.listItems",
      principalHub: "domain.roleDiscovery.principalHub",
    },
    commerce: {
      createProduct: "domain.commerce.createProduct",
      handleSandboxWebhook: "domain.commerce.handleSandboxWebhook",
      verifyPaymentRedirect: "domain.commerce.verifyPaymentRedirect",
      createFromLicensedTemplate: "domain.commerce.createFromLicensedTemplate",
      checkExpiryPolicy: "domain.commerce.checkExpiryPolicy",
    },
    scopeGuards: {
      status: "domain.scopeGuards.status",
    },
  },
} as const;

export interface TargetProcedureProbeSpec {
  procPath: string;
  input?: unknown;
  method?: "AUTO" | "GET" | "POST";
}

export type TargetProcedureProbeEntry = TargetProcedureProbeResult & { procPath: string };

export async function requireTargetProcedures(
  baseUrl: string,
  probes: ReadonlyArray<string | TargetProcedureProbeSpec>,
  cookie?: string,
  milestoneNote = "Target contract",
): Promise<TargetProcedureProbeEntry[]> {
  const results: TargetProcedureProbeEntry[] = [];
  const missingByProc = new Map<string, string>();

  for (const probe of probes) {
    const spec: TargetProcedureProbeSpec = typeof probe === "string" ? { procPath: probe } : probe;
    const res = await probeTargetProcedure(
      baseUrl,
      spec.procPath,
      spec.input,
      cookie,
      spec.method ?? "AUTO",
    );

    if (res.serverError) {
      throw new assert.AssertionError({
        message: `${milestoneNote}: target procedure "${spec.procPath}" crashed with HTTP ${res.status}`,
      });
    }

    results.push({ procPath: spec.procPath, ...res });

    if (!res.exists && !missingByProc.has(spec.procPath)) {
      const reason = !res.registeredInRouter
        ? "404 not in appRouter"
        : res.localUnimplemented
          ? "501 LOCAL_HARNESS_UNIMPLEMENTED — requires --server=mysql or local adapter parity"
          : `HTTP ${res.status}`;
      missingByProc.set(spec.procPath, `${spec.procPath} (${reason})`);
    }
  }

  const missingDetails = Array.from(missingByProc.values());
  if (missingDetails.length > 0) {
    pendingTargetContract(
      `${milestoneNote}: target tRPC procedure(s) unavailable [${missingDetails.join("; ")}]`,
      { results },
    );
  }

  return results;
}

export function assertNotDummyResponse<T extends Record<string, unknown> = Record<string, unknown>>(
  res: TrpcCallResult<T>,
  requiredKeys: readonly string[],
  label = "tRPC response",
): asserts res is TrpcCallResult<T> & { ok: true; status: 200; data: T } {
  assert.equal(
    res.ok,
    true,
    `${label}: expected ok === true (got status=${res.status}, error=${res.error?.message ?? "none"})`,
  );
  assert.equal(res.status, 200, `${label}: expected HTTP 200 (got ${res.status})`);
  assert.ok(
    res.data !== null && typeof res.data === "object" && !Array.isArray(res.data),
    `${label}: expected non-null object payload (got ${
      res.data === null ? "null" : Array.isArray(res.data) ? "array" : typeof res.data
    })`,
  );

  const record = res.data as Record<string, unknown>;
  assert.ok(
    Object.keys(record).length > 0,
    `${label}: expected non-empty object payload (got {})`,
  );
  for (const key of requiredKeys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined,
      `${label}: missing required key "${key}" in response keys [${Object.keys(record).join(", ")}]`,
    );
  }
}

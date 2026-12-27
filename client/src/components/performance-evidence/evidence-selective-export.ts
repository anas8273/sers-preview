/**
 * Slice P2 — Data-Driven Selective Multi-Export (A20), Native Editable DOCX Builder (X004),
 * and Device-Only Image Safety (A07).
 * NEVER inspects DOM (`document.getElementById('single-preview-...')`) to determine what gets exported!
 */
import {
  deriveEvidenceMaturityFacts,
  MATURITY_FACT_META,
  resolveExportableImageState,
  type CriterionDataLike,
  type CriterionLike,
  type ExtendedEvidenceItem,
  type PinnedThemeSnapshot,
} from "./evidence-lifecycle";
import {
  CANONICAL_EVIDENCE_STATE_META,
  evaluatePortfolioEvidenceEligibility,
  isSupportingOrUnappliedEvidence,
} from "@shared/performance-evidence-coverage";

export interface ExportPersonalInfo {
  name: string;
  school: string;
  department: string;
  year: string;
  semester: string;
  evaluator: string;
  evaluatorRole: string;
  date: string;
  reportTitle: string;
  performanceModelVersion?: string;
}

export interface SelectiveExportEvidenceItem {
  id: string;
  subEvidenceId: string;
  subEvidenceTitle: string;
  type: ExtendedEvidenceItem["type"];
  text: string;
  link: string;
  fileName: string;
  executionDate: string | null;
  isSupportingOnly: boolean;
  isDuplicateExcluded: boolean;
  eligibleForExecution: boolean;
  eligibleForInternalApproval: boolean;
  exclusionReasonCode: string | null;
  exclusionReasonAr: string | null;
  reviewerDecision: "approved" | "returned" | "pending" | null;
  reviewerNote: string | null;
  reviewerName: string | null;
  verifiedAt: string | null;
  assetVersion: number | null;
  maturityLabelsAr: string[];
  fields: Array<{ label: string; value: string }>;
  imageResolution: ReturnType<typeof resolveExportableImageState>;
  comment: string;
}

export interface SelectiveExportCriterionSection {
  criterionId: string;
  ordinal: number;
  title: string;
  description: string;
  score: number;
  maxScore: number;
  notes: string;
  executionProofCount: number;
  approvedProofCount: number;
  supportingOnlyCount: number;
  duplicateExcludedCount: number;
  evidences: SelectiveExportEvidenceItem[];
}

export interface SelectiveExportSnapshot {
  generatedAt: string;
  mode: "selective" | "full" | "single";
  jobTitle: string;
  personalInfo: ExportPersonalInfo;
  theme: Pick<PinnedThemeSnapshot, "id" | "name" | "accent" | "borderColor" | "headerBg" | "headerText">;
  criteria: SelectiveExportCriterionSection[];
  deviceOnlyBlockerCount: number;
  totalEvidenceCount: number;
}

/**
 * A20: Builds a deterministic export snapshot directly from structured state in exact canonical order.
 * Selecting 2 criteria WITHOUT opening/expanding them exports ONLY those 2 criteria in exact order.
 */
export function buildSelectiveExportSnapshot(params: {
  mode: "selective" | "full" | "single";
  selectedCriterionIds?: readonly string[];
  singleSubEvidenceId?: string;
  allCriteria: readonly CriterionLike[];
  criteriaData: Record<string, CriterionDataLike>;
  personalInfo: ExportPersonalInfo;
  theme: Pick<PinnedThemeSnapshot, "id" | "name" | "accent" | "borderColor" | "headerBg" | "headerText">;
  jobTitle: string;
}): SelectiveExportSnapshot {
  const selectedSet =
    params.mode === "selective" && params.selectedCriterionIds
      ? new Set(params.selectedCriterionIds)
      : params.mode === "single" && params.selectedCriterionIds?.length
        ? new Set([params.selectedCriterionIds[0]!])
        : null;

  const sections: SelectiveExportCriterionSection[] = [];
  let deviceOnlyBlockerCount = 0;
  let totalEvidenceCount = 0;

  // R74-E04: Evaluate eligibility ONCE across the ENTIRE portfolio BEFORE applying
  // selective filtering or UI display order so narrowing/reordering NEVER flips 0 -> 1!
  const portfolioEligibility = evaluatePortfolioEvidenceEligibility(
    params.allCriteria,
    params.criteriaData,
  );

  params.allCriteria.forEach((criterion, idx) => {
    if (selectedSet && !selectedSet.has(criterion.id)) return;

    const cData = params.criteriaData[criterion.id] ?? { score: 0, notes: "", evidences: [], customSubEvidences: [] };
    const allSubs = [...criterion.subEvidences, ...(cData.customSubEvidences ?? [])];
    const subMap = new Map(allSubs.map(s => [s.id, s]));

    const critEligibility = portfolioEligibility.byCriterionId[criterion.id];
    const eligibilityByIndex = new Map(
      (critEligibility?.items ?? []).map(item => [item.evidenceIndex, item]),
    );

    const indexedRawEvidences = cData.evidences
      .map((ev, evIdx) => ({ ev, evIdx }))
      .filter(({ ev }) =>
        params.mode === "single" && params.singleSubEvidenceId
          ? ev.subEvidenceId === params.singleSubEvidenceId
          : true,
      );

    // In "full" mode, preserve existing behavior of skipping completely empty criteria;
    // in "selective" mode, ALWAYS include every explicitly selected criterion in exact order!
    if (params.mode === "full" && indexedRawEvidences.length === 0 && !cData.notes.trim() && cData.score === 0) {
      return;
    }

    let executionProofCount = 0;
    let approvedProofCount = 0;
    let supportingOnlyCount = 0;
    let duplicateExcludedCount = 0;

    const mappedEvidences: SelectiveExportEvidenceItem[] = indexedRawEvidences.map(({ ev, evIdx }) => {
      const sub = subMap.get(ev.subEvidenceId);
      const fields: Array<{ label: string; value: string }> = [];
      if (ev.formData) {
        const knownFields = sub?.formFields ?? [];
        for (const [k, val] of Object.entries(ev.formData)) {
          if (!val || !val.trim()) continue;
          const match = knownFields.find(f => f.id === k);
          const label =
            match?.label ??
            (k === "report_title"
              ? "الموضوع"
              : k === "evidence_desc"
                ? "وصف الشاهد"
                : k === "date"
                  ? "التاريخ"
                  : k === "notes"
                    ? "ملاحظات"
                    : k);
          fields.push({ label, value: val.trim() });
        }
      }

      const imageResolution =
        ev.type === "image" || ev.type === "file" || ev.type === "video"
          ? resolveExportableImageState(ev)
          : ({ kind: "missing", labelAr: "" } as const);

      if (imageResolution.kind === "device_only_blocked") {
        deviceOnlyBlockerCount += 1;
      }

      const itemEligibility = eligibilityByIndex.get(evIdx);
      const countsForExportExecution = Boolean(itemEligibility?.eligibleForExecution);
      const countsForExportApproval = Boolean(itemEligibility?.eligibleForInternalApproval);
      const isDuplicateExcluded = Boolean(itemEligibility?.isDuplicateExcluded);
      const canonicalState = itemEligibility?.canonicalState ?? "draft";

      if (countsForExportExecution) {
        executionProofCount += 1;
      } else if (isDuplicateExcluded) {
        duplicateExcludedCount += 1;
      } else if (
        isSupportingOrUnappliedEvidence(ev) ||
        canonicalState === "supporting_material" ||
        canonicalState === "self_declaration"
      ) {
        supportingOnlyCount += 1;
      }
      if (countsForExportApproval) {
        approvedProofCount += 1;
      }

      const facts = deriveEvidenceMaturityFacts(ev, {
        isDuplicateExcluded,
        criterionTitle: criterion.title,
      });
      const maturityLabelsAr = facts.map(f => MATURITY_FACT_META[f].labelAr);

      // R74-E04: Excluded / 0-count items MUST NEVER carry positive readiness/execution/approval badges!
      if (!countsForExportExecution) {
        const blockedPositiveLabels = new Set([
          MATURITY_FACT_META.documented_execution.labelAr,
          MATURITY_FACT_META.ready_for_display.labelAr,
          MATURITY_FACT_META.internal_approval.labelAr,
        ]);
        for (let i = maturityLabelsAr.length - 1; i >= 0; i -= 1) {
          if (blockedPositiveLabels.has(maturityLabelsAr[i]!)) {
            maturityLabelsAr.splice(i, 1);
          }
        }
        const statusLabel = isDuplicateExcluded
          ? "مكرر دون تعليل مستقل للبند"
          : CANONICAL_EVIDENCE_STATE_META[canonicalState].labelAr;
        if (!maturityLabelsAr.includes(statusLabel)) {
          maturityLabelsAr.unshift(statusLabel);
        }
      }
      totalEvidenceCount += 1;

      const reviewerDecision: SelectiveExportEvidenceItem["reviewerDecision"] =
        ev.internalApprovalDecision ??
        (ev.verificationStatus === "verified"
          ? "approved"
          : ev.verificationStatus === "rejected_relevance"
            ? "returned"
            : null);

      return {
        id: ev.id,
        subEvidenceId: ev.subEvidenceId,
        subEvidenceTitle: sub?.title ?? "شاهد عام",
        type: ev.type,
        text: ev.text?.trim() ?? "",
        link: ev.link?.trim() ?? "",
        fileName: ev.fileName?.trim() ?? "",
        executionDate: ev.executionDate?.trim() || null,
        isSupportingOnly: !countsForExportExecution && !isDuplicateExcluded && isSupportingOrUnappliedEvidence(ev),
        isDuplicateExcluded,
        eligibleForExecution: countsForExportExecution,
        eligibleForInternalApproval: countsForExportApproval,
        exclusionReasonCode: itemEligibility?.exclusionReasonCode ?? null,
        exclusionReasonAr: itemEligibility?.exclusionReasonAr
          ? itemEligibility.exclusionReasonAr.replace(/\(\s*idb:\/\/[^)]*\)/gi, "").replace(/idb:\/\/\S*/gi, "").replace(/\s{2,}/g, " ").trim()
          : null,
        reviewerDecision: countsForExportApproval
          ? "approved"
          : reviewerDecision === "approved"
            ? "pending"
            : reviewerDecision,
        reviewerNote: ev.reviewerNote?.trim() || null,
        reviewerName: ev.reviewerName?.trim() || null,
        verifiedAt: ev.verifiedAt?.trim() || null,
        assetVersion: ev.assetVersion ?? null,
        maturityLabelsAr,
        fields,
        imageResolution,
        comment: ev.comment?.trim() ?? "",
      };
    });

    sections.push({
      criterionId: criterion.id,
      ordinal: idx + 1,
      title: criterion.title,
      description: criterion.description,
      score: cData.score,
      maxScore: criterion.maxScore,
      notes: cData.notes?.trim() ?? "",
      executionProofCount,
      approvedProofCount,
      supportingOnlyCount,
      duplicateExcludedCount,
      evidences: mappedEvidences,
    });
  });

  return {
    generatedAt: new Date().toISOString(),
    mode: params.mode,
    jobTitle: params.jobTitle,
    personalInfo: params.personalInfo,
    theme: params.theme,
    criteria: sections,
    deviceOnlyBlockerCount,
    totalEvidenceCount,
  };
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A20 & A07: Renders pure RTL A4 HTML directly from a `SelectiveExportSnapshot`
 * (zero DOM dependency, never emits `<img src="">` for `idb://`, preserves full-frame `object-fit: contain`).
 */
export function renderSelectiveExportHtml(snapshot: SelectiveExportSnapshot): string {
  const accent = /^#[0-9a-f]{3,8}$/i.test(snapshot.theme.accent) ? snapshot.theme.accent : "#0F766E";
  const borderColor = /^#[0-9a-f]{3,8}$/i.test(snapshot.theme.borderColor) ? snapshot.theme.borderColor : accent;
  const title = escapeHtml(snapshot.personalInfo.reportTitle || "ملف شواهد الأداء الوظيفي");

  const pagesHtml = snapshot.criteria
    .map((sec, i) => {
      const evCards =
        sec.evidences.length === 0
          ? `<div style="padding:12px;border:1px dashed #CBD5E1;border-radius:8px;color:#64748B;font-size:12px;">لم تُرفق شواهد موثقة لهذا البند بعد.</div>`
          : sec.evidences
              .map((ev, evIdx) => {
                const badges = ev.maturityLabelsAr
                  .map(
                    b =>
                      `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:10px;background:#F1F5F9;color:#0F172A;border:1px solid #CBD5E1;margin-left:4px;">${escapeHtml(b)}</span>`,
                  )
                  .join("");

                let attachmentHtml = "";
                if (ev.type === "image") {
                  if (ev.imageResolution.kind === "durable_url") {
                    attachmentHtml = `<div style="margin-top:8px;text-align:center;"><img src="${escapeHtml(ev.imageResolution.src)}" alt="${escapeHtml(ev.fileName || "صورة شاهد")}" style="max-width:100%;max-height:220px;object-fit:contain;border-radius:6px;border:1px solid #E2E8F0;" /></div>`;
                  } else {
                    // A07: NEVER emit <img src=""> for idb:// pointers!
                    attachmentHtml = `<div style="margin-top:8px;padding:8px 10px;border-radius:6px;background:#FEF3C7;border:1px solid #F59E0B;color:#92400E;font-size:11px;">${escapeHtml(ev.imageResolution.labelAr)}</div>`;
                  }
                } else if (ev.type === "file" || ev.type === "video") {
                  const statusNote =
                    ev.imageResolution.kind === "device_only_blocked"
                      ? ` — ${escapeHtml(ev.imageResolution.labelAr)}`
                      : "";
                  attachmentHtml = `<div style="margin-top:6px;font-size:11px;color:#334155;">مرفق: <bdo dir="ltr">${escapeHtml(ev.fileName || "ملف")}</bdo>${statusNote}</div>`;
                }

                const fieldsRows = ev.fields
                  .map(
                    f =>
                      `<tr><td style="padding:5px 8px;font-weight:700;color:${accent};width:130px;border-bottom:1px solid #F1F5F9;">${escapeHtml(f.label)}</td><td style="padding:5px 8px;color:#1E293B;border-bottom:1px solid #F1F5F9;">${escapeHtml(f.value)}</td></tr>`,
                  )
                  .join("");

                return `
                  <div style="border:1px solid #E2E8F0;border-right:4px solid ${accent};border-radius:8px;padding:12px;margin-bottom:10px;page-break-inside:avoid;background:#FFFFFF;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
                      <strong style="font-size:12px;color:#0F172A;">شاهد ${evIdx + 1}: ${escapeHtml(ev.subEvidenceTitle)}</strong>
                      <div>${badges}</div>
                    </div>
                    ${ev.executionDate ? `<div style="font-size:11px;color:#475569;margin-bottom:4px;">تاريخ التنفيذ الفعلي: ${escapeHtml(ev.executionDate)}</div>` : ""}
                    ${ev.exclusionReasonAr && !ev.eligibleForExecution ? `<div style="margin-bottom:6px;padding:6px 8px;background:#FEF2F2;border:1px solid #FECACA;border-radius:6px;font-size:11px;color:#991B1B;">سبب الاستبعاد من الاحتساب: ${escapeHtml(ev.exclusionReasonAr)}</div>` : ""}
                    ${ev.reviewerDecision === "approved" || ev.reviewerDecision === "returned" ? `<div style="margin-bottom:6px;padding:6px 8px;background:${ev.reviewerDecision === "approved" ? "#ECFDF5" : "#FEF2F2"};border:1px solid ${ev.reviewerDecision === "approved" ? "#A7F3D0" : "#FECACA"};border-radius:6px;font-size:11px;color:${ev.reviewerDecision === "approved" ? "#065F46" : "#991B1B"};">قرار المراجعة: ${ev.reviewerDecision === "approved" ? "معتمد" : "أُعيد للتعديل"}${ev.reviewerName ? ` · ${escapeHtml(ev.reviewerName)}` : ""}${ev.reviewerNote ? ` — ${escapeHtml(ev.reviewerNote)}` : ""}</div>` : ""}
                    ${ev.text ? `<p style="font-size:12px;line-height:1.75;color:#1E293B;margin:4px 0;white-space:pre-wrap;">${escapeHtml(ev.text)}</p>` : ""}
                    ${ev.link ? `<div style="font-size:11px;color:#0369A1;word-break:break-all;">الرابط: <bdo dir="ltr">${escapeHtml(ev.link)}</bdo></div>` : ""}
                    ${fieldsRows ? `<table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:11px;"><tbody>${fieldsRows}</tbody></table>` : ""}
                    ${attachmentHtml}
                    ${ev.comment ? `<div style="margin-top:6px;padding:6px 8px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:6px;font-size:11px;color:#92400E;">ملاحظة: ${escapeHtml(ev.comment)}</div>` : ""}
                  </div>
                `;
              })
              .join("");

      return `
        <div class="pdf-page" style="width:210mm;min-height:270mm;padding:16mm;box-sizing:border-box;background:#FFFFFF;border:2px solid ${borderColor};page-break-after:${i < snapshot.criteria.length - 1 ? "always" : "auto"};font-family:'Cairo','Tajawal',sans-serif;direction:rtl;">
          <div style="background:${accent};color:#FFFFFF;padding:10px 16px;border-radius:8px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="font-size:11px;opacity:0.9;">المملكة العربية السعودية · وزارة التعليم</div>
              <div style="font-size:15px;font-weight:800;">${title} — ${escapeHtml(snapshot.jobTitle)}</div>
            </div>
            <div style="text-align:left;font-size:11px;">
              ${snapshot.personalInfo.school ? `<div>${escapeHtml(snapshot.personalInfo.school)}</div>` : ""}
              ${snapshot.personalInfo.name ? `<div>${escapeHtml(snapshot.personalInfo.name)}</div>` : ""}
              ${snapshot.personalInfo.year ? `<div>${escapeHtml(snapshot.personalInfo.year)}</div>` : ""}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:10px;padding-bottom:8px;border-bottom:2px solid ${accent};margin-bottom:12px;">
            <span style="display:inline-flex;width:30px;height:30px;border-radius:6px;background:${accent};color:#FFFFFF;align-items:center;justify-content:center;font-weight:800;font-size:13px;">${sec.ordinal}</span>
            <div style="flex:1;">
              <h2 style="margin:0;font-size:15px;font-weight:800;color:#0F172A;">${escapeHtml(sec.title)}</h2>
              <div style="font-size:11px;color:#475569;margin-top:2px;">
                شواهد التنفيذ الصالحة: ${sec.executionProofCount} · المواد المساندة فقط: ${sec.supportingOnlyCount} · التقدير الذاتي (استرشادي): ${sec.score ? `${sec.score}/${sec.maxScore}` : "—"}
              </div>
            </div>
          </div>

          ${evCards}

          <div style="margin-top:18px;padding-top:8px;border-top:1px solid #E2E8F0;display:flex;justify-content:space-between;font-size:10px;color:#64748B;">
            <span>SERS · تصدير انتقائي مبني على بيانات النسخة</span>
            <span>البند ${i + 1} من ${snapshot.criteria.length}</span>
          </div>
        </div>
      `;
    })
    .join("\n");

  return `<div dir="rtl" style="font-family:'Cairo','Tajawal',sans-serif;">${pagesHtml}</div>`;
}

export interface StudioDocxPayload {
  title: string;
  subtitle?: string;
  schoolName?: string;
  author?: string;
  formCode?: string;
  themePrimaryHex?: string;
  photos?: Array<{
    slotIndex: number;
    caption: string;
    alt?: string;
    dataUrl: string;
    displayMode?: "contain" | "manual-crop";
  }>;
  sections: Array<{
    heading: string;
    paragraphs?: string[];
    bullets?: string[];
    table?: {
      headers: string[];
      rows: string[][];
    };
  }>;
}

/**
 * X004: Converts a structured `SelectiveExportSnapshot` into a native editable RTL Word (`StudioDocxInput`)
 * payload for `trpc.studio.exportDocx`, including durable base64 images (full-frame `contain`) and
 * never leaking `idb://` device-only pointers.
 */
export function buildStudioDocxPayloadFromSnapshot(snapshot: SelectiveExportSnapshot): StudioDocxPayload {
  const accentHex = snapshot.theme.accent.replace(/^#/, "");
  const validHex = /^[0-9A-Fa-f]{6}$/.test(accentHex) ? accentHex.toUpperCase() : "0F766E";

  const photos: NonNullable<StudioDocxPayload["photos"]> = [];
  const sections: StudioDocxPayload["sections"] = [
    {
      heading: "البيانات الأساسية وملخص التغطية",
      table: {
        headers: ["البيان", "القيمة"],
        rows: [
          ["الوظيفة / الدور", snapshot.jobTitle || "—"],
          ["الاسم", snapshot.personalInfo.name || "—"],
          ["المدرسة", snapshot.personalInfo.school || "—"],
          ["العام / الفصل الدراسي", [snapshot.personalInfo.year, snapshot.personalInfo.semester].filter(Boolean).join(" — ") || "—"],
          ["المُقيِّم / المدير", snapshot.personalInfo.evaluator || "—"],
          ["عدد البنود المصدّرة", `${snapshot.criteria.length}`],
          ["إجمالي الشواهد المرفقة", `${snapshot.totalEvidenceCount}`],
        ],
      },
    },
  ];

  for (const sec of snapshot.criteria.slice(0, 29)) {
    const paragraphs: string[] = [
      `شواهد التنفيذ الصالحة: ${sec.executionProofCount} | المعتمد داخليًا: ${sec.approvedProofCount} | المواد المساندة فقط: ${sec.supportingOnlyCount} | التقدير الذاتي (استرشادي): ${sec.score ? `${sec.score}/${sec.maxScore}` : "غير محدد"}`,
    ];
    if (sec.notes) paragraphs.push(`ملاحظات البند: ${sec.notes}`);

    const bullets: string[] = [];
    for (const ev of sec.evidences) {
      const parts = [
        `[${ev.maturityLabelsAr.join(" · ")}]`,
        ev.subEvidenceTitle,
        ev.executionDate ? `(تاريخ التنفيذ: ${ev.executionDate})` : "",
        ev.text ? `— ${ev.text.slice(0, 400)}` : "",
        ev.reviewerDecision === "approved"
          ? `(معتمد${ev.reviewerName ? ` بواسطة ${ev.reviewerName}` : ""}${ev.reviewerNote ? `: ${ev.reviewerNote}` : ""})`
          : ev.reviewerDecision === "returned"
            ? `(أُعيد للتعديل${ev.reviewerNote ? `: ${ev.reviewerNote}` : ""})`
            : "",
        !ev.eligibleForExecution && ev.exclusionReasonAr ? `(مستبعد: ${ev.exclusionReasonAr})` : "",
        ev.link ? `(الرابط: ${ev.link})` : "",
        ev.imageResolution.kind === "device_only_blocked" ? `(${ev.imageResolution.labelAr})` : "",
      ].filter(Boolean);
      bullets.push(parts.join(" ").slice(0, 1400));

      for (const f of ev.fields) {
        bullets.push(`${f.label}: ${f.value}`.slice(0, 1400));
      }

      if (
        ev.type === "image" &&
        ev.imageResolution.kind === "durable_url" &&
        ev.imageResolution.src.startsWith("data:image/") &&
        photos.length < 12
      ) {
        photos.push({
          slotIndex: photos.length + 1,
          caption: `${sec.title} — ${ev.subEvidenceTitle}`.slice(0, 380),
          alt: (ev.fileName || ev.subEvidenceTitle).slice(0, 380),
          dataUrl: ev.imageResolution.src,
          displayMode: "contain",
        });
      }
    }

    sections.push({
      heading: `${sec.ordinal}. ${sec.title}`.slice(0, 195),
      paragraphs: paragraphs.slice(0, 40),
      bullets: bullets.length > 0 ? bullets.slice(0, 60) : ["لا توجد شواهد مضافة لهذا البند بعد."],
    });
  }

  return {
    title: (snapshot.personalInfo.reportTitle || "ملف شواهد الأداء الوظيفي").slice(0, 195),
    subtitle: `${snapshot.jobTitle}${snapshot.personalInfo.year ? ` · ${snapshot.personalInfo.year}` : ""}`.slice(0, 290),
    schoolName: snapshot.personalInfo.school?.trim() ? snapshot.personalInfo.school.trim().slice(0, 155) : undefined,
    author: snapshot.personalInfo.name?.trim() ? snapshot.personalInfo.name.trim().slice(0, 155) : undefined,
    formCode: snapshot.mode === "selective" ? "SERS-PERF-SELECTIVE" : "SERS-PERF-PORTFOLIO",
    themePrimaryHex: validHex,
    photos: photos.length > 0 ? photos : undefined,
    sections,
  };
}

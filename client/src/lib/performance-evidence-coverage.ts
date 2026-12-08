import { getEvidenceRemoteUrl } from "./evidence-upload-state";

type PortfolioEvidence = {
  type?: string;
  text?: string;
  formData?: Record<string, string>;
  link?: string;
  fileData?: string | null;
  uploadedUrl?: string;
};

export function hasPortfolioEvidence(evidence: PortfolioEvidence | null) {
  if (!evidence) return false;
  const type = evidence.type ?? "text";
  if (type === "text") {
    return Boolean(typeof evidence.text === "string" && evidence.text.trim()) ||
      Object.values(evidence.formData ?? {}).some(value => typeof value === "string" && value.trim());
  }
  if (getEvidenceRemoteUrl({ ...evidence, type })) return true;
  // A device-local pointer or filename alone does not provide a portable attachment.
  if (type === "link" || !evidence.fileData) return false;
  return /^data:[^,]+,[\s\S]+/.test(evidence.fileData) || Boolean(getEvidenceRemoteUrl({ type: "link", link: evidence.fileData }));
}

export function criterionEvidenceCoverage(records: readonly PortfolioEvidence[] = []) {
  const count = records.filter(hasPortfolioEvidence).length;
  const status = count > 0 ? "complete" : records.length > 0 ? "partial" : "missing";
  return { count, status } as const;
}

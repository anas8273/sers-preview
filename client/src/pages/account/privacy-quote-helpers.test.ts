import { describe, expect, it } from "vitest";
import { base64ToBlob, formatArabicDate } from "./privacy-utils";
import { PRIVACY_DELETION_REASON_OPTIONS } from "./PrivacyCenterPage";
import { formatSarAmount, resolvePreselectedQuotePlan } from "../SchoolQuotePage";

describe("v8.0-S5 PRIVACY-QUOTE — client helpers", () => {
  it("preselects ?plan= only when it matches an eligible quote plan id", () => {
    const allowed = ["school_leadership", "school_full_ops_40", "school_full_ops_80", "complex_150"];
    expect(resolvePreselectedQuotePlan("?plan=school_full_ops_80", allowed)).toBe("school_full_ops_80");
    expect(resolvePreselectedQuotePlan("plan=complex_150&utm=pricing", allowed)).toBe("complex_150");
    expect(resolvePreselectedQuotePlan("?plan=pro", allowed)).toBeNull();
    expect(resolvePreselectedQuotePlan("?plan=unknown", allowed)).toBeNull();
    expect(resolvePreselectedQuotePlan("", allowed)).toBeNull();
  });

  it("formats SAR amounts cleanly with two decimals", () => {
    expect(formatSarAmount(1495)).toBe("1,495.00 ر.س");
    expect(formatSarAmount(195)).toBe("195.00 ر.س");
  });

  it("decodes base64 payloads to Blob with exact bytes and MIME type", async () => {
    const blob = base64ToBlob(btoa("%PDF-1.7"), "application/pdf");
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBe(8);
  });

  it("formats ISO dates safely into Arabic strings and exposes deletion reason options", () => {
    expect(formatArabicDate("2026-12-28T00:00:00.000Z")).toContain("2026");
    expect(formatArabicDate("invalid-date")).toBe("invalid-da");
    expect(PRIVACY_DELETION_REASON_OPTIONS.map(o => o.value)).toEqual([
      "no_longer_needed",
      "moving_school",
      "privacy_concern",
      "duplicate_account",
      "other",
    ]);
  });
});

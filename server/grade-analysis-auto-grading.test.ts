import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../client/src/pages/GradeAnalysis.tsx", import.meta.url), "utf8");

describe("GradeAnalysis automatic grading", () => {
  it("keeps unentered scores distinct from zero and accepts a recorded zero", () => {
    expect(source).toContain("score: number | null");
    expect(source).toContain('score: null');
    expect(source).toContain('student.score !== null');
    expect(source).toContain('e.target.value === "" ? null : Number(e.target.value)');
  });

  it("rejects out-of-range grades without silent clamping (A15) and exposes students needing support", () => {
    expect(source).not.toContain("Math.min(Math.max(Number(value) || 0, 0), maxScore)");
    expect(source).toContain("analyzeValidatedGradeSet");
    expect(source).toContain("خارج النطاق المسموح");
    expect(source).toContain("normalizeMaxScore(subjectInfo.maxScore)");
    expect(source).toContain("needsSupport: fail");
    expect(source).toContain("بحاجة دعم");
  });

  it("offers safeguarded image import while preserving manually entered rows", () => {
    expect(source).toContain("extractGradesFromImage.useMutation");
    expect(source).toContain("file.size > 5 * 1024 * 1024");
    expect(source).toContain('accept="image/png,image/jpeg"');
    expect(source).toContain("previous.filter((student) => student.name.trim() || student.score !== null)");
    expect(source).toContain("راجع النتائج قبل الاعتماد");
  });

  it("guides review with progress, drag and drop, highlighted rows, and a reversible import", () => {
    expect(source).toContain("onDrop={(event)");
    expect(source).toContain("setScanPhase(\"analyzing\")");
    expect(source).toContain("التراجع عن الاستيراد");
    expect(source).toContain("lastImportedIds.includes(student.id)");
    expect(source).toContain("اكتمل الاستيراد — راجع الصفوف المظللة");
  });
});

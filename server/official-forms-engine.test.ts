import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getOfficialFormBySlug,
  OFFICIAL_A4_THEMES,
  OFFICIAL_FORM_CATEGORIES,
  OFFICIAL_FORM_ROLES,
  OFFICIAL_FORMS_CATALOG,
} from "../shared/official-forms-catalog";
import {
  buildFourVersionsPrintHtml,
  generateFourAntiCheatExamVersions,
  type AntiCheatQuestion,
} from "../shared/exam-anti-cheat";
import { REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";
import { CATALOG_HONEST_META } from "../shared/catalog-status";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import { isPrivateWorkspacePath } from "../client/src/components/PrivateWorkspace";
import { getServiceEntryRoute, sections } from "../client/src/lib/data";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

describe("Package A: Unified Official Saudi MoE Forms Catalog & A4 Renderer", () => {
  it("defines 30+ unique official Saudi forms with valid roles, categories, fields, and 6 themes", () => {
    expect(OFFICIAL_FORMS_CATALOG.length).toBeGreaterThanOrEqual(30);
    expect(OFFICIAL_A4_THEMES).toHaveLength(6);

    const validRoles = new Set(OFFICIAL_FORM_ROLES.map(r => r.id));
    const validCategories = new Set(OFFICIAL_FORM_CATEGORIES.map(c => c.id));
    const slugs = new Set<string>();
    const codes = new Set<string>();

    for (const form of OFFICIAL_FORMS_CATALOG) {
      expect(form.slug.trim().length).toBeGreaterThan(2);
      expect(slugs.has(form.slug)).toBe(false);
      slugs.add(form.slug);

      expect(form.code.trim().length).toBeGreaterThan(2);
      expect(codes.has(form.code)).toBe(false);
      codes.add(form.code);

      expect(validCategories.has(form.category)).toBe(true);
      expect(form.roles.length).toBeGreaterThan(0);
      for (const role of form.roles) {
        expect(validRoles.has(role)).toBe(true);
      }

      expect(form.metaFields.length).toBeGreaterThan(0);
      expect(form.contentFields.length).toBeGreaterThan(0);
      expect(form.defaultSigners.length).toBeGreaterThan(0);
      expect([0, 2, 4, 6]).toContain(form.photoSlots);
      expect(form.supportsQr).toBe(true);
      if (form.cloudTemplateId) {
        expect(REPORT_TEMPLATE_DEFINITIONS[form.cloudTemplateId]).toBeDefined();
      }
    }
  });

  it("contains zero external cloudfront or api.qrserver.com URLs and bundles ministry-logo.png locally", () => {
    expect(existsSync(resolve("client/public/ministry-logo.png"))).toBe(true);

    const docSrc = readFileSync(resolve("client/src/components/OfficialA4Document.tsx"), "utf8");
    const toolsSrc = readFileSync(resolve("client/src/pages/EduToolsHubPage.tsx"), "utf8");
    const studioSrc = readFileSync(resolve("client/src/pages/OfficialFormsStudioPage.tsx"), "utf8");

    for (const src of [docSrc, toolsSrc, studioSrc]) {
      expect(src.toLowerCase()).not.toContain("cloudfront");
      expect(src.toLowerCase()).not.toContain("api.qrserver.com");
    }

    expect(docSrc).toContain("/ministry-logo.png");
    expect(docSrc).not.toMatch(/window\.open\(\s*["']["']\s*,\s*["']_blank["']\s*,\s*["'][^"']*noopener/i);
    expect(docSrc).toContain("win.opener = null");
  });

  it("escapes XSS payloads in buildOfficialA4PrintHtml and blocks unsafe photo data URIs", () => {
    const form = getOfficialFormBySlug("program-execution-report")!;
    expect(form).toBeDefined();

    const html = buildOfficialA4PrintHtml(
      {
        form,
        themeId: "vision-emerald",
        educationDepartment: "إدارة <script>alert(1)</script>",
        schoolName: 'مدرسة "الأمل"',
        hijriDate: "1447/08/15 هـ",
        academicTerm: "الفصل الثاني",
        metaValues: { programName: "<b>تقرير</b>" },
        contentValues: { objectives: "<img src=x onerror=alert(1)>" },
        photos: [
          { id: "bad", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=", caption: "bad" },
          { id: "ok", dataUrl: "data:image/png;base64,iVBORw0KGgo=", caption: "شاهد <1>" },
        ],
        qrUrl: "https://sers.edu.sa/output/abc?x=<script>",
        qrLabel: "رابط <مرفق>",
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. خالد <test>" }],
      },
      "data:image/png;base64,iVBORw0KGgo=",
    );

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("data:image/svg+xml");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("مدرسة &quot;الأمل&quot;");
    expect(html).toContain("شاهد &lt;1&gt;");
    expect(html).toContain("المملكة العربية السعودية");
    expect(html).toContain("وزارة التعليم");
  });

  it("makes /forms, /forms/:slug, and /edu-tools publicly accessible without login", () => {
    expect(isPrivateWorkspacePath("/forms")).toBe(false);
    expect(isPrivateWorkspacePath("/forms/program-execution-report")).toBe(false);
    expect(isPrivateWorkspacePath("/edu-tools")).toBe(false);
    expect(isPrivateWorkspacePath("/work")).toBe(true);
  });

  it("renders cover layout with customTitle and signers consistently and uses responsive usePreviewScale", () => {
    const coverForm = OFFICIAL_FORMS_CATALOG.find(f => f.defaultLayout === "cover")!;
    expect(coverForm).toBeDefined();

    const html = buildOfficialA4PrintHtml(
      {
        form: coverForm,
        themeId: "royal-navy",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة المستقبل",
        hijriDate: "1447/09/01 هـ",
        academicTerm: "الفصل الثالث",
        customTitle: "غلاف ملف الإنجاز المخصّص",
        metaValues: {},
        contentValues: {},
        photos: [],
        qrUrl: "",
        qrLabel: "",
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. سالم الحربي" }],
      },
      "",
    );

    expect(html).toContain("غلاف ملف الإنجاز المخصّص");
    expect(html).toContain("أ. سالم الحربي");

    const studioSrc = readFileSync(resolve("client/src/pages/OfficialFormsStudioPage.tsx"), "utf8");
    expect(studioSrc).toContain("usePreviewScale");
    expect(studioSrc).not.toContain("scale-[0.42]");
  });
});

describe("Package B: 4-Version Anti-Cheat Exam Generator (أ / ب / ج / د)", () => {
  const sampleQuestions: AntiCheatQuestion[] = [
    {
      id: "q1",
      type: "multiple-choice",
      text: "ما ناتج 6 × 7؟",
      points: 2,
      options: ["42", "36", "48", "40"],
      correctIndex: 0,
    },
    {
      id: "q2",
      type: "multiple-choice",
      text: "ما عاصمة المملكة العربية السعودية؟",
      points: 2,
      options: ["جدة", "الرياض", "الدمام", "أبها"],
      correctIndex: 1,
    },
    {
      id: "q3",
      type: "true-false",
      text: "العدد 11 عدد أولي.",
      points: 1,
      correctAnswer: "صح",
    },
    {
      id: "q4",
      type: "multiple-choice",
      text: "أكبر كواكب المجموعة الشمسية هو:",
      points: 2,
      options: ["الأرض", "المريخ", "المشتري", "زحل"],
      correctIndex: 2,
    },
  ];

  it("generates 4 distinct valid exam versions with mathematically accurate per-version answer keys", () => {
    const versions = generateFourAntiCheatExamVersions(sampleQuestions, 123456);
    expect(versions).toHaveLength(4);
    expect(versions.map(v => v.code)).toEqual(["أ", "ب", "ج", "د"]);

    const signatures = new Set<string>();
    const expectedCorrectOptionText: Record<string, string> = {
      q1: "42",
      q2: "الرياض",
      q4: "المشتري",
    };

    for (const v of versions) {
      expect(v.questions).toHaveLength(sampleQuestions.length);
      expect(v.answerKey).toHaveLength(sampleQuestions.length);
      signatures.add(v.questions.map(q => `${q.id}:${(q.options ?? []).join("|")}`).join(";"));

      v.questions.forEach((q, idx) => {
        const keyEntry = v.answerKey[idx];
        expect(keyEntry.questionNumber).toBe(idx + 1);
        expect(keyEntry.originalQuestionId).toBe(q.id);
        if (q.type === "multiple-choice") {
          expect(typeof q.correctIndex).toBe("number");
          expect(q.options?.[q.correctIndex!]).toBe(expectedCorrectOptionText[q.id]);
          expect(keyEntry.correctDisplay).toContain(expectedCorrectOptionText[q.id]);
        } else {
          expect(keyEntry.correctDisplay).toBe("صح");
        }
      });
    }

    expect(signatures.size).toBe(4);
  });

  it("handles empty question list and escapes XSS in print HTML", () => {
    const emptyVersions = generateFourAntiCheatExamVersions([]);
    expect(emptyVersions).toHaveLength(4);
    expect(emptyVersions.every(v => v.questions.length === 0)).toBe(true);

    const versions = generateFourAntiCheatExamVersions([
      { id: "x1", type: "essay", text: "اشرح <script>alert(1)</script>", points: 5, correctAnswer: "إجابة" },
    ]);
    const html = buildFourVersionsPrintHtml(
      { title: "اختبار <تجريبي>", subject: "علوم", grade: "خامس", semester: "الأول", duration: "45 د" },
      versions,
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("مفتاح الإجابة المجمّع للنماذج الأربعة");
  });
});

describe("Package C: Catalog Dead-End Wiring & 3-Zone Cloud Report Header", () => {
  it("passes prefillTemplate for all Section 3 reports (3-1..3-9) and registers educational-report & strategy-report", () => {
    expect(REPORT_TEMPLATE_DEFINITIONS["educational-report"]).toBeDefined();
    expect(REPORT_TEMPLATE_DEFINITIONS["strategy-report"]).toBeDefined();

    const sec3 = sections.find(s => s.id === "3")!;
    for (let i = 1; i <= 9; i++) {
      const svc = sec3.services.find(s => s.id === `3-${i}`)!;
      const route = getServiceEntryRoute(sec3, svc);
      expect(route).toBeTruthy();
      expect(route).toContain("prefillTemplate=");
      const tpl = new URL(`https://sers.test${route}`).searchParams.get("prefillTemplate")!;
      expect(REPORT_TEMPLATE_DEFINITIONS[tpl]).toBeDefined();
    }
  });

  it("wires Section 12 tools to /studio, /edu-tools, and /covers while keeping 12-6 (ADJ-07) blocked", () => {
    const sec12 = sections.find(s => s.id === "12")!;
    const routeOf = (id: string) => getServiceEntryRoute(sec12, sec12.services.find(s => s.id === id)!);

    expect(routeOf("12-1")).toBe("/studio");
    for (const id of ["12-2", "12-3", "12-4", "12-7", "12-8", "12-9", "12-11", "12-12"]) {
      expect(routeOf(id)).toMatch(/^\/edu-tools/);
    }
    expect(routeOf("12-15")).toBe("/covers");
    expect(routeOf("12-6")).toBeUndefined();
    expect(CATALOG_HONEST_META.local_tool.description).not.toContain("4-2");
  });

  it("renders a 3-zone Saudi MoE header bar in work-version-report-renderer", () => {
    const html = renderReportWorkVersionHtml(
      {
        schemaVersion: 1,
        kind: "report",
        work: { id: 1, title: "تقرير سحابي رسمي" },
        reportDraft: {
          templateId: "educational-report",
          themeId: "formal",
          fontFamily: "Cairo",
          fields: { summary: "ملخص تنفيذي" },
          evidenceAssetIds: [],
          reportIdentity: { version: "1", ministryLogo: true, schoolName: "مدرسة التميز" },
        },
        assets: [],
        capturedAt: "2026-10-19T20:00:00.000Z",
      },
      1,
    );
    expect(html).toContain("report-moe-bar");
    expect(html).toContain("المملكة العربية السعودية");
    expect(html).toContain("وزارة التعليم");
    expect(html).toContain("مدرسة التميز");
  });
});

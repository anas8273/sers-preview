import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AI_OPERATIONS } from "./ai-policy";
import { evaluateAiDataPolicy } from "./ai-data-policy";
import { appRouter } from "./root-router";
import { studioInputSchemas } from "./studio-router";
import {
  createInitialCommitteesState,
  SAUDI_MOE_COMMITTEES,
} from "../shared/school-committees";
import {
  buildCircularA4Html,
  buildCommitteeDecreeA4Html,
  buildPermissionSlipA4Html,
} from "../client/src/lib/school-hub-print";
import { OFFICIAL_FORMS_CATALOG } from "../shared/official-forms-catalog";

describe("Wave 6 — School Executive SaaS Hub, Voice Grade Reader & AI Form Auto-Fill", () => {
  it("registers fillOfficialForm in AI_OPERATIONS and wires studio.fillOfficialForm on appRouter", () => {
    expect(AI_OPERATIONS).toContain("fillOfficialForm");
    const procedures = (appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures;
    expect(procedures["studio.fillOfficialForm"]).toBeDefined();

    const parsed = studioInputSchemas.fillOfficialFormInputSchema.parse({
      formTitle: "تقرير تنفيذ برنامج تربوي",
      formCategory: "تقارير البرامج",
      roleTitle: "معلم",
      topicOrContext: "تنفيذ برنامج أسبوع الفضاء للصف الخامس",
      contentFieldKeys: [
        { key: "objectives", label: "الأهداف" },
        { key: "summary", label: "ملخص التنفيذ" },
      ],
    });
    expect(parsed.contentFieldKeys).toHaveLength(2);
  });

  it("redacts Saudi phone, national ID, and email PII in evaluateAiDataPolicy('fillOfficialForm', ...)", () => {
    const decision = evaluateAiDataPolicy("fillOfficialForm", {
      formTitle: "تقرير زيارة صفية",
      formCategory: "الإشراف",
      roleTitle: "معلم",
      topicOrContext:
        "التواصل مع المعلم عبر teacher@moe.gov.sa أو الجوال 0551234567 ورقم الهوية 1098765432 أثناء تنفيذ الدرس.",
      contentFieldKeys: [{ key: "notes", label: "الملاحظات" }],
    });

    expect(decision.allowed).toBe(true);
    const serialized = JSON.stringify(decision.sanitizedInput);
    expect(serialized).not.toContain("teacher@moe.gov.sa");
    expect(serialized).not.toContain("0551234567");
    expect(serialized).not.toContain("1098765432");
    expect(serialized).toContain("[بيانات حساسة محجوبة]");
  });

  it("exports all 12 official Saudi MoE Regulatory Guide committees cleanly", () => {
    expect(SAUDI_MOE_COMMITTEES).toHaveLength(12);
    const ids = new Set(SAUDI_MOE_COMMITTEES.map(c => c.id));
    const codes = new Set(SAUDI_MOE_COMMITTEES.map(c => c.code));
    expect(ids.size).toBe(12);
    expect(codes.size).toBe(12);

    const names = SAUDI_MOE_COMMITTEES.map(c => c.name);
    expect(names).toContain("مجلس المدرسة");
    expect(names).toContain("لجنة التميز المدرسي");
    expect(names).toContain("لجنة التوجيه الطلابي");
    expect(names).toContain("لجنة التحصيل الدراسي");
    expect(names).toContain("لجنة الاختبارات");
    expect(names).toContain("لجنة الأمن والسلامة");
    expect(names).toContain("لجنة التطوير المهني");
    expect(names).toContain("لجنة النشاط الطلابي");
    expect(names).toContain("لجنة الموهوبين");
    expect(names).toContain("لجنة التوعية الإسلامية والقيم");
    expect(names).toContain("لجنة الصندوق المدرسي");
    expect(names).toContain("لجنة المرافق والصيانة");

    for (const c of SAUDI_MOE_COMMITTEES) {
      expect(c.defaultMembers.length).toBeGreaterThanOrEqual(3);
      expect(c.mandate.length).toBeGreaterThan(20);
      expect(c.recommendedMeetingsPerTerm).toBeGreaterThanOrEqual(3);
    }

    const initial = createInitialCommitteesState();
    expect(initial).toHaveLength(12);
    expect(initial.every(c => c.active && c.meetingsCount >= 1)).toBe(true);
  });

  it("escapes dynamic HTML fields in all A4 print builders and never passes noopener to window.open", () => {
    const printHelperSrc = readFileSync(resolve("client/src/lib/school-hub-print.ts"), "utf8");
    expect(printHelperSrc).toContain('window.open("", "_blank")');
    expect(printHelperSrc).toContain("win.opener = null");
    expect(printHelperSrc).not.toMatch(/window\.open\([^)]*noopener/i);

    const xss = `<script>alert("xss")</script>`;
    const header = {
      educationDepartment: `تعليم ${xss}`,
      schoolName: `مدرسة ${xss}`,
      principalName: `مدير ${xss}`,
      academicTerm: "الفصل الثاني",
      hijriDate: "1447/08/15 هـ",
    };

    const circularHtml = buildCircularA4Html(
      {
        id: "c1",
        number: "1447/99",
        date: "1447/08/15 هـ",
        title: `تعميم ${xss}`,
        targetAudience: "المعلمون",
        body: `نص ${xss}`,
        receipts: [{ id: "r1", staffName: `أ. ${xss}`, role: "معلم", acknowledged: true }],
      },
      header,
    );
    expect(circularHtml).not.toContain("<script>alert");
    expect(circularHtml).toContain("&lt;script&gt;");
    expect(circularHtml).toContain("المملكة العربية السعودية");

    const committee = createInitialCommitteesState()[0];
    const committeeHtml = buildCommitteeDecreeA4Html(
      { ...committee, chairName: `رئيس ${xss}`, members: [`عضو ${xss}`] },
      header,
    );
    expect(committeeHtml).not.toContain("<script>alert");
    expect(committeeHtml).toContain("&lt;script&gt;");
    expect(committeeHtml).toContain("<td>1</td>");
    expect(committeeHtml).toContain("<td>2</td>");
    expect(committeeHtml).not.toContain("<td>0</td>");

    const permHtml = buildPermissionSlipA4Html(
      {
        id: "p1",
        staffName: `منسوب ${xss}`,
        specialty: "رياضيات",
        date: "1447/08/15 هـ",
        exitTime: "10:00 ص",
        returnTime: "11:00 ص",
        reason: `سبب ${xss}`,
        substituteTeacher: `بديل ${xss}`,
        waitingPeriod: "الحصة 4",
        status: "معتمد",
      },
      header,
    );
    expect(permHtml).not.toContain("<script>alert");
    expect(permHtml).toContain("&lt;script&gt;");
  });

  it("wires /school-hub in App.tsx, manus-routes.json, CommandPalette, and Home, and embeds VoiceGradeReader", () => {
    const appSrc = readFileSync(resolve("client/src/App.tsx"), "utf8");
    const manifest = JSON.parse(readFileSync(resolve("client/public/manus-routes.json"), "utf8"));
    const paletteSrc = readFileSync(resolve("client/src/components/CommandPalette.tsx"), "utf8");
    const homeSrc = readFileSync(resolve("client/src/pages/Home.tsx"), "utf8");
    const freeWidgetSrc = readFileSync(resolve("client/src/components/FreeGradeAnalyzerWidget.tsx"), "utf8");
    const gradeAnalysisSrc = readFileSync(resolve("client/src/pages/GradeAnalysis.tsx"), "utf8");
    const voiceReaderSrc = readFileSync(resolve("client/src/components/VoiceGradeReader.tsx"), "utf8");

    expect(appSrc).toContain('path={"/school-hub"}');
    expect(manifest.routes.some((r: { path: string }) => r.path === "/school-hub")).toBe(true);
    expect(paletteSrc).toContain("/school-hub");
    expect(homeSrc).toContain("/school-hub");
    expect(freeWidgetSrc).toContain("VoiceGradeReader");
    expect(gradeAnalysisSrc).toContain("VoiceGradeReader");
    expect(voiceReaderSrc).toContain("speechSynthesis");
    expect(voiceReaderSrc).toContain("ar-SA");
    expect(voiceReaderSrc).toContain("utteranceTokenRef");
    expect(voiceReaderSrc).toContain('"canceled"');
  });

  it("validates all 33 official MoE forms against fillOfficialFormInputSchema", () => {
    expect(OFFICIAL_FORMS_CATALOG).toHaveLength(33);
    for (const form of OFFICIAL_FORMS_CATALOG) {
      const parsed = studioInputSchemas.fillOfficialFormInputSchema.safeParse({
        formTitle: form.title,
        formCategory: form.category,
        roleTitle: "معلم",
        topicOrContext: `${form.title} — ${form.description}`,
        contentFieldKeys: form.contentFields.map(f => ({ key: f.key, label: f.label })),
      });
      expect(parsed.success, `Form ${form.slug} should pass fillOfficialFormInputSchema`).toBe(true);
    }
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_PHRASE_BANK_2026,
  PHRASE_BANK_CATEGORIES,
  PROFESSIONAL_LICENSE_STANDARDS,
  calculateAttendance10Pct,
  createDefaultBrochure6Col,
  parseArabicSpokenGrade,
  parseStudentBarcode,
} from "@shared/teacher-toolkit-2026";
import {
  buildBrochure6PrintableHtml,
  buildLuxuryCardSvgMarkup,
  buildPublicPortfolioUrl,
  buildWhatsAppShareUrl,
  calculateSaudiAbsence10,
  calculateSaudiWeightedRatio,
  convertGregorianToHijri,
  convertHijriToGregorian,
  formatBulkCertificateNames,
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitPercent,
  hasBrochureDiagnosticTerm,
  normalizeSaudiWhatsAppPhone,
  parseSpokenArabicGrade,
  parseYouTubeVideoId,
  shouldFallbackToClientBrochurePrint,
} from "./toolkit-formatters";
import { WeeklyPlanTab, DEFAULT_WEEKLY_DAYS } from "./WeeklyPlanTab";
import { TrackingSheetTab, DEFAULT_TRACKING_STUDENTS } from "./TrackingSheetTab";
import { WhatsappCardsTab } from "./WhatsappCardsTab";
import { PhraseBankTab } from "./PhraseBankTab";
import { LicenseTrackerTab, DEFAULT_ETEC_LICENSE_STANDARDS } from "./LicenseTrackerTab";
import { VoiceAndShareTab } from "./VoiceAndShareTab";
import { ViralToolsHubContent, VIRAL_TOOLS_TABS } from "./ViralToolsHubContent";
import { PublicPortfolioViewer } from "./PublicPortfolioViewer";
import type {
  CertificatePhraseItemView,
  PortfolioShareLinkView,
  PublicPortfolioShareData,
} from "./toolkit-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S8_TOOLKIT_UI_FILES = [
  "client/src/pages/TeacherToolkitPage.tsx",
  "client/src/pages/PublicViralToolsPage.tsx",
  "client/src/pages/PublicPortfolioSharePage.tsx",
  "client/src/components/toolkit/toolkit-formatters.ts",
  "client/src/components/toolkit/toolkit-ui-types.ts",
  "client/src/components/toolkit/WeeklyPlanTab.tsx",
  "client/src/components/toolkit/TrackingSheetTab.tsx",
  "client/src/components/toolkit/WhatsappCardsTab.tsx",
  "client/src/components/toolkit/PhraseBankTab.tsx",
  "client/src/components/toolkit/LicenseTrackerTab.tsx",
  "client/src/components/toolkit/VoiceAndShareTab.tsx",
  "client/src/components/toolkit/ViralToolsHubContent.tsx",
  "client/src/components/toolkit/PublicPortfolioViewer.tsx",
] as const;

describe("v8.1-S8 TOOLKIT-VIRAL-UI — Brand, Terminology, Storage & Mobile-Safe Hero Hygiene", () => {
  it("enforces mobile-safe hero layout (pt-16 lg:pt-6, flex-col md:flex-row, min-w-0, overflow-x-hidden) across all 3 pages", () => {
    const pageSources = [
      readRepo("client/src/pages/TeacherToolkitPage.tsx"),
      readRepo("client/src/components/toolkit/ViralToolsHubContent.tsx"),
      readRepo("client/src/components/toolkit/PublicPortfolioViewer.tsx"),
    ];

    for (const src of pageSources) {
      expect(src).toContain("pt-16");
      expect(src).toContain("lg:pt-6");
      expect(src).toContain("flex-col");
      expect(src).toContain("md:flex-row");
      expect(src).toContain("min-w-0");
      expect(src).toContain("overflow-x-hidden");
      expect(src).toContain("NumeralModeToggle");
    }
  });

  it("enforces zero banned brands, zero deprecated principal title, zero raw localStorage/sessionStorage, zero window.alert/confirm/prompt, and zero dead href='#'", () => {
    for (const relPath of S8_TOOLKIT_UI_FILES) {
      const content = readRepo(relPath);
      expect(content, `${relPath} must not contain banned brand`).not.toMatch(/إبلاس|إي بلس/);
      expect(content, `${relPath} must not contain deprecated title`).not.toMatch(/قائد(?:ة)?\s+مدرسة/);
      expect(content, `${relPath} must not use raw localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(content, `${relPath} must not use raw sessionStorage`).not.toMatch(/\bsessionStorage\b/);
      expect(content, `${relPath} must not use window.alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\b/,
      );
      expect(content, `${relPath} must not contain dead href='#'`).not.toContain('href="#"');
    }
  });
});

describe("v8.1-S8 TOOLKIT-VIRAL-UI — Pure Formatters, 10% Absence Calculator, Voice Grade & 7 Free Tools Logic", () => {
  it("formats Saudi Arabic counts and numerals accurately in ١٢٣ and 123 modes", () => {
    expect(formatToolkitCount(1, "hour", "arabic_indic")).toBe("ساعة واحدة");
    expect(formatToolkitCount(2, "hour", "arabic_indic")).toBe("ساعتان");
    expect(formatToolkitCount(5, "day", "arabic_indic")).toBe("٥ أيام");
    expect(formatToolkitCount(15, "phrase", "western")).toBe("15 عبارةً");
    expect(formatToolkitNumber(126, "arabic_indic")).toBe("١٢٦");
    expect(formatToolkitPercent(10, "arabic_indic")).toBe("١٠%");
  });

  it("calculates Saudi MoE 10% absence regulation accurately across safe, warning, and exceeded tiers", () => {
    const safe = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 2 });
    expect(safe.status).toBe("safe");
    expect(safe.thresholds.deprivation10PctDays).toBe(18);

    const warn5 = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 10 });
    expect(warn5.status).toBe("warning_5pct");

    const critical = calculateAttendance10Pct({ totalSchoolDays: 180, unexcusedAbsences: 18 });
    expect(critical.status).toBe("critical_10pct_deprivation");
    expect(critical.absencePercent).toBe(10);

    const localCalc = calculateSaudiAbsence10({ totalStudyDays: 180, unexcusedDays: 18 });
    expect(localCalc.riskLevel).toBe("exceeded_10pct");
    expect(localCalc.remainingBefore10Pct).toBe(0);
  });

  it("parses Arabic spoken grades and student barcodes accurately for Voice Grade Reviewer (C-05)", () => {
    const p1 = parseSpokenArabicGrade("عبدالله العتيبي ١٩ من ٢٠");
    expect(p1.score).toBe(19);
    expect(p1.maxScore).toBe(20);
    expect(p1.studentQuery).toContain("عبدالله");

    const p2 = parseSpokenArabicGrade("رقم 1002 ثمانية عشر ونصف");
    expect(p2.barcode).toBe("1002");
    expect(p2.score).toBe(18.5);

    // Canonical shared parser verification
    const canonical = parseArabicSpokenGrade("STU-12-0001 ثمانية عشر ونصف", { maxScore: 20 });
    expect(canonical.ok).toBe(true);
    expect(canonical.score).toBe(18.5);
    expect(canonical.studentCode).toBe("STU-12-0001");

    const bc = parseStudentBarcode("https://sers.sa/student/STU-48-0102");
    expect(bc.ok).toBe(true);
    expect(bc.studentCode).toBe("STU-48-0102");
  });

  it("converts Hijri <-> Gregorian, computes Saudi weighted ratios, cleans bulk names, and normalizes WhatsApp/YouTube URLs", () => {
    const g2h = convertGregorianToHijri("2026-12-28", 0);
    expect(g2h.hijri.year).toBeGreaterThanOrEqual(1447);

    const h2g = convertHijriToGregorian({ year: 1448, month: 7, day: 19 });
    expect(h2g.gregorianIso).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const weighted = calculateSaudiWeightedRatio({
      highSchoolPercent: 98,
      qudratScore: 90,
      tahsiliScore: 92,
      weightHighSchool: 30,
      weightQudrat: 30,
      weightTahsili: 40,
    });
    expect(weighted.isValidWeights).toBe(true);
    expect(weighted.weightedPercent).toBeCloseTo(93.2, 1);

    const bulk = formatBulkCertificateNames({
      rawText: "1- عبدالله محمد العتيبي\n2. عبدالله محمد العتيبي\n3- سارة خالد الشمري",
      shortenMode: "full",
      deduplicate: true,
    });
    expect(bulk.formattedNames).toHaveLength(2);
    expect(bulk.duplicatesRemoved).toBe(1);

    expect(normalizeSaudiWhatsAppPhone("0501234567")).toBe("966501234567");
    expect(buildWhatsAppShareUrl("صباح الخير", "0501234567")).toContain("https://wa.me/966501234567?text=");
    expect(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(buildPublicPortfolioUrl("tok12345678901234", "https://sers.edu.sa")).toBe(
      "https://sers.edu.sa/p/portfolio/tok12345678901234",
    );

    const svg = buildLuxuryCardSvgMarkup({
      badgeAr: "صباح الخير",
      headlineAr: "صباح الهمة والتميز",
      bodyAr: "يوم دراسي مبارك لجميع الطلاب.",
      senderAr: "المعلم",
      schoolNameAr: "مدرسة الدرعية",
      dateLabelAr: "1448هـ",
      themeId: "diriyah_emerald",
    });
    expect(svg).toContain("<svg");
    expect(svg).toContain("صباح الهمة والتميز");

    const brochureHtml = buildBrochure6PrintableHtml({
      titleAr: "مطوية التفوق",
      subtitleAr: "نشرة مدرسية",
      schoolNameAr: "مدرسة الدرعية",
      authorNameAr: "المعلم",
      themeColor: "#0D5C46",
      accentColor: "#C8A24B",
      panels: {
        frontCoverBody: "غلاف",
        backCoverContact: "تواصل",
        innerFlapSummary: "ملخص",
        insideCol1Title: "١",
        insideCol1Body: "محتوى ١",
        insideCol2Title: "٢",
        insideCol2Body: "محتوى ٢",
        insideCol3Title: "٣",
        insideCol3Body: "محتوى ٣",
      },
    });
    expect(brochureHtml).toContain("A4 landscape");
    expect(brochureHtml).toContain("الوجه الداخلي للمطوية");
  });
});

describe("v8.1-S8 TOOLKIT-VIRAL-UI — SSR Rendering Across All 6 Toolkit Tabs, 7 Free Viral Tools & 3-View Portfolio", () => {
  it("renders TeacherToolkit tabs 1-6 cleanly via SSR without throwing", () => {
    const weeklyHtml = renderToStaticMarkup(
      createElement(WeeklyPlanTab, {
        savedPlans: [
          {
            id: 1,
            titleAr: "الخطة الأسبوعية — الأسبوع الرابع",
            subjectAr: "الرياضيات",
            gradeSectionAr: "الخامس — أ",
            weekNumber: 4,
            termLabelAr: "الفصل الأول 1448هـ",
            hijriRangeAr: "١٢-١٦ ربيع الأول ١٤٤٨هـ",
            days: [...DEFAULT_WEEKLY_DAYS],
          },
        ],
        schoolNameAr: "مدرسة الدرعية النموذجية",
        teacherNameAr: "أ. عبدالله العتيبي",
        numeralMode: "arabic_indic",
        onSavePlan: () => {},
      }),
    );
    expect(weeklyHtml).toContain('data-testid="weekly-plan-tab"');
    expect(weeklyHtml).toContain('data-testid="weekly-plan-export-pdf-btn"');

    const trackingHtml = renderToStaticMarkup(
      createElement(TrackingSheetTab, {
        savedSheets: [
          {
            id: 1,
            titleAr: "كشف متابعة الرياضيات",
            subjectAr: "الرياضيات",
            gradeSectionAr: "الخامس — أ",
            weekLabelAr: "الأسبوع الرابع",
            students: [...DEFAULT_TRACKING_STUDENTS],
          },
        ],
        schoolNameAr: "مدرسة الدرعية النموذجية",
        teacherNameAr: "أ. عبدالله العتيبي",
        numeralMode: "arabic_indic",
        onSaveSheet: () => {},
      }),
    );
    expect(trackingHtml).toContain('data-testid="tracking-sheet-tab"');
    expect(trackingHtml).toContain('data-testid="tracking-sheet-export-pdf-btn"');

    const whatsappHtml = renderToStaticMarkup(
      createElement(WhatsappCardsTab, {
        defaultSchoolNameAr: "مدرسة الدرعية النموذجية",
        defaultSenderNameAr: "أ. عبدالله العتيبي",
        numeralMode: "arabic_indic",
      }),
    );
    expect(whatsappHtml).toContain('data-testid="whatsapp-cards-tab"');
    expect(whatsappHtml).toContain('data-testid="whatsapp-card-svg-preview"');
    expect(whatsappHtml).toContain('data-testid="whatsapp-card-wa-link"');

    const catMap = new Map(PHRASE_BANK_CATEGORIES.map((c) => [c.id, c.labelAr]));
    const phraseViews: CertificatePhraseItemView[] = CERTIFICATE_PHRASE_BANK_2026.map((e) => ({
      id: e.id,
      categoryId: e.category,
      categoryLabelAr: catMap.get(e.category) ?? e.category,
      audienceLabelAr: "للطلاب والطالبات",
      titleAr: e.titleAr,
      bodyAr: e.bodyAr,
      tags: e.tags,
    }));
    expect(phraseViews.length).toBeGreaterThanOrEqual(120);

    const phraseHtml = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/teaching/toolkit" },
        createElement(PhraseBankTab, {
          phrases: phraseViews,
          numeralMode: "arabic_indic",
        }),
      ),
    );
    expect(phraseHtml).toContain('data-testid="phrase-bank-tab"');
    expect(phraseHtml).toContain('data-testid="phrase-bank-search-input"');

    const licenseHtml = renderToStaticMarkup(
      createElement(LicenseTrackerTab, {
        initialTracker: {
          tier: "practitioner",
          licenseNumber: "ETEC-1448-00991",
          issueDateIso: "2024-09-01",
          expiryDateIso: "2029-09-01",
          targetHours: 50,
          completedHours: 35,
          standards: [...DEFAULT_ETEC_LICENSE_STANDARDS],
          activities: [
            {
              id: "pd-1",
              titleAr: "التقويم التكويني الفعال",
              providerAr: "المعهد الوطني للتطوير المهني التعليمي",
              hours: 35,
              completedDateIso: "2026-10-01",
            },
          ],
        },
        numeralMode: "arabic_indic",
        onSaveTracker: () => {},
      }),
    );
    expect(licenseHtml).toContain('data-testid="license-tracker-tab"');
    expect(licenseHtml).toContain('data-testid="license-hours-percent"');
    expect(PROFESSIONAL_LICENSE_STANDARDS).toHaveLength(10);

    const sampleLinks: PortfolioShareLinkView[] = [
      {
        id: 1,
        token: "sample_token_1234567890",
        titleAr: "ملف الإنجاز المهني 1448هـ",
        ownerNameAr: "أ. عبدالله العتيبي",
        roleTitleAr: "معلم رياضيات",
        schoolNameAr: "مدرسة الدرعية النموذجية",
        defaultViewMode: "executive",
        youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        isCumulativeMultiYear: true,
        yearsIncluded: ["1446هـ", "1447هـ", "1448هـ"],
        scanCount: 42,
        isActive: true,
        createdAtIso: "2026-12-28T00:00:00.000Z",
      },
    ];

    const voiceShareHtml = renderToStaticMarkup(
      createElement(VoiceAndShareTab, {
        shareLinks: sampleLinks,
        defaultOwnerNameAr: "أ. عبدالله العتيبي",
        defaultSchoolNameAr: "مدرسة الدرعية النموذجية",
        numeralMode: "arabic_indic",
        onCreateShareLink: () => {},
      }),
    );
    expect(voiceShareHtml).toContain('data-testid="voice-share-tab"');
    expect(voiceShareHtml).toContain('data-testid="voice-grade-manual-input"');
    expect(voiceShareHtml).toContain('data-testid="voice-barcode-lookup-input"');
    expect(voiceShareHtml).toContain('data-testid="share-live-scan-counter"');
    expect(voiceShareHtml).toContain("٤٢ مسحةً");
  });

  it("renders PublicViralToolsPage (KS-11) across all 7 free tools and includes /demo & /store CTA strip", () => {
    expect(VIRAL_TOOLS_TABS).toHaveLength(7);

    for (const tab of VIRAL_TOOLS_TABS) {
      const html = renderToStaticMarkup(
        createElement(
          WouterRouter,
          { ssrPath: "/tools" },
          createElement(ViralToolsHubContent, {
            initialTool: tab.id,
            initialNumeralMode: "arabic_indic",
          }),
        ),
      );
      expect(html).toContain('data-testid="public-viral-tools-page"');
      expect(html).toContain(`data-testid="viral-panel-${tab.id}"`);
      expect(html).toContain('data-testid="viral-tools-cta-strip"');
      expect(html).toContain('href="/demo"');
      expect(html).toContain('href="/store"');
    }
  });

  it("renders PublicPortfolioViewer (/p/portfolio/:token) in all 3 view modes with live scan badge, YouTube QR & cumulative multi-year badge", () => {
    const samplePortfolio: PublicPortfolioShareData = {
      token: "tok_portfolio_1234567890",
      titleAr: "ملف الإنجاز المهني التراكمي — أ. عبدالله العتيبي",
      ownerNameAr: "عبدالله محمد العتيبي",
      roleTitleAr: "معلم رياضيات",
      schoolNameAr: "مدرسة الدرعية النموذجية",
      educationDirectorateAr: "إدارة تعليم الرياض",
      defaultViewMode: "executive",
      scanCount: 19,
      isCumulativeMultiYear: true,
      yearsIncluded: ["1446هـ", "1447هـ", "1448هـ"],
      youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      youtubeTitleAr: "جولة مرئية في مبادرات نافس",
      overallScorePercent: 96,
      standardsCoveredCount: 11,
      standardsTotalCount: 11,
      evidences: [
        {
          id: "ev-1",
          titleAr: "مبادرة رفع نواتج التعلم في اختبارات نافس",
          standardTitleAr: "تخطيط التدريس وتنفيذه",
          academicYearLabel: "1448هـ",
          dateLabelAr: "ربيع الأول 1448هـ",
          summaryAr: "تحسن متوسط الصف بنسبة ٢٢% عبر خطط علاجية أسبوعية.",
          categoryAr: "شاهد تدريسي",
          verifiedCode: "SERS-EV-101",
        },
        {
          id: "ev-2",
          titleAr: "مجتمع تعلم مهني لمعلمي الرياضيات",
          standardTitleAr: "التطوير المهني المستمر",
          academicYearLabel: "1447هـ",
          dateLabelAr: "شعبان 1447هـ",
          summaryAr: "تقديم ٣ ورش تطبيقية بمشاركة ١٤ معلمًا.",
          categoryAr: "تطوير مهني",
          verifiedCode: "SERS-EV-088",
        },
      ],
    };

    for (const mode of ["executive", "gallery", "timeline"] as const) {
      const html = renderToStaticMarkup(
        createElement(PublicPortfolioViewer, {
          data: samplePortfolio,
          initialViewMode: mode,
          initialNumeralMode: "arabic_indic",
        }),
      );
      expect(html).toContain('data-testid="public-portfolio-share-page"');
      expect(html).toContain(`data-testid="portfolio-view-${mode}"`);
      expect(html).toContain('data-testid="public-portfolio-scan-badge"');
      expect(html).toContain("١٩ مسحةً");
      expect(html).toContain('data-testid="public-portfolio-cumulative-badge"');
      expect(html).toContain('data-testid="public-portfolio-youtube-qr-section"');
      expect(html).toContain('data-testid="public-portfolio-print-btn"');
    }
  });
});

describe("v8.1-S8 TOOLKIT-VIRAL-UI — Brochure Independent Branding & PDPL/Rate-Limit Fallback Guards", () => {
  it("never falls back to Ministry of Education branding when schoolNameAr is blank in buildBrochure6PrintableHtml", () => {
    const html = buildBrochure6PrintableHtml({
      titleAr: "مطوية الانضباط",
      subtitleAr: "نشرة مدرسية",
      schoolNameAr: "   ",
      authorNameAr: "",
      themeColor: "#0D5C46",
      accentColor: "#C8A24B",
      panels: {
        frontCoverBody: "غلاف",
        backCoverContact: "تواصل",
        innerFlapSummary: "ملخص",
        insideCol1Title: "١",
        insideCol1Body: "محتوى ١",
        insideCol2Title: "٢",
        insideCol2Body: "محتوى ٢",
        insideCol3Title: "٣",
        insideCol3Body: "محتوى ٣",
      },
    });
    expect(html).not.toContain("وزارة التعليم");
    expect(html).toContain("منصة سيرس SERS المستقلة");
  });

  it("blocks client-side brochure print fallback on BAD_REQUEST, TOO_MANY_REQUESTS, NON_DIAGNOSTIC_CARD_BLOCKED, or medical diagnosis terms", () => {
    const cleanDoc = createDefaultBrochure6Col({
      titleAr: "مطوية المذاكرة الذكية",
      schoolName: "مدرسة الدرعية",
    });
    const poisonedDoc = createDefaultBrochure6Col({
      titleAr: "مطوية عن السكري والصرع",
      schoolName: "مدرسة الدرعية",
    });

    expect(hasBrochureDiagnosticTerm(cleanDoc)).toBe(false);
    expect(hasBrochureDiagnosticTerm(poisonedDoc)).toBe(true);

    // Must NEVER fall back on server BAD_REQUEST / TOO_MANY_REQUESTS / PDPL rejections
    expect(
      shouldFallbackToClientBrochurePrint(
        { data: { code: "BAD_REQUEST", httpStatus: 400 }, message: "NON_DIAGNOSTIC_CARD_BLOCKED" },
        cleanDoc,
      ),
    ).toBe(false);
    expect(
      shouldFallbackToClientBrochurePrint(
        { data: { code: "TOO_MANY_REQUESTS", httpStatus: 429 }, message: "تم تجاوز الحد المؤقت" },
        cleanDoc,
      ),
    ).toBe(false);
    expect(
      shouldFallbackToClientBrochurePrint(
        new Error("NON_DIAGNOSTIC_CARD_BLOCKED (brochure): تشخيص طبي"),
        cleanDoc,
      ),
    ).toBe(false);

    // Must NEVER fall back if brochure text contains medical diagnosis even on network outage
    expect(
      shouldFallbackToClientBrochurePrint(new Error("Failed to fetch"), poisonedDoc),
    ).toBe(false);

    // Genuine network outage with clean educational brochure MAY use client print fallback
    expect(
      shouldFallbackToClientBrochurePrint(new Error("Failed to fetch"), cleanDoc),
    ).toBe(true);

    // Verify PublicViralToolsPage wires the strict guard
    const publicViralSource = readRepo("client/src/pages/PublicViralToolsPage.tsx");
    expect(publicViralSource).toContain("shouldFallbackToClientBrochurePrint");
    expect(publicViralSource).toContain("hasBrochureDiagnosticTerm");
  });
});


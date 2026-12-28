import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  THEME_COOKIE_MAX_AGE_SECONDS,
  THEME_COOKIE_NAME,
  THEME_META_COLORS,
  ThemeProvider,
  applyDocumentTheme,
  buildThemeCookieString,
  getNextCycledThemeMode,
  getSystemTheme,
  parseThemeMode,
  readStoredThemeMode,
  readThemeModeFromCookieString,
  resolveTheme,
  useTheme,
} from "../contexts/ThemeContext";
import DarkModeToggle, {
  THEME_MODE_OPTIONS,
  getNextThemeMode,
  getThemeModeLabel,
  getThemeToggleAriaLabel,
} from "./DarkModeToggle";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "./WorkspaceShell";
import AnimatedHeadlineSvg, {
  assertPreservesArabicLigatures,
  buildArabicKineticSegments,
  prefersReducedMotion,
  splitArabicLinesOnly,
  splitArabicWordsOnly,
} from "./sers-play/AnimatedHeadlineSvg";

(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

describe("SERS v8.2-S14 DARKMODE-MOTION — ThemeContext Cookie Persistence & Resolution", () => {
  it("uses first-party sers_theme_mode cookie with SameSite=Lax and exact theme-color values", () => {
    expect(THEME_COOKIE_NAME).toBe("sers_theme_mode");
    expect(THEME_COOKIE_MAX_AGE_SECONDS).toBe(60 * 60 * 24 * 365);
    expect(THEME_META_COLORS).toEqual({
      light: "#fafaf7",
      dark: "#063330",
    });

    const httpCookie = buildThemeCookieString("dark", false);
    expect(httpCookie).toContain("sers_theme_mode=dark");
    expect(httpCookie).toContain("path=/");
    expect(httpCookie).toContain("SameSite=Lax");
    expect(httpCookie).not.toContain("; Secure");

    const httpsCookie = buildThemeCookieString("system", true);
    expect(httpsCookie).toContain("sers_theme_mode=system");
    expect(httpsCookie).toContain("SameSite=Lax; Secure");
  });

  it("parses valid theme modes and rejects malformed/untrusted cookie values", () => {
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("DARK")).toBe("dark");
    expect(parseThemeMode(" system ")).toBe("system");
    expect(parseThemeMode(encodeURIComponent("dark"))).toBe("dark");
    expect(parseThemeMode("")).toBeNull();
    expect(parseThemeMode(null)).toBeNull();
    expect(parseThemeMode(undefined)).toBeNull();
    expect(parseThemeMode("midnight")).toBeNull();
    expect(parseThemeMode("<script>")).toBeNull();
    expect(parseThemeMode("%E0%A4%A")).toBeNull();
  });

  it("reads sers_theme_mode cleanly from multi-cookie header strings", () => {
    const cookies =
      "sers_cookie_consent=v1%7Ca0%7C2026-12-28T00%3A00%3A00.000Z; sers_theme_mode=dark; other=1";
    expect(readThemeModeFromCookieString(cookies)).toBe("dark");
    expect(readThemeModeFromCookieString("sers_theme_mode=system")).toBe("system");
    expect(readThemeModeFromCookieString("sers_theme_mode=invalid")).toBeNull();
    expect(readThemeModeFromCookieString("unrelated=value")).toBeNull();
  });

  it("resolves light, dark, and system modes accurately and stays SSR-safe", () => {
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("system", "light")).toBe("light");

    expect(getNextCycledThemeMode("light")).toBe("dark");
    expect(getNextCycledThemeMode("dark")).toBe("system");
    expect(getNextCycledThemeMode("system")).toBe("light");

    // Node SSR environment has no window/document
    expect(readStoredThemeMode()).toBeNull();
    expect(getSystemTheme()).toBe("light");
    expect(getSystemTheme(() => ({ matches: true }))).toBe("dark");
    expect(getSystemTheme(() => ({ matches: false }))).toBe("light");
    expect(() => applyDocumentTheme("dark", "dark", undefined)).not.toThrow();
  });

  it("toggles .dark on documentElement and updates theme-color & color-scheme metas cleanly", () => {
    const classSet = new Set<string>();
    const metas = new Map<string, { name: string; content: string }>();

    const mockDoc = {
      documentElement: {
        classList: {
          toggle: (token: string, force?: boolean) => {
            if (force === true) classSet.add(token);
            else if (force === false) classSet.delete(token);
            else if (classSet.has(token)) classSet.delete(token);
            else classSet.add(token);
            return classSet.has(token);
          },
        },
        dataset: {} as Record<string, string>,
        style: { colorScheme: "" },
      },
      head: {
        appendChild: (node: { name: string; content: string }) => {
          metas.set(node.name, node);
          return node;
        },
      },
      querySelector: (selector: string) => {
        const match = /meta\[name="([^"]+)"\]/.exec(selector);
        return match ? (metas.get(match[1]!) ?? null) : null;
      },
      createElement: () => ({ name: "", content: "" }),
    } as unknown as Document;

    applyDocumentTheme("dark", "dark", mockDoc);
    expect(classSet.has("dark")).toBe(true);
    expect(mockDoc.documentElement.dataset.themeMode).toBe("dark");
    expect(mockDoc.documentElement.dataset.theme).toBe("dark");
    expect(mockDoc.documentElement.style.colorScheme).toBe("dark");
    expect(metas.get("theme-color")?.content).toBe("#063330");
    expect(metas.get("color-scheme")?.content).toBe("dark");

    applyDocumentTheme("light", "light", mockDoc);
    expect(classSet.has("dark")).toBe(false);
    expect(mockDoc.documentElement.style.colorScheme).toBe("light");
    expect(metas.get("theme-color")?.content).toBe("#fafaf7");
    expect(metas.get("color-scheme")?.content).toBe("light");

    applyDocumentTheme("system", "dark", mockDoc);
    expect(classSet.has("dark")).toBe(true);
    expect(mockDoc.documentElement.dataset.themeMode).toBe("system");
    expect(mockDoc.documentElement.style.colorScheme).toBe("light dark");
    expect(metas.get("theme-color")?.content).toBe("#063330");
    expect(metas.get("color-scheme")?.content).toBe("light dark");
  });

  it("preserves backwards compatibility for useTheme() callers inside ThemeProvider", () => {
    function LegacyThemeConsumer() {
      const { theme, toggleTheme, switchable, mode } = useTheme();
      return createElement(
        "span",
        {
          "data-theme": theme,
          "data-mode": mode,
          "data-switchable": String(switchable),
          "data-has-toggle": String(typeof toggleTheme === "function"),
        },
        theme,
      );
    }

    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { defaultTheme: "light" }, createElement(LegacyThemeConsumer)),
    );
    expect(html).toContain('data-theme="light"');
    expect(html).toContain('data-mode="light"');
    expect(html).toContain('data-switchable="true"');
    expect(html).toContain('data-has-toggle="true"');
  });
});

describe("SERS v8.2-S14 DARKMODE-MOTION — Zero Raw Storage, Luxury Diriyah Night Tokens & Forbidden Terms", () => {
  const ownedCodeFiles = [
    "client/src/contexts/ThemeContext.tsx",
    "client/src/components/DarkModeToggle.tsx",
    "client/src/components/WorkspaceShell.tsx",
    "client/src/components/sers-play/AnimatedHeadlineSvg.tsx",
  ];

  it("has ZERO raw localStorage/sessionStorage and ZERO forbidden terms across all owned files", () => {
    const forbiddenStorageRe = /\b(?:localStorage|sessionStorage)\b/;
    const forbiddenBrandRe = /إبلاس|إي\s*بلس|قائدة?\s+مدرسة/;

    for (const relPath of ownedCodeFiles) {
      const src = readRepo(relPath);
      expect(src, `${relPath} must not use raw localStorage/sessionStorage`).not.toMatch(
        forbiddenStorageRe,
      );
      expect(src, `${relPath} must not contain forbidden terms`).not.toMatch(forbiddenBrandRe);
    }

    const themeSrc = readRepo("client/src/contexts/ThemeContext.tsx");
    expect(themeSrc).toContain('matchMedia');
    expect(themeSrc).toContain('(prefers-color-scheme: dark)');
    expect(themeSrc).toContain('addEventListener("change"');
    expect(themeSrc).toContain('removeEventListener("change"');
  });

  it("defines luxury Diriyah Night Emerald & Gold .dark tokens and reduced-motion rules in index.css", () => {
    const css = readRepo("client/src/index.css");
    expect(css).toContain(".dark {");
    expect(css).toContain("color-scheme: dark;");
    expect(css).toContain("--diriyah-gold:");
    expect(css).toContain("--diriyah-emerald:");
    expect(css).toContain("--sidebar:");
    expect(css).toContain("--card:");
    expect(css).toContain("--border:");
    expect(css).toContain("--input:");
    expect(css).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("color-scheme: light !important;");
  });
});

describe("SERS v8.2-S14 DARKMODE-MOTION — DarkModeToggle & WorkspaceShell 7+3 Preservation", () => {
  it("renders accessible RTL DarkModeToggle in both cycle and segmented variants via SSR", () => {
    expect(THEME_MODE_OPTIONS.map((o) => o.value)).toEqual(["light", "dark", "system"]);
    expect(getNextThemeMode("light")).toBe("dark");
    expect(getThemeModeLabel("light")).toBe("الوضع الفاتح");
    expect(getThemeModeLabel("dark")).toBe("الوضع الداكن");
    expect(getThemeModeLabel("system", "dark")).toBe("تلقائي (داكن)");
    expect(getThemeToggleAriaLabel("light")).toContain("الوضع الداكن");

    const lightHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { defaultTheme: "light" },
        createElement(DarkModeToggle, { variant: "cycle" }),
      ),
    );
    expect(lightHtml).toContain('data-testid="workspace-dark-mode-toggle"');
    expect(lightHtml).toContain('dir="rtl"');
    expect(lightHtml).toContain("الوضع الفاتح");
    expect(lightHtml).toContain("aria-label=");
    expect(lightHtml).toContain("min-h-11");

    const darkSegmentedHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { defaultTheme: "dark" },
        createElement(DarkModeToggle, {
          variant: "segmented",
          testId: "workspace-mobile-dark-mode-toggle",
        }),
      ),
    );
    expect(darkSegmentedHtml).toContain('role="radiogroup"');
    expect(darkSegmentedHtml).toContain('data-testid="workspace-mobile-dark-mode-toggle"');
    expect(darkSegmentedHtml).toContain('role="radio"');
    expect(darkSegmentedHtml).toContain('aria-checked="true"');
    expect(darkSegmentedHtml).toContain("فاتح");
    expect(darkSegmentedHtml).toContain("داكن");
    expect(darkSegmentedHtml).toContain("تلقائي");
  });

  it("preserves exact 7+3 WorkspaceShell nav counts, mounts DarkModeToggle, and hides chrome on S14 /p/* portals", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);

    const shellSrc = readRepo("client/src/components/WorkspaceShell.tsx");
    expect(shellSrc).toContain('import DarkModeToggle from "@/components/DarkModeToggle"');
    expect(shellSrc).toContain("<DarkModeToggle");
    expect(shellSrc).toContain('testId="workspace-mobile-dark-mode-toggle"');

    // Verify S14 public portals hide WorkspaceShell chrome cleanly via /p/ prefix
    for (const publicPortal of [
      "/p/board",
      "/p/board/cls-room-99",
      "/p/family",
      "/p/family/fam-token-42",
      "/p/student",
      "/p/student/stu-token-77",
    ]) {
      expect(shouldHideWorkspaceShell(publicPortal), publicPortal).toBe(true);
    }

    // Verify SERS-PLAY teacher studio stays inside WorkspaceShell under official-forms
    expect(shouldHideWorkspaceShell("/teaching/play")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/teaching/play")).toBe("official-forms");
  });
});

describe("SERS v8.2-S14 DARKMODE-MOTION — Kinetic Arabic Words/Lines & SVG Reveal (Ligature-Safe)", () => {
  it("splits Arabic text strictly into complete words or complete lines — NEVER individual characters", () => {
    const sampleWithLigatures = "التعلُّمُ التفاعليُّ لا يتوقّفُ في منظومةِ سيرس التعليمية";
    const words = splitArabicWordsOnly(sampleWithLigatures);

    expect(words).toEqual([
      "التعلُّمُ",
      "التفاعليُّ",
      "لا",
      "يتوقّفُ",
      "في",
      "منظومةِ",
      "سيرس",
      "التعليمية",
    ]);
    expect(assertPreservesArabicLigatures(sampleWithLigatures, words, "words")).toBe(true);
    // Breaking characters MUST fail ligature preservation check
    expect(assertPreservesArabicLigatures(sampleWithLigatures, [...sampleWithLigatures], "words")).toBe(
      false,
    );

    const multiLine = "استوديو سيرس للتعلم النشط\nألعاب صفية وسبورة بلا دخول";
    const lines = splitArabicLinesOnly(multiLine);
    expect(lines).toEqual(["استوديو سيرس للتعلم النشط", "ألعاب صفية وسبورة بلا دخول"]);
    expect(assertPreservesArabicLigatures(multiLine, lines, "lines")).toBe(true);

    const segments = buildArabicKineticSegments(sampleWithLigatures, "words", 65, 20);
    expect(segments).toHaveLength(8);
    expect(segments[0]?.delayMs).toBe(20);
    expect(segments[1]?.delayMs).toBe(85);
    expect(segments[2]?.text).toBe("لا");
  });

  it("renders ligature-safe words/lines SSR markup with decorative SVG and instant reduced-motion fallback", () => {
    const headline = "التعليم التفاعلي لا يعرف حدودًا";

    const animatedHtml = renderToStaticMarkup(
      createElement(AnimatedHeadlineSvg, {
        text: headline,
        subtitle: "ألعاب تعليمية سعودية وشواهد أداء موثقة",
        mode: "words",
        accentVariant: "diriyah-gold",
        forceReducedMotion: false,
      }),
    );

    expect(animatedHtml).toContain('dir="rtl"');
    expect(animatedHtml).toContain('data-kinetic-mode="words"');
    expect(animatedHtml).toContain('data-reduced-motion="false"');
    expect(animatedHtml).toContain('data-segment-count="5"');
    expect(animatedHtml).toContain('class="sers-kinetic-segment inline-block"');
    expect(animatedHtml).toContain(">التعليم</span>");
    expect(animatedHtml).toContain(">لا</span>");
    expect(animatedHtml).toContain('aria-hidden="true"');
    expect(animatedHtml).toContain('data-testid="sers-animated-headline-svg-svg"');
    expect(animatedHtml).toContain("ألعاب تعليمية سعودية وشواهد أداء موثقة");

    // Reduced-motion fallback renders instant static visible markup with no kinetic animation classes
    const reducedHtml = renderToStaticMarkup(
      createElement(AnimatedHeadlineSvg, {
        text: "السطر الأول\nالسطر الثاني",
        mode: "lines",
        forceReducedMotion: true,
      }),
    );
    expect(reducedHtml).toContain('data-kinetic-mode="lines"');
    expect(reducedHtml).toContain('data-reduced-motion="true"');
    expect(reducedHtml).toContain('data-kinetic-segment="line"');
    expect(reducedHtml).not.toContain("sers-kinetic-segment");
    expect(reducedHtml).not.toContain("sers-kinetic-accent");

    expect(prefersReducedMotion(() => ({ matches: true }))).toBe(true);
    expect(prefersReducedMotion(() => ({ matches: false }))).toBe(false);
    expect(prefersReducedMotion()).toBe(false);
  });
});

#!/usr/bin/env node
/**
 * SERS v8 QA Factory — Gate 2: Saudi Arabic, RTL/BiDi & UX Static Linter
 *
 * Scans `client/src` and `server` (excluding tests, node_modules, dist) for:
 *   - AR-TITLE-01   : Hardcoded deprecated school titles ("قائد مدرسة" / "قائدة مدرسة")
 *   - BRAND-COMP-01 : Fictional competitor names & leaked third-party/platform branding in UI/code
 *   - UX-DIALOG-01  : Raw browser dialogs (window.alert / window.confirm / window.prompt)
 *   - SEC-SECRET-01 : Hardcoded secret tokens / fixture credentials (e.g. SECRET_KIT_KEY)
 *   - UX-ANCHOR-01  : Dead `href="#"` anchors in React/JSX markup
 *   - A11Y-FILE-01  : `<input type="file">` missing `accept` attribute or accessible label
 *   - BIDI-03       : Glued Arabic `و` + Latin format/brand acronym (e.g. `وWord`, `وPDF`, `وQR`)
 *   - SEC-LS-01     : Raw `localStorage.{getItem,setItem,removeItem}` outside private-browser-storage
 *
 * Modes:
 *   - Default (baseline ratchet mode):
 *       Tracked pre-existing R7.5 debt (pinned by rule + file + maxCount) is reported transparently
 *       as `baselineDebt` so CI stays green while surfacing S2/S3/S4 debt with exact file:line counts.
 *       ANY new violation (untracked file OR count > maxCount) exits with code 1.
 *   - `--strict`:
 *       Ignores baseline debt allowances; ANY finding causes exit code 1.
 *   - `--no-baseline`:
 *       Disables the built-in repo baseline ledger (also auto-disabled when `--root` != repo root).
 *   - `--json`:
 *       Emits machine-readable JSON report to stdout.
 *   - `--root <path>`:
 *       Overrides the target project root directory (useful for fixture tests).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const RULES = {
  "AR-TITLE-01": {
    id: "AR-TITLE-01",
    category: "arabic-terminology",
    severity: "error",
    description:
      'Deprecated Saudi school title ("قائد مدرسة" / "قائدة مدرسة"); use "مدير المدرسة" / "مديرة المدرسة" via shared/arabic-grammar.ts.',
    defaultSprintTarget: "v8.0-S2",
  },
  "BRAND-COMP-01": {
    id: "BRAND-COMP-01",
    category: "brand-hygiene",
    severity: "error",
    description:
      "Fictional competitor name or leaked external competitor/platform branding in production code.",
    defaultSprintTarget: "v8.0-S2",
  },
  "UX-DIALOG-01": {
    id: "UX-DIALOG-01",
    category: "ux-dialog",
    severity: "error",
    description:
      "Raw browser dialog (window.alert/confirm/prompt) blocks UI and breaks RTL accessibility; use AlertDialog/Dialog.",
    defaultSprintTarget: "v8.0-S2",
  },
  "SEC-SECRET-01": {
    id: "SEC-SECRET-01",
    category: "security-secrets",
    severity: "error",
    description:
      "Hardcoded secret token or fixture key (e.g. SECRET_KIT_KEY, API key, private key) in production source.",
    defaultSprintTarget: "v8.0-S3",
  },
  "UX-ANCHOR-01": {
    id: "UX-ANCHOR-01",
    category: "ux-navigation",
    severity: "error",
    description:
      'Dead anchor `href="#"` found; use a real route or `<button type="button">`.',
    defaultSprintTarget: "v8.0-S2",
  },
  "A11Y-FILE-01": {
    id: "A11Y-FILE-01",
    category: "accessibility",
    severity: "error",
    description:
      '`<input type="file">` must declare `accept` and an accessible label (`aria-label`, `aria-labelledby`, `title`, linked `<label htmlFor>`, or enclosing `<label>`).',
    defaultSprintTarget: "v8.0-S2",
  },
  "BIDI-03": {
    id: "BIDI-03",
    category: "arabic-bidi",
    severity: "error",
    description:
      'Glued Arabic "و" + Latin acronym (e.g. "وWord", "وPDF", "وQR") renders inverted in RTL; separate with space or pure Arabic.',
    defaultSprintTarget: "v8.0-S2",
  },
  "SEC-LS-01": {
    id: "SEC-LS-01",
    category: "security-storage",
    severity: "error",
    description:
      "Direct `localStorage` access bypasses per-user encrypted private-browser-storage on shared Saudi school PCs.",
    defaultSprintTarget: "v8.0-S3",
  },
};

/**
 * Ratchet baseline debt ledger for known pre-existing R7.5 debt scheduled for Sprint S2/S3/S4.
 * Key format: `${ruleId}::${posixRelativePath}`
 *
 * Ratchet rule:
 *   - actualCount <= maxCount -> tracked as `baselineDebt` (warning in default mode, error in --strict).
 *   - actualCount >  maxCount -> excess findings become `newErrors` (fails CI even in default mode!).
 *   - Any violation in a file NOT listed here -> `newErrors` (fails CI immediately!).
 */
export const BASELINE_DEBT = {
  // --- AR-TITLE-01 (Deprecated "قائد مدرسة" title -> v8.0-S2 Arabic grammar pass) ---
  "AR-TITLE-01::client/src/pages/PortfolioBuilder.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Legacy placeholder "قائد مدرسة" scheduled for shared/arabic-grammar.ts rollout',
  },

  // --- BRAND-COMP-01 (Legacy Manus branding -> v8.0-S2 shell/Manus removal) ---
  "BRAND-COMP-01::client/src/components/ManusDialog.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S2",
    reason: "Legacy Manus login dialog scheduled for removal with Manus runtime strip in S2",
  },

  // --- SEC-SECRET-01 (Hardcoded fixture key -> v8.0-S3 support modules cleanup) ---
  "SEC-SECRET-01::client/src/pages/Modules/SupportModulesPage.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S3",
    reason: "Pre-existing SECRET_KIT_KEY_1448 default state stub tracked for removal in S3",
  },

  // --- UX-ANCHOR-01 (Dead href="#" anchors -> v8.0-S2 orphan showcase removal) ---
  "UX-ANCHOR-01::client/src/pages/ComponentShowcase.tsx": {
    maxCount: 3,
    sprintTarget: "v8.0-S2",
    reason: "Orphan ComponentShowcase page scheduled for removal in S2 7-workspace shell",
  },

  // --- A11Y-FILE-01 (Hidden file inputs missing aria-label -> v8.0-S2 a11y pass) ---
  "A11Y-FILE-01::client/src/components/admin/AdvancedTemplateBuilder.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Hidden background file input missing aria-label",
  },
  "A11Y-FILE-01::client/src/components/admin/TemplateCanvas.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Hidden canvas background file input missing aria-label",
  },
  "A11Y-FILE-01::client/src/components/admin/panels/ThemeDesignEditor.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Hidden smart upload file input missing aria-label",
  },
  "A11Y-FILE-01::client/src/components/evidence/EvidenceUploader.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Hidden evidence file input missing aria-label",
  },
  "A11Y-FILE-01::client/src/pages/PerformanceEvidence.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S2",
    reason: "Two hidden upload inputs missing aria-label",
  },
  "A11Y-FILE-01::client/src/pages/TemplateManager.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Hidden template file input missing aria-label",
  },

  // --- UX-DIALOG-01 (Raw browser confirm/alert -> v8.0-S2 AlertDialog migration) ---
  "UX-DIALOG-01::client/src/components/admin/AdvancedTemplateBuilder.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Legacy confirm() on canvas reset",
  },
  "UX-DIALOG-01::client/src/components/admin/panels/SectionsPanel.tsx": {
    maxCount: 5,
    sprintTarget: "v8.0-S2",
    reason: "Legacy admin delete confirm() dialogs",
  },
  "UX-DIALOG-01::client/src/components/admin/panels/ThemeDesignEditor.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S2",
    reason: "Legacy template delete confirm() dialogs",
  },
  "UX-DIALOG-01::client/src/pages/AccountHub.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Legacy vault migration window.confirm()",
  },
  "UX-DIALOG-01::client/src/pages/SelfEvaluationPage.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Unsaved changes window.confirm()",
  },
  "UX-DIALOG-01::client/src/pages/SharedPortfolio.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: "Legacy share-link alert() instead of toast",
  },

  // --- BIDI-03 (Glued Arabic و + Latin acronym -> v8.0-S2 BiDi pass) ---
  "BIDI-03::client/src/components/InstantReportLab.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in export description',
  },
  "BIDI-03::client/src/components/ReportPdfActions.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in report actions heading',
  },
  "BIDI-03::client/src/components/ReportShareActions.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in share actions help text',
  },
  "BIDI-03::client/src/lib/data.ts": {
    maxCount: 2,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وQR"/"وXLSX" in tool catalog descriptions',
  },
  "BIDI-03::client/src/pages/CertificateBuilder.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وQR" in certificate batch toast',
  },
  "BIDI-03::client/src/pages/EduToolsHubPage.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in image format option',
  },
  "BIDI-03::client/src/pages/GradeAnalysis.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وCSV" in privacy gate copy',
  },
  "BIDI-03::client/src/pages/Home.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord"/"وQR" in home quick cards',
  },
  "BIDI-03::client/src/pages/LoginPage.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in login feature highlight',
  },
  "BIDI-03::client/src/pages/OfficialFormsStudioPage.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in signature guidance copy',
  },
  "BIDI-03::client/src/pages/WorkReportEditor.tsx": {
    maxCount: 1,
    sprintTarget: "v8.0-S2",
    reason: 'Glued "وWord" in personal report banner',
  },

  // --- SEC-LS-01 (Unencrypted raw localStorage bypass -> v8.0-S3 Shared-PC privacy pass) ---
  "SEC-LS-01::client/src/components/DashboardLayout.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S3",
    reason: "Raw localStorage for sidebar width preference",
  },
  "SEC-LS-01::client/src/components/UpgradeOrderCustomerPanel.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for upgrade order cache",
  },
  "SEC-LS-01::client/src/components/admin/panels/useLocalSectionConfigs.ts": {
    maxCount: 2,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for admin section configs",
  },
  "SEC-LS-01::client/src/pages/Home.tsx": {
    maxCount: 3,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for home auth handoff draft",
  },
  "SEC-LS-01::client/src/pages/Modules/LeadershipOpsPage.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for supervision roster",
  },
  "SEC-LS-01::client/src/pages/OfficialFormsStudioPage.tsx": {
    maxCount: 2,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for official form drafts",
  },
  "SEC-LS-01::client/src/pages/SchoolExecutiveHubPage.tsx": {
    maxCount: 4,
    sprintTarget: "v8.0-S3",
    reason: "Raw window.localStorage for executive hub cache",
  },
};

const ALLOWLIST_COMMENT_RE =
  /(?:arabic-ux-allow|qa-allow|migration-allow|legacy-title-map|@deprecated-title-migration)/i;

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  "coverage",
  "qa-artifacts",
  ".vite",
]);

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

const TEST_FILE_RE = /\.(?:test|spec|integration)\.[cm]?[jt]sx?$/i;

const LOCALSTORAGE_ALLOWLIST_FILES = new Set([
  "client/src/lib/private-browser-storage.ts",
  "client/src/contexts/ThemeContext.tsx",
  "client/src/_core/hooks/useAuth.ts",
]);

const DEPRECATED_TITLE_RE = /قائدة?\s+مدرسة/g;

const FICTIONAL_OR_LEAKED_COMPETITOR_RE =
  /(?:\b(?:EduPro|SchoolMax|ClassMaster|SmartSchoolPro|CompetitorX|EduMax|EduTrackPro|MadrasatiPlus|NoorPlus)\b|منافس\s+وهمي|منصة\s+المنافس|شركة\s+منافسة|Login with Manus|Please login with Manus|\b(?:edu-forms\.com|moaed\.app|hayyi\.app|enjazkit\.com|fawrn\.store|appfawrn\.com|timetablenow\.com|shawahede\.com|tawthiqi\.com|ksa2030\.one)\b)/g;

const RAW_BROWSER_DIALOG_WINDOW_RE =
  /\b(?:window|globalThis)\s*\.\s*(alert|confirm|prompt)\s*\(/g;

const RAW_BROWSER_DIALOG_BARE_RE =
  /(?<![.\w$])(alert|confirm|prompt)\s*\(/g;

const HARDCODED_SECRET_PATTERNS = [
  { label: "SECRET_KIT_KEY", re: /\bSECRET_KIT_KEY(?:_[A-Z0-9]+)?\b/g },
  { label: "Stripe-like live/test key", re: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { label: "Google API key", re: /\bAIzaSy[A-Za-z0-9_-]{30,}\b/g },
  { label: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  {
    label: "Private key PEM block",
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g,
  },
];

const DEAD_HASH_ANCHOR_RE = /\bhref\s*=\s*(?:"#"|'#'|\{\s*"#"\s*\}|\{\s*'#'\s*\})/g;

const GLUED_WAW_LATIN_RE =
  /(?:^|[\s"'`({\[>،؛:–—-])(و(?:Word|PDF|DOCX|XLSX|PPTX|QR|CSV|HTML|PNG|SVG|Google|Microsoft|GitHub|Excel|PowerPoint))\b/g;

const RAW_LOCALSTORAGE_RE =
  /(?:\b(?:window|globalThis)\s*\.\s*)?\blocalStorage\s*\.\s*(getItem|setItem|removeItem)\s*\(/g;

function toPosix(relPath) {
  return relPath.split(path.sep).join("/");
}

function walkFiles(baseDir, rootDir, out = []) {
  if (!fs.existsSync(baseDir)) return out;
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(baseDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, rootDir, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) continue;
      if (TEST_FILE_RE.test(entry.name)) continue;
      out.push({
        fullPath,
        relPath: toPosix(path.relative(rootDir, fullPath)),
      });
    }
  }
  return out;
}

/**
 * Computes line-comment / block-comment line status and returns a map of line index (0-based)
 * to whether the entire line is inside a comment (or starts as a single-line comment).
 */
function buildLineMeta(lines) {
  let inBlock = false;
  return lines.map((raw) => {
    const trimmed = raw.trim();
    let isCommentOnly = false;
    if (inBlock) {
      isCommentOnly = true;
      if (trimmed.includes("*/")) {
        inBlock = false;
      }
    } else if (trimmed.startsWith("//") || trimmed.startsWith("{/*")) {
      isCommentOnly = true;
    } else if (trimmed.startsWith("/*")) {
      isCommentOnly = true;
      if (!trimmed.includes("*/")) {
        inBlock = true;
      }
    }
    return { raw, trimmed, isCommentOnly };
  });
}

function hasAllowlistComment(lines, lineIdx, ruleId) {
  const candidates = [lines[lineIdx] ?? ""];
  if (lineIdx > 0) candidates.push(lines[lineIdx - 1] ?? "");
  for (const text of candidates) {
    if (!ALLOWLIST_COMMENT_RE.test(text)) continue;
    // If specific ruleId is mentioned after colon, honor matching rule or wildcard
    const explicit = text.match(
      /(?:arabic-ux-allow|qa-allow)\s*:\s*([A-Z0-9_,-]+)/i,
    );
    if (!explicit) return true;
    const allowedRules = explicit[1]
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (allowedRules.includes("ALL") || allowedRules.includes(ruleId)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips inline comments and string literals ONLY for JS-call rules (like bare alert/confirm/prompt)
 * so we never match `// confirm(...)` or `"confirm(...)"`.
 */
function stripStringsAndLineComment(line) {
  let out = "";
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (!quote) {
      if (ch === "/" && next === "/") break;
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        out += " ";
        continue;
      }
      out += ch;
    } else {
      if (ch === "\\") {
        out += "  ";
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      out += " ";
    }
  }
  return out;
}

function getLineNumberAtOffset(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Parses all JSX `<input ...>` tags (including multi-line tags with arrow functions / braces)
 * and checks every `type="file"` input for `accept` and an accessible label.
 */
function scanFileInputs(source, lines, relPath, findings) {
  const inputStartRe = /<input(?=[\s/>])/g;
  let match;
  while ((match = inputStartRe.exec(source)) !== null) {
    const startIdx = match.index;
    const lineNum = getLineNumberAtOffset(source, startIdx);
    const lineIdx = lineNum - 1;
    if (hasAllowlistComment(lines, lineIdx, "A11Y-FILE-01")) continue;

    // Scan forward to matching tag end `>` while respecting quotes & balanced `{...}` JSX expressions
    let i = startIdx + 6;
    let braceDepth = 0;
    let quote = null;
    let endIdx = -1;
    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === "{") {
        braceDepth++;
        i++;
        continue;
      }
      if (ch === "}") {
        if (braceDepth > 0) braceDepth--;
        i++;
        continue;
      }
      if (ch === ">" && braceDepth === 0) {
        endIdx = i;
        break;
      }
      i++;
    }
    if (endIdx === -1) continue;

    const tagText = source.slice(startIdx, endIdx + 1);
    const isFileInput =
      /\btype\s*=\s*(?:"file"|'file'|\{\s*["']file["']\s*\})/i.test(tagText);
    if (!isFileInput) continue;

    const hasAccept = /\baccept\s*=\s*(?:"[^"]+"|'[^']+'|\{[^}]+\})/i.test(
      tagText,
    );

    // Check accessible labeling mechanisms:
    // 1. aria-label, aria-labelledby, or title directly on <input>
    let hasAccessibleLabel =
      /\b(?:aria-label|aria-labelledby|title)\s*=\s*(?:"[^"]+"|'[^']+'|\{[^}]+\})/i.test(
        tagText,
      );

    // 2. id="foo" or id={varName} linked to <label htmlFor="foo"> / htmlFor={varName} in the same file
    if (!hasAccessibleLabel) {
      const idLiteralMatch = tagText.match(/\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/);
      const idLiteralVal = idLiteralMatch
        ? idLiteralMatch[1] || idLiteralMatch[2]
        : null;
      if (idLiteralVal) {
        const escapedId = idLiteralVal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const labelForRe = new RegExp(
          `\\b(?:htmlFor|for)\\s*=\\s*(?:"${escapedId}"|'${escapedId}'|\\{\\s*["']${escapedId}["']\\s*\\})`,
        );
        if (labelForRe.test(source)) {
          hasAccessibleLabel = true;
        }
      }
    }

    if (!hasAccessibleLabel) {
      const idExprMatch = tagText.match(/\bid\s*=\s*\{\s*([A-Za-z_$][\w$.]*)\s*\}/);
      if (idExprMatch) {
        const escapedExpr = idExprMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const labelForExprRe = new RegExp(
          `\\b(?:htmlFor|for)\\s*=\\s*\\{\\s*${escapedExpr}\\s*\\}`,
        );
        if (labelForExprRe.test(source)) {
          hasAccessibleLabel = true;
        }
      }
    }

    // 3. Enclosed directly inside an open `<label ...> ... </label>` wrapper
    if (!hasAccessibleLabel) {
      const before = source.slice(Math.max(0, startIdx - 1200), startIdx);
      const labelTokens = [...before.matchAll(/<\/?label\b[^>]*>/gi)];
      let depth = 0;
      for (const tok of labelTokens) {
        const raw = tok[0];
        if (raw.startsWith("</")) {
          if (depth > 0) depth--;
        } else if (!raw.endsWith("/>")) {
          depth++;
        }
      }
      if (depth > 0) {
        hasAccessibleLabel = true;
      }
    }

    if (!hasAccept || !hasAccessibleLabel) {
      const missingParts = [];
      if (!hasAccept) missingParts.push("accept");
      if (!hasAccessibleLabel)
        missingParts.push(
          "accessible label (aria-label/aria-labelledby/title or linked <label>)",
        );
      findings.push({
        ruleId: "A11Y-FILE-01",
        severity: RULES["A11Y-FILE-01"].severity,
        file: relPath,
        line: lineNum,
        match: missingParts.join(" + "),
        message: `<input type="file"> is missing ${missingParts.join(" and ")}.`,
        snippet: (lines[lineIdx] ?? "").trim().slice(0, 140),
      });
    }
  }
}

const PRIVATE_STORAGE_ALIAS_RE =
  /import\s*\{[^}]*\bprivateLocalStorage\s+as\s+localStorage\b[^}]*\}\s*from\s*["'][^"']*private-browser-storage["']/;

function scanFile(fileInfo, findings) {
  const { fullPath, relPath } = fileInfo;
  const source = fs.readFileSync(fullPath, "utf8");
  const lines = source.split(/\r?\n/);
  const lineMeta = buildLineMeta(lines);
  const isClient = relPath.startsWith("client/src/");
  const isServerRendererOrExporter =
    relPath.startsWith("server/") &&
    /(?:renderer|exporter|certificate|report|portfolio|docx|pdf|xlsx|pptx)/i.test(
      relPath,
    );
  const isJsxLike = /\.(?:tsx|jsx)$/i.test(relPath);
  const hasPrivateStorageAlias =
    isClient && PRIVATE_STORAGE_ALIAS_RE.test(source);

  for (let i = 0; i < lines.length; i++) {
    const { raw, isCommentOnly } = lineMeta[i];
    const lineNum = i + 1;

    // 1. AR-TITLE-01: Deprecated school title ("قائد مدرسة" / "قائدة مدرسة")
    if (!isCommentOnly && !hasAllowlistComment(lines, i, "AR-TITLE-01")) {
      DEPRECATED_TITLE_RE.lastIndex = 0;
      let m;
      while ((m = DEPRECATED_TITLE_RE.exec(raw)) !== null) {
        findings.push({
          ruleId: "AR-TITLE-01",
          severity: RULES["AR-TITLE-01"].severity,
          file: relPath,
          line: lineNum,
          match: m[0],
          message: `Deprecated title "${m[0]}" found; replace with "مدير المدرسة" / "مديرة المدرسة" via shared/arabic-grammar.ts.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
    }

    // 2. BRAND-COMP-01: Fictional competitor names & leaked platform branding
    if (!isCommentOnly && !hasAllowlistComment(lines, i, "BRAND-COMP-01")) {
      FICTIONAL_OR_LEAKED_COMPETITOR_RE.lastIndex = 0;
      let m;
      while ((m = FICTIONAL_OR_LEAKED_COMPETITOR_RE.exec(raw)) !== null) {
        findings.push({
          ruleId: "BRAND-COMP-01",
          severity: RULES["BRAND-COMP-01"].severity,
          file: relPath,
          line: lineNum,
          match: m[0],
          message: `Forbidden competitor/platform brand "${m[0]}" found in production code.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
    }

    // 3. UX-DIALOG-01: Raw window.alert / window.confirm / window.prompt in production client pages
    if (isClient && !isCommentOnly && !hasAllowlistComment(lines, i, "UX-DIALOG-01")) {
      const codeOnly = stripStringsAndLineComment(raw);
      RAW_BROWSER_DIALOG_WINDOW_RE.lastIndex = 0;
      let matchedWindow = false;
      let m;
      while ((m = RAW_BROWSER_DIALOG_WINDOW_RE.exec(codeOnly)) !== null) {
        matchedWindow = true;
        findings.push({
          ruleId: "UX-DIALOG-01",
          severity: RULES["UX-DIALOG-01"].severity,
          file: relPath,
          line: lineNum,
          match: m[0].trim(),
          message: `Raw browser dialog "${m[0].trim()}" found in production UI; replace with accessible AlertDialog.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
      if (!matchedWindow) {
        RAW_BROWSER_DIALOG_BARE_RE.lastIndex = 0;
        while ((m = RAW_BROWSER_DIALOG_BARE_RE.exec(codeOnly)) !== null) {
          // Ignore function/method declarations such as `function confirm(...)`
          const prefix = codeOnly.slice(0, m.index).trimEnd();
          if (/(?:function|async|get|set)$/.test(prefix)) continue;
          findings.push({
            ruleId: "UX-DIALOG-01",
            severity: RULES["UX-DIALOG-01"].severity,
            file: relPath,
            line: lineNum,
            match: m[0].trim(),
            message: `Raw browser dialog "${m[0].trim()}" found in production UI; replace with accessible AlertDialog.`,
            snippet: raw.trim().slice(0, 140),
          });
        }
      }
    }

    // 4. SEC-SECRET-01: Hardcoded secret tokens / fixture credentials
    if (!isCommentOnly && !hasAllowlistComment(lines, i, "SEC-SECRET-01")) {
      for (const pat of HARDCODED_SECRET_PATTERNS) {
        pat.re.lastIndex = 0;
        let m;
        while ((m = pat.re.exec(raw)) !== null) {
          findings.push({
            ruleId: "SEC-SECRET-01",
            severity: RULES["SEC-SECRET-01"].severity,
            file: relPath,
            line: lineNum,
            match: m[0].slice(0, 32),
            message: `Hardcoded secret or fixture key (${pat.label}) found in production source.`,
            snippet: raw.trim().slice(0, 140),
          });
        }
      }
    }

    // 5. UX-ANCHOR-01: Dead href="#" anchors in client JSX
    if (isClient && isJsxLike && !isCommentOnly && !hasAllowlistComment(lines, i, "UX-ANCHOR-01")) {
      DEAD_HASH_ANCHOR_RE.lastIndex = 0;
      let m;
      while ((m = DEAD_HASH_ANCHOR_RE.exec(raw)) !== null) {
        findings.push({
          ruleId: "UX-ANCHOR-01",
          severity: RULES["UX-ANCHOR-01"].severity,
          file: relPath,
          line: lineNum,
          match: m[0],
          message: `Dead anchor "${m[0]}" found; use a real route or <button type="button">.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
    }

    // 6. BIDI-03: Glued Arabic `و` + Latin acronym in client UI or server renderers/exporters
    if (
      (isClient || isServerRendererOrExporter) &&
      !isCommentOnly &&
      !hasAllowlistComment(lines, i, "BIDI-03")
    ) {
      GLUED_WAW_LATIN_RE.lastIndex = 0;
      let m;
      while ((m = GLUED_WAW_LATIN_RE.exec(raw)) !== null) {
        findings.push({
          ruleId: "BIDI-03",
          severity: RULES["BIDI-03"].severity,
          file: relPath,
          line: lineNum,
          match: m[1],
          message: `Glued Arabic/Latin token "${m[1]}" flips visually in RTL; separate with space or pure Arabic.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
    }

    // 7. SEC-LS-01: Raw localStorage access in client/src outside allowlisted storage helpers
    if (
      isClient &&
      !LOCALSTORAGE_ALLOWLIST_FILES.has(relPath) &&
      !isCommentOnly &&
      !hasAllowlistComment(lines, i, "SEC-LS-01")
    ) {
      const codeOnly = stripStringsAndLineComment(raw);
      RAW_LOCALSTORAGE_RE.lastIndex = 0;
      let m;
      while ((m = RAW_LOCALSTORAGE_RE.exec(codeOnly)) !== null) {
        const matchedCall = m[0].trim();
        const isExplicitWindowBypass = /\b(?:window|globalThis)\s*\.\s*localStorage/.test(
          matchedCall,
        );
        // If file aliases `privateLocalStorage as localStorage`, bare `localStorage.*` is encrypted
        if (hasPrivateStorageAlias && !isExplicitWindowBypass) continue;
        findings.push({
          ruleId: "SEC-LS-01",
          severity: RULES["SEC-LS-01"].severity,
          file: relPath,
          line: lineNum,
          match: matchedCall,
          message: `Direct "${matchedCall}" bypasses per-user encrypted private-browser-storage.`,
          snippet: raw.trim().slice(0, 140),
        });
      }
    }
  }

  // 8. A11Y-FILE-01: `<input type="file">` missing accept or accessible label
  if (isClient && isJsxLike && source.includes("<input")) {
    scanFileInputs(source, lines, relPath, findings);
  }
}

/**
 * Classifies findings into `newErrors` vs `baselineDebt` using the ratchet ledger.
 */
function classifyFindings(findings, { strict, useBaseline, baselineLedger }) {
  const newErrors = [];
  const baselineDebt = [];
  const countsByKey = new Map();

  for (const f of findings) {
    const key = `${f.ruleId}::${f.file}`;
    const seen = (countsByKey.get(key) ?? 0) + 1;
    countsByKey.set(key, seen);

    const baselineEntry =
      !strict && useBaseline ? baselineLedger[key] : undefined;

    if (baselineEntry && seen <= baselineEntry.maxCount) {
      baselineDebt.push({
        ...f,
        status: "baseline_debt",
        sprintTarget:
          baselineEntry.sprintTarget ??
          RULES[f.ruleId]?.defaultSprintTarget ??
          "v8.0-S2",
        baselineReason: baselineEntry.reason,
      });
    } else {
      newErrors.push({
        ...f,
        status: baselineEntry ? "baseline_regression" : "error",
      });
    }
  }

  // Identify baseline entries that have already been reduced or fully cleared
  const paidDownDebt = [];
  if (useBaseline) {
    for (const [key, entry] of Object.entries(baselineLedger)) {
      const actual = countsByKey.get(key) ?? 0;
      if (actual < entry.maxCount) {
        const [ruleId, file] = key.split("::");
        paidDownDebt.push({
          ruleId,
          file,
          recordedMaxCount: entry.maxCount,
          actualCount: actual,
          sprintTarget: entry.sprintTarget,
        });
      }
    }
  }

  return { newErrors, baselineDebt, paidDownDebt };
}

function summarizeByRule(items) {
  const map = {};
  for (const item of items) {
    map[item.ruleId] = (map[item.ruleId] ?? 0) + 1;
  }
  return map;
}

export function runArabicUxLint(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? REPO_ROOT);
  const strict = Boolean(options.strict);
  const isDefaultRepo = path.resolve(rootDir) === path.resolve(REPO_ROOT);
  const useBaseline =
    options.useBaseline !== undefined ? Boolean(options.useBaseline) : isDefaultRepo;
  const baselineLedger = options.baselineLedger ?? BASELINE_DEBT;
  const scanDirs = options.scanDirs ?? ["client/src", "server"];

  const files = [];
  for (const dir of scanDirs) {
    walkFiles(path.join(rootDir, dir), rootDir, files);
  }

  const allFindings = [];
  for (const fileInfo of files) {
    scanFile(fileInfo, allFindings);
  }

  // Deterministic ordering by file, line, ruleId
  allFindings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.ruleId.localeCompare(b.ruleId),
  );

  const { newErrors, baselineDebt, paidDownDebt } = classifyFindings(
    allFindings,
    { strict, useBaseline, baselineLedger },
  );

  const ok = newErrors.length === 0;

  return {
    tool: "check-arabic-ux-lint",
    ok,
    mode: strict ? "strict" : useBaseline ? "baseline" : "no-baseline",
    rootDir,
    filesScanned: files.length,
    summary: {
      totalFindings: allFindings.length,
      newErrors: newErrors.length,
      baselineDebt: baselineDebt.length,
      paidDownDebtEntries: paidDownDebt.length,
      byRuleTotal: summarizeByRule(allFindings),
      byRuleNewErrors: summarizeByRule(newErrors),
      byRuleBaselineDebt: summarizeByRule(baselineDebt),
    },
    newErrors,
    baselineDebt,
    paidDownDebt,
  };
}

export function formatHumanReport(report) {
  const lines = [];
  lines.push(
    `[SERS QA: arabic-ux-lint] mode=${report.mode} | files=${report.filesScanned} | newErrors=${report.summary.newErrors} | baselineDebt=${report.summary.baselineDebt} | total=${report.summary.totalFindings}`,
  );

  if (report.newErrors.length > 0) {
    lines.push("");
    lines.push(`Blocking Errors (${report.newErrors.length}):`);
    for (const err of report.newErrors) {
      lines.push(
        `  [ERROR] ${err.file}:${err.line} [${err.ruleId}] ${err.message}`,
      );
    }
  }

  if (report.baselineDebt.length > 0) {
    lines.push("");
    lines.push(
      `Tracked Sprint S2/S3/S4 Baseline Debt (${report.baselineDebt.length} warnings; run with --strict to fail on debt):`,
    );
    const byRule = Object.entries(report.summary.byRuleBaselineDebt)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([rule, count]) => `${rule}=${count}`)
      .join(", ");
    lines.push(`  Breakdown: ${byRule}`);
    for (const item of report.baselineDebt) {
      lines.push(
        `  [DEBT:${item.sprintTarget}] ${item.file}:${item.line} [${item.ruleId}] ${item.message}`,
      );
    }
  }

  if (report.paidDownDebt.length > 0) {
    lines.push("");
    lines.push(
      `Paid-Down Baseline Entries (${report.paidDownDebt.length} — tighten BASELINE_DEBT):`,
    );
    for (const item of report.paidDownDebt) {
      lines.push(
        `  [IMPROVED] ${item.file} [${item.ruleId}] ${item.recordedMaxCount} -> ${item.actualCount}`,
      );
    }
  }

  lines.push("");
  lines.push(
    report.ok
      ? "PASS: 0 new Arabic/UX lint errors."
      : `FAIL: ${report.summary.newErrors} Arabic/UX lint error(s) detected.`,
  );
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const opts = { json: false, strict: false, rootDir: undefined, useBaseline: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--no-baseline") opts.useBaseline = false;
    else if (arg === "--root" && argv[i + 1]) {
      opts.rootDir = argv[++i];
    } else if (arg.startsWith("--root=")) {
      opts.rootDir = arg.slice("--root=".length);
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const cli = parseCliArgs(process.argv.slice(2));
  const report = runArabicUxLint(cli);
  if (cli.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(report)}\n`);
  }
  process.exit(report.ok ? 0 : 1);
}

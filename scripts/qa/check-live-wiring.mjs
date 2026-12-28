#!/usr/bin/env node
/**
 * SERS v8 QA Factory — Gate 1A: Anti-Unwired-Code Static Reachability Guard
 *
 * Performs a deterministic BFS reachability traversal over runtime imports/re-exports
 * starting from live server entrypoints (`server/_core/index.ts`, `server/routers.ts`,
 * `server/root-router.ts`) and verifies that every non-test server module under `server/`
 * (excluding `server/_core/*`) is genuinely reachable at runtime.
 *
 * Modes:
 *   - Default mode:
 *       Flags any genuinely orphaned/unwired module as a blocking error (exit code 1),
 *       while honoring the explicit documented `SCHEDULED_FOR_FUTURE_SPRINT` allowlist
 *       for known R7.5 items scheduled for S2/S3 wiring/cleanup.
 *   - `--strict`:
 *       Ignores `SCHEDULED_FOR_FUTURE_SPRINT` — ANY unwired module exits with code 1.
 *   - `--no-allowlist`:
 *       Disables the built-in repo allowlist (auto-disabled when `--root` != repo root).
 *   - `--json`:
 *       Emits clean machine-readable JSON output.
 *   - `--root <path>`:
 *       Overrides target project root directory (for isolated fixture testing).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const DEFAULT_ENTRYPOINTS = [
  "server/_core/index.ts",
  "server/routers.ts",
  "server/root-router.ts",
];

/**
 * Explicit allowlist of known pre-existing R7.5 unwired server modules scheduled for
 * wiring or cleanup in upcoming sprints. Once a module is wired or removed, delete its
 * entry here (the guard explicitly reports stale entries!).
 */
export const SCHEDULED_FOR_FUTURE_SPRINT = {
  "server/certificate-lifecycle.ts": {
    sprintTarget: "v8.0-S2",
    action: "wire",
    reason:
      "Known R7.5 certificate verification/revocation lifecycle engine; must be wired into certificate issuance/verification routes in S2/S3 and removed from this allowlist.",
  },
  "server/resilience-checkpoint.ts": {
    sprintTarget: "v8.0-S2",
    action: "wire",
    reason:
      "Known R7.5 K06 crash-safe checkpoint module; scheduled for runtime wiring into batch export/job flows in S2 and removal from this allowlist.",
  },
  "server/utils/crypto.ts": {
    sprintTarget: "v8.0-S2",
    action: "consolidate-or-remove",
    reason:
      "Known R7.5 legacy PBKDF2 helper superseded by scrypt in auth-standalone.ts; scheduled for consolidation/removal in S2.",
  },
  "server/index.ts": {
    sprintTarget: "v8.0-S2",
    action: "remove",
    reason:
      "Known legacy template static Express entrypoint superseded by server/_core/index.ts; scheduled for removal in S2.",
  },
};

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "coverage"]);
const EXCLUDED_SERVER_FILES_RE =
  /(?:\.(?:test|spec|integration)\.ts$|\.d\.ts$)/i;

function toPosix(relPath) {
  return relPath.split(path.sep).join("/");
}

/**
 * Strips single-line and multi-line comments while preserving string literals
 * so commented-out imports never falsely satisfy reachability.
 */
function stripTsComments(source) {
  let out = "";
  let i = 0;
  const len = source.length;
  let quote = null;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < len) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && source[i] !== "\n") i++;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

/**
 * Determines whether a named import/export clause `{ ... }` imports exclusively TypeScript types.
 */
function isAllInlineTypeSpecifiers(clause) {
  const trimmed = clause.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return true;
  const parts = inner
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((p) => /^type\s+/.test(p));
}

/**
 * Extracts relative runtime & type-only module specifiers from TypeScript source.
 */
export function extractRelativeImports(source) {
  const clean = stripTsComments(source);
  const runtimeSpecifiers = [];
  const typeOnlySpecifiers = [];

  // 1. Static `import ... from "./..."` and `export ... from "./..."`
  const fromRe =
    /(?:^|[;\n])\s*(import|export)\s+(type\s+)?([\s\S]*?)\s+from\s+["'](\.[^"']+)["']/g;
  let m;
  while ((m = fromRe.exec(clean)) !== null) {
    const isWholeType = Boolean(m[2]);
    const clause = m[3] ?? "";
    const spec = m[4];
    if (isWholeType || isAllInlineTypeSpecifiers(clause)) {
      typeOnlySpecifiers.push(spec);
    } else {
      runtimeSpecifiers.push(spec);
    }
  }

  // 2. Side-effect `import "./..."`
  const sideEffectRe = /(?:^|[;\n])\s*import\s+["'](\.[^"']+)["']/g;
  while ((m = sideEffectRe.exec(clean)) !== null) {
    runtimeSpecifiers.push(m[1]);
  }

  // 3. Dynamic `import("./...")` and `require("./...")`
  const dynamicRe = /\b(?:import|require)\s*\(\s*["'](\.[^"']+)["']\s*\)/g;
  while ((m = dynamicRe.exec(clean)) !== null) {
    runtimeSpecifiers.push(m[1]);
  }

  return {
    runtimeSpecifiers: [...new Set(runtimeSpecifiers)],
    typeOnlySpecifiers: [...new Set(typeOnlySpecifiers)],
  };
}

function resolveRelativeModule(rootDir, fromRelPath, specifier) {
  const fromAbs = path.join(rootDir, fromRelPath);
  const baseAbs = path.resolve(path.dirname(fromAbs), specifier);
  const tsFromJs = /\.(?:m?js|cjs)$/i.test(baseAbs)
    ? baseAbs.replace(/\.(?:m?js|cjs)$/i, ".ts")
    : null;
  const tsxFromJs = /\.(?:m?js|cjs)$/i.test(baseAbs)
    ? baseAbs.replace(/\.(?:m?js|cjs)$/i, ".tsx")
    : null;

  const candidates = [
    baseAbs,
    `${baseAbs}.ts`,
    `${baseAbs}.tsx`,
    `${baseAbs}.mts`,
    `${baseAbs}.mjs`,
    `${baseAbs}.js`,
    path.join(baseAbs, "index.ts"),
    path.join(baseAbs, "index.tsx"),
    path.join(baseAbs, "index.mjs"),
    path.join(baseAbs, "index.js"),
    ...(tsFromJs ? [tsFromJs] : []),
    ...(tsxFromJs ? [tsxFromJs] : []),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const rel = toPosix(path.relative(rootDir, candidate));
      if (!rel.startsWith("..")) return rel;
    }
  }
  return null;
}

function walkServerTsFiles(serverDir, rootDir, out = []) {
  if (!fs.existsSync(serverDir)) return out;
  const entries = fs.readdirSync(serverDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(serverDir, entry.name);
    if (entry.isDirectory()) {
      walkServerTsFiles(fullPath, rootDir, out);
    } else if (entry.isFile()) {
      if (!entry.name.endsWith(".ts")) continue;
      if (EXCLUDED_SERVER_FILES_RE.test(entry.name)) continue;
      out.push(toPosix(path.relative(rootDir, fullPath)));
    }
  }
  return out;
}

export function runLiveWiringCheck(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? REPO_ROOT);
  const strict = Boolean(options.strict);
  const isDefaultRepo = path.resolve(rootDir) === path.resolve(REPO_ROOT);
  const useAllowlist =
    options.useAllowlist !== undefined
      ? Boolean(options.useAllowlist)
      : isDefaultRepo;
  const allowlist = options.allowlist ?? SCHEDULED_FOR_FUTURE_SPRINT;
  const configuredEntrypoints = options.entrypoints ?? DEFAULT_ENTRYPOINTS;

  const serverDir = path.join(rootDir, "server");
  const allServerFiles = walkServerTsFiles(serverDir, rootDir);
  const targetModules = allServerFiles.filter(
    (rel) => !rel.startsWith("server/_core/"),
  );

  const activeEntrypoints = configuredEntrypoints.filter((rel) =>
    fs.existsSync(path.join(rootDir, rel)),
  );

  if (activeEntrypoints.length === 0) {
    return {
      tool: "check-live-wiring",
      ok: false,
      mode: strict ? "strict" : useAllowlist ? "allowlist" : "no-allowlist",
      rootDir,
      entrypoints: [],
      error: `No live server entrypoints found (expected at least one of: ${configuredEntrypoints.join(", ")}).`,
      summary: {
        totalServerModules: targetModules.length,
        reachableCount: 0,
        orphanedCount: targetModules.length,
        scheduledFutureCount: 0,
        staleAllowlistCount: 0,
      },
      reachable: [],
      orphaned: targetModules.map((file) => ({
        file,
        reason: "No live server entrypoint found for BFS traversal.",
      })),
      scheduledForFutureSprint: [],
      staleAllowlist: [],
    };
  }

  // BFS reachability traversal over runtime edges from all active entrypoints
  const visited = new Set();
  const importedBy = new Map(); // target -> Set<importer>
  const typeOnlyImporters = new Map(); // target -> Set<importer>
  const queue = [...activeEntrypoints];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    const absPath = path.join(rootDir, current);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) continue;

    visited.add(current);
    const source = fs.readFileSync(absPath, "utf8");
    const { runtimeSpecifiers, typeOnlySpecifiers } =
      extractRelativeImports(source);

    for (const spec of runtimeSpecifiers) {
      const resolved = resolveRelativeModule(rootDir, current, spec);
      if (!resolved) continue;
      if (!importedBy.has(resolved)) importedBy.set(resolved, new Set());
      importedBy.get(resolved).add(current);
      if (!visited.has(resolved)) {
        queue.push(resolved);
      }
    }

    for (const spec of typeOnlySpecifiers) {
      const resolved = resolveRelativeModule(rootDir, current, spec);
      if (!resolved) continue;
      if (!typeOnlyImporters.has(resolved)) {
        typeOnlyImporters.set(resolved, new Set());
      }
      typeOnlyImporters.get(resolved).add(current);
    }
  }

  const reachable = [];
  const orphaned = [];
  const scheduledForFutureSprint = [];

  for (const mod of targetModules) {
    if (visited.has(mod)) {
      reachable.push({
        file: mod,
        importers: [...(importedBy.get(mod) ?? [])].sort(),
        isEntrypoint: activeEntrypoints.includes(mod),
      });
      continue;
    }

    const futureEntry = !strict && useAllowlist ? allowlist[mod] : undefined;
    const typeImporters = [...(typeOnlyImporters.get(mod) ?? [])].sort();

    if (futureEntry) {
      scheduledForFutureSprint.push({
        file: mod,
        sprintTarget: futureEntry.sprintTarget,
        action: futureEntry.action,
        reason: futureEntry.reason,
        typeOnlyImporters: typeImporters,
      });
    } else {
      orphaned.push({
        file: mod,
        reason:
          typeImporters.length > 0
            ? `Unwired at runtime (only imported via type-only imports from: ${typeImporters.join(", ")}).`
            : "0 runtime importers reachable from server entrypoints (server/_core/index.ts, server/routers.ts).",
        typeOnlyImporters: typeImporters,
      });
    }
  }

  // Detect stale allowlist entries (already wired or deleted!)
  const staleAllowlist = [];
  if (useAllowlist) {
    const targetSet = new Set(targetModules);
    for (const [mod, entry] of Object.entries(allowlist)) {
      if (visited.has(mod)) {
        staleAllowlist.push({
          file: mod,
          status: "now_wired",
          sprintTarget: entry.sprintTarget,
          message: `Module "${mod}" is now reachable at runtime — remove it from SCHEDULED_FOR_FUTURE_SPRINT!`,
        });
      } else if (!targetSet.has(mod)) {
        staleAllowlist.push({
          file: mod,
          status: "file_removed",
          sprintTarget: entry.sprintTarget,
          message: `Module "${mod}" no longer exists — remove it from SCHEDULED_FOR_FUTURE_SPRINT!`,
        });
      }
    }
  }

  const ok = orphaned.length === 0;

  return {
    tool: "check-live-wiring",
    ok,
    mode: strict ? "strict" : useAllowlist ? "allowlist" : "no-allowlist",
    rootDir,
    entrypoints: activeEntrypoints,
    summary: {
      totalServerModules: targetModules.length,
      reachableCount: reachable.length,
      orphanedCount: orphaned.length,
      scheduledFutureCount: scheduledForFutureSprint.length,
      staleAllowlistCount: staleAllowlist.length,
    },
    reachable,
    orphaned,
    scheduledForFutureSprint,
    staleAllowlist,
  };
}

export function formatLiveWiringReport(report) {
  const lines = [];
  lines.push(
    `[SERS QA: live-wiring] mode=${report.mode} | entrypoints=${report.entrypoints.join(", ") || "none"} | modules=${report.summary.totalServerModules} | reachable=${report.summary.reachableCount} | orphaned=${report.summary.orphanedCount} | scheduledFuture=${report.summary.scheduledFutureCount}`,
  );

  if (report.error) {
    lines.push(`  [ERROR] ${report.error}`);
  }

  if (report.orphaned.length > 0) {
    lines.push("");
    lines.push(`Orphaned / Unwired Server Modules (${report.orphaned.length}):`);
    for (const item of report.orphaned) {
      lines.push(`  [ORPHAN] ${item.file} — ${item.reason}`);
    }
  }

  if (report.scheduledForFutureSprint.length > 0) {
    lines.push("");
    lines.push(
      `Allowlisted R7.5 Modules Scheduled For Future Sprint (${report.scheduledForFutureSprint.length}; run with --strict to enforce 0 unwired):`,
    );
    for (const item of report.scheduledForFutureSprint) {
      lines.push(
        `  [SCHEDULED:${item.sprintTarget}:${item.action}] ${item.file} — ${item.reason}`,
      );
    }
  }

  if (report.staleAllowlist.length > 0) {
    lines.push("");
    lines.push(
      `Stale Allowlist Entries (${report.staleAllowlist.length} — clean up SCHEDULED_FOR_FUTURE_SPRINT):`,
    );
    for (const item of report.staleAllowlist) {
      lines.push(`  [STALE:${item.status}] ${item.message}`);
    }
  }

  lines.push("");
  lines.push(
    report.ok
      ? `PASS: 0 unexpected unwired server modules (${report.summary.reachableCount}/${report.summary.totalServerModules} live-wired).`
      : `FAIL: ${report.summary.orphanedCount} unwired/orphaned server module(s) detected.`,
  );
  return lines.join("\n");
}

function parseCliArgs(argv) {
  const opts = {
    json: false,
    strict: false,
    rootDir: undefined,
    useAllowlist: undefined,
    entrypoints: undefined,
  };
  const customEntries = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") opts.json = true;
    else if (arg === "--strict") opts.strict = true;
    else if (arg === "--no-allowlist") opts.useAllowlist = false;
    else if (arg === "--root" && argv[i + 1]) {
      opts.rootDir = argv[++i];
    } else if (arg.startsWith("--root=")) {
      opts.rootDir = arg.slice("--root=".length);
    } else if (arg === "--entry" && argv[i + 1]) {
      customEntries.push(argv[++i]);
    } else if (arg.startsWith("--entry=")) {
      customEntries.push(arg.slice("--entry=".length));
    }
  }
  if (customEntries.length > 0) {
    opts.entrypoints = customEntries;
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const cli = parseCliArgs(process.argv.slice(2));
  const report = runLiveWiringCheck(cli);
  if (cli.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatLiveWiringReport(report)}\n`);
  }
  process.exit(report.ok ? 0 : 1);
}

#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKTREE_ROOT = path.resolve(__dirname, "..");
const E2E_DIR = path.join(WORKTREE_ROOT, "tests", "e2e-opaque");

const TIER_EXPECTED = {
  1: 90,
  2: 92,
  3: 20,
  4: 10,
};

const MATURITY_GROUPS = [
  "BASELINE_3D6177C",
  "TARGET_M5a",
  "TARGET_M5b",
  "TARGET_M6",
  "TARGET_M7a",
  "TARGET_M7b",
  "TARGET_M8",
  "TARGET_M9",
];

const MATURITY_EXPECTED = {
  BASELINE_3D6177C: 52,
  TARGET_M5a: 25,
  TARGET_M5b: 30,
  TARGET_M6: 32,
  TARGET_M7a: 29,
  TARGET_M7b: 21,
  TARGET_M8: 13,
  TARGET_M9: 10,
};

const STATUSES = ["PASS", "FAIL", "PENDING_TARGET_CONTRACT", "ENV_GATED_WINDOWS_POSIX"];

function printHelp() {
  console.log(`SERS Opaque-Box E2E Runner (E2E-Track)

Usage:
  node scripts/run-e2e-opaque.mjs [options]

Options:
  --tier=all|1,2,3,4          "all" or comma-separated tiers to run (default: 1,2,3,4)
  --mode=baseline|contracts|all
                              Filter cases by maturity group (default: all)
  --server=auto|local|mysql   Server mode (default: auto)
  --concurrency=<n>           Max tier files to run concurrently (default: 1, sequential)
  --strict-targets            Fail if any PENDING_TARGET_CONTRACT remains
  --validate-catalog          Verify the 212-case registry metadata and exit
  --report-dir=<dir>          Output directory for e2e-report.json & e2e-report.md
                              (default: OS temp dir, never inside git tree)
  -h, --help                  Show this help message and exit
`);
}

function parseConcurrency(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Invalid --concurrency value "${raw}". Expected a positive integer >= 1.`);
  }
  return n;
}

function parseArgs(argv) {
  const opts = {
    help: false,
    validateCatalog: false,
    tiers: [1, 2, 3, 4],
    mode: "all",
    server: "auto",
    concurrency: 1,
    strictTargets: false,
    reportDir: path.join(os.tmpdir(), "sers-e2e-opaque-reports"),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--validate-catalog") {
      opts.validateCatalog = true;
      continue;
    }
    if (arg === "--strict-targets") {
      opts.strictTargets = true;
      continue;
    }
    if (arg.startsWith("--tier=")) {
      opts.tiers = parseTiers(arg.slice("--tier=".length));
      continue;
    }
    if (arg === "--tier" && argv[i + 1]) {
      opts.tiers = parseTiers(argv[++i]);
      continue;
    }
    if (arg.startsWith("--mode=")) {
      opts.mode = validateChoice(arg.slice("--mode=".length), ["baseline", "contracts", "all"], "--mode");
      continue;
    }
    if (arg === "--mode" && argv[i + 1]) {
      opts.mode = validateChoice(argv[++i], ["baseline", "contracts", "all"], "--mode");
      continue;
    }
    if (arg.startsWith("--server=")) {
      opts.server = validateChoice(arg.slice("--server=".length), ["auto", "local", "mysql"], "--server");
      continue;
    }
    if (arg === "--server" && argv[i + 1]) {
      opts.server = validateChoice(argv[++i], ["auto", "local", "mysql"], "--server");
      continue;
    }
    if (arg.startsWith("--concurrency=")) {
      opts.concurrency = parseConcurrency(arg.slice("--concurrency=".length));
      continue;
    }
    if (arg === "--concurrency" && argv[i + 1]) {
      opts.concurrency = parseConcurrency(argv[++i]);
      continue;
    }
    if (arg.startsWith("--report-dir=")) {
      const val = arg.slice("--report-dir=".length).trim();
      if (!val) throw new Error("--report-dir requires a non-empty directory path");
      opts.reportDir = path.resolve(val);
      continue;
    }
    if (arg === "--report-dir" && argv[i + 1]) {
      const val = argv[++i].trim();
      if (!val) throw new Error("--report-dir requires a non-empty directory path");
      opts.reportDir = path.resolve(val);
      continue;
    }
    throw new Error(`Unknown CLI argument: ${arg}`);
  }

  return opts;
}

function parseTiers(raw) {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "all") {
    return [1, 2, 3, 4];
  }
  const tokens = trimmed.split(",").map(s => s.trim()).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error(`Invalid --tier value "${raw}". Expected "all" or comma-separated integers in 1..4.`);
  }
  const parts = tokens.map(token => {
    const n = Number(token);
    if (!Number.isInteger(n) || n < 1 || n > 4) {
      throw new Error(`Invalid --tier token "${token}" in "${raw}". Expected "all" or integers in 1..4.`);
    }
    return n;
  });
  return Array.from(new Set(parts)).sort((a, b) => a - b);
}

function validateChoice(val, allowed, flag) {
  if (!allowed.includes(val)) {
    throw new Error(`Invalid ${flag} value "${val}". Allowed: ${allowed.join(", ")}`);
  }
  return val;
}

function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok, reason) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, reason });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true, "connected"));
    socket.once("timeout", () => finish(false, "ETIMEDOUT"));
    socket.once("error", err => finish(false, err?.code || err?.message || "error"));
  });
}

function resolveDisposableMysqlPort(env = process.env) {
  const raw = env.SERS_MYSQL_PORT?.trim();
  if (!raw) return 3307;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid SERS_MYSQL_PORT "${env.SERS_MYSQL_PORT}": expected integer port 1..65535`);
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid SERS_MYSQL_PORT "${env.SERS_MYSQL_PORT}": expected integer port 1..65535`);
  }
  return port;
}

function disposableLocalDatabaseUrlForPort(port) {
  const url = new URL("mysql://root:sers-loopback-test-only@127.0.0.1/sers_test");
  url.port = String(port);
  return url.toString();
}

function hasDisposableMysqlEnv(env) {
  const port = resolveDisposableMysqlPort(env);
  const ci = env.GITHUB_ACTIONS === "true" && env.DATABASE_URL === "mysql://root:root@127.0.0.1:3306/sers_test";
  const local =
    !ci &&
    env.SERS_DISPOSABLE_LOCAL_MYSQL === "1" &&
    env.DATABASE_URL === disposableLocalDatabaseUrlForPort(port);
  return env.SERS_INTEGRATION === "1" && (ci || local);
}

export async function resolveServerMode(requested) {
  if (requested === "local") {
    return { mode: "local", reason: "Requested --server=local" };
  }

  const dsnUrl = process.env.DATABASE_URL;
  const defaultPort = resolveDisposableMysqlPort(process.env);
  let probeHost = "127.0.0.1";
  let probePort = defaultPort;
  if (dsnUrl) {
    try {
      const parsed = new URL(dsnUrl);
      if (parsed.hostname) probeHost = parsed.hostname;
      if (parsed.port) probePort = Number(parsed.port);
    } catch {
      // Keep default 127.0.0.1:<SERS_MYSQL_PORT||3307>.
    }
  }

  const envAuthorized = hasDisposableMysqlEnv(process.env);
  if (!envAuthorized) {
    if (requested === "mysql") {
      throw new Error(
        `Refusing --server=mysql without disposable MySQL permission (requires SERS_INTEGRATION=1, SERS_DISPOSABLE_LOCAL_MYSQL=1, DATABASE_URL=${disposableLocalDatabaseUrlForPort(defaultPort)}).`,
      );
    }
    return {
      mode: "local",
      reason: "Disposable MySQL env not active; using local hermetic server",
    };
  }

  const tcp = await probeTcp(probeHost, probePort);

  if (requested === "mysql") {
    if (!tcp.ok) {
      throw new Error(`Disposable MySQL is not listening at ${probeHost}:${probePort} (${tcp.reason}).`);
    }
    return { mode: "mysql", reason: `Disposable MySQL verified at ${probeHost}:${probePort}` };
  }

  // auto mode
  if (tcp.ok) {
    return { mode: "mysql", reason: `Auto-detected disposable MySQL at ${probeHost}:${probePort}` };
  }
  return {
    mode: "local",
    reason: `MySQL not reachable at ${probeHost}:${probePort} (${tcp.reason}); using local hermetic server`,
  };
}

function resolvePopplerPathAdditions() {
  const candidates = [
    path.join(WORKTREE_ROOT, "qa-artifacts", "local-tools", "poppler", "poppler-26.09.0", "Library", "bin"),
    path.resolve(WORKTREE_ROOT, "../core-acceptance/qa-artifacts/local-tools/poppler/poppler-26.09.0/Library/bin"),
  ];
  return candidates.filter(dir => existsSync(dir));
}

function discoverTierFiles(tiers) {
  if (!existsSync(E2E_DIR)) return [];
  const entries = readdirSync(E2E_DIR);
  const matched = [];
  for (const tier of tiers) {
    const prefix = `tier${tier}-`;
    const files = entries
      .filter(name => name.startsWith(prefix) && name.endsWith(".mts"))
      .sort()
      .map(name => path.join(E2E_DIR, name));
    matched.push(...files);
  }
  return matched;
}

function initBucket() {
  return {
    PASS: 0,
    FAIL: 0,
    PENDING_TARGET_CONTRACT: 0,
    ENV_GATED_WINDOWS_POSIX: 0,
    TOTAL: 0,
  };
}

function aggregateLedger(results, tiers, mode) {
  const byTier = {};
  for (const t of [1, 2, 3, 4]) {
    byTier[`Tier ${t}`] = initBucket();
  }
  const byMaturity = {};
  for (const m of MATURITY_GROUPS) {
    byMaturity[m] = initBucket();
  }
  const totals = initBucket();

  for (const item of results) {
    const status = STATUSES.includes(item.status) ? item.status : "FAIL";
    const tierKey = `Tier ${item.tier}`;
    if (!byTier[tierKey]) byTier[tierKey] = initBucket();
    if (!byMaturity[item.maturity]) byMaturity[item.maturity] = initBucket();

    byTier[tierKey][status] += 1;
    byTier[tierKey].TOTAL += 1;
    byMaturity[item.maturity][status] += 1;
    byMaturity[item.maturity].TOTAL += 1;
    totals[status] += 1;
    totals.TOTAL += 1;
  }

  let expectedCaseCount = null;
  if (mode === "all") {
    expectedCaseCount = tiers.reduce((acc, t) => acc + (TIER_EXPECTED[t] ?? 0), 0);
  } else if (tiers.length === 4) {
    expectedCaseCount =
      mode === "baseline"
        ? MATURITY_EXPECTED.BASELINE_3D6177C
        : Object.entries(MATURITY_EXPECTED)
            .filter(([k]) => k !== "BASELINE_3D6177C")
            .reduce((acc, [, v]) => acc + v, 0);
  }

  return {
    byTier,
    byMaturity,
    totals,
    expectedCaseCount,
    caseCountMatched: expectedCaseCount === null ? true : totals.TOTAL === expectedCaseCount,
  };
}

function formatTable(rows, columns) {
  const widths = columns.map(col =>
    Math.max(col.label.length, ...rows.map(r => String(r[col.key] ?? "").length)),
  );
  const line = (cells, sep = " | ") =>
    cells.map((c, idx) => String(c).padEnd(widths[idx])).join(sep);
  const header = line(columns.map(c => c.label));
  const divider = widths.map(w => "-".repeat(w)).join("-+-");
  const body = rows.map(r => line(columns.map(c => String(r[c.key] ?? ""))));
  return [header, divider, ...body].join("\n");
}

function buildMarkdownReport(summary, meta) {
  const lines = [
    "# SERS Opaque-Box E2E Report",
    "",
    `- **Generated At:** ${meta.generatedAt}`,
    `- **Platform:** ${meta.platform} (${meta.nodeVersion})`,
    `- **Server Mode:** ${meta.serverMode} (${meta.serverReason})`,
    `- **Execution Mode:** ${meta.mode}`,
    `- **Strict Targets:** ${meta.strictTargets ? "YES" : "NO"}`,
    `- **Tiers Selected:** ${meta.tiers.join(", ")}`,
    `- **Total Recorded Cases:** ${summary.totals.TOTAL}${
      summary.expectedCaseCount !== null ? ` / ${summary.expectedCaseCount} expected` : ""
    }`,
    "",
    "## Summary by Tier",
    "",
    "| Tier | PASS | FAIL | PENDING_TARGET_CONTRACT | ENV_GATED_WINDOWS_POSIX | TOTAL |",
    "|---|---:|---:|---:|---:|---:|",
  ];

  for (const [tier, b] of Object.entries(summary.byTier)) {
    lines.push(
      `| ${tier} | ${b.PASS} | ${b.FAIL} | ${b.PENDING_TARGET_CONTRACT} | ${b.ENV_GATED_WINDOWS_POSIX} | ${b.TOTAL} |`,
    );
  }

  lines.push(
    "",
    "## Summary by Maturity Group",
    "",
    "| Maturity Group | PASS | FAIL | PENDING_TARGET_CONTRACT | ENV_GATED_WINDOWS_POSIX | TOTAL |",
    "|---|---:|---:|---:|---:|---:|",
  );

  for (const [mat, b] of Object.entries(summary.byMaturity)) {
    lines.push(
      `| ${mat} | ${b.PASS} | ${b.FAIL} | ${b.PENDING_TARGET_CONTRACT} | ${b.ENV_GATED_WINDOWS_POSIX} | ${b.TOTAL} |`,
    );
  }

  const failures = meta.results.filter(r => r.status === "FAIL");
  if (failures.length > 0) {
    lines.push("", "## Failures", "");
    for (const f of failures) {
      lines.push(`- **${f.id}** (${f.maturity}, ${f.feature}): ${f.error || f.evidence || "Failed"}`);
    }
  }

  const pending = meta.results.filter(r => r.status === "PENDING_TARGET_CONTRACT");
  if (pending.length > 0) {
    lines.push("", "## Pending Target Contracts", "");
    for (const p of pending) {
      lines.push(`- **${p.id}** (${p.maturity}, ${p.feature}): ${p.evidence || "Target contract not yet implemented"}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

const TIER_WATCHDOG_MS = 600_000;

function killChildTree(child) {
  if (!child || child.pid === undefined) return;
  try {
    child.kill("SIGKILL");
  } catch {
    // Ignore if already exited.
  }
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 5_000,
      });
    } catch {
      // Ignore if process tree already exited.
    }
  }
}

async function runSingleTierFile({ tsxCli, tierFile, partLedger, baseEnv, activeChildren }) {
  rmSync(partLedger, { force: true });
  rmSync(`${partLedger}.lock`, { force: true });

  const childArgs = existsSync(tsxCli)
    ? [tsxCli, "--test", tierFile]
    : ["--import", "tsx", "--test", tierFile];

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, childArgs, {
      cwd: WORKTREE_ROOT,
      env: {
        ...baseEnv,
        SERS_E2E_RESULTS_FILE: partLedger,
      },
      stdio: "inherit",
    });

    activeChildren.add(child);
    let timedOut = false;
    const watchdog = setTimeout(() => {
      timedOut = true;
      console.error(
        `[e2e-opaque] Watchdog timeout (${TIER_WATCHDOG_MS}ms) exceeded for ${path.basename(tierFile)}; killing child tree (pid=${child.pid}).`,
      );
      killChildTree(child);
    }, TIER_WATCHDOG_MS);

    const cleanup = () => {
      clearTimeout(watchdog);
      activeChildren.delete(child);
    };

    child.once("error", err => {
      cleanup();
      reject(err);
    });
    child.once("close", code => {
      cleanup();
      resolve(timedOut ? 124 : (code ?? 1));
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.validateCatalog) {
    const tsxCli = path.join(WORKTREE_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    const evalCode = `import { verifyCaseCatalogIntegrity } from "./tests/e2e-opaque/harness/case-registry.ts"; const res = verifyCaseCatalogIntegrity(); console.log(JSON.stringify(res, null, 2));`;
    const checkArgs = existsSync(tsxCli) ? [tsxCli, "-e", evalCode] : ["--import", "tsx", "-e", evalCode];
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, checkArgs, { cwd: WORKTREE_ROOT, stdio: "inherit" });
      child.once("error", reject);
      child.once("close", c => resolve(c ?? 1));
    });
    process.exit(code);
  }

  const serverResolution = await resolveServerMode(opts.server);
  const tierFiles = discoverTierFiles(opts.tiers);

  if (tierFiles.length === 0) {
    console.error(
      `No matching tier test files found under ${E2E_DIR} for tiers [${opts.tiers.join(", ")}].`,
    );
    process.exit(1);
  }

  mkdirSync(opts.reportDir, { recursive: true });
  const ledgerFile = path.join(opts.reportDir, "e2e-ledger.json");
  rmSync(ledgerFile, { force: true });
  rmSync(`${ledgerFile}.lock`, { force: true });

  const popplerDirs = resolvePopplerPathAdditions();
  const pathEnv = popplerDirs.length > 0 ? `${popplerDirs.join(path.delimiter)}${path.delimiter}${process.env.PATH ?? ""}` : process.env.PATH ?? "";

  const baseChildEnv = {
    ...process.env,
    PATH: pathEnv,
    SERS_E2E_MODE: opts.mode,
    SERS_E2E_SERVER_MODE: serverResolution.mode,
    SERS_E2E_STRICT_TARGETS: opts.strictTargets ? "1" : "0",
  };

  console.log(`[e2e-opaque] Server mode: ${serverResolution.mode} (${serverResolution.reason})`);
  console.log(`[e2e-opaque] Execution mode: ${opts.mode} | Strict targets: ${opts.strictTargets} | Concurrency: ${opts.concurrency}`);
  console.log(`[e2e-opaque] Report dir: ${opts.reportDir}`);
  console.log(`[e2e-opaque] Running ${tierFiles.length} test file(s): ${tierFiles.map(f => path.basename(f)).join(", ")}`);

  const tsxCli = path.join(WORKTREE_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const partLedgers = tierFiles.map((_, idx) => path.join(opts.reportDir, `e2e-ledger.part-${idx}.json`));
  const exitCodes = new Array(tierFiles.length).fill(0);
  const activeChildren = new Set();

  const handleSignal = sig => {
    for (const child of Array.from(activeChildren)) {
      killChildTree(child);
    }
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));

  let cursor = 0;
  const workerCount = Math.min(opts.concurrency, tierFiles.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= tierFiles.length) return;
        const tierFile = tierFiles[idx];
        const partLedger = partLedgers[idx];
        console.log(`[e2e-opaque] Starting ${path.basename(tierFile)} (${idx + 1}/${tierFiles.length})...`);
        exitCodes[idx] = await runSingleTierFile({
          tsxCli,
          tierFile,
          partLedger,
          baseEnv: baseChildEnv,
          activeChildren,
        });
      }
    }),
  );

  const exitCode = exitCodes.find(code => code !== 0) ?? 0;

  const mergedById = new Map();
  for (const partLedger of partLedgers) {
    if (existsSync(partLedger)) {
      const raw = readFileSync(partLedger, "utf8").trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item.id === "string") {
              mergedById.set(item.id, item);
            }
          }
        }
      }
    }
    rmSync(partLedger, { force: true });
    rmSync(`${partLedger}.lock`, { force: true });
  }
  const results = Array.from(mergedById.values());
  writeFileSync(ledgerFile, `${JSON.stringify(results, null, 2)}\n`, "utf8");
  rmSync(`${ledgerFile}.lock`, { force: true });

  const summary = aggregateLedger(results, opts.tiers, opts.mode);
  const meta = {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    nodeVersion: process.version,
    serverMode: serverResolution.mode,
    serverReason: serverResolution.reason,
    mode: opts.mode,
    concurrency: opts.concurrency,
    strictTargets: opts.strictTargets,
    tiers: opts.tiers,
    tierFiles: tierFiles.map(f => path.relative(WORKTREE_ROOT, f)),
    nodeTestExitCode: exitCode,
    nodeTestExitCodes: exitCodes,
    results,
  };

  const reportJsonPath = path.join(opts.reportDir, "e2e-report.json");
  const reportMdPath = path.join(opts.reportDir, "e2e-report.md");

  writeFileSync(reportJsonPath, `${JSON.stringify({ meta: { ...meta, results: undefined }, summary, results }, null, 2)}\n`, "utf8");
  writeFileSync(reportMdPath, buildMarkdownReport(summary, meta), "utf8");

  const columns = [
    { key: "name", label: "Group" },
    { key: "PASS", label: "PASS" },
    { key: "FAIL", label: "FAIL" },
    { key: "PENDING_TARGET_CONTRACT", label: "PENDING_TARGET" },
    { key: "ENV_GATED_WINDOWS_POSIX", label: "ENV_GATED" },
    { key: "TOTAL", label: "TOTAL" },
  ];

  console.log("\n=== Summary by Tier ===");
  console.log(
    formatTable(
      Object.entries(summary.byTier).map(([name, b]) => ({ name, ...b })),
      columns,
    ),
  );

  console.log("\n=== Summary by Maturity Group ===");
  console.log(
    formatTable(
      Object.entries(summary.byMaturity).map(([name, b]) => ({ name, ...b })),
      columns,
    ),
  );

  console.log(
    `\n[e2e-opaque] Total recorded: ${summary.totals.TOTAL}${
      summary.expectedCaseCount !== null ? ` (expected: ${summary.expectedCaseCount})` : ""
    }`,
  );
  console.log(`[e2e-opaque] Reports written to:\n  - ${reportJsonPath}\n  - ${reportMdPath}`);

  const hasFailures = summary.totals.FAIL > 0;
  const strictPendingFailure = opts.strictTargets && summary.totals.PENDING_TARGET_CONTRACT > 0;
  const countMismatchFailure = !summary.caseCountMatched;

  if (countMismatchFailure) {
    console.error(
      `[e2e-opaque] Case count mismatch: recorded ${summary.totals.TOTAL}, expected ${summary.expectedCaseCount}.`,
    );
  }
  if (strictPendingFailure) {
    console.error(
      `[e2e-opaque] --strict-targets rejected ${summary.totals.PENDING_TARGET_CONTRACT} PENDING_TARGET_CONTRACT case(s).`,
    );
  }

  if (exitCode !== 0 || hasFailures || strictPendingFailure || countMismatchFailure) {
    process.exit(1);
  }
  process.exit(0);
}

const isCli =
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return realpathSync(process.argv[1]).toLowerCase() === realpathSync(__filename).toLowerCase();
    } catch {
      return path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();
    }
  })();

if (isCli) {
  main().catch(err => {
    console.error(`[e2e-opaque] Runner error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

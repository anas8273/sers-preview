#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const EXCLUDED_EXACT = new Set([".env", ".env.local", ".env.production", ".env.test"]);
const EXCLUDED_PREFIXES = ["qa-artifacts/", "node_modules/", ".agents/", ".git/"];
const EXCLUDED_EXTS = [".pem", ".key", ".p12", ".pfx"];

const MAX_SECRET_SCAN_BYTES = 16 * 1024 * 1024;
const TEST_FILE_RX = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const SECRET_PATTERNS = [
  { name: "Stripe/Live Secret Key", rx: /\bsk_live_[0-9A-Za-z]{16,}\b/ },
  { name: "Stripe/Live Publishable Key", rx: /\bpk_live_[0-9A-Za-z]{16,}\b/ },
  { name: "Private Key PEM Block", rx: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Google API Key", rx: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "GitHub Personal Token", rx: /\b(?:ghp|gho|ghu|ghs)_[0-9A-Za-z]{36}\b/ },
  { name: "AWS Access Key", rx: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    name: "Non-loopback MySQL Credential URL",
    rx: /\bmysqls?:\/\/[^:\s/@"'`<>]+:[^\s/?#"'`<>]+@(?!127\.0\.0\.1(?::\d+)?(?:[/?#\s"'`<>]|$)|localhost(?::\d+)?(?:[/?#\s"'`<>]|$)|\[::1\](?::\d+)?(?:[/?#\s"'`<>]|$))[^\s"'`<>]+/i,
    allowInTestFixtures: /^mysql:\/\/(?:root:root@production:3306\/sers_test|sers:private-password@mysql\/sers_staging)$/i,
    allowInDocPlaceholders: /^mysql:\/\/user:pass@host:3306\/dbname$/i,
  },
];

function parseArgs(argv) {
  let outDir = "";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/release/build-local-candidate.mjs --out-dir <external-dir>");
      process.exit(0);
    }
    if (arg.startsWith("--out-dir=")) {
      outDir = arg.slice("--out-dir=".length).trim();
      continue;
    }
    if (arg === "--out-dir" && i + 1 < argv.length) {
      outDir = String(argv[++i]).trim();
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (!outDir) {
    throw new Error("Missing required --out-dir <dir> argument.");
  }
  return { outDir };
}

function assertNotSymlinkChain(targetPath) {
  let current = path.resolve(targetPath);
  while (true) {
    if (existsSync(current)) {
      const st = lstatSync(current);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing symlink path in --out-dir hierarchy: ${current}`);
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function isInsideOrEqual(candidatePath, rootPath) {
  const rel = path.relative(path.resolve(rootPath), path.resolve(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isExcludedRelPath(relPosix) {
  const base = path.posix.basename(relPosix);
  if (EXCLUDED_EXACT.has(base) || EXCLUDED_EXACT.has(relPosix)) return true;
  if (EXCLUDED_PREFIXES.some(p => relPosix === p.slice(0, -1) || relPosix.startsWith(p))) return true;
  if (EXCLUDED_EXTS.some(ext => relPosix.toLowerCase().endsWith(ext))) return true;
  return false;
}

function copyDirRecursive(srcDir, dstDir) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(src, dst);
    } else if (entry.isFile()) {
      copyFileSync(src, dst);
    }
  }
}

function collectFilesRecursive(rootDir, currentDir = rootDir, acc = []) {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    const relPosix = path.relative(rootDir, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (isExcludedRelPath(`${relPosix}/`)) continue;
      collectFilesRecursive(rootDir, full, acc);
    } else if (entry.isFile()) {
      if (isExcludedRelPath(relPosix)) continue;
      acc.push({ full, relPosix });
    }
  }
  return acc;
}

export function buildLocalCandidate({ outDir, repoRoot = REPO_ROOT }) {
  assertNotSymlinkChain(outDir);
  const resolvedOut = path.resolve(outDir);
  const realRepo = realpathSync(repoRoot);

  if (isInsideOrEqual(resolvedOut, realRepo) || isInsideOrEqual(resolvedOut, repoRoot)) {
    throw new Error(`--out-dir (${resolvedOut}) MUST NOT be inside the git repository (${realRepo}).`);
  }

  const distEntry = path.join(repoRoot, "dist", "index.js");
  const distPublic = path.join(repoRoot, "dist", "public", "index.html");
  if (!existsSync(distEntry) || !existsSync(distPublic)) {
    throw new Error("Missing verified build artifacts (dist/index.js & dist/public/index.html). Run `pnpm build` first.");
  }

  const gitShaRes = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  if (gitShaRes.status !== 0) {
    throw new Error(`Failed to read git HEAD: ${gitShaRes.stderr}`);
  }
  const gitSha = gitShaRes.stdout.trim();

  if (existsSync(resolvedOut)) {
    rmSync(resolvedOut, { recursive: true, force: true });
  }
  mkdirSync(resolvedOut, { recursive: true });

  // Stage strictly from committed `git archive HEAD`
  const archiveTar = path.join(resolvedOut, ".stage-head.tar");
  const archRes = spawnSync("git", ["archive", "--format=tar", "-o", archiveTar, "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (archRes.status !== 0) {
    throw new Error(`git archive HEAD failed: ${archRes.stderr}`);
  }
  const tarExtract = spawnSync("tar", ["-xf", archiveTar, "-C", resolvedOut], {
    cwd: resolvedOut,
    encoding: "utf8",
  });
  rmSync(archiveTar, { force: true });
  if (tarExtract.status !== 0) {
    throw new Error(`tar extract of git archive HEAD failed: ${tarExtract.stderr}`);
  }

  // Copy verified dist/ build artifacts
  copyDirRecursive(path.join(repoRoot, "dist"), path.join(resolvedOut, "dist"));

  // Copy required deliverables if untracked during pre-commit verification or verify present from HEAD
  for (const requiredFile of [".env.example", "traceability-snapshot.json"]) {
    const src = path.join(repoRoot, requiredFile);
    const dst = path.join(resolvedOut, requiredFile);
    if (!existsSync(dst)) {
      if (!existsSync(src)) {
        throw new Error(`Required release file missing: ${requiredFile}`);
      }
      copyFileSync(src, dst);
    }
  }

  // Remove any excluded files/dirs if archive contained any excluded pattern
  for (const exPrefix of EXCLUDED_PREFIXES) {
    const p = path.join(resolvedOut, exPrefix.slice(0, -1));
    if (existsSync(p)) rmSync(p, { recursive: true, force: true });
  }
  for (const exFile of EXCLUDED_EXACT) {
    const p = path.join(resolvedOut, exFile);
    if (existsSync(p)) rmSync(p, { force: true });
  }

  const stagedFiles = collectFilesRecursive(resolvedOut);
  const envExamplePath = path.join(resolvedOut, ".env.example");
  if (!existsSync(envExamplePath)) {
    throw new Error("Staged bundle missing .env.example");
  }
  const envExampleContent = readFileSync(envExamplePath, "utf8");
  if (!/SERS_LIVE_PAYMENTS_ALLOWED=false/m.test(envExampleContent)) {
    throw new Error(".env.example MUST specify SERS_LIVE_PAYMENTS_ALLOWED=false");
  }

  const manifestFiles = {};
  for (const file of stagedFiles) {
    if (file.relPosix === "MANIFEST.json") continue;
    const buf = readFileSync(file.full);
    const st = statSync(file.full);
    const isBinary = buf.includes(0);
    if (!isBinary && buf.byteLength <= MAX_SECRET_SCAN_BYTES) {
      const content = buf.toString("utf8");
      const isTestFile = TEST_FILE_RX.test(file.relPosix);
      const isDocFile = /^docs\/.+\.md$/i.test(file.relPosix);
      for (const pat of SECRET_PATTERNS) {
        const rx = new RegExp(pat.rx.source, pat.rx.flags.includes("g") ? pat.rx.flags : `${pat.rx.flags}g`);
        let match;
        while ((match = rx.exec(content)) !== null) {
          if (isTestFile && pat.allowInTestFixtures && pat.allowInTestFixtures.test(match[0])) {
            continue;
          }
          if (isDocFile && pat.allowInDocPlaceholders && pat.allowInDocPlaceholders.test(match[0])) {
            continue;
          }
          throw new Error(`Secret scan failed (${pat.name}) in staged file: ${file.relPosix}`);
        }
      }
    }
    const sha256 = createHash("sha256").update(buf).digest("hex");
    manifestFiles[file.relPosix] = { sha256, bytes: st.size };
  }

  const manifest = {
    format: 1,
    gitSha,
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    secretScanPassed: true,
    livePaymentsAllowed: false,
    files: manifestFiles,
  };

  const manifestPath = path.join(resolvedOut, "MANIFEST.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { outDir: resolvedOut, manifestPath, fileCount: Object.keys(manifestFiles).length, gitSha };
}

const isCli =
  !process.env.VITEST &&
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return realpathSync(process.argv[1]).toLowerCase() === realpathSync(__filename).toLowerCase();
    } catch {
      return path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();
    }
  })();
if (isCli) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = buildLocalCandidate(args);
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } catch (err) {
    console.error(`[build-local-candidate] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

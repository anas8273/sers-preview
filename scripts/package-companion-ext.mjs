#!/usr/bin/env node
/**
 * SERS Companion — Chrome Web Store MV3 Validator & Clean ZIP Packager
 *
 * Usage:
 *   node scripts/package-companion-ext.mjs --verify-only
 *   node scripts/package-companion-ext.mjs [--out dist/extensions/sers-companion-v1.5.0.zip]
 *
 * Validates:
 * 1. Manifest V3 structure, required permissions, optional_permissions, exact 5 host_permissions, strict CSP, no activeTab, no default_popup, no <all_urls>.
 * 2. All referenced files exist on disk.
 * 3. Icon PNG integrity & exact pixel dimensions (16x16, 48x48, 128x128) via pngjs.
 * 4. Static MV3 safety scan (zero eval, new Function, chrome.storage.sync, openPanelOnActionIconClick, chrome.windows.query, inline HTML scripts/handlers, password inputs, SW setTimeout/setInterval/.then).
 * 5. Builds a clean Chrome Web Store submission ZIP excluding .git, node_modules, CHROMEWEBSTORE.md, PRIVACY_POLICY.md, tests, source maps, and dev files.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { PNG } from "pngjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_EXT_DIR = path.join(REPO_ROOT, "extensions", "sers-companion");

export const REQUIRED_HOST_PERMISSIONS = Object.freeze([
  "https://schools.madrasati.sa/*",
  "https://noor.moe.gov.sa/*",
  "https://hather-ui.moe.gov.sa/*",
  "https://sshr.moe.gov.sa/*",
  "https://*.sers.sa/*",
]);

export const REQUIRED_PERMISSIONS = Object.freeze([
  "sidePanel",
  "tabs",
  "scripting",
  "storage",
  "alarms",
]);

export const EXCLUDED_ZIP_PATTERNS = Object.freeze([
  /^\.git(\/|$)/,
  /^node_modules(\/|$)/,
  /^\.env(\.|$)/,
  /\.map$/,
  /^CHROMEWEBSTORE\.md$/i,
  /^PRIVACY_POLICY\.md$/i,
  /^README\.md$/i,
  /^CHANGELOG\.md$/i,
  /(^|\/)\.DS_Store$/,
  /(^|\/)Thumbs\.db$/i,
  /\.test\.(js|mjs|ts)$/,
  /\.spec\.(js|mjs|ts)$/,
  /^store-assets(\/|$)/,
]);

function walkFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absPath = path.join(dir, entry.name);
    const relPath = path.relative(baseDir, absPath).split(path.sep).join("/");
    if (entry.isDirectory()) {
      results.push(...walkFiles(absPath, baseDir));
    } else if (entry.isFile()) {
      results.push({ absPath, relPath });
    }
  }
  return results;
}

export function shouldExcludeFromZip(relPath) {
  return EXCLUDED_ZIP_PATTERNS.some((pattern) => pattern.test(relPath));
}

/**
 * Validates the Chrome MV3 extension directory and returns a detailed report.
 * @param {string} [extDir]
 */
export function validateCompanionExtension(extDir = DEFAULT_EXT_DIR) {
  const errors = [];
  const manifestPath = path.join(extDir, "manifest.json");

  if (!fs.existsSync(manifestPath)) {
    return {
      ok: false,
      errors: [`Missing manifest.json at ${manifestPath}`],
      manifest: null,
      iconDimensions: {},
      includedFiles: [],
    };
  }

  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      errors: [`Invalid JSON in manifest.json: ${error instanceof Error ? error.message : String(error)}`],
      manifest: null,
      iconDimensions: {},
      includedFiles: [],
    };
  }

  // 1. Core Manifest V3 rules
  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3 (got ${manifest.manifest_version})`);
  }
  if (manifest.name !== "جسر سيرس المرافق — SERS Companion") {
    errors.push(`Unexpected manifest name: ${manifest.name}`);
  }
  if (!manifest.version || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    errors.push(`Invalid semver version: ${manifest.version}`);
  }
  if (typeof manifest.description !== "string" || manifest.description.length > 132) {
    errors.push("manifest.description must be a string <= 132 characters");
  }
  if (!manifest.action || typeof manifest.action !== "object") {
    errors.push('manifest.action must be defined for chrome.action / Side Panel trigger');
  } else if ("default_popup" in manifest.action) {
    errors.push("manifest.action.default_popup MUST NOT be set when using sidePanel openPanelOnActionClick");
  }
  if (!manifest.side_panel?.default_path) {
    errors.push("manifest.side_panel.default_path is required");
  }
  if (manifest.background?.service_worker !== "background/service-worker.js") {
    errors.push("manifest.background.service_worker must be background/service-worker.js");
  }
  if (manifest.background?.type !== "module") {
    errors.push('manifest.background.type must be "module"');
  }

  // Permissions check
  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  if (perms.includes("activeTab")) {
    errors.push("manifest.permissions MUST NOT include activeTab (ineffective in Side Panel)");
  }
  for (const reqPerm of REQUIRED_PERMISSIONS) {
    if (!perms.includes(reqPerm)) {
      errors.push(`Missing required permission: ${reqPerm}`);
    }
  }
  const optPerms = Array.isArray(manifest.optional_permissions)
    ? manifest.optional_permissions
    : [];
  if (!optPerms.includes("downloads")) {
    errors.push('manifest.optional_permissions must include "downloads"');
  }

  // Exact 5 host_permissions check
  const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
  if (hosts.includes("<all_urls>") || hosts.includes("*://*/*")) {
    errors.push("manifest.host_permissions MUST NOT include <all_urls> or *://*/*");
  }
  if (
    hosts.length !== REQUIRED_HOST_PERMISSIONS.length ||
    !REQUIRED_HOST_PERMISSIONS.every((h) => hosts.includes(h))
  ) {
    errors.push(
      `manifest.host_permissions must match exact 5 origins: ${REQUIRED_HOST_PERMISSIONS.join(", ")}`
    );
  }

  // CSP check
  const csp = manifest.content_security_policy?.extension_pages ?? "";
  if (!csp.includes("script-src 'self'") || !csp.includes("object-src 'none'")) {
    errors.push("manifest.content_security_policy.extension_pages must enforce script-src 'self' and object-src 'none'");
  }

  // 2. Verify referenced files exist & validate real PNG icon dimensions
  const iconDimensions = {};
  for (const sizeStr of ["16", "48", "128"]) {
    const relIcon = manifest.icons?.[sizeStr];
    if (!relIcon) {
      errors.push(`manifest.icons["${sizeStr}"] is missing`);
      continue;
    }
    const absIcon = path.join(extDir, relIcon);
    if (!fs.existsSync(absIcon)) {
      errors.push(`Referenced icon does not exist: ${relIcon}`);
      continue;
    }
    try {
      const png = PNG.sync.read(fs.readFileSync(absIcon));
      const expected = Number(sizeStr);
      iconDimensions[sizeStr] = { width: png.width, height: png.height };
      if (png.width !== expected || png.height !== expected) {
        errors.push(
          `Icon ${relIcon} must be ${expected}x${expected}px (actual ${png.width}x${png.height}px)`
        );
      }
    } catch (error) {
      errors.push(`Icon ${relIcon} is not a valid PNG: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const requiredFiles = [
    manifest.side_panel?.default_path,
    manifest.background?.service_worker,
    ...(Array.isArray(manifest.content_scripts)
      ? manifest.content_scripts.flatMap((cs) => cs.js ?? [])
      : []),
  ].filter(Boolean);

  for (const relFile of requiredFiles) {
    if (!fs.existsSync(path.join(extDir, relFile))) {
      errors.push(`Referenced manifest file does not exist: ${relFile}`);
    }
  }

  // 3. Static MV3 safety scan across all extension source files
  const allFiles = walkFiles(extDir);
  const includedFiles = [];

  for (const { absPath, relPath } of allFiles) {
    if (!shouldExcludeFromZip(relPath)) {
      includedFiles.push(relPath);
    }

    if (relPath.endsWith(".js") || relPath.endsWith(".mjs")) {
      const src = fs.readFileSync(absPath, "utf8");
      if (/\beval\s*\(/.test(src)) {
        errors.push(`Forbidden eval() found in ${relPath}`);
      }
      if (/\bnew\s+Function\s*\(/.test(src)) {
        errors.push(`Forbidden new Function() found in ${relPath}`);
      }
      if (src.includes("chrome.storage.sync")) {
        errors.push(`Forbidden chrome.storage.sync found in ${relPath}`);
      }
      if (src.includes("openPanelOnActionIconClick")) {
        errors.push(`Forbidden typo openPanelOnActionIconClick found in ${relPath}`);
      }
      if (src.includes("chrome.windows.query")) {
        errors.push(`Forbidden non-existent chrome.windows.query found in ${relPath}`);
      }
      if (relPath === "background/service-worker.js") {
        if (/\b(setTimeout|setInterval)\s*\(/.test(src)) {
          errors.push(`Forbidden setTimeout/setInterval in ${relPath} (use chrome.alarms)`);
        }
        if (/\.then\s*\(/.test(src)) {
          errors.push(`Forbidden .then() chain in ${relPath} (use async/await)`);
        }
        if (!src.includes("openPanelOnActionClick: true")) {
          errors.push(`${relPath} must call chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`);
        }
      }
    }

    if (relPath.endsWith(".html")) {
      const html = fs.readFileSync(absPath, "utf8");
      const scriptTags = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
      for (const tag of scriptTags) {
        const hasSrc = /\bsrc\s*=/.test(tag);
        const inner = tag.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "").trim();
        if (!hasSrc || inner.length > 0) {
          errors.push(`Forbidden inline <script> in ${relPath}`);
        }
      }
      if (/\son[a-z]+\s*=/i.test(html)) {
        errors.push(`Forbidden inline event handler (on*=) in ${relPath}`);
      }
      if (/<input\b[^>]*type\s*=\s*["']?password/i.test(html)) {
        errors.push(`Forbidden password input in ${relPath} (zero ministry password policy)`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    manifest,
    iconDimensions,
    includedFiles: includedFiles.sort(),
  };
}

/**
 * Packages the validated extension into a clean Chrome Web Store ZIP archive.
 * @param {{ extDir?: string, outFile?: string, verifyOnly?: boolean }} [options]
 */
export async function packageCompanionExtension(options = {}) {
  const extDir = options.extDir ?? DEFAULT_EXT_DIR;
  const validation = validateCompanionExtension(extDir);
  if (!validation.ok) {
    return {
      ok: false,
      validation,
      outFile: null,
      zipBytes: 0,
    };
  }

  if (options.verifyOnly) {
    return {
      ok: true,
      validation,
      outFile: null,
      zipBytes: 0,
    };
  }

  const version = validation.manifest.version;
  const outFile =
    options.outFile ??
    path.join(REPO_ROOT, "dist", "extensions", `sers-companion-v${version}.zip`);

  const zip = new JSZip();
  for (const relPath of validation.includedFiles) {
    const absPath = path.join(extDir, relPath);
    zip.file(relPath, fs.readFileSync(absPath));
  }

  const zipBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, zipBuffer);

  return {
    ok: true,
    validation,
    outFile,
    zipBytes: zipBuffer.length,
  };
}

// CLI entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const args = process.argv.slice(2);
  const verifyOnly = args.includes("--verify-only");
  const outIdx = args.indexOf("--out");
  const outFile = outIdx !== -1 ? args[outIdx + 1] : undefined;

  const result = await packageCompanionExtension({ verifyOnly, outFile });
  if (!result.ok) {
    console.error("[package-companion-ext] VALIDATION FAILED:");
    for (const err of result.validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const dims = Object.entries(result.validation.iconDimensions)
    .map(([k, v]) => `${k}=${v.width}x${v.height}`)
    .join(", ");

  if (verifyOnly) {
    console.log(
      `[package-companion-ext] VERIFY OK — v${result.validation.manifest.version} | icons(${dims}) | files=${result.validation.includedFiles.length}`
    );
  } else {
    console.log(
      `[package-companion-ext] PACKAGED OK — ${result.outFile} (${result.zipBytes} bytes) | icons(${dims}) | files=${result.validation.includedFiles.length}`
    );
  }
}

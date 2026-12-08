---
name: sers-output-and-standards-gate
description: >-
  Verify SERS Arabic RTL PDF/DOCX/XLSX/PPTX outputs, Saudi official standards packs
  (non-destructive historical cycle preservation), and local release candidate integrity.
---

# SERS Output & Standards Gate

Run this gate whenever modifying report renderers, exporters (`PDF`/`DOCX`/`XLSX`/`PPTX`), official Saudi standards packs, or release scripts in `sers-preview`.

## Mandatory Checks

1. **TypeScript & Standards Diff Gate:**
   - `pnpm check`
   - `pnpm exec tsc --strict --noEmit`
   - `pnpm check:standards-diff` (must confirm `historicalCyclePreserved: true`)
2. **Production Build & Dependency Audit:**
   - `pnpm build` (must emit `dist/public` + `dist/index.js` with 0 errors)
   - `pnpm audit --prod --audit-level=high` (0 high/critical vulnerabilities)
3. **Output Renderer & Contract Verification:**
   - Verify `server/pdf-renderer.ts` keeps `embedOnlyFonts` local (`0` external `fonts.googleapis.com` requests) and writes diagnostic timing logs strictly to `stderr` (`console.error`), never `stdout`.
   - Verify `pnpm exec vitest run server/pdf-renderer.test.ts server/m8-1-contracts.test.ts server/tier5-adversarial-unit.test.ts server/tier5-adversarial-ui.test.ts` (with Poppler `pdftotext` on `PATH` on Windows).
4. **Traceability & Local Candidate Integrity:**
   - Confirm `traceability-snapshot.json` matches `docs/vnext/03_DECISION_REGISTER.md` (`O001–O012`) and authoritative `R01–R22` numbering, and passes `server/m9-contracts.test.ts`.
   - Build and audit the local candidate outside Git via `node scripts/release/build-local-candidate.mjs --out-dir "<external-dir>"` (`secretScanPassed: true`, `livePaymentsAllowed: false`, `0` SHA-256 mismatches).

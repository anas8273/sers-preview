# SERS v8 Sprint Execution Ledger

> **Canonical Repository:** `anas8273/sers-preview` (GitHub Repo ID `1182003064`, Option A — keep all 9 repo-bound release verification files untouched; optional 1-click Private visibility flip anytime).
> **Database Engine:** MySQL 8.4 (target final budget `136–139` tables across v8.0–v8.3; zero Postgres).
> **Last Merged Baseline:** `v7.5.0-baseline` — PR [#56](https://github.com/anas8273/sers-preview/pull/56) merged at `88c2a299` (includes R7.5 baseline sync `df496f5e` + `DEF-R75-01`, `scripts/verify-word-cover.ts`, standards-diff CI gate, and Drizzle `0030–0032` snapshots).

---

## 1. Day-0 Playbook Alignment Notes (Wave 6 Cross-Audit Tweaks)

1. **`v8.0-S1` Repository Strategy (Option A):** Keep canonical repo `anas8273/sers-preview` (ID `1182003064`) and leave all 9 repo-bound release/portability contract files untouched; `PR #56` already restored `scripts/verify-word-cover.ts`.
2. **`v8.0-S2` Official Saudi Standards Scope:** Target **`49` government / `50` early-childhood / `52` private & international** ETEC indicators (+ `1-5` + `Compliance-8`), fix `server/school-modules-db.ts` (`L1060,1072` UTC/`teacher-general` and `L1618-1626` calendar shift), and add `evidence_capture_inbox` + `evidence_multi_standard_links` (preserving MySQL 8.4 as sole DB engine).
3. **`v8.0-S3` Unified Visual & Template System:** **`8` unified official Saudi themes** (`shared/visual-themes-registry.ts`) × **`5` Layout Masters** × **`6` Certificate Structures (`S1..S6`)** + Parametric Blueprint Engine (staged `45 → 100 → 136`).
4. **Atomic Sub-PR Pairs:** `v8.0-S2` (`s2a` / `s2b`) and `v8.1-S10` (`s10a` / `s10b`) are formally split into atomic sub-PR pairs to prevent sprint overload.

---

## 2. Sprint Ledger Table

| Sprint | Branch / PR | Base / Merge SHA | Status | Key P0 / P1 / GAP IDs | Latest Migration | Gates 1–6 | Challenger Sign-Off |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| **`v7.5.0-baseline`** | `sync/r75-baseline` / PR #56 | `88c2a299` | **MERGED** | R7.5 baseline sync, `DEF-R75-01`, `verify-word-cover.ts`, `0030–0032` | `0032_password_reset_tokens` | CI Green | Approved |
| **`v8.0-S1`** | `feat/v8.0-s1` / PR pending | base `88c2a299` | **COMPLETED** | `TS-BLIND-SPOT`, `P0-01`, `P0-02`, `P0-04`, `P0-05`, `P1-15`, `P1-19`, `P1-21..24`, `SEC-P0-5`, `UX-P0-8`, `NET-P0-7`, `S-08`, `AI-ROUTER-2026`, `QA-FACTORY` | `0033_composite_indexes` | `tsc --strict` 0 errs, Vitest `1,729` passed (`0` failed), Ops `10/10`, Release `32/32`, `qa:factory` PASS (`baselineDebt` `60 → 55`, `102/106` wired), `standards-diff` PASS, Live MySQL 8.4 + `/browser` QA PASS | `s1-verifier` Round 2: **PASS** (`0` blockers, `0` majors, `0` minors) |
| `v8.0-S2a` | `feat/v8.0-s2a` | — | PLANNED | Official standards packs (`49`/`50`/`52` + `1-5` + `Compliance-8`), `school-modules-db.ts` UTC/calendar fixes | TBD (`0034+`) | — | — |
| `v8.0-S2b` | `feat/v8.0-s2b` | — | PLANNED | `evidence_capture_inbox`, `evidence_multi_standard_links`, wire `certificate-lifecycle.ts`, P1 portfolio/PDF/QR fixes | TBD | — | — |
| `v8.0-S3` | `feat/v8.0-s3` | — | PLANNED | 8 official themes × 5 Layout Masters × 6 Certificate Structures (`S1..S6`) + Parametric Blueprint Engine | TBD | — | — |
| `v8.0-S4` .. `v8.3-S4` | Roadmap | — | PLANNED | Commercial SaaS Launch 1.0 (`v8.1`, incl. `s10a`/`s10b`), Market Dominance (`v8.2–v8.3`) | TBD | — | — |

---

## 3. Sprint `v8.0-S1` — Completed Track Ownership & Verification Evidence

Branch: `feat/v8.0-s1` (forked from `v7.5.0-baseline` @ `88c2a299`) — **COMPLETED (`s1-verifier` Round 2: PASS — 0 blockers, 0 majors, 0 minors; live `/browser` QA PASS).**

| Track | Agent | Status | Exclusive File Ownership | Deliverables |
| :--- | :--- | :---: | :--- | :--- |
| **Track A** | `s1-db-tsconfig` | **COMPLETED** | `tsconfig.json`, `client/src/pages/LoginPage.tsx`, `client/src/pages/RegisterPage.tsx`, `client/src/pages/UserDashboard.tsx`, `client/src/components/admin/**/*`, dead legacy files (`ecommerce`, unused `stores/*`, `i18n.ts`, `LanguageSwitcher.tsx`), `drizzle/domain-core.ts`, `drizzle/schema.ts`, `drizzle/upgrade-orders.ts`, `drizzle/0033_*.sql`, `drizzle/meta/*`, `docs/v8/SPRINT_LEDGER.md`, `docs/v8/SPRINT_HANDOFF.json`, `docs/PRODUCTION_LAUNCH_RUNBOOK.md` | Remove all client source exclusions from `tsconfig.json`, delete proven-dead legacy files, fix TS strict errors in admin panels & `UserDashboard.tsx`, add 25 P0-05 composite DB indexes in canonical migration `0033_composite_indexes.sql` + snapshot, verify `drizzle-kit check` & MySQL 8.4 `migrate`, initialize v8 sprint memory files & align standalone boot runbook. |
| **Track B** | `s1-backend-sec` | **COMPLETED** | `server/_core/{index,env,http-security}.ts`, `scripts/operations/{entrypoint,release-preflight}.mjs`, `server/auth-standalone.ts`, `server/password-reset-service.ts`, `server/email-service.ts`, `server/upload-{intent-db,scanner,reception-service}.ts`, `server/{domain,notification,account,assignment}-db.ts`, `server/{assignment,upgrade}-router.ts`, `server/upgrade-service.ts`, `server/routers.ts`, `server/ai-router-2026.ts`, `server/ai-provider-adapter.ts`, `server/v8-s1-security-boot.test.ts` | Standalone production boot (`SEC-P0-5`), `Permissions-Policy` camera/mic (`UX-P0-8`), async `scrypt` + two-phase DB-backed `auth_rate_limits`, RTL transactional `email-service.ts` (`S-08`), upload quarantine sweeper + 120s stream timeout / 150s lease + 25 MP raster cap (`P0-01`/`P0-02`), `getAssetUsageForUser` OOM fix (`P1-19`), `notification-db` / `assignment-db` / fail-closed `upgrade` IDOR fixes (`P1-15`/`P1-22`), unified `ai-router-2026.ts` with abort cancellation, security/boot test suite. |
| **Track C** | `s1-qa-factory` | **COMPLETED** | `scripts/qa/{check-arabic-ux-lint.mjs,check-live-wiring.mjs,bootstrap-vm-qa-tools.sh,qa-factory.test.ts}`, `package.json` (additive QA scripts only), `vitest.config.ts` | Arabic UX & Saudi terminology linter (`lint:arabic-ux`, `0` new errors, `baselineDebt` tightened `60 → 55`), BFS live-wiring reachability guard (`lint:wiring`, `0` unwired modules, `102/106` reachable), idempotent VM QA Factory bootstrap script, unit tests (`qa-factory.test.ts`) + Vitest config wiring. |
| **Track D** | `s1-frontend-p0` | **COMPLETED** | `client/src/{main.tsx,const.ts}`, `client/src/lib/{client-image-compress.ts,v8-s1-frontend.test.ts}`, `client/src/components/PrivateEvidenceUpload.tsx`, `client/src/pages/AdminDashboard.tsx` | Fix 401 standalone redirect dead-end (`P0-04`), `splitLink` unbatched heavy routes (`NET-P0-7`), client-side `<= 6 MP` photo compression + HEIC guard (`P0-02`), `AdminDashboard` pagination/labels/a11y/strict-HTTPS-proof/localized-history fixes (`P1-21`/`P1-23`/`P1-24`), unit tests. |

### Verified Evidence (`v8.0-S1`)

- **`s1-verifier` Round 2:** **PASS (`0` blockers, `0` majors, `0` minors)** — all 2 Round 1 majors and 6 minors resolved and verified.
- **Test & Static Gates:** `1,729` Vitest tests passed (`0` failed, `173/173` files), `10/10` operations tests, `32/32` release tests, `25` composite MySQL 8.4 indexes (`0033_composite_indexes.sql`), `0` TS strict errors (all client blind spots removed), `0` new Arabic UX lint errors (`baselineDebt` tightened `60 → 55`), `0` unwired modules (`102/106` reachable), `standards-diff` PASS (`historicalCyclePreserved=true`).
- **Live `/browser` QA (`http://localhost:3456`):** Desktop (`1440×900`), Tablet (`768×1024`), Mobile (`390×844`) — `0` JS errors, `0` 5xx errors, `0` horizontal overflow; end-to-end standalone `/register` + `/login?returnTo=...` + logout + `/admin` non-admin denial **PASS**.
- **Noted for `v8.0-S4` (non-blocking):**
  1. `vitePluginManusRuntime` `unload` Permissions-Policy warning.
  2. GitHub button icon contrast on `/login`.

---

## 4. Next Sprint Entry Command (`v8.0-S2`)

Once `feat/v8.0-s1` merges into `main`:

```bash
git checkout main && git pull --ff-only
git checkout -b feat/v8.0-s2
cat docs/v8/SPRINT_HANDOFF.json
pnpm check && pnpm qa:factory && pnpm check:standards-diff
```

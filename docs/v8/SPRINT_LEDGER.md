# SERS v8 Sprint Execution Ledger

> **Canonical Repository:** `anas8273/sers-preview` (GitHub Repo ID `1182003064`, Option A — keep all 9 repo-bound release verification files untouched; optional 1-click Private visibility flip anytime).
> **Database Engine:** MySQL 8.4 (target final budget `136–139` tables across v8.0–v8.3; zero Postgres; currently `75/136` tables at migration `0034`).
> **Last Merged Baseline:** `v8.0-S1` — PR [#57](https://github.com/anas8273/sers-preview/pull/57) merged at `82704d6e` (builds on `v7.5.0-baseline` PR [#56](https://github.com/anas8273/sers-preview/pull/56) @ `88c2a299`).

---

## 1. Day-0 Playbook Alignment Notes (Wave 6 Cross-Audit Tweaks)

1. **`v8.0-S1` Repository Strategy (Option A):** Keep canonical repo `anas8273/sers-preview` (ID `1182003064`) and leave all 9 repo-bound release/portability contract files untouched; `PR #56` already restored `scripts/verify-word-cover.ts`.
2. **`v8.0-S2` Official Saudi Standards Scope:** Delivered unified on `feat/v8.0-s2` — **`49` government / `50` early-childhood / `52` private & international** ETEC 2026 Ed.2 indicators (+ `1-5` Learner Rights + `Compliance-8` + `Delta` + Alternative Plan, preserving `1447 v1`), `server/school-modules-db.ts` (`L1060,1072` Riyadh TZ/dynamic rolePackId and `L1618-1675` calendar holiday shift), and `13` new MySQL 8.4 tables in `0034` including `evidence_capture_inbox` + `evidence_multi_standard_links` (`75` cumulative tables, zero Postgres).
3. **`v8.0-S3` Unified Visual & Template System:** **`8` unified official Saudi themes** (`shared/visual-themes-registry.ts`) × **`5` Layout Masters** × **`6` Certificate Structures (`S1..S6`)** + Parametric Blueprint Engine (staged `75 → 114 → 136`, per `docs/v8/ADR-V8-SCOPE.md`).
4. **Atomic Sub-PR Pairs:** `v8.1-S10` (`s10a` / `s10b`) remains split into an atomic sub-PR pair to prevent sprint overload; `v8.0-S2` converged cleanly into a single verified PR (`#58`) with `0` blockers and `0` majors.

---

## 2. Sprint Ledger Table

| Sprint | Branch / PR | Base / Merge SHA | Status | Key P0 / P1 / GAP IDs | Latest Migration | Gates 1–6 | Challenger Sign-Off |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| **`v7.5.0-baseline`** | `sync/r75-baseline` / PR #56 | `88c2a299` | **MERGED** | R7.5 baseline sync, `DEF-R75-01`, `verify-word-cover.ts`, `0030–0032` | `0032_password_reset_tokens` | CI Green (6/6) | Approved |
| **`v8.0-S1`** | `feat/v8.0-s1` / PR #57 | `82704d6e` | **MERGED** | `TS-BLIND-SPOT`, `P0-01`, `P0-02`, `P0-04`, `P0-05`, `P1-15`, `P1-19`, `P1-21..24`, `SEC-P0-5`, `UX-P0-8`, `NET-P0-7`, `S-08`, `AI-ROUTER-2026`, `QA-FACTORY` | `0033_composite_indexes` (`62` tables) | CI Green (6/6); Vitest `1,729` passed, `qa:factory` PASS (`baselineDebt` `60 → 55`, `102/106` wired), live MySQL 8.4 + `/browser` QA PASS | `s1-verifier` Round 2: **PASS** (`0` blockers, `0` majors, `0` minors) |
| **`v8.0-S2`** | `feat/v8.0-s2` / PR #58 | base `82704d6e` | **COMPLETED** | `0034` (`+13` tables → `75`), `ADR-V8-SCOPE`, `CANONICAL_SAUDI_ROLES_18`, `ETEC 2026 Ed.2` (`49/50/52` + `1-5` + `Compliance-8`), `LOG-04/08/13/14/18/20/22/23/24/33/34`, `KS-15`, `M-09`, `M-10`, `P1-01/03/06/17/18`, `P2-01`, `SEC-SECRET-01` | `0034_v8_s2_core_schema` (`75` tables) | `tsc --strict` 0 errs, Vitest `1,792` passed (`0` failed, `177` files), Ops `10/10`, Release `32/32`, Browser specs `9/9` + `8/8`, `qa:factory` PASS (`baselineDebt` `55 → 50`, `103/106` live-wired), `standards-diff` PASS (`1447 v1` preserved), `drizzle-kit` 0 drift | `s2-verifier` Round 2: **PASS** (`0` blockers, `0` majors; 2 S3 hygiene notes) |
| `v8.0-S3` | `feat/v8.0-s3` | — | PLANNED | 8 official themes × 5 Layout Masters × 6 Certificate Structures (`S1..S6`) + Parametric Blueprint Engine (`75` Wave 1 blueprints) | TBD (`0035+`) | — | — |
| `v8.0-S4` .. `v8.3-S4` | Roadmap | — | PLANNED | Commercial SaaS Launch 1.0 (`v8.1`, incl. `s10a`/`s10b`), Market Dominance (`v8.2–v8.3`) | TBD | — | — |

---

## 3. Sprint `v8.0-S1` — Merged Track Ownership & Verification Evidence

Branch: `feat/v8.0-s1` → **MERGED via PR [#57](https://github.com/anas8273/sers-preview/pull/57) at `82704d6e`** (`s1-verifier` Round 2: PASS — 0 blockers, 0 majors, 0 minors; 6/6 CI GREEN; live `/browser` QA PASS).

| Track | Agent | Status | Exclusive File Ownership | Deliverables |
| :--- | :--- | :---: | :--- | :--- |
| **Track A** | `s1-db-tsconfig` | **MERGED** | `tsconfig.json`, `client/src/pages/LoginPage.tsx`, `client/src/pages/RegisterPage.tsx`, `client/src/pages/UserDashboard.tsx`, `client/src/components/admin/**/*`, dead legacy files (`ecommerce`, unused `stores/*`, `i18n.ts`, `LanguageSwitcher.tsx`), `drizzle/domain-core.ts`, `drizzle/schema.ts`, `drizzle/upgrade-orders.ts`, `drizzle/0033_*.sql`, `drizzle/meta/*`, `docs/v8/SPRINT_LEDGER.md`, `docs/v8/SPRINT_HANDOFF.json`, `docs/PRODUCTION_LAUNCH_RUNBOOK.md` | Remove all client source exclusions from `tsconfig.json`, delete proven-dead legacy files, fix TS strict errors in admin panels & `UserDashboard.tsx`, add 25 P0-05 composite DB indexes in canonical migration `0033_composite_indexes.sql` + snapshot, verify `drizzle-kit check` & MySQL 8.4 `migrate`, initialize v8 sprint memory files & align standalone boot runbook. |
| **Track B** | `s1-backend-sec` | **MERGED** | `server/_core/{index,env,http-security}.ts`, `scripts/operations/{entrypoint,release-preflight}.mjs`, `server/auth-standalone.ts`, `server/password-reset-service.ts`, `server/email-service.ts`, `server/upload-{intent-db,scanner,reception-service}.ts`, `server/{domain,notification,account,assignment}-db.ts`, `server/{assignment,upgrade}-router.ts`, `server/upgrade-service.ts`, `server/routers.ts`, `server/ai-router-2026.ts`, `server/ai-provider-adapter.ts`, `server/v8-s1-security-boot.test.ts` | Standalone production boot (`SEC-P0-5`), `Permissions-Policy` camera/mic (`UX-P0-8`), async `scrypt` + two-phase DB-backed `auth_rate_limits`, RTL transactional `email-service.ts` (`S-08`), upload quarantine sweeper + 120s stream timeout / 150s lease + 25 MP raster cap (`P0-01`/`P0-02`), `getAssetUsageForUser` OOM fix (`P1-19`), `notification-db` / `assignment-db` / fail-closed `upgrade` IDOR fixes (`P1-15`/`P1-22`), unified `ai-router-2026.ts` with abort cancellation, security/boot test suite. |
| **Track C** | `s1-qa-factory` | **MERGED** | `scripts/qa/{check-arabic-ux-lint.mjs,check-live-wiring.mjs,bootstrap-vm-qa-tools.sh,qa-factory.test.ts}`, `package.json` (additive QA scripts only), `vitest.config.ts` | Arabic UX & Saudi terminology linter (`lint:arabic-ux`, `0` new errors, `baselineDebt` tightened `60 → 55`), BFS live-wiring reachability guard (`lint:wiring`, `0` unwired modules, `102/106` reachable), idempotent VM QA Factory bootstrap script, unit tests (`qa-factory.test.ts`) + Vitest config wiring. |
| **Track D** | `s1-frontend-p0` | **MERGED** | `client/src/{main.tsx,const.ts}`, `client/src/lib/{client-image-compress.ts,v8-s1-frontend.test.ts}`, `client/src/components/PrivateEvidenceUpload.tsx`, `client/src/pages/AdminDashboard.tsx` | Fix 401 standalone redirect dead-end (`P0-04`), `splitLink` unbatched heavy routes (`NET-P0-7`), client-side `<= 6 MP` photo compression + HEIC guard (`P0-02`), `AdminDashboard` pagination/labels/a11y/strict-HTTPS-proof/localized-history fixes (`P1-21`/`P1-23`/`P1-24`), unit tests. |

### Verified Evidence (`v8.0-S1`)

- **`s1-verifier` Round 2:** **PASS (`0` blockers, `0` majors, `0` minors)** — all 2 Round 1 majors and 6 minors resolved and verified; PR #57 merged with 6/6 required CI checks GREEN.
- **Test & Static Gates:** `1,729` Vitest tests passed (`0` failed, `173/173` files), `10/10` operations tests, `32/32` release tests, `25` composite MySQL 8.4 indexes (`0033_composite_indexes.sql`), `0` TS strict errors (all client blind spots removed), `0` new Arabic UX lint errors (`baselineDebt` tightened `60 → 55`), `0` unwired modules (`102/106` reachable), `standards-diff` PASS (`historicalCyclePreserved=true`).
- **Live `/browser` QA (`http://localhost:3456`):** Desktop (`1440×900`), Tablet (`768×1024`), Mobile (`390×844`) — `0` JS errors, `0` 5xx errors, `0` horizontal overflow; end-to-end standalone `/register` + `/login?returnTo=...` + logout + `/admin` non-admin denial **PASS**.

---

## 4. Sprint `v8.0-S2` — Completed Track Ownership & Verification Evidence

Branch: `feat/v8.0-s2` (forked from `main` @ `82704d6e`) — **COMPLETED (`s2-verifier` Round 2: PASS — 0 blockers, 0 majors; all 7 Round 1 blockers, 2 majors, and minors closed).**

| Track | Agent | Status | Exclusive File Ownership | Deliverables |
| :--- | :--- | :---: | :--- | :--- |
| **Track A** | `s2-core-schema` | **COMPLETED** | `drizzle/school-spine.ts`, `drizzle/tokens-channels.ts`, `drizzle/evidence-interlink.ts`, `drizzle/saas-ops.ts`, `drizzle/schema.ts`, `drizzle/relations.ts`, `drizzle/0034_v8_s2_core_schema.sql`, `drizzle/meta/{0034_snapshot,_journal}.json`, `shared/role-pack-registry.ts`, `docs/v8/ADR-V8-SCOPE.md`, `server/v8-s2-schema.test.ts` | `13` new MySQL 8.4 tables (`school_academic_years`, `school_sections`, `student_rosters`, `staff_assignments`; `external_action_tokens`, `whatsapp_dispatch_templates`, `shared_device_sessions`; `evidence_capture_inbox`, `evidence_multi_standard_links`; `organization_governance_settings`, `feature_flags`, `support_tickets`, `saas_announcements`) → **`75`** cumulative tables (`61` remaining to `136`-table ceiling), `0` Drizzle drift, `CANONICAL_SAUDI_ROLES_18` mapping all 18 roles onto 24 legacy entries, locked `ADR-V8-SCOPE.md`, schema contract tests. |
| **Track B** | `s2-etec-governance` | **COMPLETED** | `shared/self-evaluation.ts`, `server/self-evaluation-db.ts`, `server/review-output-db.ts`, `server/specialist-privacy.ts`, `server/certificate-lifecycle.ts`, `server/account-db.ts`, `server/public-output-service.ts`, `server/school-modules-router.ts`, `server/routers.ts`, `scripts/qa/{check-live-wiring.mjs,qa-factory.test.ts}`, `server/v8-s2-etec-governance.test.ts`, `server/{domain-integration,m5b-contracts,user-profile-private-vault}.test.ts` | Non-destructive ETEC 2026 Ed.2 (`public_49=49`, `early_childhood_50=50`, `private_international_52=52` + `1–5` Learner Rights + `Compliance-8` + `Delta` + Alternative Plan + `/100` readiness score) preserving `1447 v1`; `Asia/Riyadh` midnight deputy expiry (`LOG-13`) & superseded `V1` approval rejection (`LOG-14`); live-wired `specialist-privacy.ts` 403 guard (`LOG-08`); live-wired `certificate-lifecycle.ts` (strict issuer/org-admin/admin ownership + server-locked QR origin) removed from `lint:wiring` allowlist (`103/106` live-wired); hardened `transferOwnership` & shared-device `revokeAllSessions`; `P1-03` portfolio `introduction` preservation with `selectedItemIds`; `KS-15` no-account student exam token & DB-verified public survey ownership gates. |
| **Track C** | `s2-teacher-diag-calendar` | **COMPLETED** | `server/school-modules-db.ts`, `server/m7a-diagnostics-db.ts`, `shared/saudi-calendar-2026.ts`, `shared/quran-guard.ts`, `shared/exam-logic.ts`, `server/v8-s2-teacher-logic.test.ts` | Fixed `school-modules-db.ts` Riyadh TZ deadlines & dynamic assignee `rolePackId` (`LOG-04`) plus `shiftCalendarHoliday` across active/draft/published plans (`LOG-18`); fixed `m7a-diagnostics-db.ts` absent/withdrawn/exempt exclusion, `program40`, `<60%` remedial trigger, full `DIAG-PLAN` CRUD & personal-scope ownership guard (`LOG-20`); created `shared/saudi-calendar-2026.ts` (`M-10` 2-track regional Saudi MoE calendar + 1441H M/27 retirement calculator), `shared/quran-guard.ts` (`M-09` zero Quranic hallucination guard), and `shared/exam-logic.ts` (Arabic MCQ `أ ب ج د`, NAT `100/د`, decimal essay points, unanswered detector). |
| **Track D** | `s2-frontend-p1` | **COMPLETED** | `client/src/components/{EtecReportImporterCard,SharedDeviceSessionBanner}.tsx`, `client/src/pages/{SharedPortfolio,PortfolioBuilder,PublicOutput,SmartCV,SchoolRadio,WorkDetail,WorkReportEditor,ExamBuilder,AccountHub}.tsx`, `client/src/pages/Modules/SupportModulesPage.tsx`, `shared/report-projection.ts`, `scripts/qa/check-arabic-ux-lint.mjs`, `client/src/lib/v8-s2-frontend.test.ts` | `EtecReportImporterCard.tsx` saves full rich v2 drafts for all 4 plans; `SmartCV.tsx` & `SchoolRadio.tsx` v2 draft contract, in-place `workId` updates & honest cloud retry (`P1-06`); `SharedPortfolio.tsx` in-place password retry, non-blocking clipboard toast & per-card `break-inside-avoid` (`P1-01`/`P2-01`); `PortfolioBuilder.tsx` & `PublicOutput.tsx` `introduction` alignment (`P1-03`); `WorkDetail.tsx` required `execution_proof` caption (`P1-17`); `WorkReportEditor.tsx` + `shared/report-projection.ts` bounded decimal preservation & archived read-only autosave lock (`P1-18`); `ExamBuilder.tsx` Arabic MCQ `أ ب ج د`, NAT `100/د`, decimal essays & unanswered warning; removed `SupportModulesPage.tsx` hardcoded secret default (`SEC-SECRET-01`); added `SharedDeviceSessionBanner.tsx` (`15m` idle / `2h` hard cap / sign-out-all) in `AccountHub.tsx`; paid down 5 Arabic UX lint debt entries (`baselineDebt` `55 → 50`). |

### Verified Evidence (`v8.0-S2`)

- **`s2-verifier` Round 2 (`#71`):** **VERDICT: PASS (`0` blockers, `0` majors)** — all 7 Round 1 blockers, 2 majors, and minors independently verified closed.
- **Static & Standards Gates:** `pnpm check` & `tsc --strict` (`0` errors); `pnpm check:standards-diff` **PASS** (`historicalCyclePreserved: true`, `moeEd2Audit.passed: true`, 8 models / 123 criteria / all weights 100%, `1447 v1` 48/51 intact); `pnpm qa:factory` **PASS** (`lint:arabic-ux`: `0` new errors, `baselineDebt` tightened `55 → 50`, `paidDown=0`; `lint:wiring`: **`103/106`** live-wired, `orphaned=0`, `scheduledFuture=3`, `staleAllowlist=0`).
- **Database Migration & Build:** `drizzle-kit check` & `generate` on MySQL 8.4 `sers_qa` — **0 drift** (`13` new tables in `0034_v8_s2_core_schema.sql` → **`75`** cumulative tables); `pnpm build` **PASS** (`dist/index.js` + `dist/public`, `0` errors).
- **Test Suites:** Full Vitest **`1,792` passed | `0` failed** (`177` passed files, `34` skipped `SERS_INTEGRATION=1` MySQL suites); Operations **`10/10`**; Release **`32/32`**; `tests/browser/public-output.mts` **`9/9`**; `tests/browser/platform-modules.mts` **`8/8`**.
- **Deferred Non-Blocking Notes:**
  1. `v8.0-S3` hygiene: `drizzle/tokens-channels.ts:99-102` MySQL nullable `organizationId` unique-index semantics for system-default WhatsApp templates in S3 service code.
  2. `v8.0-S3` hygiene: `server/routers.ts:1436,1480` validate active org membership on optional `organizationId` when `certificates.issueSingle` persists to MySQL in S3.
  3. `v8.0-S4` live `/browser` QA: `vitePluginManusRuntime` `unload` Permissions-Policy warning.
  4. `v8.0-S4` live `/browser` QA: GitHub button icon contrast on `/login`.

---

## 5. Next Sprint Entry Command (`v8.0-S3`)

Once `feat/v8.0-s2` merges into `main`:

```bash
git checkout main && git pull --ff-only
git checkout -b feat/v8.0-s3
cat docs/v8/SPRINT_HANDOFF.json
pnpm check && pnpm qa:factory && pnpm check:standards-diff
```

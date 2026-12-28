# ADR-V8-SCOPE: SERS v8 Architectural Scope, Database Ceiling & Standards Governance

- **Status:** Locked (Accepted — Sprint `v8.0-S2`)
- **Date:** 2026-12-28
- **Canonical Repository:** `anas8273/sers-preview` (GitHub Repo ID `1182003064`)
- **Active Sprint Baseline:** `v8.0-S2` (`0034_v8_s2_core_schema.sql`)

---

## 1. Decision Summary (Locked Boundaries)

| ID | Architectural Decision | Locked Contract |
| :--- | :--- | :--- |
| **ADR-V8-01** | **Scope Firewall (`CONV-10`)** | **«مولّد المبادرات الذكية» (Smart Initiatives Generator) stays separate** as an independent project; keep clean future integration boundaries without coupling into SERS v8 core. Deferred to `v9.0`: no-code `SchemaBuilder`, e-commerce cart/voting engine, full `EN i18n`, Microsoft SSO. Light luxury theme ships in `v8.0`; Dark Mode ships in `v8.2-S14`. |
| **ADR-V8-02** | **MySQL 8.4 Only (Zero PostgreSQL) & `136`-Table Ceiling** | **MySQL 8.4 (`InnoDB`, `utf8mb4_unicode_ci`) is the sole relational database engine** across all environments. Zero PostgreSQL, zero dual-dialect maintenance. Total v8 target ceiling is **`136` tables** (`62` R7.5 baseline + `62` v8 core/domain + `10` daily Saudi & SaaS ops + `2` evidence interlink bridge tables; absolute upper guard `136–139` with paperless/complex extensions). |
| **ADR-V8-03** | **Phased Parametric Smart Documents (`75 → 114 → 136`)** | All **`136` parametric smart document blueprints** across `10` Saudi school domains and `18` canonical school roles ship in three disciplined waves: **`75`** live in `v8.0-S3` (Alpha freeze) → **`114`** in `v8.1` (Commercial Launch 1.0) → **`136/136`** in `v8.2`, powered by `8` unified Saudi visual themes × `5` Layout Masters × `6` Certificate Structures (`S1..S6`). |
| **ADR-V8-04** | **Non-Destructive ETEC 2026 Ed.2 (`49 / 50 / 52`) Preserving `1447 v1`** | ETEC 2026 Edition 2 adds versioned school tracks — **`public_49`** (`49` government school indicators), **`early_childhood_50`** (`50` early childhood / KG indicators), and **`private_international_52`** (`52` private & international school indicators) — plus **`1–5` Learner Rights**, **`Compliance-8`**, cycle-to-cycle **`Delta`**, and the **Alternative Improvement Plan**. Existing historical `1447` (`v1`) standards and completed cycles are **immutable** (`pnpm check:standards-diff` enforces `historicalCyclePreserved: true`). |
| **ADR-V8-05** | **Option A Single Canonical Repository (`anas8273/sers-preview`)** | Continue directly on `anas8273/sers-preview` (GitHub Repo ID `1182003064`) with **zero** new repository creation. Keep all `9` repo-bound release/portability contract files and all `4` GitHub Actions workflow IDs (`356759996`, `357137371`, `379201327`, `399003176`) 100% intact. Merge PRs via Merge Commit or Squash — **never** multi-commit rebase (protects `scripts/release/github-evidence.mjs:107`). |
| **ADR-V8-06** | **Canonical Saudi Role Unification (`18` Roles ↔ `24` Registry Entries)** | `CANONICAL_SAUDI_ROLES_18` in `shared/role-pack-registry.ts` explicitly maps all **`18` named Saudi school roles** (the `16` core roles plus v8 additions `pe-teacher` and `career-guidance`) onto all **`24` existing registry entries** (`16` primary `ROLE_PACK_IDS` + `3` `ROLE_PACK_ALIAS_IDS` + `5` `TEAM_PACK_IDS` `T-01..T-05`) and aligns with the `30` `SCHOOL_MODULE_METADATA` keys with zero breaking changes to legacy exports. |

---

## 2. Database Architecture & `v8.0-S2` Migration (`0034_v8_s2_core_schema.sql`)

### 2.1 Table Count Progression Under the `136`-Table Ceiling

| Phase | Schema Modules Added | Tables Added | Cumulative MySQL 8.4 Tables | Remaining Budget to `136` |
| :--- | :--- | ---: | ---: | ---: |
| `v7.5.0-baseline` / `v8.0-S1` (`0033`) | Baseline (`schema`, `domain-core`, `upload-intents`, `auth`, `ai`, `school-modules`, `upgrade-orders`) | `62` | **`62`** | `74` |
| **`v8.0-S2` (`0034`)** | `school-spine.ts` (`4`), `tokens-channels.ts` (`3`), `evidence-interlink.ts` (`2`), `saas-ops.ts` (`4`) | **`+13`** | **`75`** | **`61`** |
| `v8.1–v8.3` Planned | OMR, Health, PE, Timing, Exam Proctor, Daily Tools, Commercial ZATCA/Coupons, SERS-PLAY/3D | `≤ +61` | **`≤ 136`** | `0` |

### 2.2 Non-Destructive Collision Avoidance (`school_academic_years` vs `academic_years`)

- The legacy table `academic_years` in `drizzle/domain-core.ts` already owns 7 active foreign-key relationships (`academic_terms`, `work_items`, `diagnostic_pairs`, `school_module_records`, `specialist_records`, `wait_duty_records`, `work_assignments`) and enforces the personal-vs-organization ownership `CHECK` constraint.
- Therefore, `drizzle/school-spine.ts` introduces **`school_academic_years`** (with optional `coreAcademicYearId` FK bridging to `academic_years.id`), leaving `drizzle/domain-core.ts` and all historical records 100% untouched while delivering Saudi Hijri labels, `calendarRegion` (`western_makkah_madinah_jeddah_taif` vs `general_kingdom`), and `hijriDayOffset`.

### 2.3 Privacy, Security & Governance Invariants Embedded in `0034`

1. **PDPL Pseudonymous Student Spine (`student_rosters`):** Stores pseudonymous `studentCode`, SHA-256 `guardianPhoneHash`, and non-diagnostic boolean flags (`hasMedicalFlag`, `hasSpecialEdFlag`) — never raw medical diagnoses or national IDs.
2. **Hashed Zero-Account Tokens & Shared PC Safety (`tokens-channels.ts`):** `external_action_tokens.tokenHash` and `shared_device_sessions.sessionTokenHash` store only SHA-256 digests with strict expiry, max-use caps, revocation timestamps, `15`-minute idle lock, and `120`-minute hard cap.
3. **D007 / BR01 Evidence Interlink Bridge (`evidence-interlink.ts`):**
   - `evidence_capture_inbox` stages pending operational receipts for explicit educator triage (`D007` — never silently fabricating evidence).
   - `evidence_multi_standard_links` enables *"One Evidence Counts Twice"* across `moe_teacher_1447`, `etec_2026_v2`, `compliance_8`, and `learner_rights_5`, while composite unique index `evid_multi_std_no_dup_ind_uq` on `(organizationId, workItemId, framework, standardCode, indicatorCode)` strictly blocks duplicate double-counting on the exact same indicator.
4. **School Governance & Multi-Tenant SaaS Control Plane (`saas-ops.ts`):** `organization_governance_settings` centralizes `hijriDayOffset`, `schoolGenderMode`, `calendarRegion`, `complexMode`, `numeralMode`, and `etecTrack`; `feature_flags`, `support_tickets`, and `saas_announcements` establish the `S-01 / S-02 / S-07` SaaS operational backbone.

---

## 3. Verification Gates Enforced on Every Schema & Standards Change

1. `pnpm exec drizzle-kit generate` — second consecutive run MUST report `No schema changes, nothing to migrate`.
2. `pnpm exec drizzle-kit check` — MUST exit `0` with zero journal/snapshot drift.
3. Live MySQL 8.4 `pnpm exec drizzle-kit migrate` + `assertSupportedSchema` (`scripts/operations/release-contract.mjs`) — exact migration history and column-level schema contract parity.
4. `pnpm check:standards-diff` — MUST preserve `historicalCyclePreserved: true` for `1447 v1`.
5. `pnpm exec vitest run server/v8-s2-schema.test.ts server/m8-contracts.test.ts server/m9-contracts.test.ts` — 100% green.

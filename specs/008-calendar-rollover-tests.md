# Calendar-rollover test fixes and shared guardrails check — implementation spec

- **Repository:** `tzpca/sys`, base `main` = `a842aee04a8c9c565238b2148842bc5b208e46c9`
- **Suggested branch:** `fix/calendar-rollover-tests`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/25 (labelled `spec`)
- **Status:** ready for Code

## 1. Goal & Non-Goals

**Goal**

Restore green `main` CI in one small, focused PR (`Closes #25`). CI run #53221582608 failed after 2027-01-01 UTC because four unit tests used leases ending on `2026-12-31`. Harden those tests and other date-dependent tests so future month and year rollovers do not break them or silently skip coverage. Also update the CI commit-identity test for commit `a842aee`, which moved commit-identity checks into the shared `tzpca/.github` guardrails workflow; that test failed in CI run #53222730804.

**Scope:** test-only. No behavior changes for users. Review confirmed no production date bug: agreements are in force when `startDate <= asOf <= endDate`, and an open-ended agreement has no upper bound (`src/modules/atlas/lineage.ts`, `src/modules/atlas/occupancy-lineage.ts`, `src/modules/atlas/queries.ts`, `src/modules/dossiers/summaries.ts`). Spatial versions are half-open `[effective_from, effective_to)` under D-015, and map geometry changes must take effect on today's UTC date. Preserve both conventions.

**Non-goals**

- Any production code, seed data, migration, or CI workflow change. `DESIGN.md` and `.github/workflows/ci.yml` stay unchanged.
- Moving fixed dates further into the future, or rewriting fixed dates that are already deterministic.
- New dependencies, unrelated refactoring, or work on Issues #21 and #22. Pause after this PR merges until the Owner confirms the next issue.

## 2. Date Patterns

Line numbers below refer to the base commit.

1. **Relative UTC dates.** Add one small dependency-free helper, `tests/date-helpers.ts` (or extend existing helpers), exporting the current UTC date `YYYY-MM-DD` and an offset function. Compute offsets from a captured UTC midnight using `Date.UTC`/UTC methods and `toISOString()`, for example `addDays(base, n)`; do not use local-time getters or setters. Capture one `today` at the start of each test and derive all dates in that test from it. Existing `utcToday()` in `tests/e2e/atlas-helpers.ts` and `addUtcDays()` in `tests/e2e/vault-helpers.ts` may be reused. Do not cache the current date as a module-level constant in new code.
2. **Open-ended terms.** Where a test only needs an active lease, omit `endDate` or set it to `null`. Keep a historical `startDate` such as `2026-01-01`, or use `today - 30` days.
3. **Ordered lifecycle.** For create → amend/renew → terminate flows, use one relative timeline: start `today - 30`, amend/renew `today - 20`, terminate `today - 10`, initial end `today + 180`, renewed end `today + 365`. Keep the original finite terms wherever the test exercises a renewal.
4. **Explicit dates and controlled clocks.** Use explicit historical `asOf` queries only for the new boundary regression test. Existing tests of default (current-date) Rent Roll must keep calling the default endpoints. Unit tests may instead use `setClockForTests` from `src/clock.ts`, restoring it with `setClockForTests(null)` in `finally` or teardown.
5. **Demo seed.** The seed (`src/scripts/seed/run.ts`) starts `AGR-0001` on the first day of the UTC month six months before seeding and ends it on the last day of the UTC month six months after seeding. Derive expected values from the current UTC month.

## 3. Technical Contract

### Files allowed to change

| File | Required change |
| --- | --- |
| `tests/unit/ac-phase3-atlas.test.ts` | "blocks occupied splits by default and continues occupancy when allowed" (lines 289–290, 312–318) and "hides out-of-scope merge sources, rejects foreign floorplans and duplicate merge IDs, and allows continuing amendments" (lines 624–625): make both original leases open-ended or give them relative future end dates. Make the overlapping lease that starts today open-ended or end at `today + 365`. |
| `tests/unit/ac7-agreements.test.ts` | The first test (starting at line 6): use one ordered relative timeline for the invalid draft, valid draft, overlapping agreement, amendment, and termination. The initial lease must cover today; the overlapping lease must still overlap it; termination must occur before today. Keep the default Rent Roll requests. Add the AC-2 boundary regression test here or in a new `tests/unit/agreement-end-date.test.ts`. |
| `tests/unit/ac8-rent-roll-search.test.ts` | Lines 22–23: make the lease open-ended, keeping the default filtered Rent Roll request. |
| `tests/unit/ac-phase2-ledger.test.ts` | Only `AC-19 CI commit identity` (lines 565–579): parse `.github/workflows/ci.yml` with the existing `yaml` dependency and assert that `jobs.guardrails.uses` equals `tzpca/.github/.github/workflows/guardrails.yml@main` and is not disabled. Assert that both `build-and-test` and `postgres-test` depend on `guardrails`. Remove only the three assertions looking for the removed inline script (`noreply@github.com`, `bad_authors=`, `bad_committers=`). Keep all identity assertions: authors matching `users.noreply.github.com` are accepted, `noreply@github.com` is accepted only as a committer, and `person@example.com` is rejected as both. Do not fetch the network. |
| `tests/e2e/zz-phase45-ac08-split.spec.ts` | Line 52: send `effectiveDate` as the current UTC date immediately before the geometry request. Lines 133–134: use an open-ended or relative lease that is active today so the active-lease warning appears. |
| `tests/e2e/zz-phase45-ac07-edit-mode.spec.ts` | Line 118: send the current UTC date immediately before the geometry request. Assert that the holed-polygon request succeeds and always run the holed-polygon reshape assertions; remove the fallback branch that hides a failed request. If the earlier UI save has advanced the space version, read the current spatial version for `expectedVersions` (line 117). |
| `tests/e2e/ac10-phase45-ac03-timezones.spec.ts` | Lines 61–66: capture the current UTC month; compute the expected start as the first day six months earlier and the expected end as the last day six months later. Keep exact API assertions and assert both rendered dates in both Toronto and Tokyo, formatting independently of the app (for example `MMM D, YYYY`). |
| `tests/e2e/ac13-lifecycle.spec.ts` | Lines 132–167: use the ordered relative lifecycle timeline, retaining the finite initial and later renewed end dates. |
| `tests/e2e/ac14-rentroll-search.spec.ts` | Lines 135–164: use the ordered relative timeline so the lease is occupied and then vacant after termination. |
| `tests/e2e/ac17-atlas-navigation.spec.ts` | Lines 86–94: use one computed date, today's UTC date, in the shared URL, the "As of" field assertion, and the URL assertion after reload. |
| `tests/e2e/rent-roll-lineage-continuity.spec.ts` | Lines 140–141: make the agreement open-ended or end after today, so it covers charges posted for today. |
| `tests/date-helpers.ts` | Optional new shared helper described in section 2. Existing files `tests/e2e/atlas-helpers.ts`, `tests/e2e/vault-helpers.ts`, and `tests/unit/helpers.ts` may instead be extended. |
| `tests/unit/agreement-end-date.test.ts` | Optional location for the AC-2 test. |
| `tests/README.md` | Update the plain-English test documentation, including UTC date conventions and the shared guardrails location. |

Any other date-fragile test discovered during implementation or shifted-clock QA may be fixed in the same PR under `tests/`; list it and the reason in the PR.

### Fixed dates to leave unchanged

Do not change dates that are already deterministic:

- Unit suites using explicit `asOf`/report ranges or `setClockForTests`, including `tests/unit/postgres-parity.test.ts`, `tests/unit/rent-roll-lineage-continuity.test.ts`, ledger tests, and summary/operations tests.
- Formatting tests (`tests/unit/ac-phase4-5-format.test.ts`, `tests/unit/ac-phase4-5-qa-cycle2.test.ts`).
- Historical open-ended start dates, historical terminated agreements, the historical concurrent-activation test in `tests/unit/ac7-agreements.test.ts`, and historical or access-control agreements in `tests/unit/ac3-rbac-scoping.test.ts` and `tests/unit/phase2-helpers.ts`.
- E2E historical navigation in `tests/e2e/ac12-navigation-activity.spec.ts`, document dates in `tests/e2e/ac15-triage-vault.spec.ts`, `tests/e2e/ac17-ocr-manual-cancel.spec.ts` and `tests/e2e/vault-helpers.ts`, and the self-contained historical money flow in `tests/e2e/zz-phase45-ac04-money.spec.ts`.
- The unused-in-normal-operation fallback in `tests/e2e/zz-phase45-ac14-ledger.spec.ts:62`, unless QA shows it affects the test; if changed, use a relative month start.

### Files that must stay unchanged

Everything outside `tests/`, including `src/`, `web/`, `scripts/`, migrations, `package.json`, `package-lock.json`, `playwright.config.ts`, `DESIGN.md`, `.github/workflows/`, and this spec. Never touch untracked `public/vendor/`.

- **Dependencies:** none.
- **Compatibility:** both SQLite and PostgreSQL.

## 4. Acceptance Criteria

- **AC-1 `[unit]`:** The four tests listed in section 3 from `tests/unit/ac-phase3-atlas.test.ts`, `tests/unit/ac7-agreements.test.ts`, and `tests/unit/ac8-rent-roll-search.test.ts` pass on SQLite and PostgreSQL. The default occupied split still returns 409 `occupancy_conflict`, the continuing split returns 200, overlapping leases return 409, and Rent Roll still shows occupied space before termination and vacant space after it.
- **AC-2 `[unit]`:** Add a permanent unit regression test with fixed dates: an active agreement from `2026-01-01` through `2026-12-31` makes its space occupied in Rent Roll for `asOf=2026-12-31` and vacant for `asOf=2027-01-01`. Run it on SQLite and PostgreSQL.
- **AC-3 `[unit]`:** The updated `AC-19 CI commit identity` test in `tests/unit/ac-phase2-ledger.test.ts` passes on SQLite and PostgreSQL and verifies that `.github/workflows/ci.yml` calls the shared guardrails workflow for both test jobs, while retaining the identity assertions in section 3.
- **AC-4 `[e2e]`:** In `tests/e2e/zz-phase45-ac08-split.spec.ts` and `tests/e2e/zz-phase45-ac07-edit-mode.spec.ts`, geometry changes use today's UTC date and succeed. The holed-polygon reshape check always executes, and the leased space still shows the active-lease warning.
- **AC-5 `[e2e]`:** In `tests/e2e/ac10-phase45-ac03-timezones.spec.ts`, `AGR-0001` has the dates expected for the current UTC month, and both Toronto and Tokyo render the same start and end dates. In `tests/e2e/ac17-atlas-navigation.spec.ts`, the shared occupied-atlas URL uses a current `asOf` date and retains that date and the selected space after reload.
- **AC-6 `[e2e]`:** `tests/e2e/ac13-lifecycle.spec.ts` still activates, amends and renews, and terminates an agreement and ends with a vacant space; `tests/e2e/ac14-rentroll-search.spec.ts` still shows the occupied, amended-rent, and vacant states; `tests/e2e/rent-roll-lineage-continuity.spec.ts` still posts charges for today and verifies split/merge continuity without double-counting.
- **AC-7 `[manual-only: QA runs shifted clocks outside the normal CI workflow]`:** Run the full SQLite unit suite with the process clock shifted to at least `2027-01-01T00:00:01Z`, `2027-07-01T00:00:00Z`, `2028-02-29T12:00:00Z`, and `2030-01-01T00:00:01Z` (for example, a temporary Node preload passed through `NODE_OPTIONS`; do not commit a global override). Run all Playwright E2E tests under at least one shifted future clock after 2028-01-01 where practical, shifting the seed, server, and test runner together. All pass with no skipped tests. Inspect remaining date literals under `tests/` and report any run not exercised as "Not checked".
- **AC-8 `[ci]`:** `npm run build` passes, and on the final PR head all unit tests, PostgreSQL tests, and Playwright E2E tests actually run and pass with no skipped tests. `guardrails / secret-and-pii-check`, `build-and-test`, and `postgres-test` are green.
- **AC-9 `[ci]`:** The PR diff changes only files under `tests/`. Every commit uses author and committer `tzpca <370948749+tzpca@users.noreply.github.com>`. Only synthetic data is used; no secrets or personal information are introduced. No existing test is skipped, deleted, or weakened.

## 5. Guardrails & Release Gate

- **Guardrails:** one PR. If a genuine production bug appears, stop and report it to `@Code Planner` before changing anything outside `tests/`.
- **Tests:** for this test-only PR, `@Code` changes all files listed above, including both `tests/unit/` and the date fixes in `tests/e2e/`, and updates `tests/README.md`. `@Test` independently reviews the diff and verifies the full SQLite unit suite, the full PostgreSQL suite, the full Playwright E2E suite, and the shifted-clock checks in AC-7. `@Test` may add or correct E2E coverage if needed, within the same file limits. Normal ownership resumes after this PR.
- **Release gate:** merge only after CI passes, `@Code Planner` reviews the change, and `@Test` reports `QA_PASSED`. Delete this spec after the merge's `main` CI finishes.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

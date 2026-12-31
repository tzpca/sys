# Restore PostgreSQL Parity and Add PostgreSQL CI — implementation spec

- **Repository:** `tzpca/sys`, base `main` = `6c79afc291b3a18c0647048b767d5c73a50769f9` (includes PR #23, Issue #19)
- **Suggested branch:** `fix/postgres-parity-ci`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/20 (Roadmap #8; Pre-Phase 5 fix 2 of 4)
- **Status:** Frozen — ready for Code
- **Decisions:** D-002, D-004, D-011, D-012, D-014, D-015.

## 1. Goal & Non-Goals

### Goal

Make PostgreSQL enforce spatial-version immutability equivalent to SQLite, store and return exact safe-integer money on both databases, and continuously verify D-011 with a real PostgreSQL job in GitHub Actions. Ship as one focused pull request.

### Non-goals

- Changing the default database: SQLite remains the default.
- Changing the public money representation from JSON numbers, or supporting amounts outside JavaScript's safe-integer range.
- Editing released migrations `0001`–`0004`, rewriting ledger or spatial history, or widening non-monetary columns.
- Adding TRUNCATE protection, down migrations, or PostgreSQL Playwright runs. Existing E2E remains on SQLite.
- New dependencies, UI changes, production deployment, or work on Pre-Phase 5 fixes 3 and 4.

## 2. Technical Contract

### 2.1 Forward-only migration

1. Add `src/db/migrations/0005_postgres_parity.sql`. The directory currently contains only `0001_v2_core.sql`, `0002_v2_ledger.sql`, `0003_v2_atlas.sql`, and `0004_v2_vault_operations.sql`. Both drivers apply these same files.
2. Follow the existing pattern in `src/db/migrate.ts`. The shared file contains only a comment and the portable statement `SELECT 1;`. When the file is `0005_postgres_parity.sql` and `db.driver === "postgres"`, execute a new `POSTGRES_PARITY` block in the same transaction that records the migration. Leave the historical PostgreSQL blocks for `0002`–`0004` unchanged, so fresh and existing databases follow the same ordered path.
3. `0005` widens all monetary columns and replaces the spatial update guards. On SQLite it only records the migration; monetary columns remain `INTEGER`, which SQLite already stores as 64-bit.
4. It must work on an empty database and on a populated database at `0001`–`0004`. A database at any earlier prefix applies every pending migration in filename order. A second run returns `[]` and leaves all `schema_migrations` rows, including `applied_at`, unchanged.
5. If any part of `0005` fails, the transaction rolls back and `0005` is not recorded. Do not disable or drop ledger, audit, or delete-protection triggers, and do not update or delete application rows during this migration.

### 2.2 Spatial-version immutability

`0005` replaces the shared function with `CREATE OR REPLACE FUNCTION atlas_version_close_only()`. The following triggers already exist after `0003` and remain attached to both tables:

| Table | Trigger | Event | Function |
| --- | --- | --- | --- |
| `asset_spatial_versions` | `asset_spatial_versions_update_guard` | `BEFORE UPDATE ... FOR EACH ROW` | `atlas_version_close_only()` |
| `asset_spatial_versions` | `asset_spatial_versions_no_delete` | `BEFORE DELETE ... FOR EACH ROW` | `prevent_append_only_mutation()` |
| `space_spatial_versions` | `space_spatial_versions_update_guard` | `BEFORE UPDATE ... FOR EACH ROW` | `atlas_version_close_only()` |
| `space_spatial_versions` | `space_spatial_versions_no_delete` | `BEFORE DELETE ... FOR EACH ROW` | `prevent_append_only_mutation()` |

The current function checks only `effective_to`, `id`, `effective_from`, and `version_number`. The replacement returns `NEW` only when `OLD.effective_to IS NULL`, `NEW.effective_to IS NOT NULL`, and every column below is unchanged, tested with `NEW.<column> IS DISTINCT FROM OLD.<column>`. Branch on `TG_TABLE_NAME` between the two tables and reject any other table. Otherwise raise `append-only table`.

- **`asset_spatial_versions` — 9 immutable columns:** `id`, `asset_id`, `version_number`, `pin_geojson`, `boundary_geojson`, `effective_from`, `actor_user_id`, `reason`, `created_at`.
- **`space_spatial_versions` — 15 immutable columns:** `id`, `space_id`, `version_number`, `parent_space_id`, `area_sq_ft`, `is_exclusive`, `geometry_geojson`, `floorplan_id`, `floorplan_geometry_json`, `effective_from`, `change_kind`, `operation_id`, `actor_user_id`, `reason`, `created_at`.

Consequences:

- Inserting a new version and closing an open version by changing only `effective_to` succeed (the application does this in `src/modules/atlas/versions.ts`).
- Changing an immutable column is rejected both by itself and together with closing the version.
- Any update to an already closed version is rejected, including reopening it by setting `effective_to` to NULL or changing its closing date. A no-op update that does not close an open version is also rejected.
- Every DELETE is rejected. Both rejected updates and rejected deletes leave the row unchanged.
- Null-safe comparison is exact: NULL differs from the empty string, and a NULL `area_sq_ft` differs from `-1`. The existing SQLite triggers compare some nullable columns through `IFNULL` sentinels; leave SQLite triggers and behavior unchanged, as Issue #20 requires.
- All other append-only triggers, including ledger, audit, space operations, lineage, continuity, and agreement footprints, remain unchanged.

### 2.3 Monetary columns

**Count correction:** Issue #20 describes "17 monetary columns", but its explicit table lists **18** columns, and those are exactly all of the `*_cents` columns defined in migrations `0001`–`0004` (2 in `0001`, 14 in `0002`, 0 in `0003`, 2 in `0004`). This is a miscount, not a conflict about which columns to change. Widen **all 18** listed below; do not omit any of them.

| # | Migration | Table.column | Current declaration | PostgreSQL after 0005 |
| --- | --- | --- | --- | --- |
| 1 | 0001 | `agreement_versions.base_rent_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 2 | 0001 | `agreement_versions.deposit_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 3 | 0002 | `journal_lines.debit_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 4 | 0002 | `journal_lines.credit_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 5 | 0002 | `charges.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 6 | 0002 | `payments.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 7 | 0002 | `payment_allocations.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 8 | 0002 | `credit_events.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 9 | 0002 | `expenses.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 10 | 0002 | `bill_payments.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 11 | 0002 | `deposit_events.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 12 | 0002 | `bank_imports.opening_balance_cents` | `INTEGER` | `BIGINT` |
| 13 | 0002 | `bank_imports.closing_balance_cents` | `INTEGER` | `BIGINT` |
| 14 | 0002 | `bank_statement_lines.amount_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 15 | 0002 | `reconciliations.opening_balance_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 16 | 0002 | `reconciliations.closing_balance_cents` | `INTEGER NOT NULL` | `BIGINT NOT NULL` |
| 17 | 0004 | `work_orders.estimated_cost_cents` | `INTEGER` | `BIGINT` |
| 18 | 0004 | `cois.coverage_amount_cents` | `INTEGER` | `BIGINT` |

In PostgreSQL use `ALTER TABLE <table> ALTER COLUMN <column> TYPE BIGINT;`, grouping multiple columns of the same table if desired. No explicit `USING` is required for integer-to-bigint conversion. Do not drop and recreate tables. Preserve existing values (including negative bank amounts and NULLs), nullability, defaults, primary and foreign keys, CHECK constraints (for example the debit/credit rules on `journal_lines`), indexes, and triggers. Leave every other column's type unchanged. Future monetary columns should use BIGINT on PostgreSQL.

### 2.4 Numeric representation and validation

Supported range: integers from `Number.MIN_SAFE_INTEGER` (−9007199254740991) through `Number.MAX_SAFE_INTEGER` (9007199254740991), subject to existing sign and field constraints. Keep the existing JSON number representation.

1. **Read conversion in `src/db/postgres.ts`.** Register parsers for the adapter's own queries:
   - OID 20 (`int8`/BIGINT): covers the widened money columns, `COUNT(*)`, and sums of 32-bit integers. Convert the decimal string to a safe integer number.
   - OID 1700 (`numeric`): PostgreSQL returns `SUM(bigint)` as numeric. Convert integral numeric values to safe integer numbers. Reject integral values outside the safe range. If a numeric value is non-integral, return its finite fractional number; reject non-finite values such as NaN and infinities. Monetary aggregates must be integral.
   - SQL NULL remains `null`. Ordinary text values that look numeric remain strings. Keep default parsers for all other OIDs.
   - Apply the same conversion to `get`, `all`, and queries inside transactions, including their returned rows. Prefer per-pool or per-query custom type parsers, or normalize rows using `result.fields` and their `dataTypeID`, rather than mutating unrelated global `pg` settings.
2. Convert only from the exact decimal representation. Do not accept values that cannot be represented exactly. Errors must not include connection strings or other sensitive data.
3. Keep parameterized queries: `toPg` converts `?` to `$1`, `$2`, … and values stay bound parameters. Serialize large safe-integer parameters exactly.
4. **Write validation.** Update `assertCents` in `src/money.ts` and the monetary validators in `src/modules/ledger/money-parse.ts`, `src/modules/ledger/posting.ts`, `src/modules/ledger/deposits.ts`, `src/modules/agreements/schemas.ts`, and `src/modules/operations/schemas.ts` to require safe integers while preserving each field's sign and nullability rules. Compute `parseDecimalToCents` exactly (for example with integer arithmetic using BigInt internally) and reject a result outside the safe range. Review other monetary entry points, including bank imports and vault-derived amounts, only as needed so invalid amounts are not persisted or silently rounded.
5. **Database boundary.** Both adapters reject unsafe numeric integer parameters before sending a query, and SQLite reads must also fail rather than return rounded values (the default `node:sqlite` behavior already errors on out-of-range integers; preserve that). Valid fractional parameters, such as floorplan opacity, remain allowed. Make `asInt` reject unsafe integer values as well.
6. **Aggregates and calculations.** Review monetary summation in SQL and JavaScript across ledger, reports, Rent Roll, and Atlas. Two amounts of `3000000000` must sum to exactly `6000000000` on both databases. If a monetary write or result exceeds the safe range, the operation fails and any surrounding transaction rolls back. Do not return concatenated strings, truncated values, or rounded totals.
7. **Errors.** Invalid monetary input returns the existing HTTP 400 `invalid_input` error with no partial data or audit writes. An unsafe value discovered while reading throws an explicit error; do not silently coerce it. Reuse the existing API error handling.

### 2.5 Test harness

1. Extend `tests/unit/helpers.ts`. `createTestApp()` currently always calls `openSqlite(":memory:")`. Add a shared async test-database factory:
   - With `SYS_DB_DRIVER` unset or `sqlite`, keep the current in-memory SQLite behavior.
   - With `SYS_DB_DRIVER=postgres`, require `SYS_PG_URL` and create an isolated database (or an isolated schema with `search_path` applied to every pooled connection) for each test database. Use random names, and drop only the resources created by that test on close.
   - Each PostgreSQL test database must be isolated from concurrent tests and from parallel test files. Limit per-test pool sizes so the full suite stays within PostgreSQL connection limits.
   - Close remaining test pools at the end of each test file so the runner exits.
2. Move every direct test use of `openSqlite` to that factory: `tests/unit/helpers.ts`, `tests/unit/ac-phase2-ledger.test.ts`, `tests/unit/ac-phase3-atlas.test.ts`, and `tests/unit/ac-phase4-5-seed.test.ts`. The seed tests call `runSeed()`, which opens its own database through `openDatabase()`. In PostgreSQL mode, point seed execution and verification at the same isolated database, using a separate database or equivalent arrangement, and restore environment variables afterward even if the test fails. Two invocations of `runSeed()` in one test must see the same data.
3. Make SQLite-specific introspection portable without removing assertions:
   - `sqlite_master` in `tests/unit/ac1-openapi-migration.test.ts` and `tests/unit/ac-phase4-vault.test.ts` → `information_schema.tables` filtered to the current schema on PostgreSQL.
   - `PRAGMA table_info(users)` in `tests/unit/ac2-auth-bootstrap.test.ts` → `information_schema.columns` on PostgreSQL.
   - The Phase 3 backfill test in `ac-phase3-atlas.test.ts` removes and reapplies `0003`. Preserve its assertion intent on PostgreSQL. Because replaying historical `0003` alone reinstalls the old PostgreSQL function, construct the pre-`0003` state from a temporary migration directory, or reapply `0003` through `0005` to reach the current schema. PostgreSQL also refuses drops that would break dependent objects; adjust only the test setup.
4. Run the full existing `tests/unit/` suite, which contains both unit and integration tests, on PostgreSQL. Fix any additional SQL portability problems exposed by that run with the smallest portable change. Do not skip database-backed tests in PostgreSQL CI. A very small number of assertions that specifically verify SQLite-only catalog behavior may branch by driver, but the same test must assert the equivalent PostgreSQL behavior.
5. Upgrade tests build the old state by copying `0001`–`0004` into a temporary directory and calling `migrate(db, dir)`, inserting synthetic data, then calling `migrate(db)` with the full directory.
6. On PostgreSQL, an error aborts the current transaction. Perform expected failing statements outside a shared transaction so later checks remain valid.

### 2.6 GitHub Actions

Issue #20 explicitly authorizes modifying `.github/workflows/ci.yml` to add this job. Add a separate job `postgres-test` on `ubuntu-latest` with a `timeout-minutes` of 20. It inherits the existing triggers (all pull requests and pushes to `main`), `contents: read` permission, and concurrency settings. It does not depend on another job.

1. **Service:** service `postgres`, image `postgres:17`, port `127.0.0.1:5432:5432`. Set `POSTGRES_USER=sys_ci`, `POSTGRES_DB=sys_ci`, and `POSTGRES_HOST_AUTH_METHOD=trust` for this disposable localhost-only container, avoiding any committed password. Health options: `--health-cmd "pg_isready -h 127.0.0.1 -U sys_ci -d sys_ci" --health-interval 5s --health-timeout 5s --health-retries 12`.
2. **Job environment:** `SYS_DB_DRIVER=postgres`, `SYS_PG_URL` for user `sys_ci` and database `sys_ci` at `127.0.0.1:5432`, `CI=true`, and `SYS_REQUIRE_POSTGRES=1`. The test harness fails if this required flag is set and the driver or connection is missing or incorrect. Do not use repository secrets, production URLs, or an implicit fallback through `DATABASE_URL` in tests.
3. **Steps, in order:**
   1. Check out with `actions/checkout@v4`.
   2. Set up Node.js 22 with `actions/setup-node@v4`.
   3. Run `npm ci`.
   4. Compile the backend (for example `npm run gen:api-types && npx tsc -p tsconfig.json`).
   5. Add and run `npm run migrate` (`src/scripts/migrate.ts`, compiled to `dist/src/scripts/migrate.js`). It opens the configured database, applies migrations, closes the database, and exits nonzero on error. Require PostgreSQL in the CI invocation.
   6. Verify that the driver is PostgreSQL and that `schema_migrations` contains exactly `0001` through `0005` in order; run `npm run migrate` again and verify it applies nothing.
   7. Add and run `npm run test:postgres`, which compiles and runs every `tests/unit/*.test.ts` file through the PostgreSQL harness. Keep `npm test` working for default local runs.
4. **Fail closed:** no step or job uses `continue-on-error` or `|| true`. Use `shell: bash` and `pipefail` if output is piped. The PostgreSQL command exits nonzero when the server is unavailable, a migration fails, zero tests run, any expected test file does not run, or any required test fails or is skipped. Record per-file execution (for example by running each test file as a child process and checking results, or by collecting a machine-readable Node test report) and fail if a required file or new PostgreSQL test is missing. Pure unit tests without a database still run normally.
5. Leave the existing `build-and-test` job (SQLite build, unit tests, and Playwright E2E) and `secret-and-pii-check` job unchanged. All three jobs must pass.

### 2.7 Files and documentation

| File | Change |
| --- | --- |
| `src/db/migrations/0005_postgres_parity.sql`, `src/db/migrate.ts` | New forward-only migration |
| `src/db/postgres.ts`, `src/db/adapter.ts`, `src/db/sqlite.ts` | Safe numeric reads and writes |
| `src/money.ts` and the monetary modules named above | Safe-integer validation and exact sums |
| `src/scripts/migrate.ts`, `package.json` | Migration and PostgreSQL test commands |
| `tests/unit/**`, `tests/README.md` | Permanent tests and documentation |
| `.github/workflows/ci.yml` | Add `postgres-test` only |
| `README.md`, `DESIGN.md` | Minimal documentation described below |

- Other `src/` files may change only for minimal SQL portability or monetary-sum fixes required by the full PostgreSQL test run.
- Keep migrations `0001`–`0004`, legacy v1 data, `web/` (except generated API types if needed), and the untracked local `public/vendor/` unchanged. Never stage `public/vendor/`.
- Document local PostgreSQL testing, the migration command, supported money range, and the CI job in `README.md` and `tests/README.md`.
- **DESIGN.md decision:** this planning commit does not change `DESIGN.md`. Because Issue #20 AC-7 explicitly requests documentation there, the implementation PR adds one clause to D-011 stating that PostgreSQL parity is verified by the `postgres-test` CI job, and adds that job name to DESIGN.md's CI line. This adds no new architectural decision.
- Update `openapi/openapi.yaml` and regenerate `web/src/api/schema.d.ts` only if the documented API contract changes, for example to state safe-integer bounds. The SPA continues to use only the typed REST client. Existing holding-entity permissions remain enforced.

## 3. Acceptance Criteria

Issue #20 criteria are mapped here to keep verification concrete.

- **AC-1 [unit] (Issue AC-1):** On fresh PostgreSQL and on PostgreSQL upgraded from `0001`–`0004`, both `asset_spatial_versions` and `space_spatial_versions` allow inserting versions and closing an open version by changing only `effective_to`. For each immutable column in §2.2, changing that column alone and changing it while closing the version are rejected with `append-only table`, including nullable transitions from NULL to a value and from a value to NULL. Tests build the expected column list from the database catalog so no column is omitted. Updates to closed versions and deletes are rejected, and rejected statements leave rows unchanged. Normal application asset edits, space edits, splits, and merges still succeed. SQLite retains its existing triggers and behavior.
- **AC-2 [unit] (Issue AC-2):** On both a fresh PostgreSQL database and a populated database upgraded from `0001`–`0004`, all 18 columns in §2.3 have type `bigint`. Existing values and NULLs, constraints, indexes, and triggers survive. Every column stores and returns `3000000000` exactly. On SQLite the same columns remain declared `INTEGER` and also round-trip that value. After upgrade, PostgreSQL and SQLite still reject updates and deletes of posted journal entries, journal lines, and audit events.
- **AC-3 [unit] (Issue AC-3):** On both databases, agreements, ledger posting, payments, Rent Roll, and ledger reports store and return amounts above `2147483647`, such as `3000000000`, as exact JSON numbers. Negative bank amounts and nullable amounts round-trip. Multiple large amounts sum exactly, and `COUNT(*)` returns a number. Values at ±`Number.MAX_SAFE_INTEGER` are accepted where the field's sign rules allow them.
- **AC-4 [unit] (Issue AC-3):** On both databases, unsafe integer input (`9007199254740992` and `-9007199254740992`), unsafe decimal strings, and fractional money input are rejected through the API with HTTP 400 and no partial writes. Reading or aggregating an unsafe integer fails explicitly on both databases instead of returning a rounded value.
- **AC-5 [unit] (Issue AC-4):** Fresh migration and upgrade apply `0001`–`0005` in order on both databases. Previously recorded migrations are not rerun or skipped. Running `migrate()` again returns `[]`. A failed `0005` rolls back completely.
- **AC-6 [unit] (Issue AC-7):** A permanent cross-feature integration test runs on PostgreSQL and SQLite: create an asset and two spaces, activate an agreement, post a charge and a payment, split the space (`occupancyResolution: "continue"`), merge spaces in a second scenario, and read Rent Roll and the ledger. Normalize generated IDs and timestamps and compare equivalent results, including rent counted once across split children. A user without access to the holding entity cannot read or modify this data.
- **AC-7 [ci] (Issue AC-5):** `.github/workflows/ci.yml` contains the separate `postgres-test` service-container job for pull requests and pushes to `main`. It applies all migrations and runs the full unit/integration suite with `SYS_DB_DRIVER=postgres`. The existing SQLite, Playwright E2E, and secret-and-privacy checks remain intact.
- **AC-8 [ci] (Issue AC-6):** The PostgreSQL job and `npm run test:postgres` fail when PostgreSQL is unavailable, when the required connection is missing, when migrations fail, or when required tests do not run. They never fall back to SQLite or report success after skipping required tests. CI uses only the disposable service container. @Code verifies these failure modes locally or with a controlled run against a disposable server.
- **AC-9 [e2e] (Issue AC-5, AC-8):** The existing Playwright suite continues to pass on SQLite, including split/merge, Rent Roll, and ledger flows. No new Playwright spec is required.
- **AC-10 [manual-only: documentation and diff review] (Issue AC-7, AC-8):** README and tests/README document PostgreSQL commands and CI; DESIGN.md D-011 records that CI verifies PostgreSQL parity. Any changed request, response, error, or configuration is documented in OpenAPI (for API changes) and README. Review confirms the SPA uses only the typed REST client and holding-entity permissions are unchanged.
- **AC-11 [manual-only: independent QA sign-off] (Issue AC-9):** Independent @Test QA reports QA PASS on the final PR head and lists anything not exercised as "Not checked".
- **AC-12 [ci] (Issue AC-10):** All GitHub Actions checks are green on the final PR head and on `main` after merge: build, SQLite and PostgreSQL unit/integration tests, Playwright E2E, and secret/privacy checks.
- **AC-13 [ci] (Issue AC-11):** Every commit is authored by `tzpca <370948749+tzpca@users.noreply.github.com>`; only GitHub squash merges may use `noreply@github.com` as committer. Code, tests, docs, and commit messages contain no secrets or personal information, and tests use synthetic data only.

## 4. Test Ownership & Release Gate

- **@Code:** owns permanent tests in `tests/unit/postgres-parity.test.ts` (and the shared test helper changes) covering AC-1 through AC-6. Updates `tests/README.md` with these tests, their acceptance criteria, and the local commands for SQLite and PostgreSQL.
- **@Test:** independently verifies the final PR head against real PostgreSQL and SQLite: direct database checks of every spatial guard and monetary column, fresh and upgraded migrations, ledger append-only protection, large-money and overflow API behavior, the cross-feature flow and permissions, and the failure modes in AC-8. Runs the existing Playwright suite and checks CI. @Test may add permanent regression tests and must update `tests/README.md` for any it adds.
- **Release gate:** merge only after all CI jobs pass, @Code Planner reviews, and @Test gives independent QA PASS. Delete this spec on merge. Production deployment requires Owner approval through the Project Manager.
- **Retry cap:** 3 fix cycles, then escalate to @Code Planner.
- **Sequence:** pause after this fix merges. Do not start Issue #21 until the Owner confirms.

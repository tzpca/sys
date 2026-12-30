# Test Catalog

<!-- Starter template from tzpca/agent-config/templates/TESTS_README_TEMPLATE.md.
     Keep this file up to date in the same PR whenever permanent tests are
     added, changed, or removed. -->

Plain-English inventory of every permanent automated test that runs in GitHub
Actions CI for this repository.

## Permanent automated tests

| Test file | Type | What it verifies (plain English) | Owner |
| --- | --- | --- | --- |
| `.github/workflows/ci.yml` | CI | Tracked files contain no detected secrets or personal information | `@Code` |
| `.github/workflows/ci.yml` | CI | Commit authors and committers use GitHub noreply email addresses | `@Code` |
| `tests/unit/ac1-openapi-health.test.ts` | Unit | OpenAPI 3.1 contract is valid, documents every `/api/v1` endpoint, is served as JSON, and health returns `{ "status": "ok" }` | `@Code` |
| `tests/unit/ac2-money-migrations.test.ts` | Unit | Money is integer cents plus currency, floats are rejected, and migrations are idempotent with foreign keys on | `@Code` |
| `tests/unit/ac3-registry.test.ts` | Unit | Entities, all five property types, spaces, and tenants can be created, read, and updated; invalid input is 400 and unknown ids are 404 | `@Code` |
| `tests/unit/ac4-leases.test.ts` | Unit | Multi-space leases store terms, escalations, notices, CAM/NNN, and COIs; overlapping exclusive leases return 409 | `@Code` |
| `tests/unit/ac5-split-hierarchy.test.ts` | Unit | Splitting retires the parent, creates named children, returns 409 when retired or exclusively leased, and preserves historical records | `@Code` |
| `tests/unit/ac6-payments-deposits.test.ts` | Unit | Payments cover expected vs received statuses and methods including NSF with zero received; deposits support held/returned/applied; no billing endpoints exist | `@Code` |
| `tests/unit/ac7-expenses.test.ts` | Unit | Expenses support entity/property/space scope, categories, classifications, vendor fields, and allocations; allocations over 10000 bps return 400 | `@Code` |
| `tests/unit/ac8-dashboard.test.ts` | Unit | Dashboard KPIs are exact integers, NOI and net cash flow match the spec formulas, and filters work | `@Code` |
| `tests/unit/ac9-reminders.test.ts` | Unit | Reminders return lease expiration, notice windows, overdue rent, and COI expiry inside the window and exclude items outside it | `@Code` |
| `tests/unit/ac10-auth-bind.test.ts` | Unit | Optional bearer auth gates `/api/v1/*` except health, and the default bind host is `127.0.0.1` | `@Code` |

Independent black-box Playwright tests for AC-11, AC-12, and AC-13 belong in `tests/e2e/` and are owned by `@Test`. `npm run test:e2e` starts the built server on a temporary seeded database and runs Chromium tests under `tests/e2e/` when they are present.

## Manual-only or intentionally not automated

- AC-14: visual polish and keyboard/screen-reader spot check on physical mobile devices and in Safari/Firefox.

## How to run

- Unit tests: `npm test`
- End-to-end tests: `npm run test:e2e`
- CI workflow: `.github/workflows/ci.yml`

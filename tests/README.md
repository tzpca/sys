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
| `tests/unit/phase2-ac1-openapi-migration.test.ts` | Unit | Phase 2 OpenAPI documents map and geometry endpoints, and migration `002` preserves Phase 1 rows and is idempotent | `@Code` |
| `tests/unit/phase2-ac2-geometry-area.test.ts` | Unit | Geometry area is within 1% of spherical reference rectangles; invalid GeoJSON is 400; null clears geometry; unknown ids are 404 | `@Code` |
| `tests/unit/phase2-ac3-optional-geometry.test.ts` | Unit | Verbal spaces and legacy `geometryGeoJson` keep working; attaching geometry later preserves space id, leases, payments, expenses, and P&L | `@Code` |
| `tests/unit/phase2-ac4-split-geometry.test.ts` | Unit | Cut-line and explicit polygon splits retire the parent, keep child areas within 1%, preserve history, and keep the verbal split body | `@Code` |
| `tests/unit/phase2-ac5-map-features.test.ts` | Unit | Map features filter by entity, property, type, and retired flag, report occupancy and agreements, list unmapped spaces, and map config defaults to offline | `@Code` |
| `tests/unit/phase4-ac1-openapi-migration.test.ts` | Unit | Phase 4 OpenAPI documents vault, scan, and review endpoints, and migration `003` preserves Phase 1+2 rows and is idempotent | `@Code` |
| `tests/unit/phase4-ac2-storage-vault.test.ts` | Unit | Local storage uses opaque keys with no path traversal; vault upload validates category, MIME, and size; search, preview, download, and all six attachment types work; a mock adapter swaps in through DI | `@Code` |
| `tests/unit/phase4-ac3-ocr.test.ts` | Unit | Local heuristic OCR extracts integer-cent cheque, receipt/invoice, and lease/COI fields from text, PDF, and PNG metadata; a custom adapter swaps in through DI | `@Code` |
| `tests/unit/phase4-ac4-zero-autopost.test.ts` | Unit | Upload, scan, and reject create or resolve review items without changing payments, expenses, leases, COIs, or dashboard totals | `@Code` |
| `tests/unit/phase4-ac5-confirm-idempotent.test.ts` | Unit | Confirm posts a linked payment, creates a linked expense that updates dashboard P&L, updates lease/COI metadata, and returns 409 on duplicate confirm or confirm-after-reject | `@Code` |
| `tests/e2e/helpers.ts` | E2E | Shared Playwright helpers for console/page errors, `/api/v1` request checks, labels, overflow, and client-source scanning | `@Test` |
| `tests/e2e/map-helpers.ts` | E2E | Shared Playwright helpers for opening `#/map`, drawing, attaching, editing, splitting, and stubbing basemap tiles | `@Test` |
| `tests/e2e/ac11-mvp-flow.spec.ts` | E2E | Full MVP UI flow from entity through split, lease, partial and NSF payments, and expense, then dashboard KPIs, filters, and reminders | `@Test` |
| `tests/e2e/ac12-hierarchy-agreement.spec.ts` | E2E | Hierarchy tree shows active and retired spaces; space and lease rows open agreement detail that survives reload | `@Test` |
| `tests/e2e/ac13-theme-a11y-layout.spec.ts` | E2E | Theme switch updates CSS variables without API calls and persists; views fit 1280×800 and 390×844; keyboard, labels, text status, and safe DOM APIs | `@Test` |
| `tests/e2e/phase2-ac6-map-view.spec.ts` | E2E | Map tab loads self-hosted Leaflet, switches stubbed basemaps, applies filters, and shows mapped plus verbal-only spaces | `@Test` |
| `tests/e2e/phase2-ac7-map-geometry.spec.ts` | E2E | Attach geometry to a verbal space, edit vertices with persisted areas, and split a polygon while keeping lease and P&L history | `@Test` |
| `tests/e2e/phase2-ac8-map-status.spec.ts` | E2E | Map zones show text occupancy labels and dash styles; click-through matches Hierarchy, chooser, and vacant detail panel | `@Test` |
| `tests/e2e/phase2-ac9-map-theme-layout.spec.ts` | E2E | Theme switch restyles map controls, badges, and overlays; first-party source stays DOM-safe; map and Phase 1 views fit 1280×800 and 390×844 | `@Test` |
| `tests/e2e/document-helpers.ts` | E2E | Shared Playwright helpers for opening `#/documents`, uploading, searching, attaching, scanning, and reading dashboard or API snapshots | `@Test` |
| `tests/e2e/phase4-ac6-document-vault.spec.ts` | E2E | Documents nav badge, multi-category upload, search and filters, text/image/PDF preview, download headers, attach/detach, and unsupported-upload error text | `@Test` |
| `tests/e2e/phase4-ac7-ocr-review-confirm.spec.ts` | E2E | Cheque and receipt scans stay pending with unchanged P&L until confirm posts a linked payment and expense; reject leaves records untouched; duplicate confirm returns 409 | `@Test` |
| `tests/e2e/phase4-ac8-lease-coi-scan.spec.ts` | E2E | COI scan and confirm updates agreement insurer, policy, and expiry metadata and shows the source document on `#/agreements/:id` | `@Test` |
| `tests/e2e/phase4-ac9-documents-theme-layout.spec.ts` | E2E | Theme switch restyles Vault and Review Queue; `public/js/documents/` stays pure DOM; Vault, Preview, and Review Queue fit 1280×800 and 390×844 | `@Test` |

`npm run test:e2e` starts the built server on a temporary seeded database and runs Chromium tests under `tests/e2e/`.

## Manual-only or intentionally not automated

- AC-14 (`manual-only: requires real hardware/browsers outside Linux Chromium CI`): visual polish and keyboard/screen-reader spot check on physical mobile devices and in Safari/Firefox.
- Phase 2 AC-10 (`manual-only: requires real hardware/browsers and live public tile servers outside Linux Chromium CI`): visual inspection of live Street/Satellite tile imagery and touch polygon editing on physical mobile devices and in Safari/Firefox.
- Phase 4 AC-10 (`manual-only: requires real hardware/browsers outside Linux Chromium CI`): visual inspection of document preview and review form ergonomics on physical mobile devices and in Safari/Firefox.

## How to run

- Unit tests: `npm test`
- End-to-end tests: `npm run test:e2e`
- CI workflow: `.github/workflows/ci.yml`

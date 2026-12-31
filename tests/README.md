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
| `tests/unit/ac1-openapi-migration.test.ts` | Unit | OpenAPI 3.1 contract is valid and served as JSON, list endpoints paginate, and `0001_v2_core.sql` applies idempotently with foreign keys on | `@Code` |
| `tests/unit/ac2-auth-bootstrap.test.ts` | Unit | First-admin bootstrap, Argon2id hashes, HttpOnly SameSite=Lax session cookies, logout revocation, password-change session revoke, `/auth/me`, and MFA-ready user columns | `@Code` |
| `tests/unit/ac3-rbac-scoping.test.ts` | Unit | Every non-public `/api/v1` route returns 401 without a session, the role matrix is enforced, and scoped users never see out-of-scope records, activity `agreementId` events, shared-party roles in audit/activity payloads, or portfolio-inherited grants after removal | `@Code` |
| `tests/unit/ac4-audit.test.ts` | Unit | State-changing calls write scrubbed audit events with correlation IDs, party updates keep the pre-change snapshot and entity id, 500 responses hide internals, and audit visibility follows role rules | `@Code` |
| `tests/unit/ac5-assets-spaces.test.ts` | Unit | All six space types and recursive nesting work; cycles and cross-asset parents are rejected | `@Code` |
| `tests/unit/ac6-parties.test.ts` | Unit | Canonical parties keep contextual roles and duplicate detection flags normalized name or email matches | `@Code` |
| `tests/unit/ac7-agreements.test.ts` | Unit | Agreements reject float money, block overlapping exclusive occupancy including concurrent activation, append immutable versions, and release spaces on termination | `@Code` |
| `tests/unit/ac8-rent-roll-search.test.ts` | Unit | Rent Roll derives occupied and vacant rows with filters and area, Overview counts all spaces, search matches party roles only within the actor's visible entities, and a non-empty query returns only relevant permitted actions | `@Code` |
| `tests/unit/ac9-frontend-client.test.ts` | Unit | Legacy `public/` is gone, the Vite build output exists, `schema.d.ts` is generated from OpenAPI, the SPA uses the typed `openapi-fetch` client, and bootstrap completion/logout refresh `needsBootstrap` so Sign out shows Sign In | `@Code` |
| `tests/unit/phase2-helpers.ts` | Unit | Shared helpers for ledger setup, idempotency keys, and synthetic Phase 2 fixtures | `@Code` |
| `tests/unit/ac-phase2-ledger.test.ts` | Unit | Phase 2 ledger migration, chart of accounts, posting invariants, idempotency, charges/payments/credits, rent roll and aging, expenses, deposits, bank reconciliation, periods, reports, RBAC/scoping, financial audit/search, and the CI commit-identity rule | `@Code` |
| `tests/unit/phase2-review-fixes.test.ts` | Unit | Review fixes: reversed charges/payments/expenses, cross-agreement allocations, scoped book lookup, CSV in-file duplicates, split reconciliation matches, loan cash-flow category, and deposit-due audit events | `@Code` |
| `tests/unit/phase2-cycle2-fixes.test.ts` | Unit | Paid-charge reversal keeps Accounts Receivable and Unapplied Credits synchronized, and charge lists honor the `assetId` filter | `@Code` |
| `tests/unit/phase2-cycle3-fixes.test.ts` | Unit | Reversing a charge settled by credit allocation or deposit application restores Unapplied Credits on both the 2200 ledger balance and tenant-statement `unappliedCredit` | `@Code` |
| `tests/unit/ac-phase3-atlas.test.ts` | Unit | Phase 3 atlas migration and backfill, geometry validation, split/merge lineage, as-of history, occupancy continuity, ledger integrity, scoped atlas queries, OpenAPI, idempotency, RBAC, audit, floorplans, tile configuration, and review fixes for scoped merge preview, floorplan ownership, duplicate merge IDs, and continuing-agreement amendments | `@Code` |
| `tests/unit/ac-phase3-reshape-guard.test.ts` | Unit | Reshape stays available for a simple polygon and is blocked for MultiPolygon boundaries and polygons with holes so remaining parts are not dropped | `@Code` |
| `tests/unit/ac-phase3-qa-cycle1.test.ts` | Unit | Holding Entity UUID filtering, undo/redo of drawn vertices, Reshape preserving an unsaved draft, shared `select` preview and unlocated map copy, and floorplan overlay placement plus indoor Space assignment | `@Code` |
| `tests/unit/helpers.ts` | Unit | Shared helpers for in-memory app setup, bootstrap, login, and synthetic portfolio fixtures | `@Code` |
| `tests/unit/phase4-helpers.ts` | Unit | Shared helpers for synthetic PDF/PNG uploads and waiting for local extraction | `@Code` |
| `tests/unit/ac-phase4-vault.test.ts` | Unit | Phase 4 migration, encrypted storage, triage extraction, approval, ledger posting, signed URLs, and OpenAPI coverage | `@Code` |
| `tests/unit/ac-phase4-ops.test.ts` | Unit | Work orders, maintenance recurrence, inspections, COI alerts, space lineage, RBAC, and audit events | `@Code` |
| `tests/unit/ac-phase4-ocr.test.ts` | Unit | Default local OCR extracts text from a synthetic digital PDF and a printed PNG using bundled English data | `@Code` |
| `tests/unit/ac-phase4-cycle1.test.ts` | Unit | Cycle 1 review fixes: signed URL redaction, Triage activity RBAC, scoped pending counts, and exact financial duplicate blocking | `@Code` |
| `tests/unit/ac-phase4-qa-cycle1.test.ts` | Unit | QA Cycle 1–2 fixes: sanitized triage links, cheque allocation preview, COI filing with Viewer expiry alerts, Vault URL search persistence, and exact-file duplicate links that open the existing Vault document without double-posting | `@Code` |
| `tests/e2e/helpers.ts` | E2E | Shared Playwright helpers for runtime synthetic credentials, bootstrap, role setup, and dossier assertions | `@Test` |
| `tests/e2e/ledger-helpers.ts` | E2E | Shared Playwright helpers for Phase 2 ledger setup, charge posting, and financial dossier assertions | `@Test` |
| `tests/e2e/ac10-auth-rbac.spec.ts` | E2E | First-admin bootstrap and 409 on repeat, Sign In/Sign out with an HttpOnly session cookie, and RBAC UI plus 403 checks for all four core roles | `@Test` |
| `tests/e2e/ac11-shell-dossiers.spec.ts` | E2E | Eight-item navigation rail, Ledger workspace, Inbox & Vault and Operations pages, Light/Dark theme tokens persisted in `localStorage`, and read-only dossiers with no inline editors | `@Test` |
| `tests/e2e/ac12-navigation-activity.spec.ts` | E2E | Bi-directional dossier navigation including terminated agreements, plus breadcrumbs, status badges, KPIs, tabs, and chronological Activity | `@Test` |
| `tests/e2e/ac13-lifecycle.spec.ts` | E2E | Drawer creates for entities, assets, nested spaces, and parties, then Move-In, Renew/Escalate, and Move-Out steppers with Review steps | `@Test` |
| `tests/e2e/ac14-rentroll-search.spec.ts` | E2E | Live Rent Roll filters and dossier links, `Cmd/Ctrl+K` command bar with permission-gated actions, and 1280×800 / 390×844 layout with no runtime errors or overflow | `@Test` |
| `tests/e2e/ac14-ledger-dossiers.spec.ts` | E2E | Phase 2 Ledger tabs stay read-only; journal, payment, charge, expense, account, bank-account, and reconciliation Dossiers open by URL with breadcrumbs, header, one Actions menu, and Activity; Entity, Asset, Space, Party, and Agreement financial tabs keep working bi-directional links | `@Test` |
| `tests/e2e/ac15-receivables-expenses.spec.ts` | E2E | Through the SPA: post a charge from preview, cancel posts nothing, log a partial payment across charges with an unapplied credit, allocate or refund that credit, record paid and unpaid expenses, and pay a bill after Review | `@Test` |
| `tests/e2e/ac16-deposit-settlement.spec.ts` | E2E | Through the SPA: receive a held security deposit, run Move-Out and Deposit Settlement with deduction, application, and refund, and block a settlement that exceeds the held amount without partial posting | `@Test` |
| `tests/e2e/ac17-bank-reconciliation-periods.spec.ts` | E2E | Through the SPA: preview and commit a synthetic bank CSV, confirm a suggested match, make a manual match, create a missing ledger entry, block reconciliation while unbalanced, complete it at zero difference, then close and reopen a period as Owner / Admin with a reason | `@Test` |
| `tests/e2e/ac18-reports-search-rbac.spec.ts` | E2E | Extended Rent Roll, aging buckets, P&L, NOI, cash flow, trial balance, and Overview figures drill to journal entries; `Cmd/Ctrl+K` finds a payment by cheque number; viewer UI hides financial actions; 1280×800 and 390×844 show no runtime errors or horizontal overflow | `@Test` |
| `tests/e2e/atlas-helpers.ts` | E2E | Shared Playwright helpers for deterministic Atlas tile fixtures, edit-mode drawing, and synthetic spatial records | `@Test` |
| `tests/e2e/ac13-atlas-browse.spec.ts` | E2E | Signed-in Atlas browse opens Street tiles by default, switches to Satellite and back, filters by Holding Entity, space type, and occupancy, shows the occupancy legend with text, and keeps drawing tools out of browse mode | `@Test` |
| `tests/e2e/ac14-atlas-fallback.spec.ts` | E2E | Blocked tile requests show the failure banner and Retry, the fallback canvas with saved boundaries, and Dossier links in the list; Retry after tiles are restored loads the map | `@Test` |
| `tests/e2e/ac15-atlas-edit.spec.ts` | E2E | A Manager sets an unlocated Asset location, draws and reshapes a boundary, uses undo/redo, discards one draft, and saves another through review before returning to browse mode | `@Test` |
| `tests/e2e/ac16-split-merge.spec.ts` | E2E | Owner/Admin splits a Space from Map edit mode and merges the successors from a Space Dossier, with review and Cancel, historical Agreement footprints, and predecessor/successor links | `@Test` |
| `tests/e2e/ac17-atlas-navigation.spec.ts` | E2E | Map, Dossier, Tenant, Agreement, and hierarchy navigation works both ways; unlocated View on map, browser Back, and shared URL reload restore selection, filters, and as-of date | `@Test` |
| `tests/e2e/ac18-atlas-rbac.spec.ts` | E2E | Accountant/Bookkeeper and Viewer can view Atlas, hierarchy, and Dossiers but see no edit, split, or merge actions, including `Cmd/Ctrl+K`; direct write API calls return 403 | `@Test` |
| `tests/e2e/ac19-floorplans.spec.ts` | E2E | Editors attach, position, and assign floorplans; Viewers can toggle visibility; unsupported, oversized, and over-dimension files are rejected; image responses carry nosniff, restrictive CSP, and private no-store; prior versions stay readable | `@Test` |
| `tests/e2e/ac20-atlas-layout.spec.ts` | E2E | Atlas, edit mode, and Split/Merge flows show no runtime errors or horizontal overflow at 1280×800 and 390×844 in light and dark themes; hierarchy keyboard navigation and the mobile Map \| List switch work | `@Test` |
| `tests/e2e/ac22-atlas-api.spec.ts` | E2E | Black-box Atlas config, listing, hierarchy, locate, spatial history, agreement footprints, floorplan image headers, unauthenticated 401s, missing Idempotency-Key, and SVG rejection | `@Test` |
| `tests/e2e/vault-helpers.ts` | E2E | Shared Playwright helpers for synthetic PDFs, triage upload/review, and Vault/Operations navigation | `@Test` |
| `tests/e2e/ac15-triage-vault.spec.ts` | E2E | A Manager uploads from a Property Dossier, confirms the file stays out of the Vault until approval, saves a draft, files the document with a property link, and rejects another upload so it appears only under Rejected files | `@Test` |
| `tests/e2e/ac16-accountant-ledger-docs.spec.ts` | E2E | An Accountant records an expense from a receipt, logs a cheque payment after allocations, attaches a document to an existing ledger entry, and sees a duplicate warning that does not double-post | `@Test` |
| `tests/e2e/ac17-ocr-manual-cancel.spec.ts` | E2E | OCR failure shows Needs manual entry, Retry text extraction, and manual filing; cancelling a review or leaving a draft unapproved does not change filed records | `@Test` |
| `tests/e2e/ac18-operations.spec.ts` | E2E | A Manager creates, assigns, starts, and completes a work order, links an expense, creates a preventive schedule, previews and generates due work, and completes a compared move-out inspection reachable from related Dossiers | `@Test` |
| `tests/e2e/ac19-coi-alerts.spec.ts` | E2E | A Manager files a COI from the Triage Inbox, a Viewer sees expiry alerts on Overview and Operations, renewal clears the old alert, and lease-end versus custom dates stay distinct | `@Test` |
| `tests/e2e/ac20-vault-rbac.spec.ts` | E2E | A Viewer lands on Document Vault, can preview and download, and sees no upload or operations actions; an Accountant sees only financial triage files; unauthorized API and signed-URL misuse are rejected | `@Test` |
| `tests/e2e/ac21-overview-navigation.spec.ts` | E2E | Overview counts match destination lists with plain-language labels, `Documents (N pending)` never appears, and Back/reload restore Vault filters | `@Test` |
| `tests/e2e/ac22-vault-ops-layout.spec.ts` | E2E | Triage, Vault, and Operations stay free of runtime errors and horizontal overflow at 1280×800 and 390×844 in light and dark themes; upload and review are keyboard-operable | `@Test` |
| `tests/e2e/ac25-vault-ops-api.spec.ts` | E2E | Independent black-box API checks for documents config, upload validation, draft/preview invariants, approval, signed file headers, operations, overview, and role denials | `@Test` |
| `tests/unit/ac-phase4-5-format.test.ts` | Unit | Shared formatters handle money, parsing, labels, dates, timestamps, local today, Move-in inspection copy, NOI metric names, and cash-flow metric names | `@Code` |
| `tests/unit/ac-phase4-5-qa-cycle2.test.ts` | Unit | Cash-flow reports expose inflow, outflow, and net totals with readable labels; Rent Roll term parts keep agreement codes and dates separate; Set up ledger hides immediately after a book is marked initialized | `@Code` |
| `tests/unit/ac-phase4-5-summaries.test.ts` | Unit | Dossier summaries, parent and asset occupancy rollup cases, tenant-role filtering, posted multi-currency and multi-space financial totals without double counting, entity-scoped 403/404 party and asset summaries, and search ranking with retired-space exclusion | `@Code` |
| `tests/unit/ac-phase4-5-seed.test.ts` | Unit | Relative-date demo seed places both properties on land, keeps agreements in one holding entity, records payments, linked expenses, matched bank lines, triage items, approved Vault documents with or without demo users, balances journals, and stays idempotent | `@Code` |

`npm run test:e2e` starts the built server on a temporary seeded database and runs Chromium tests under `tests/e2e/`. Independent black-box coverage for Phase 1 AC-10 through AC-14, Phase 2 AC-14 through AC-18, Phase 3 AC-13 through AC-22, and Phase 4 AC-15 through AC-22 and AC-25 is owned by `@Test`.

## Manual-only or intentionally not automated

- AC-20 (`manual-only: requires real hardware/browsers outside Linux Chromium CI`): visual polish and keyboard/screen-reader spot check of Phase 2 screens in Safari/Firefox and on physical mobile devices.
- Phase 3 AC-21 (`manual-only: requires live external tile services`): checked on 2026-12-31 in headless Chromium against the default configuration. Live OpenStreetMap Street tiles returned recognizable 256×256 street maps, and live Esri World Imagery Satellite tiles returned recognizable aerial imagery. Mocked tiles in CI do not replace this check.
- Phase 4 AC-24 (`manual-only: requires Safari/Firefox and a physical mobile device`): visual and usability review of upload, document preview, and review workflows on Safari, Firefox, and a physical mobile device. Report as **Not checked** if not exercised.

## How to run

- Unit tests: `npm test`
- End-to-end tests: `npm run build` then `npm run test:e2e`
- CI workflow: `.github/workflows/ci.yml`

# Phase 1 MVP: Core Registry, Splittable Spaces, Expenses, P&L Dashboard & Reminders — implementation spec

<!-- Author: @Code Planner. Frozen at the commit that adds this file.
     A spec is the source of truth only while its change is in flight; delete
     it on merge (Git history keeps the record). After merge, code + permanent
     tests are the source of truth for what the app does. -->

- **Repository:** `tzpca/sys`, base `main` = `995e70c07997f4c5440edb960fc4ec99bda6a691`
- **Suggested branch:** `feat/phase1-mvp`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/2 (labelled `spec`); roadmap https://github.com/tzpca/sys/issues/1
- **Status:** ready for Code
- **Design decisions:** `DESIGN.md` D-001 … D-005

## 1. Goal & Non-Goals

**Goal**

Deliver the Phase 1 MVP of Project Sys, a rental **tracker** (tracking only,
never billing), behind a versioned REST API with a decoupled, themeable web UI:

- Core registry: entities → properties → splittable spaces (tree) → lease
  agreements ↔ tenants.
- Splittable spaces with verbal names/descriptions and historical versioning,
  so re-splitting never corrupts past leases, payments, expenses, or P&L.
- Tenant directory (individuals and corporations, contacts, guarantors) and
  multi-space leases with terms, escalations, notice windows, CAM/NNN flag,
  and COI records.
- Expected vs. received payment ledger (cheque, e-transfer, partial,
  bounced/NSF) and security deposits.
- First-class expenses (entity/property/space scope, opex/capex,
  recurring/one-off, vendor details, optional pro-rata allocation).
- P&L and portfolio KPI dashboard, and in-app reminders.
- Hierarchical table view (Entity → Property → Space tree → Lease Agreement)
  with click-through to the agreement screen.
- Decoupled, themeable UI that strictly consumes `/api/v1/*`.

**Non-goals**

- Automated billing, invoicing, or payment collection of any kind.
- Map view and polygon drawing (Phase 2); blueprint overlays (Phase 3).
- Document vault, cheque/document scanning and OCR (Phase 4).
- Tax engine and accounting import/export (Phase 5).
- Email or calendar notifications.
- Multi-user accounts, roles, or a hosting/deployment decision.

## 2. Behavior, Copy & Assets

- **Header (all screens):** app title `Project Sys`; nav links `Dashboard`,
  `Hierarchy`, `Tenants`, `Payments`, `Expenses`, `Reminders`; a labelled
  **Theme** switcher with options `Default` and `High Contrast`.
- **Dashboard (`#/dashboard`, default route):**
  - KPI cards: `Expected Rent`, `Received Rent`, `Total Expenses`, `NOI`,
    `Net Cash Flow`, `Occupancy %`, `Vacancy %`. Money shown as currency
    formatted from integer cents (e.g. `CAD 1,250.00`); rates shown as
    percentages derived from basis points.
  - Filter bar: `Entity`, `Property`, `Space Type` (`residential`,
    `commercial`, `industrial`, `farmland`, `parking`), `From`, `To`, and an
    `Apply` button.
  - `Upcoming Reminders` panel listing the reminders returned with the
    dashboard, each linking to the related agreement when one exists.
  - Empty state: `No data yet. Add an entity to get started.`
- **Hierarchy (`#/hierarchy`):** expandable table
  `Entity → Property → Space tree → Lease Agreement`. Each space row shows its
  name, description, type, and a status badge with text `Active` or
  `Retired` (retired rows also show `effectiveTo`). Active spaces offer a
  `Split` action opening a form: split date plus two or more children, each
  with `Name` (e.g. `South half`) and `Description`. A `409` response shows
  `This space has an active lease and cannot be split.` Clicking any space or
  lease row opens `#/agreements/:id` (a space with several leases lists them;
  a space with none shows `No agreement for this space.`).
- **Agreement detail (`#/agreements/:id`):** linked tenant (type
  `Individual`/`Corporation`, contacts, guarantors); covered spaces (one or
  more, with retired spaces marked `Retired`); lease terms (type `Fixed`,
  `Month-to-month`, `Holdover`; start/end dates; monthly rent; scheduled rent
  escalations; renewal and termination notice days; `CAM/NNN pass-through`
  yes/no); COI records with insurer, policy reference, and expiry; expected vs.
  received payment ledger (due date, expected, received, method, status,
  reference); security deposits (amount, status `Held`/`Returned`/`Applied`).
  Unknown id: `Agreement not found.`
- **Tenants (`#/tenants`):** list plus create/edit form (type, name, contacts,
  guarantors).
- **Payments (`#/payments`):** list filterable by lease, status, and date
  range; create/edit form for expected and received amounts, due/received
  dates, method (`Cheque`, `E-transfer`, `Cash`, `Bank transfer`, `Other`),
  status (`Expected`, `Partial`, `Paid`, `NSF`, `Overdue`), reference. A
  separate deposits section per lease.
- **Expenses (`#/expenses`):** list filterable by entity, property, space,
  and date range; create/edit form with scope (`Entity`/`Property`/`Space`),
  category (`Utilities`, `Maintenance`, `Property tax`, `Insurance`, `Other`),
  classification (`Operating`/`Capital`), frequency (`Recurring`/`One-off`),
  amount, date, vendor name and contact, and optional allocation rows
  (space + percentage).
- **Reminders (`#/reminders`):** list with `As of` date and `Window (days)`
  (default `30`), grouped or labelled by type: `Lease expiration`,
  `Renewal notice`, `Termination notice`, `Overdue rent`, `COI expiry`.
- **Forms and errors:** every input has a visible `<label>`; validation
  errors from the API (`400`) are shown next to the form in text; conflicts
  (`409`) and auth failures (`401`) show a readable message.
- **Accessibility and layout:** pure DOM construction; WCAG 2.1 AA basics
  (labelled inputs, full keyboard operation with visible focus, status badges
  carry text, not colour alone, sufficient contrast in both themes). Works at
  desktop `1280×800` and mobile `390×844` with zero horizontal page overflow
  (wide tables scroll inside their own container).
- **Copy:** English, as listed above. No @Curator review requested.
- **Assets:** none beyond CSS themes; no images required.

## 3. Technical Contract

- **Files allowed to change:**

  | File | Change |
  | --- | --- |
  | `package.json`, `package-lock.json`, `tsconfig.json` | New Node 22 + TypeScript project and scripts |
  | `src/server.ts`, `src/app.ts` | Fastify v5 app, static `public/`, bind host/port, auth middleware |
  | `src/routes/*` | `/api/v1/*` route handlers and validation |
  | `src/domain/*` | Domain rules: leases/overlap, splits, ledger, expenses, dashboard, reminders |
  | `src/db/*`, `src/db/migrations/*.sql` | `node:sqlite` connection, repository layer, forward-only migrations |
  | `src/seed.ts` | Synthetic seed data (`npm run seed`) |
  | `openapi/openapi.yaml` | OpenAPI 3.1 contract |
  | `public/**` | ES-module client, `index.html`, `public/themes/default.css`, `public/themes/high-contrast.css` |
  | `tests/unit/**`, `tests/e2e/**`, `tests/README.md` | Permanent tests and catalog |
  | `README.md`, `AGENTS.md` | Setup, run, and test commands |
  | `.github/workflows/ci.yml` | Only if needed to run the scripts below; keep both jobs |
  | `specs/001-phase1-mvp.md` | Delete on merge |

- **Files that must stay unchanged:** `DESIGN.md` (unless @Code Planner
  approves a change), `specs/TEMPLATE.md`, `.gitignore` (extend only if a new
  generated path must be ignored).
- **Stack (D-001):** Node.js 22, TypeScript, Fastify v5, built-in
  `node:sqlite` (`DatabaseSync`, WAL, `PRAGMA foreign_keys = ON`). DB path
  `SYS_DB_PATH` (default a file under ignored `data/`); tests use
  `:memory:`. Migrations are numbered SQL files applied in order and recorded
  in a migrations table, so re-running is a no-op.
- **Runtime config:** `SYS_HOST` (default `127.0.0.1`), `SYS_PORT` (default
  `3000`), `SYS_DB_PATH`, optional `SYS_API_TOKEN` (D-005).
- **`package.json` scripts (must match `.github/workflows/ci.yml`):**
  - `build`: compile TypeScript to `dist/` (`tsc`).
  - `start`: run migrations, then serve API + `public/` (`node dist/src/server.js`).
  - `test`: unit tests (`node --test` on compiled or TS unit tests under `tests/unit/`).
  - `test:e2e`: start the built server on a temp DB with seed data and run Playwright Chromium tests under `tests/e2e/`.
  - `seed`: load synthetic demo data.
- **Conventions:** IDs are server-generated strings. Dates are `YYYY-MM-DD`.
  Money fields are integers in minor units named `*Cents` plus ISO-4217
  `currency` (default `"CAD"`) (D-002). Rates and allocation shares are
  integer basis points (`10000` = 100%). Errors return JSON
  `{ "error": { "code": string, "message": string } }` with `400` invalid
  input, `401` missing/invalid token, `404` unknown id, `409` conflict.
  Lists return JSON arrays. No hard deletes in Phase 1 (history is preserved
  by status/retirement).
- **Endpoints** (all documented in `openapi/openapi.yaml`, OpenAPI 3.1):
  - `GET /api/v1/health` → `200 { "status": "ok" }`; never requires auth.
  - `GET /api/v1/openapi.json` → the contract as JSON.
  - Entities: `GET/POST /api/v1/entities`, `GET/PATCH /api/v1/entities/:id` — `{ id, name }`.
  - Properties: `GET/POST /api/v1/properties` (`?entityId=`), `GET/PATCH /api/v1/properties/:id` — `{ id, entityId, name, propertyType }`, `propertyType` ∈ `residential | commercial | industrial | farmland | parking`.
  - Spaces: `GET/POST /api/v1/spaces` (`?propertyId=&includeRetired=true|false`, default excludes retired), `GET/PATCH /api/v1/spaces/:id` — `{ id, propertyId, parentSpaceId|null, name, description, spaceType, status: active|retired, effectiveFrom, effectiveTo|null, isExclusive, geometryGeoJson|null, blueprintOverlayJson|null }`. `spaceType` defaults to the property's type and may differ (e.g. parking spots on a commercial property). `PATCH` must not change `status` to rewrite history except retiring with an `effectiveTo`.
  - `POST /api/v1/spaces/:id/split` — body `{ effectiveDate, children: [{ name, description?, spaceType?, isExclusive? }] }` with ≥ 2 children. In one transaction: set parent `status = retired`, `effectiveTo = effectiveDate`; create children with `parentSpaceId = id`, same `propertyId`, `status = active`, `effectiveFrom = effectiveDate`. Existing leases, payments, expenses, and allocations keep their original `spaceId`. Returns `201` with `{ parent, children }`. Returns `409` if the space is already retired or has an active exclusive lease overlapping `effectiveDate` (lease `active`, space `isExclusive`, and the lease period covers `effectiveDate`; open-ended leases cover all later dates). Returns `404` for unknown id, `400` for invalid body.
  - `GET /api/v1/hierarchy` — tree `entities[] → properties[] → spaces[]` (nested by `parentSpaceId`, including retired spaces) `→ leases[]` (active and historical), each lease with `tenantId` and `tenantName`.
  - Tenants: `GET/POST /api/v1/tenants`, `GET/PATCH /api/v1/tenants/:id` — `{ id, tenantType: individual|corporation, name, contacts: [{ name, email?, phone?, role? }], guarantors: [{ name, email?, phone? }] }`. Examples use `@example.com` and 7-digit `555-01xx` numbers only.
  - Leases: `GET/POST /api/v1/leases` (`?spaceId=&tenantId=&status=`), `GET/PATCH /api/v1/leases/:id` — `{ id, tenantId, spaceIds[] (≥1), leaseType: fixed|month_to_month|holdover, status: active|ended, monthlyRentCents, currency, startDate, endDate|null, renewalNoticeDays|null, terminationNoticeDays|null, camNnnPassThrough: boolean, escalations: [{ effectiveDate, monthlyRentCents }], cois: [{ insurer, policyRef?, expiryDate }] }`. Every `spaceId` must exist. Creating or updating a lease so that an `active` lease overlaps another `active` lease on the same `isExclusive` space returns `409 Conflict` (ranges are inclusive; a `null` `endDate` is open-ended). Non-exclusive spaces may have overlapping leases.
  - Payments: `GET/POST /api/v1/payments` (`?leaseId=&status=&from=&to=`, range on `dueDate`), `PATCH /api/v1/payments/:id` — `{ id, leaseId, expectedAmountCents, receivedAmountCents, currency, dueDate, receivedDate|null, method: cheque|etransfer|cash|bank_transfer|other, status: expected|partial|paid|nsf|overdue, reference|null }`. An NSF (bounced) payment is recorded with `status = nsf` and `receivedAmountCents = 0`.
  - Deposits: `GET/POST /api/v1/deposits` (`?leaseId=`), `PATCH /api/v1/deposits/:id` — `{ id, leaseId, amountCents, currency, receivedDate|null, status: held|returned|applied }`.
  - Expenses: `GET/POST /api/v1/expenses` (`?entityId=&propertyId=&spaceId=&from=&to=`, range on `incurredDate`), `GET/PATCH /api/v1/expenses/:id` — `{ id, scopeType: entity|property|space, scopeId, category: utilities|maintenance|property_tax|insurance|other, classification: operating|capital, frequency: recurring|one_off, amountCents, currency, incurredDate, vendorName|null, vendorContact|null, allocations: [{ spaceId, percentageBps }] }`. `scopeId` must exist for its `scopeType`. Each `percentageBps` is an integer `0..10000`; the sum must be `<= 10000`, otherwise `400`. Filtering by `spaceId` matches expenses scoped to that space or allocated to it.
  - `GET /api/v1/dashboard` (`?entityId=&propertyId=&spaceType=&from=&to=`) → `{ expectedRentCents, receivedRentCents, totalExpensesCents, operatingExpensesCents, capitalExpensesCents, noiCents, netCashFlowCents, totalSpaces, occupiedSpaces, occupancyRateBps, vacancyRateBps, currency, upcomingReminders[] }`.
    - Scope: records belonging to the filtered entity/property; `spaceType` filters by the space's `spaceType` (leases count if any covered space matches; expenses count if scoped to or allocated to a matching space).
    - `expectedRentCents`: sum of `expectedAmountCents` of payments with `dueDate` in `[from, to]`. `receivedRentCents`: sum of `receivedAmountCents` of payments with `receivedDate` in `[from, to]` (NSF contributes 0). Expenses by `incurredDate` in `[from, to]`. Missing `from`/`to` means unbounded.
    - `noiCents = receivedRentCents - operatingExpensesCents`. `netCashFlowCents = receivedRentCents - totalExpensesCents`. `totalExpensesCents = operatingExpensesCents + capitalExpensesCents`.
    - `totalSpaces`: active spaces in scope. `occupiedSpaces`: those covered by an active lease on the as-of date (`to`, or today if absent). `occupancyRateBps = round(occupiedSpaces × 10000 / totalSpaces)` (0 if none); `vacancyRateBps = 10000 - occupancyRateBps` (0 if no spaces).
    - `upcomingReminders`: same items as `GET /api/v1/reminders` with `asOf = to` (or today) and `windowDays = 30`, limited to the dashboard scope.
  - `GET /api/v1/reminders` (`?asOf=YYYY-MM-DD&windowDays=30`; `asOf` defaults to today) → array of `{ type, date, leaseId|null, spaceIds[], tenantId|null, message }`, `type` ∈ `lease_expiration | renewal_notice | termination_notice | overdue_rent | coi_expiry`, computed dynamically from current data:
    - `lease_expiration`: active lease with `endDate` in `[asOf, asOf + windowDays]`.
    - `renewal_notice`: active lease whose renewal notice date (`endDate - renewalNoticeDays`) is in `[asOf, asOf + windowDays]`.
    - `termination_notice`: same using `terminationNoticeDays`.
    - `overdue_rent`: payment with `dueDate < asOf` and `receivedAmountCents < expectedAmountCents` and status not `paid` (includes `expected`, `partial`, `overdue`, `nsf`).
    - `coi_expiry`: COI on an active lease with `expiryDate <= asOf + windowDays` (includes already expired).
- **Auth (D-005):** when `SYS_API_TOKEN` is set, every `/api/v1/*` request except `GET /api/v1/health` must send `Authorization: Bearer <SYS_API_TOKEN>` or gets `401`. When unset, no auth is required. Static UI files are not gated. No billing, invoice, or payment-collection endpoints exist.
- **Client (D-003):** vanilla ES modules in `public/`, DOM APIs only (no `innerHTML`, `insertAdjacentHTML`, `document.write`), data only via `fetch` to `/api/v1/*`. Hash routes `#/dashboard`, `#/hierarchy`, `#/tenants`, `#/payments`, `#/expenses`, `#/reminders`, `#/agreements/:id`. Theme choice stored in `localStorage` key `sys.theme` (`default` | `high-contrast`); switching swaps the theme stylesheet's CSS custom properties without API calls.
- **Dependencies:** `fastify` v5, `typescript`, `@playwright/test` (dev), and an OpenAPI 3.1 validator/parser (dev). No ORM, no native add-ons, no frontend framework.
- **Compatibility:** current Chromium (CI), evergreen desktop and mobile browsers; Node.js 22. Fresh databases and databases from earlier migrations both migrate cleanly.

## 4. Acceptance Criteria

Each criterion must be checkable as pass or fail from outside the code.
Criteria tagged `[unit]` or `[e2e]` must become permanent tests committed to
the repository and run in GitHub Actions CI.

- **AC-1 `[unit]`:** `openapi/openapi.yaml` is valid OpenAPI 3.1 and documents every `/api/v1/*` endpoint in section 3; `GET /api/v1/openapi.json` returns that contract; `GET /api/v1/health` returns `200` with `{ "status": "ok" }`.
- **AC-2 `[unit]`:** Every monetary field is stored and returned as an exact integer `*Cents` plus `currency` (default `"CAD"`); non-integer or floating-point amounts are rejected with `400`. Migrations run idempotently on a fresh SQLite database and on an existing migrated database, with foreign keys enforced.
- **AC-3 `[unit]`:** Create, read, and update work for entities, properties (all five types: residential, commercial, industrial, farmland, parking), spaces (including nullable reserved `geometryGeoJson` and `blueprintOverlayJson`, parent links, status, effective dates), and tenants (individual and corporation with contacts and guarantors); invalid input returns `400`, unknown ids `404`.
- **AC-4 `[unit]`:** One lease can cover multiple spaces (e.g. a warehouse bay plus parking spots) and stores lease type (fixed, month-to-month, holdover), escalations, renewal/termination notice days, CAM/NNN flag, and COIs. Creating or updating an overlapping active lease on an exclusive space returns `409 Conflict`.
- **AC-5 `[unit]`:** `POST /api/v1/spaces/:id/split` creates the named child spaces with descriptions, marks the parent `retired` with `effectiveTo`, returns `409` when the space is already retired or has an overlapping active exclusive lease, and leaves prior leases, payments, expenses, allocations, and historical dashboard figures for the original `spaceId` unchanged; `GET /api/v1/hierarchy` still shows the retired space and its historical leases.
- **AC-6 `[unit]`:** Payments track expected vs. received amounts across statuses `expected`, `partial`, `paid`, `nsf`, `overdue` and methods `cheque`, `etransfer`, `cash`, `bank_transfer`, `other`, including bounced/NSF cheques recorded with zero received; deposits support `held`, `returned`, `applied`. The OpenAPI contract and route table contain no billing, invoice, or payment-collection endpoint.
- **AC-7 `[unit]`:** Expenses support scope `entity | property | space`, categories, `operating | capital`, `recurring | one_off`, vendor name/contact, and optional pro-rata `allocations[]` with `percentageBps`; allocations summing above `10000` bps are rejected with `400`.
- **AC-8 `[unit]`:** `GET /api/v1/dashboard` returns exact integer `expectedRentCents`, `receivedRentCents`, `totalExpensesCents`, `operatingExpensesCents`, `capitalExpensesCents`, `noiCents = receivedRentCents - operatingExpensesCents`, `netCashFlowCents = receivedRentCents - totalExpensesCents`, occupancy and vacancy rates in basis points, and filters correctly by `entityId`, `propertyId`, `spaceType`, and `from`/`to`.
- **AC-9 `[unit]`:** `GET /api/v1/reminders` returns the correct `lease_expiration`, `renewal_notice`, `termination_notice`, `overdue_rent`, and `coi_expiry` items for a given `asOf` and `windowDays`, including overdue rent and expired COIs, and excludes items outside the window.
- **AC-10 `[unit]`:** With `SYS_API_TOKEN` set, `/api/v1/*` except `/api/v1/health` returns `401` for missing or invalid bearer tokens and succeeds with the valid token; with it unset, requests succeed without a token. With no `SYS_HOST`, the server binds `127.0.0.1`.
- **AC-11 `[e2e]`:** In the browser, the full MVP flow works through the UI: create entity → property → space → split space → tenant → multi-space lease → payments (including partial and NSF) → expense → dashboard KPIs, filters, and reminders reflect the changes. All client data requests go to `/api/v1/*`, with 0 console or page errors.
- **AC-12 `[e2e]`:** The hierarchy table shows Entity → Property → Space tree → Lease Agreement, including active and retired historical splits with text status; clicking a space or lease row navigates to `#/agreements/:id`, which shows tenant, covered spaces, terms, COIs, payments, and deposits; reloading that URL opens the same agreement.
- **AC-13 `[e2e]`:** Switching `Default` ↔ `High Contrast` changes the applied CSS custom properties, makes no backend request, and persists across reload. At `1280×800` and `390×844` every view has zero horizontal page overflow. Controls are keyboard-operable, inputs are labelled, and statuses are shown as text. Client source contains no `innerHTML`, `insertAdjacentHTML`, or `document.write`.
- **AC-14 `[manual-only: requires real hardware/browsers outside Linux Chromium CI]`:** Visual polish and keyboard/screen-reader spot check on physical mobile devices and in Safari/Firefox.
- **AC-15 `[ci]`:** No personal information or secrets are introduced in files, output, or served content; seed and test data are synthetic.

## 5. Guardrails & Release Gate

- **Guardrails:** Follow `DESIGN.md` D-001 … D-005 and its invariants: API-first `/api/v1/*` with OpenAPI, client consumes only the API, integer-cents money, history preserved on splits, exclusive spaces never have overlapping active leases, tracking only (no automated billing), default bind `127.0.0.1`. Synthetic data only; example contacts use `@example.com` and 7-digit `555-01xx` numbers. No rental database files committed.
- **Tests:** permanent unit tests in `tests/unit/` by `@Code`; functional/E2E tests in `tests/e2e/`; `tests/README.md` updated with every permanent test; CI (`build-and-test` and `secret-and-pii-check`) must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review and independent QA PASS (`QA_PASSED`) from `@Test`. On merge, delete `specs/001-phase1-mvp.md` and ensure `AGENTS.md` and `README.md` document setup, run, and test commands.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

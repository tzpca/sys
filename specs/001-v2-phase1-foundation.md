# Spec: v2 Phase 1 — Core Foundation, Auth/RBAC, Dossiers & Live Rent Roll

- **Issue:** https://github.com/tzpca/sys/issues/9 (Roadmap: https://github.com/tzpca/sys/issues/8)
- **Status:** Frozen
- **Decisions:** `DESIGN.md` D-002, D-004, D-010, D-011, D-012, D-013
- **Legacy archive:** `v1-archive` branch & annotated tag (`8de1f40a7d8db711b2aefe77a0d8fe276a68267d`)

## 1. Goal & Non-Goals

### Goal

Deliver **Project Sys v2 Phase 1** as a clean-slate replacement on `main` (preserving full git history with zero force-push). A signed-in user can:

1. Bootstrap the first administrator (when zero users exist) and log in/out securely with Argon2id password hashing and `HttpOnly` session cookies.
2. Operate under default-deny 4-role RBAC and Holding Entity / Portfolio scoping enforced on 100% of non-public `/api/v1/*` routes, with every state-changing call recorded atomically in an immutable audit log.
3. Browse and manage **Portfolios**, **Holding Entities**, **Assets**, **recursive Spaces** (`residential`, `commercial`, `industrial`, `land`, `parking`, `storage`), **canonical Parties** with contextual roles, and **versioned Agreements** through calm, read-only **Dossiers** with bi-directional navigation and strict view vs. edit separation.
4. Execute guided, atomic lifecycle workflows (**Create/Edit Entity, Asset, Space, Party**, **Create Agreement / Move-In**, **Renew or Escalate**, **End Agreement / Move-Out**) via slide-over drawers and multi-step steppers with an explicit Review step.
5. Inspect a derived, filterable **Live Rent Roll** (including vacant Spaces) and jump anywhere via the universal `Cmd/Ctrl+K` command bar.
6. Use a decoupled **React + TypeScript + Vite** SPA (`web/`) consuming `/api/v1/*` solely through a generated typed client, replacing legacy `public/` and v1 backend code cleanly in one atomic PR (no parallel frontends).

### Temporarily Unavailable v1 Capabilities (Returned in v2 Phases 2–4)

Replacing v1 cleanly on `main` (`v1-archive` preserves the full v1 codebase and `data/sys.sqlite` is untouched; v2 defaults to `data/sys-v2.sqlite`) means three v1 capabilities are temporarily unavailable until their v2 replacements ship:

- **Payments, deposits, expenses & P&L dashboard** → returns in **v2 Phase 2** (double-entry Journal Ledger & financial dashboard).
- **Interactive Leaflet map & polygon cut-line splitting** → returns in **v2 Phase 3** (Portfolio Atlas).
- **Document Vault & OCR human review queue** → returns in **v2 Phase 4** (Triage Inbox, Document Vault & OCR).

### Non-Goals (Out of Scope for Phase 1)

- Phase 2: double-entry Journal Ledger, payments, expenses, deposit settlement, bank reconciliation, financial dashboard.
- Phase 3: Portfolio Atlas (Street/Satellite tiles, map editing, Split/Merge Space, floorplan overlays).
- Phase 4: Triage Inbox, Document Vault, OCR extraction, work orders / operations & compliance.
- Phase 5: tax engine, CAM/NNN true-ups, accounting sync, automated billing & payment collection.
- Partner Portal and Occupant Portal UIs (their roles `partner_portal` and `occupant_portal` are modeled in the schema and default-deny RBAC matrix now; portal screens are deferred).

---

## 2. Behavior, Copy & Assets

### 2.1 Authentication & First-Admin Bootstrap

- Unauthenticated visitors opening any route see a clean **Sign In** screen (`email`, `password`, Submit).
- On load, the SPA calls `GET /api/v1/auth/bootstrap-status`:
  - If `needsBootstrap: true` (0 users in DB), show the **First-Admin Setup** screen (`fullName`, `email`, `password` min 12 chars, Submit → `POST /api/v1/auth/bootstrap`), which creates the initial `owner_admin` account and signs them in.
  - Once `>= 1` user exists, `POST /api/v1/auth/bootstrap` returns `409 Conflict`.
  - Operators can also bootstrap headlessly via `npm run bootstrap-admin`.
- Zero default admin credentials may be committed anywhere in the repository.

### 2.2 Workspace Shell & 8-Item Navigation Rail

Signed-in users see a responsive workspace shell (persistent left rail on desktop `1280×800`, collapsible drawer on mobile `390×844`) with:

- **Top header:** Breadcrumbs, visible **Search** button (`Cmd/Ctrl+K`), **Light / Dark** theme toggle (persisted in `localStorage`, updates CSS custom properties), signed-in user badge (name + role label), and **Sign out** button.
- **8-Item Navigation Rail:**
  1. `Overview` (`/`) — Phase 1 summary derived live from scoped API data: total Assets, total / occupied / vacant Spaces, occupancy %, active Agreements, and upcoming expirations / renewals / escalations (next 90 days) with links to Dossiers.
  2. `Assets` (`/assets`) — Read-only filterable/sortable directory of Assets + recursive Space tree explorer, plus Holding Entity filter and permission-gated `New Asset` / `New Space` drawer triggers.
  3. `Parties` (`/parties`) — Read-only filterable/sortable directory of canonical Parties filterable by role (`All`, `Occupant`, `Owner/Partner`, `Vendor`, `Guarantor`, `Contact`), plus permission-gated `New Party` drawer trigger.
  4. `Agreements` (`/agreements`) — Tabbed workspace with **Active & All Agreements**, **Live Rent Roll**, and **Upcoming Renewals & Escalations**, plus permission-gated `New Agreement` stepper trigger.
  5. `Ledger` (`/ledger`) — Calm, honest read-only placeholder: *"Journal Ledger, payments, expenses, and financial reporting arrive in v2 Phase 2."* (Zero broken forms or dead-end buttons.)
  6. `Operations` (`/operations`) — Calm, honest read-only placeholder: *"Work orders, inspections, and compliance tracking arrive in v2 Phase 4."*
  7. `Inbox & Vault` (`/vault`) — Calm, honest read-only placeholder: *"Triage Inbox, Document Vault, and OCR review queue arrive in v2 Phase 4."*
  8. `Admin & Access` (`/admin`) — Visible only to roles with admin/audit permissions:
     - `owner_admin`: manage Users, Roles, Entity/Portfolio Scopes, Holding Entities (with ownership splits), and full Audit Log.
     - `operator_manager`: scoped Activity / Audit view (read-only).
     - `accountant_bookkeeper`: financial/agreement Audit view (read-only).
     - `viewer`: nav item hidden; direct navigation shows Access Denied and API returns `403`.

### 2.3 Strict View vs. Edit Separation & Core Dossiers

- Every **Holding Entity** (`/entities/:id`), **Asset** (`/assets/:id`), **Space** (`/spaces/:id`), **Party** (`/parties/:id`), and **Agreement** (`/agreements/:id`) has a shareable URL and opens as a calm, **read-only Dossier**.
- **Strict View/Edit Rule:** Viewing screens, Dossiers, and directory tables MUST contain **zero inline editing controls** (no `<input>`, `<textarea>`, `<select>` for record mutation, and no inline Save buttons; search/filter controls on directories are allowed, but never record-editing inputs on Dossiers).
- **Dossier Anatomy:**
  - **Breadcrumbs:** e.g., `Holding Entity → Asset → Parent Space → Space → Active Agreement`.
  - **Fixed Header:** Record identity, status badge rendered with **icon + text label** (never color alone), 3–4 derived KPI figures with explicit labels, and a single permission-gated `Actions` menu (hidden when the user has no permitted mutations).
  - **Contextual Tabs:**
    - **Holding Entity:** `Overview`, `Assets`, `Ownership`, `Activity`
    - **Asset:** `Overview`, `Spaces`, `Agreements`, `Activity`
    - **Space:** `Overview`, `Sub-Spaces`, `Current & Past Agreements`, `Activity`
    - **Party:** `Profile`, `Roles & Agreements`, `Activity`
    - **Agreement:** `Terms & Clauses`, `Covered Spaces`, `Parties`, `Amendments`, `Activity`
- **Bi-Directional Navigation:** Every related record is a clickable link in both directions (`Asset → Space → Agreement → Party` and `Party → Agreement → Space → Asset`), including historical/terminated relationships.
- **Chronological Activity Stream:** Every Dossier's `Activity` tab renders a chronological feed derived from `audit_events` and `agreement_events` (extensible to merge ledger, operations, and vault events in Phases 2–4 without redesigning the Dossier).

### 2.4 Guided Lifecycle Workflows (Drawers & Steppers)

All create/edit/lifecycle actions run inside slide-over **Drawers** or multi-step **Steppers** with explicit **Review**, **Save/Confirm**, and **Cancel** actions, returning to the updated read-only Dossier on completion:

- **Create / Edit Holding Entity:** Legal name, optional Portfolio, ownership splits (JSON array of `{ partyName/partyId, percentBps }` summing cleanly), notes.
- **Create / Edit Asset:** Holding Entity, name, address, asset class, currency, notes.
- **Create / Edit Nested Space:** Asset, optional Parent Space (within the same Asset; cycles and cross-asset parents rejected with clear inline validation + API `400`/`409`), `spaceType` (`residential | commercial | industrial | land | parking | storage`), code, name, `areaSqFt`, `isExclusive`, `effectiveFrom`.
- **Create / Edit Canonical Party:** Kind (`person | organization`), display name, email, phone, address, optional tax/insurance profile, contextual roles (`occupant`, `guarantor`, `vendor`, `owner_partner`, `contact`). Displays a live **duplicate-detection hint** from `GET /api/v1/parties/duplicates` when normalized name or email matches an existing Party.
- **Create Agreement / Move-In (4-Step Stepper):**
  1. Select one or more Spaces (showing exclusive-occupancy availability).
  2. Attach one or more Parties and their Agreement roles (`occupant`, `guarantor`, `co_tenant`, `landlord_rep`).
  3. Set term (`startDate`, `endDate`), `baseRentCents` + `currency`, escalation type (`none | fixed_amount | fixed_percent | cpi`) & terms, NNN/CAM clauses, and `depositCents`.
  4. **Review** summary → **Activate** (or **Save as Draft**). Atomic DB transaction.
- **Renew or Escalate (3-Step Stepper):**
  1. Review current Agreement version terms.
  2. Enter effective date, escalation (`fixed_amount`, `fixed_percent`, or `cpi`) and/or renewed `endDate`, updated rent/clauses, and reason.
  3. **Review** before/after diff → **Confirm Amendment**. Atomically appends a new immutable `agreement_versions` row (prior versions remain unchanged) and updates active version pointer.
- **End Agreement / Move-Out (2-Step Stepper):**
  1. Enter `moveOutDate` and termination reason.
  2. **Review** affected Spaces → **Confirm Termination**. Atomically sets Agreement status to `terminated` (or `settled`), records `agreement_events`, and releases covered Spaces as vacant unless another active Agreement covers them.

### 2.5 Live Rent Roll

- Located under `Agreements → Rent Roll`.
- Filterable by **Holding Entity**, **Asset**, **Space Type**, and **Occupancy** (`All | Occupied | Vacant`).
- Displays every active Space in scope (including **Vacant** Spaces) with: Holding Entity, Asset, Space (code + name + type + area), Occupancy status badge (icon + text), linked Parties, Agreement term, current monthly rent (`*Cents` formatted with currency), escalation terms, and deposit terms.
- Derived live from current DB records; updates immediately after Create/Activate, Amend/Renew/Escalate, or Terminate. Every row links directly to the Asset, Space, Agreement, and Party Dossiers.

### 2.6 Universal `Cmd/Ctrl+K` Command Bar

- Opens via `Cmd+K` (macOS), `Ctrl+K` (Linux/Windows), or clicking the header Search button from any signed-in screen; closes with `Esc`.
- Queries `GET /api/v1/search?q=` across scoped **Assets** (name, address), **Spaces** (code, name, type), **Parties** (name, email, roles), and **Agreements** (code, status). Selecting a result navigates to its Dossier.
- Includes **permission-gated action verbs** (`New Agreement`, `New Asset`, `New Space`, `New Party`, `New Holding Entity`) that launch the corresponding drawer/stepper **only** when the signed-in user's role permits that action.

---

## 3. Technical Contract

### 3.1 Persistence & Migration Strategy (`src/db/migrations/0001_v2_core.sql`)

- Thin adapter boundary in `src/db/adapter.ts` (`SYS_DB_DRIVER=sqlite|postgres`, default `sqlite` via Node 22 `node:sqlite` `DatabaseSync`, WAL mode, `PRAGMA foreign_keys = ON`).
- Default DB path: `SYS_DB_PATH` → `data/sys-v2.sqlite` (`:memory:` in unit tests). Legacy `data/sys.sqlite` is never modified.
- ANSI SQL forward-only migration `0001_v2_core.sql` creates 15 tables with enforced FKs and indexes:
  1. `users` (`id`, `email` UNIQUE, `full_name`, `password_hash` Argon2id, `role` CHECK IN `('owner_admin','operator_manager','accountant_bookkeeper','viewer','partner_portal','occupant_portal')`, `is_active`, `mfa_enabled`, `mfa_secret_encrypted`, `mfa_recovery_codes_hash`, `created_at`, `updated_at`)
  2. `sessions` (`id`, `user_id` FK, `token_hash` UNIQUE, `expires_at`, `revoked_at`, `created_at`, `last_seen_at`)
  3. `portfolios` (`id`, `name`, `description`, `created_at`, `updated_at`)
  4. `holding_entities` (`id`, `portfolio_id` FK nullable, `legal_name`, `ownership_splits_json`, `tax_jurisdiction`, `notes`, `created_at`, `updated_at`)
  5. `user_entity_scopes` (`user_id` FK, `holding_entity_id` FK, `portfolio_id` FK nullable, `created_at`, PRIMARY KEY / UNIQUE constraints)
  6. `assets` (`id`, `holding_entity_id` FK, `name`, `address`, `asset_class`, `currency` DEFAULT `'CAD'`, `notes`, `status` DEFAULT `'active'`, `created_at`, `updated_at`)
  7. `spaces` (`id`, `asset_id` FK, `parent_space_id` FK nullable self-ref, `code`, `name`, `space_type` CHECK IN `('residential','commercial','industrial','land','parking','storage')`, `area_sq_ft`, `is_exclusive` DEFAULT 1, `status` CHECK IN `('active','retired')`, `effective_from`, `effective_to`, `geometry_geojson`, `floorplan_overlay_json`, `created_at`, `updated_at`)
  8. `parties` (`id`, `kind` CHECK IN `('person','organization')`, `display_name`, `normalized_name`, `email`, `normalized_email`, `phone`, `address`, `tax_profile_json`, `insurance_profile_json`, `notes`, `created_at`, `updated_at`)
  9. `party_roles` (`id`, `party_id` FK, `role` CHECK IN `('occupant','guarantor','vendor','owner_partner','contact')`, `holding_entity_id` FK nullable, `notes`, `created_at`, UNIQUE(`party_id`,`role`,`holding_entity_id`))
  10. `agreements` (`id`, `holding_entity_id` FK, `code` UNIQUE, `status` CHECK IN `('draft','active','terminated','settled')`, `current_version_number`, `start_date`, `end_date`, `move_out_date`, `termination_reason`, `created_at`, `updated_at`)
  11. `agreement_versions` (`id`, `agreement_id` FK, `version_number`, `change_type` CHECK IN `('initial','amendment','escalation','renewal')`, `effective_date`, `start_date`, `end_date`, `base_rent_cents` INTEGER, `currency`, `deposit_cents` INTEGER, `escalation_type` CHECK IN `('none','fixed_amount','fixed_percent','cpi')`, `escalation_value_json`, `nnn_cam_clauses_json`, `notes`, `created_by` FK, `created_at`, UNIQUE(`agreement_id`,`version_number`))
  12. `agreement_spaces` (`agreement_id` FK, `space_id` FK, PRIMARY KEY(`agreement_id`,`space_id`))
  13. `agreement_parties` (`agreement_id` FK, `party_id` FK, `role` CHECK IN `('occupant','guarantor','co_tenant','landlord_rep')`, PRIMARY KEY(`agreement_id`,`party_id`,`role`))
  14. `agreement_events` (`id`, `agreement_id` FK, `event_type`, `actor_user_id` FK, `summary`, `payload_json`, `occurred_at`)
  15. `audit_events` (`id`, `actor_user_id` FK nullable, `actor_role`, `action`, `target_type`, `target_id`, `holding_entity_id` nullable, `category` CHECK IN `('auth','admin','leasing','asset','party','financial')`, `before_json`, `after_json`, `correlation_id`, `occurred_at`)

### 3.2 Default-Deny RBAC & Entity Scoping Matrix

Every non-public route requires a valid `HttpOnly` session cookie (otherwise `401 Unauthorized`) and an explicit capability check (otherwise `403 Forbidden`). Entity scoping filters 100% of queries for scoped users:

| Capability | `owner_admin` | `operator_manager` | `accountant_bookkeeper` | `viewer` | `partner_portal` / `occupant_portal` |
| --- | --- | --- | --- | --- | --- |
| View Dossiers, Rent Roll, Overview, Search | Full | Scoped entities | Full (read) | Scoped (read) | Denied (`403`, Phase 1) |
| Create/Edit Assets, Spaces, Parties | Full | Scoped entities | No (`403`) | No (`403`) | No (`403`) |
| Agreement lifecycle (Create/Activate/Amend/Terminate) | Full | Scoped entities | No (`403`) | No (`403`) | No (`403`) |
| Manage Users, Roles, Scopes, Holding Entities | Full | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| Inspect Audit Log (`GET /api/v1/audit`) | Full | Scoped activity | Financial/leasing audit | No (`403`) | No (`403`) |

- `audit_events` writes occur inside the same DB transaction as every state-changing call, include `X-Correlation-Id`, and strictly scrub/omit `password`, `passwordHash`, `token`, and cookie values.

### 3.3 REST API Contract (`/api/v1/*`)

Documented in `openapi/openapi.yaml` (OpenAPI 3.1) and served at `GET /api/v1/openapi.json`. List endpoints accept `?limit=&offset=` and return `{ items, total, limit, offset }`. All responses echo `X-Correlation-Id`.

- **Public:** `GET /api/v1/health`, `GET /api/v1/openapi.json`, `GET /api/v1/auth/bootstrap-status`, `POST /api/v1/auth/bootstrap`, `POST /api/v1/auth/login`
- **Auth:** `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- **Admin & Access:** `GET/POST/PATCH /api/v1/admin/users`, `PUT /api/v1/admin/users/:id/scopes`, `GET/POST/PATCH /api/v1/entities`, `GET /api/v1/entities/:id`, `GET/POST /api/v1/portfolios`, `GET /api/v1/audit`
- **Assets & Recursive Spaces:** `GET/POST/PATCH /api/v1/assets`, `GET /api/v1/assets/:id`, `GET /api/v1/assets/:id/space-tree`, `GET/POST/PATCH /api/v1/spaces`, `GET /api/v1/spaces/:id`
- **Parties:** `GET/POST/PATCH /api/v1/parties`, `GET /api/v1/parties/:id`, `GET /api/v1/parties/duplicates`
- **Agreements & Lifecycle:** `GET/POST /api/v1/agreements`, `GET /api/v1/agreements/:id`, `POST /api/v1/agreements/:id/activate`, `POST /api/v1/agreements/:id/amend`, `POST /api/v1/agreements/:id/terminate`
- **Derived Views & Search:** `GET /api/v1/rent-roll`, `GET /api/v1/overview`, `GET /api/v1/search`

### 3.4 Modular File Layout & Scripts

Keep every source file focused (~350–400 lines max, no giant monoliths):

- **Backend (`src/`):**
  - `src/app.ts`, `src/server.ts`, `src/config.ts`
  - `src/db/{adapter.ts,sqlite.ts,migrate.ts,migrations/0001_v2_core.sql}`
  - `src/modules/{auth,admin,assets,parties,agreements,rent-roll,search,audit}/` (each with focused `routes.ts`, `service.ts`, `schemas.ts`)
  - `src/extensions/` (clean typed interface stubs for `ledger.ts`, `atlas.ts`, `storage.ts`, `ocr.ts`, `tax.ts`, `accounting.ts`, `billing.ts`)
  - `src/scripts/{bootstrap-admin.ts,seed.ts}` (synthetic demo seed using `@example.com` and `555-01xx`; optional demo users created only when `SYS_SEED_DEMO_PASSWORD` env var is explicitly passed—zero hardcoded passwords)
- **Contract:** `openapi/openapi.yaml`
- **Frontend (`web/`):**
  - `web/src/api/{schema.d.ts,client.ts}` (`schema.d.ts` generated via `openapi-typescript` from `openapi/openapi.yaml`)
  - `web/src/styles/tokens.css` (Light & Dark CSS custom properties, WCAG 2.1 AA)
  - `web/src/components/` (reusable `DataTable`, `Drawer`, `Stepper`, `Breadcrumbs`, `StatusBadge`, `DossierHeader`, `CommandBar`, `ActivityFeed`)
  - `web/src/features/{auth,overview,assets,parties,agreements,rent-roll,admin,placeholders}/`
- **Scripts in `package.json`:** `build` (backend TS + `web/` Vite bundle into `dist/web/` served by Fastify + API types check), `start`, `dev`, `gen:api-types`, `test`, `test:e2e`, `seed`, `bootstrap-admin`.

---

## 4. Acceptance Criteria

- **AC-1 [unit]:** `openapi/openapi.yaml` is valid OpenAPI 3.1 served at `GET /api/v1/openapi.json`; list endpoints return `{ items, total, limit, offset }`; `0001_v2_core.sql` applies idempotently on SQLite with `PRAGMA foreign_keys = ON`.
- **AC-2 [unit]:** Auth & secure bootstrap — passwords hash with Argon2id (`$argon2id$`); `POST /api/v1/auth/bootstrap` creates the first `owner_admin` only when 0 users exist and returns `409` afterward; login sets an `HttpOnly; SameSite=Lax` session cookie; logout revokes the session; `GET /api/v1/auth/me` returns user, role, and scopes; MFA-ready columns exist on `users`.
- **AC-3 [unit]:** 100% Default-Deny RBAC & Entity Scoping — every non-public `/api/v1/*` route rejects unauthenticated requests with `401`; all 4 core roles plus reserved `partner_portal`/`occupant_portal` enforce the exact capability matrix; entity-scoped users never see out-of-scope records in lists, Dossiers, search, Rent Roll, Overview, or audit/activity (`403`/`404`).
- **AC-4 [unit]:** Immutable Audit Log — every state-changing API call atomically writes an `audit_events` row with actor, role, timestamp, target, before/after diff, and `X-Correlation-Id`, never logging passwords or session secrets; `GET /api/v1/audit` enforces role-based visibility.
- **AC-5 [unit]:** Holding Entities, Assets & Recursive Spaces — supports all 6 space types (`residential`, `commercial`, `industrial`, `land`, `parking`, `storage`), arbitrary nesting (`building → floor → suite → stall`), effective-dated versions, and rejects parent cycles or cross-asset nesting (`400`/`409`).
- **AC-6 [unit]:** Canonical Parties & Duplicate Guard — one canonical Party per person/organization with contextual roles (`occupant`, `guarantor`, `vendor`, `owner_partner`, `contact`); `GET /api/v1/parties/duplicates` flags matching normalized name/email; no duplicate Party records needed across roles.
- **AC-7 [unit]:** Versioned Agreements, Exclusive Occupancy Guard & Lifecycle Transitions — `draft → active → amended/escalated/renewed → terminated/settled`; multi-space & multi-party links; integer `*Cents` + `currency` (rejecting floats); overlapping active exclusive occupancy returns `409`; amendments append immutable `agreement_versions` leaving prior versions unchanged; termination releases Spaces as vacant unless another active Agreement covers them.
- **AC-8 [unit]:** Derived Live Rent Roll & Scoped Search — `GET /api/v1/rent-roll` derives occupied & vacant rows accurately with `entityId`, `assetId`, `spaceType`, and `occupancy` filters, updating immediately after create/activate/amend/terminate; `GET /api/v1/search` returns matching scoped records and permitted action hints.
- **AC-9 [unit]:** Legacy v1 Frontend Removed & Generated Typed Client — legacy `public/` vanilla JS UI is completely removed, `web/` React+TS+Vite app builds cleanly via `npm run build`, and `web/src/api/schema.d.ts` is generated from `openapi/openapi.yaml`.
- **AC-10 [e2e]:** First-Admin Bootstrap, Login/Logout & RBAC UI Enforcement — bootstrap or sign in as `owner_admin`, `operator_manager` (scoped to Entity A), `accountant_bookkeeper`, and `viewer` (scoped to Entity A); out-of-scope entities never appear anywhere in the UI, unauthorized `Actions` menus/buttons are hidden, and direct API calls still return `403`.
- **AC-11 [e2e]:** 8-Item Navigation Rail, Light/Dark Themes & Strict View/Edit Separation — all 8 nav items render cleanly (Phase 2/4 placeholders honest & non-broken), Light ↔ Dark toggle updates CSS tokens and persists across reload, and read-only Dossiers (Entity, Asset, Space, Party, Agreement) contain **zero** inline edit inputs or save buttons.
- **AC-12 [e2e]:** Bi-Directional Dossier Navigation & Activity Stream — navigate `Asset → Space tree → Agreement → Party` and `Party → Agreement → Space → Asset` (including past/terminated agreements); verify breadcrumbs, fixed header KPIs, status icon+text badges, contextual tabs, and chronological Activity Stream on every Dossier.
- **AC-13 [e2e]:** Guided Lifecycle Workflows (Drawers & Steppers) — create Holding Entity, Asset, nested Space, and Party via drawers; run Create Agreement / Move-In stepper → Renew/Escalate stepper (verifying prior version preserved in `Amendments` tab) → End Agreement / Move-Out stepper (verifying Space becomes vacant); every flow shows a Review step and returns to the read-only Dossier.
- **AC-14 [e2e]:** Live Rent Roll & Universal `Cmd/Ctrl+K` Command Bar — Rent Roll filters by Holding Entity, Asset, and Space Type, includes vacant Spaces, updates immediately after lifecycle transitions, and links to Dossiers; `Cmd/Ctrl+K` (and header Search button) finds records across screens, opens Dossiers, and shows permission-gated action verbs only for authorized roles; `1280×800` and `390×844` have 0 console/page errors and 0 horizontal overflow.
- **AC-15 [manual-only: requires real hardware/browsers outside Linux Chromium CI]:** Visual polish and keyboard/screen-reader spot check on physical mobile devices and Safari/Firefox.
- **AC-16 [ci]:** Privacy & commit hygiene — zero real PII, personal emails, 10-digit NA phone numbers, hardcoded credentials, or secrets (`secret-and-pii-check` green).

---

## 5. Guardrails & Release Gate

- **Atomic PR rollout:** Ship v2 Phase 1 in a single clean PR (removing legacy `public/` and v1 code while `v1-archive` preserves v1 history) so `main` never carries parallel frontends or half-migrated schemas.
- **Permanent tests & catalog:** Commit permanent unit tests (`tests/unit/`), independent Playwright E2E tests (`tests/e2e/`), and updated `tests/README.md` on the PR branch.
- **Modular code & docs:** Keep modules focused (<~400 lines per file), update `README.md` and `AGENTS.md` for v2 local setup/scripts, and pass both `build-and-test` and `secret-and-pii-check` CI jobs.
- **Merge gate:** `@Code Planner` code review + `@Test` independent black-box `QA_PASSED` → merge PR to `main` → delete `specs/001-v2-phase1-foundation.md` on `main` → close Issue #9.

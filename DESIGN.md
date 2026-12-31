# Project Sys — Design

**Code and permanent tests are the sole source of truth for what the project
does.** This document records compact design guardrails and is owned by
`@Code Planner`. Update it in place only when architecture, constraints, or
hard-to-reverse decisions change.

## Design principles

- **Unified spatial & contractual model:** One consistent relational model for
  residential, commercial, industrial, land, parking, and storage spaces with
  arbitrary recursive nesting; keep type-specific rules only where needed.
- **Data integrity & history:** Preserve space lineage, agreement versions, and
  audit history via append-only versions and transactions; never silently
  overwrite or delete historical records.
- **Exact money:** Store and exchange money as integer minor units (`*Cents`)
  plus an explicit ISO-4217 `currency`; never use binary floating-point.
- **Strict view vs. edit separation:** Every core record opens as a calm,
  read-only Dossier with zero inline edit controls; all mutations run through
  permission-gated drawers or guided steppers with explicit Review, Save, and
  Cancel.
- **Security & privacy by default:** Default-deny RBAC and entity scoping on
  100% of non-public API routes; collect and expose only necessary data.

## Goals & Non-goals

**Goals**

- Provide a trustworthy, self-hostable portfolio and rental management system
  spanning Holding Entities, Assets, recursive Spaces, canonical Parties,
  versioned Agreements, live Rent Roll, and future ledger, atlas, and vault
  modules.

**Non-goals**

- Publicly exposing rental records, unauthenticated access to tenant data, or
  shipping parallel v1/v2 frontends.

## Architecture & Module Boundaries

v2 is a **modular monolith** separating four clean layers:

1. **Frontend SPA (`web/`):** React + TypeScript + Vite single-page app with a
   custom CSS-token component library, communicating solely through a typed
   client generated from `openapi/openapi.yaml` (`web/src/features/*`). No
   direct DB access and no duplicated business rules.
2. **Versioned REST API (`src/modules/*`):** Fastify v5 + Zod under
   `/api/v1/*`, backed by an OpenAPI 3.1 contract, pagination, correlation IDs,
   Argon2id + `HttpOnly` session auth, default-deny 4-role RBAC with entity
   scoping, and transactional immutable `audit_events`.
3. **Domain & Extension Core (`src/modules/*`, `src/extensions/`):** Focused
   domain modules (`auth`, `admin`, `assets`, `parties`, `agreements`,
   `rent-roll`, `search`, `audit`) plus clean extension slots for Phases 2–5
   (`ledger`, `atlas`, `storage`, `ocr`, `tax`, `accounting`, `billing`).
4. **Persistence (`src/db/`):** Thin SQL repository/adapter boundary with
   portable `node:sqlite` default and ANSI SQL forward-only migrations structured
   for PostgreSQL portability.

## Hard Constraints & Invariants

- **Accessibility:** WCAG 2.1 AA — keyboard-operable controls, labelled fields,
  sufficient contrast in Light and Dark themes, status conveyed by text + icon
  (never color alone), responsive desktop (`1280×800`) and mobile (`390×844`).
- **Privacy & security:** Zero PII, secrets, or hardcoded default credentials in
  the repository, logs, or tests. Bind `127.0.0.1` by default; never log
  passwords or session tokens; synthetic data only in seeds and tests.
- **Data integrity:** Foreign keys enforced (`PRAGMA foreign_keys = ON`); no
  cycles or cross-asset Space nesting; no overlapping active exclusive
  Agreements on a Space; immutable Agreement amendment versions; atomic
  multi-table lifecycle transitions and audit writes.
- **Hosting-agnostic stack:** Node.js 22 + TypeScript; no third-party data
  exfiltration without Owner approval.

## Testing & CI

- Unit tests: `tests/unit/` — `npm test`
- E2E tests: `tests/e2e/` — `npm run test:e2e` (Playwright)
- Test catalog: `tests/README.md`
- CI: `.github/workflows/ci.yml` (`build-and-test` + `postgres-test` + `secret-and-pii-check`)

## Active Decisions

| ID | Date | Decision | Alternatives rejected | Status |
| --- | --- | --- | --- | --- |
| D-002 | 2026-12-30 | **Money:** all amounts stored and exchanged as integer minor units (`*Cents`, e.g. `baseRentCents`, `depositCents`) plus an explicit ISO-4217 `currency` (default `"CAD"`). Never binary floating-point. | Decimal/float amounts (rounding and precision risk) | Active |
| D-004 | 2026-12-30 | **Versioned space lineage:** spaces form a recursive tree (`parent_space_id`, `asset_id`) with `status` (`active \| retired`), `effective_from`, `effective_to`, `is_exclusive`, and nullable `geometry_geojson` / `floorplan_overlay_json` reserved for Phase 3. Cycles and cross-asset parents are rejected; historical agreements stay tied to historical space IDs. | In-place mutation or deletion of historical spaces (corrupts history) | Active |
| D-010 | 2026-12-30 | **v2 Modular Monolith & OpenAPI Contract:** Node.js 22 + TypeScript + Fastify v5 + Zod validation under `/api/v1/*`, OpenAPI 3.1 (`openapi/openapi.yaml`, served at `GET /api/v1/openapi.json`), pagination, modular domain directories (`src/modules/{auth,admin,assets,parties,agreements,rent-roll,search,audit}` + `src/extensions/` slots for future ledger, atlas, storage, ocr, tax, accounting, billing/payments). | Microservices (unnecessary ops overhead); unvalidated ad-hoc routes | Active |
| D-011 | 2026-12-30 | **Dual-Ready Relational Persistence:** Thin SQL repository/adapter layer (`src/db/adapter.ts`) with portable `node:sqlite` default (`SYS_DB_PATH`, default `data/sys-v2.sqlite`, WAL, `PRAGMA foreign_keys = ON`) and ANSI SQL forward-only migrations (`src/db/migrations/0001_v2_core.sql`) structured for PostgreSQL (`SYS_DB_DRIVER=sqlite\|postgres`). PostgreSQL parity is verified by the `postgres-test` CI job. Legacy v1 data (`data/sys.sqlite`) is left untouched; v1 code is preserved at `v1-archive`. | Heavy ORM lock-in (Prisma); overwriting `data/sys.sqlite` in place | Active |
| D-012 | 2026-12-30 | **Auth, Default-Deny RBAC, Scoping & Audit:** Email/password login with Argon2id (`argon2`), secure `HttpOnly`/`SameSite=Lax` session cookies backed by `sessions` table, MFA-ready user schema, first-admin bootstrap (`POST /api/v1/auth/bootstrap` only when 0 users exist + CLI `npm run bootstrap-admin`, zero committed default credentials), 4 core roles (`owner_admin`, `operator_manager`, `accountant_bookkeeper`, `viewer`) + 2 reserved schema roles (`partner_portal`, `occupant_portal`), entity/portfolio scoping on 100% of data queries, and transactional immutable `audit_events` (actor, role, timestamp, target, before/after diff, correlation ID; never logs secrets/passwords). | Single shared bearer token; hardcoded default admin password; UI-only RBAC | Active |
| D-013 | 2026-12-30 | **React + TypeScript + Vite SPA & Design-Token UI:** Decoupled SPA under `web/` communicating solely via a typed client generated from `openapi/openapi.yaml` (`openapi-typescript`), custom CSS-token component library (tables, drawers, steppers, breadcrumbs, light/dark themes, WCAG 2.1 AA, zero inline edit controls on read-only Dossiers), replacing legacy `public/` cleanly in one atomic Phase 1 PR (no parallel frontends). | Keeping vanilla JS `public/` alongside React (parallel frontends); heavy UI kit lock-in | Active |
| D-014 | 2026-12-31 | **Ledger-first double-entry core (v2 Phase 2):** one ledger book per Holding Entity with a single book currency; posted journal entries and lines are append-only (DB triggers) and balanced in integer minor units; corrections only via linked reversals/adjustments with a reason; financial posts require an idempotency key; postings blocked in closed periods; Rent Roll balances, aging, statements, P&L, NOI, cash flow, and trial balance are derived from posted lines (accrual for P&L/NOI/AR, cash basis for cash flow). Future tax, CAM/NNN, sync, and billing adapters post only through this engine. | Mutable balance counters; editable/deletable posted entries; float money | Active |
| D-015 | 2026-12-31 | **Append-only spatial versions & split/merge lineage (v2 Phase 3):** Asset/Space location, boundary, area, and parent changes append `space_spatial_versions` / `asset_spatial_versions` rows over half-open `[effective_from, effective_to)` intervals; splits and merges create successor Spaces, retire (never delete) predecessors, and record `space_lineage`; Agreements keep a recorded footprint version; continuing occupancy of split/merged Spaces is recorded in `space_lineage_continuity` without changing `agreement_spaces`. Changes take effect on the current UTC date only. The Portfolio Atlas uses bundled Leaflet with configurable OSM Street and Esri Satellite tiles and an SVG fallback. | In-place geometry edits; deleting or re-keying split/merged Spaces; rewriting Agreement or Ledger references | Active |
| D-016 | 2026-12-31 | **Encrypted local Vault, local OCR & mandatory human review (v2 Phase 4):** uploads land only in the Triage Inbox and are stored outside static roots as AES-256-GCM objects under SYS_VAULT_DIR with runtime keys; files are served only through HMAC URLs of at most 5 minutes bound to the user session with permission rechecks. OCR runs locally (pdfjs-dist embedded PDF text, tesseract.js with bundled English data, optional pdftoppm for scanned PDFs) behind an OcrAdapter with a deterministic fixture adapter for tests; no cloud OCR. Only explicit human approval files a Vault document or posts through the Phase 2 ledger engine, atomically and idempotently. | Plaintext or public-path file storage; cloud OCR by default; automatic filing or ledger posting from extraction | Active |

<details>
<summary>Archived Decisions (Superseded v1 — preserved in <code>v1-archive</code>)</summary>

| ID | Date | Superseded By | Summary |
| --- | --- | --- | --- |
| D-001 | 2026-12-30 | D-010, D-011 | v1 Node 22 + Fastify v5 + `node:sqlite` flat `src/routes/` & `data/sys.sqlite` layout. |
| D-003 | 2026-12-30 | D-013 | v1 vanilla ES-module pure-DOM UI in `public/` with hash routes and CSS themes. |
| D-005 | 2026-12-30 | D-012 | v1 optional `SYS_API_TOKEN` shared bearer middleware without user/role RBAC. |
| D-006 | 2026-12-30 | v2 Phase 3 (#8) | v1 self-hosted Leaflet map & polygon splitting (returns as Portfolio Atlas in v2 Phase 3). |
| D-007 | 2026-12-30 | v2 Phase 3 (#8) | v1 `002_spatial_geometry.sql` spatial geometry & hash-route click-through parity. |
| D-008 | 2026-12-30 | v2 Phase 4 (#8) | v1 pluggable `StorageAdapter` filesystem vault (returns in v2 Phase 4). |
| D-009 | 2026-12-30 | v2 Phase 4 (#8) | v1 pluggable `OcrAdapter` & mandatory human review queue (returns in v2 Phase 4). |

</details>

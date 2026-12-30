# Project Sys — Design

**Code and permanent tests are the sole source of truth for what the project
does.** This document records compact design guardrails and is owned by
`@Code Planner`. Update it in place only when architecture, constraints, or
hard-to-reverse decisions change.

## Design principles

- Use one consistent model for residential, commercial, and industrial space,
  including parking spots; keep type-specific rules only where needed.
- Prefer data integrity and preserve rental history over overwriting or silently
  deleting past records.
- Store money as exact amounts with an explicit currency; never use binary
  floating-point values for money.
- Keep the interface accessible, and keep the implementation simple with few
  dependencies.
- Collect and expose only the information necessary to track rentals.

## Goals & Non-goals

**Goals**

- Track rentals of residential, commercial, and industrial space, including
  parking spots, with consistent and trustworthy records.

**Non-goals**

- Publicly exposing rental records or providing unauthenticated access to tenant
  information.

## Architecture & Module Boundaries

Separate the user interface, the versioned REST API, rental domain logic, and
persistence layer. All changes to stored rental data go through the REST API
and domain logic, which enforce validation and consistency. The client uses
only the REST API; the storage implementation must not leak into the user
interface.

## Hard Constraints & Invariants

- **Accessibility:** Aim for WCAG 2.1 AA: keyboard-operable controls, labelled
  form fields, sufficient contrast, and status that is not conveyed by color
  alone. Support both desktop and mobile screen sizes.
- **Performance:** Keep the interface responsive as rental history grows, and
  define measurable performance targets with the first implementation.
- **Privacy and security:** No personal information or secrets in the
  repository, logs, or tests. Store rental data outside this public repository,
  restrict access to authorized users, and use synthetic data for testing.
- **Data integrity:** Every rental must refer to an existing rentable space.
  An exclusive rentable space must not have overlapping active rentals.
  Monetary and historical records must survive schema migrations.
- **Stack and dependencies:** Node.js 22 + TypeScript, as chosen in D-001.
  Do not send rental data to third-party services without the Owner's
  approval.

## Testing & CI

- Unit tests: `tests/unit/` — `npm test` once the application is set up
- E2E tests: `tests/e2e/` — `npm run test:e2e` once the application is set up
- Test catalog: `tests/README.md`
- CI: `.github/workflows/ci.yml`

## Active Decisions

| ID | Date | Decision | Alternatives rejected | Status |
| --- | --- | --- | --- | --- |
| D-001 | 2026-12-30 | **Stack:** single-runtime TypeScript backend on Node.js 22 (matches CI). Fastify v5 REST API under `/api/v1/*` with an OpenAPI 3.1 contract (`openapi/openapi.yaml`, served at `GET /api/v1/openapi.json`). SQLite via Node 22 built-in `node:sqlite` (`DatabaseSync`, WAL mode, `PRAGMA foreign_keys = ON`, forward-only SQL migrations in `src/db/migrations/`, path from `SYS_DB_PATH`, `:memory:` in unit tests), behind a `src/db/` repository boundary so PostgreSQL can be swapped in later if hosting requires it. | Python/Django (extra runtime in Node CI); `better-sqlite3` (`node-gyp` native build fragility); Prisma (heavy ORM coupling) | Active |
| D-002 | 2026-12-30 | **Money:** all amounts stored and exchanged as integer minor units (`*Cents`, e.g. `amountCents`, `monthlyRentCents`, `depositCents`) plus an explicit ISO-4217 `currency` (default `"CAD"`). Never binary floating-point. | Decimal/float amounts (rounding and precision risk) | Active |
| D-003 | 2026-12-30 | **Decoupled UI and swappable theme layer:** vanilla ES-module client in `public/` using pure DOM APIs (no `innerHTML`, `insertAdjacentHTML`, `document.write`), consuming `/api/v1/*` over HTTP only (no direct DB or domain access). Look-and-feel lives only in CSS custom-property themes (`public/themes/default.css`, `public/themes/high-contrast.css`) with a runtime switcher persisted in `localStorage`. Agreement deep links use the hash route `#/agreements/:id`, so Phase 2 (map) and Phase 3 (blueprint) views click through to the same agreement screen. | Frontend framework or CSS framework (extra dependencies, harder theme swap); path-based routes (need server rewrites on static hosting) | Active |
| D-004 | 2026-12-30 | **Historical space versioning:** spaces form a tree (`parentSpaceId`) with `status` (`active \| retired`), `effectiveFrom`, `effectiveTo`, `isExclusive`, and reserved nullable `geometryGeoJson` (Phase 2) and `blueprintOverlayJson` (Phase 3). Re-splitting (`POST /api/v1/spaces/:id/split`) retires the parent at `effectiveTo` and creates named child spaces; past leases, payments, expenses, and P&L stay tied to the historical space IDs. Splitting a space with an overlapping active exclusive lease returns `409 Conflict`. | In-place mutation or deletion of split spaces (corrupts history) | Active |
| D-005 | 2026-12-30 | **Hosting-agnostic security baseline:** optional `SYS_API_TOKEN` bearer-auth middleware on `/api/v1/*` (except `/api/v1/health`); default bind host `127.0.0.1` (`SYS_HOST`, `SYS_PORT` configurable) so local dev and CI never expose rental data publicly. Strictly tracking-only: no automated billing, invoicing, or payment collection. | Hosting-specific auth or platform services (hosting undecided) | Active |
| D-006 | 2026-12-30 | **Map & spatial layer:** self-hosted **Leaflet** (MIT), copied from `node_modules/leaflet/dist/` into `public/vendor/leaflet/` during `npm run build`; no external CDN `<script>` tags. Basemaps: Street (`SYS_STREET_TILE_URL`), Satellite (`SYS_SATELLITE_TILE_URL`), and a deterministic zero-network `Offline Grid` (default in CI), so headless CI and air-gapped runs never depend on third-party tile servers. Polygon drawing, vertex editing, and cut-line splitting live in modular pure-DOM `public/js/map/`; GeoJSON validation, spherical-excess geodesic area (`m²`, `sq ft`, `acres`), and cut-line splitting live server-side in pure TypeScript (`src/domain/geometry.ts`), exposed via `src/routes/map.ts`. | Mapbox GL / MapLibre (WebGL fragility in headless CI, API keys); legacy `leaflet-draw` (unmaintained); PostGIS (hosting-agnostic SQLite in Phases 1–2) | Active |
| D-007 | 2026-12-30 | **Optional spatial geometry & click-through parity:** forward-only migration `002_spatial_geometry.sql` adds nullable `latitude`, `longitude`, `geometry_geojson`, `area_sq_meters` to `properties` and `area_sq_meters` to `spaces` (extending `spaces.geometry_geojson` reserved in Phase 1). Verbal-only spaces (`geometryGeoJson: null`) work alongside mapped spaces and can receive geometry later without changing their ID or agreements; Phase 1 `POST`/`PATCH` spaces keep accepting arbitrary legacy `geometryGeoJson`. Clicking a map zone opens the same `#/agreements/:id` route as the Hierarchy table, with an agreement chooser when several active agreements relate to a space and a detail panel when vacant. | Required geometry (breaks verbal spaces); separate map-only records (diverges from registry); in-place geometry overwrite on re-split (loses history) | Active |
| D-008 | 2026-12-30 | **Pluggable document storage:** `StorageAdapter` interface (`src/storage/adapter.ts`: `put`, `get`, `delete`, `exists`) with default `LocalFilesystemStorageAdapter` (`src/storage/local.ts`) storing blobs outside the repo under `SYS_STORAGE_DIR` via opaque `<yyyy>/<mm>/<uuid>.<ext>` keys (preventing path traversal), swappable to S3/object storage via `SYS_STORAGE_DRIVER` without touching domain or UI code. Allowed MIME types: `image/png`, `image/jpeg`, `image/webp`, `application/pdf`, `text/plain` (10 MB cap); previews/downloads send `X-Content-Type-Options: nosniff` (and `Content-Disposition: attachment` on download). | Storing binary blobs in SQLite (bloats DB backups); hardcoding S3 SDK (violates hosting-agnostic guardrail) | Active |
| D-009 | 2026-12-30 | **Pluggable OCR adapter & mandatory human review queue:** `OcrAdapter` interface (`src/ocr/adapter.ts`) with zero-native-dep `LocalHeuristicOcrAdapter` (`src/ocr/local.ts`) parsing text/PDF streams/embedded PNG `tEXt` metadata into structured candidate fields for cheques, receipts/invoices, and leases/COIs, swappable to external OCR/vision providers via `SYS_OCR_DRIVER`. Scanning creates a `pending` `review_queue_items` record and **never** auto-posts to `payments`, `expenses`, or `leases`/`cois`. Explicit confirmation (`POST /api/v1/review-queue/:id/confirm`) runs atomically inside a SQLite transaction, links the document, marks the item `confirmed`, and rejects duplicate confirmation with `409 Conflict`. | Auto-posting extracted data (risks wrong financial records); native OCR engines such as Tesseract as the default (native build fragility, D-001) | Active |

When a decision is reversed, mark it as superseded and move it to an
archived-decisions section.

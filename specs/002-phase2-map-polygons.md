# Phase 2: Interactive Map View & Land/Parking Polygon Drawing — implementation spec

<!-- Author: @Code Planner. Frozen at the commit that adds this file.
     A spec is the source of truth only while its change is in flight; delete
     it on merge (Git history keeps the record). After merge, code + permanent
     tests are the source of truth for what the app does. -->

- **Repository:** `tzpca/sys`, base `main` = `033b57d90f70f745886cbc4c752009d5f6f77606`
- **Suggested branch:** `feat/phase2-map-polygons`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/4 (labelled `spec`); roadmap https://github.com/tzpca/sys/issues/1
- **Status:** ready for Code
- **Design decisions:** `DESIGN.md` D-001 … D-007 (new: D-006 map & spatial layer, D-007 optional geometry & click-through parity)

## 1. Goal & Non-Goals

**Goal**

Deliver Phase 2 of Project Sys (Issue #4) on top of the merged Phase 1 MVP:

- An interactive **Map** view with **Street** and **Satellite** basemaps, plus a
  deterministic **Offline Grid** basemap that needs no network.
- Draw, edit, and split GeoJSON polygons on the map to divide farmland,
  commercial land, and parking spots per renter.
- Automatic geodesic area calculation and display (`sq ft`, `acres`, `m²`),
  updated whenever a polygon is drawn, edited, or split.
- Optional spatial geometry on properties and spaces through the versioned
  `/api/v1` REST API, using the same property and space records as the rest of
  the app. Verbal-only spaces keep working alongside mapped spaces, and a
  verbal space can receive geometry later without changing its ID or its
  agreements. Re-splitting preserves historical versioning: past leases and
  historical P&L stay intact.
- Click-through parity: clicking a drawn zone opens the exact same
  `#/agreements/:id` record as the hierarchical table, with an agreement
  chooser when a space relates to more than one agreement and a detail panel
  when it is vacant.
- Occupancy, vacancy, and tenant status shown on the map with more than colour
  alone, with full Default / High Contrast theme parity.

**Non-goals**

- Blueprint and floorplan overlays (Phase 3), document vault and scanning/OCR
  (Phase 4), tax engine and accounting import/export (Phase 5).
- Automated billing, invoicing, or payment collection of any kind.
- Unrelated refactors of Phase 1 files. The optional pre-Phase 2 cleanup noted
  in Issue #4 (splitting `public/js/views.js`, `src/services.ts`,
  `src/db/repository.ts`) is **not** required; if done, it must be behaviour-
  and test-neutral. New map code stays in separate modules:
  `public/js/map/`, `src/domain/geometry.ts`, `src/routes/map.ts`.
- Geocoding, address search, routing, or sending rental data to third parties.

## 2. Behavior, Copy & Assets

**Navigation**

- Add a `Map` tab to the existing header nav in `public/index.html`, linking to
  `#/map`. `public/js/app.js` routes `#/map` to the map view module.

**Map toolbar and sidebar**

- **Basemap toggle:** `Street`, `Satellite`, `Offline Grid`. Tile URLs come
  from `GET /api/v1/map/config` (server env or defaults). If tiles fail to
  load, the map falls back to `Offline Grid` and shows
  `Basemap tiles unavailable — showing Offline Grid.` The initial basemap is
  the configured default; when no tile URL is configured for Street/Satellite,
  that option is disabled and `Offline Grid` is used.
- **Filters:** `Entity`, `Property`, `Space Type`
  (`residential | commercial | industrial | farmland | parking`), and a
  `Show Retired Splits` toggle (off by default).
- **Actions:**
  - `Draw Polygon`: click vertices on the map, then `Finish` to attach the
    polygon to the selected property (property boundary) or to create/update a
    space. `Cancel` discards the draft.
  - `Edit Vertices`: drag vertices of a selected mapped space or property and
    `Save` via the API; `Cancel` restores the previous shape.
  - `Split Polygon`: draw a 2-point cut line across a selected mapped space,
    preview the two resulting pieces and their areas (via
    `POST /api/v1/geometry/split-preview`), enter `Effective date`,
    `Child 1 Name`, `Child 2 Name` (optional descriptions), and `Submit` to
    `POST /api/v1/spaces/:id/split`.
  - `Attach Geometry`: select a verbal-only space from the unmapped list, draw
    its polygon, and save it to that existing space.
- **Live area readout:** shows `Area: <sq ft> sq ft · <acres> acres · <m²> m²`
  while drawing, editing, and splitting, using the values returned by the API
  (`POST /api/v1/geometry/area`, `split-preview`, or the saved record).
- Errors from the API are shown as text in the map panel (e.g. `400` invalid
  polygon or cut line, `409` active exclusive lease on split).

**Visual status (not colour alone)**

- Space polygons use distinct stroke dash patterns per occupancy state and a
  permanent, accessible centre label: `OCCUPIED`, `VACANT`, or `RETIRED`,
  plus the tenant name when occupied (e.g. `OCCUPIED · Alex Tenant`; multiple
  tenants: `OCCUPIED · 2 agreements`). Property boundaries use a distinct
  outline with the property name.
- All map colours, strokes, and label styles come from CSS custom properties
  defined in both `public/themes/default.css` and
  `public/themes/high-contrast.css`.
- A text legend lists the three states with their dash pattern and label.

**Click-through parity**

- Clicking (or pressing Enter on) a mapped space with exactly **one** active
  agreement navigates to `#/agreements/:id` — the exact same agreement screen
  the Hierarchy table opens.
- A space with **more than one** active agreement opens an accessible chooser
  dialog, `Choose agreement`, listing each agreement (tenant, status, start
  and end dates); choosing one navigates to `#/agreements/:id`. `Close`
  dismisses it; focus returns to the zone.
- A **vacant** space opens a detail panel showing name, space type,
  description, area (`sq ft`, `acres`, `m²`), status `VACANT`, a link
  `Create lease` (to the existing lease form in Hierarchy), and actions
  `Edit Vertices` / `Split Polygon`.
- A **retired** space (when shown) opens a detail panel with its status,
  effective dates, and links to any historical agreements.

**Verbal-only spaces**

- A companion list, `Spaces without map geometry`, shows verbal-only spaces
  matching the current filters, with name, property, type, and status. Each
  entry links to its agreement(s) with the same rules as above and offers
  `Attach Geometry`. Attaching geometry never changes the space ID or its
  agreements.

**Responsive and accessible**

- Works at `1280×800` and `390×844` with no horizontal page overflow; on
  narrow screens the sidebar stacks below the map.
- Toolbar controls, filters, list entries, chooser, and detail panel are
  keyboard-operable and labelled. Every polygon has an accessible name
  (e.g. `South half, OCCUPIED, Example Logistics Inc`).
- Leaflet is loaded from self-hosted files only; no external CDN
  `<script>`/`<link>` tags.

**Assets**

- Leaflet (MIT) JS, CSS, and images copied from `node_modules/leaflet/dist/`
  into `public/vendor/leaflet/` during `npm run build`. No new graphic assets
  are required.

## 3. Technical Contract

- **Files allowed to change:**

  | File | Change |
  | --- | --- |
  | `src/db/migrations/002_spatial_geometry.sql` | New forward-only migration |
  | `src/domain/geometry.ts` | New: GeoJSON validation, geodesic area, cut-line split (pure TS, no dependencies) |
  | `src/routes/map.ts` | New: map/geometry/spatial routes, registered from `src/app.ts` or `src/routes/api.ts` |
  | `src/services.ts`, `src/db/repository.ts`, `src/types.ts` | Minimal additions for spatial columns, geometry updates, extended split, map features |
  | `src/app.ts` | Register routes; add `.png` MIME type for Leaflet images |
  | `src/seed.ts` | Synthetic mapped geometry plus verbal-only spaces |
  | `scripts/` (new copy script) and `package.json` | Add `leaflet` dependency; `build` also copies Leaflet assets |
  | `openapi/openapi.yaml` | Document all new and extended endpoints and schemas |
  | `public/index.html` | `Map` nav tab; Leaflet CSS/JS from `/vendor/leaflet/` |
  | `public/js/app.js` | Route `#/map` |
  | `public/js/map/` | New pure-DOM map modules (view, basemaps, drawing, editing, splitting, panels) |
  | `public/app.css`, `public/themes/*.css` | Map layout and map status custom properties in both themes |
  | `.gitignore` | Ignore generated `public/vendor/` |
  | `tests/unit/`, `tests/e2e/`, `tests/README.md` | Permanent Phase 2 tests and catalog entries |
  | `tests/e2e/ac13-theme-a11y-layout.spec.ts` | Only: exclude third-party `public/vendor/` from the DOM-safety source scan (see Compatibility) |
  | `README.md`, `AGENTS.md` | Document new env vars, vendor copy step, and map route if commands change |

- **Files that must stay unchanged:** `src/db/migrations/001_init.sql`; existing
  Phase 1 unit and E2E assertions (except the vendor exclusion above).

- **Migration `src/db/migrations/002_spatial_geometry.sql`:** adds nullable
  `latitude REAL`, `longitude REAL`, `geometry_geojson TEXT`,
  `area_sq_meters REAL` to `properties`, and `area_sq_meters REAL` to
  `spaces` (extending `spaces.geometry_geojson` reserved in Phase 1). Runs
  once per database via `schema_migrations`, so re-running `migrate()` is a
  no-op; existing rows keep all data and get `NULL` in new columns.

- **Geometry rules (`src/domain/geometry.ts`):**
  - Accept a GeoJSON `Polygon` or `MultiPolygon` geometry object (WGS84,
    `[longitude, latitude]` order). Reject with `400`: other types, missing or
    non-numeric coordinates, rings with fewer than 4 positions, unclosed rings,
    longitude outside `[-180, 180]`, latitude outside `[-90, 90]`,
    self-intersecting rings, and zero area.
  - Area: spherical-excess geodesic area on a sphere of radius 6,371,008.8 m,
    holes subtracted. `areaSqFt = areaSqMeters × 10.7639104167`;
    `areaAcres = areaSqMeters / 4046.8564224`. Areas are measurements, not
    money, so floating point is allowed; round displayed values sensibly.
  - Cut-line split: the `LineString` must cross the polygon boundary exactly
    twice (extended straight through the polygon if its endpoints lie inside)
    and produce exactly two valid polygons; otherwise `400`.

- **Interfaces (all under `/api/v1/`, documented in `openapi/openapi.yaml`
  and served at `GET /api/v1/openapi.json`, behind the existing optional
  `SYS_API_TOKEN` auth):**
  - `GET /api/v1/map/config` → `{ streetTileUrl, satelliteTileUrl, defaultCenter: [lat, lng], defaultZoom, defaultBasemap }`.
    Reads `SYS_STREET_TILE_URL`, `SYS_SATELLITE_TILE_URL`,
    `SYS_DEFAULT_BASEMAP` (`street | satellite | offline`). Tile URLs are
    `null` when unset; `defaultBasemap` defaults to `offline` so CI and
    air-gapped runs make no third-party requests. `defaultCenter` is the
    centroid of stored property coordinates when available, otherwise a neutral
    default.
  - `GET /api/v1/map/features?entityId=&propertyId=&spaceType=&includeRetired=true|false`
    → GeoJSON `FeatureCollection` of property features (those with geometry or
    coordinates) and mapped space features. Each feature's `properties`:
    `{ featureType: "property" | "space", id, propertyId, entityId, name, spaceType, status, occupancyStatus: "occupied" | "vacant" | "retired", statusLabel, areaSqMeters, areaSqFt, areaAcres, description, agreements: [{ id, tenantId, tenantName, status, startDate, endDate }] }`.
    The response also carries a foreign member `unmappedSpaces`: active (and,
    if requested, retired) spaces whose `geometryGeoJson` is `null` or not a
    valid polygon, with the same metadata, so the UI can list verbal-only
    spaces. Retired spaces are excluded unless `includeRetired=true`.
    `occupancyStatus` is `retired` for retired spaces, `occupied` when at
    least one `active` lease is linked, otherwise `vacant`.
    `statusLabel` is the uppercase form (`OCCUPIED`, `VACANT`, `RETIRED`).
  - `PUT /api/v1/properties/:id/geometry` — body
    `{ latitude?: number | null, longitude?: number | null, geometryGeoJson?: Polygon | MultiPolygon | null }`.
    Validates coordinates and GeoJSON, computes and stores `areaSqMeters`,
    returns the updated property including `areaSqMeters`, `areaSqFt`,
    `areaAcres`. `400` on invalid input, `404` if not found.
  - `PUT /api/v1/spaces/:id/geometry` — body
    `{ geometryGeoJson: Polygon | MultiPolygon | null }`. Validates, computes
    and stores `areaSqMeters` (derived `areaSqFt`/`areaAcres` returned),
    or clears both with `null`. Preserves the space `id` and all agreements,
    payments, expenses, and P&L. Returns the updated space with area fields.
    `400` on invalid GeoJSON, `404` if not found.
  - `POST /api/v1/spaces/:id/split` — backward-compatible extension:
    - Existing verbal body `{ effectiveDate, children: [{ name, description, ... }] }`
      keeps working unchanged (children get `geometryGeoJson: null`).
    - Children may include optional `geometryGeoJson` (each validated and
      area-computed).
    - Or, on a mapped space, `{ effectiveDate, cutLine: LineString, children: [{ name, description?, spaceType? }, { name, description?, spaceType? }] }`
      (exactly two children): the server splits the parent polygon along
      `cutLine`, stores both child polygons with computed areas, and retires
      the parent (`status: "retired"`, `effectiveTo: effectiveDate`).
      `cutLine` on a space without valid geometry, or a cut line that does not
      cleanly bisect, returns `400`. Supplying both `cutLine` and child
      `geometryGeoJson` returns `400`.
    - Existing `409` rules are unchanged: retired parent, or an overlapping
      active exclusive lease on the split date.
    - Response stays `{ parent, children }`; children include area fields.
  - `POST /api/v1/geometry/area` — body `{ geometryGeoJson }` →
    `{ areaSqMeters, areaSqFt, areaAcres }`; `400` if invalid.
  - `POST /api/v1/geometry/split-preview` — body
    `{ geometryGeoJson, cutLine }` →
    `{ polygons: [Polygon, Polygon], areas: [{ areaSqMeters, areaSqFt, areaAcres }, { ... }] }`
    without mutating the database; `400` if invalid or non-bisecting.
  - Space and property responses from existing endpoints may add the new
    nullable fields (`areaSqMeters`, and on properties `latitude`,
    `longitude`, `geometryGeoJson`); existing fields are unchanged.

- **Legacy geometry compatibility:** Phase 1 `POST`/`PATCH /api/v1/spaces`
  accept arbitrary JSON in `geometryGeoJson` (e.g.
  `{ "type": "Polygon", "coordinates": [] }` and a `Point` in
  `tests/unit/ac3-registry.test.ts`). That behaviour must not change. Such
  values are treated as unmapped by the map endpoints (listed in
  `unmappedSpaces`, `areaSqMeters: null`) and never cause a `500`.

- **Seed (`src/seed.ts`):** add synthetic coordinates and polygons: a
  commercial lot boundary with mapped child spaces (e.g. South half / North
  half or bays), a farmland parcel, and parking bays; keep at least one
  verbal-only unmapped space; keep the existing retired split. Include one
  mapped space with a single active agreement, one mapped non-exclusive space
  with two active agreements (for the chooser), and one mapped vacant space.
  Synthetic data only (`@example.com`, `555-01xx`).

- **Dependencies:** `leaflet` (MIT), pinned in `package.json` and
  `package-lock.json`. No other new runtime dependencies; geometry math is
  written in `src/domain/geometry.ts`.

- **Compatibility:** existing Phase 1 API requests, responses, routes, and
  tests keep working. The existing E2E DOM-safety scan walks every
  `.js/.html/.css` file under `public/`; vendored Leaflet uses `innerHTML`,
  so the scan must skip `public/vendor/` while still scanning all first-party
  files, including `public/js/map/`. Modern evergreen browsers; hosting-agnostic.

## 4. Acceptance Criteria

Each criterion is pass/fail from outside the code. `[unit]` and `[e2e]`
criteria become permanent tests committed to the repository and run in CI.

- **AC-1 `[unit]`:** The OpenAPI 3.1 contract (`openapi/openapi.yaml` and
  `GET /api/v1/openapi.json`) is valid and documents `/api/v1/map/config`,
  `/api/v1/map/features`, `/api/v1/properties/:id/geometry`,
  `/api/v1/spaces/:id/geometry`, `/api/v1/geometry/area`,
  `/api/v1/geometry/split-preview`, and the extended
  `/api/v1/spaces/:id/split`. Migration `002_spatial_geometry.sql` applies on
  a fresh database and on a Phase 1 database with data, preserves all existing
  rows, and re-running migrations changes nothing.
- **AC-2 `[unit]`:** `POST /api/v1/geometry/area`,
  `PUT /api/v1/spaces/:id/geometry`, and `PUT /api/v1/properties/:id/geometry`
  compute `areaSqMeters`, `areaSqFt`, and `areaAcres` within 1% of the true
  area for known reference rectangles/polygons; malformed, unclosed,
  out-of-range, self-intersecting, and zero-area GeoJSON return `400`;
  `null` clears geometry and area; unknown ids return `404`.
- **AC-3 `[unit]`:** Spaces with `geometryGeoJson: null` behave exactly as in
  Phase 1 across all Phase 1 endpoints, and legacy arbitrary
  `geometryGeoJson` values on `POST`/`PATCH /api/v1/spaces` are still
  accepted. Attaching geometry later via `PUT /api/v1/spaces/:id/geometry`
  stores geometry and area while preserving the space `id`, leases, payments,
  expenses, and dashboard P&L.
- **AC-4 `[unit]`:** `POST /api/v1/spaces/:id/split` with a `cutLine` (or
  explicit child polygons) splits a mapped polygon into two valid child
  polygons whose `areaSqMeters` sum matches the parent within 1%, with
  correct `areaSqFt`/`areaAcres`, and retires the parent at
  `effectiveTo = effectiveDate`. Non-bisecting cut lines return `400`;
  overlapping active exclusive leases return `409`. Prior leases, payments,
  and historical P&L remain on the retired parent `spaceId`. The verbal-only
  Phase 1 split body still works unchanged. `split-preview` returns the same
  pieces without changing stored data.
- **AC-5 `[unit]`:** `GET /api/v1/map/features` returns a valid GeoJSON
  `FeatureCollection`, filterable by `entityId`, `propertyId`,
  `spaceType`, and `includeRetired`, with correct `occupancyStatus`
  (`occupied | vacant | retired`), `statusLabel`, area fields, and linked
  `agreements[]` for spaces with 0, 1, or multiple agreements, plus
  `unmappedSpaces` listing verbal-only spaces. `GET /api/v1/map/config`
  reflects the `SYS_*` tile/basemap settings and defaults to `offline`.
- **AC-6 `[e2e]`:** Navigating to `#/map` via the `Map` tab renders the
  Leaflet map from self-hosted `/vendor/leaflet/` assets with no external CDN
  requests; switching `Street`, `Satellite`, and `Offline Grid` works
  without errors (tile requests are stubbed or fall back to `Offline Grid`);
  Entity/Property/Space Type/Retired filters apply; mapped spaces and the
  verbal-only list both display; 0 console/page errors.
- **AC-7 `[e2e]`:** In the browser, a user can attach geometry to an existing
  verbal-only space (keeping its ID and agreements), edit polygon vertices and
  see updated `sq ft`/`acres`/`m²` that persist across reload, and split a
  mapped polygon with a cut line into two named child spaces, after which the
  parent is retired, child areas are shown, and historical lease/P&L data is
  intact.
- **AC-8 `[e2e]`:** Occupied, vacant, and retired zones show distinct
  non-colour status labels/badges (and tenant info when occupied). Clicking a
  zone with one active agreement opens the same `#/agreements/:id` screen as
  the Hierarchy table; a multi-agreement zone opens the chooser, and picking an
  agreement opens its `#/agreements/:id`; a vacant zone shows its detail panel
  without breaking navigation.
- **AC-9 `[e2e]`:** Switching `Default` ↔ `High Contrast` restyles map
  controls, badges, and overlays. First-party client source, including
  `public/js/map/`, contains no `innerHTML`, `insertAdjacentHTML`, or
  `document.write`. `#/map` and all Phase 1 views have zero horizontal
  overflow at `1280×800` and `390×844`. All existing Phase 1 unit and E2E
  tests still pass.
- **AC-10 `[manual-only: requires real hardware/browsers and live public tile servers outside Linux Chromium CI]`:**
  Visual inspection of live Street/Satellite tile imagery and touch polygon
  editing on physical mobile devices and in Safari/Firefox.
- **AC-11 `[ci]`:** No personal information or secrets are introduced in
  files, commits, output, or served content (`secret-and-pii-check` green);
  seed and test data are synthetic.

## 5. Guardrails & Release Gate

- **Guardrails:** Follow `DESIGN.md` D-001 … D-007 and its invariants:
  API-first `/api/v1/*` with OpenAPI; the client consumes only the REST API;
  pure-DOM first-party UI; integer-cents money; history preserved on splits;
  exclusive spaces never have overlapping active leases; tracking only (no
  automated billing); default bind `127.0.0.1`; no rental data sent to third
  parties. Only basemap tile image requests may go to a configured tile server,
  and only when the user selects Street or Satellite.
- **Tests:** permanent unit tests in `tests/unit/` by `@Code`;
  functional/E2E tests in `tests/e2e/` by `@Test`; `tests/README.md`
  updated with every permanent test on the PR branch; CI (`build-and-test`
  and `secret-and-pii-check`) must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review and
  independent QA PASS (`QA_PASSED`) from `@Test`. On merge, delete
  `specs/002-phase2-map-polygons.md` and update `AGENTS.md`/`README.md` if
  commands or env vars changed.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

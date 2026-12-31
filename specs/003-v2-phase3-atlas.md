# Spec: v2 Phase 3 — Portfolio Atlas & Versioned Space Subdivision

- **Repository:** `tzpca/sys`, base `main` = `5a16e5e6b9fa34519b0d1732e76cd043b394de58`
- **Suggested branch:** `feat/v2-phase3-atlas`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/13 (Roadmap: https://github.com/tzpca/sys/issues/8; builds on Phase 1 #9 / PR #10 and Phase 2 #11 / PR #12)
- **Status:** Frozen — ready for Code
- **Decisions:** `DESIGN.md` D-002, D-004, D-010, D-011, D-012, D-013, D-014, and new **D-015** (append-only spatial versions and split/merge lineage)

## 1. Goal & Non-Goals

### Goal

Deliver v2 Phase 3 on top of Phases 1 and 2. A signed-in user can:

1. Browse the whole visible portfolio on a **Portfolio Atlas** under **Assets**, with real OpenStreetMap **Street** tiles by default and an Esri **Satellite** layer, occupancy/status overlays, filters, and click-to-preview. When tiles cannot load, the Atlas falls back to a usable canvas of saved boundaries plus a linked list — never a blank map.
2. Move **bi-directionally** between the Atlas map, the Space Hierarchy, and Asset, Space, Party/Tenant, and Agreement Dossiers, with shareable URLs and working browser Back.
3. As Owner/Admin or Operator/Manager, enter an explicit **Edit Map Boundaries** mode to set Asset locations, draw and reshape boundaries, and attach optional **indoor floorplans**.
4. Run guided, non-destructive **Split / Merge Space** workflows that create successor Spaces with full lineage, retire (never delete) the originals, preserve historical Agreements and every Ledger record unchanged, and handle occupied Spaces through explicit rules.
5. See the Atlas and hierarchy **as of** a chosen date, and see each Agreement's originally recorded Space footprint.

### Non-Goals (Out of Scope for Phase 3)

- Phase 4: Triage Inbox, Document Vault, OCR, work orders, preventive maintenance, inspections, compliance. Floorplan images here are only for Atlas display; Phase 4 may later link them to the Vault.
- Phase 5: tax rules, CAM/NNN true-ups, accounting sync, billing/online payments.
- Partner/Occupant portals, public listing maps, routing/directions, and any automatic or required third-party geocoding (stored addresses are never sent to an external geocoder).
- Legacy v1 data migration; automatic rewriting or redistribution of Agreements or Ledger entries.
- Splitting or merging Spaces across different Assets or Holding Entities.
- Backdated or future-dated spatial changes (see §2.2 — rejected with a clear error).
- Maintenance status (no work-order data exists before Phase 4; it is not fabricated).

## 2. Behavior, Copy & Assets

### 2.1 Spatial data model and versioning (D-015)

- **Interval convention:** every spatial version and every Space lifetime uses half-open dates `[effectiveFrom, effectiveTo)`. `effectiveTo = null` means open-ended. A Space is *in the layout on date D* when `effectiveFrom <= D` and (`effectiveTo` is null or `D < effectiveTo`). At a split/merge on date D the predecessors get `effectiveTo = D` and the successors get `effectiveFrom = D`, so there is no gap or overlap at the transition.
- **Dates:** ISO `YYYY-MM-DD`. "Today" is the server's current UTC date.
- **Append-only spatial versions:** each Space and each Asset has a chain of spatial versions (version number 1, 2, 3…). A version stores: parent Space (for Spaces), area, `isExclusive`, geographic geometry, floorplan-relative geometry, Asset pin/boundary, `effectiveFrom`, `effectiveTo` (set only when superseded), actor, optional reason, and timestamp. The current version has `effectiveTo = null`. Writing a new version closes the previous one (`effectiveTo = new effectiveFrom`) and never edits its content. The existing `spaces` columns (`parent_space_id`, `area_sq_ft`, `is_exclusive`, `geometry_geojson`, `floorplan_overlay_json`, `effective_from`, `effective_to`, `status`) remain as the **current-state projection** and are updated in the same transaction.
- **Backfill:** the migration creates version 1 for every existing Space from its current columns (`effectiveFrom = spaces.effective_from`) and version 1 for every existing Asset (no location). Existing IDs and rows are preserved.
- **As-of resolution:** the version of a Space/Asset on date D is the version whose `[effectiveFrom, effectiveTo)` contains D. For D earlier than version 1's `effectiveFrom`, version 1 is used (no earlier history exists).
- **Effective-date policy (decided):** Phase 3 spatial changes (Asset location, Space geometry, split, merge, floorplan changes) always take effect **today**. `effectiveDate` may be omitted or equal today. A date before today is rejected with `400 effective_date_backdated` ("Backdated map changes are not supported; changes take effect today."). A date after today is rejected with `400 effective_date_future` ("Future-dated map changes are not supported; changes take effect today."). Because changes apply today, `status = 'retired'` always means "retired as of today", keeping Phase 1/2 readers consistent.
- **Agreement footprints:** when an Agreement is created, or a Space is attached to it, the server records for each linked Space the Space's spatial version current on that day (table `agreement_space_footprints`). Existing Agreements are backfilled to the linked Space's version 1 and flagged `backfilled = true`. The Agreement Dossier shows the recorded footprint and, for backfilled rows, the note: **"Footprint recorded from the initial layout captured when map history began; earlier boundary changes were not tracked."** Later boundary edits, splits, or merges never change a recorded footprint.
- **Generic routes cannot bypass history:** `POST /api/v1/spaces` may include `geometryGeoJson` / `floorplanOverlayJson`; they are validated by the same rules (§2.2) and stored as version 1. `PATCH /api/v1/spaces/{id}` rejects any change to `geometryGeoJson`, `floorplanOverlayJson`, `areaSqFt`, `status`, `effectiveFrom`, or `effectiveTo` with `409 use_spatial_endpoint` ("Use the map boundary, split, or merge actions to change space layout."). A `parentSpaceId` change through PATCH is allowed (existing behavior) but appends a new spatial version recording the new parent. `PATCH /api/v1/assets/{id}` has no location fields.

### 2.2 Geometry validation (server-side, no PostGIS)

- Geographic geometry is RFC 7946 GeoJSON, WGS84, coordinates `[longitude, latitude]`. Pins are `Point`; boundaries are `Polygon` or `MultiPolygon`.
- Reject with `400 invalid_geometry` (message names the problem): non-finite numbers; longitude outside [-180, 180]; latitude outside [-90, 90]; a ring whose first and last positions differ; fewer than 3 distinct vertices in a ring; consecutive duplicate vertices; self-intersecting rings; rings of a polygon that intersect each other; zero area; unsupported geometry types; and payloads over the size limits: at most 1,000 positions per geometry and at most 64 KiB of JSON.
- Floorplan-relative geometry uses the same Polygon/MultiPolygon rules in normalized image coordinates `[x, y]`, each in [0, 1], origin top-left.
- **Tolerance:** containment and overlap use a tolerance of **0.5 m**, computed in a local equirectangular projection centred on the parent geometry.
- **Containment:** when a Space has a boundary and its nearest ancestor Space (or, if none has a boundary, its Asset) has a boundary, every vertex of the child must lie inside the container or within 0.5 m of its edge. Violation: `400 geometry_outside_parent`.
- **Exclusive siblings:** two Spaces that are *exclusive*, share the same `parent_space_id` (or are both top-level in the same Asset), are both in the layout on the same date, and whose interior overlap area exceeds **1 m²** are rejected with `400 geometry_overlap_sibling`. Shared edges and shared vertices are allowed. Non-exclusive Spaces may overlap. Spaces with different parents (for example suites on different floors) are never compared, so stacked floors do not conflict.
- Checks run on geometry writes and on split/merge commits, inside the transaction.

### 2.3 Split and Merge

- **Split:** one source Space that is in the layout today → **2 to 20** successor Spaces with the same `asset_id` and `parent_space_id`.
- **Merge:** **2 to 20** source Spaces that are in the layout today, share the same Asset, the same `parent_space_id`, and the same Holding Entity → one successor Space with that parent.
- Successors are new Space rows (new IDs) with `status = 'active'`, `effective_from = today`. Each successor takes `spaceType` and `isExclusive` from the request, defaulting to the (first) source's values. All six space types are supported. Successors get a code unique among the Asset's Spaces that are in the layout today; duplicates → `409 space_code_conflict`.
- Sources are set to `status = 'retired'`, `effective_to = today`. They are never deleted, keep their IDs, and their Dossier URLs `/spaces/:id` keep working, showing a **Retired** badge, the retirement date, and links to successors.
- **Lineage:** an operation row (`split` or `merge`, effective date, actor, reason) plus predecessor→successor rows: one-to-many for splits, many-to-one for merges. Each source's footprint is snapshotted as its final spatial version before retirement.
- **Area conservation:** areas are integer square feet.
  - Source area known: `sum(successor areas) + commonAreaRemainderSqFt = source area` for a split (remainder defaults to 0), and `successor area = sum(source areas)` for a merge. Any mismatch → `400 area_not_conserved`. A non-zero `commonAreaRemainderSqFt` must be explained in the operation `reason`.
  - Source area unknown (null), or for a merge any source area unknown: conservation is not enforced; successor areas may be null or any non-negative integer, and the preview returns warning `source_area_unknown`.
- **Geometry (optional):** split/merge works with names and areas only. If successor boundaries are supplied they must pass §2.2; for a split, each successor boundary must lie within the source boundary when the source has one. For a merge where every source has a boundary, sources must be adjacent (share a boundary segment longer than 0.5 m, or overlap); otherwise `400 merge_not_adjacent`. The successor boundary defaults to the geometric union; if the union is disconnected it is stored as a `MultiPolygon`. If some sources lack a boundary, the successor boundary is null unless supplied.
- **Nested children:** only children in the layout today count.
  - Split of a source with active children: the request must assign **every** such child to exactly one successor (`childAssignments: [{ childSpaceId, successorIndex }]`). Missing, duplicate, or unknown assignments → `400 child_assignment_required`, and the preview lists the unassigned children. Assigned children keep their IDs, versions, Agreements, and Ledger references; their `parent_space_id` changes to the successor and a new spatial version records the new parent from today.
  - Merge: active children of all sources are re-parented automatically to the merged successor (same preservation rules).
  - Cycles and cross-asset parents remain rejected by existing `assertParent` rules.
- **Agreement conflicts.** The preview lists every draft, active, or future Agreement attached to a source, and occupancy inherited from ancestors or descendants (an Agreement on an ancestor or descendant counts as occupancy of the source).
  - No such Agreement → proceed after review.
  - Any active/future occupancy → **blocked by default**: commit returns `409 occupancy_conflict` with `conflictingAgreements: [{ id, code, status, spaceId }]`, and the preview shows the same list with links.
  - **Continuity choice** (`occupancyResolution: "continue"`): allowed only when every occupying active/future Agreement is attached to the source Space itself or its ancestors and, for a merge, all sources involved in occupancy are occupied by the **same** Agreement. With continuity, `agreement_spaces` is unchanged; the server writes continuity rows linking that Agreement to every successor. Occupancy, Rent Roll, and Atlas then treat each successor as occupied by that Agreement from the operation date. All successors of such a split stay with that Agreement.
  - A merge of Spaces occupied by **different** Agreements whose terms overlap in time is blocked (`409 occupancy_conflict`) unless every involved Space is non-exclusive.
  - Occupancy that exists only on a descendant does not qualify for continuity (the descendant is reassigned as a child instead); it blocks unless the descendant's Agreement ends before today.
  - Draft Agreements keep their `agreement_spaces` links. Activating a draft whose linked Space is retired, or not in the layout on the Agreement start date, is rejected with `409 space_retired` and `successors: [{ id, code, name }]` so the user can create or select a valid Agreement.
- **No double leasing:** creating or activating an Agreement on a Space that is retired or not in the layout for any date of the requested term → `409 space_retired` (or `409 space_not_effective`). Exclusive-occupancy checks (`assertExclusiveAvailability`) extend across lineage in both directions: predecessors, successors, and continuity-linked successors are treated as the same exclusive occupancy for overlapping dates. The check runs inside the serialized write transaction, so concurrent split/merge and activation cannot both succeed.
- **Ledger integrity:** split, merge, and boundary edits create, change, or delete no journal entries, lines, charges, payments, credits, deposits, or expenses. Financial records keep their original `space_id`. Payments, allocations, refunds, and deposit settlements on an Agreement whose Space is retired continue to work unchanged.
- **Atomicity:** sources' retirement, successors, child reassignment, lineage, continuity rows, spatial versions, idempotency record, and audit events commit in one transaction. Any failure rolls back everything. Corrections are new forward split, merge, or boundary operations.
- **Derived views:** Rent Roll, Overview, and Atlas count only Spaces in the layout on the as-of date, so retired predecessors never appear as current vacant inventory. Occupancy of a successor follows direct Agreements plus continuity. Area totals count each physical area once (leaf Spaces in the layout, or the Asset when it has no Spaces). `GET /api/v1/spaces/{id}/financial-history` returns Ledger records (journal lines, charges, expenses) that reference the Space or any predecessor/successor in its lineage, each record once.

### 2.4 Portfolio Atlas (browse-first)

- **Route:** `/assets/atlas`. Under **Assets**, a three-way switch **Properties | Space Hierarchy | Atlas** (the eight-item navigation rail is unchanged). `/assets` keeps the properties directory; `/assets?view=hierarchy` shows the portfolio-wide expandable Space Hierarchy table. Opening the Atlas always starts in browse mode.
- **Map library:** **Leaflet 1.9.4** (BSD-2-Clause), installed from npm as `leaflet` plus `@types/leaflet` and bundled by Vite (JS, CSS, marker images). No `react-leaflet`, no drawing plugin: drawing, vertex editing, snapping, undo/redo are implemented in-repo on Leaflet layers. The untracked local `public/vendor/` directory is not used and must not be committed. Leaflet renders vector layers as SVG, which is also used for the fallback canvas.
- **Street (default):** OpenStreetMap standard tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, attribution `© OpenStreetMap contributors` linking to https://www.openstreetmap.org/copyright, zoom 0–19. Enabled by default, no key.
- **Satellite (default):** Esri World Imagery `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`, attribution `Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community`, zoom 0–19. Enabled by default, no key. (USGS imagery is US-only, so it is not the default; it can be configured.)
- **Runtime configuration** (`src/config.ts`, documented in README and `AGENTS.md`):

  | Variable | Default | Purpose |
  | --- | --- | --- |
  | `SYS_ATLAS_STREET_TILE_URL` | OSM template above | Street tile URL template (`{z}`, `{x}`, `{y}`) |
  | `SYS_ATLAS_STREET_ATTRIBUTION` | OSM attribution above | Street attribution (plain text or simple link) |
  | `SYS_ATLAS_STREET_MAX_ZOOM` | `19` | Street max zoom |
  | `SYS_ATLAS_SATELLITE_TILE_URL` | Esri template above | Satellite tile URL template |
  | `SYS_ATLAS_SATELLITE_ATTRIBUTION` | Esri attribution above | Satellite attribution |
  | `SYS_ATLAS_SATELLITE_MAX_ZOOM` | `19` | Satellite max zoom |
  | `SYS_ATLAS_SATELLITE_ENABLED` | `1` | `0` disables Satellite |
  | `SYS_ATLAS_TILE_TIMEOUT_MS` | `8000` | Time before tiles still unloaded count as failed |

  Templates must start with `https://` or with `/` (same-origin, for a self-hosted tile server proxied by the deployment). Invalid values fall back to the default and are logged without secrets. `GET /api/v1/atlas/config` returns only templates, attribution, zoom limits, and enabled flags — never keys. If Satellite is disabled, the switch shows **Satellite unavailable** with "Satellite imagery is turned off for this deployment." and Street keeps working.
- **Privacy:** tile requests are ordinary browser image requests carrying only z/x/y; no tenant, Agreement, or Ledger data, no cookies for third-party hosts (`crossorigin` not set, default referrer policy trimmed by the browser). README documents using a self-hosted tile server for deployments that must not contact third parties.
- **Fallback:** if the browser is offline, or no tile of the active layer loads within the timeout, or tile errors exceed loaded tiles, show a non-blocking banner **"Map tiles could not be loaded. Showing saved boundaries and the property list."** with a **Retry** button. The map area switches to a **fallback canvas**: the same saved boundaries, pins, labels, colours, and click-to-preview, drawn as SVG fitted to the visible features on a neutral token-coloured background with a light graticule. Beside or below it the linked property/space list stays visible. If nothing has geometry, the canvas shows **"No mapped locations yet."** and the list. Partial tile failures never break the page. Switching Street/Satellite keeps the selection and retries tiles.
- **Browse behaviour:** initial view fits all visible located Assets (world view if none). Pan, zoom, **Reset extent**, a **Street | Satellite** switch, and a legend. Pins for Assets without boundaries; boundaries drawn as polygons; Space boundaries drawn when zoomed into an Asset or when a Space is selected.
- **Status colours** (always with text/icon in legend, preview, and list): **Occupied** (an active Agreement covers the Space on the as-of date, directly, through an ancestor, or through continuity), **Vacant** (none), **Notice given** (occupied and the Agreement has a `move_out_date`, or is terminated with a future end date, on or after the as-of date). An Asset takes the status of its Spaces: Occupied if any leasable Space is occupied, otherwise Vacant. Retired Spaces appear only in as-of views before their retirement and are labelled **Retired**.
- **Filters:** Portfolio, Holding Entity, Asset, Space type, occupancy/status, text search (property, space, tenant), and **As of** date. **Clear filters** resets them. Filters are stored in the URL query.
- **Preview:** clicking a pin or boundary opens a lightweight read-only preview panel: property, space, type, area, status, current tenant, Agreement, with links **Open dossier** and **Show in hierarchy**. No edit controls.
- **Without a map location:** a labelled list of visible Assets that have no pin or boundary, each linking to its Dossier; editors also see **Set location** in that Dossier's Actions menu.

### 2.5 Explicit edit mode

- Browse mode has no drawing tools, draggable vertices or pins, or inline forms (D-013).
- Only `owner_admin` and `operator_manager` see **Edit Map Boundaries** in the Atlas Actions menu. Entering it opens edit mode with banner **"Editing map boundaries"**, tools **Place pin**, **Draw boundary**, **Reshape**, **Split boundary**, **Merge boundaries**, **Undo**, **Redo**, snapping to existing vertices and edges (within 10 screen pixels), and **Save** and **Discard**.
- **Save** opens a review listing each changed item with before/after, then **Confirm save**. Boundary splits and merges drawn here continue into the guided Split / Merge stepper (§2.6) instead of saving directly. **Discard** saves nothing. Leaving edit mode (or navigating away) with unsaved changes asks **"Discard unsaved map changes?"**. After save or discard the Atlas returns to read-only browse mode.
- Asset location can be set by clicking the map in **Place pin** or by typing latitude and longitude in the edit panel (validated per §2.2).

### 2.6 Split / Merge steppers

- Entry points: Space Dossier Actions menu (**Split space**, **Merge with…**), Space Hierarchy row actions, Map edit mode, and `Cmd/Ctrl+K` (permitted roles only). Works without opening the map.
- Steps: **1. Review** the Space(s) and occupancy conflicts (blocking conflicts link to Agreements; the continuity option appears only when allowed) → **2. Define** successors (split) or the merged Space (merge): names, codes, types, areas, optional common-area remainder, child assignments, optional drawing → **3. Review** before/after, lineage, and effects on Agreements and history → **4. Confirm**. **Cancel** at any step discards everything. After commit, navigate to the successor Space Dossier.

### 2.7 Bi-directional navigation

- **Map → records:** select → preview → Asset or Space Dossier → child Spaces, Agreements, tenants, permitted Ledger records.
- **Hierarchy ↔ Map:** the Space Hierarchy table (Property → Spaces, expandable) shows type, area, status (text + icon), current tenant, **View on map**, and a Dossier link. **View on map** opens `/assets/atlas?select=space:<id>` (or `asset:<id>`) focused and highlighted. The preview and selection offer **Show in hierarchy**, which opens the hierarchy with that row expanded, scrolled into view, and highlighted.
- **Records → Map:** Asset, Space, Party/Tenant, and Agreement Dossiers have **View on map**. A Party or Agreement linked to several Spaces shows all of them highlighted and lists them for choosing one. Retired Spaces open the Atlas as of the day before retirement with a note.
- **Tenant → records:** Tenant Dossier → Agreement → Spaces and Asset → breadcrumbs back to the Tenant.
- Historical Space Dossiers show **Predecessors** and **Successors** links and a **Spatial history** list (versions with dates, actor, reason). Agreement Dossiers link the original Space and show its recorded footprint (§2.1). Ledger records that reference retired Spaces still open those Dossiers.
- Unlocated records: **View on map** opens the Atlas with the message **"<name> has no map location yet."** and highlights it in **Without a map location**.
- URL state: `view`, filters, `select`, `asOf`, `layer`, and `floorplan` live in query parameters; browser Back returns to the previous view and selection; reloading restores them.
- After any saved change, the Map, hierarchy, Dossiers, Rent Roll, and Activity refresh without a manual reload.

### 2.8 Optional indoor floorplans

- Editors can attach a floorplan to an Asset or to a Space (for example a building or floor) and optionally position it on the map as an image overlay with bounds (two opposite corners in WGS84), rotation (0–359°), and opacity (0–1). Alignment and opacity change only in edit mode, through review and save.
- **Accepted files:** PNG, JPEG, WebP only, detected by magic bytes (not by file name or declared type); maximum **5 MiB**; maximum 10,000 × 10,000 pixels. SVG, HTML, PDF, and anything else → `400 unsupported_floorplan_type`; too large → `400 floorplan_too_large`.
- **Upload format:** JSON body `{ fileName, contentBase64, ... }` (no multipart dependency). Fastify `bodyLimit` for this route is 8 MiB.
- **Storage:** bytes stored in the database (`floorplan_versions.image_bytes`) behind a small `FloorplanStore` interface so Phase 4 can move them to the storage adapter. No filesystem paths derived from user input.
- **Serving:** `GET /api/v1/floorplans/{id}/versions/{versionId}/image` requires a session (`401` otherwise), enforces entity scope (`404` out of scope), returns the detected `Content-Type`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline`, and `Cache-Control: private, no-store`. The SPA loads images with `fetch` through the same-origin session and displays them via object URLs in `<img>` or Leaflet `imageOverlay` — never inline SVG markup, never `dangerouslySetInnerHTML`.
- **Versioning:** replacing a floorplan creates a new version; previous versions and their images are kept and readable, so historical indoor geometry stays understandable. Indoor Spaces store floorplan-relative polygons in spatial versions (`floorplan_geometry_json`) and are assigned to a floorplan. An indoor Space without geographic geometry resolves **View on map** to the nearest ancestor Space or Asset that has a location.
- Atlas: a **Floorplan** switch appears when the selected Asset/Space has one; all viewers can show/hide it and change nothing.

### 2.9 RBAC, scoping, audit

| Capability | Owner / Admin | Operator / Manager | Accountant / Bookkeeper | Viewer |
| --- | --- | --- | --- | --- |
| View Atlas, hierarchy, floorplans, history, lineage, Dossiers | Full | Assigned entities | Portfolio-wide | Assigned scope |
| Previews and commits: location, boundaries, split, merge, floorplans | Yes | Assigned entities | No (`403`) | No (`403`) |
| Tile provider configuration | Deployment environment only | No | No | No |

- Reuse `view` for reads and `mutate_assets` for every preview and write. `partner_portal` and `occupant_portal` get `403` on every Phase 3 route. Unauthenticated → `401`.
- Entity/Portfolio scoping applies to Atlas features, unlocated lists, hierarchy, counts, history, lineage, financial history, floorplan metadata and images, locate, search, activity, previews, and mutations. Out-of-scope or missing records → `404`, and they never appear in counts, aggregates, or links.
- Financial amounts in Atlas previews follow Phase 2 `ledger_view` (all four core roles); Phase 3 adds no new financial exposure.
- Every committed change writes an immutable `audit_events` row (`category = 'asset'`) in the same transaction with actor, role, timestamp, target, `holdingEntityId`, before/after, and correlation ID. Actions: `asset.location.update`, `space.geometry.update`, `space.split`, `space.merge`, `space.child.reparent`, `floorplan.create`, `floorplan.version.create`, `floorplan.overlay.update`. Previews, failed, and cancelled operations write nothing. Audit payloads contain geometry summaries (type, vertex count, bounding box) rather than full coordinate arrays.

### 2.10 Usability, copy, demo data

- Existing design-token components, light/dark themes, WCAG 2.1 AA. Every mapped record is reachable by keyboard through the hierarchy table. Desktop `1280×800` and mobile `390×844` with no horizontal page overflow; on mobile a **Map | List** switch is shown.
- Copy uses the exact strings quoted in this spec where given; other labels are plain language.
- Seed data (synthetic only): located Assets with pins and boundaries, Space boundaries, at least one Asset **Without a map location**, one retired/successor lineage example, and one small generated PNG floorplan with an indoor Space assigned.
- Update `README.md` and `AGENTS.md` with the Atlas configuration table and the third-party tile note.

## 3. Technical Contract

### 3.1 Persistence — forward-only migration `src/db/migrations/0003_v2_atlas.sql`

ANSI SQL compatible with SQLite and PostgreSQL, no PostGIS, idempotent `IF NOT EXISTS`, foreign keys enforced. Tables:

| Table | Key columns |
| --- | --- |
| `asset_spatial_versions` | `id`, `asset_id`, `version_number`, `pin_geojson`, `boundary_geojson`, `effective_from`, `effective_to`, `actor_user_id`, `reason`, `created_at`; unique (`asset_id`, `version_number`) |
| `space_spatial_versions` | `id`, `space_id`, `version_number`, `parent_space_id`, `area_sq_ft`, `is_exclusive`, `geometry_geojson`, `floorplan_id`, `floorplan_geometry_json`, `effective_from`, `effective_to`, `change_kind` (`initial` \| `backfill` \| `geometry` \| `area` \| `reparent` \| `split` \| `merge` \| `retire`), `operation_id`, `actor_user_id`, `reason`, `created_at`; unique (`space_id`, `version_number`) |
| `space_operations` | `id`, `kind` (`split` \| `merge`), `asset_id`, `holding_entity_id`, `effective_date`, `common_area_remainder_sq_ft`, `occupancy_resolution` (`none` \| `continue`), `reason`, `actor_user_id`, `created_at` |
| `space_lineage` | `operation_id`, `predecessor_space_id`, `successor_space_id`; primary key all three |
| `space_lineage_continuity` | `operation_id`, `agreement_id`, `successor_space_id`; primary key all three |
| `agreement_space_footprints` | `agreement_id`, `space_id`, `space_spatial_version_id`, `backfilled`, `captured_at`; primary key (`agreement_id`, `space_id`) |
| `floorplans` | `id`, `asset_id`, `space_id` (nullable), `name`, `current_version_number`, `created_at`, `updated_at` |
| `floorplan_versions` | `id`, `floorplan_id`, `version_number`, `content_type`, `byte_size`, `width_px`, `height_px`, `image_bytes` (BLOB / BYTEA), `overlay_bounds_json`, `rotation_deg`, `opacity`, `actor_user_id`, `created_at` |

Append-only protection: SQLite triggers reject `DELETE` on all these tables and reject `UPDATE` except setting `effective_to` from null to a date on version tables; PostgreSQL equivalents are added in `src/db/migrate.ts` like the Phase 2 triggers. Backfill inserts run inside the migration. `spaces.floorplan_overlay_json` stays reserved/unused by new writes (floorplan-relative geometry lives in versions).

### 3.2 Idempotency and concurrency

- Commits (`POST /assets/{id}/location`, `POST /spaces/{id}/geometry`, `POST /spaces/{id}/split`, `POST /spaces/merge`, floorplan create/version/overlay writes) require `Idempotency-Key` (missing → `400 idempotency_key_required`) and reuse Phase 2 `withIdempotency`. Same key + same payload → original response; same key + different payload → `409 idempotency_key_reused`.
- Commits carry `expectedVersions`: `{ [recordId]: versionNumber }` for every affected Asset/Space (and floorplan). Mismatch → `409 stale_version`, nothing changes.
- Conflicts, versions, and permissions are rechecked inside the commit transaction; SQLite writes are serialized by the existing connection mutex.

### 3.3 REST API (`/api/v1`, OpenAPI 3.1)

Update `openapi/openapi.yaml`, serve it at `GET /api/v1/openapi.json`, regenerate `web/src/api/schema.d.ts`. camelCase JSON. Request bodies and query strings reject unknown fields with `400` (strict Zod schemas). Errors use the existing envelope and codes above.

| Method and route | Purpose | Capability |
| --- | --- | --- |
| `GET /atlas/config` | Tile layers: templates, attribution, zoom, enabled | `view` |
| `GET /atlas` | `FeatureCollection` of visible Assets/Spaces in the layout on `asOf`, with status, lineage flags, filters (`portfolioId`, `holdingEntityId`, `assetId`, `spaceType`, `occupancy`, `q`, `bbox`), `limit`/`offset`; plus `unlocated` Assets and `counts` | `view` |
| `GET /atlas/hierarchy` | Portfolio-wide Property → Space table rows as of `asOf` with the same filters | `view` |
| `GET /atlas/locate?type=asset\|space\|party\|agreement&id=` | Map targets (locations, resolved ancestor locations, unlocated flags) | `view` |
| `GET /assets/{id}/spatial-history` | Asset spatial versions | `view` |
| `GET /spaces/{id}/spatial-history` | Space versions, predecessors, successors, operations, continuity | `view` |
| `GET /spaces/{id}/financial-history` | Ledger records across lineage, deduplicated | `view` |
| `GET /agreements/{id}/footprints` | Recorded Space footprints with `backfilled` flag | `view` |
| `POST /assets/{id}/location/preview`, `POST /assets/{id}/location` | Preview / save new Asset pin and/or boundary version (`pin`, `boundary`, `expectedVersions`, optional `effectiveDate`, `reason`) | `mutate_assets` |
| `POST /spaces/{id}/geometry/preview`, `POST /spaces/{id}/geometry` | Preview / save new Space boundary or floorplan geometry version (`geometry`, `floorplanGeometry`, `areaSqFt`, `expectedVersions`, …) | `mutate_assets` |
| `POST /spaces/{id}/split/preview`, `POST /spaces/{id}/split` | Split preview / commit | `mutate_assets` |
| `POST /spaces/merge/preview`, `POST /spaces/merge` | Merge preview / commit (`sourceSpaceIds`, `successor`, …) | `mutate_assets` |
| `GET /floorplans?assetId=`, `POST /floorplans` | List / create floorplan with first image version | read `view`; write `mutate_assets` |
| `GET /floorplans/{id}` | Metadata and versions | `view` |
| `POST /floorplans/{id}/versions` | Upload replacement image (new version) | `mutate_assets` |
| `POST /floorplans/{id}/overlay` | Save overlay bounds, rotation, opacity | `mutate_assets` |
| `GET /floorplans/{id}/versions/{versionId}/image` | Authenticated, scoped image bytes | `view` |

- Previews make no changes and return proposed successors, areas, geometry, affected children, affected Agreements, `blockingConflicts`, `continuityAvailable`, and `warnings`.
- Extended responses (additive, existing fields unchanged): `GET /assets/{id}/space-tree` accepts `asOf` and adds `status`, occupancy, lineage, `hasLocation`; `GET /spaces/{id}` adds `spatialVersion`, `predecessors`, `successors`, `retiredAt`, `mapLocation`; `GET /assets/{id}` adds location and `mapLocation`; `GET /agreements/{id}` adds footprint summaries; Rent Roll accepts `asOf` layout; Activity and Search include lineage/retired labels and map links within scope.
- Agreement create/activate enforce §2.3 "No double leasing".

### 3.4 Modules and layout

- `src/modules/atlas/`: `routes.ts`, `schemas.ts`, `config.ts`, `geometry.ts` (validation, tolerance, containment, overlap, adjacency, union), `versions.ts`, `lineage.ts`, `split-merge.ts`, `occupancy-lineage.ts`, `floorplans.ts`, `queries.ts`. `src/extensions/atlas.ts` re-exports the module entry.
- `web/src/features/atlas/`: `AtlasPage.tsx`, `AtlasMap.tsx` (Leaflet), `FallbackCanvas.tsx`, `HierarchyTable.tsx`, `EditMode.tsx`, `SplitStepper.tsx`, `MergeStepper.tsx`, `FloorplanLayer.tsx`, each under 400 lines.
- Dependencies: `leaflet` 1.9.x and `@types/leaflet` only.

### 3.5 Implementation plan and PR split

Ship as **one PR** into `main` so the Atlas never points at half-built screens. Within the branch, implement in this order: (1) migration, backfill, geometry validation; (2) spatial versions, as-of queries, agreement footprints; (3) split/merge with lineage, children, occupancy continuity, double-leasing checks, idempotency, audit; (4) Atlas config, queries, locate, floorplans; (5) OpenAPI and generated types; (6) SPA Atlas, fallback, hierarchy, edit mode, steppers, navigation links; (7) seed, docs, unit tests. If the PR becomes unreviewable, `@Code` may ask `@Code Planner` before splitting.

### 3.6 Files

| Path | Change |
| --- | --- |
| `src/db/migrations/0003_v2_atlas.sql`, `src/db/migrate.ts` | New schema, backfill, append-only triggers |
| `src/modules/atlas/**`, `src/extensions/atlas.ts`, `src/app.ts`, `src/config.ts` | Atlas module, registration, tile config |
| `src/modules/assets/*`, `src/modules/agreements/*`, `src/modules/rent-roll/*`, `src/modules/search/*`, `src/modules/audit/*` | Bypass protection, lineage occupancy, as-of layout, links |
| `openapi/openapi.yaml`, `web/src/api/schema.d.ts` | Contract and generated types |
| `web/src/App.tsx`, `web/src/features/atlas/**`, `web/src/features/assets/*`, `web/src/features/parties/*`, `web/src/features/agreements/*`, `web/src/features/ledger/*` | Routes, Atlas UI, View on map links |
| `package.json`, `package-lock.json` | Leaflet dependencies |
| `src/scripts/seed.ts`, `README.md`, `AGENTS.md`, `tests/unit/**`, `tests/README.md` | Demo data, docs, unit tests |

Must stay unchanged: `v1-archive` branch/tag, untracked `public/vendor/`, Phase 1/2 migrations.

### 3.7 Compatibility

Current Chrome/Chromium, Firefox, Safari; desktop and mobile widths above. Existing API clients and URLs keep working. Existing Phase 1/2 data and IDs preserved.

## 4. Acceptance Criteria

`@Code` owns permanent unit tests in `tests/unit/`. `@Test` owns independent black-box Playwright E2E tests in `tests/e2e/`. Both update `tests/README.md` in plain English.

- **AC-1 [unit]:** `0003_v2_atlas.sql` applies forward-only on a database with Phase 1 and Phase 2 data, with foreign keys enforced; re-running migrations is a no-op; all existing records and references remain; every Space and Asset gets spatial version 1; existing Agreements get backfilled footprints; no financial records are created or changed.
- **AC-2 [unit]:** Valid Points, Polygons, and MultiPolygons are accepted; non-finite/out-of-range coordinates, open rings, degenerate, self-intersecting, zero-area, oversized geometries, children outside parents beyond 0.5 m, and overlapping exclusive siblings beyond 1 m² are rejected with `400`; different-parent (stacked floor) Spaces are not treated as overlapping; `POST`/`PATCH /spaces` cannot bypass validation or history (`409 use_spatial_endpoint` for spatial PATCH fields).
- **AC-3 [unit]:** Splitting a vacant Space into two or more and merging sibling Spaces creates successors and full lineage, retires originals (still readable at their URLs), and conserves area including an explicit common-area remainder; unknown source area yields the documented warning; both work without geometry; cross-asset or non-sibling merges, retired sources, invalid areas, duplicate codes, and missing/invalid child assignments are rejected atomically; assigned/merged children keep IDs and history.
- **AC-4 [unit]:** An as-of query before a split, merge, or boundary edit returns the earlier layout and on/after the change returns the later layout, with no gap or overlap at the transition; backdated and future `effectiveDate` values are rejected with the documented errors; original Agreement footprints remain readable with the backfill note; retired Space URLs resolve.
- **AC-5 [unit]:** Conflicting occupancy blocks split/merge by default with linked Agreements; `occupancyResolution: "continue"` is accepted only under §2.3 rules and keeps the original Agreement and tenant across successors; merges of Spaces occupied by different overlapping Agreements are blocked unless non-exclusive; draft activation or new Agreements on retired/not-yet-effective Spaces are rejected with successors; exclusive Agreements cannot double-lease through lineage, including concurrent split/merge and activation.
- **AC-6 [unit]:** After splits, merges, and boundary edits, all Agreement and Ledger records are byte-for-byte unchanged; later permitted payments and deposit settlements on the original Agreement succeed; Rent Roll, Overview, and Atlas totals do not double-count and exclude retired predecessors from current inventory; `financial-history` across lineage has no duplicates.
- **AC-7 [unit]:** Atlas filters, bounding box, pagination, text search, and as-of queries return expected scoped results; unlocated Assets are listed separately; hierarchy and locate endpoints resolve Assets, Spaces, Parties, and Agreements, including indoor Spaces through ancestors.
- **AC-8 [unit]:** Every new and extended route is in valid OpenAPI 3.1; `web/src/api/schema.d.ts` matches regeneration; requests/responses validate; unknown fields return `400`; preview endpoints change no data.
- **AC-9 [unit]:** Commits require `Idempotency-Key` (`400` if missing); identical retries do not duplicate changes; key reuse with a different payload and stale `expectedVersions` return `409`; an injected failure rolls back the whole transaction including lineage, continuity, versions, and audit events.
- **AC-10 [unit]:** All four core roles and both portal roles are tested on every Phase 3 read, preview, and write route, including floorplan images; unauthenticated → `401`; Accountant/Bookkeeper and Viewer read within scope and get `403` on every preview/write; portal roles get `403`; Managers and Viewers cannot read or change out-of-scope data, and it is absent from counts, history, lineage, search, and images (`404`).
- **AC-11 [unit]:** Each committed spatial change writes a scrubbed immutable `asset` audit event with `holdingEntityId`, before/after, and correlation ID in the same transaction; previews and failures write none.
- **AC-12 [unit]:** With no map configuration, `GET /atlas/config` returns enabled default Street (OSM) and Satellite (Esri) layers with attribution; custom environment values override defaults; invalid values fall back to defaults; Satellite can be disabled; the response exposes no secrets.
- **AC-13 [e2e]:** A signed-in user opens Assets → Atlas and sees Street tiles requested by default (deterministic tile fixtures allowed in CI), switches to Satellite and back, and filters by entity, space type, and occupancy; legend and occupancy overlay with text/icon are visible; no drawing or editing controls appear.
- **AC-14 [e2e]:** With all tile requests blocked, the Atlas shows the failure banner, **Retry**, the fallback canvas with saved boundaries, and the linked list with Dossier links; **Retry** after restoring tiles loads the map.
- **AC-15 [e2e]:** A Manager enters **Edit Map Boundaries**, sets a previously unlocated Asset's location, draws and reshapes a boundary, uses undo/redo, discards one draft with no change, and saves another through review; the Atlas returns to read-only browse mode.
- **AC-16 [e2e]:** An Owner/Admin splits a Space from Map edit mode and merges the resulting Spaces from a Space Dossier; each flow shows review before saving; Cancel saves nothing; a historical Agreement opens its original Space with its footprint; predecessor/successor links connect original and successor Spaces.
- **AC-17 [e2e]:** Navigation works both ways: Map → Asset/Space → Agreement → Tenant; Tenant → Agreement → Space → **View on map**; hierarchy row → Map → same highlighted selection; Map → **Show in hierarchy**. Browser Back and reloading a shared URL restore view, filters, selection, and as-of date.
- **AC-18 [e2e]:** For Accountant/Bookkeeper and Viewer, Atlas, hierarchy, Dossiers, and `Cmd/Ctrl+K` show no edit, drawing, split, or merge actions, while viewing and navigation remain available; direct write API calls by those users are rejected.
- **AC-19 [e2e]:** An editor attaches a floorplan, positions it, and assigns an indoor Space; a Viewer can open the floorplan and toggle its visibility; unauthenticated or out-of-scope image requests are denied; unsupported files are rejected in the UI. File validation: floorplan uploads accept PNG/JPEG/WebP by magic bytes and reject SVG (including SVG renamed or declared as PNG), HTML, oversized files, and over-dimension images; stored versions are preserved on replacement; image responses (verified by API assertions in the E2E suite) carry the detected type, `nosniff`, restrictive CSP, and `private, no-store`.
- **AC-20 [e2e]:** Atlas, edit mode, and Split/Merge flows show no runtime errors or horizontal page overflow at `1280×800` and `390×844`, in light and dark themes; keyboard navigation and the hierarchy alternative work; mobile offers the Map | List switch.
- **AC-21 [manual-only: requires live external tile services]:** `@Test` verifies in a real browser with default configuration that actual Street tiles render and are recognizable, and the same for Satellite. If the external service cannot be reached, report **Not checked** with the reason; mocked tiles alone do not satisfy this.
- **AC-22 [e2e]:** `@Test` independently runs black-box API and Playwright tests derived from this frozen spec, commits permanent tests to `tests/e2e/`, and reports QA PASS or FAIL directly to `@Code Planner`. No merge without independent QA PASS.
- **AC-23 [ci]:** `build-and-test` and `secret-and-pii-check` pass with no Phase 1 or Phase 2 regressions; no personal information, secrets, or API keys are introduced; `public/vendor/` is not committed.

## 5. Guardrails & Release Gate

- **Guardrails:** D-004 lineage and historical Space references; D-011 portable forward-only migrations; D-012 default-deny RBAC, scoping, immutable audit; D-013 typed client and view/edit separation; D-014 immutable Ledger; D-015 append-only spatial versions. No third-party data beyond anonymous tile requests. Synthetic data only.
- **Tests:** `@Code` owns permanent unit tests in `tests/unit/`; `@Test` owns independent black-box Playwright E2E tests in `tests/e2e/` and plain-English `tests/README.md` updates. CI must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review, and independent QA PASS from `@Test`; then delete this spec on `main` and close Issue #13.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

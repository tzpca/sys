CREATE TABLE IF NOT EXISTS asset_spatial_versions (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  version_number INTEGER NOT NULL,
  pin_geojson TEXT,
  boundary_geojson TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  actor_user_id TEXT REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (asset_id, version_number)
);

CREATE TABLE IF NOT EXISTS space_spatial_versions (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  version_number INTEGER NOT NULL,
  parent_space_id TEXT REFERENCES spaces(id),
  area_sq_ft INTEGER,
  is_exclusive INTEGER NOT NULL DEFAULT 1,
  geometry_geojson TEXT,
  floorplan_id TEXT,
  floorplan_geometry_json TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  change_kind TEXT NOT NULL CHECK (change_kind IN (
    'initial', 'backfill', 'geometry', 'area', 'reparent', 'split', 'merge', 'retire'
  )),
  operation_id TEXT,
  actor_user_id TEXT REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (space_id, version_number)
);

CREATE TABLE IF NOT EXISTS space_operations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('split', 'merge')),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  effective_date TEXT NOT NULL,
  common_area_remainder_sq_ft INTEGER,
  occupancy_resolution TEXT NOT NULL CHECK (occupancy_resolution IN ('none', 'continue')),
  reason TEXT,
  actor_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS space_lineage (
  operation_id TEXT NOT NULL REFERENCES space_operations(id),
  predecessor_space_id TEXT NOT NULL REFERENCES spaces(id),
  successor_space_id TEXT NOT NULL REFERENCES spaces(id),
  PRIMARY KEY (operation_id, predecessor_space_id, successor_space_id)
);

CREATE TABLE IF NOT EXISTS space_lineage_continuity (
  operation_id TEXT NOT NULL REFERENCES space_operations(id),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  successor_space_id TEXT NOT NULL REFERENCES spaces(id),
  PRIMARY KEY (operation_id, agreement_id, successor_space_id)
);

CREATE TABLE IF NOT EXISTS agreement_space_footprints (
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  space_id TEXT NOT NULL REFERENCES spaces(id),
  space_spatial_version_id TEXT NOT NULL REFERENCES space_spatial_versions(id),
  backfilled INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (agreement_id, space_id)
);

CREATE TABLE IF NOT EXISTS floorplans (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  name TEXT NOT NULL,
  current_version_number INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS floorplan_versions (
  id TEXT PRIMARY KEY,
  floorplan_id TEXT NOT NULL REFERENCES floorplans(id),
  version_number INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width_px INTEGER NOT NULL,
  height_px INTEGER NOT NULL,
  image_bytes BLOB NOT NULL,
  overlay_bounds_json TEXT,
  rotation_deg INTEGER NOT NULL DEFAULT 0,
  opacity REAL NOT NULL DEFAULT 1,
  actor_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (floorplan_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_asset_spatial_asset ON asset_spatial_versions(asset_id);
CREATE INDEX IF NOT EXISTS idx_space_spatial_space ON space_spatial_versions(space_id);
CREATE INDEX IF NOT EXISTS idx_space_lineage_pred ON space_lineage(predecessor_space_id);
CREATE INDEX IF NOT EXISTS idx_space_lineage_succ ON space_lineage(successor_space_id);
CREATE INDEX IF NOT EXISTS idx_floorplans_asset ON floorplans(asset_id);
CREATE INDEX IF NOT EXISTS idx_continuity_successor ON space_lineage_continuity(successor_space_id);

INSERT INTO asset_spatial_versions (
  id, asset_id, version_number, pin_geojson, boundary_geojson,
  effective_from, effective_to, actor_user_id, reason, created_at
)
SELECT
  'asv-' || assets.id,
  assets.id,
  1,
  NULL,
  NULL,
  substr(assets.created_at, 1, 10),
  NULL,
  NULL,
  'backfill',
  assets.created_at
FROM assets
WHERE NOT EXISTS (
  SELECT 1 FROM asset_spatial_versions v WHERE v.asset_id = assets.id
);

INSERT INTO space_spatial_versions (
  id, space_id, version_number, parent_space_id, area_sq_ft, is_exclusive,
  geometry_geojson, floorplan_id, floorplan_geometry_json, effective_from, effective_to,
  change_kind, operation_id, actor_user_id, reason, created_at
)
SELECT
  'ssv-' || spaces.id,
  spaces.id,
  1,
  spaces.parent_space_id,
  spaces.area_sq_ft,
  spaces.is_exclusive,
  spaces.geometry_geojson,
  NULL,
  NULL,
  spaces.effective_from,
  NULL,
  'backfill',
  NULL,
  NULL,
  'backfill',
  spaces.created_at
FROM spaces
WHERE NOT EXISTS (
  SELECT 1 FROM space_spatial_versions v WHERE v.space_id = spaces.id
);

INSERT INTO agreement_space_footprints (
  agreement_id, space_id, space_spatial_version_id, backfilled, captured_at
)
SELECT
  x.agreement_id,
  x.space_id,
  v.id,
  1,
  a.created_at
FROM agreement_spaces x
JOIN agreements a ON a.id = x.agreement_id
JOIN space_spatial_versions v ON v.space_id = x.space_id AND v.version_number = 1
WHERE NOT EXISTS (
  SELECT 1 FROM agreement_space_footprints f
  WHERE f.agreement_id = x.agreement_id AND f.space_id = x.space_id
);

CREATE TRIGGER IF NOT EXISTS asset_spatial_versions_no_delete
BEFORE DELETE ON asset_spatial_versions
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS asset_spatial_versions_update_guard
BEFORE UPDATE ON asset_spatial_versions
WHEN NOT (
  OLD.effective_to IS NULL
  AND NEW.effective_to IS NOT NULL
  AND NEW.id = OLD.id
  AND NEW.asset_id = OLD.asset_id
  AND NEW.version_number = OLD.version_number
  AND IFNULL(NEW.pin_geojson, '') = IFNULL(OLD.pin_geojson, '')
  AND IFNULL(NEW.boundary_geojson, '') = IFNULL(OLD.boundary_geojson, '')
  AND NEW.effective_from = OLD.effective_from
  AND IFNULL(NEW.actor_user_id, '') = IFNULL(OLD.actor_user_id, '')
  AND IFNULL(NEW.reason, '') = IFNULL(OLD.reason, '')
  AND NEW.created_at = OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_spatial_versions_no_delete
BEFORE DELETE ON space_spatial_versions
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_spatial_versions_update_guard
BEFORE UPDATE ON space_spatial_versions
WHEN NOT (
  OLD.effective_to IS NULL
  AND NEW.effective_to IS NOT NULL
  AND NEW.id = OLD.id
  AND NEW.space_id = OLD.space_id
  AND NEW.version_number = OLD.version_number
  AND IFNULL(NEW.parent_space_id, '') = IFNULL(OLD.parent_space_id, '')
  AND IFNULL(NEW.area_sq_ft, -1) = IFNULL(OLD.area_sq_ft, -1)
  AND NEW.is_exclusive = OLD.is_exclusive
  AND IFNULL(NEW.geometry_geojson, '') = IFNULL(OLD.geometry_geojson, '')
  AND IFNULL(NEW.floorplan_id, '') = IFNULL(OLD.floorplan_id, '')
  AND IFNULL(NEW.floorplan_geometry_json, '') = IFNULL(OLD.floorplan_geometry_json, '')
  AND NEW.effective_from = OLD.effective_from
  AND NEW.change_kind = OLD.change_kind
  AND IFNULL(NEW.operation_id, '') = IFNULL(OLD.operation_id, '')
  AND IFNULL(NEW.actor_user_id, '') = IFNULL(OLD.actor_user_id, '')
  AND IFNULL(NEW.reason, '') = IFNULL(OLD.reason, '')
  AND NEW.created_at = OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_operations_no_update
BEFORE UPDATE ON space_operations
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_operations_no_delete
BEFORE DELETE ON space_operations
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_lineage_no_update
BEFORE UPDATE ON space_lineage
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_lineage_no_delete
BEFORE DELETE ON space_lineage
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_lineage_continuity_no_update
BEFORE UPDATE ON space_lineage_continuity
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS space_lineage_continuity_no_delete
BEFORE DELETE ON space_lineage_continuity
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS agreement_space_footprints_no_update
BEFORE UPDATE ON agreement_space_footprints
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS agreement_space_footprints_no_delete
BEFORE DELETE ON agreement_space_footprints
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS floorplans_no_delete
BEFORE DELETE ON floorplans
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS floorplan_versions_no_update
BEFORE UPDATE ON floorplan_versions
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

CREATE TRIGGER IF NOT EXISTS floorplan_versions_no_delete
BEFORE DELETE ON floorplan_versions
BEGIN
  SELECT RAISE(ABORT, 'append-only table');
END;

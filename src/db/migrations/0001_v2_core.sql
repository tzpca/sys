CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'owner_admin',
    'operator_manager',
    'accountant_bookkeeper',
    'viewer',
    'partner_portal',
    'occupant_portal'
  )),
  is_active INTEGER NOT NULL DEFAULT 1,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  mfa_secret_encrypted TEXT,
  mfa_recovery_codes_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holding_entities (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT REFERENCES portfolios(id),
  legal_name TEXT NOT NULL,
  ownership_splits_json TEXT NOT NULL DEFAULT '[]',
  tax_jurisdiction TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_entity_scopes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  holding_entity_id TEXT REFERENCES holding_entities(id),
  portfolio_id TEXT REFERENCES portfolios(id),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, holding_entity_id, portfolio_id)
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  name TEXT NOT NULL,
  address TEXT,
  asset_class TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CAD',
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  parent_space_id TEXT REFERENCES spaces(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  space_type TEXT NOT NULL CHECK (space_type IN (
    'residential', 'commercial', 'industrial', 'land', 'parking', 'storage'
  )),
  area_sq_ft INTEGER,
  is_exclusive INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  geometry_geojson TEXT,
  floorplan_overlay_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('person', 'organization')),
  display_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  email TEXT,
  normalized_email TEXT,
  phone TEXT,
  address TEXT,
  tax_profile_json TEXT,
  insurance_profile_json TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS party_roles (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id),
  role TEXT NOT NULL CHECK (role IN (
    'occupant', 'guarantor', 'vendor', 'owner_partner', 'contact'
  )),
  holding_entity_id TEXT REFERENCES holding_entities(id),
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS party_roles_unique
  ON party_roles (party_id, role, holding_entity_id);

CREATE TABLE IF NOT EXISTS agreements (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'terminated', 'settled')),
  current_version_number INTEGER NOT NULL DEFAULT 1,
  start_date TEXT NOT NULL,
  end_date TEXT,
  move_out_date TEXT,
  termination_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agreement_versions (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  version_number INTEGER NOT NULL,
  change_type TEXT NOT NULL CHECK (change_type IN (
    'initial', 'amendment', 'escalation', 'renewal'
  )),
  effective_date TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  base_rent_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  deposit_cents INTEGER NOT NULL,
  escalation_type TEXT NOT NULL CHECK (escalation_type IN (
    'none', 'fixed_amount', 'fixed_percent', 'cpi'
  )),
  escalation_value_json TEXT,
  nnn_cam_clauses_json TEXT,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (agreement_id, version_number)
);

CREATE TABLE IF NOT EXISTS agreement_spaces (
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  space_id TEXT NOT NULL REFERENCES spaces(id),
  PRIMARY KEY (agreement_id, space_id)
);

CREATE TABLE IF NOT EXISTS agreement_parties (
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  party_id TEXT NOT NULL REFERENCES parties(id),
  role TEXT NOT NULL CHECK (role IN (
    'occupant', 'guarantor', 'co_tenant', 'landlord_rep'
  )),
  PRIMARY KEY (agreement_id, party_id, role)
);

CREATE TABLE IF NOT EXISTS agreement_events (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  event_type TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  summary TEXT NOT NULL,
  payload_json TEXT,
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id),
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  holding_entity_id TEXT,
  category TEXT NOT NULL CHECK (category IN (
    'auth', 'admin', 'leasing', 'asset', 'party', 'financial'
  )),
  before_json TEXT,
  after_json TEXT,
  correlation_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_assets_entity ON assets(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_spaces_asset ON spaces(asset_id);
CREATE INDEX IF NOT EXISTS idx_spaces_parent ON spaces(parent_space_id);
CREATE INDEX IF NOT EXISTS idx_parties_normalized_name ON parties(normalized_name);
CREATE INDEX IF NOT EXISTS idx_parties_normalized_email ON parties(normalized_email);
CREATE INDEX IF NOT EXISTS idx_agreements_entity ON agreements(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_agreement_spaces_space ON agreement_spaces(space_id);
CREATE INDEX IF NOT EXISTS idx_audit_occurred ON audit_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_events(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_scopes_user ON user_entity_scopes(user_id);

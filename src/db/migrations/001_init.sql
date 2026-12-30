CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  name TEXT NOT NULL,
  property_type TEXT NOT NULL CHECK (property_type IN ('residential', 'commercial', 'industrial', 'farmland', 'parking'))
);

CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id),
  parent_space_id TEXT REFERENCES spaces(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  space_type TEXT NOT NULL CHECK (space_type IN ('residential', 'commercial', 'industrial', 'farmland', 'parking')),
  status TEXT NOT NULL CHECK (status IN ('active', 'retired')),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  is_exclusive INTEGER NOT NULL CHECK (is_exclusive IN (0, 1)),
  geometry_geojson TEXT,
  blueprint_overlay_json TEXT
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  tenant_type TEXT NOT NULL CHECK (tenant_type IN ('individual', 'corporation')),
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_contacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT
);

CREATE TABLE IF NOT EXISTS tenant_guarantors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT
);

CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  lease_type TEXT NOT NULL CHECK (lease_type IN ('fixed', 'month_to_month', 'holdover')),
  status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
  monthly_rent_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  renewal_notice_days INTEGER,
  termination_notice_days INTEGER,
  cam_nnn_pass_through INTEGER NOT NULL CHECK (cam_nnn_pass_through IN (0, 1))
);

CREATE TABLE IF NOT EXISTS lease_spaces (
  lease_id TEXT NOT NULL REFERENCES leases(id),
  space_id TEXT NOT NULL REFERENCES spaces(id),
  PRIMARY KEY (lease_id, space_id)
);

CREATE TABLE IF NOT EXISTS lease_escalations (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id),
  effective_date TEXT NOT NULL,
  monthly_rent_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lease_cois (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id),
  insurer TEXT NOT NULL,
  policy_ref TEXT,
  expiry_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id),
  expected_amount_cents INTEGER NOT NULL,
  received_amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  due_date TEXT NOT NULL,
  received_date TEXT,
  method TEXT NOT NULL CHECK (method IN ('cheque', 'etransfer', 'cash', 'bank_transfer', 'other')),
  status TEXT NOT NULL CHECK (status IN ('expected', 'partial', 'paid', 'nsf', 'overdue')),
  reference TEXT
);

CREATE TABLE IF NOT EXISTS deposits (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  received_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('held', 'returned', 'applied'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('entity', 'property', 'space')),
  scope_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('utilities', 'maintenance', 'property_tax', 'insurance', 'other')),
  classification TEXT NOT NULL CHECK (classification IN ('operating', 'capital')),
  frequency TEXT NOT NULL CHECK (frequency IN ('recurring', 'one_off')),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  incurred_date TEXT NOT NULL,
  vendor_name TEXT,
  vendor_contact TEXT
);

CREATE TABLE IF NOT EXISTS expense_allocations (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id),
  space_id TEXT NOT NULL REFERENCES spaces(id),
  percentage_bps INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_properties_entity ON properties(entity_id);
CREATE INDEX IF NOT EXISTS idx_spaces_property ON spaces(property_id);
CREATE INDEX IF NOT EXISTS idx_spaces_parent ON spaces(parent_space_id);
CREATE INDEX IF NOT EXISTS idx_lease_spaces_space ON lease_spaces(space_id);
CREATE INDEX IF NOT EXISTS idx_payments_lease ON payments(lease_id);
CREATE INDEX IF NOT EXISTS idx_payments_due ON payments(due_date);
CREATE INDEX IF NOT EXISTS idx_deposits_lease ON deposits(lease_id);
CREATE INDEX IF NOT EXISTS idx_expenses_scope ON expenses(scope_type, scope_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(incurred_date);
CREATE INDEX IF NOT EXISTS idx_allocations_space ON expense_allocations(space_id);

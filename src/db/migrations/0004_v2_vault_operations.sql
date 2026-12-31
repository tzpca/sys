CREATE TABLE IF NOT EXISTS stored_files (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  storage_adapter TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  encryption_alg TEXT NOT NULL,
  encryption_key_id TEXT NOT NULL,
  page_count INTEGER,
  width_px INTEGER,
  height_px INTEGER,
  uploaded_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stored_files_entity_sha ON stored_files(holding_entity_id, sha256);

CREATE TABLE IF NOT EXISTS triage_items (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  stored_file_id TEXT NOT NULL REFERENCES stored_files(id),
  uploaded_by TEXT REFERENCES users(id),
  detected_category TEXT,
  selected_category TEXT,
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('financial', 'general')),
  extraction_state TEXT NOT NULL CHECK (extraction_state IN ('queued', 'processing', 'extracted', 'failed', 'manual')),
  review_state TEXT NOT NULL CHECK (review_state IN ('awaiting_review', 'approved', 'rejected')),
  draft_json TEXT,
  suggested_links_json TEXT,
  rejection_reason TEXT,
  vault_document_id TEXT,
  replacement_for_document_id TEXT,
  suggested_target_json TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_triage_entity_review ON triage_items(holding_entity_id, review_state);

CREATE TABLE IF NOT EXISTS extraction_attempts (
  id TEXT PRIMARY KEY,
  triage_item_id TEXT NOT NULL REFERENCES triage_items(id),
  attempt_number INTEGER NOT NULL,
  adapter_name TEXT NOT NULL,
  adapter_version TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'processing', 'succeeded', 'failed', 'superseded')),
  result_json TEXT,
  error_code TEXT,
  error_message TEXT,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE (triage_item_id, attempt_number)
);

CREATE TABLE IF NOT EXISTS vault_documents (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('financial', 'general')),
  document_date TEXT,
  reference TEXT,
  metadata_json TEXT,
  current_version_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT NOT NULL,
  source_triage_item_id TEXT REFERENCES triage_items(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vault_documents_entity ON vault_documents(holding_entity_id, status);

CREATE TABLE IF NOT EXISTS vault_document_versions (
  id TEXT PRIMARY KEY,
  vault_document_id TEXT NOT NULL REFERENCES vault_documents(id),
  version_number INTEGER NOT NULL,
  stored_file_id TEXT NOT NULL REFERENCES stored_files(id),
  source_triage_item_id TEXT REFERENCES triage_items(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT NOT NULL,
  reason TEXT,
  UNIQUE (vault_document_id, version_number)
);

CREATE TABLE IF NOT EXISTS document_links (
  id TEXT PRIMARY KEY,
  vault_document_id TEXT NOT NULL REFERENCES vault_documents(id),
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  target_type TEXT NOT NULL CHECK (target_type IN (
    'holding_entity', 'asset', 'space', 'party', 'agreement', 'journal_entry',
    'expense', 'payment', 'work_order', 'inspection', 'coi', 'critical_date'
  )),
  target_id TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  removed_at TEXT,
  removed_by TEXT REFERENCES users(id),
  remove_reason TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_document_links_active
  ON document_links(vault_document_id, target_type, target_id)
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_document_links_target ON document_links(target_type, target_id);

CREATE TABLE IF NOT EXISTS document_archive_events (
  id TEXT PRIMARY KEY,
  vault_document_id TEXT NOT NULL REFERENCES vault_documents(id),
  action TEXT NOT NULL CHECK (action IN ('archive', 'restore')),
  reason TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  number TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  title TEXT NOT NULL,
  description TEXT,
  category TEXT,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id TEXT REFERENCES users(id),
  vendor_party_id TEXT REFERENCES parties(id),
  due_date TEXT,
  estimated_cost_cents INTEGER,
  currency TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'on_hold', 'completed', 'cancelled')),
  completion_notes TEXT,
  cancel_reason TEXT,
  maintenance_schedule_id TEXT,
  occurrence_date TEXT,
  inspection_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (holding_entity_id, number)
);

CREATE INDEX IF NOT EXISTS idx_work_orders_entity_status ON work_orders(holding_entity_id, status);

CREATE TABLE IF NOT EXISTS work_order_expenses (
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  expense_id TEXT NOT NULL REFERENCES expenses(id),
  linked_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (work_order_id, expense_id)
);

CREATE TABLE IF NOT EXISTS maintenance_schedules (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  title TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  instructions TEXT,
  checklist_json TEXT,
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id TEXT REFERENCES users(id),
  vendor_party_id TEXT REFERENCES parties(id),
  start_date TEXT NOT NULL,
  anchor_day INTEGER NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  "interval" INTEGER NOT NULL,
  next_due_date TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'ended')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_occurrences (
  schedule_id TEXT NOT NULL REFERENCES maintenance_schedules(id),
  occurrence_date TEXT NOT NULL,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  created_at TEXT NOT NULL,
  UNIQUE (schedule_id, occurrence_date)
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  type TEXT NOT NULL CHECK (type IN ('move_in', 'move_out', 'routine')),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  scheduled_date TEXT,
  completed_date TEXT,
  inspector_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  compare_to_inspection_id TEXT REFERENCES inspections(id),
  revision_of_inspection_id TEXT REFERENCES inspections(id),
  revision_reason TEXT,
  cancel_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspection_spaces (
  inspection_id TEXT NOT NULL REFERENCES inspections(id),
  space_id TEXT NOT NULL REFERENCES spaces(id),
  PRIMARY KEY (inspection_id, space_id)
);

CREATE TABLE IF NOT EXISTS inspection_items (
  id TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id),
  space_id TEXT REFERENCES spaces(id),
  area TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('good', 'fair', 'poor', 'damaged', 'not_applicable')),
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS inspection_item_photos (
  inspection_item_id TEXT NOT NULL REFERENCES inspection_items(id),
  vault_document_id TEXT NOT NULL REFERENCES vault_documents(id),
  PRIMARY KEY (inspection_item_id, vault_document_id)
);

CREATE TABLE IF NOT EXISTS cois (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  insured_party_id TEXT NOT NULL REFERENCES parties(id),
  holder_name TEXT,
  asset_id TEXT REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  agreement_id TEXT REFERENCES agreements(id),
  insurer TEXT NOT NULL,
  policy_number TEXT NOT NULL,
  coverage_type TEXT,
  coverage_amount_cents INTEGER,
  currency TEXT,
  effective_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  vault_document_id TEXT REFERENCES vault_documents(id),
  supersedes_coi_id TEXT REFERENCES cois(id),
  superseded_by_coi_id TEXT REFERENCES cois(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cois_entity_expiry ON cois(holding_entity_id, expiry_date);

CREATE TABLE IF NOT EXISTS critical_dates (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  due_date TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  assignee_user_id TEXT REFERENCES users(id),
  notes TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved', 'dismissed')),
  status_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_acknowledgements (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  alert_key TEXT NOT NULL,
  acknowledged_by TEXT REFERENCES users(id),
  acknowledged_at TEXT NOT NULL,
  UNIQUE (holding_entity_id, alert_key)
);

CREATE TRIGGER IF NOT EXISTS stored_files_no_delete
BEFORE DELETE ON stored_files
BEGIN
  SELECT RAISE(ABORT, 'stored_files are append-only');
END;

CREATE TRIGGER IF NOT EXISTS vault_document_versions_no_update
BEFORE UPDATE ON vault_document_versions
BEGIN
  SELECT RAISE(ABORT, 'vault_document_versions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS vault_document_versions_no_delete
BEFORE DELETE ON vault_document_versions
BEGIN
  SELECT RAISE(ABORT, 'vault_document_versions are append-only');
END;

CREATE TRIGGER IF NOT EXISTS document_archive_events_no_update
BEFORE UPDATE ON document_archive_events
BEGIN
  SELECT RAISE(ABORT, 'document_archive_events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS document_archive_events_no_delete
BEFORE DELETE ON document_archive_events
BEGIN
  SELECT RAISE(ABORT, 'document_archive_events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS extraction_attempts_no_delete
BEFORE DELETE ON extraction_attempts
BEGIN
  SELECT RAISE(ABORT, 'extraction_attempts are append-only');
END;

CREATE TRIGGER IF NOT EXISTS maintenance_occurrences_no_update
BEFORE UPDATE ON maintenance_occurrences
BEGIN
  SELECT RAISE(ABORT, 'maintenance_occurrences are append-only');
END;

CREATE TRIGGER IF NOT EXISTS maintenance_occurrences_no_delete
BEFORE DELETE ON maintenance_occurrences
BEGIN
  SELECT RAISE(ABORT, 'maintenance_occurrences are append-only');
END;

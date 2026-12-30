CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('cheque', 'lease', 'receipt', 'invoice', 'coi', 'other')),
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_links (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('entity', 'property', 'space', 'lease', 'payment', 'expense')),
  target_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS review_queue_items (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  provider_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected')),
  suggested_action TEXT NOT NULL CHECK (suggested_action IN ('post_payment', 'create_expense', 'update_lease_coi')),
  raw_text TEXT,
  extracted_fields_json TEXT NOT NULL,
  reviewed_fields_json TEXT,
  confidence REAL,
  applied_record_type TEXT CHECK (applied_record_type IS NULL OR applied_record_type IN ('payment', 'expense', 'lease')),
  applied_record_id TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_document_links_target ON document_links(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_review_queue_status ON review_queue_items(status);

CREATE TABLE IF NOT EXISTS ledger_books (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL UNIQUE REFERENCES holding_entities(id),
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES ledger_books(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  classification TEXT NOT NULL CHECK (classification IN (
    'cash', 'receivable', 'other_asset', 'capital', 'payable', 'deposit_liability',
    'credit_liability', 'financing', 'owner_equity', 'operating_income',
    'non_operating_income', 'operating_expense', 'financing_expense'
  )),
  system_key TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (book_id, code)
);

CREATE TABLE IF NOT EXISTS accounting_periods (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  closed_by TEXT REFERENCES users(id),
  closed_at TEXT,
  reopened_by TEXT REFERENCES users(id),
  reopened_at TEXT,
  reopen_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  route TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (actor_user_id, route, key)
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES ledger_books(id),
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  entry_number TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  period_id TEXT NOT NULL REFERENCES accounting_periods(id),
  memo TEXT,
  source_type TEXT NOT NULL,
  reference TEXT,
  currency TEXT NOT NULL,
  party_id TEXT REFERENCES parties(id),
  agreement_id TEXT REFERENCES agreements(id),
  agreement_version_id TEXT REFERENCES agreement_versions(id),
  asset_id TEXT REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  source_document_type TEXT,
  source_document_id TEXT,
  reverses_entry_id TEXT UNIQUE REFERENCES journal_entries(id),
  adjusts_entry_id TEXT REFERENCES journal_entries(id),
  correction_reason TEXT,
  idempotency_record_id TEXT REFERENCES idempotency_keys(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  UNIQUE (book_id, entry_number)
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  line_number INTEGER NOT NULL,
  debit_cents INTEGER NOT NULL,
  credit_cents INTEGER NOT NULL,
  memo TEXT,
  party_id TEXT REFERENCES parties(id),
  agreement_id TEXT REFERENCES agreements(id),
  asset_id TEXT REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  CHECK (debit_cents >= 0 AND credit_cents >= 0),
  CHECK (
    (debit_cents > 0 AND credit_cents = 0) OR (credit_cents > 0 AND debit_cents = 0)
  )
);

CREATE TABLE IF NOT EXISTS charges (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  agreement_version_id TEXT NOT NULL REFERENCES agreement_versions(id),
  party_id TEXT REFERENCES parties(id),
  space_id TEXT REFERENCES spaces(id),
  charge_type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  service_start TEXT NOT NULL,
  service_end TEXT NOT NULL,
  due_date TEXT NOT NULL,
  description TEXT,
  override_reason TEXT,
  journal_entry_id TEXT REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  party_id TEXT NOT NULL REFERENCES parties(id),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  method TEXT NOT NULL,
  reference TEXT,
  cash_account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('payment', 'credit', 'deposit')),
  source_id TEXT NOT NULL,
  charge_id TEXT NOT NULL REFERENCES charges(id),
  amount_cents INTEGER NOT NULL,
  journal_entry_id TEXT REFERENCES journal_entries(id),
  reversed_by_entry_id TEXT REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_events (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('allocation', 'refund')),
  amount_cents INTEGER NOT NULL,
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  vendor_party_id TEXT REFERENCES parties(id),
  asset_id TEXT REFERENCES assets(id),
  space_id TEXT REFERENCES spaces(id),
  account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  expense_date TEXT NOT NULL,
  due_date TEXT,
  reference TEXT,
  payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'unpaid')),
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bill_payments (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id),
  amount_cents INTEGER NOT NULL,
  payment_date TEXT NOT NULL,
  cash_account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  method TEXT NOT NULL,
  reference TEXT,
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deposit_settlements (
  id TEXT PRIMARY KEY,
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  settlement_date TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deposit_events (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  agreement_id TEXT NOT NULL REFERENCES agreements(id),
  party_id TEXT REFERENCES parties(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('receipt', 'application', 'deduction', 'refund')),
  amount_cents INTEGER NOT NULL,
  reason TEXT,
  settlement_id TEXT REFERENCES deposit_settlements(id),
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id TEXT PRIMARY KEY,
  holding_entity_id TEXT NOT NULL REFERENCES holding_entities(id),
  name TEXT NOT NULL,
  ledger_account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  currency TEXT NOT NULL,
  last4 TEXT CHECK (last4 IS NULL OR length(last4) = 4),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_imports (
  id TEXT PRIMARY KEY,
  bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
  file_sha256 TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  imported_count INTEGER NOT NULL,
  duplicate_count INTEGER NOT NULL,
  statement_start TEXT,
  statement_end TEXT,
  opening_balance_cents INTEGER,
  closing_balance_cents INTEGER,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_statement_lines (
  id TEXT PRIMARY KEY,
  bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
  import_id TEXT NOT NULL REFERENCES bank_imports(id),
  posted_date TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  reference TEXT,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unmatched', 'matched')),
  UNIQUE (bank_account_id, fingerprint)
);

CREATE TABLE IF NOT EXISTS reconciliations (
  id TEXT PRIMARY KEY,
  bank_account_id TEXT NOT NULL REFERENCES bank_accounts(id),
  statement_start TEXT NOT NULL,
  statement_end TEXT NOT NULL,
  opening_balance_cents INTEGER NOT NULL,
  closing_balance_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'completed')),
  completed_by TEXT REFERENCES users(id),
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reconciliation_matches (
  id TEXT PRIMARY KEY,
  reconciliation_id TEXT REFERENCES reconciliations(id),
  statement_line_id TEXT NOT NULL REFERENCES bank_statement_lines(id),
  journal_line_id TEXT NOT NULL REFERENCES journal_lines(id),
  matched_by TEXT NOT NULL REFERENCES users(id),
  matched_at TEXT NOT NULL,
  unmatched_at TEXT,
  unmatch_reason TEXT
);

CREATE TABLE IF NOT EXISTS reconciliation_match_events (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES reconciliation_matches(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('matched', 'unmatched')),
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ledger_accounts_book ON ledger_accounts(book_id);
CREATE INDEX IF NOT EXISTS idx_periods_entity ON accounting_periods(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_book ON journal_entries(book_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_entity ON journal_entries(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_charges_agreement ON charges(agreement_id);
CREATE INDEX IF NOT EXISTS idx_payments_agreement ON payments(agreement_id);
CREATE INDEX IF NOT EXISTS idx_allocations_charge ON payment_allocations(charge_id);
CREATE INDEX IF NOT EXISTS idx_expenses_entity ON expenses(holding_entity_id);
CREATE INDEX IF NOT EXISTS idx_deposit_events_agreement ON deposit_events(agreement_id);
CREATE INDEX IF NOT EXISTS idx_statement_lines_bank ON bank_statement_lines(bank_account_id);

CREATE TRIGGER IF NOT EXISTS journal_entries_no_update
BEFORE UPDATE ON journal_entries
BEGIN
  SELECT RAISE(ABORT, 'journal_entries are append-only');
END;

CREATE TRIGGER IF NOT EXISTS journal_entries_no_delete
BEFORE DELETE ON journal_entries
BEGIN
  SELECT RAISE(ABORT, 'journal_entries are append-only');
END;

CREATE TRIGGER IF NOT EXISTS journal_lines_no_update
BEFORE UPDATE ON journal_lines
BEGIN
  SELECT RAISE(ABORT, 'journal_lines are append-only');
END;

CREATE TRIGGER IF NOT EXISTS journal_lines_no_delete
BEFORE DELETE ON journal_lines
BEGIN
  SELECT RAISE(ABORT, 'journal_lines are append-only');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events are append-only');
END;

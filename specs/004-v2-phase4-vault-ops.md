# Spec: v2 Phase 4 — Triage Inbox, Document Vault & Operations

- **Repository:** `tzpca/sys`, base `main` = `5d1a1bd188b28907427759502e6de729cd4f203d`
- **Suggested branch:** `feat/v2-phase4-vault-ops`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/15 (Roadmap: https://github.com/tzpca/sys/issues/8; builds on Phase 1 #9 / PR #10, Phase 2 #11 / PR #12, Phase 3 #13 / PR #14)
- **Status:** Frozen — ready for Code
- **Decisions:** `DESIGN.md` D-002, D-004, D-010, D-011, D-012, D-013, D-014, D-015, and new **D-016** (encrypted local Vault, pluggable local OCR, mandatory human review)

## 1. Goal & Non-Goals

### Goal

Deliver v2 Phase 4 on top of Phases 1–3. A signed-in user can:

1. Upload cheques, receipts, invoices, bank statements, leases, insurance certificates, inspection photos, and other files into a **Triage Inbox** that is clearly separate from the permanent **Document Vault**. Files are stored encrypted at rest on local disk.
2. See locally extracted candidate fields and suggested record matches, correct them, and explicitly approve each file through a guided **Review & Confirm** flow that files it in the Document Vault with links to Holding Entity, Asset, Space, Party, Agreement, ledger records, Work Order, Inspection, COI, or Critical Date, and optionally records a new expense or payment or links an existing ledger record.
3. Manage **Work Orders**, **Preventive Maintenance** schedules, **Move-In / Move-Out Inspections**, **Certificates of Insurance (COIs)**, **Critical Dates**, and in-app **Alerts** from **Operations**.
4. Preview and download files only through short-lived, session-bound signed URLs.

**Roadmap exit gate:** No unconfirmed scan can mutate records; signed document URLs and COI alerts verified.

### Non-Goals (Out of Scope for Phase 4)

- Phase 5: tax rules engine, CAM/NNN expense pools and reconciliation statements, accounting sync adapters (CSV/IIF, QuickBooks, Xero), finalized billing and online payments extension interface. Existing extension slots `src/extensions/tax.ts`, `accounting.ts`, `billing.ts` stay in place unchanged.
- Incoming email ingestion, cloud OCR, outbound email/SMS notifications (in-app alerts only).
- Partner and Occupant portals.
- Legacy v1 document/data migration; mandatory migration of Phase 3 floorplan images into the Vault (floorplans stay in `floorplan_versions`).
- Changing existing Phase 2 manual payment/expense recording; Phase 4 adds document-driven workflows beside them.
- Background schedulers/cron (maintenance generation and alerts are computed on demand).
- Hard deletion of approved Vault documents or their versions.

## 2. Behavior, Copy & Assets

### 2.1 Data model and integrity (migration `0004_v2_vault_operations.sql`)

Forward-only, additive, idempotent (`IF NOT EXISTS`), ANSI SQL portable to SQLite and PostgreSQL, foreign keys enforced. All existing Phase 1–3 records, IDs, audit events, journal history, and floorplans are preserved. Every Phase 4 record belongs to exactly one Holding Entity (`holding_entity_id NOT NULL`), has a stable text ID, creator, `created_at`, `updated_at`; editable records carry integer `version` (starts at 1, increments on each committed change). Money is integer minor units + ISO-4217 currency (D-002); business dates are ISO `YYYY-MM-DD`; "today" is the server's current UTC date from an injectable clock (`src/clock.ts`, overridable in tests only).

| Table | Key columns |
| --- | --- |
| `stored_files` | `id`, `holding_entity_id`, `storage_adapter`, `object_key` (opaque random 128-bit hex, never derived from the filename), `original_filename` (sanitized display name), `content_type` (detected), `byte_size`, `sha256` (plaintext), `encryption_alg` (`AES-256-GCM`), `encryption_key_id`, `page_count`/`width_px`/`height_px` (nullable), `uploaded_by`, `created_at`; index (`holding_entity_id`, `sha256`) |
| `triage_items` | `id`, `holding_entity_id`, `stored_file_id`, `uploaded_by`, `detected_category`, `selected_category`, `sensitivity` (`financial` \| `general`), `extraction_state` (`queued` \| `processing` \| `extracted` \| `failed` \| `manual`), `review_state` (`awaiting_review` \| `approved` \| `rejected`), `draft_json` (human corrections), `suggested_links_json`, `rejection_reason`, `vault_document_id` (result), `replacement_for_document_id` (nullable), `suggested_target_json` (unconfirmed suggestion from the originating Dossier), `version`, timestamps |
| `extraction_attempts` | `id`, `triage_item_id`, `attempt_number`, `adapter_name`, `adapter_version`, `state` (`queued` \| `processing` \| `succeeded` \| `failed` \| `superseded`), `result_json` (original OCR output, never edited), `error_code`, `error_message` (safe), `started_at`, `finished_at`; unique (`triage_item_id`, `attempt_number`) |
| `vault_documents` | `id`, `holding_entity_id`, `title`, `category`, `sensitivity`, `document_date`, `reference`, `metadata_json` (approved fields), `current_version_number`, `status` (`active` \| `archived`), `approved_by`, `approved_at`, `source_triage_item_id`, `version`, timestamps |
| `vault_document_versions` | `id`, `vault_document_id`, `version_number`, `stored_file_id`, `source_triage_item_id`, `approved_by`, `approved_at`, `reason`; unique (`vault_document_id`, `version_number`); append-only |
| `document_links` | `id`, `vault_document_id`, `holding_entity_id`, `target_type` (`holding_entity` \| `asset` \| `space` \| `party` \| `agreement` \| `journal_entry` \| `expense` \| `payment` \| `work_order` \| `inspection` \| `coi` \| `critical_date`), `target_id`, `created_by`, `created_at`, `removed_at`, `removed_by`, `remove_reason`; unique active link per (document, target) |
| `document_archive_events` | `id`, `vault_document_id`, `action` (`archive` \| `restore`), `reason`, `actor_user_id`, `created_at` |
| `work_orders` | `id`, `holding_entity_id`, `number` (e.g. `WO-000123`, unique per entity), `asset_id` (required), `space_id`, `title`, `description`, `category`, `priority` (`low` \| `normal` \| `high` \| `urgent`), `assignee_user_id`, `vendor_party_id`, `due_date`, `estimated_cost_cents`, `currency`, `status` (`open` \| `in_progress` \| `on_hold` \| `completed` \| `cancelled`), `completion_notes`, `cancel_reason`, `maintenance_schedule_id`, `occurrence_date`, `inspection_id`, `version`, timestamps |
| `work_order_expenses` | `work_order_id`, `expense_id`, `linked_by`, `created_at`; primary key both |
| `maintenance_schedules` | `id`, `holding_entity_id`, `title`, `asset_id`, `space_id`, `instructions`, `checklist_json`, `priority`, `assignee_user_id`, `vendor_party_id`, `start_date`, `anchor_day` (original day of month), `frequency` (`daily` \| `weekly` \| `monthly` \| `yearly`), `interval` (> 0), `next_due_date`, `state` (`active` \| `paused` \| `ended`), `version`, timestamps |
| `maintenance_occurrences` | `schedule_id`, `occurrence_date`, `work_order_id`, `created_at`; unique (`schedule_id`, `occurrence_date`) |
| `inspections` | `id`, `holding_entity_id`, `type` (`move_in` \| `move_out` \| `routine`), `agreement_id`, `asset_id`, `scheduled_date`, `completed_date`, `inspector_user_id`, `status` (`scheduled` \| `in_progress` \| `completed` \| `cancelled`), `compare_to_inspection_id`, `revision_of_inspection_id`, `revision_reason`, `cancel_reason`, `version`, timestamps |
| `inspection_spaces` | `inspection_id`, `space_id`; primary key both |
| `inspection_items` | `id`, `inspection_id`, `space_id`, `area`, `condition` (`good` \| `fair` \| `poor` \| `damaged` \| `not_applicable`), `notes`, `sort_order` |
| `inspection_item_photos` | `inspection_item_id`, `vault_document_id`; primary key both |
| `cois` | `id`, `holding_entity_id`, `insured_party_id`, `holder_name`, `asset_id`, `space_id`, `agreement_id`, `insurer`, `policy_number`, `coverage_type`, `coverage_amount_cents`, `currency`, `effective_date`, `expiry_date`, `vault_document_id`, `supersedes_coi_id`, `superseded_by_coi_id`, `version`, timestamps |
| `critical_dates` | `id`, `holding_entity_id`, `title`, `type`, `due_date`, `target_type`, `target_id`, `assignee_user_id`, `notes`, `status` (`open` \| `resolved` \| `dismissed`), `status_reason`, `version`, timestamps (custom dates only; derived dates are never stored here) |
| `alert_acknowledgements` | `id`, `holding_entity_id`, `alert_key`, `acknowledged_by`, `acknowledged_at`; unique (`holding_entity_id`, `alert_key`) |

- Append-only protection (SQLite triggers + PostgreSQL equivalents in `src/db/migrate.ts`, as in Phases 2–3): no `DELETE` on `stored_files`, `vault_document_versions`, `document_archive_events`, `extraction_attempts`, `maintenance_occurrences`; `vault_document_versions` rejects `UPDATE`. `stored_files` rows are never deleted; only unreferenced ciphertext objects written by a failed upload may be removed from disk (§2.3).
- **Audit categories:** `audit_events.category` CHECK is widened to add `document` and `operations` without losing rows. SQLite: create the new table, copy all rows, drop, rename, recreate indexes and append-only triggers inside the migration transaction. PostgreSQL: drop and re-add the CHECK constraint. Existing categories and accountant audit visibility rules stay unchanged; accountant audit/activity views additionally include `document` and `operations` events within their existing scope.
- **Sensitivity:** `financial` = categories `cheque`, `receipt`, `vendor_invoice`, `bank_statement`; `general` = `lease`, `coi`, `inspection_maintenance`, `correspondence`, `other`. A triage item's sensitivity is derived from `selected_category`, else `detected_category`, else `general` until categorized. Uncategorized items uploaded by an Accountant are visible to that Accountant only while uncategorized and become subject to the resulting category's rules once categorized.

### 2.2 Upload validation

- Accepted types, detected by magic bytes only (never filename or declared MIME): PDF (`%PDF-`), PNG, JPEG, WebP. Reuse the Phase 3 detectors in `src/modules/atlas/floorplans.ts` (move shared detection into `src/modules/vault/file-detect.ts` without changing floorplan behaviour). Reject empty files, SVG, HTML/XML, archives (ZIP/GZIP/RAR/7z), executables (MZ/ELF/Mach-O/shebang), and any declared type that disagrees with the detected signature → `400 unsupported_file_type`.
- Limits: **10 MiB** per file (`SYS_VAULT_MAX_UPLOAD_BYTES`, default `10485760`) → `400 file_too_large`; images ≤ 10,000 × 10,000 px; PDFs ≤ 50 pages (`pdfjs-dist` page count) and encrypted PDFs rejected → `400 file_too_large` / `400 unsupported_file_type`.
- Upload transport: JSON `{ holdingEntityId, fileName, contentBase64, category?, suggestedTarget?, replacementForDocumentId? }` (same pattern as floorplans; no multipart dependency). Upload routes get a route-level `bodyLimit` of 15 MiB; the global 8 MiB limit is unchanged.
- Filenames: stored only as display metadata — strip directories, control characters, and leading dots; limit to 150 characters; downloads use `Content-Disposition` with RFC 5987 encoding. Object keys are random and sharded (`<aa>/<bb>/<hex>.bin`).
- Each file in a multi-file selection is a separate request and a separate triage item.

### 2.3 Storage: encrypted local adapter (D-016)

- Implement `src/extensions/storage.ts` as the `StorageAdapter` interface: `put(key, plaintext) → { byteSize, sha256, keyId }`, `get(key) → plaintext`, `delete(key)`, `exists(key)`, `checksum(key)`, `readonly name`. Default `LocalEncryptedStorageAdapter`; tests plug in a substitute adapter through the same interface.
- On-disk format per object: `SYSVAULT1` magic (9 bytes) | format version (1 byte) | key ID (8 bytes) | IV (12 random bytes) | GCM tag (16 bytes) | ciphertext. AES-256-GCM via `node:crypto`, AAD = object key, so objects cannot be swapped between keys.
- Keys: `SYS_VAULT_ENCRYPTION_KEY` (base64, exactly 32 bytes) or `SYS_VAULT_ENCRYPTION_KEY_FILE` (path to a file readable only by the service user). Optional `SYS_VAULT_PREVIOUS_KEYS` / `_FILE` (comma-separated `keyId:base64`) for reading objects written with older keys. Key ID = first 8 hex chars of SHA-256 of the key. No key is ever generated into the repository, logged, or returned by the API.
- Missing or invalid key: the server still starts; `GET /documents/config` reports `storageAvailable: false`; uploads and file serving return `503 storage_unavailable`. Never fall back to plaintext storage.
- Location: `SYS_VAULT_DIR`, default `data/vault`, created with mode `0700`, files `0600`. Startup refuses (`storageAvailable: false` plus a safe log line) if the resolved directory is inside `dist/web`, `public/`, or `web/`. Add `data/`, `vault/`, and `*.vaultkey` to `.gitignore` (data/ already ignored).
- Failed uploads (DB transaction rolled back after the object was written) delete the just-written object only if no `stored_files` row references its key.
- README documents: key generation (`openssl rand -base64 32`), backup of **both** the database and the vault directory plus the key, restore order, and rotation (set new key, move old key to previous keys; re-encryption is not required to read).

### 2.4 Signed file access

- `POST /triage/{id}/file-access` and `POST /vault/documents/{id}/versions/{versionId}/file-access` with `{ purpose: "preview" | "download" }` check session, role, entity scope, and category rules, then return `{ url, expiresAt }`. TTL `SYS_VAULT_URL_TTL_SECONDS`, default 120, hard maximum 300.
- Token = base64url(JSON payload) + `.` + base64url(HMAC-SHA256). Payload: `{ v: 1, kind: "triage" | "vault_version", fileId, versionId?, userId, sessionHash, entityId, purpose, exp, nonce }`, where `sessionHash` = SHA-256 of the session token. Signing key: `SYS_VAULT_SIGNING_KEY`/`_FILE` (32 bytes); if unset, an HKDF-SHA256 subkey of the encryption key with info `sys-vault-url-signing`; if neither exists, file access returns `503 storage_unavailable`.
- `GET /document-files/{token}`: requires the authenticated session (`401` otherwise); verifies HMAC with `timingSafeEqual`, expiry, that `userId` and `sessionHash` match the current session (`403` on mismatch), and **rechecks current** role, scope, category, and archive/review visibility (`404` if no longer permitted). Tampered, expired, or malformed tokens → `403 file_access_denied`.
- Response headers: `Content-Type` = detected type; `Content-Disposition: inline` for preview, `attachment` for download; `X-Content-Type-Options: nosniff`; `Content-Security-Policy: default-src 'none'; sandbox`; `Referrer-Policy: no-referrer`; `Cache-Control: private, no-store`; `Cross-Origin-Resource-Policy: same-origin`.
- The SPA fetches the URL with same-origin credentials and renders images via object URLs in `<img>` and PDFs in an `<iframe>`/`<object>` with the `sandbox` attribute, or offers download. Never inline SVG/HTML, never `dangerouslySetInnerHTML`.
- Signed URLs and tokens are never stored in the database, audit events, or logs (request logging redacts the `/document-files/` path segment).

### 2.5 Pluggable local OCR (D-016)

- Implement `src/extensions/ocr.ts` as `OcrAdapter`: `readonly name`, `readonly version`, `available() → Promise<{ ok, reason? }>`, `extractCandidates(file: { bytes, contentType, fileName }, docHint?) → Promise<StructuredProposal>`. `StructuredProposal` = `{ text, suggestedCategory?, fields: [{ name, value, confidence (0–1), source: "text" | "ocr" }], warnings: [] }`.
- **Default adapter `local`:**
  - PDF: extract embedded text with `pdfjs-dist` (legacy build, in-process, no network). If the extracted text has ≥ 20 non-whitespace characters, use it. Otherwise treat as scanned: render up to the first 5 pages to PNG at 200 DPI with `pdftoppm` (poppler-utils) when it is on `PATH`, and OCR the images; if `pdftoppm` is unavailable, set `manual` with warning "Scanned PDF could not be read automatically; enter details manually."
  - PNG/JPEG/WebP: OCR with `tesseract.js` (WASM) using English trained data from `@tesseract.js-data/eng` resolved from `node_modules` (`langPath`, `gzip: true`, `cacheMethod: "none"`). No CDN download, no telemetry, no cloud calls. `SYS_OCR_LANG_PATH` may point at another local trained-data directory.
  - Field parsing (deterministic regex/heuristics over the text): document type keywords (receipt, invoice, cheque/check, statement, lease, certificate of insurance), dates (ISO, `MM/DD/YYYY`, `DD Mon YYYY`, `Mon DD, YYYY`), amounts with currency (`CAD`/`USD`/`$` → minor units), cheque/invoice/policy numbers, lease start/end, insurer, COI expiry. Confidence = OCR word confidence for OCR text, 0.9 for embedded PDF text, lowered for ambiguous parses.
  - Suggested matches: case-insensitive normalized name match against visible Parties, Asset names/addresses, Space codes/names, Agreement codes, and existing expenses/payments by reference + amount. Each suggestion carries a short explanation, e.g. "Tenant name matches this Agreement". Suggestions are limited to records the reviewer may see.
- **Test adapter `fixture`:** `SYS_OCR_ADAPTER=fixture` returns deterministic proposals keyed by the file's SHA-256 from a JSON fixture directory (`SYS_OCR_FIXTURE_DIR`), and can simulate failure, timeout, and delay. Used by unit tests and by `@Test` for deterministic E2E states.
- `SYS_OCR_ADAPTER` accepts only `local` (default), `fixture`, or `none` (always `manual`). Any other value is treated as `none` with a safe startup log line. No cloud adapter ships in this phase.
- Timeout `SYS_OCR_TIMEOUT_MS` default 60000. Extraction runs in-process after the upload commits: item `queued` → `processing` → `extracted`, or `failed` (adapter error/timeout/unavailable), or `manual` (no text found or scanned PDF without renderer).
- Recovery: on startup, attempts left `queued`/`processing` by a previous process become `failed` with `error_code = "interrupted"` (retryable).
- Stale results: each attempt has an `attempt_number`; a result is applied only if its attempt is the latest and the item is still `awaiting_review`. Otherwise the attempt is stored as `superseded` and never changes the item. Extraction never overwrites `draft_json`.
- Retry (`POST /triage/{id}/extract`) creates a new attempt. **Enter details manually** sets `extraction_state = manual` through draft save.
- Original OCR output stays in `extraction_attempts.result_json`; human corrections live in `triage_items.draft_json`. The review UI shows the original extracted value beside a corrected field.

### 2.6 Triage, review, and mandatory human approval (D-016)

**Invariant:** upload, extraction, retry, draft save, preview, rejection, restore, and file access never create a Vault document or version and never change the Ledger, Agreements, Parties, Assets, Spaces, or Operations records. Only `POST /triage/{id}/approve` (explicit human confirmation) files a document and performs the selected action.

- **Duplicate detection** (scoped to what the caller may see, same Holding Entity):
  - *Exact file duplicate:* same SHA-256 exists in another triage item or any Vault version. Upload succeeds (`201`) and returns `duplicates: [{ kind: "exact_file", triageItemId? , vaultDocumentId?, title }]`.
  - *Suspected financial duplicate:* same entity + Party + amount + currency + reference (cheque/invoice number) as an existing expense, payment, or approved financial Vault document. Returned by preview as `kind: "suspected_financial"`.
  - Exact copy of an already filed file: approval may only **link to the existing Vault document** (adds the chosen links to it; no new document) or the item is rejected as duplicate. Creating a second Vault document for it → `409 duplicate_file`.
  - Posting a new expense/payment when an exact financial duplicate exists (same entity, Party, amount, currency, reference) is blocked → `409 duplicate_financial_record`, unless the reviewer links the existing record instead. A non-exact suspected duplicate may be overridden with `duplicateOverrideReason` (required, audited).
- **Approval** `POST /triage/{id}/approve` requires `Idempotency-Key` and `expectedVersion`; body is a discriminated `action`:
  - `file_only` — create Vault document + confirmed links.
  - `link_existing_ledger` — file and link an existing `expense`, `payment`, or `journal_entry`.
  - `record_expense` — file and post a new expense through Phase 2 `postExpense` (same fields as `POST /ledger/expenses`).
  - `log_payment` — file and post a new payment through Phase 2 `postPayment` (same fields and allocations as `POST /ledger/payments`).
  - `save_coi` — file and create (or renew) a COI whose `vault_document_id` is the new document.
  - `attach_agreement_document` — file and link to an Agreement (document only; never changes Agreement terms).
  - `attach_inspection_file` — file and link to an Inspection (optionally an inspection item as photo).
  - `link_existing_document` — for exact file duplicates: add links to the existing Vault document.
  - Replacement uploads (`replacement_for_document_id` set) approve as a new immutable version of that document.
- Approval runs in one DB transaction: recheck permission (including category and the financial action's ledger capability), `expectedVersion`, review state, duplicates, links, and period status; create the Vault document/version; write links; perform the ledger/COI action; set `source_document_type = 'vault_document'` and `source_document_id` on the new journal entry; mark the triage item `approved`; write audit events. Any failure rolls back everything and leaves the item `awaiting_review` (e.g. closed period → existing Phase 2 closed-period error).
- An approved document must have at least one link; if none is chosen, it is linked to its Holding Entity.
- Link validation: target exists, belongs to the same Holding Entity (Party: available in that entity under existing Party visibility rules and has a role/agreement there), Space belongs to the selected Asset, and the caller can see it. Violations → `400`/`404`, nothing changes. Parties are never created automatically.
- Reversing a posted entry uses the existing Phase 2 reversal workflow; the Vault document and its links stay intact.
- Reject requires a reason; rejected items appear only in **Rejected files** and can be restored to `awaiting_review` by an authorized reviewer. Rejected items' files remain stored (encrypted) for audit.
- Stale `expectedVersion` or concurrent approval → `409 stale_version` / `409 already_reviewed`, nothing changes.
- Applying extracted lease terms to an Agreement is never automatic; the review step links to the existing Agreement amendment drawer (`mutate_agreements`).

### 2.7 Document Vault

- Only approved documents appear. List filters: Holding Entity, Asset, Space, Party, Agreement, category, year/date range, status (`active` default, `archived`, `all`), text (title, reference, extracted text).
- Metadata and link edits (`PATCH`) go through an edit drawer with Review/Save; link removal sets `removed_at` (history kept).
- Replacement: `POST /vault/documents/{id}/versions` uploads the new file into the Triage Inbox with `replacement_for_document_id`; it becomes version N+1 only after approval. Earlier versions stay readable.
- Archive/restore require a reason and append `document_archive_events`. Archived documents are hidden by default, visible with the archived filter, and their files remain accessible to permitted users.
- Vault Dossier `/vault/documents/:id`: read-only, breadcrumbs, fixed header, one permission-gated **Actions** menu (Edit details, Manage links, Upload replacement version, Archive/Restore, Download), preview, linked records, versions, Activity.

### 2.8 Operations

**Work orders**
- Status transitions: `open` → `in_progress` | `on_hold` | `cancelled`; `in_progress` → `on_hold` | `completed` | `cancelled`; `on_hold` → `in_progress` | `cancelled`; `completed` → `in_progress` (reopen, reason required); `cancelled` → `open` (reopen, reason required). Cancel requires a reason. Other transitions → `409 invalid_transition`.
- Costs: `estimated_cost_cents` is an estimate. **Actual cost** is derived: sum of linked expenses' amounts minus reversed amounts (a reversed expense contributes 0). Completing a work order posts nothing.
- `POST /operations/work-orders/{id}/expenses` with `{ mode: "record", expense: {...} }` or `{ mode: "link", expenseId }`, `Idempotency-Key`, `expectedVersion`, after explicit confirmation in a guided drawer. Recording uses Phase 2 `postExpense` in the same transaction.

**Preventive maintenance**
- Recurrence from `start_date` with anchor day: daily/weekly add `interval` days/weeks; monthly adds `interval` months keeping `anchor_day`, clamped to the last day of shorter months (Jan 31 → Feb 28/29 → Mar 31); yearly adds `interval` years, Feb 29 → Feb 28 in non-leap years and back to Feb 29 in leap years.
- `POST /operations/maintenance-schedules/generate/preview` lists, for active schedules in scope, every occurrence with `occurrence_date <= today` not yet generated (catch-up included), without changes. `POST .../generate` (Idempotency-Key) creates one `open` work order per listed occurrence and records `maintenance_occurrences`; the unique constraint makes repeated/concurrent generation create at most one work order per occurrence. `next_due_date` advances to the first occurrence after today. Paused/ended schedules generate nothing; pausing/ending keeps existing work orders.
- UI: **Review due maintenance** shows the preview before **Create work orders**.

**Inspections**
- Linked to an Agreement, its Asset, and one or more Spaces covered by that Agreement (including continuing occupancy recorded by Phase 3 lineage). Checklist items have area, condition, notes, and photos that must be approved Vault documents linked to the inspection.
- Status: `scheduled` → `in_progress` → `completed`; `scheduled`/`in_progress` → `cancelled` (reason). Completed inspections are read-only; a correction creates a new revision (`revision_of_inspection_id`, reason required) copying items, leaving the original unchanged.
- `GET /operations/inspections/{id}/comparison` compares a move-out inspection with `compare_to_inspection_id` (a move-in inspection on the same Agreement) and lists per area: unchanged, worsened, improved, added, removed.
- Completing an inspection never changes the Agreement, occupancy, or deposit ledger. Completion offers optional follow-up work orders (prefilled, created only on confirmation) and a link to the existing move-out/deposit settlement workflow.

**COIs**
- Fields per §2.1; `expiry_date >= effective_date`. Status derived: `superseded` if `superseded_by_coi_id`; else `expired` if `expiry_date < today`; else `expiring` if expiry within 30 days; else `valid`; `upcoming` if `effective_date > today`.
- Renewal (`POST /operations/coi/{id}/renew`) creates a new COI with `supersedes_coi_id` and sets the old one's `superseded_by_coi_id`. Superseded COIs produce no alerts. `parties.insurance_profile_json` is not modified.

**Critical dates**
- Combined list of custom `critical_dates` plus derived dates: Agreement `end_date` ("Lease ends") for `active` agreements, escalation/renewal dates only where recorded on Agreement versions, COI expiry (non-superseded), open work-order due dates, active maintenance `next_due_date`, scheduled inspection dates. Derived items have stable IDs `derived:<source>:<id>:<date>` and are not editable; changing them happens only through the source record's existing workflow.
- Custom dates can be resolved or dismissed with a reason.

**Alerts**
- Computed on read for COIs and critical dates at thresholds **30, 14, 7, 0** days before the due date (configurable `SYS_ALERT_THRESHOLDS`, default `30,14,7,0`) and when overdue/expired. The active alert for an item is the most urgent threshold reached.
- `alert_key = <sourceType>:<sourceId>:<dueDate>:<threshold|overdue>`; acknowledgements are stored per key. Acknowledging hides the alert from the default list but never changes the underlying record or marks an expired COI valid. When the threshold changes, a new key produces a new unacknowledged alert.
- Alerts are deduplicated, deterministic for a given clock, scoped, and category-filtered.

### 2.9 Cross-record rules

- Reject links across Holding Entities. Space split/merge (D-015) leaves Phase 4 records on the original Space; retired Space Dossiers show them, and successor Spaces may show them labelled "From previous Space <code>" without moving links.
- Search (`GET /search`) adds approved Vault titles, references, cheque/invoice numbers, extracted text, work orders, and COIs, scoped and category-filtered. Triage items are not search results except a count link to the inbox.

### 2.10 RBAC, scoping, audit

Default-deny on every new and extended route; unauthenticated → `401`; portal roles → `403` on every Phase 4 route; out-of-scope or missing → `404`.

| Capability | Owner / Admin | Operator / Manager | Accountant / Bookkeeper | Viewer |
| --- | --- | --- | --- | --- |
| View, search, preview, download approved Vault documents and versions | Full | Assigned entities | Portfolio-wide | Assigned scope |
| View/preview/download Triage items; upload; edit draft; retry; approve; reject; restore | All categories | Assigned entities, all categories | Financial documents only | No |
| Edit Vault metadata/links, replacement versions, archive/restore | Yes | Assigned entities | Financial documents only | No |
| Link to existing ledger record, record expense, or log payment during approval | Yes | Assigned entities, within existing ledger permissions (`record_expenses`, `log_payments`) | Yes, within existing ledger permissions | No |
| View work orders, maintenance, inspections, COIs, critical dates, alerts | Full | Assigned entities | Portfolio-wide | Assigned scope |
| Create/edit/transition work orders, maintenance, inspections, COIs, critical dates; generate maintenance; acknowledge alerts | Yes | Assigned entities | No | No |
| Record or link a work-order expense | Yes | Assigned entities, as `record_expenses` allows | Work-order expenses only | No |
| Configure storage/OCR adapters | Deployment configuration only | No | No | No |
| Close/reopen periods | Unchanged | No | Unchanged | No |

- Category changes check permission for both the original and the new category. Combined approvals check the document permission and the ledger permission separately.
- Viewers: read-only everywhere, including no alert acknowledgement; they may preview and download approved Vault files within scope.
- Scoping applies to lists, details, files, counts, duplicates, suggestions, search, activity, audit views, alerts, previews, and mutations. Knowing an ID or holding a signed URL grants nothing.
- Every committed change writes an immutable `audit_events` row in the same transaction: actor, role, timestamp, target, `holdingEntityId`, before/after, correlation ID. Categories `document` and `operations`. Payloads never contain file bytes, full extracted text, signed URLs, tokens, or keys. Previews, failed, and cancelled operations write nothing. File-access issuance writes no audit row.

### 2.11 Frontend UX and copy

- Keep the eight-item navigation rail; replace placeholders at `/vault` and `/operations`.
- **Inbox & Vault** (`/vault?section=triage|vault|rejected`) has separate sections **Triage Inbox** and **Document Vault**. Triage subtitle: "Uploaded files here have not been checked yet. They will not affect your records until someone reviews and approves them." Vault subtitle: "Approved documents filed with your properties, tenants, agreements, and financial records."
- State labels: **Extracting text**, **Ready for review**, **Needs manual entry**, **Approved and filed**, **Rejected** (text + icon).
- Counts use plain language, e.g. "2 uploaded files waiting for your review", "3 open work orders", "Insurance certificate expires in 7 days". The pattern `Documents (N pending)` must not appear. Each count opens the matching filtered list and equals that list's scoped count (Overview, navigation, destination).
- Viewers opening `/vault` land on Document Vault. Accountants see a note: "Your Triage Inbox shows financial documents only."
- `Cmd/Ctrl+K` adds permitted **Upload document**, **Create work order**, **Schedule inspection**, **Add insurance certificate**.
- **Upload document** drawer: drag-and-drop, keyboard-accessible picker, `<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" capture>` for mobile camera/photo selection; shows accepted types and the 10 MiB limit before upload; requires Holding Entity (preselected when only one is accessible or started from a Dossier); from a Dossier shows "Will be suggested for: [record name]" unconfirmed; per-file progress/errors; afterwards **Review this file** and **Go to Triage Inbox**. Duplicate warnings name the accessible existing file with **Open existing file** and **Reject as duplicate**.
- Review page `/vault/triage/:id` with breadcrumb back to Triage Inbox, five steps: **Check extracted details** (file beside editable fields; stacked/tabbed on mobile; extracted/missing/low-confidence markers; original value shown when corrected; **Save draft and return to inbox**), **Choose where it belongs** (category, title, explained suggestions, search; nothing applied until selected), **Choose what to do next** (category-appropriate: **File document only**, **Attach to an existing expense or payment**, **Record a new expense**, **Log a payment**, **Save insurance certificate**, **Attach to inspection**; expense/payment reuse Phase 2 guided fields and allocation previews; leases show extracted terms as information with a link to the Agreement workflow), **Review and confirm** (exact summary, e.g. "File this receipt in the Document Vault, link it to Building A, and record an unpaid expense of CAD 250.00."; otherwise "No Ledger entries will be created."; final button **Approve and file document** / **Approve and record expense** / **Approve and log payment**), **Done** (links to the Vault document and every linked/created record, **Review next file**).
- **Reject file** asks for a reason and says the file will not be added to the Vault. OCR failure shows **Needs manual entry**, **Retry text extraction**, and manual entry.
- Conflict: "This file was changed by someone else." + **Reload latest version**, keeping unsaved input visible. Posting failure keeps the item unapproved and shows the reason and alternatives.
- Dossier tabs: Asset, Space, Holding Entity, Party (**COIs & Docs**), Agreement, and Ledger entry/payment/expense Dossiers show only approved documents in **Documents**, plus a separate link like "1 uploaded file for this agreement is waiting for review in the Triage Inbox" when visible. Empty: "No approved documents have been filed here yet" + **Upload document** for permitted users. Links work in both directions.
- **Operations** (`/operations?section=work-orders|maintenance|inspections|insurance`) sections **Work Orders**, **Preventive Maintenance**, **Inspections**, **Insurance & Critical Dates**; read-only Dossiers `/operations/work-orders/:id`, `/operations/inspections/:id`, `/operations/maintenance/:id`, `/operations/coi/:id`. Work-order queue filters: status, priority, property, assignee, vendor, overdue; estimated vs actual cost shown separately. Insurance & Critical Dates groups **Expired or overdue**, **Due in the next 30 days**, **Later**, with reasons such as "Insurance certificate expires", "Lease ends", "Lease renewal notice"; **Record renewal certificate** links the new COI to the replaced one.
- Asset/Space Dossiers gain **Operations**; Party gains **Work Orders** and **COIs & Docs**; Agreements show related inspections and critical dates. Activity includes permitted Phase 4 events. Overview shows labelled links for files waiting for review, overdue work orders, expiring/expired COIs, and upcoming critical dates.
- All viewing screens are read-only; changes only via permission-gated drawers/steppers with Review, Save, Cancel (D-013). URL restores section, filters, and selection on Back/reload. Counts never update optimistically before server confirmation.
- Design tokens, light/dark themes, WCAG 2.1 AA, desktop `1280×800`, mobile `390×844`, no horizontal page overflow.
- Seed (synthetic only): files awaiting review, a failed extraction, rejected files, approved documents linked to several Dossier types, work orders in several statuses, a preventive schedule, move-in and move-out inspections, COIs and critical dates upcoming, expiring soon, and expired relative to the current date. Seed generates small synthetic PDFs/PNGs at runtime into the configured vault directory; no uploaded files are committed.
- Update `README.md`, `AGENTS.md`, and `.gitignore` with storage/OCR configuration, key backup/rotation, and poppler note.

## 3. Technical Contract

### 3.1 REST API (`/api/v1`, OpenAPI 3.1)

Update `openapi/openapi.yaml` (served at `GET /api/v1/openapi.json`), regenerate `web/src/api/schema.d.ts`. camelCase JSON; strict Zod request/response validation; unknown fields → `400`; lists paginated (`limit`/`offset`) with filters. Errors use the existing envelope: `400` invalid input/type/size, `401`, `403`, `404`, `409`, `503 storage_unavailable`.

| Method and route | Purpose |
| --- | --- |
| `GET /documents/config` | Accepted types, limits, categories, storage/OCR availability (no secrets or paths) |
| `GET /triage`, `POST /triage` | List scoped inbox items (`reviewState`, filters); upload |
| `GET /triage/{id}`, `PATCH /triage/{id}` | Read item + extraction; save draft (`expectedVersion`, optional `markManual`) |
| `POST /triage/{id}/extract` | Retry extraction |
| `POST /triage/{id}/preview` | Preview filing, links, duplicates, and balanced ledger lines; no changes |
| `POST /triage/{id}/approve` | Confirm and atomically file + perform action |
| `POST /triage/{id}/reject`, `POST /triage/{id}/restore` | Reject with reason; restore rejected item |
| `GET /vault/documents`, `GET /vault/documents/{id}` | Search/filter; Vault Dossier with versions and links |
| `PATCH /vault/documents/{id}` | Edit metadata/links (`expectedVersion`) |
| `POST /vault/documents/{id}/versions` | Upload replacement into Triage |
| `POST /vault/documents/{id}/archive`, `POST /vault/documents/{id}/restore` | Archive/restore with reason |
| `POST /triage/{id}/file-access`, `POST /vault/documents/{id}/versions/{versionId}/file-access` | Issue signed URL |
| `GET /document-files/{token}` | Serve authorized file |
| `GET`/`POST /operations/work-orders`; `GET`/`PATCH /operations/work-orders/{id}`; `POST /operations/work-orders/{id}/transition` | Work orders |
| `POST /operations/work-orders/{id}/expenses` | Record or link expense |
| `GET`/`POST /operations/maintenance-schedules`; `GET`/`PATCH /operations/maintenance-schedules/{id}` | Maintenance schedules |
| `POST /operations/maintenance-schedules/generate/preview`, `POST /operations/maintenance-schedules/generate` | Preview/generate due work orders |
| `GET`/`POST /operations/inspections`; `GET`/`PATCH /operations/inspections/{id}`; `POST /operations/inspections/{id}/complete`; `POST /operations/inspections/{id}/revise`; `GET /operations/inspections/{id}/comparison` | Inspections |
| `GET`/`POST /operations/coi`; `GET`/`PATCH /operations/coi/{id}`; `POST /operations/coi/{id}/renew` | COIs |
| `GET`/`POST /operations/critical-dates`; `GET`/`PATCH /operations/critical-dates/{id}` | Combined critical dates; manage custom dates |
| `GET /operations/alerts`, `POST /operations/alerts/{id}/acknowledge` | Alerts (`id` = base64url of `alert_key`) |

- `Idempotency-Key` required (reuse Phase 2 `withIdempotency`) on: triage upload, replacement upload, approve, work-order expense, maintenance generate, and every ledger post. Same key + same payload → original response; different payload → `409 idempotency_key_reused`; missing → `400 idempotency_key_required`.
- Updates, approvals, transitions, archive/restore require `expectedVersion`; stale → `409 stale_version`.
- Extended responses (additive): `GET /overview` (Phase 4 counts), `GET /search`, `GET /activity` (targets `vault_document`, `triage_item`, `work_order`, `inspection`, `coi`, `maintenance_schedule`, `critical_date`), and Asset/Space/Party/Agreement/Holding Entity/ledger Dossier responses (`documents`, `pendingTriageCount`, operations summaries). Existing clients and URLs keep working.
- Frontend uses only the typed client.

### 3.2 Modules and layout

- `src/modules/vault/`: `routes.ts`, `schemas.ts`, `config.ts`, `file-detect.ts`, `storage.ts`, `signed-url.ts`, `triage.ts`, `extraction.ts`, `ocr-local.ts`, `ocr-fixture.ts`, `field-parser.ts`, `matching.ts`, `duplicates.ts`, `approval.ts`, `documents.ts`, `rbac.ts`.
- `src/modules/operations/`: `routes.ts`, `schemas.ts`, `work-orders.ts`, `maintenance.ts`, `recurrence.ts`, `inspections.ts`, `coi.ts`, `critical-dates.ts`, `alerts.ts`, `rbac.ts`.
- `src/clock.ts`; `src/extensions/storage.ts` and `ocr.ts` become the adapter interfaces and factories.
- `web/src/features/vault/` and `web/src/features/operations/`, each component under 400 lines.

### 3.3 Dependencies

Runtime: `tesseract.js@^7`, `@tesseract.js-data/eng@^1`, `pdfjs-dist@^6` (all local, no network at runtime). Optional system tool: `poppler-utils` (`pdftoppm`) for scanned PDFs. No multipart, no cloud SDK. Verified on this box: `tesseract.js` 7 with local `eng` data recognized a synthetic PNG receipt and a `pdftoppm`-rendered scanned PDF (confidence 95) with outbound proxies blocked; `pdfjs-dist` 6 extracted embedded text from a synthetic digital PDF.

### 3.4 Implementation plan and PR split

Ship as **one PR** into `main` so `/vault` and `/operations` never point at half-built screens and Issue #15 closes once. Order within the branch: (1) migration `0004`, audit category widening, clock; (2) storage adapter, file detection, signed URLs; (3) OCR adapters, extraction queue, recovery; (4) triage, duplicates, approval with ledger integration; (5) Vault documents, versions, links, archive; (6) operations modules and alerts; (7) OpenAPI + generated types; (8) SPA Inbox & Vault, review flow, Vault Dossier, Operations, Dossier tabs, Overview, search, command bar; (9) seed, docs, unit tests. If the PR becomes unreviewable, `@Code` may ask `@Code Planner` before splitting into documents first, then operations.

### 3.5 Files

| Path | Change |
| --- | --- |
| `src/db/migrations/0004_v2_vault_operations.sql`, `src/db/migrate.ts` | New schema, audit category widening, triggers |
| `src/modules/vault/**`, `src/modules/operations/**`, `src/extensions/storage.ts`, `src/extensions/ocr.ts`, `src/clock.ts`, `src/app.ts`, `src/config.ts` | New modules and adapters |
| `src/modules/atlas/floorplans.ts` | Share file-signature detection only |
| `src/modules/ledger/*`, `src/modules/audit/*`, `src/modules/search/*`, `src/modules/assets/*`, `src/modules/parties/*`, `src/modules/agreements/*`, overview | Source-document fields, activity targets, search, Dossier summaries |
| `openapi/openapi.yaml`, `web/src/api/schema.d.ts` | Contract and types |
| `web/src/App.tsx`, `web/src/features/vault/**`, `web/src/features/operations/**`, existing Dossier features, Overview, CommandBar | UI |
| `package.json`, `package-lock.json`, `.gitignore` | OCR dependencies, ignores |
| `src/scripts/seed.ts`, `README.md`, `AGENTS.md`, `tests/unit/**`, `tests/README.md` | Demo data, docs, tests |

Must stay unchanged: `v1-archive` branch/tag, untracked `public/vendor/`, migrations `0001`–`0003`, `src/extensions/tax.ts`, `accounting.ts`, `billing.ts`.

### 3.6 Compatibility

Current Chrome/Chromium, Firefox, Safari; desktop and mobile widths above. Existing Phase 1–3 data, IDs, and URLs preserved. SQLite default and PostgreSQL-portable SQL.

## 4. Acceptance Criteria

`@Code` owns permanent unit tests in `tests/unit/`; `@Test` owns independent black-box Playwright E2E tests in `tests/e2e/`; both update plain-English `tests/README.md`. Criteria tagged `[unit]` or `[e2e]` become permanent tests run in CI.

- **AC-1 [unit]:** `0004_v2_vault_operations.sql` applies forward-only and idempotently with foreign keys enforced on a database containing Phase 1–3 data; all existing records, references, audit events (including append-only triggers), and floorplans remain; audit categories `document` and `operations` are accepted; no financial records are created.
- **AC-2 [unit]:** Uploading valid PDFs and images creates only a Triage item and an encrypted stored object. Unsupported, empty, oversized, mismatched, SVG, HTML, archive, and executable files are rejected. Stored files are unreadable without the configured key, round-trip through the storage adapter, fail authentication when tampered, are not reachable through static paths, missing keys yield `503` without plaintext fallback, and a substitute adapter works through the same interface.
- **AC-3 [unit]:** OCR results populate review candidates and suggested matches. Failed, retried, stale, interrupted, and manual extractions behave as §2.5. Upload, extraction, retries, draft saves, previews, rejection, and restore create no Vault document and change no Ledger, Agreement, Party, Asset, Space, or Operations record. Default configuration makes no external OCR requests.
- **AC-4 [unit]:** Explicit approval files the document with confirmed metadata and bidirectional links. Cross-entity links, unavailable Parties, and mismatched Asset/Space links are rejected atomically; approval without links links the Holding Entity. Replacement versions, link changes, archiving, and restoring preserve history.
- **AC-5 [unit]:** Approving an invoice/receipt as a new expense and a cheque as a new payment posts exactly one balanced entry through the existing ledger engine, sets the journal entry's source document, and links both ways. Linking an existing entry posts nothing. Closed periods return the existing error and roll back approval. Exact duplicates, concurrent approvals, missing/conflicting idempotency keys, stale versions, and injected failures create no duplicate or partial records; suspected duplicates need an override reason.
- **AC-6 [unit]:** Signed file URLs work for the authorized user and session within their lifetime (≤ 300 s). Expired, tampered, wrong-user, wrong-session, wrong-version, unauthenticated, and revoked-access requests are denied. Responses carry the §2.4 headers, and logs and audit records contain no file contents, extracted text, or signed URLs.
- **AC-7 [unit]:** Work orders follow §2.8 transitions; invalid transitions are rejected; cancellation and reopening require a reason. Linking/recording a work-order expense updates actual cost from the Ledger, including after reversal; completing a work order posts nothing.
- **AC-8 [unit]:** Preventive maintenance computes recurrence correctly, including month-end and leap-day cases. Repeated or concurrent generation creates at most one work order per schedule occurrence; paused/ended schedules generate none; previews change nothing.
- **AC-9 [unit]:** Move-in/move-out inspections save checklist results and approved photo links; comparison shows differences; completed inspections preserve history through revisions; completion does not change Agreement, occupancy, or deposit Ledger.
- **AC-10 [unit]:** With a controlled clock, COI and critical-date alerts appear at 30/14/7/0 days and when expired/overdue, without duplicates. Renewal, resolution, and Agreement changes update alerts. Acknowledgement does not mark an expired certificate valid.
- **AC-11 [unit]:** After a Space split or merge, Phase 4 records stay attached to the original Space and remain readable from its retired Dossier.
- **AC-12 [unit]:** Every new and extended route is documented in valid OpenAPI 3.1; generated client types match; requests/responses validate; unknown fields return `400`; lists paginate and filter correctly.
- **AC-13 [unit]:** All four core roles and both portal roles are tested against every Phase 4 read, file-access, preview, and write route. Unauthenticated → `401`. Viewers read permitted Vault and Operations data and get `403` on every write including alert acknowledgement and triage reads. Accountants and Managers are restricted per §2.10, including category changes and combined approvals. Out-of-scope and restricted data never appears in counts, search, suggestions, duplicates, activity, alerts, or audit views.
- **AC-14 [unit]:** Each committed Phase 4 change writes a scrubbed immutable audit event with actor, role, before/after, and correlation ID in the same transaction.
- **AC-15 [e2e]:** A Manager uploads a synthetic document from a Property Dossier, sees it in the Triage Inbox and not in the Document Vault or the property's Documents tab, corrects extracted details, saves a draft, returns later, selects linked records, reviews the summary, and approves. The document opens from the property and links back. Another upload is rejected and appears only under Rejected files.
- **AC-16 [e2e]:** An Accountant reviews a receipt and approves it as a new expense, reviews a cheque and approves it as a payment after checking allocations, and attaches another document to an existing ledger entry. Each result links to the Ledger and back. A duplicate upload shows a clear warning and does not double-post.
- **AC-17 [e2e]:** An OCR failure shows **Needs manual entry**, **Retry text extraction**, and manual entry; the user files the document manually. Cancelling a review or leaving a draft unapproved changes no filed record.
- **AC-18 [e2e]:** A Manager creates, assigns, starts, and completes a work order, links an expense, creates a preventive schedule, previews and generates a due work order, and completes a move-out inspection compared with a move-in inspection. Each record is reachable from related Dossiers.
- **AC-19 [e2e]:** A Manager files a COI from the Triage Inbox; a Viewer sees the in-app expiry alert on Overview and Operations. The Manager records a renewal, and the old expiry alert disappears. Lease-end and custom critical dates are visibly distinguished.
- **AC-20 [e2e]:** For a Viewer, Inbox & Vault opens Document Vault; documents can be previewed and downloaded; no upload, review, edit, approval, or operations actions appear in pages, Dossiers, or `Cmd/Ctrl+K`. An Accountant sees only financial documents in the Triage Inbox. Direct unauthorized API calls are rejected.
- **AC-21 [e2e]:** Overview counts match destination lists; every count says what the items are and what action is needed; `Documents (N pending)` does not appear; Back and reload restore filters and selection.
- **AC-22 [e2e]:** Triage review, Vault, and Operations flows show no runtime errors or horizontal page overflow at `1280×800` and `390×844`, in light and dark themes; the main upload and review flow is keyboard-operable.
- **AC-23 [unit]:** The default `local` OCR adapter extracts recognizable text from a synthetic digital PDF (embedded text via `pdfjs-dist`) and from a synthetic PNG/JPEG containing clear printed text (via `tesseract.js` with local trained data), in CI, asserting expected words and a parsed amount or date. It must not be replaced by the fixture adapter. Scanned-PDF OCR via `pdftoppm` is tested when `pdftoppm` is available and otherwise reported **Not checked**.
- **AC-24 [manual-only: requires Safari/Firefox and a physical mobile device]:** Visual and usability review of upload, document preview, and review workflows on Safari, Firefox, and a physical mobile device, including taking or selecting a photo. Report **Not checked** if not exercised.
- **AC-25 [e2e]:** `@Test` independently runs black-box API and Playwright tests derived from this frozen spec, commits permanent tests to `tests/e2e/`, and reports QA PASS or FAIL directly to `@Code Planner`. No merge without independent QA PASS.
- **AC-26 [ci]:** `build-and-test` and `secret-and-pii-check` pass with no Phase 1–3 regressions; no personal information, secrets, keys, uploaded files, or storage directories are committed; `public/vendor/` is not committed.

## 5. Guardrails & Release Gate

- **Guardrails:** D-002 exact money; D-011 portable forward-only migrations; D-012 default-deny RBAC, scoping, immutable audit; D-013 typed client and view/edit separation; D-014 immutable Ledger (Phase 4 posts only through the ledger engine); D-015 lineage; D-016 encrypted local Vault, local OCR, mandatory human review. No third-party data transfer. Synthetic data only.
- **Tests:** `@Code` owns permanent unit tests in `tests/unit/`; `@Test` owns independent black-box Playwright E2E tests in `tests/e2e/` and `tests/README.md` updates. CI must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review, and independent QA PASS from `@Test`; then delete this spec on `main` and close Issue #15.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

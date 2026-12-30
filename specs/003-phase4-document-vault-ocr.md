# Phase 4: Document Vault & Cheque/Document Scanning (OCR Pipeline) — implementation spec

<!-- Author: @Code Planner. Frozen at the commit that adds this file.
     A spec is the source of truth only while its change is in flight; delete
     it on merge (Git history keeps the record). After merge, code + permanent
     tests are the source of truth for what the app does. -->

- **Repository:** `tzpca/sys`, base `main` = `16589d81f89b4f299dd18087eb892c660fcf4738`
- **Suggested branch:** `feat/phase4-document-vault-ocr`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/6 (labelled `spec`); roadmap https://github.com/tzpca/sys/issues/1
- **Status:** ready for Code
- **Design decisions:** `DESIGN.md` D-001 … D-009 (new: D-008 pluggable document storage, D-009 pluggable OCR adapter & mandatory human review queue)
- **Dependencies on earlier phases:** builds on merged Phase 1 (PR #3) and Phase 2 (PR #5). Phase 3 (blueprint/floorplan overlays) is deferred and Phase 4 must not depend on it.

## 1. Goal & Non-Goals

**Goal**

Deliver Phase 4 of Project Sys (Issue #6):

- A modular **Document Vault** with a pluggable storage adapter (local
  filesystem default): upload, categorize
  (`cheque | lease | receipt | invoice | coi | other`), search, preview, and
  download documents, and attach them to entities, properties, spaces,
  leases, payments, or expenses.
- A pluggable **OCR/extraction pipeline** that extracts structured candidate
  fields for cheques, receipts/invoices, and leases/COIs.
- A **mandatory human review & confirmation queue**: the user verifies and
  edits extracted fields against the document preview and explicitly confirms
  to post a received payment, create an expense reflected in the P&L
  dashboard, or update lease/COI metadata. Zero auto-posting; confirming is
  idempotent against duplicate confirms.

**Non-goals**

- Blueprint and floorplan overlays (Phase 3, deferred).
- The configurable tax engine and accounting import/export (Phase 5).
- Automated billing, invoicing, or payment collection of any kind.
- External cloud OCR/vision calls in default local mode, and sending document
  content to third parties.
- Unrelated refactors of Phase 1–2 files. The optional anti-bloat cleanup
  noted in Issue #6 is **not** required; if done, it must be behaviour- and
  test-neutral. New code stays in separate modules: `src/storage/`,
  `src/ocr/`, `src/routes/documents.ts`, `public/js/documents/`.

## 2. Behavior, Copy & Assets

**Navigation**

- Add a `Documents` tab to the existing header nav in `public/index.html`,
  linking to `#/documents`; `public/js/app.js` routes it to the documents
  view module. When the number of `pending` review queue items is > 0, the
  tab shows a badge that is not colour-only, e.g. `Documents (3 pending)`
  (accessible name includes the count).

**Document Vault (`#/documents`)**

- **Upload form:** file picker (`File`), `Category` select
  (`cheque | lease | receipt | invoice | coi | other`), optional `Title`
  and `Notes`, optional initial attachment (`Attach to` target type
  `entity | property | space | lease | payment | expense` + target picker),
  and an optional `Scan on upload` checkbox. Submit `Upload`. The client
  reads the file and sends JSON with base64 content to
  `POST /api/v1/documents`. Errors are shown as text (unsupported type,
  file larger than 10 MB, unknown attachment target).
- **Search & filters:** search bar (`Search documents` by title, filename,
  or notes), `Category` filter, and `Attached to` filter (target type +
  target).
- **Document list:** each row shows title (or filename), original filename,
  category badge (text label, e.g. `CHEQUE`), size, upload date, attachment
  chips (e.g. `Lease · <tenant/lease label>`, `Property · Harbor
  Warehouse`), and buttons `Preview`, `Download`, `Attach`,
  `Scan (OCR)`. Empty state: `No documents yet.`
- **Attach:** choose target type and target; `Attach` calls
  `POST /api/v1/documents/:id/links`; each chip has a `Detach` control
  calling `DELETE /api/v1/documents/:id/links/:linkId`.
- **Preview panel:** side-by-side document preview and metadata/attachment
  controls. Images render in `<img>` from
  `/api/v1/documents/:id/content`; PDFs render in an `<iframe>` with a
  `Download` fallback link; plain text is fetched via the API and shown in
  `<pre>`. Pure DOM, zero `innerHTML`.

**Intake Review Queue (section or sub-tab of `#/documents`)**

- Heading `Intake Review Queue`. Lists `pending` items by default, with a
  status filter for `confirmed`, `rejected`, or `all`. Each item shows
  the document title, suggested action, provider name, created date, and a
  text status badge `PENDING` / `CONFIRMED` / `REJECTED`.
- Clicking a pending item opens a side-by-side **Review & Confirm** panel:
  the document preview next to editable extracted fields and an `Action`
  select prefilled from `suggestedAction`:
  - **Post Received Payment** (`post_payment`): select `Lease`; verify/edit
    `Amount`, `Currency`, `Received date`, `Method` (default
    `cheque`), `Reference / cheque number`, `Payer`.
  - **Create Expense** (`create_expense`): select `Scope` type
    (`entity | property | space`) and scope record; verify/edit `Vendor`,
    `Category`, `Classification`, `Frequency`, `Amount`, `Currency`,
    `Incurred date`, and optional `Tax` note.
  - **Update Lease / COI Metadata** (`update_lease_coi`): select `Lease`;
    verify/edit COI `Insurer`, `Policy reference`, `Expiry date`, and/or
    lease `Start date`, `End date`, `Renewal notice days`,
    `Termination notice days`, `Monthly rent`.
- Buttons: `Confirm & Apply` (calls
  `POST /api/v1/review-queue/:id/confirm`; on success shows the linked
  record, e.g. `Confirmed — payment recorded` with a link to the record,
  and disables/hides further confirmation) and `Reject` (calls
  `POST /api/v1/review-queue/:id/reject`). Validation errors (`400`) and
  already-resolved items (`409`) are shown as text.

**Responsive, themes, accessibility**

- Full `Default` and `High Contrast` theme parity; all new colours come
  from CSS custom properties defined in both theme files.
- WCAG 2.1 AA basics: labelled inputs, keyboard-operable controls, visible
  focus, status badges not conveyed by colour alone.
- Works at `1280×800` and `390×844` with zero horizontal page overflow;
  on narrow screens the preview stacks above the fields.
- **Copy:** English labels as quoted above. **Assets:** none new.

## 3. Technical Contract

- **Files allowed to change:**

  | File | Change |
  | --- | --- |
  | `src/db/migrations/003_document_vault_ocr.sql` | New forward-only migration |
  | `src/storage/adapter.ts`, `src/storage/local.ts`, `src/storage/index.ts` | New `StorageAdapter`, local default, driver selection |
  | `src/ocr/adapter.ts`, `src/ocr/local.ts`, `src/ocr/index.ts` | New `OcrAdapter`, local heuristic default, driver selection |
  | `src/routes/documents.ts` | New routes for documents, content, links, scan, review queue |
  | `src/domain/documents.ts` (optional) | Document/review validation and field mapping |
  | `src/app.ts`, `src/services.ts`, `src/db/repository.ts` | Minimal wiring/registration and repository methods for the new tables; reuse existing payment/expense/lease validation |
  | `openapi/openapi.yaml` | Document all new endpoints and schemas |
  | `src/seed.ts` | Optional synthetic sample documents and pending review items |
  | `public/index.html`, `public/js/app.js`, `public/app.css`, `public/themes/*.css` | `Documents` nav tab, route, styles, theme variables |
  | `public/js/documents/` | New pure-DOM vault, preview, and review queue UI |
  | `tests/unit/`, `tests/e2e/`, `tests/README.md` | New permanent tests and catalog entries |
  | `.gitignore`, `README.md`, `AGENTS.md` | Ignore default storage dir if needed; document new env vars |

- **Files that must stay unchanged:** `src/db/migrations/001_init.sql`,
  `002_spatial_geometry.sql`; existing Phase 1–2 endpoint behaviour and
  existing tests (tests may only be extended, e.g. the DOM-safety scan must
  also cover `public/js/documents/`).

- **Storage adapter (D-008):**
  - `StorageAdapter`: `put(key, bytes, mimeType)`, `get(key)` (stream or
    bytes), `delete(key)`, `exists(key)`.
  - `LocalFilesystemStorageAdapter` writes under `SYS_STORAGE_DIR`
    (default `<project root>/data/documents`, which is git-ignored via
    `data/`; never inside `public/`). Keys are server-generated opaque
    `<yyyy>/<mm>/<uuid>.<ext>` (`ext` from the validated MIME type), never
    derived from the client filename. Keys are validated against
    `^\d{4}/\d{2}/[0-9a-f-]{36}\.[a-z0-9]{2,5}$` and resolved paths must
    stay inside `SYS_STORAGE_DIR` (no path traversal).
  - `SYS_STORAGE_DRIVER` selects the driver (default `local`); unknown
    values fail fast at startup. Adapters are injected (DI) so tests can swap
    a mock adapter without changing domain logic.
  - Allowed MIME types: `image/png`, `image/jpeg`, `image/webp`,
    `application/pdf`, `text/plain`. Decoded size cap 10 MB
    (10 × 1024 × 1024 bytes). Raise the Fastify `bodyLimit` for
    `POST /api/v1/documents` enough for a 10 MB file base64-encoded
    (≈ 14 MB) and map oversize bodies to `413`.

- **OCR adapter (D-009):**
  - `OcrAdapter`: `name`, `extract({ bytes, mimeType, category, targetAction? })`
    → `{ rawText, fields, suggestedAction, confidence }`.
  - `LocalHeuristicOcrAdapter` (no native dependencies): obtains text from
    `text/plain`, from PDF content streams (literal/hex strings in
    `Tj`/`TJ`, inflating `FlateDecode` streams with `node:zlib`), and
    from PNG `tEXt`/`iTXt`/`zTXt` chunks; then parses labelled lines
    (e.g. `Payer:`, `Date:`, `Amount:`, `Cheque No:`, `Memo:`,
    `Vendor:`, `Total:`, `Tax:`, `Insurer:`, `Policy:`,
    `Expiry:`, `Start:`, `Notice:`, `Rent:`) into candidate fields.
    Money strings are converted to integer cents without binary floats.
    Images without embedded text yield empty candidate fields with low
    confidence; the item still lands `pending` for manual entry.
  - Suggested action: `cheque` → `post_payment`; `receipt`/`invoice` →
    `create_expense`; `lease`/`coi` → `update_lease_coi`; `other` →
    inferred from labels, default `create_expense`. `targetAction`
    overrides it.
  - `SYS_OCR_DRIVER` selects the driver (default `local`); external
    providers are future adapters behind the same interface and are never
    called in default mode. Injectable via DI.

- **Migration `src/db/migrations/003_document_vault_ocr.sql`** (forward-only,
  idempotent via the existing `schema_migrations` runner, safe on fresh and
  Phase 1+2 databases):
  - `documents`: `id` TEXT PK, `title` TEXT, `original_filename` TEXT
    NOT NULL, `mime_type` TEXT NOT NULL, `size_bytes` INTEGER NOT NULL,
    `storage_key` TEXT NOT NULL UNIQUE, `category` TEXT NOT NULL CHECK
    (`cheque | lease | receipt | invoice | coi | other`), `notes` TEXT,
    `created_at` TEXT NOT NULL.
  - `document_links`: `id` TEXT PK, `document_id` TEXT NOT NULL
    REFERENCES `documents(id)`, `target_type` TEXT NOT NULL CHECK
    (`entity | property | space | lease | payment | expense`),
    `target_id` TEXT NOT NULL, `created_at` TEXT NOT NULL; UNIQUE
    (`document_id`, `target_type`, `target_id`).
  - `review_queue_items`: `id` TEXT PK, `document_id` TEXT NOT NULL
    REFERENCES `documents(id)`, `provider_name` TEXT NOT NULL, `status`
    TEXT NOT NULL CHECK (`pending | confirmed | rejected`),
    `suggested_action` TEXT NOT NULL CHECK
    (`post_payment | create_expense | update_lease_coi`), `raw_text`
    TEXT, `extracted_fields_json` TEXT NOT NULL, `reviewed_fields_json`
    TEXT, `confidence` REAL, `applied_record_type` TEXT
    (`payment | expense | lease`), `applied_record_id` TEXT,
    `created_at` TEXT NOT NULL, `reviewed_at` TEXT.
  - Add indexes on `document_links(target_type, target_id)` and
    `review_queue_items(status)`.

- **REST API** (all under `/api/v1/`, behind the existing optional
  `SYS_API_TOKEN` middleware, documented in `openapi/openapi.yaml` and
  served at `GET /api/v1/openapi.json`; JSON uses camelCase):
  - `POST /api/v1/documents` — JSON
    `{ fileName, mimeType, contentBase64, category, title?, notes?, attachments?: [{ targetType, targetId }], autoScan?: boolean }`.
    No multipart. Validates category, MIME whitelist (`400`/`415`),
    strict base64, decoded size ≤ 10 MB (`413`), and that every attachment
    target exists (`404`). Stores the blob, inserts the document and links;
    if the DB write fails, removes the stored blob. Returns `201` with
    document metadata + `attachments[]`, plus `reviewItem` when
    `autoScan: true` (a `pending` item; never posts anything).
  - `GET /api/v1/documents` (`?q=&category=&targetType=&targetId=`) —
    search (title, original filename, notes; case-insensitive) and filter;
    each item includes `attachments[]`.
  - `GET /api/v1/documents/:id` — metadata + `attachments[]` + latest
    `reviewItems[]`; `404` if missing.
  - `GET /api/v1/documents/:id/content` (`?download=1`) — streams the blob
    from `StorageAdapter` with the stored `Content-Type`,
    `X-Content-Type-Options: nosniff`, and
    `Content-Disposition: attachment; filename="..."` when `download=1`,
    otherwise `inline`. The filename is sanitised (no quotes, CR/LF, or
    path separators). `404` if the document or blob is missing.
  - `POST /api/v1/documents/:id/links` — `{ targetType, targetId }`;
    validates type and that the target exists (`404` if missing, `400`
    for invalid type); returns `201` with the link, or `200` with the
    existing link when the same link already exists (idempotent).
  - `DELETE /api/v1/documents/:id/links/:linkId` — detaches; `204`;
    `404` if missing.
  - `POST /api/v1/documents/:id/scan` — optional `{ targetAction? }`; runs
    the configured `OcrAdapter` on the stored blob, inserts a `pending`
    `review_queue_items` row, **never** mutates `payments`, `expenses`,
    `leases`, or `lease_cois`; returns `201` with the pending item.
  - `GET /api/v1/review-queue` (`?status=pending|confirmed|rejected|all`,
    default `pending`) — items with a document summary
    (`{ id, title, originalFilename, mimeType, category }`).
  - `GET /api/v1/review-queue/:id` — one item.
  - `POST /api/v1/review-queue/:id/confirm` — body
    `{ action: "post_payment" | "create_expense" | "update_lease_coi", fields: {...} }`.
    In one SQLite transaction (e.g. `withTransaction`):
    1. Load the item; `404` if missing; if `status !== 'pending'` return
       `409 Conflict` with no changes. Guard the status update with
       `WHERE status = 'pending'` so concurrent confirms cannot both apply.
    2. Validate fields (integer cents ≥ 0, ISO dates, currency, enums) and
       that referenced lease/scope records exist (`400`/`404`).
    3. Apply the action:
       - `post_payment`: `fields = { leaseId, amountCents, currency?, receivedDate, dueDate?, method?, reference?, payer?, paymentId? }`.
         If `paymentId` is given (an existing payment of that lease), update
         it: `receivedAmountCents = amountCents`, `receivedDate`,
         `method` (default `cheque`), `reference`; otherwise create a
         payment with `expectedAmountCents = amountCents`,
         `receivedAmountCents = amountCents`, `dueDate = dueDate ?? receivedDate`,
         `method` default `cheque`. Status is `paid` when received ≥
         expected, else `partial`. `payer` has no column on `payments`;
         it is kept in `reviewed_fields_json` only.
       - `create_expense`: `fields = { scopeType, scopeId, vendorName?, category, classification, frequency, amountCents, currency?, incurredDate, taxCents?, allocations? }`,
         validated exactly like `POST /api/v1/expenses` (same scope
         existence and allocation rules) so it appears in
         `GET /api/v1/dashboard` P&L. `taxCents` is informational and
         stored only in `reviewed_fields_json` (tax handling is Phase 5).
       - `update_lease_coi`: `fields = { leaseId, coi?: { coiId?, insurer, policyRef?, expiryDate }, startDate?, endDate?, renewalNoticeDays?, terminationNoticeDays?, monthlyRentCents? }`.
         Updates the COI identified by `coiId`, or adds a new COI to the
         lease, and/or updates the given lease fields, using the same
         validation as `PATCH /api/v1/leases/:id`. At least one change is
         required.
    4. Link the source document to the applied record in `document_links`
       (`payment`, `expense`, or `lease`), ignoring an existing
       identical link.
    5. Set `status = 'confirmed'`, `applied_record_type`,
       `applied_record_id`, `reviewed_fields_json`, `reviewed_at`.
    6. Return `200` with the confirmed item and the applied record.
    Any validation failure rolls back the whole transaction.
  - `POST /api/v1/review-queue/:id/reject` — marks a `pending` item
    `rejected` with `reviewed_at` (`409` if already resolved, `404`
    if missing) without touching any financial or lease record.
  - All amounts are integer minor units (`*Cents`) plus `currency`
    (D-002).

- **Seed (`src/seed.ts`):** seed one synthetic cheque document (e.g. a
  `text/plain` or PNG-with-`tEXt` cheque) and one synthetic receipt
  document into `SYS_STORAGE_DIR`, each with a `pending` review item, so
  the Vault and Review Queue have data in dev/E2E. Seed documents only when
  the `documents` table is empty (independent of the existing
  "entities already exist" early return). Synthetic names only
  (`@example.com`, `555-01xx`); zero real PII.

- **Dependencies:** no new runtime dependencies; use Node built-ins
  (`node:fs`, `node:zlib`, `node:crypto`).

- **Compatibility:** existing Phase 1–2 API requests, responses, routes, and
  tests keep working. Client uses only `/api/v1/*`. Modern evergreen
  browsers; hosting-agnostic.

## 4. Acceptance Criteria

- **AC-1 `[unit]`:** The OpenAPI 3.1 contract (`openapi/openapi.yaml` and
  `GET /api/v1/openapi.json`) documents all Document Vault, Scanning, and
  Review Queue endpoints, and migration `003_document_vault_ocr.sql` runs
  idempotently on fresh and Phase 1+2 databases.
- **AC-2 `[unit]`:** Pluggable `StorageAdapter` and Document Vault CRUD —
  `LocalFilesystemStorageAdapter` stores, retrieves, and deletes blobs under
  `SYS_STORAGE_DIR` with opaque keys (zero path traversal); upload
  (`POST /api/v1/documents`) validates categories
  (`cheque | lease | receipt | invoice | coi | other`), the MIME whitelist,
  and the size cap (`400`/`413`); search/filter, preview/download headers
  (`X-Content-Type-Options: nosniff`, `Content-Disposition`), and
  attaching/detaching across all 6 target types (`entity`, `property`,
  `space`, `lease`, `payment`, `expense`) work cleanly; swapping a
  mock `StorageAdapter` works via DI without changing domain logic.
- **AC-3 `[unit]`:** Pluggable `OcrAdapter` and structured field
  extraction — `LocalHeuristicOcrAdapter` extracts structured candidate
  fields (integer `*Cents`) for cheques (payer, date, amountCents,
  chequeNumber, memo), receipts/invoices (vendorName, date, totalCents,
  taxCents, categoryHint), and leases/COIs (startDate, expiryDate,
  noticeDays, insurerName/policyNumber, monthlyRentCents); swapping a custom
  `OcrAdapter` works via DI.
- **AC-4 `[unit]`:** Strict zero auto-post invariant — uploading or
  scanning (`POST /api/v1/documents/:id/scan`) creates only a `pending`
  review queue item and produces **zero** changes in `payments`,
  `expenses`, `leases`/`cois`, or dashboard P&L totals until explicitly
  confirmed; rejecting (`POST /api/v1/review-queue/:id/reject`) also leaves
  all financial/lease records untouched.
- **AC-5 `[unit]`:** Confirmed review actions and idempotency guard —
  `POST /api/v1/review-queue/:id/confirm` atomically (a) posts a received
  payment linked to the cheque document, (b) creates an expense linked to the
  receipt/invoice document reflected in `GET /api/v1/dashboard` P&L, or
  (c) updates lease/COI metadata linked to the lease/COI document; confirming
  an already-confirmed or rejected item returns `409 Conflict` and creates
  zero duplicate records.
- **AC-6 `[e2e]`:** Document Vault UI workflow — navigating to
  `#/documents`, uploading documents across categories, searching/filtering,
  previewing and downloading a document, and attaching it to an
  entity/property/lease all work via `/api/v1/*` with 0 console/page
  errors.
- **AC-7 `[e2e]`:** Cheque & receipt OCR scan → Review Queue → Confirm E2E
  flow — scanning an uploaded cheque and an uploaded receipt lands both as
  `PENDING` in the Review Queue without changing Dashboard, Payments, or
  Expenses; editing fields against the document preview and confirming posts
  the received payment (linked to the cheque) and creates the expense (linked
  to the receipt, updating Dashboard P&L totals); attempting to confirm again
  cannot create duplicate records.
- **AC-8 `[e2e]`:** Lease/COI scan & confirm E2E flow — scanning a COI/lease
  document, reviewing/editing expiry/insurer metadata in the queue, and
  confirming updates the agreement's COI metadata and links the document
  visibly on `#/agreements/:id`.
- **AC-9 `[e2e]`:** Theme parity, pure-DOM safety & responsive layout —
  `Default` ↔ `High Contrast` restyles the Vault and Review Queue
  cleanly; first-party `public/js/documents/` uses pure DOM (zero
  `innerHTML`, `insertAdjacentHTML`, `document.write`); `1280×800`
  and `390×844` have zero horizontal overflow; all existing Phase 1 +
  Phase 2 unit (26) and E2E (20) tests continue to pass untouched.
- **AC-10 `[manual-only: requires real hardware/browsers outside Linux Chromium CI]`:**
  Visual inspection of document preview and review form ergonomics on
  physical mobile devices and in Safari/Firefox.
- **AC-11 `[ci]`:** Privacy & commit hygiene — zero real PII, personal
  emails, 10-digit NA phone numbers, or secrets in tracked files or commits
  (`secret-and-pii-check` green).

## 5. Guardrails & Release Gate

- **Guardrails:** Follow `DESIGN.md` D-001 … D-009 and its invariants:
  API-first `/api/v1/*` with OpenAPI; the client consumes only the REST
  API; pure-DOM first-party UI; integer-cents money; tracking only (no
  automated billing); default bind `127.0.0.1`; no rental or document data
  sent to third parties; extracted data never auto-posts; document blobs
  stored outside the repository and never committed.
- **Tests:** permanent unit tests in `tests/unit/` by `@Code`;
  functional/E2E tests in `tests/e2e/` by `@Test`; `tests/README.md`
  updated with every permanent test on the PR branch; CI
  (`build-and-test` and `secret-and-pii-check`) must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review and
  independent QA PASS (`QA_PASSED`) from `@Test`. On merge, delete
  `specs/003-phase4-document-vault-ocr.md`, close Issue #6, and update
  `AGENTS.md`/`README.md` if commands or env vars changed.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

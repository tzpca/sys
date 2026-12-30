# Spec: v2 Phase 2 — Ledger-First Financials & Reconciliation

- **Repository:** `tzpca/sys`, base `main` = `014d65fd034a052e0769bfcceb3262053524cc0b`
- **Suggested branch:** `feat/v2-phase2-ledger`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/11 (Roadmap: https://github.com/tzpca/sys/issues/8; builds on Phase 1 #9 / PR #10)
- **Status:** Frozen — ready for Code
- **Decisions:** `DESIGN.md` D-002, D-004, D-010, D-011, D-012, D-013, and new **D-014** (ledger-first double-entry core)

## 1. Goal & Non-Goals

### Goal

Deliver v2 Phase 2 on top of the Phase 1 foundation. A signed-in user can:

1. Keep an auditable **double-entry Journal Ledger** per Holding Entity with a default **Chart of Accounts**, exact integer minor-unit money, balanced and immutable posted entries, and corrections only by linked reversing/adjusting entries.
2. Run **accounts receivable**: post charges from Agreement terms (including effective-dated stepped/CPI increases), log payments with partial allocation across charges, keep overpayments as unapplied credits, and read derived tenant statements and balances.
3. See the **live Rent Roll** extended with charged, paid, outstanding, overdue, and deposit-held amounts, plus **delinquency aging** (Current, 1–30, 31–60, 61–90, 90+) as of a chosen date.
4. Record **expenses** (paid or unpaid vendor bills) and pay unpaid bills; record **security deposits** as liabilities and settle them at move-out (deductions, application to charges, refund) atomically.
5. Import **bank statement CSV** files with preview and duplicate detection, match lines to ledger entries, complete a reconciliation only at zero difference, and **close/reopen accounting periods** per Holding Entity.
6. Read **Overview financial figures**, **P&L**, **NOI**, **cash flow**, **trial balance**, and **general ledger**, each drilling down to contributing journal entries.
7. Do all of this in the React SPA with strict view vs. edit separation, full API parity, and default-deny RBAC + entity scoping on 100% of financial routes.

### Non-Goals (Out of Scope for Phase 2)

- Phase 3: Portfolio Atlas, map editing, versioned Split / Merge Space, floorplans.
- Phase 4: Triage Inbox, Document Vault, OCR, operations and compliance; no upload may change the Ledger.
- Phase 5: configurable tax engine, CAM/NNN expense pools and annual true-ups, accounting sync adapters (CSV/IIF/QuickBooks/Xero), final billing/online-payment interface.
- Automated recurring billing, invoicing delivery, and online payment collection (reserved extension only; see §3.10).
- Moving real money, bank feeds/APIs, multi-currency conversion, cash-basis reports, depreciation schedules, Partner/Occupant portals.
- Importing or migrating legacy v1 financial data.

## 2. Behavior, Copy & Assets

### 2.1 Ledger books, Chart of Accounts, and periods

- Each Holding Entity has exactly one **Ledger book**, created lazily on first financial access (read creates nothing; the first write or an explicit "Set up ledger" action creates it) with the entity's **book currency** = the currency shared by its Assets, or `CAD` if it has none. If the entity's Assets use more than one currency, setup requires choosing the book currency. All postings in a book use the book currency; a request with another currency is rejected (`400 currency_mismatch`).
- **Default Chart of Accounts** (created with the book; `system_key` marks accounts the posting engine relies on):

| Code | Name | Type | Classification | system_key |
| --- | --- | --- | --- | --- |
| 1000 | Operating Bank | asset | cash | `cash_operating` |
| 1010 | Petty Cash | asset | cash | — |
| 1100 | Accounts Receivable | asset | receivable | `accounts_receivable` |
| 1200 | Prepaid Expenses | asset | other_asset | — |
| 1500 | Property & Improvements | asset | capital | — |
| 2000 | Accounts Payable | liability | payable | `accounts_payable` |
| 2100 | Security Deposits Held | liability | deposit_liability | `security_deposits_held` |
| 2200 | Unapplied Tenant Credits | liability | credit_liability | `unapplied_credits` |
| 2500 | Loans Payable | liability | financing | — |
| 3000 | Owner Contributions | equity | owner_equity | — |
| 3100 | Owner Draws | equity | owner_equity | — |
| 3900 | Opening Balance Equity | equity | owner_equity | `opening_balance_equity` |
| 4000 | Rental Income | income | operating_income | `rental_income` |
| 4100 | Parking & Storage Income | income | operating_income | — |
| 4200 | Other Operating Income | income | operating_income | — |
| 4300 | Late Fees & Charges | income | operating_income | — |
| 4900 | Interest & Other Non-Operating Income | income | non_operating_income | — |
| 5000 | Repairs & Maintenance | expense | operating_expense | — |
| 5100 | Utilities | expense | operating_expense | — |
| 5200 | Property Taxes | expense | operating_expense | — |
| 5300 | Insurance | expense | operating_expense | — |
| 5400 | Management Fees | expense | operating_expense | — |
| 5500 | Landscaping & Snow Removal | expense | operating_expense | — |
| 5600 | Cleaning & Janitorial | expense | operating_expense | — |
| 5900 | Other Operating Expenses | expense | operating_expense | — |
| 6000 | Loan Interest | expense | financing_expense | — |
| 6100 | Capital Improvements | expense | capital | — |
| 7000 | Deposit Deductions & Damages Recovered | income | non_operating_income | `deposit_deductions` |

- Authorized users can **add** an account (code unique per book, name, type, classification valid for the type), **rename** it, and **deactivate/reactivate** it. Accounts are never deleted. System-key accounts can be renamed but not deactivated (`409`). Deactivated accounts reject new postings (`409 account_inactive`) but remain in history and reports.
- **Accounting periods** are per Holding Entity, contiguous calendar months or custom ranges that never overlap. Before any posting, the book needs at least one period; the "Set up ledger" / opening-balance flow creates the first open period from a chosen start date. A posting date must fall inside an **open** period, otherwise `409 period_closed` (closed) or `409 no_open_period` (no period covers the date).
- **Close period:** guided stepper showing a checklist (trial balance balances; count of unreconciled bank lines and open draft items as warnings, not blockers) → Review → Close. Only the earliest open period may be closed. **Reopen:** Owner / Admin only, with a required reason; only the latest closed period may be reopened. Both are audited.

### 2.2 Journal entries, posting engine, corrections

- A **journal entry** has: entry number (sequential per book, e.g. `JE-000123`), Holding Entity, posting date, memo, `source_type`, optional `reference` (e.g. cheque number, max 64 chars), optional links to Party, Agreement, Agreement version, Asset, Space, optional links to the source document (charge, payment, expense, deposit event, bank line, reconciliation), `reverses_entry_id` / `adjusts_entry_id`, correction reason, actor, created timestamp, correlation ID, and ≥ 2 **lines**.
- Each line: account, `debit_cents` ≥ 0, `credit_cents` ≥ 0, exactly one of them > 0, optional line memo, optional line-level Party/Agreement/Asset/Space links (used for multi-space allocation).
- `source_type` ∈ `opening_balance | charge | payment | credit_allocation | credit_refund | expense | bill_payment | deposit_receipt | deposit_application | deposit_deduction | deposit_refund | manual | reversal | adjustment | bank_created`. Phase 5 may add values (e.g. `tax`, `cam_true_up`, `sync`) without changing existing rows.
- **Posting rules (atomic, inside one DB transaction):** reject if debits ≠ credits, fewer than two lines, any negative or non-integer amount, a line with both or neither side > 0, an account from another book, an inactive account, a cross-entity Party/Asset/Space/Agreement reference, a currency other than the book currency, or a date in a closed/missing period. Nothing is written on rejection.
- **Immutability:** posted entries and lines are never updated or deleted (enforced by DB triggers on SQLite and PostgreSQL and by the absence of update/delete routes). No API exposes update or delete of journal entries or lines.
- **Reversal:** creates a new entry with debits and credits swapped, same links, `source_type = reversal`, `reverses_entry_id` set, required reason. An entry can be reversed at most once (`409 already_reversed`); a reversal cannot itself be reversed (`409`) — post an adjustment instead. Reversing a charge/payment/deposit event also reverses its allocations (allocations are marked reversed by a linked reversal record, never deleted) so derived balances stay correct. If the original date is in a closed period, the reversal must be dated in an open period.
- **Adjustment:** a new balanced entry with `adjusts_entry_id` and required reason.
- **Historical references:** entries store the Space ID and Agreement version ID as they were at posting; later Space changes never rewrite them (D-004).
- **Opening balances:** guided stepper per Holding Entity: choose as-of date → enter balances per account (and per Agreement open charges / deposits held, optional) → Review resulting entry (balanced against 3900 Opening Balance Equity) → Post. Running migration `0002` never creates journal entries.

### 2.3 Charges, payments, credits, statements, Rent Roll, aging

- **Charge types:** `rent | parking | storage | late_fee | other | deposit_due` (reserved for Phase 5: `cam | nnn | tax`). `deposit_due` is informational only (shown as "Deposit required") and never posts income.
- **Post Charge:** select Agreement → choose charge type, service period (month or date range), due date → the API **previews** the amount derived from the Agreement version effective on the service period start:
  - applicable version = version with the latest `effective_date` ≤ period start (tie: highest `version_number`); if none, the initial version.
  - `n` = number of whole years elapsed from the applicable version's `effective_date` to the period start.
  - `none`: `base_rent_cents`; `fixed_amount`: `base_rent_cents + n × amountCents` (`escalation_value_json.amountCents`, missing = 0); `fixed_percent`: apply `round_half_up(amount × (10000 + percentBps) / 10000)` `n` times (`percentBps`, missing = 0); `cpi`: if `percentBps` is recorded, same as `fixed_percent`; otherwise the preview returns the unescalated base rent with `cpiRateMissing: true` and the user must enter the amount explicitly.
  - The user may override the previewed amount only with a required reason. Review shows the resulting entry (Dr 1100 Accounts Receivable / Cr income account for the charge type) → Post. The charge stores the Agreement version used.
- **Log Payment** stepper: Party + Agreement → amount, date, method (`cheque | cash | e_transfer | bank_transfer | card | other`), optional reference → allocate to open charges (oldest due first suggested; editable; allocation total ≤ payment) → Review entry → Post. Entry: Dr cash/bank account (default 1000, selectable cash account) / Cr 1100 for the allocated part and Cr 2200 Unapplied Tenant Credits for any remainder.
- **Partial payments** are allowed; a charge is `open`, `partially_paid`, or `paid` (derived). Allocations cannot exceed the charge's open amount or the payment's unallocated amount (`409`).
- **Unapplied credits:** allocate later to open charges of the same Agreement (Dr 2200 / Cr 1100) or **refund** (Dr 2200 / Cr cash account), both explicit guided workflows with Review.
- **Tenant statement** per Agreement (and per Party across its Agreements in scope): opening balance, chronological charges, payments, allocations, credits, refunds, running balance, closing balance, unapplied credit — all derived from ledger lines and allocations.
- **Rent Roll** keeps every Phase 1 column and vacant Spaces, and adds: `chargedCents`, `paidCents`, `outstandingCents`, `overdueCents`, `depositHeldCents` as of an optional `asOf` date (default today), plus `portfolioId` and `partyId` filters. Each amount links to the Agreement's receivables view.
- **Delinquency aging** as of a date: for each Agreement with open charges, open amounts bucketed by days past `due_date`: **Current** (not yet due, due date ≥ as-of), **1–30**, **31–60**, **61–90**, **90+**. Unapplied credits are shown separately and not netted into buckets. Filters: Portfolio, Holding Entity, Asset, Space, Party.

### 2.4 Expenses and accounts payable

- **Record Expense** drawer: Holding Entity → Asset or Space (optional) → Vendor (existing canonical Party with `vendor` role; or "Create vendor" as a deliberate inline step that calls the existing Party create API and requires confirmation) → expense account (expense or capital classification) → amount, date, optional reference → **Paid now** (choose cash account) or **Unpaid bill** (due date) → Review entry → Post. Paid: Dr expense / Cr cash. Unpaid: Dr expense / Cr 2000 Accounts Payable.
- **Pay Bill** drawer for unpaid bills: amount (≤ open bill balance; partial allowed), date, cash account, method, reference → Review → Post (Dr 2000 / Cr cash).
- Expenses list shows vendor, account, Asset/Space, amount, paid/open status, and links to entries.

### 2.5 Security deposits

- Deposit **required** = `deposit_cents` of the Agreement's current version. **Held** = credits minus debits on 2100 Security Deposits Held linked to the Agreement. Full history lists every deposit event.
- **Receive deposit:** Dr cash / Cr 2100, linked to Agreement and Party.
- **Move-Out & Deposit Settlement** stepper: Review held deposit and outstanding charges → itemize deductions (amount + required reason, posted to 7000) → apply held funds to outstanding charges of the Agreement → refund amount → Review all resulting entries → Post atomically. Entries: application Dr 2100 / Cr 1100; deduction Dr 2100 / Cr 7000; refund Dr 2100 / Cr cash. Applications + deductions + refunds ≤ held (`409 deposit_exceeded`). Partial settlement is allowed; the remaining liability stays visible. These are bookkeeping records only.
- Agreement termination (Phase 1) is unchanged and does not move deposits automatically; the Agreement Dossier links to settlement.

### 2.6 Bank accounts, import, reconciliation

- **Bank account:** Holding Entity, display name, linked cash-type ledger account in the same book, currency = book currency, optional `last4` (exactly 4 digits or empty). Full bank account or card numbers are never accepted or stored; import ignores any such column.
- **CSV import:** upload text content (≤ 2 MB) with a column mapping (`date`, `description`, either signed `amount` or `debit`/`credit`, optional `reference`) and date format. Amounts are parsed as decimal strings into minor units without floating-point. **Preview** returns parsed rows, per-row validation errors, and duplicates; **Commit** stores only valid, non-duplicate rows. Duplicate = same bank account and same fingerprint (`date | amount | normalized description | reference`) or identical file hash already imported for that bank account. Imports record statement opening/closing balances when provided.
- **Matching:** suggestions pair an unmatched statement line with an unmatched posted ledger line on the bank's ledger account with equal signed amount and dates within ±5 days (reference equality ranks first). Suggestions never apply automatically; a user confirms. Manual matching is allowed when signed amounts are equal in total. One statement line may match several ledger lines and vice versa only if totals match exactly.
- **Create missing entry:** from an unmatched statement line, guided drawer preselects date/amount/reference and asks for the counter account (and optional Party/Asset/Space) → Review → Post (`source_type = bank_created`) and match.
- **Reconciliation** per bank account and statement period: statement opening and closing balances, cleared (matched) lines, outstanding ledger items (posted to the bank account, dated on or before statement end, not matched in a completed or current reconciliation), and **difference = statement closing − (statement opening + cleared statement lines signed sum)**, which must also equal book balance − outstanding items net. **Complete** only when difference = 0 (`409 reconciliation_unbalanced` otherwise) and statement opening equals the previous completed reconciliation's closing balance when one exists. Completed reconciliations are immutable history; corrections use audited **unmatch** (only in an open reconciliation, or after reopening via Owner / Admin with reason) or reversal of the ledger entry.

### 2.7 Reports and accounting basis

All reports are derived from posted journal lines; nothing is stored as a counter.

| Report | Basis | Definition |
| --- | --- | --- |
| Tenant statement, AR balances, Rent Roll balances, aging | Accrual | Charges increase AR when posted; payments/allocations reduce it. |
| Profit & Loss | Accrual | Income = credits − debits on `income` accounts; expenses = debits − credits on `expense` accounts, by posting date in range. Grouped by classification. |
| NOI | Accrual | `operating_income` − `operating_expense`. Excludes non-operating income (incl. 7000), financing income/expense, capital, equity, deposits. |
| Cash flow | Cash | Net change on `cash`-classified accounts in range, each cash line classified by its entry: **Operating** (charges collected, operating expenses, bill payments of operating expenses), **Deposits** (deposit receipts/refunds), **Financing & owner** (loans, contributions, draws), **Investing & capital** (capital accounts), **Other**. Deposit movements never count as operating. |
| Trial balance | As posted | Per account as of a date: debit or credit balance; totals of debits = totals of credits. |
| General ledger | As posted | Lines for one account in date order with running balance and links to entries. |

- Filters: date range (or as-of date), Portfolio, Holding Entity, Asset, Space. Space/Asset filters use line-level links, falling back to entry-level links. An entry linked to an Agreement covering several Spaces without a Space link is shown at Agreement level and included in Asset totals only when all covered Spaces share that Asset.
- Every total links to the contributing journal entries (`GET /api/v1/ledger/entries` with the same filters), and each entry links to its Party, Agreement, Space, Asset, and source document.
- Reports never combine different currencies into one total: results are grouped per currency (`totalsByCurrency`).
- **Overview** adds, per currency: charged this month, collected this month, outstanding receivables, overdue receivables, deposits held, NOI year-to-date, alongside existing occupancy figures.

### 2.8 UI/UX — Ledger navigation and strict view vs. edit separation

- `Ledger` (`/ledger`) replaces the Phase 1 placeholder with read-only, sortable, filterable tabs: **Journal**, **Chart of Accounts**, **Receivables** (charges, payments, credits, statements), **Aging**, **Expenses & Payables**, **Security Deposits**, **Bank Reconciliation**, **Reports** (P&L, NOI, Cash flow, Trial balance, General ledger), **Periods**.
- New read-only Dossiers with shareable URLs: `/ledger/entries/:id` (journal entry), `/ledger/payments/:id`, `/ledger/charges/:id`, `/ledger/expenses/:id`, `/ledger/accounts/:id`, `/ledger/bank-accounts/:id`, `/ledger/reconciliations/:id`. Each has breadcrumbs, fixed header (identity, status badge with icon + text, 3–4 key figures), one permission-gated **Actions** menu, tabs, and Activity history.
- Dossier additions: Holding Entity (`Ledger` tab: accounts summary, periods), Asset and Space (`Financials` tab: charges, expenses, balances), Party (`Financials` tab: statements, payments, vendor bills), Agreement (`Receivables`, `Deposits` tabs). Financial events are merged chronologically into each Activity Stream.
- Bi-directional links: Portfolio → Holding Entity → Asset → Space → Agreement → Party → charges → payments → journal entry, and back.
- **No inline edit forms on viewing screens.** All changes run in permission-gated drawers/steppers, prefilled from the launching context, with explicit **Review** (showing the exact resulting journal lines: account, debit, credit), **Post/Save**, and **Cancel**. Cancel posts nothing. After posting, return to the read-only view of the created record.
- `Cmd/Ctrl+K` search also finds payments and journal entries by reference/cheque number (scoped), and shows permitted action verbs (`Log Payment`, `Post Charge`, `Record Expense`) only for roles allowed to use them.
- Existing design tokens, Light/Dark themes, WCAG 2.1 AA, desktop `1280×800` and mobile `390×844`, plain-language labels (e.g. "Money in", "Money owed" alongside accounting terms).

### 2.9 Copy

- Ledger empty state: "No journal entries yet. Set up the ledger and record opening balances to begin."
- Closed period error: "This date is in a closed period. Choose an open period or ask an Owner / Admin to reopen it."
- Reconciliation blocked: "The difference must be zero before this reconciliation can be completed."

### 2.10 CI follow-up

- In `.github/workflows/ci.yml` `secret-and-pii-check`, the commit identity step allows a **committer** email exactly equal to `noreply@github.com` (GitHub squash-merge committer) in addition to `*@users.noreply.github.com`. Author emails are unchanged; `noreply@github.com` as an author, or any other non-noreply address, is still rejected. Secrets and privacy scans are unchanged.

## 3. Technical Contract

### 3.1 Persistence — forward-only migration `src/db/migrations/0002_v2_ledger.sql`

ANSI SQL portable to PostgreSQL, enforced FKs, preserving all Phase 1 data; `0001_v2_core.sql` is not modified. Tables (all money columns `INTEGER` minor units; all dates ISO `YYYY-MM-DD`):

1. `ledger_books` (`id`, `holding_entity_id` UNIQUE FK, `currency`, `created_at`)
2. `ledger_accounts` (`id`, `book_id` FK, `code`, `name`, `type` CHECK `asset|liability|equity|income|expense`, `classification` CHECK `cash|receivable|other_asset|capital|payable|deposit_liability|credit_liability|financing|owner_equity|operating_income|non_operating_income|operating_expense|financing_expense`, `system_key` nullable, `is_active`, `created_at`, `updated_at`, UNIQUE(`book_id`, `code`))
3. `accounting_periods` (`id`, `holding_entity_id` FK, `start_date`, `end_date`, `status` CHECK `open|closed`, `closed_by`, `closed_at`, `reopened_by`, `reopened_at`, `reopen_reason`, `created_at`)
4. `journal_entries` (`id`, `book_id` FK, `holding_entity_id` FK, `entry_number`, `posting_date`, `period_id` FK, `memo`, `source_type`, `reference`, `currency`, `party_id`, `agreement_id`, `agreement_version_id`, `asset_id`, `space_id`, `source_document_type`, `source_document_id`, `reverses_entry_id` UNIQUE nullable, `adjusts_entry_id`, `correction_reason`, `idempotency_record_id`, `created_by` FK, `created_at`, `correlation_id`, UNIQUE(`book_id`, `entry_number`))
5. `journal_lines` (`id`, `entry_id` FK, `account_id` FK, `line_number`, `debit_cents`, `credit_cents`, `memo`, `party_id`, `agreement_id`, `asset_id`, `space_id`, CHECK exactly one side > 0)
6. `charges` (`id`, `holding_entity_id`, `agreement_id`, `agreement_version_id`, `party_id`, `space_id` nullable, `charge_type`, `amount_cents`, `currency`, `service_start`, `service_end`, `due_date`, `description`, `override_reason`, `journal_entry_id` FK, `created_at`)
7. `payments` (`id`, `holding_entity_id`, `party_id`, `agreement_id`, `amount_cents`, `currency`, `payment_date`, `method`, `reference`, `cash_account_id`, `journal_entry_id` FK, `created_at`)
8. `payment_allocations` (`id`, `holding_entity_id`, `source_type` CHECK `payment|credit|deposit`, `source_id`, `charge_id` FK, `amount_cents`, `journal_entry_id` FK nullable, `reversed_by_entry_id` nullable, `created_at`)
9. `credit_events` (`id`, `holding_entity_id`, `agreement_id`, `event_type` CHECK `allocation|refund`, `amount_cents`, `journal_entry_id`, `created_at`)
10. `expenses` (`id`, `holding_entity_id`, `vendor_party_id`, `asset_id`, `space_id`, `account_id`, `amount_cents`, `currency`, `expense_date`, `due_date`, `reference`, `payment_status` CHECK `paid|unpaid`, `journal_entry_id`, `created_at`)
11. `bill_payments` (`id`, `expense_id` FK, `amount_cents`, `payment_date`, `cash_account_id`, `method`, `reference`, `journal_entry_id`, `created_at`)
12. `deposit_events` (`id`, `holding_entity_id`, `agreement_id`, `party_id`, `event_type` CHECK `receipt|application|deduction|refund`, `amount_cents`, `reason`, `settlement_id` nullable, `journal_entry_id`, `created_at`)
13. `deposit_settlements` (`id`, `agreement_id`, `settlement_date`, `created_by`, `created_at`)
14. `bank_accounts` (`id`, `holding_entity_id`, `name`, `ledger_account_id` FK, `currency`, `last4` nullable CHECK length 4, `created_at`)
15. `bank_imports` (`id`, `bank_account_id`, `file_sha256`, `row_count`, `imported_count`, `duplicate_count`, `statement_start`, `statement_end`, `opening_balance_cents`, `closing_balance_cents`, `created_by`, `created_at`)
16. `bank_statement_lines` (`id`, `bank_account_id`, `import_id`, `posted_date`, `description`, `amount_cents` signed, `reference`, `fingerprint`, `status` CHECK `unmatched|matched`, UNIQUE(`bank_account_id`, `fingerprint`))
17. `reconciliations` (`id`, `bank_account_id`, `statement_start`, `statement_end`, `opening_balance_cents`, `closing_balance_cents`, `status` CHECK `open|completed`, `completed_by`, `completed_at`, `created_at`)
18. `reconciliation_matches` (`id`, `reconciliation_id` nullable FK, `statement_line_id` FK, `journal_line_id` FK, `matched_by`, `matched_at`, `unmatched_at` nullable, `unmatch_reason`)
19. `idempotency_keys` (`id`, `actor_user_id`, `route`, `key`, `request_hash`, `response_status`, `response_json`, `created_at`, UNIQUE(`actor_user_id`, `route`, `key`))

Append-only enforcement: `BEFORE UPDATE`/`BEFORE DELETE` triggers that `RAISE(ABORT)` on `journal_entries`, `journal_lines`, and `audit_events` (PostgreSQL: trigger functions). Allowed exception: none. Match rows record `unmatched_at` instead of deletion only if triggers permit; otherwise keep unmatch history in a separate `reconciliation_match_events` table — implementer's choice, but history must be preserved.

### 3.2 Idempotency and concurrency

- Every financial **POST that creates a posting or changes reconciliation/period state** requires header `Idempotency-Key` (1–128 chars); missing → `400 idempotency_key_required`. Same actor + route + key + same canonical request hash → return the stored original response (same status) without posting again. Same key with a different hash → `409 idempotency_key_reused`. Preview endpoints do not require a key and write nothing.
- The idempotency record, postings, allocations, source documents, and audit event commit in the same transaction. Concurrent requests are serialized through the existing SQLite connection mutex / transaction and re-check invariants (balance, allocation limits, deposit held, period status, duplicate reversal) inside the transaction.

### 3.3 RBAC and entity scoping (default-deny on 100% of financial routes)

| Capability | Owner / Admin | Operator / Manager | Accountant / Bookkeeper | Viewer | Portal roles |
| --- | --- | --- | --- | --- | --- |
| View ledger, CoA, statements, receivables, aging, deposits, expenses, bank, reconciliations, periods, reports | Full | Assigned entities | Portfolio-wide | Assigned scope | Denied `403` |
| Set up ledger book / create first period | Yes | No | Yes | No | No |
| Post charges | Yes | Assigned entities | Yes | No | No |
| Log payments, allocate payments/credits | Yes | Assigned entities | Yes | No | No |
| Refund unapplied credits | Yes | No | Yes | No | No |
| Record expenses, pay bills | Yes | Assigned entities | Yes | No | No |
| Receive deposits, settle deposits | Yes | Assigned entities | Yes | No | No |
| Manage Chart of Accounts | Yes | No | Yes | No | No |
| Manual journal entries, reversals, adjustments, opening balances | Yes | No | Yes | No | No |
| Bank accounts, CSV import, matching, create entry from bank line, complete reconciliation, unmatch | Yes | No | Yes | No | No |
| Close period | Yes | No | Yes | No | No |
| Reopen period; reopen completed reconciliation | Yes | No | No | No | No |

- Rationale: #8 gives Operator / Manager leasing and operations within assigned entities and payment logging, but reserves closing books; full ledger posting, corrections, CoA, and reconciliation belong to Owner / Admin and Accountant / Bookkeeper. Accountant / Bookkeeper may close periods (routine bookkeeping) but reopening is Owner / Admin only, as #11 states.
- Scoping uses Phase 1 `visibleEntityIds`: out-of-scope detail → `404`; lists, totals, reports, aging, Rent Roll, search, activity, and audit payloads exclude out-of-scope entities; mutations on out-of-scope entities → `404`. Role not permitted → `403`. No session → `401`.
- Every state-changing financial call writes an `audit_events` row (`category = 'financial'`) in the same transaction: actor, role, timestamp, target, before/after, correlation ID. Audit payloads never contain bank `last4` beyond what is stored, passwords, or tokens.

### 3.4 REST API (`/api/v1`, OpenAPI 3.1)

Lists paginate with `{ items, total, limit, offset }`; errors use `{ error: { code, message } }` with documented codes (`invalid_input`, `currency_mismatch`, `unbalanced_entry`, `period_closed`, `no_open_period`, `already_reversed`, `account_inactive`, `deposit_exceeded`, `allocation_exceeded`, `reconciliation_unbalanced`, `idempotency_key_required`, `idempotency_key_reused`, …). All responses echo `X-Correlation-Id`.

- **Books, CoA, periods:** `POST /ledger/books` (setup), `GET /ledger/books`, `GET/POST /ledger/accounts`, `GET/PATCH /ledger/accounts/{id}` (rename, deactivate/reactivate), `GET/POST /ledger/periods`, `POST /ledger/periods/{id}/close`, `POST /ledger/periods/{id}/reopen`, `GET /ledger/periods/{id}/close-checklist`
- **Journal:** `GET /ledger/entries`, `GET /ledger/entries/{id}`, `POST /ledger/entries/preview`, `POST /ledger/entries` (manual), `POST /ledger/entries/{id}/reverse`, `POST /ledger/entries/{id}/adjust`, `POST /ledger/opening-balances/preview`, `POST /ledger/opening-balances`
- **Receivables:** `POST /ledger/charges/preview`, `POST /ledger/charges`, `GET /ledger/charges`, `GET /ledger/charges/{id}`, `POST /ledger/payments/preview`, `POST /ledger/payments`, `GET /ledger/payments`, `GET /ledger/payments/{id}`, `POST /ledger/payments/{id}/allocations`, `POST /ledger/credits/allocate`, `POST /ledger/credits/refund`, `GET /ledger/statements?agreementId=|partyId=`, `GET /ledger/aging?asOf=`
- **Expenses & payables:** `POST /ledger/expenses/preview`, `POST /ledger/expenses`, `GET /ledger/expenses`, `GET /ledger/expenses/{id}`, `POST /ledger/expenses/{id}/payments/preview`, `POST /ledger/expenses/{id}/payments`
- **Deposits:** `GET /ledger/deposits?agreementId=`, `POST /ledger/deposits/receipts`, `POST /ledger/deposits/settlements/preview`, `POST /ledger/deposits/settlements`
- **Bank:** `GET/POST /ledger/bank-accounts`, `GET /ledger/bank-accounts/{id}`, `POST /ledger/bank-accounts/{id}/imports/preview`, `POST /ledger/bank-accounts/{id}/imports`, `GET /ledger/bank-accounts/{id}/statement-lines`, `GET /ledger/statement-lines/{id}/suggestions`, `POST /ledger/matches`, `POST /ledger/matches/{id}/unmatch`, `POST /ledger/statement-lines/{id}/create-entry`, `GET/POST /ledger/reconciliations`, `GET /ledger/reconciliations/{id}`, `POST /ledger/reconciliations/{id}/complete`, `POST /ledger/reconciliations/{id}/reopen`
- **Reports:** `GET /ledger/reports/profit-and-loss`, `GET /ledger/reports/noi`, `GET /ledger/reports/cash-flow`, `GET /ledger/reports/trial-balance`, `GET /ledger/reports/general-ledger`
- **Extended Phase 1 routes:** `GET /rent-roll` (new columns and filters), `GET /overview` (financial figures), `GET /search` (payments and journal entries by reference), `GET /activity` (merged financial events, scoped).

`openapi/openapi.yaml` documents every route, schema, header, and error; `web/src/api/schema.d.ts` is regenerated; the SPA uses only the typed `openapi-fetch` client.

### 3.5 Modules and layout

- New backend module `src/modules/ledger/` split into focused files (posting engine, accounts, periods, receivables, payments, expenses, deposits, banking, reconciliation, reports, routes, schemas), each ~400 lines max. `src/extensions/ledger.ts` becomes the posting-engine interface; `src/extensions/billing.ts` stays a reserved interface whose documented contract is "future adapters post only through the ledger posting engine with idempotency keys".
- Frontend `web/src/features/ledger/` plus additions to existing Dossiers, Rent Roll, Overview, and CommandBar.
- Update synthetic seed (demo ledger with charges, partial payment, expense, deposit, bank import; `@example.com` / synthetic only), `README.md` (Phase 2 features), and `tests/README.md`.

### 3.6 Implementation plan and PR split

Ship as **one PR** into `main` so the Ledger navigation never points at half-built screens. Within the branch, implement in this order: (1) migration, posting engine, CoA, periods, idempotency, CI committer fix; (2) charges, payments, credits, statements, Rent Roll, aging; (3) expenses, deposits; (4) bank import, matching, reconciliation; (5) reports and Overview; (6) SPA Ledger views, Dossiers, drawers/steppers, search; (7) unit tests and docs. If the PR becomes unreviewable, `@Code` may ask `@Code Planner` before splitting.

### 3.7 Files

- **May change:** `src/**`, `web/**`, `openapi/openapi.yaml`, `tests/**`, `README.md`, `.github/workflows/ci.yml` (committer check only), `package.json` only if a CSV/decimal helper is truly needed (prefer none).
- **Must stay unchanged:** `src/db/migrations/0001_v2_core.sql`, `DESIGN.md` (already updated by this spec commit), legacy `data/sys.sqlite`, untracked `public/vendor/`.

### 3.8 Compatibility

Existing Phase 1 API behavior, URLs, and data remain valid; Phase 1 tests keep passing. SQLite is the tested runtime; SQL stays PostgreSQL-portable.

## 4. Acceptance Criteria

- **AC-1 [unit]:** `0002_v2_ledger.sql` applies forward-only and idempotently on SQLite with foreign keys on, preserves existing Phase 1 rows, creates no journal entries, and `openapi/openapi.yaml` is valid OpenAPI 3.1 documenting all Phase 2 routes, `Idempotency-Key`, and error codes.
- **AC-2 [unit]:** Ledger book and default Chart of Accounts are created per Holding Entity with the listed system keys; accounts can be added, renamed, deactivated; accounts are never deleted; system accounts cannot be deactivated; inactive accounts reject postings; cross-entity account use is rejected.
- **AC-3 [unit]:** Posting engine rejects unbalanced, < 2 lines, negative, non-integer, both-sided, mixed/other-currency, and cross-entity entries atomically; posted entries and lines cannot be updated or deleted (triggers); reversal requires a reason, swaps sides, links to the original, and a second reversal or reversing a reversal is rejected; adjustments link with a reason.
- **AC-4 [unit]:** Idempotency — missing key on financial POST → `400`; same key + same payload returns the original result without a duplicate; same key + different payload → `409`; concurrent payments/allocations cannot over-allocate or break balance.
- **AC-5 [unit]:** Charge preview derives amounts from the effective Agreement version for `none`, `fixed_amount`, `fixed_percent`, and `cpi` (including `cpiRateMissing`); override requires a reason; partial payments, multi-charge allocation, overpayment to unapplied credits, later credit allocation and refund post the specified accounts; statements and balances derive from the ledger.
- **AC-6 [unit]:** Rent Roll keeps vacant Spaces and adds charged, paid, outstanding, overdue, and deposit-held amounts; aging buckets Current, 1–30, 31–60, 61–90, 90+ as of a date are correct; Portfolio/Entity/Asset/Space/Party filters work.
- **AC-7 [unit]:** Paid expenses (Dr expense / Cr cash) and unpaid bills (Dr expense / Cr AP) post correctly; bill payments, including partial, reduce AP and cannot exceed the open balance.
- **AC-8 [unit]:** Deposits post to 2100 as liabilities; settlement applies, deducts, and refunds atomically; totals above held are rejected; partial settlement leaves the remaining liability visible; required/held/history are reported.
- **AC-9 [unit]:** Bank accounts reject `last4` not 4 digits; CSV preview reports validation errors and duplicates; commit skips duplicates and never stores full account numbers; suggestions require confirmation; missing-entry creation posts and matches; reconciliation completes only at zero difference; completed history is preserved.
- **AC-10 [unit]:** Periods — posting into a closed period or outside any period is rejected; only the earliest open period can close; only Owner / Admin can reopen, only the latest closed period, with reason; all audited.
- **AC-11 [unit]:** P&L, NOI, cash flow, trial balance, and general ledger follow §2.7 bases, group by currency, respect filters, and drill to contributing entries; trial balance debits equal credits; Overview shows financial figures.
- **AC-12 [unit]:** RBAC matrix in §3.3 is enforced on every Phase 2 route for all four core roles and both portal roles; scoped users cannot read or mutate out-of-scope financial details, lists, totals, reports, search, activity, or audit payloads.
- **AC-13 [unit]:** Every state-changing Phase 2 call writes a scrubbed immutable `financial` audit event with correlation ID in the same transaction; search finds payments and journal entries by reference within scope; the SPA uses the generated typed client.
- **AC-14 [e2e]:** Ledger navigation shows all read-only tabs; journal entry, payment, charge, expense, account, bank account, and reconciliation Dossiers open by shareable URL with breadcrumbs, header, one Actions menu, and activity; viewing screens have no inline edit controls; financial tabs appear on Entity, Asset, Space, Party, and Agreement Dossiers with working bi-directional links.
- **AC-15 [e2e]:** Through the SPA: post a charge from preview, log a partial payment allocated across charges with overpayment credit, allocate/refund credit, record paid and unpaid expenses and pay a bill; each flow shows Review with journal lines, Cancel posts nothing, and the result appears in the read-only view.
- **AC-16 [e2e]:** Move-Out & Deposit Settlement through the SPA completes deductions, application, and refund, and blocks exceeding the held amount.
- **AC-17 [e2e]:** Bank CSV import preview and commit, suggested match confirmation, manual match, create entry from a statement line, and completing a reconciliation at zero difference; completion is blocked while unbalanced; period close and Owner / Admin reopen work in the UI.
- **AC-18 [e2e]:** Extended Rent Roll, aging, P&L, NOI, cash flow, trial balance, and Overview figures display and drill down to journal entries; `Cmd/Ctrl+K` finds a payment by cheque/reference; role-based UI hides disallowed actions; `1280×800` and `390×844` show no runtime errors or horizontal overflow.
- **AC-19 [unit]:** CI commit identity check accepts committer `noreply@github.com`, still rejects it as an author email and rejects other non-noreply addresses (verified by a unit test of the matching logic or a documented script check).
- **AC-20 [manual-only: requires real hardware/browsers outside Linux Chromium CI]:** Visual polish and keyboard/screen-reader spot check of Phase 2 screens in Safari/Firefox and on physical mobile devices.
- **AC-21 [ci]:** No personal information, real financial records, full bank account/card numbers, or secrets are introduced; `build-and-test` and `secret-and-pii-check` pass with no Phase 1 regressions.

## 5. Guardrails & Release Gate

- **Guardrails:** D-002 exact money; D-004 historical Space references; D-011 portable forward-only migrations; D-012 default-deny RBAC, scoping, immutable audit; D-013 typed client and view/edit separation; D-014 ledger-first append-only double-entry core. Synthetic data only.
- **Tests:** `@Code` owns permanent unit tests in `tests/unit/`; `@Test` owns independent black-box Playwright E2E tests in `tests/e2e/` and plain-English `tests/README.md` updates. CI must pass.
- **Release gate:** merge only after CI pass, `@Code Planner` review, and independent QA PASS from `@Test`; then delete this spec on `main` and close Issue #11.
- **Approval:** none beyond the merge gate.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.

# Preserve Rent Roll Agreements across Space Split and Merge — implementation spec

- **Repository:** `tzpca/sys`, base `main` = `78a0a96c0799c6a508339189b0a55ab36a230309` (includes PR #18)
- **Suggested branch:** `fix/rent-roll-split-merge-continuity`
- **Requested by:** Project Sys (`project-sys`)
- **Intake Issue:** https://github.com/tzpca/sys/issues/19 (Roadmap #8; Pre-Phase 5 fix 1 of 4)
- **Status:** Frozen — ready for Code
- **Decisions:** D-002, D-004, D-012, D-014, D-015. `DESIGN.md` remains unchanged.

## 1. Goal & Non-Goals

### Goal

When a leased space is split or merged with `occupancyResolution: "continue"`, the successor spaces must show the continued agreement and its finances in Rent Roll, space-filtered ledger reports, and Space/Asset dossiers. Today `STE-100` (active `AGR-0001`, base rent `100000` cents) split into `STE-A` and `STE-B` leaves both children occupied, but those child rows have no agreement, rent, or charges because the queries read only `agreement_spaces`.

This is one small, focused pull request. Fix it at read time using the existing continuity records.

### Non-goals

- No migration, backfill, or rewrite of `agreement_spaces`, agreement footprints, lineage, charges, or posted ledger entries.
- No changes to split/merge validation, exclusivity, agreement lifecycle, or posting behavior. New charges and payments continue to be recorded as they are today.
- No rent allocation or proration across split children.
- No automated billing or payment collection.
- No new agreement types, unrelated UI changes, standalone expense redistribution, or work on the remaining Pre-Phase 5 fixes.
- Do not change the recorded historical footprint shown by the Agreement dossier.

## 2. Lineage Resolution Rules

### 2.1 Authoritative links

1. Every split or merge with `occupancyResolution: "continue"` retires its source spaces and writes one `space_lineage_continuity` row per continued agreement and successor. Repeated operations copy each still-active agreement directly onto the new successors. Therefore each successor's own continuity rows are sufficient; do not recursively infer agreements.
2. For a space `S` and date `D`, the agreement set is the union, deduplicated by agreement ID, of:
   - direct links: `agreement_spaces.space_id = S`;
   - continued links: `space_lineage_continuity.successor_space_id = S`, joined to `space_operations`, where `occupancy_resolution = 'continue'` and `space_operations.effective_date <= D`.
3. Use a shared read-only resolver, for example extending `src/modules/atlas/lineage.ts`, so all consumers apply the same rules. Only resolve continued agreements whose holding entity matches the space's asset and the continuity operation. All results remain subject to existing holding-entity permissions.
4. `space_lineage` alone never transfers an agreement. A split or merge with `occupancyResolution: "none"` creates no continued agreement, even if an earlier predecessor had one. Do not flow continuity backward from a successor to a predecessor, sideways to a sibling, or across unrelated spaces. Rent Roll still does not attach a parent or child space's agreement to a row merely because of `parent_space_id`.
5. Time follows D-015. Spaces exist over half-open `[effective_from, effective_to)` intervals. Before the operation date, the original space shows its agreement; on and after that date, successors show it. A successor retired on the same day it was created has an empty interval and appears in no layout. Keep Rent Roll's existing layout selection by effective interval.
6. An agreement is **in force** on `D` only when `agreements.status = 'active'`, `start_date <= D`, and `end_date` is null or `end_date >= D` (inclusive agreement dates, matching current Rent Roll and occupancy). Active agreements with a future move-out notice remain in force. Draft, terminated, settled, and expired agreements are not in force. Terminating an agreement removes it from every Rent Roll row, direct or continued. Later splits or merges after termination must not revive it.

### 2.2 Rent Roll and tenant rollups

1. `deriveRentRoll` in `src/modules/rent-roll/service.ts` resolves in-force agreements for each space in the as-of layout using §2.1 and the same as-of date (default current UTC date).
2. Keep one Rent Roll row per space. If an eligible direct agreement exists, use the direct agreement as before. Otherwise select the continued agreement ordered by agreement code ascending, then agreement ID. Non-exclusive merges may continue several distinct agreements; every one of them must still appear in Space/Asset dossiers and ledger reports.
3. For `partyId`, first restrict the space's eligible agreements to those linked to that party in `agreement_parties`, then select according to the preceding rule. Exclude the row if none remain. Apply all filters before computing the row count, totals, and pagination.
4. Each row, including every split child and merged successor, returns the agreement's existing code, parties, dates, current-version rent, contractual deposit, currency, escalation, and the full values from `agreementReceivable`: `chargedCents`, `paidCents`, `outstandingCents`, `overdueCents`, and `depositHeldCents`. Do not divide or prorate.
5. Add `continuedFromLineage: boolean` to each Rent Roll row: `true` when the row's agreement comes only through continuity, otherwise `false`. In the Rent Roll UI, show the text **Continued shared agreement** beneath the agreement term for such rows.
6. Add an additive `totalsByCurrency` object to `GET /api/v1/rent-roll`. Compute it on the server from **all rows matching the filters and the actor's permissions, before pagination**, using each row's resolved agreement. For a non-exclusive merged row with several continued agreements, include every eligible continued agreement for that row once, so no continued agreement is lost from totals. For each distinct agreement ID, add that agreement's `baseRentCents`, `depositCents`, `chargedCents`, `paidCents`, `outstandingCents`, `overdueCents`, and `depositHeldCents` once, grouped by the agreement's currency; treat null amounts as zero. This also deduplicates existing direct multi-space agreements. Every page of the same filtered query, including an empty page past the end, returns the same totals. Return `{}` when no agreement matches.
7. Show these totals below the existing Rent Roll table under the heading **Total for filtered results**, one row per currency. Never add different currencies together. Keep all amounts as integer cents.
8. Update `tenantPartiesForSpace`, `tenantNamesForSpace`, and `directLease` in `src/modules/atlas/rollups.ts` to use the same in-force direct and continued agreements. Deduplicate tenant parties by party ID and keep only `occupant` and `co_tenant` roles. A continued lease on a parent successor must be treated as a leased parent, consistent with a direct parent lease.

### 2.3 Space-filtered ledger reports and lists

Ledger queries represent financial history, unlike the active Rent Roll. A successor with recorded continuity shows the continued agreement's history, including records posted before the split and records posted afterward, subject to the request's existing date filters. Termination does not erase posted history: once continuity has begun, that successor retains the agreement's historical financial records after termination. A later successor created without continuity for that agreement does not inherit it.

1. Preserve every existing direct match.
2. In `lineMatchesAssetSpace` (`src/modules/ledger/reports.ts`), the recorded space remains `l.space_id`, falling back to `e.space_id`. For a requested space filter `S`, a journal line also matches when all of the following hold:
   - the journal entry has an `agreement_id`;
   - `S` has a valid continued link to that agreement under §2.1 at the report cutoff;
   - the recorded space is null, or the recorded space itself is linked to the same agreement, either directly in `agreement_spaces` or through a continuity record for that agreement.

   This covers charges (which are recorded on the original space), payments, credits, deposits, and reversals. A line explicitly recorded on an unrelated space is not pulled in solely through its agreement.
3. The report cutoff is `asOf` for trial balance and aging, otherwise `to` when present, otherwise the current UTC date. If the cutoff is before the successor's continuity started, do not include inherited records. Existing date filters still apply to each record's own date. A range that starts before the split and ends on or after it includes the agreement's earlier records within that range.
4. Apply this through the shared `loadLines` path to profit and loss, NOI, cash flow, trial balance, and general ledger.
5. Extend the same continuity matching to:
   - receivables aging in `src/modules/ledger/statements.ts` (`agingReport`, using its `asOf` and `charges.space_id` as the recorded space);
   - charge listing in `src/modules/ledger/charges.ts`, for the requested space and its existing descendants;
   - journal entry listing in `src/modules/ledger/journal.ts` (`listEntries`): include an entry if its entry-level space or any of its lines matches a continued agreement under the rules above.

   Charge and journal listing use the current UTC date for continuity; journal listing also respects its `to` cutoff when earlier.
6. Use a boolean predicate, `EXISTS`, or a distinct union so each underlying journal line, journal entry, or charge appears at most once in one result. Counts, pagination, running balances, and totals must use the same deduplicated set. Do not collapse the separate debit and credit lines of a balanced journal entry.
7. Two sibling successors each display the full shared agreement history in their own filtered view. These per-space views overlap and must not be added together. Unfiltered, holding-entity, portfolio, and asset-level reports use the original stored records and remain unchanged.
8. Filtering by a retired predecessor continues to return records exactly matching that predecessor, plus any records it had itself inherited through continuity. Do not add sibling or successor-only records to it.
9. Standalone expenses and journal lines with no agreement remain visible only on their originally recorded space. Preserve existing asset-only and unfiltered matching.

### 2.4 Space and Asset dossiers

1. `spaceSummary` examines the requested space and its existing descendants. Collect direct agreements as today and add agreements continued into any of those spaces under §2.1, using the current UTC date.
2. An in-force continued agreement goes into `agreements.current` and can become `currentAgreement`. If that continued agreement later ends or is terminated, show it only in `agreements.historical` on the successors where it had continued, and retain its historical financials there, as the dossier already does for direct historical agreements. Do not newly inherit drafts. Existing direct agreement classification stays unchanged.
3. Deduplicate each dossier by agreement ID before loading and adding money. If the agreement applies to the requested space itself, use that space as the covered space so `inSpace` is null; otherwise `inSpace` names one descendant, chosen deterministically by space code and then ID. Keep `relatedSpaceIds` as the existing space-plus-descendants hierarchy.
4. Space dossier financials use the existing `agreementReceivable` once per distinct agreement and currency: charges, collections, and outstanding amounts, with income and NOI derived as today. Each sibling dossier shows the full shared agreement, not a fraction.
5. `assetSummary` unions direct asset agreements with agreements continued into spaces of that asset, deduplicated by agreement ID. Its `monthlyRentByCurrency`, tenants, outstanding balances, and charges, collections, outstanding, income, and NOI each count each applicable agreement once. Expenses stay counted once per expense record.
6. For agreements classified as current, change the Asset dossier's `spaces` list to the spaces effectively covered today: direct spaces whose effective interval contains today, plus continuity successors whose effective interval contains today and whose continuity has begun. Deduplicate and order by space code. Historical agreements keep their originally recorded spaces. Stored `agreement_spaces` and footprints remain unchanged.
7. Use the same effective covered spaces for current agreements in the Party dossier summary (`partySummary`), deduplicating `currentSpaces`, so the tenant's current spaces are consistent. Leave party balances unchanged.
8. Preserve existing ledger-view permissions: users without `ledger_view` must not receive restricted dossier financials.

## 3. Technical Contract

| File | Change |
| --- | --- |
| `src/modules/atlas/lineage.ts` | Shared read-only continuity resolution |
| `src/modules/rent-roll/service.ts` | Resolve continued agreements, party filter, and deduplicated totals |
| `src/modules/atlas/rollups.ts` | Continued tenant names and leased-parent behavior |
| `src/modules/ledger/reports.ts`, `statements.ts`, `charges.ts`, `journal.ts` | Read-only space-filter matching |
| `src/modules/dossiers/summaries.ts` | Space, Asset, and Party covered-space and financial resolution |
| `web/src/features/rent-roll/RentRollPanel.tsx` | Shared-agreement label and totals |
| `openapi/openapi.yaml`, `web/src/api/schema.d.ts`, `README.md` | Document additive fields and continuity semantics; regenerate typed client |
| `tests/unit/`, `tests/e2e/`, `tests/README.md` | Permanent tests and catalog |

If the audit finds another Rent Roll or space-level financial read query that loses continued agreements, fix that read query in the same PR and identify it in the PR description.

**Files that must stay unchanged:** `DESIGN.md`, `src/db/migrations/`, split/merge write services, seed data, and CI workflows. Do not touch untracked local files.

- **Interfaces:** Additive response fields only; existing request parameters and error behavior remain. The SPA continues to use only the typed REST client.
- **Dependencies:** None.
- **Compatibility:** Works on databases created before this change. Use portable SQL compatible with SQLite and PostgreSQL.

## 4. Acceptance Criteria

- **AC-1 [unit]:** `STE-100`, with active `AGR-0001`, base rent `100000` cents, a deposit, posted charges, and a partial payment, appears in Rent Roll before the split. After splitting into `STE-A` and `STE-B` with `continue`, both children are occupied and each returns `AGR-0001` with the same parties, dates, currency, base rent, contractual deposit, charged, paid, outstanding, overdue, and deposit-held values as the original row.
- **AC-2 [unit]:** Merging occupied successors with `continue` returns one merged Rent Roll row with the same agreement and amounts. Merging a directly leased space with a vacant space also carries the agreement forward. A sequence of split, merge, split again, and merge again, across advancing test-clock dates and in a separate same-day fixture, keeps exactly the current successors linked to the agreement. A non-exclusive merge of distinct agreements lists all of them in the merged Space dossier and counts each once in Rent Roll totals.
- **AC-3 [unit]:** Rent Roll `totalsByCurrency` and Space/Asset dossier totals count each agreement's applicable rent, deposits, charges, payments, and outstanding amounts once, including with page size 1, with filters, and with a multi-space agreement of which only some spaces were split. Agreements in different currencies and holding entities remain separate. Each successor row still displays the full agreement amounts.
- **AC-4 [unit]:** Filtering Rent Roll by the tenant or another party on the agreement finds the successor spaces after split and after merge, and excludes unrelated spaces. A user without access to the holding entity sees neither those rows nor their amounts in totals, ledger reports, or dossiers. A user without ledger-view permission does not receive restricted dossier financials.
- **AC-5 [unit]:** For an as-of date before the split or merge, Rent Roll shows the original spaces and agreement and no later successors; on the operation date it shows the successors. Terminated, settled, expired, and draft agreements do not appear as active Rent Roll agreements or as inherited current agreements on successor dossiers. Successors created without continuity, and unrelated spaces, inherit nothing. Directly leased spaces and their existing hierarchy behavior remain unchanged.
- **AC-6 [unit]:** Atlas and dossier tenant rollups show each continued tenant once after split and merge, including a parent containing continued successors, and remove that tenant after termination. Non-tenant parties are not shown as tenants.
- **AC-7 [unit]:** Space-filtered profit and loss, NOI, cash flow, trial balance, general ledger, aging, charge list, and journal list return the continued agreement's applicable charges and payments on each successor after split and merge, each source record once. Cutoffs before the successor began do not return inherited records. Reverse entries retain their existing signs. Unrelated spaces, successors without continuity, and standalone expenses follow §2.3. Unfiltered and asset-level reports are unchanged by the split.
- **AC-8 [unit]:** Both split children's Space dossiers, the merged Space dossier, and a parent containing those successors list each continued agreement once with full financial values. The Asset dossier lists the current successor spaces for current agreements and keeps totals unchanged. After termination, previously continued financial history remains only as historical data on those successors. The Party dossier's current spaces show the current successors.
- **AC-9 [unit]:** Snapshot `agreement_spaces`, agreement footprints, continuity records, charges, journal entries, and journal lines after performing splits and merges. Reading all affected APIs changes none of them, and the fix works against records stored before the change without a migration. Original agreement and ledger references still point to the original space.
- **AC-10 [e2e]:** `@Test` adds a Playwright test that creates a synthetic agreement or uses isolated seeded data, posts a charge and a partial payment, splits the leased space through the UI with **Continue**, and verifies both children in Rent Roll with the same agreement and tenant, plus the shared-agreement label and deduplicated totals. Both Space dossiers show the agreement and the same charged, collected, and outstanding amounts. Continue the test by merging the children through the UI with **Continue** and verifying the merged space in Rent Roll with unchanged totals.
- **AC-11 [e2e]:** `@Test` adds a Playwright regression that merges a directly leased space with an adjacent vacant space through the UI with **Continue**, verifies the merged space and its agreement in Rent Roll, and verifies the merged Space dossier and a space-filtered ledger report through the UI or API. After terminating the agreement in that isolated fixture, Rent Roll no longer shows it.
- **AC-12 [unit]:** OpenAPI documents the additive Rent Roll fields and the changed space-filter semantics, the generated client is current, and existing API requests continue to succeed.
- **AC-13 [ci]:** All GitHub Actions checks are green on the final PR head and on `main` after merge, including `build-and-test` (build, unit tests, Playwright E2E) and `secret-and-pii-check`.
- **AC-14 [ci]:** Every authored commit uses author and committer `tzpca <370948749+tzpca@users.noreply.github.com>` (GitHub squash merges may use `noreply@github.com` as committer). No secrets or personal information are introduced; tests use synthetic data only.
- **AC-15 [manual-only: independent review and QA sign-off]:** `@Code Planner` reviews the PR and independent `@Test` reports QA PASS on the final PR head, listing anything not exercised as "Not checked".

## 5. Test Ownership & Release Gate

- **Unit tests:** `@Code` writes permanent tests in `tests/unit/rent-roll-lineage-continuity.test.ts` (and updates other unit tests only as needed). Use actual synthetic charges, payments, and deposits.
- **E2E tests:** `@Test` writes permanent cross-feature tests in `tests/e2e/rent-roll-lineage-continuity.spec.ts`, using isolated synthetic data so existing tests are not disrupted by mutating shared fixtures.
- **Catalog:** Both owners update `tests/README.md` in the same PR for every test they add or change.
- **Commands:** `npm run build`, `npm test`, `npm run test:e2e`.
- **Guardrails:** Preserve D-015 history and D-014 append-only ledger data, D-002 integer money, and D-012 entity scoping.
- **Release gate:** Merge only after CI passes, `@Code Planner` review, and independent QA PASS from `@Test`. Delete this spec on merge.
- **Approval:** None beyond the merge gate; production deployment still requires Owner approval through the Project Manager.
- **Retry cap:** 3 fix cycles, then escalate to `@Code Planner`.
- **Sequence:** Pause after this PR merges and wait for Owner confirmation before starting the next fix (#20).

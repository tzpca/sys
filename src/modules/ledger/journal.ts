import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { accountByCode, ensureBook, requireBook, systemAccount } from "./books.js";
import { assertIsoDate } from "./dates.js";
import { postJournalEntry, loadEntry, validatePosting, type JournalLineInput } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { utcToday } from "../atlas/dates.js";
import { inheritedRecordMatchesSpace } from "../atlas/lineage.js";
import { addCents } from "../../money.js";

export interface EntryFilters {
  holdingEntityId?: string;
  portfolioId?: string;
  assetId?: string;
  spaceId?: string;
  partyId?: string;
  agreementId?: string;
  from?: string;
  to?: string;
  sourceType?: string;
  accountId?: string;
}

export async function listEntries(db: DbAdapter, actor: AuthUser, page: PageQuery, filters: EntryFilters) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "e.holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("e.holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.portfolioId) {
    clauses.push("e.holding_entity_id IN (SELECT id FROM holding_entities WHERE portfolio_id = ?)");
    params.push(filters.portfolioId);
  }
  if (filters.assetId) {
    clauses.push("(e.asset_id = ? OR EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.asset_id = ?))");
    params.push(filters.assetId, filters.assetId);
  }
  if (filters.spaceId) {
    clauses.push(`(
      e.space_id = ? OR EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.space_id = ?)
      OR e.agreement_id IS NOT NULL
    )`);
    params.push(filters.spaceId, filters.spaceId);
  }
  if (filters.partyId) {
    clauses.push("e.party_id = ?");
    params.push(filters.partyId);
  }
  if (filters.agreementId) {
    clauses.push("e.agreement_id = ?");
    params.push(filters.agreementId);
  }
  if (filters.from) {
    clauses.push("e.posting_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push("e.posting_date <= ?");
    params.push(filters.to);
  }
  if (filters.sourceType) {
    clauses.push("e.source_type = ?");
    params.push(filters.sourceType);
  }
  if (filters.accountId) {
    clauses.push("EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.account_id = ?)");
    params.push(filters.accountId);
  }
  const where = clauses.join(" AND ");
  const candidates = await db.all<{
    id: string;
    space_id: string | null;
    agreement_id: string | null;
  }>(
    `SELECT e.id, e.space_id, e.agreement_id FROM journal_entries e WHERE ${where} ORDER BY e.posting_date, e.entry_number`,
    params,
  );
  const matchedIds: string[] = [];
  const seen = new Set<string>();
  const cutoff = filters.to && filters.to < utcToday() ? filters.to : utcToday();
  for (const row of candidates) {
    if (seen.has(row.id)) continue;
    if (filters.spaceId) {
      const lines = await db.all<{ space_id: string | null; agreement_id: string | null }>(
        "SELECT space_id, agreement_id FROM journal_lines WHERE entry_id = ?",
        [row.id],
      );
      const recordedSpaces = [row.space_id, ...lines.map((line) => line.space_id)];
      const direct = recordedSpaces.some((spaceId) => spaceId === filters.spaceId);
      let inherited = false;
      if (!direct) {
        const agreementId = row.agreement_id ?? lines.find((line) => line.agreement_id)?.agreement_id ?? null;
        if (await inheritedRecordMatchesSpace(db, filters.spaceId, agreementId, row.space_id, cutoff)) {
          inherited = true;
        } else {
          for (const line of lines) {
            if (
              await inheritedRecordMatchesSpace(
                db,
                filters.spaceId,
                line.agreement_id ?? agreementId,
                line.space_id ?? row.space_id,
                cutoff,
              )
            ) {
              inherited = true;
              break;
            }
          }
        }
      }
      if (!direct && !inherited) continue;
    }
    seen.add(row.id);
    matchedIds.push(row.id);
  }
  const pageIds = matchedIds.slice(page.offset, page.offset + page.limit);
  const items = [];
  for (const id of pageIds) {
    items.push(await loadEntry(db, id));
  }
  return pageResult(items, matchedIds.length, page);
}

export async function getEntry(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const entry = await loadEntry(db, id);
  assertEntityVisible(actor, entry.holdingEntityId);
  const { documentsForTarget } = await import("../vault/documents.js");
  const summary = await documentsForTarget(db, actor, "journal_entry", id);
  return { ...entry, documents: summary.documents, pendingTriageCount: summary.pendingTriageCount };
}

export async function previewManual(
  db: DbAdapter,
  actor: AuthUser,
  input: { holdingEntityId: string; postingDate: string; memo?: string; currency?: string; lines: JournalLineInput[] },
) {
  requireLedgerCapability(actor.role, "full_posting");
  assertEntityVisible(actor, input.holdingEntityId);
  const book = await requireBook(db, input.holdingEntityId);
  await validatePosting(db, book, { ...input, sourceType: "manual" });
  return { balanced: true, currency: book.currency, lines: input.lines };
}

export async function postManual(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    postingDate: string;
    memo?: string;
    reference?: string;
    currency?: string;
    partyId?: string;
    agreementId?: string;
    assetId?: string;
    spaceId?: string;
    lines: JournalLineInput[];
  },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "full_posting");
  assertEntityVisible(actor, input.holdingEntityId);
  await ensureBook(db, actor, input.holdingEntityId, input.currency, correlationId);
  return postJournalEntry(
    db,
    actor,
    { ...input, sourceType: "manual", idempotencyRecordId },
    correlationId,
  );
}

export async function reverseEntry(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { reason: string; postingDate?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "full_posting");
  if (!input.reason?.trim()) throw badRequest("A reversal reason is required");
  const original = await getEntry(db, actor, id);
  if (original.sourceType === "reversal") {
    throw conflict("A reversal cannot itself be reversed", "already_reversed");
  }
  const existing = await db.get("SELECT id FROM journal_entries WHERE reverses_entry_id = ?", [id]);
  if (existing) throw conflict("Entry is already reversed", "already_reversed");
  const postingDate = input.postingDate ?? original.postingDate;
  const reversal = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: original.holdingEntityId,
      postingDate,
      memo: `Reversal of ${original.entryNumber}`,
      sourceType: "reversal",
      reference: original.reference,
      partyId: original.partyId,
      agreementId: original.agreementId,
      agreementVersionId: original.agreementVersionId,
      assetId: original.assetId,
      spaceId: original.spaceId,
      sourceDocumentType: original.sourceDocumentType,
      sourceDocumentId: original.sourceDocumentId,
      reversesEntryId: original.id,
      correctionReason: input.reason,
      idempotencyRecordId,
      lines: original.lines.map((line) => ({
        accountId: String(line.accountId),
        debitCents: Number(line.creditCents),
        creditCents: Number(line.debitCents),
        memo: (line.memo as string | null) ?? null,
        partyId: (line.partyId as string | null) ?? null,
        agreementId: (line.agreementId as string | null) ?? null,
        assetId: (line.assetId as string | null) ?? null,
        spaceId: (line.spaceId as string | null) ?? null,
      })),
    },
    correlationId,
  );
  await db.run(
    "UPDATE payment_allocations SET reversed_by_entry_id = ? WHERE journal_entry_id = ? AND reversed_by_entry_id IS NULL",
    [reversal.id, original.id],
  );
  const applied = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payment_allocations
     WHERE reversed_by_entry_id IS NULL AND charge_id IN (SELECT id FROM charges WHERE journal_entry_id = ?)`,
    [original.id],
  );
  const appliedCents = Number(applied?.n ?? 0);
  await db.run(
    `UPDATE payment_allocations SET reversed_by_entry_id = ?
     WHERE reversed_by_entry_id IS NULL AND charge_id IN (SELECT id FROM charges WHERE journal_entry_id = ?)`,
    [reversal.id, original.id],
  );
  if (original.sourceType === "charge" && appliedCents > 0) {
    const book = await requireBook(db, original.holdingEntityId);
    const ar = await systemAccount(db, book.id, "accounts_receivable");
    const credits = await systemAccount(db, book.id, "unapplied_credits");
    await postJournalEntry(
      db,
      actor,
      {
        holdingEntityId: original.holdingEntityId,
        postingDate,
        memo: `Reclassify applied receipts after reversing ${original.entryNumber}`,
        sourceType: "adjustment",
        partyId: original.partyId,
        agreementId: original.agreementId,
        agreementVersionId: original.agreementVersionId,
        assetId: original.assetId,
        spaceId: original.spaceId,
        adjustsEntryId: reversal.id,
        correctionReason: input.reason,
        idempotencyRecordId,
        lines: [
          { accountId: String(ar.id), debitCents: appliedCents, creditCents: 0 },
          { accountId: String(credits.id), debitCents: 0, creditCents: appliedCents },
        ],
      },
      correlationId,
    );
  }
  return reversal;
}

export async function adjustEntry(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { reason: string; postingDate: string; memo?: string; lines: JournalLineInput[] },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "full_posting");
  if (!input.reason?.trim()) throw badRequest("An adjustment reason is required");
  const original = await getEntry(db, actor, id);
  return postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: original.holdingEntityId,
      postingDate: assertIsoDate(input.postingDate, "postingDate"),
      memo: input.memo ?? `Adjustment of ${original.entryNumber}`,
      sourceType: "adjustment",
      partyId: original.partyId,
      agreementId: original.agreementId,
      assetId: original.assetId,
      spaceId: original.spaceId,
      adjustsEntryId: original.id,
      correctionReason: input.reason,
      idempotencyRecordId,
      lines: input.lines,
    },
    correlationId,
  );
}

export async function previewOpeningBalances(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    asOfDate: string;
    currency?: string;
    balances: Array<{ accountId?: string; code?: string; debitCents?: number; creditCents?: number }>;
  },
) {
  requireLedgerCapability(actor.role, "full_posting");
  assertEntityVisible(actor, input.holdingEntityId);
  const built = await buildOpeningLines(db, input, false);
  return { asOfDate: input.asOfDate, lines: built.lines, currency: built.currency };
}

async function buildOpeningLines(
  db: DbAdapter,
  input: {
    holdingEntityId: string;
    asOfDate: string;
    currency?: string;
    balances: Array<{ accountId?: string; code?: string; debitCents?: number; creditCents?: number }>;
  },
  createIfMissing: boolean,
  actor?: AuthUser,
  correlationId?: string,
) {
  const book = createIfMissing && actor && correlationId
    ? await ensureBook(db, actor, input.holdingEntityId, input.currency, correlationId, input.asOfDate)
    : await requireBook(db, input.holdingEntityId);
  const lines: JournalLineInput[] = [];
  let debit = 0;
  let credit = 0;
  for (const balance of input.balances) {
    const account = balance.accountId
      ? await db.get<Record<string, unknown>>("SELECT * FROM ledger_accounts WHERE id = ?", [balance.accountId])
      : await accountByCode(db, book.id, String(balance.code));
    if (!account) throw badRequest("Unknown account");
    const debitCents = Number(balance.debitCents ?? 0);
    const creditCents = Number(balance.creditCents ?? 0);
    if (debitCents === 0 && creditCents === 0) continue;
    lines.push({ accountId: String(account.id), debitCents, creditCents });
    debit = addCents(debit, debitCents);
    credit = addCents(credit, creditCents);
  }
  const equity = await systemAccount(db, book.id, "opening_balance_equity");
  if (debit > credit) {
    lines.push({ accountId: String(equity.id), debitCents: 0, creditCents: debit - credit });
  } else if (credit > debit) {
    lines.push({ accountId: String(equity.id), debitCents: credit - debit, creditCents: 0 });
  }
  if (lines.length < 2) throw badRequest("Opening balances need at least one account amount");
  return { book, lines, currency: book.currency };
}

export async function postOpeningBalances(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    asOfDate: string;
    currency?: string;
    balances: Array<{ accountId?: string; code?: string; debitCents?: number; creditCents?: number }>;
  },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "full_posting");
  assertEntityVisible(actor, input.holdingEntityId);
  const built = await buildOpeningLines(db, input, true, actor, correlationId);
  return postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: input.holdingEntityId,
      postingDate: input.asOfDate,
      memo: "Opening balances",
      sourceType: "opening_balance",
      currency: built.currency,
      idempotencyRecordId,
      lines: built.lines,
    },
    correlationId,
  );
}

export { notFound };

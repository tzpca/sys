import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { getBankAccount } from "./banking.js";
import { daysBetween } from "./dates.js";
import { postJournalEntry } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { ensureBook } from "./books.js";
import { assertSignedCents, sumCents } from "./money-parse.js";
import { addCents, subCents } from "../../money.js";

async function loadLine(db: DbAdapter, actor: AuthUser, id: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM bank_statement_lines WHERE id = ?", [id]);
  if (!row) throw notFound();
  await getBankAccount(db, actor, String(row.bank_account_id));
  return row;
}

function signedJournalAmount(line: Record<string, unknown>): number {
  return subCents(Number(line.debit_cents), Number(line.credit_cents));
}

export async function listUnmatchedJournalLines(db: DbAdapter, actor: AuthUser, bankAccountId: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const bank = await getBankAccount(db, actor, bankAccountId);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT l.*, e.posting_date, e.entry_number FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = ? AND e.holding_entity_id = ?
       AND l.id NOT IN (SELECT journal_line_id FROM reconciliation_matches WHERE unmatched_at IS NULL)
     ORDER BY e.posting_date, e.entry_number`,
    [bank.ledgerAccountId, bank.holdingEntityId],
  );
  return {
    items: rows.map((line) => ({
      journalLineId: line.id,
      entryId: line.entry_id,
      entryNumber: line.entry_number,
      postingDate: line.posting_date,
      amountCents: signedJournalAmount(line),
    })),
  };
}

export async function suggestionsForLine(db: DbAdapter, actor: AuthUser, statementLineId: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const line = await loadLine(db, actor, statementLineId);
  const bank = await getBankAccount(db, actor, String(line.bank_account_id));
  const candidates = await db.all<Record<string, unknown>>(
    `SELECT l.*, e.posting_date, e.reference, e.entry_number, e.id AS entry_id
     FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = ? AND e.holding_entity_id = ?
       AND l.id NOT IN (SELECT journal_line_id FROM reconciliation_matches WHERE unmatched_at IS NULL)`,
    [bank.ledgerAccountId, bank.holdingEntityId],
  );
  const amount = Number(line.amount_cents);
  const items = candidates
    .filter((candidate) => signedJournalAmount(candidate) === amount)
    .filter((candidate) => Math.abs(daysBetween(String(candidate.posting_date), String(line.posted_date))) <= 5)
    .map((candidate) => ({
      journalLineId: candidate.id,
      entryId: candidate.entry_id,
      entryNumber: candidate.entry_number,
      postingDate: candidate.posting_date,
      amountCents: signedJournalAmount(candidate),
      reference: candidate.reference,
      rank: candidate.reference && line.reference && candidate.reference === line.reference ? 0 : 1,
    }))
    .sort((a, b) => a.rank - b.rank);
  return { statementLineId, items };
}

export async function confirmMatch(
  db: DbAdapter,
  actor: AuthUser,
  input: { statementLineIds: string[]; journalLineIds: string[]; reconciliationId?: string },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  if (input.statementLineIds.length === 0 || input.journalLineIds.length === 0) {
    throw badRequest("Match requires statement lines and journal lines");
  }
  let statementTotal = 0;
  let journalTotal = 0;
  const statementLines = [];
  for (const id of input.statementLineIds) {
    const line = await loadLine(db, actor, id);
    if (line.status !== "unmatched") throw conflict("Statement line is already matched");
    statementTotal = addCents(statementTotal, Number(line.amount_cents));
    statementLines.push(line);
  }
  const journalLines = [];
  const bankAccountIds = new Set(statementLines.map((line) => String(line.bank_account_id)));
  if (bankAccountIds.size !== 1) throw badRequest("Match lines must belong to one bank account");
  const bankForMatch = await getBankAccount(db, actor, String(statementLines[0].bank_account_id));
  for (const id of input.journalLineIds) {
    const line = await db.get<Record<string, unknown>>("SELECT * FROM journal_lines WHERE id = ?", [id]);
    if (!line) throw notFound("Journal line not found");
    if (String(line.account_id) !== String(bankForMatch.ledgerAccountId)) {
      throw badRequest("Journal line is not on this bank account's ledger account");
    }
    const entry = await db.get<{ holding_entity_id: string }>(
      "SELECT holding_entity_id FROM journal_entries WHERE id = ?",
      [line.entry_id],
    );
    if (!entry || entry.holding_entity_id !== String(bankForMatch.holdingEntityId)) {
      throw badRequest("Journal line belongs to another holding entity");
    }
    const taken = await db.get(
      "SELECT id FROM reconciliation_matches WHERE journal_line_id = ? AND unmatched_at IS NULL",
      [id],
    );
    if (taken) throw conflict("Journal line is already matched");
    journalTotal = addCents(journalTotal, signedJournalAmount(line));
    journalLines.push(line);
  }
  if (statementTotal !== journalTotal) {
    throw conflict("Matched amounts must be equal in total");
  }
  const matchIds = [];
  for (const statement of statementLines) {
    for (const journal of journalLines) {
      const matchId = newId();
      await db.run(
        `INSERT INTO reconciliation_matches (
          id, reconciliation_id, statement_line_id, journal_line_id, matched_by, matched_at, unmatched_at, unmatch_reason
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [matchId, input.reconciliationId ?? null, statement.id, journal.id, actor.id, nowIso()],
      );
      await db.run(
        `INSERT INTO reconciliation_match_events (id, match_id, event_type, actor_user_id, reason, occurred_at)
         VALUES (?, ?, 'matched', ?, NULL, ?)`,
        [newId(), matchId, actor.id, nowIso()],
      );
      matchIds.push(matchId);
    }
    await db.run("UPDATE bank_statement_lines SET status = 'matched' WHERE id = ?", [statement.id]);
  }
  const bank = await getBankAccount(db, actor, String(statementLines[0].bank_account_id));
  await writeAudit(db, {
    actor,
    action: "ledger.match.confirm",
    targetType: "bank_account",
    targetId: String(bank.id),
    holdingEntityId: String(bank.holdingEntityId),
    category: "financial",
    after: { matchIds },
    correlationId,
  });
  return { matchIds };
}

export async function unmatch(
  db: DbAdapter,
  actor: AuthUser,
  matchId: string,
  reason: string,
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  if (!reason.trim()) throw badRequest("Unmatch reason is required");
  const match = await db.get<Record<string, unknown>>("SELECT * FROM reconciliation_matches WHERE id = ?", [matchId]);
  if (!match || match.unmatched_at) throw notFound();
  if (match.reconciliation_id) {
    const recon = await db.get<Record<string, unknown>>("SELECT * FROM reconciliations WHERE id = ?", [match.reconciliation_id]);
    if (recon?.status === "completed") {
      throw conflict("Completed reconciliations must be reopened before unmatching");
    }
  }
  await db.run(
    "UPDATE reconciliation_matches SET unmatched_at = ?, unmatch_reason = ? WHERE id = ?",
    [nowIso(), reason, matchId],
  );
  await db.run(
    `INSERT INTO reconciliation_match_events (id, match_id, event_type, actor_user_id, reason, occurred_at)
     VALUES (?, ?, 'unmatched', ?, ?, ?)`,
    [newId(), matchId, actor.id, reason, nowIso()],
  );
  const remaining = await db.get(
    "SELECT id FROM reconciliation_matches WHERE statement_line_id = ? AND unmatched_at IS NULL",
    [match.statement_line_id],
  );
  if (!remaining) {
    await db.run("UPDATE bank_statement_lines SET status = 'unmatched' WHERE id = ?", [match.statement_line_id]);
  }
  const statement = await db.get<{ bank_account_id: string }>(
    "SELECT bank_account_id FROM bank_statement_lines WHERE id = ?",
    [match.statement_line_id],
  );
  const bank = statement ? await getBankAccount(db, actor, statement.bank_account_id) : null;
  await writeAudit(db, {
    actor,
    action: "ledger.match.unmatch",
    targetType: "reconciliation_match",
    targetId: matchId,
    holdingEntityId: bank ? String(bank.holdingEntityId) : null,
    category: "financial",
    after: { reason },
    correlationId,
  });
  return { id: matchId, unmatched: true };
}

export async function createEntryFromLine(
  db: DbAdapter,
  actor: AuthUser,
  statementLineId: string,
  input: { counterAccountId: string; partyId?: string; assetId?: string; spaceId?: string; memo?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  const line = await loadLine(db, actor, statementLineId);
  if (line.status !== "unmatched") throw conflict("Statement line is already matched");
  const bank = await getBankAccount(db, actor, String(line.bank_account_id));
  await ensureBook(db, actor, String(bank.holdingEntityId), undefined, correlationId);
  const amount = Number(line.amount_cents);
  const bankDebit = amount > 0 ? amount : 0;
  const bankCredit = amount < 0 ? -amount : 0;
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: String(bank.holdingEntityId),
      postingDate: String(line.posted_date),
      memo: input.memo ?? String(line.description),
      sourceType: "bank_created",
      reference: (line.reference as string | null) ?? null,
      partyId: input.partyId ?? null,
      assetId: input.assetId ?? null,
      spaceId: input.spaceId ?? null,
      sourceDocumentType: "bank_statement_line",
      sourceDocumentId: statementLineId,
      idempotencyRecordId,
      lines: [
        { accountId: String(bank.ledgerAccountId), debitCents: bankDebit, creditCents: bankCredit },
        { accountId: input.counterAccountId, debitCents: bankCredit, creditCents: bankDebit },
      ],
    },
    correlationId,
  );
  const journalLine = await db.get<{ id: string }>(
    "SELECT id FROM journal_lines WHERE entry_id = ? AND account_id = ?",
    [entry.id, bank.ledgerAccountId],
  );
  await confirmMatch(
    db,
    actor,
    { statementLineIds: [statementLineId], journalLineIds: [String(journalLine?.id)] },
    correlationId,
  );
  return entry;
}

function mapRecon(row: Record<string, unknown>) {
  return {
    id: row.id,
    bankAccountId: row.bank_account_id,
    statementStart: row.statement_start,
    statementEnd: row.statement_end,
    openingBalanceCents: Number(row.opening_balance_cents),
    closingBalanceCents: Number(row.closing_balance_cents),
    status: row.status,
    completedBy: row.completed_by,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}

export async function listReconciliations(db: DbAdapter, actor: AuthUser, page: PageQuery, bankAccountId?: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "b.holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (bankAccountId) {
    clauses.push("r.bank_account_id = ?");
    params.push(bankAccountId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM reconciliations r JOIN bank_accounts b ON b.id = r.bank_account_id WHERE ${where}`,
    params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT r.* FROM reconciliations r JOIN bank_accounts b ON b.id = r.bank_account_id
     WHERE ${where} ORDER BY r.statement_end DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapRecon), Number(total?.n ?? 0), page);
}

export async function createReconciliation(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    bankAccountId: string;
    statementStart: string;
    statementEnd: string;
    openingBalanceCents: number;
    closingBalanceCents: number;
  },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  assertSignedCents(input.openingBalanceCents, "openingBalanceCents");
  assertSignedCents(input.closingBalanceCents, "closingBalanceCents");
  const bank = await getBankAccount(db, actor, input.bankAccountId);
  const id = newId();
  await db.run(
    `INSERT INTO reconciliations (
      id, bank_account_id, statement_start, statement_end, opening_balance_cents, closing_balance_cents,
      status, completed_by, completed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?)`,
    [id, input.bankAccountId, input.statementStart, input.statementEnd, input.openingBalanceCents, input.closingBalanceCents, nowIso()],
  );
  await writeAudit(db, {
    actor,
    action: "ledger.reconciliation.create",
    targetType: "reconciliation",
    targetId: id,
    holdingEntityId: String(bank.holdingEntityId),
    category: "financial",
    after: input,
    correlationId,
  });
  return getReconciliation(db, actor, id);
}

export async function getReconciliation(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM reconciliations WHERE id = ?", [id]);
  if (!row) throw notFound();
  const bank = await getBankAccount(db, actor, String(row.bank_account_id));
  const cleared = await db.all<Record<string, unknown>>(
    `SELECT DISTINCT s.* FROM bank_statement_lines s
     JOIN reconciliation_matches m ON m.statement_line_id = s.id AND m.unmatched_at IS NULL
     WHERE s.bank_account_id = ? AND s.posted_date >= ? AND s.posted_date <= ?`,
    [row.bank_account_id, row.statement_start, row.statement_end],
  );
  const clearedSum = sumCents(cleared.map((line) => Number(line.amount_cents)));
  const difference = subCents(Number(row.closing_balance_cents), addCents(Number(row.opening_balance_cents), clearedSum));
  const book = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(l.debit_cents - l.credit_cents), 0) AS n
     FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = ? AND e.posting_date <= ?`,
    [bank.ledgerAccountId, row.statement_end],
  );
  const outstanding = await db.all<Record<string, unknown>>(
    `SELECT l.*, e.posting_date, e.entry_number FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = ? AND e.posting_date <= ?
       AND l.id NOT IN (SELECT journal_line_id FROM reconciliation_matches WHERE unmatched_at IS NULL)`,
    [bank.ledgerAccountId, row.statement_end],
  );
  const outstandingNet = outstanding.reduce((sum, line) => addCents(sum, signedJournalAmount(line)), 0);
  return {
    ...mapRecon(row),
    holdingEntityId: bank.holdingEntityId,
    clearedLines: cleared.map((line) => ({ id: line.id, amountCents: Number(line.amount_cents), postedDate: line.posted_date })),
    outstandingItems: outstanding.map((line) => ({
      journalLineId: line.id,
      entryNumber: line.entry_number,
      postingDate: line.posting_date,
      amountCents: signedJournalAmount(line),
    })),
    differenceCents: difference,
    bookBalanceCents: Number(book?.n ?? 0),
    outstandingNetCents: outstandingNet,
    bookMinusOutstandingCents: subCents(Number(book?.n ?? 0), outstandingNet),
  };
}

export async function completeReconciliation(db: DbAdapter, actor: AuthUser, id: string, correlationId: string) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  const recon = await getReconciliation(db, actor, id);
  if (recon.status !== "open") throw conflict("Reconciliation is already completed");
  if (recon.differenceCents !== 0) {
    throw conflict("The difference must be zero before this reconciliation can be completed.", "reconciliation_unbalanced");
  }
  const previous = await db.get<Record<string, unknown>>(
    `SELECT * FROM reconciliations WHERE bank_account_id = ? AND status = 'completed' AND statement_end < ? ORDER BY statement_end DESC LIMIT 1`,
    [recon.bankAccountId, recon.statementStart],
  );
  if (previous && Number(previous.closing_balance_cents) !== recon.openingBalanceCents) {
    throw conflict("Statement opening must equal the previous completed reconciliation closing balance");
  }
  await db.run(
    "UPDATE reconciliations SET status = 'completed', completed_by = ?, completed_at = ? WHERE id = ?",
    [actor.id, nowIso(), id],
  );
  await db.run(
    `UPDATE reconciliation_matches SET reconciliation_id = ?
     WHERE reconciliation_id IS NULL AND unmatched_at IS NULL
       AND statement_line_id IN (SELECT id FROM bank_statement_lines WHERE bank_account_id = ?)`,
    [id, recon.bankAccountId],
  );
  await writeAudit(db, {
    actor,
    action: "ledger.reconciliation.complete",
    targetType: "reconciliation",
    targetId: id,
    holdingEntityId: String(recon.holdingEntityId),
    category: "financial",
    after: { status: "completed" },
    correlationId,
  });
  return getReconciliation(db, actor, id);
}

export async function reopenReconciliation(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  reason: string,
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "reopen_period");
  if (!reason.trim()) throw badRequest("A reopen reason is required");
  const recon = await getReconciliation(db, actor, id);
  if (recon.status !== "completed") throw conflict("Reconciliation is not completed");
  await db.run("UPDATE reconciliations SET status = 'open', completed_by = NULL, completed_at = NULL WHERE id = ?", [id]);
  await writeAudit(db, {
    actor,
    action: "ledger.reconciliation.reopen",
    targetType: "reconciliation",
    targetId: id,
    holdingEntityId: String(recon.holdingEntityId),
    category: "financial",
    after: { status: "open", reason },
    correlationId,
  });
  return getReconciliation(db, actor, id);
}

export { assertEntityVisible };

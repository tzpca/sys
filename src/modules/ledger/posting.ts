import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { apiError, badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import type { AuthUser } from "../auth/types.js";
import { writeAudit } from "../audit/service.js";
import { requireBook, type LedgerBook } from "./books.js";
import { assertIsoDate } from "./dates.js";
import { currencyMismatch } from "./money-parse.js";
import { addCents } from "../../money.js";
import type { SourceType } from "./defaults.js";

export interface JournalLineInput {
  accountId: string;
  debitCents: number;
  creditCents: number;
  memo?: string | null;
  partyId?: string | null;
  agreementId?: string | null;
  assetId?: string | null;
  spaceId?: string | null;
}

export interface PostJournalInput {
  holdingEntityId: string;
  postingDate: string;
  memo?: string | null;
  sourceType: SourceType;
  reference?: string | null;
  currency?: string;
  partyId?: string | null;
  agreementId?: string | null;
  agreementVersionId?: string | null;
  assetId?: string | null;
  spaceId?: string | null;
  sourceDocumentType?: string | null;
  sourceDocumentId?: string | null;
  reversesEntryId?: string | null;
  adjustsEntryId?: string | null;
  correctionReason?: string | null;
  idempotencyRecordId?: string | null;
  lines: JournalLineInput[];
}

export interface PostedEntry {
  id: string;
  bookId: string;
  holdingEntityId: string;
  entryNumber: string;
  postingDate: string;
  periodId: string;
  memo: string | null;
  sourceType: string;
  reference: string | null;
  currency: string;
  partyId: string | null;
  agreementId: string | null;
  agreementVersionId: string | null;
  assetId: string | null;
  spaceId: string | null;
  sourceDocumentType: string | null;
  sourceDocumentId: string | null;
  reversesEntryId: string | null;
  adjustsEntryId: string | null;
  correctionReason: string | null;
  createdBy: string;
  createdAt: string;
  correlationId: string;
  lines: Array<Record<string, unknown>>;
}

function asIntAmount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw apiError(400, "unbalanced_entry", `${field} must be a non-negative integer`);
  }
  return value;
}

async function assertLinkEntity(
  db: DbAdapter,
  holdingEntityId: string,
  kind: "party" | "agreement" | "asset" | "space",
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  if (kind === "party") {
    const role = await db.get(
      `SELECT id FROM party_roles WHERE party_id = ? AND (holding_entity_id = ? OR holding_entity_id IS NULL)
       UNION
       SELECT ap.party_id FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
       WHERE ap.party_id = ? AND a.holding_entity_id = ?`,
      [id, holdingEntityId, id, holdingEntityId],
    );
    const party = await db.get("SELECT id FROM parties WHERE id = ?", [id]);
    if (!party) throw badRequest("Unknown party");
    if (!role) throw conflict("Party is not linked to this holding entity", "cross_entity");
    return;
  }
  if (kind === "agreement") {
    const row = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM agreements WHERE id = ?", [id]);
    if (!row) throw badRequest("Unknown agreement");
    if (row.holding_entity_id !== holdingEntityId) throw conflict("Agreement belongs to another holding entity", "cross_entity");
    return;
  }
  if (kind === "asset") {
    const row = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [id]);
    if (!row) throw badRequest("Unknown asset");
    if (row.holding_entity_id !== holdingEntityId) throw conflict("Asset belongs to another holding entity", "cross_entity");
    return;
  }
  const row = await db.get<{ holding_entity_id: string }>(
    "SELECT a.holding_entity_id FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?",
    [id],
  );
  if (!row) throw badRequest("Unknown space");
  if (row.holding_entity_id !== holdingEntityId) throw conflict("Space belongs to another holding entity", "cross_entity");
}

async function resolvePeriod(db: DbAdapter, holdingEntityId: string, postingDate: string) {
  const covering = await db.get<Record<string, unknown>>(
    `SELECT * FROM accounting_periods
     WHERE holding_entity_id = ? AND start_date <= ? AND end_date >= ?
     ORDER BY start_date LIMIT 1`,
    [holdingEntityId, postingDate, postingDate],
  );
  if (!covering) {
    throw conflict("No accounting period covers this date", "no_open_period");
  }
  if (covering.status !== "open") {
    throw conflict(
      "This date is in a closed period. Choose an open period or ask an Owner / Admin to reopen it.",
      "period_closed",
    );
  }
  return covering;
}

async function nextEntryNumber(db: DbAdapter, bookId: string): Promise<string> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries WHERE book_id = ?", [bookId]);
  return `JE-${String(Number(row?.n ?? 0) + 1).padStart(6, "0")}`;
}

export function previewLines(lines: JournalLineInput[]) {
  return lines.map((line, index) => ({
    lineNumber: index + 1,
    accountId: line.accountId,
    debitCents: line.debitCents,
    creditCents: line.creditCents,
    memo: line.memo ?? null,
  }));
}

export async function validatePosting(db: DbAdapter, book: LedgerBook, input: PostJournalInput): Promise<void> {
  const postingDate = assertIsoDate(input.postingDate, "postingDate");
  if (input.currency && input.currency !== book.currency) {
    currencyMismatch();
  }
  if (input.reference && input.reference.length > 64) {
    throw badRequest("reference must be at most 64 characters");
  }
  if (!Array.isArray(input.lines) || input.lines.length < 2) {
    throw apiError(400, "unbalanced_entry", "A journal entry needs at least two lines");
  }
  let debit = 0;
  let credit = 0;
  for (const line of input.lines) {
    const debitCents = asIntAmount(line.debitCents, "debitCents");
    const creditCents = asIntAmount(line.creditCents, "creditCents");
    if ((debitCents > 0 && creditCents > 0) || (debitCents === 0 && creditCents === 0)) {
      throw apiError(400, "unbalanced_entry", "Each line must have exactly one of debit or credit");
    }
    debit = addCents(debit, debitCents);
    credit = addCents(credit, creditCents);
    const account = await db.get<Record<string, unknown>>("SELECT * FROM ledger_accounts WHERE id = ?", [line.accountId]);
    if (!account) throw badRequest("Unknown account");
    if (account.book_id !== book.id) {
      throw conflict("Account belongs to another ledger book", "cross_entity");
    }
    if (!asBool(account.is_active)) {
      throw conflict("Account is inactive", "account_inactive");
    }
    await assertLinkEntity(db, book.holdingEntityId, "party", line.partyId);
    await assertLinkEntity(db, book.holdingEntityId, "agreement", line.agreementId);
    await assertLinkEntity(db, book.holdingEntityId, "asset", line.assetId);
    await assertLinkEntity(db, book.holdingEntityId, "space", line.spaceId);
  }
  if (debit !== credit || debit === 0) {
    throw apiError(400, "unbalanced_entry", "Debits must equal credits");
  }
  await assertLinkEntity(db, book.holdingEntityId, "party", input.partyId);
  await assertLinkEntity(db, book.holdingEntityId, "agreement", input.agreementId);
  await assertLinkEntity(db, book.holdingEntityId, "asset", input.assetId);
  await assertLinkEntity(db, book.holdingEntityId, "space", input.spaceId);
  await resolvePeriod(db, book.holdingEntityId, postingDate);
}

export async function postJournalEntry(
  db: DbAdapter,
  actor: AuthUser,
  input: PostJournalInput,
  correlationId: string,
): Promise<PostedEntry> {
  const book = await requireBook(db, input.holdingEntityId);
  await validatePosting(db, book, input);
  const period = await resolvePeriod(db, book.holdingEntityId, input.postingDate);
  const id = newId();
  const createdAt = nowIso();
  const entryNumber = await nextEntryNumber(db, book.id);
  await db.run(
    `INSERT INTO journal_entries (
      id, book_id, holding_entity_id, entry_number, posting_date, period_id, memo, source_type, reference,
      currency, party_id, agreement_id, agreement_version_id, asset_id, space_id, source_document_type,
      source_document_id, reverses_entry_id, adjusts_entry_id, correction_reason, idempotency_record_id,
      created_by, created_at, correlation_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, book.id, book.holdingEntityId, entryNumber, input.postingDate, period.id, input.memo ?? null,
      input.sourceType, input.reference ?? null, book.currency, input.partyId ?? null, input.agreementId ?? null,
      input.agreementVersionId ?? null, input.assetId ?? null, input.spaceId ?? null, input.sourceDocumentType ?? null,
      input.sourceDocumentId ?? null, input.reversesEntryId ?? null, input.adjustsEntryId ?? null,
      input.correctionReason ?? null, input.idempotencyRecordId ?? null, actor.id, createdAt, correlationId,
    ],
  );
  let lineNumber = 1;
  for (const line of input.lines) {
    await db.run(
      `INSERT INTO journal_lines (
        id, entry_id, account_id, line_number, debit_cents, credit_cents, memo, party_id, agreement_id, asset_id, space_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(), id, line.accountId, lineNumber, line.debitCents, line.creditCents, line.memo ?? null,
        line.partyId ?? input.partyId ?? null, line.agreementId ?? input.agreementId ?? null,
        line.assetId ?? input.assetId ?? null, line.spaceId ?? input.spaceId ?? null,
      ],
    );
    lineNumber += 1;
  }
  await writeAudit(db, {
    actor,
    action: `ledger.entry.${input.sourceType}`,
    targetType: "journal_entry",
    targetId: id,
    holdingEntityId: book.holdingEntityId,
    category: "financial",
    after: { entryNumber, sourceType: input.sourceType, postingDate: input.postingDate, agreementId: input.agreementId ?? null },
    correlationId,
  });
  return loadEntry(db, id);
}

export async function loadEntry(db: DbAdapter, id: string): Promise<PostedEntry> {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM journal_entries WHERE id = ?", [id]);
  if (!row) throw notFound("Journal entry not found");
  const lines = await db.all<Record<string, unknown>>(
    `SELECT l.*, a.code AS account_code, a.name AS account_name
     FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
     WHERE l.entry_id = ? ORDER BY l.line_number`,
    [id],
  );
  return {
    id: String(row.id),
    bookId: String(row.book_id),
    holdingEntityId: String(row.holding_entity_id),
    entryNumber: String(row.entry_number),
    postingDate: String(row.posting_date),
    periodId: String(row.period_id),
    memo: (row.memo as string | null) ?? null,
    sourceType: String(row.source_type),
    reference: (row.reference as string | null) ?? null,
    currency: String(row.currency),
    partyId: (row.party_id as string | null) ?? null,
    agreementId: (row.agreement_id as string | null) ?? null,
    agreementVersionId: (row.agreement_version_id as string | null) ?? null,
    assetId: (row.asset_id as string | null) ?? null,
    spaceId: (row.space_id as string | null) ?? null,
    sourceDocumentType: (row.source_document_type as string | null) ?? null,
    sourceDocumentId: (row.source_document_id as string | null) ?? null,
    reversesEntryId: (row.reverses_entry_id as string | null) ?? null,
    adjustsEntryId: (row.adjusts_entry_id as string | null) ?? null,
    correctionReason: (row.correction_reason as string | null) ?? null,
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    correlationId: String(row.correlation_id),
    lines: lines.map((line) => ({
      id: line.id,
      accountId: line.account_id,
      accountCode: line.account_code,
      accountName: line.account_name,
      lineNumber: Number(line.line_number),
      debitCents: Number(line.debit_cents),
      creditCents: Number(line.credit_cents),
      memo: line.memo,
      partyId: line.party_id,
      agreementId: line.agreement_id,
      assetId: line.asset_id,
      spaceId: line.space_id,
    })),
  };
}

import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { requireActiveAccount } from "./accounts.js";
import { ensureBook, requireBook, systemAccount } from "./books.js";
import { PAYMENT_METHODS } from "./defaults.js";
import { assertIsoDate } from "./dates.js";
import { assertPositiveCents } from "./money-parse.js";
import { addCents, subCents } from "../../money.js";
import { postJournalEntry } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { entryIsReversed } from "./reversals.js";

export interface ExpenseInput {
  holdingEntityId: string;
  vendorPartyId?: string;
  assetId?: string;
  spaceId?: string;
  accountId: string;
  amountCents: number;
  expenseDate: string;
  dueDate?: string;
  reference?: string;
  paidNow: boolean;
  cashAccountId?: string;
  currency?: string;
  sourceDocumentType?: string | null;
  sourceDocumentId?: string | null;
}

export async function billOpenAmount(db: DbAdapter, expenseId: string): Promise<number> {
  const expense = await db.get<{ amount_cents: number; payment_status: string; journal_entry_id: string }>(
    "SELECT amount_cents, payment_status, journal_entry_id FROM expenses WHERE id = ?",
    [expenseId],
  );
  if (!expense) throw notFound();
  if (await entryIsReversed(db, expense.journal_entry_id)) return 0;
  if (expense.payment_status === "paid") return 0;
  const payments = await db.all<{ amount_cents: number; journal_entry_id: string }>(
    "SELECT amount_cents, journal_entry_id FROM bill_payments WHERE expense_id = ?",
    [expenseId],
  );
  let paid = 0;
  for (const payment of payments) {
    if (await entryIsReversed(db, payment.journal_entry_id)) continue;
    paid = addCents(paid, Number(payment.amount_cents));
  }
  return subCents(Number(expense.amount_cents), paid);
}

export async function previewExpense(db: DbAdapter, actor: AuthUser, input: ExpenseInput) {
  requireLedgerCapability(actor.role, "record_expenses");
  assertEntityVisible(actor, input.holdingEntityId);
  assertPositiveCents(input.amountCents, "amountCents");
  return {
    amountCents: input.amountCents,
    paidNow: input.paidNow,
    lines: input.paidNow
      ? [
          { accountId: input.accountId, debitCents: input.amountCents, creditCents: 0 },
          { accountCode: "1000", debitCents: 0, creditCents: input.amountCents },
        ]
      : [
          { accountId: input.accountId, debitCents: input.amountCents, creditCents: 0 },
          { accountCode: "2000", debitCents: 0, creditCents: input.amountCents },
        ],
  };
}

export async function postExpense(
  db: DbAdapter,
  actor: AuthUser,
  input: ExpenseInput,
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "record_expenses");
  assertEntityVisible(actor, input.holdingEntityId);
  assertPositiveCents(input.amountCents, "amountCents");
  const expenseDate = assertIsoDate(input.expenseDate, "expenseDate");
  const book = await ensureBook(db, actor, input.holdingEntityId, input.currency, correlationId);
  const expenseAccount = await requireActiveAccount(db, book.id, input.accountId);
  if (expenseAccount.type !== "expense") throw badRequest("Expense account must be an expense account");
  const creditAccount = input.paidNow
    ? input.cashAccountId
      ? await requireActiveAccount(db, book.id, input.cashAccountId)
      : await systemAccount(db, book.id, "cash_operating")
    : await systemAccount(db, book.id, "accounts_payable");
  if (input.paidNow && creditAccount.classification !== "cash") {
    throw badRequest("Paid expenses must credit a cash account");
  }
  if (!input.paidNow && !input.dueDate) throw badRequest("Unpaid bills require a due date");
  const expenseId = newId();
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: input.holdingEntityId,
      postingDate: expenseDate,
      memo: "Expense",
      sourceType: "expense",
      reference: input.reference ?? null,
      currency: book.currency,
      partyId: input.vendorPartyId ?? null,
      assetId: input.assetId ?? null,
      spaceId: input.spaceId ?? null,
      sourceDocumentType: input.sourceDocumentType ?? "expense",
      sourceDocumentId: input.sourceDocumentId ?? expenseId,
      idempotencyRecordId,
      lines: [
        { accountId: String(expenseAccount.id), debitCents: input.amountCents, creditCents: 0 },
        { accountId: String(creditAccount.id), debitCents: 0, creditCents: input.amountCents },
      ],
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO expenses (
      id, holding_entity_id, vendor_party_id, asset_id, space_id, account_id, amount_cents, currency,
      expense_date, due_date, reference, payment_status, journal_entry_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      expenseId, input.holdingEntityId, input.vendorPartyId ?? null, input.assetId ?? null, input.spaceId ?? null,
      input.accountId, input.amountCents, book.currency, expenseDate, input.dueDate ?? null, input.reference ?? null,
      input.paidNow ? "paid" : "unpaid", entry.id, nowIso(),
    ],
  );
  return getExpense(db, actor, expenseId);
}

export async function previewBillPayment(
  db: DbAdapter,
  actor: AuthUser,
  expenseId: string,
  amountCents: number,
) {
  requireLedgerCapability(actor.role, "record_expenses");
  const expense = await getExpense(db, actor, expenseId);
  return {
    expenseId,
    amountCents,
    openCents: expense.openCents,
    lines: [
      { accountCode: "2000", debitCents: amountCents, creditCents: 0 },
      { accountCode: "1000", debitCents: 0, creditCents: amountCents },
    ],
  };
}

export async function payBill(
  db: DbAdapter,
  actor: AuthUser,
  expenseId: string,
  input: { amountCents: number; paymentDate: string; cashAccountId?: string; method: string; reference?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "record_expenses");
  const expense = await getExpense(db, actor, expenseId);
  if (expense.paymentStatus === "paid" && expense.openCents === 0 && expense.originalStatus === "paid") {
    throw conflict("Bill is already paid");
  }
  assertPositiveCents(input.amountCents, "amountCents");
  const open = await billOpenAmount(db, expenseId);
  if (input.amountCents > open) throw conflict("Payment exceeds the open bill balance", "allocation_exceeded");
  if (!PAYMENT_METHODS.includes(input.method as (typeof PAYMENT_METHODS)[number])) {
    throw badRequest("Invalid payment method");
  }
  const book = await requireBook(db, String(expense.holdingEntityId));
  const cash = input.cashAccountId
    ? await requireActiveAccount(db, book.id, input.cashAccountId)
    : await systemAccount(db, book.id, "cash_operating");
  const ap = await systemAccount(db, book.id, "accounts_payable");
  const paymentId = newId();
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: String(expense.holdingEntityId),
      postingDate: assertIsoDate(input.paymentDate, "paymentDate"),
      memo: "Bill payment",
      sourceType: "bill_payment",
      reference: input.reference ?? null,
      partyId: (expense.vendorPartyId as string | null) ?? null,
      assetId: (expense.assetId as string | null) ?? null,
      spaceId: (expense.spaceId as string | null) ?? null,
      sourceDocumentType: "bill_payment",
      sourceDocumentId: paymentId,
      idempotencyRecordId,
      lines: [
        { accountId: String(ap.id), debitCents: input.amountCents, creditCents: 0 },
        { accountId: String(cash.id), debitCents: 0, creditCents: input.amountCents },
      ],
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO bill_payments (id, expense_id, amount_cents, payment_date, cash_account_id, method, reference, journal_entry_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [paymentId, expenseId, input.amountCents, input.paymentDate, cash.id, input.method, input.reference ?? null, entry.id, nowIso()],
  );
  return getExpense(db, actor, expenseId);
}

async function mapExpense(db: DbAdapter, row: Record<string, unknown>, openCents: number) {
  const reversed = await entryIsReversed(db, String(row.journal_entry_id));
  const unpaid = row.payment_status === "unpaid";
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    vendorPartyId: row.vendor_party_id,
    assetId: row.asset_id,
    spaceId: row.space_id,
    accountId: row.account_id,
    amountCents: Number(row.amount_cents),
    openCents,
    currency: row.currency,
    expenseDate: row.expense_date,
    dueDate: row.due_date,
    reference: row.reference,
    paymentStatus: reversed ? "voided" : unpaid && openCents === 0 ? "paid" : unpaid && openCents > 0 ? "unpaid" : row.payment_status,
    originalStatus: row.payment_status,
    journalEntryId: row.journal_entry_id,
    createdAt: row.created_at,
  };
}

export async function listExpenses(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: { holdingEntityId?: string; assetId?: string; spaceId?: string },
) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.assetId) {
    clauses.push("asset_id = ?");
    params.push(filters.assetId);
  }
  if (filters.spaceId) {
    clauses.push("space_id = ?");
    params.push(filters.spaceId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM expenses WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM expenses WHERE ${where} ORDER BY expense_date DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) {
    items.push(await mapExpense(db, row, await billOpenAmount(db, String(row.id))));
  }
  return pageResult(items, Number(total?.n ?? 0), page);
}

export async function getExpense(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM expenses WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  const mapped = await mapExpense(db, row, await billOpenAmount(db, id));
  const { documentsForTarget } = await import("../vault/documents.js");
  const summary = await documentsForTarget(db, actor, "expense", id);
  return { ...mapped, documents: summary.documents, pendingTriageCount: summary.pendingTriageCount };
}

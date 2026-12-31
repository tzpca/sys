import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { ensureBook, requireBook, systemAccount } from "./books.js";
import { chargeOpenAmount } from "./charges.js";
import { PAYMENT_METHODS } from "./defaults.js";
import { assertIsoDate } from "./dates.js";
import { assertPositiveCents, sumCents } from "./money-parse.js";
import { addCents, subCents } from "../../money.js";
import { postJournalEntry } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { requireActiveAccount } from "./accounts.js";
import { entryIsReversed } from "./reversals.js";

export interface AllocationInput {
  chargeId: string;
  amountCents: number;
}

export interface PaymentInput {
  partyId: string;
  agreementId: string;
  amountCents: number;
  paymentDate: string;
  method: string;
  reference?: string;
  cashAccountId?: string;
  allocations?: AllocationInput[];
  currency?: string;
  sourceDocumentType?: string | null;
  sourceDocumentId?: string | null;
}

async function agreementEntity(db: DbAdapter, agreementId: string) {
  const row = await db.get<{ holding_entity_id: string; id: string }>(
    "SELECT id, holding_entity_id FROM agreements WHERE id = ?",
    [agreementId],
  );
  if (!row) throw notFound("Agreement not found");
  return row;
}

async function defaultCash(db: DbAdapter, bookId: string, cashAccountId?: string) {
  if (cashAccountId) {
    const account = await requireActiveAccount(db, bookId, cashAccountId);
    if (account.classification !== "cash") throw badRequest("Payment account must be a cash account");
    return account;
  }
  return systemAccount(db, bookId, "cash_operating");
}

export async function paymentUnallocated(db: DbAdapter, paymentId: string): Promise<number> {
  const payment = await db.get<{ amount_cents: number; journal_entry_id: string }>(
    "SELECT amount_cents, journal_entry_id FROM payments WHERE id = ?",
    [paymentId],
  );
  if (!payment) throw notFound();
  if (await entryIsReversed(db, payment.journal_entry_id)) return 0;
  const allocated = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payment_allocations
     WHERE source_type = 'payment' AND source_id = ? AND reversed_by_entry_id IS NULL`,
    [paymentId],
  );
  return subCents(Number(payment.amount_cents), Number(allocated?.n ?? 0));
}

export async function unappliedCredit(db: DbAdapter, agreementId: string): Promise<number> {
  const payments = await db.all<{ id: string; amount_cents: number; journal_entry_id: string }>(
    "SELECT id, amount_cents, journal_entry_id FROM payments WHERE agreement_id = ?",
    [agreementId],
  );
  let leftover = 0;
  for (const payment of payments) {
    if (await entryIsReversed(db, payment.journal_entry_id)) continue;
    leftover = addCents(leftover, await paymentUnallocated(db, payment.id));
  }
  const events = await db.all<{ amount_cents: number; journal_entry_id: string }>(
    "SELECT amount_cents, journal_entry_id FROM credit_events WHERE agreement_id = ?",
    [agreementId],
  );
  let used = 0;
  for (const event of events) {
    if (await entryIsReversed(db, event.journal_entry_id)) continue;
    used = addCents(used, Number(event.amount_cents));
  }
  const restoredRows = await db.all<{ amount_cents: number; journal_entry_id: string | null }>(
    `SELECT a.amount_cents, a.journal_entry_id
     FROM payment_allocations a
     JOIN charges c ON c.id = a.charge_id
     WHERE c.agreement_id = ? AND a.reversed_by_entry_id IS NOT NULL AND a.source_type IN ('credit', 'deposit')`,
    [agreementId],
  );
  let restored = 0;
  for (const row of restoredRows) {
    if (row.journal_entry_id && (await entryIsReversed(db, row.journal_entry_id))) continue;
    restored = addCents(restored, Number(row.amount_cents));
  }
  return addCents(subCents(leftover, used), restored);
}

function validatedAllocationTotal(allocations: AllocationInput[]): number {
  for (const allocation of allocations) {
    assertPositiveCents(allocation.amountCents, "allocation amountCents");
  }
  return sumCents(allocations.map((item) => item.amountCents));
}

async function applyAllocations(
  db: DbAdapter,
  holdingEntityId: string,
  agreementId: string,
  sourceType: "payment" | "credit" | "deposit",
  sourceId: string,
  allocations: AllocationInput[],
  journalEntryId: string | null,
  maxAmount: number,
) {
  let total = 0;
  for (const allocation of allocations) {
    assertPositiveCents(allocation.amountCents, "allocation amountCents");
    const charge = await db.get<{ agreement_id: string; holding_entity_id: string }>(
      "SELECT agreement_id, holding_entity_id FROM charges WHERE id = ?",
      [allocation.chargeId],
    );
    if (!charge || charge.holding_entity_id !== holdingEntityId) throw badRequest("Unknown charge");
    if (charge.agreement_id !== agreementId) throw badRequest("Charge belongs to another agreement");
    const open = await chargeOpenAmount(db, allocation.chargeId);
    if (allocation.amountCents > open) {
      throw conflict("Allocation exceeds the charge open amount", "allocation_exceeded");
    }
    total = addCents(total, allocation.amountCents);
    await db.run(
      `INSERT INTO payment_allocations (
        id, holding_entity_id, source_type, source_id, charge_id, amount_cents, journal_entry_id, reversed_by_entry_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      [newId(), holdingEntityId, sourceType, sourceId, allocation.chargeId, allocation.amountCents, journalEntryId, nowIso()],
    );
  }
  if (total > maxAmount) {
    throw conflict("Allocation exceeds the available amount", "allocation_exceeded");
  }
  return total;
}

export async function previewPayment(db: DbAdapter, actor: AuthUser, input: PaymentInput) {
  requireLedgerCapability(actor.role, "log_payments");
  const agreement = await agreementEntity(db, input.agreementId);
  assertEntityVisible(actor, agreement.holding_entity_id);
  assertPositiveCents(input.amountCents, "amountCents");
  const allocations = input.allocations ?? [];
  const allocated = validatedAllocationTotal(allocations);
  if (allocated > input.amountCents) throw conflict("Allocation exceeds the payment amount", "allocation_exceeded");
  const unappliedCents = subCents(input.amountCents, allocated);
  return {
    amountCents: input.amountCents,
    allocatedCents: allocated,
    unappliedCents,
    lines: [
      { accountCode: "1000", debitCents: input.amountCents, creditCents: 0 },
      ...(allocated > 0 ? [{ accountCode: "1100", debitCents: 0, creditCents: allocated }] : []),
      ...(unappliedCents > 0
        ? [{ accountCode: "2200", debitCents: 0, creditCents: unappliedCents }]
        : []),
    ],
  };
}

export async function postPayment(
  db: DbAdapter,
  actor: AuthUser,
  input: PaymentInput,
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "log_payments");
  const agreement = await agreementEntity(db, input.agreementId);
  assertEntityVisible(actor, agreement.holding_entity_id);
  if (!PAYMENT_METHODS.includes(input.method as (typeof PAYMENT_METHODS)[number])) {
    throw badRequest("Invalid payment method");
  }
  assertPositiveCents(input.amountCents, "amountCents");
  const paymentDate = assertIsoDate(input.paymentDate, "paymentDate");
  const book = await ensureBook(db, actor, agreement.holding_entity_id, input.currency, correlationId);
  const cash = await defaultCash(db, book.id, input.cashAccountId);
  const ar = await systemAccount(db, book.id, "accounts_receivable");
  const credits = await systemAccount(db, book.id, "unapplied_credits");
  const allocations = input.allocations ?? [];
  const allocated = validatedAllocationTotal(allocations);
  if (allocated > input.amountCents) throw conflict("Allocation exceeds the payment amount", "allocation_exceeded");
  const paymentId = newId();
  const lines = [
    { accountId: String(cash.id), debitCents: input.amountCents, creditCents: 0 },
  ];
  if (allocated > 0) lines.push({ accountId: String(ar.id), debitCents: 0, creditCents: allocated });
  const unappliedCents = subCents(input.amountCents, allocated);
  if (unappliedCents > 0) {
    lines.push({ accountId: String(credits.id), debitCents: 0, creditCents: unappliedCents });
  }
  if (lines.length < 2) {
    lines.push({ accountId: String(credits.id), debitCents: 0, creditCents: input.amountCents });
  }
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: agreement.holding_entity_id,
      postingDate: paymentDate,
      memo: "Payment received",
      sourceType: "payment",
      reference: input.reference ?? null,
      currency: book.currency,
      partyId: input.partyId,
      agreementId: input.agreementId,
      sourceDocumentType: input.sourceDocumentType ?? "payment",
      sourceDocumentId: input.sourceDocumentId ?? paymentId,
      idempotencyRecordId,
      lines,
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO payments (
      id, holding_entity_id, party_id, agreement_id, amount_cents, currency, payment_date, method, reference,
      cash_account_id, journal_entry_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      paymentId, agreement.holding_entity_id, input.partyId, input.agreementId, input.amountCents, book.currency,
      paymentDate, input.method, input.reference ?? null, cash.id, entry.id, nowIso(),
    ],
  );
  await applyAllocations(db, agreement.holding_entity_id, input.agreementId, "payment", paymentId, allocations, entry.id, input.amountCents);
  return getPayment(db, actor, paymentId);
}

export async function allocatePayment(
  db: DbAdapter,
  actor: AuthUser,
  paymentId: string,
  allocations: AllocationInput[],
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "log_payments");
  const payment = await getPayment(db, actor, paymentId);
  const available = await paymentUnallocated(db, paymentId);
  const total = validatedAllocationTotal(allocations);
  if (total > available) throw conflict("Allocation exceeds the unallocated payment amount", "allocation_exceeded");
  const book = await requireBook(db, String(payment.holdingEntityId));
  const ar = await systemAccount(db, book.id, "accounts_receivable");
  const credits = await systemAccount(db, book.id, "unapplied_credits");
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: String(payment.holdingEntityId),
      postingDate: String(payment.paymentDate),
      memo: "Allocate unapplied payment",
      sourceType: "credit_allocation",
      partyId: String(payment.partyId),
      agreementId: String(payment.agreementId),
      sourceDocumentType: "payment",
      sourceDocumentId: paymentId,
      idempotencyRecordId,
      lines: [
        { accountId: String(credits.id), debitCents: total, creditCents: 0 },
        { accountId: String(ar.id), debitCents: 0, creditCents: total },
      ],
    },
    correlationId,
  );
  await applyAllocations(db, String(payment.holdingEntityId), String(payment.agreementId), "payment", paymentId, allocations, entry.id, available);
  return getPayment(db, actor, paymentId);
}

export async function allocateCredit(
  db: DbAdapter,
  actor: AuthUser,
  input: { agreementId: string; allocations: AllocationInput[]; postingDate: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "log_payments");
  const agreement = await agreementEntity(db, input.agreementId);
  assertEntityVisible(actor, agreement.holding_entity_id);
  const available = await unappliedCredit(db, input.agreementId);
  const total = validatedAllocationTotal(input.allocations);
  if (total > available) throw conflict("Allocation exceeds unapplied credits", "allocation_exceeded");
  const book = await requireBook(db, agreement.holding_entity_id);
  const ar = await systemAccount(db, book.id, "accounts_receivable");
  const credits = await systemAccount(db, book.id, "unapplied_credits");
  const eventId = newId();
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: agreement.holding_entity_id,
      postingDate: assertIsoDate(input.postingDate, "postingDate"),
      memo: "Allocate unapplied credit",
      sourceType: "credit_allocation",
      agreementId: input.agreementId,
      sourceDocumentType: "credit_event",
      sourceDocumentId: eventId,
      idempotencyRecordId,
      lines: [
        { accountId: String(credits.id), debitCents: total, creditCents: 0 },
        { accountId: String(ar.id), debitCents: 0, creditCents: total },
      ],
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO credit_events (id, holding_entity_id, agreement_id, event_type, amount_cents, journal_entry_id, created_at)
     VALUES (?, ?, ?, 'allocation', ?, ?, ?)`,
    [eventId, agreement.holding_entity_id, input.agreementId, total, entry.id, nowIso()],
  );
  await applyAllocations(db, agreement.holding_entity_id, input.agreementId, "credit", eventId, input.allocations, entry.id, total);
  return { id: eventId, amountCents: total, journalEntryId: entry.id };
}

export async function refundCredit(
  db: DbAdapter,
  actor: AuthUser,
  input: { agreementId: string; amountCents: number; postingDate: string; cashAccountId?: string; reference?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "refund_credits");
  const agreement = await agreementEntity(db, input.agreementId);
  assertEntityVisible(actor, agreement.holding_entity_id);
  assertPositiveCents(input.amountCents, "amountCents");
  const available = await unappliedCredit(db, input.agreementId);
  if (input.amountCents > available) throw conflict("Refund exceeds unapplied credits", "allocation_exceeded");
  const book = await requireBook(db, agreement.holding_entity_id);
  const cash = await defaultCash(db, book.id, input.cashAccountId);
  const credits = await systemAccount(db, book.id, "unapplied_credits");
  const eventId = newId();
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId: agreement.holding_entity_id,
      postingDate: assertIsoDate(input.postingDate, "postingDate"),
      memo: "Refund unapplied credit",
      sourceType: "credit_refund",
      reference: input.reference ?? null,
      agreementId: input.agreementId,
      sourceDocumentType: "credit_event",
      sourceDocumentId: eventId,
      idempotencyRecordId,
      lines: [
        { accountId: String(credits.id), debitCents: input.amountCents, creditCents: 0 },
        { accountId: String(cash.id), debitCents: 0, creditCents: input.amountCents },
      ],
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO credit_events (id, holding_entity_id, agreement_id, event_type, amount_cents, journal_entry_id, created_at)
     VALUES (?, ?, ?, 'refund', ?, ?, ?)`,
    [eventId, agreement.holding_entity_id, input.agreementId, input.amountCents, entry.id, nowIso()],
  );
  return { id: eventId, amountCents: input.amountCents, journalEntryId: entry.id };
}

function mapPayment(row: Record<string, unknown>, unallocatedCents: number) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    partyId: row.party_id,
    agreementId: row.agreement_id,
    amountCents: Number(row.amount_cents),
    unallocatedCents,
    currency: row.currency,
    paymentDate: row.payment_date,
    method: row.method,
    reference: row.reference,
    cashAccountId: row.cash_account_id,
    journalEntryId: row.journal_entry_id,
    createdAt: row.created_at,
  };
}

export async function listPayments(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: { holdingEntityId?: string; agreementId?: string; partyId?: string },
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
  if (filters.agreementId) {
    clauses.push("agreement_id = ?");
    params.push(filters.agreementId);
  }
  if (filters.partyId) {
    clauses.push("party_id = ?");
    params.push(filters.partyId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payments WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM payments WHERE ${where} ORDER BY payment_date, created_at LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) {
    items.push(mapPayment(row, await paymentUnallocated(db, String(row.id))));
  }
  return pageResult(items, Number(total?.n ?? 0), page);
}

export async function getPayment(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM payments WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  const allocations = await db.all<Record<string, unknown>>(
    "SELECT * FROM payment_allocations WHERE source_type = 'payment' AND source_id = ? ORDER BY created_at",
    [id],
  );
  const mapped = {
    ...mapPayment(row, await paymentUnallocated(db, id)),
    allocations: allocations.map((item) => ({
      id: item.id,
      chargeId: item.charge_id,
      amountCents: Number(item.amount_cents),
      reversedByEntryId: item.reversed_by_entry_id,
    })),
  };
  const { documentsForTarget } = await import("../vault/documents.js");
  const summary = await documentsForTarget(db, actor, "payment", id);
  return { ...mapped, documents: summary.documents, pendingTriageCount: summary.pendingTriageCount };
}

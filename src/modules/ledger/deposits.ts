import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { assertEntityVisible } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { requireActiveAccount } from "./accounts.js";
import { ensureBook, requireBook, systemAccount } from "./books.js";
import { chargeOpenAmount } from "./charges.js";
import { assertIsoDate } from "./dates.js";
import { assertPositiveCents } from "./money-parse.js";
import { postJournalEntry } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { depositHeld } from "./statements.js";

async function loadAgreement(db: DbAdapter, agreementId: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
  if (!row) throw notFound("Agreement not found");
  return row;
}

export async function depositSummary(db: DbAdapter, actor: AuthUser, agreementId: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const agreement = await loadAgreement(db, agreementId);
  assertEntityVisible(actor, String(agreement.holding_entity_id));
  const version = await db.get<Record<string, unknown>>(
    "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
    [agreementId, agreement.current_version_number],
  );
  const history = await db.all<Record<string, unknown>>(
    "SELECT * FROM deposit_events WHERE agreement_id = ? ORDER BY created_at",
    [agreementId],
  );
  return {
    agreementId,
    requiredCents: Number(version?.deposit_cents ?? 0),
    heldCents: await depositHeld(db, agreementId),
    currency: version?.currency ?? "CAD",
    history: history.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      amountCents: Number(row.amount_cents),
      reason: row.reason,
      settlementId: row.settlement_id,
      journalEntryId: row.journal_entry_id,
      createdAt: row.created_at,
    })),
  };
}

export async function receiveDeposit(
  db: DbAdapter,
  actor: AuthUser,
  input: { agreementId: string; amountCents: number; receiptDate: string; cashAccountId?: string; reference?: string; partyId?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "manage_deposits");
  const agreement = await loadAgreement(db, input.agreementId);
  const holdingEntityId = String(agreement.holding_entity_id);
  assertEntityVisible(actor, holdingEntityId);
  assertPositiveCents(input.amountCents, "amountCents");
  const book = await ensureBook(db, actor, holdingEntityId, undefined, correlationId);
  const cash = input.cashAccountId
    ? await requireActiveAccount(db, book.id, input.cashAccountId)
    : await systemAccount(db, book.id, "cash_operating");
  const liability = await systemAccount(db, book.id, "security_deposits_held");
  const occupant = input.partyId ?? (await db.get<{ party_id: string }>(
    "SELECT party_id FROM agreement_parties WHERE agreement_id = ? AND role = 'occupant' LIMIT 1",
    [input.agreementId],
  ))?.party_id;
  const eventId = newId();
  const entry = await postJournalEntry(
    db,
    actor,
    {
      holdingEntityId,
      postingDate: assertIsoDate(input.receiptDate, "receiptDate"),
      memo: "Security deposit received",
      sourceType: "deposit_receipt",
      reference: input.reference ?? null,
      partyId: occupant ?? null,
      agreementId: input.agreementId,
      sourceDocumentType: "deposit_event",
      sourceDocumentId: eventId,
      idempotencyRecordId,
      lines: [
        { accountId: String(cash.id), debitCents: input.amountCents, creditCents: 0 },
        { accountId: String(liability.id), debitCents: 0, creditCents: input.amountCents },
      ],
    },
    correlationId,
  );
  await db.run(
    `INSERT INTO deposit_events (
      id, holding_entity_id, agreement_id, party_id, event_type, amount_cents, reason, settlement_id, journal_entry_id, created_at
    ) VALUES (?, ?, ?, ?, 'receipt', ?, NULL, NULL, ?, ?)`,
    [eventId, holdingEntityId, input.agreementId, occupant ?? null, input.amountCents, entry.id, nowIso()],
  );
  return depositSummary(db, actor, input.agreementId);
}

export interface SettlementInput {
  agreementId: string;
  settlementDate: string;
  deductions?: Array<{ amountCents: number; reason: string }>;
  applications?: Array<{ chargeId: string; amountCents: number }>;
  refundCents?: number;
  cashAccountId?: string;
}

async function settlementTotals(input: SettlementInput) {
  const deductions = input.deductions ?? [];
  const applications = input.applications ?? [];
  for (const deduction of deductions) {
    assertPositiveCents(deduction.amountCents, "deduction amountCents");
    if (!deduction.reason?.trim()) throw badRequest("Each deduction requires a reason");
  }
  for (const application of applications) {
    assertPositiveCents(application.amountCents, "application amountCents");
  }
  const refundCents = input.refundCents ?? 0;
  if (refundCents < 0 || !Number.isInteger(refundCents)) throw badRequest("refundCents must be a non-negative integer");
  const total =
    deductions.reduce((sum, item) => sum + item.amountCents, 0) +
    applications.reduce((sum, item) => sum + item.amountCents, 0) +
    refundCents;
  return { deductions, applications, refundCents, total };
}

export async function previewSettlement(db: DbAdapter, actor: AuthUser, input: SettlementInput) {
  requireLedgerCapability(actor.role, "manage_deposits");
  const agreement = await loadAgreement(db, input.agreementId);
  assertEntityVisible(actor, String(agreement.holding_entity_id));
  const held = await depositHeld(db, input.agreementId);
  const totals = await settlementTotals(input);
  if (totals.total > held) throw conflict("Settlement exceeds the deposit held", "deposit_exceeded");
  const lines = [];
  if (totals.applications.length) {
    const applied = totals.applications.reduce((sum, item) => sum + item.amountCents, 0);
    lines.push({ accountCode: "2100", debitCents: applied, creditCents: 0 });
    lines.push({ accountCode: "1100", debitCents: 0, creditCents: applied });
  }
  if (totals.deductions.length) {
    const deducted = totals.deductions.reduce((sum, item) => sum + item.amountCents, 0);
    lines.push({ accountCode: "2100", debitCents: deducted, creditCents: 0 });
    lines.push({ accountCode: "7000", debitCents: 0, creditCents: deducted });
  }
  if (totals.refundCents > 0) {
    lines.push({ accountCode: "2100", debitCents: totals.refundCents, creditCents: 0 });
    lines.push({ accountCode: "1000", debitCents: 0, creditCents: totals.refundCents });
  }
  return { heldCents: held, remainingCents: held - totals.total, lines };
}

export async function postSettlement(
  db: DbAdapter,
  actor: AuthUser,
  input: SettlementInput,
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "manage_deposits");
  const preview = await previewSettlement(db, actor, input);
  const agreement = await loadAgreement(db, input.agreementId);
  const holdingEntityId = String(agreement.holding_entity_id);
  const book = await requireBook(db, holdingEntityId);
  const liability = await systemAccount(db, book.id, "security_deposits_held");
  const ar = await systemAccount(db, book.id, "accounts_receivable");
  const deductionsAccount = await systemAccount(db, book.id, "deposit_deductions");
  const cash = input.cashAccountId
    ? await requireActiveAccount(db, book.id, input.cashAccountId)
    : await systemAccount(db, book.id, "cash_operating");
  const date = assertIsoDate(input.settlementDate, "settlementDate");
  const settlementId = newId();
  await db.run(
    "INSERT INTO deposit_settlements (id, agreement_id, settlement_date, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
    [settlementId, input.agreementId, date, actor.id, nowIso()],
  );
  const totals = await settlementTotals(input);
  for (const application of totals.applications) {
    const charge = await db.get<{ agreement_id: string; holding_entity_id: string }>(
      "SELECT agreement_id, holding_entity_id FROM charges WHERE id = ?",
      [application.chargeId],
    );
    if (!charge || charge.agreement_id !== input.agreementId) {
      throw badRequest("Charge belongs to another agreement");
    }
    const open = await chargeOpenAmount(db, application.chargeId);
    if (application.amountCents > open) throw conflict("Application exceeds the charge open amount", "allocation_exceeded");
    const eventId = newId();
    const entry = await postJournalEntry(
      db,
      actor,
      {
        holdingEntityId,
        postingDate: date,
        memo: "Apply deposit to charges",
        sourceType: "deposit_application",
        agreementId: input.agreementId,
        sourceDocumentType: "deposit_event",
        sourceDocumentId: eventId,
        idempotencyRecordId,
        lines: [
          { accountId: String(liability.id), debitCents: application.amountCents, creditCents: 0 },
          { accountId: String(ar.id), debitCents: 0, creditCents: application.amountCents },
        ],
      },
      correlationId,
    );
    await db.run(
      `INSERT INTO deposit_events (
        id, holding_entity_id, agreement_id, party_id, event_type, amount_cents, reason, settlement_id, journal_entry_id, created_at
      ) VALUES (?, ?, ?, NULL, 'application', ?, NULL, ?, ?, ?)`,
      [eventId, holdingEntityId, input.agreementId, application.amountCents, settlementId, entry.id, nowIso()],
    );
    await db.run(
      `INSERT INTO payment_allocations (
        id, holding_entity_id, source_type, source_id, charge_id, amount_cents, journal_entry_id, reversed_by_entry_id, created_at
      ) VALUES (?, ?, 'deposit', ?, ?, ?, ?, NULL, ?)`,
      [newId(), holdingEntityId, eventId, application.chargeId, application.amountCents, entry.id, nowIso()],
    );
  }
  for (const deduction of totals.deductions) {
    const eventId = newId();
    const entry = await postJournalEntry(
      db,
      actor,
      {
        holdingEntityId,
        postingDate: date,
        memo: deduction.reason,
        sourceType: "deposit_deduction",
        agreementId: input.agreementId,
        sourceDocumentType: "deposit_event",
        sourceDocumentId: eventId,
        idempotencyRecordId,
        lines: [
          { accountId: String(liability.id), debitCents: deduction.amountCents, creditCents: 0 },
          { accountId: String(deductionsAccount.id), debitCents: 0, creditCents: deduction.amountCents },
        ],
      },
      correlationId,
    );
    await db.run(
      `INSERT INTO deposit_events (
        id, holding_entity_id, agreement_id, party_id, event_type, amount_cents, reason, settlement_id, journal_entry_id, created_at
      ) VALUES (?, ?, ?, NULL, 'deduction', ?, ?, ?, ?, ?)`,
      [eventId, holdingEntityId, input.agreementId, deduction.amountCents, deduction.reason, settlementId, entry.id, nowIso()],
    );
  }
  if (totals.refundCents > 0) {
    const eventId = newId();
    const entry = await postJournalEntry(
      db,
      actor,
      {
        holdingEntityId,
        postingDate: date,
        memo: "Deposit refund",
        sourceType: "deposit_refund",
        agreementId: input.agreementId,
        sourceDocumentType: "deposit_event",
        sourceDocumentId: eventId,
        idempotencyRecordId,
        lines: [
          { accountId: String(liability.id), debitCents: totals.refundCents, creditCents: 0 },
          { accountId: String(cash.id), debitCents: 0, creditCents: totals.refundCents },
        ],
      },
      correlationId,
    );
    await db.run(
      `INSERT INTO deposit_events (
        id, holding_entity_id, agreement_id, party_id, event_type, amount_cents, reason, settlement_id, journal_entry_id, created_at
      ) VALUES (?, ?, ?, NULL, 'refund', ?, NULL, ?, ?, ?)`,
      [eventId, holdingEntityId, input.agreementId, totals.refundCents, settlementId, entry.id, nowIso()],
    );
  }
  return { settlementId, ...preview, summary: await depositSummary(db, actor, input.agreementId) };
}

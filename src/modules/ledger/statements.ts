import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { chargeIsReversed, chargeOpenAmount } from "./charges.js";
import { daysBetween, todayIso } from "./dates.js";
import { unappliedCredit } from "./payments.js";
import { requireLedgerCapability } from "./rbac.js";
import { inheritedRecordMatchesSpace } from "../atlas/lineage.js";
import { addCents, subCents } from "../../money.js";

export async function agreementReceivable(db: DbAdapter, agreementId: string, asOf: string) {
  const charges = await db.all<Record<string, unknown>>(
    "SELECT * FROM charges WHERE agreement_id = ? AND charge_type != 'deposit_due' AND due_date <= ?",
    [agreementId, asOf],
  );
  let chargedCents = 0;
  let outstandingCents = 0;
  let overdueCents = 0;
  for (const charge of charges) {
    if (await chargeIsReversed(db, String(charge.id))) continue;
    chargedCents = addCents(chargedCents, Number(charge.amount_cents));
    const open = await chargeOpenAmount(db, String(charge.id));
    outstandingCents = addCents(outstandingCents, Math.max(0, open));
    if (String(charge.due_date) < asOf) {
      overdueCents = addCents(overdueCents, Math.max(0, open));
    }
  }
  const paid = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(a.amount_cents), 0) AS n FROM payment_allocations a
     JOIN charges c ON c.id = a.charge_id
     WHERE c.agreement_id = ? AND a.reversed_by_entry_id IS NULL`,
    [agreementId],
  );
  const deposit = await depositHeld(db, agreementId);
  return {
    chargedCents,
    paidCents: Number(paid?.n ?? 0),
    outstandingCents,
    overdueCents,
    depositHeldCents: deposit,
    unappliedCreditCents: await unappliedCredit(db, agreementId),
  };
}

export async function depositHeld(db: DbAdapter, agreementId: string): Promise<number> {
  const row = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(l.credit_cents - l.debit_cents), 0) AS n
     FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id
     JOIN ledger_accounts a ON a.id = l.account_id
     WHERE a.system_key = 'security_deposits_held' AND (e.agreement_id = ? OR l.agreement_id = ?)`,
    [agreementId, agreementId],
  );
  return Number(row?.n ?? 0);
}

export async function tenantStatement(
  db: DbAdapter,
  actor: AuthUser,
  query: { agreementId?: string; partyId?: string },
) {
  requireLedgerCapability(actor.role, "ledger_view");
  if (!query.agreementId && !query.partyId) throw badRequest("agreementId or partyId is required");
  const agreementIds: string[] = [];
  if (query.agreementId) {
    const agreement = await db.get<{ holding_entity_id: string }>(
      "SELECT holding_entity_id FROM agreements WHERE id = ?",
      [query.agreementId],
    );
    if (!agreement) throw notFound();
    assertEntityVisible(actor, agreement.holding_entity_id);
    agreementIds.push(query.agreementId);
  } else if (query.partyId) {
    const filter = entityFilterSql(actor, "a.holding_entity_id");
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM agreements a
       JOIN agreement_parties p ON p.agreement_id = a.id
       WHERE p.party_id = ? AND ${filter.sql}`,
      [query.partyId, ...filter.params],
    );
    agreementIds.push(...rows.map((row) => row.id));
  }
  const statements = [];
  for (const agreementId of agreementIds) {
    statements.push(await statementForAgreement(db, agreementId));
  }
  return { items: statements };
}

async function statementForAgreement(db: DbAdapter, agreementId: string) {
  const events: Array<Record<string, unknown>> = [];
  const charges = await db.all<Record<string, unknown>>(
    "SELECT * FROM charges WHERE agreement_id = ? ORDER BY due_date, created_at",
    [agreementId],
  );
  for (const charge of charges) {
    events.push({
      date: charge.due_date,
      kind: charge.charge_type === "deposit_due" ? "deposit_required" : "charge",
      id: charge.id,
      amountCents: Number(charge.amount_cents),
      journalEntryId: charge.journal_entry_id,
    });
  }
  const payments = await db.all<Record<string, unknown>>(
    "SELECT * FROM payments WHERE agreement_id = ? ORDER BY payment_date, created_at",
    [agreementId],
  );
  for (const payment of payments) {
    events.push({
      date: payment.payment_date,
      kind: "payment",
      id: payment.id,
      amountCents: Number(payment.amount_cents),
      journalEntryId: payment.journal_entry_id,
      reference: payment.reference,
    });
  }
  const credits = await db.all<Record<string, unknown>>(
    "SELECT * FROM credit_events WHERE agreement_id = ? ORDER BY created_at",
    [agreementId],
  );
  for (const credit of credits) {
    events.push({
      date: String(credit.created_at).slice(0, 10),
      kind: credit.event_type,
      id: credit.id,
      amountCents: Number(credit.amount_cents),
      journalEntryId: credit.journal_entry_id,
    });
  }
  events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let running = 0;
  const lines = events.map((event) => {
    if (event.kind === "charge") running = addCents(running, Number(event.amountCents));
    if (event.kind === "payment") running = addCents(running, -Number(event.amountCents));
    return { ...event, runningBalanceCents: running };
  });
  const balances = await agreementReceivable(db, agreementId, todayIso());
  return {
    agreementId,
    openingBalanceCents: 0,
    lines,
    closingBalanceCents: subCents(balances.outstandingCents, balances.unappliedCreditCents),
    ...balances,
  };
}

export async function agingReport(
  db: DbAdapter,
  actor: AuthUser,
  asOf: string,
  filters: { portfolioId?: string; holdingEntityId?: string; assetId?: string; spaceId?: string; partyId?: string },
) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "c.holding_entity_id");
  const clauses = [filter.sql, "c.charge_type != 'deposit_due'"];
  const params: Array<string | number> = [...filter.params];
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("c.holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.portfolioId) {
    clauses.push("c.holding_entity_id IN (SELECT id FROM holding_entities WHERE portfolio_id = ?)");
    params.push(filters.portfolioId);
  }
  if (filters.partyId) {
    clauses.push("c.party_id = ?");
    params.push(filters.partyId);
  }
  if (filters.assetId) {
    clauses.push("c.space_id IN (SELECT id FROM spaces WHERE asset_id = ?)");
    params.push(filters.assetId);
  }
  const charges = await db.all<Record<string, unknown>>(
    `SELECT c.* FROM charges c WHERE ${clauses.join(" AND ")} ORDER BY c.due_date`,
    params,
  );
  const matched = [];
  const seenCharges = new Set<string>();
  for (const charge of charges) {
    if (filters.spaceId) {
      const recorded = (charge.space_id as string | null) ?? null;
      const direct = recorded === filters.spaceId;
      const inherited = await inheritedRecordMatchesSpace(
        db,
        filters.spaceId,
        (charge.agreement_id as string | null) ?? null,
        recorded,
        asOf,
      );
      if (!direct && !inherited) continue;
    }
    const chargeId = String(charge.id);
    if (seenCharges.has(chargeId)) continue;
    seenCharges.add(chargeId);
    matched.push(charge);
  }
  const byAgreement = new Map<string, Record<string, unknown>>();
  for (const charge of matched) {
    if (await chargeIsReversed(db, String(charge.id))) continue;
    const open = await chargeOpenAmount(db, String(charge.id));
    if (open <= 0) continue;
    const agreementId = String(charge.agreement_id);
    const current = byAgreement.get(agreementId) ?? {
      agreementId,
      holdingEntityId: charge.holding_entity_id,
      partyId: charge.party_id,
      currentCents: 0,
      days1to30Cents: 0,
      days31to60Cents: 0,
      days61to90Cents: 0,
      days90PlusCents: 0,
      unappliedCreditCents: await unappliedCredit(db, agreementId),
    };
    const due = String(charge.due_date);
    if (due >= asOf) current.currentCents = addCents(Number(current.currentCents), open);
    else {
      const days = daysBetween(due, asOf);
      if (days <= 30) current.days1to30Cents = addCents(Number(current.days1to30Cents), open);
      else if (days <= 60) current.days31to60Cents = addCents(Number(current.days31to60Cents), open);
      else if (days <= 90) current.days61to90Cents = addCents(Number(current.days61to90Cents), open);
      else current.days90PlusCents = addCents(Number(current.days90PlusCents), open);
    }
    byAgreement.set(agreementId, current);
  }
  return { asOf, items: [...byAgreement.values()] };
}

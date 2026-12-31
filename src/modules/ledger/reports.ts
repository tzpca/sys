import type { DbAdapter } from "../../db/adapter.js";
import { badRequest } from "../../errors.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { todayIso } from "./dates.js";
import { requireLedgerCapability } from "./rbac.js";
import { inheritedRecordMatchesSpace } from "../atlas/lineage.js";
import { utcToday } from "../atlas/dates.js";
import { addCents, subCents } from "../../money.js";

export interface ReportFilters {
  from?: string;
  to?: string;
  asOf?: string;
  portfolioId?: string;
  holdingEntityId?: string;
  assetId?: string;
  spaceId?: string;
  accountId?: string;
}

interface LineRow {
  entry_id: string;
  posting_date: string;
  currency: string;
  debit_cents: number;
  credit_cents: number;
  account_id: string;
  account_code: string;
  account_name: string;
  account_type: string;
  classification: string;
  source_type: string;
  holding_entity_id: string;
  line_asset_id: string | null;
  line_space_id: string | null;
  entry_asset_id: string | null;
  entry_space_id: string | null;
  agreement_id: string | null;
}

async function loadLines(db: DbAdapter, actor: AuthUser, filters: ReportFilters, asOf?: string): Promise<LineRow[]> {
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
  if (filters.from) {
    clauses.push("e.posting_date >= ?");
    params.push(filters.from);
  }
  const end = asOf ?? filters.to;
  if (end) {
    clauses.push("e.posting_date <= ?");
    params.push(end);
  }
  if (filters.accountId) {
    clauses.push("l.account_id = ?");
    params.push(filters.accountId);
  }
  const rows = await db.all<LineRow>(
    `SELECT e.id AS entry_id, e.posting_date, e.currency, l.debit_cents, l.credit_cents, l.account_id,
            a.code AS account_code, a.name AS account_name, a.type AS account_type, a.classification,
            e.source_type, e.holding_entity_id, l.asset_id AS line_asset_id, l.space_id AS line_space_id,
            e.asset_id AS entry_asset_id, e.space_id AS entry_space_id, e.agreement_id
     FROM journal_lines l
     JOIN journal_entries e ON e.id = l.entry_id
     JOIN ledger_accounts a ON a.id = l.account_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY e.posting_date, e.entry_number, l.line_number`,
    params,
  );
  const cutoff = asOf ?? filters.asOf ?? filters.to ?? utcToday();
  const out: LineRow[] = [];
  for (const row of rows) {
    if (await lineMatchesAssetSpace(db, row, filters, cutoff)) out.push(row);
  }
  return out;
}

async function lineMatchesAssetSpace(
  db: DbAdapter,
  row: LineRow,
  filters: ReportFilters,
  cutoff: string,
): Promise<boolean> {
  if (!filters.assetId && !filters.spaceId) return true;
  const spaceId = row.line_space_id ?? row.entry_space_id;
  const assetId = row.line_asset_id ?? row.entry_asset_id;
  if (filters.spaceId) {
    if (spaceId) {
      if (spaceId === filters.spaceId) return true;
    } else if (row.agreement_id) {
      const hit = await db.get("SELECT space_id FROM agreement_spaces WHERE agreement_id = ? AND space_id = ?", [
        row.agreement_id,
        filters.spaceId,
      ]);
      if (hit) return true;
    }
    return inheritedRecordMatchesSpace(db, filters.spaceId, row.agreement_id, spaceId, cutoff);
  }
  if (filters.assetId) {
    if (assetId) return assetId === filters.assetId;
    if (spaceId) {
      const space = await db.get<{ asset_id: string }>("SELECT asset_id FROM spaces WHERE id = ?", [spaceId]);
      return space?.asset_id === filters.assetId;
    }
    if (row.agreement_id) {
      const spaces = await db.all<{ asset_id: string }>(
        `SELECT s.asset_id FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id WHERE x.agreement_id = ?`,
        [row.agreement_id],
      );
      return spaces.length > 0 && spaces.every((space) => space.asset_id === filters.assetId);
    }
  }
  return true;
}

function groupCurrency<T>(currency: string, bucket: Record<string, T>, init: () => T): T {
  if (!bucket[currency]) bucket[currency] = init();
  return bucket[currency];
}

export async function profitAndLoss(db: DbAdapter, actor: AuthUser, filters: ReportFilters) {
  requireLedgerCapability(actor.role, "ledger_view");
  if (!filters.from || !filters.to) throw badRequest("from and to dates are required");
  const lines = await loadLines(db, actor, filters);
  const totalsByCurrency: Record<string, { incomeCents: number; expenseCents: number; netCents: number; byClassification: Record<string, number>; entryIds: string[] }> = {};
  for (const line of lines) {
    if (line.account_type !== "income" && line.account_type !== "expense") continue;
    const bucket = groupCurrency(line.currency, totalsByCurrency, () => ({
      incomeCents: 0, expenseCents: 0, netCents: 0, byClassification: {}, entryIds: [],
    }));
    const amount = line.account_type === "income"
      ? subCents(Number(line.credit_cents), Number(line.debit_cents))
      : subCents(Number(line.debit_cents), Number(line.credit_cents));
    if (line.account_type === "income") bucket.incomeCents = addCents(bucket.incomeCents, amount);
    else bucket.expenseCents = addCents(bucket.expenseCents, amount);
    bucket.byClassification[line.classification] = addCents(bucket.byClassification[line.classification] ?? 0, amount);
    if (!bucket.entryIds.includes(line.entry_id)) bucket.entryIds.push(line.entry_id);
  }
  for (const bucket of Object.values(totalsByCurrency)) {
    bucket.netCents = subCents(bucket.incomeCents, bucket.expenseCents);
  }
  return { basis: "accrual", from: filters.from, to: filters.to, totalsByCurrency };
}

export async function noiReport(db: DbAdapter, actor: AuthUser, filters: ReportFilters) {
  const pnl = await profitAndLoss(db, actor, filters);
  const totalsByCurrency: Record<string, { operatingIncomeCents: number; operatingExpenseCents: number; noiCents: number; entryIds: string[] }> = {};
  for (const [currency, bucket] of Object.entries(pnl.totalsByCurrency)) {
    const operatingIncomeCents = bucket.byClassification.operating_income ?? 0;
    const operatingExpenseCents = bucket.byClassification.operating_expense ?? 0;
    totalsByCurrency[currency] = {
      operatingIncomeCents,
      operatingExpenseCents,
      noiCents: subCents(operatingIncomeCents, operatingExpenseCents),
      entryIds: bucket.entryIds,
    };
  }
  return { basis: "accrual", from: filters.from, to: filters.to, totalsByCurrency };
}

function cashFlowCategory(sourceType: string, counterpartClassifications: string[]): string {
  if (sourceType.startsWith("deposit_")) return "deposits";
  if (sourceType === "opening_balance" || counterpartClassifications.includes("capital")) return "investing_capital";
  if (
    counterpartClassifications.includes("financing") ||
    counterpartClassifications.includes("owner_equity") ||
    counterpartClassifications.includes("financing_expense")
  ) {
    return "financing_owner";
  }
  if (
    sourceType === "payment" || sourceType === "charge" || sourceType === "expense" ||
    sourceType === "bill_payment" || sourceType === "credit_refund" ||
    counterpartClassifications.includes("operating_expense") ||
    counterpartClassifications.includes("operating_income") ||
    counterpartClassifications.includes("receivable") ||
    counterpartClassifications.includes("payable")
  ) {
    return "operating";
  }
  return "other";
}

export async function cashFlowReport(db: DbAdapter, actor: AuthUser, filters: ReportFilters) {
  requireLedgerCapability(actor.role, "ledger_view");
  if (!filters.from || !filters.to) throw badRequest("from and to dates are required");
  const lines = await loadLines(db, actor, filters);
  const totalsByCurrency: Record<string, {
    inflowCents: number;
    outflowCents: number;
    netCashFlowCents: number;
    netChangeCents: number;
    categories: Record<string, number>;
    entryIds: string[];
  }> = {};
  for (const line of lines) {
    if (line.classification !== "cash") continue;
    const bucket = groupCurrency(line.currency, totalsByCurrency, () => ({
      inflowCents: 0,
      outflowCents: 0,
      netCashFlowCents: 0,
      netChangeCents: 0,
      categories: { operating: 0, deposits: 0, financing_owner: 0, investing_capital: 0, other: 0 },
      entryIds: [],
    }));
    const change = subCents(Number(line.debit_cents), Number(line.credit_cents));
    const counterparts = await db.all<{ classification: string }>(
      `SELECT a.classification FROM journal_lines l
       JOIN ledger_accounts a ON a.id = l.account_id
       WHERE l.entry_id = ? AND a.classification != 'cash'`,
      [line.entry_id],
    );
    const category = cashFlowCategory(line.source_type, counterparts.map((row) => row.classification));
    if (change > 0) bucket.inflowCents = addCents(bucket.inflowCents, change);
    else if (change < 0) bucket.outflowCents = addCents(bucket.outflowCents, -change);
    bucket.netChangeCents = addCents(bucket.netChangeCents, change);
    bucket.netCashFlowCents = addCents(bucket.netCashFlowCents, change);
    bucket.categories[category] = addCents(bucket.categories[category], change);
    if (!bucket.entryIds.includes(line.entry_id)) bucket.entryIds.push(line.entry_id);
  }
  return { basis: "cash", from: filters.from, to: filters.to, totalsByCurrency };
}

export async function trialBalance(db: DbAdapter, actor: AuthUser, filters: ReportFilters) {
  requireLedgerCapability(actor.role, "ledger_view");
  const asOf = filters.asOf ?? filters.to ?? todayIso();
  const lines = await loadLines(db, actor, { ...filters, from: undefined, to: asOf }, asOf);
  const totalsByCurrency: Record<string, { debitCents: number; creditCents: number; accounts: Array<Record<string, unknown>> }> = {};
  const byAccount = new Map<string, { currency: string; code: string; name: string; debit: number; credit: number; entryIds: string[] }>();
  for (const line of lines) {
    const current = byAccount.get(line.account_id) ?? {
      currency: line.currency, code: line.account_code, name: line.account_name, debit: 0, credit: 0, entryIds: [],
    };
    current.debit = addCents(current.debit, Number(line.debit_cents));
    current.credit = addCents(current.credit, Number(line.credit_cents));
    if (!current.entryIds.includes(line.entry_id)) current.entryIds.push(line.entry_id);
    byAccount.set(line.account_id, current);
  }
  for (const [accountId, account] of byAccount) {
    const bucket = groupCurrency(account.currency, totalsByCurrency, () => ({ debitCents: 0, creditCents: 0, accounts: [] }));
    const net = subCents(account.debit, account.credit);
    const debitCents = net > 0 ? net : 0;
    const creditCents = net < 0 ? -net : 0;
    bucket.debitCents = addCents(bucket.debitCents, debitCents);
    bucket.creditCents = addCents(bucket.creditCents, creditCents);
    bucket.accounts.push({ accountId, code: account.code, name: account.name, debitCents, creditCents, entryIds: account.entryIds });
  }
  return { basis: "as_posted", asOf, totalsByCurrency };
}

export async function generalLedger(db: DbAdapter, actor: AuthUser, filters: ReportFilters) {
  requireLedgerCapability(actor.role, "ledger_view");
  if (!filters.accountId) throw badRequest("accountId is required");
  const lines = await loadLines(db, actor, filters);
  let running = 0;
  const items = lines.map((line) => {
    running = addCents(addCents(running, Number(line.debit_cents)), -Number(line.credit_cents));
    return {
      entryId: line.entry_id,
      postingDate: line.posting_date,
      debitCents: Number(line.debit_cents),
      creditCents: Number(line.credit_cents),
      runningBalanceCents: running,
      currency: line.currency,
    };
  });
  return { basis: "as_posted", accountId: filters.accountId, items };
}

export async function overviewFinancials(db: DbAdapter, actor: AuthUser) {
  requireLedgerCapability(actor.role, "ledger_view");
  const today = todayIso();
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const filter = entityFilterSql(actor, "holding_entity_id");
  const charges = await db.all<{ currency: string; amount_cents: number }>(
    `SELECT currency, amount_cents FROM charges WHERE charge_type != 'deposit_due' AND due_date >= ? AND due_date <= ? AND ${filter.sql}`,
    [monthStart, today, ...filter.params],
  );
  const payments = await db.all<{ currency: string; amount_cents: number }>(
    `SELECT currency, amount_cents FROM payments WHERE payment_date >= ? AND payment_date <= ? AND ${filter.sql}`,
    [monthStart, today, ...filter.params],
  );
  const totalsByCurrency: Record<string, Record<string, number>> = {};
  const ensure = (currency: string) => {
    if (!totalsByCurrency[currency]) {
      totalsByCurrency[currency] = {
        chargedThisMonthCents: 0,
        collectedThisMonthCents: 0,
        outstandingReceivablesCents: 0,
        overdueReceivablesCents: 0,
        depositsHeldCents: 0,
        noiYearToDateCents: 0,
      };
    }
    return totalsByCurrency[currency];
  };
  for (const charge of charges) {
    const bucket = ensure(charge.currency);
    bucket.chargedThisMonthCents = addCents(bucket.chargedThisMonthCents, Number(charge.amount_cents));
  }
  for (const payment of payments) {
    const bucket = ensure(payment.currency);
    bucket.collectedThisMonthCents = addCents(bucket.collectedThisMonthCents, Number(payment.amount_cents));
  }
  const agreements = await db.all<{ id: string; currency: string }>(
    `SELECT a.id, COALESCE(b.currency, 'CAD') AS currency FROM agreements a
     LEFT JOIN ledger_books b ON b.holding_entity_id = a.holding_entity_id
     WHERE ${entityFilterSql(actor, "a.holding_entity_id").sql}`,
    entityFilterSql(actor, "a.holding_entity_id").params,
  );
  const { agreementReceivable } = await import("./statements.js");
  for (const agreement of agreements) {
    const rec = await agreementReceivable(db, agreement.id, today);
    const bucket = ensure(agreement.currency);
    bucket.outstandingReceivablesCents = addCents(bucket.outstandingReceivablesCents, rec.outstandingCents);
    bucket.overdueReceivablesCents = addCents(bucket.overdueReceivablesCents, rec.overdueCents);
    bucket.depositsHeldCents = addCents(bucket.depositsHeldCents, rec.depositHeldCents);
  }
  const noi = await noiReport(db, actor, { from: yearStart, to: today });
  for (const [currency, bucket] of Object.entries(noi.totalsByCurrency)) {
    ensure(currency).noiYearToDateCents = bucket.noiCents;
  }
  return { totalsByCurrency };
}

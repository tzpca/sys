import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { ensureBook } from "./books.js";
import { assertIsoDate, rangesOverlap } from "./dates.js";
import { requireLedgerCapability } from "./rbac.js";

function mapPeriod(row: Record<string, unknown>) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    closedBy: row.closed_by,
    closedAt: row.closed_at,
    reopenedBy: row.reopened_by,
    reopenedAt: row.reopened_at,
    reopenReason: row.reopen_reason,
    createdAt: row.created_at,
  };
}

export async function listPeriods(db: DbAdapter, actor: AuthUser, page: PageQuery, holdingEntityId?: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (holdingEntityId) {
    assertEntityVisible(actor, holdingEntityId);
    clauses.push("holding_entity_id = ?");
    params.push(holdingEntityId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM accounting_periods WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM accounting_periods WHERE ${where} ORDER BY start_date LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapPeriod), Number(total?.n ?? 0), page);
}

export async function createPeriod(
  db: DbAdapter,
  actor: AuthUser,
  input: { holdingEntityId: string; startDate: string; endDate: string },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "ledger_setup");
  assertEntityVisible(actor, input.holdingEntityId);
  const start = assertIsoDate(input.startDate, "startDate");
  const end = assertIsoDate(input.endDate, "endDate");
  if (end < start) throw badRequest("endDate must be on or after startDate");
  return db.transaction(async (tx) => {
    await ensureBook(tx, actor, input.holdingEntityId, undefined, correlationId);
    const existing = await tx.all<Record<string, unknown>>(
      "SELECT * FROM accounting_periods WHERE holding_entity_id = ?",
      [input.holdingEntityId],
    );
    for (const period of existing) {
      if (rangesOverlap(start, end, String(period.start_date), String(period.end_date))) {
        throw conflict("Accounting periods cannot overlap");
      }
    }
    const id = newId();
    await tx.run(
      `INSERT INTO accounting_periods (
        id, holding_entity_id, start_date, end_date, status, closed_by, closed_at, reopened_by, reopened_at, reopen_reason, created_at
      ) VALUES (?, ?, ?, ?, 'open', NULL, NULL, NULL, NULL, NULL, ?)`,
      [id, input.holdingEntityId, start, end, nowIso()],
    );
    await writeAudit(tx, {
      actor,
      action: "ledger.period.create",
      targetType: "accounting_period",
      targetId: id,
      holdingEntityId: input.holdingEntityId,
      category: "financial",
      after: { startDate: start, endDate: end },
      correlationId,
    });
    const row = await tx.get<Record<string, unknown>>("SELECT * FROM accounting_periods WHERE id = ?", [id]);
    return mapPeriod(row!);
  });
}

async function loadPeriod(db: DbAdapter, actor: AuthUser, id: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM accounting_periods WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

export async function closeChecklist(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const period = await loadPeriod(db, actor, id);
  const totals = await db.get<{ debit: number; credit: number }>(
    `SELECT COALESCE(SUM(l.debit_cents), 0) AS debit, COALESCE(SUM(l.credit_cents), 0) AS credit
     FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
     WHERE e.holding_entity_id = ? AND e.posting_date <= ?`,
    [period.holding_entity_id, period.end_date],
  );
  const unmatched = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM bank_statement_lines s
     JOIN bank_accounts b ON b.id = s.bank_account_id
     WHERE b.holding_entity_id = ? AND s.status = 'unmatched'`,
    [period.holding_entity_id],
  );
  return {
    period: mapPeriod(period),
    trialBalanceBalances: Number(totals?.debit ?? 0) === Number(totals?.credit ?? 0),
    unreconciledBankLines: Number(unmatched?.n ?? 0),
    openDraftItems: 0,
    warnings: Number(unmatched?.n ?? 0) > 0 ? ["Unreconciled bank lines remain"] : [],
  };
}

export async function closePeriod(db: DbAdapter, actor: AuthUser, id: string, correlationId: string) {
  requireLedgerCapability(actor.role, "close_period");
  return db.transaction(async (tx) => {
    const period = await loadPeriod(tx, actor, id);
    if (period.status !== "open") throw conflict("Period is already closed");
    const earliest = await tx.get<Record<string, unknown>>(
      `SELECT * FROM accounting_periods WHERE holding_entity_id = ? AND status = 'open' ORDER BY start_date LIMIT 1`,
      [period.holding_entity_id],
    );
    if (!earliest || earliest.id !== id) {
      throw conflict("Only the earliest open period may be closed");
    }
    await tx.run(
      "UPDATE accounting_periods SET status = 'closed', closed_by = ?, closed_at = ? WHERE id = ?",
      [actor.id, nowIso(), id],
    );
    await writeAudit(tx, {
      actor,
      action: "ledger.period.close",
      targetType: "accounting_period",
      targetId: id,
      holdingEntityId: String(period.holding_entity_id),
      category: "financial",
      before: { status: "open" },
      after: { status: "closed" },
      correlationId,
    });
    const row = await tx.get<Record<string, unknown>>("SELECT * FROM accounting_periods WHERE id = ?", [id]);
    return mapPeriod(row!);
  });
}

export async function reopenPeriod(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  reason: string,
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "reopen_period");
  if (!reason.trim()) throw badRequest("A reopen reason is required");
  return db.transaction(async (tx) => {
    const period = await loadPeriod(tx, actor, id);
    if (period.status !== "closed") throw conflict("Period is not closed");
    const latest = await tx.get<Record<string, unknown>>(
      `SELECT * FROM accounting_periods WHERE holding_entity_id = ? AND status = 'closed' ORDER BY end_date DESC LIMIT 1`,
      [period.holding_entity_id],
    );
    if (!latest || latest.id !== id) {
      throw conflict("Only the latest closed period may be reopened");
    }
    await tx.run(
      `UPDATE accounting_periods
       SET status = 'open', reopened_by = ?, reopened_at = ?, reopen_reason = ? WHERE id = ?`,
      [actor.id, nowIso(), reason, id],
    );
    await writeAudit(tx, {
      actor,
      action: "ledger.period.reopen",
      targetType: "accounting_period",
      targetId: id,
      holdingEntityId: String(period.holding_entity_id),
      category: "financial",
      before: { status: "closed" },
      after: { status: "open", reason },
      correlationId,
    });
    const row = await tx.get<Record<string, unknown>>("SELECT * FROM accounting_periods WHERE id = ?", [id]);
    return mapPeriod(row!);
  });
}

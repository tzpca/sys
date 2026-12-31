import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { assertCurrency } from "../../money.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { DEFAULT_CHART } from "./defaults.js";
import { assertIsoDate, monthEnd } from "./dates.js";
import { currencyMismatch } from "./money-parse.js";
import { requireLedgerCapability } from "./rbac.js";

export interface LedgerBook {
  id: string;
  holdingEntityId: string;
  currency: string;
  createdAt: string;
}

function mapBook(row: Record<string, unknown>): LedgerBook {
  return {
    id: String(row.id),
    holdingEntityId: String(row.holding_entity_id),
    currency: String(row.currency),
    createdAt: String(row.created_at),
  };
}

export async function getBookForActor(db: DbAdapter, actor: AuthUser, holdingEntityId: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  assertEntityVisible(actor, holdingEntityId);
  return { book: (await getBookByEntity(db, holdingEntityId)) ?? null };
}

export async function getBookByEntity(db: DbAdapter, holdingEntityId: string): Promise<LedgerBook | undefined> {
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM ledger_books WHERE holding_entity_id = ?",
    [holdingEntityId],
  );
  return row ? mapBook(row) : undefined;
}

export async function requireBook(db: DbAdapter, holdingEntityId: string): Promise<LedgerBook> {
  const book = await getBookByEntity(db, holdingEntityId);
  if (!book) {
    throw notFound("Ledger book not found");
  }
  return book;
}

async function inferredCurrency(db: DbAdapter, holdingEntityId: string, requested?: string): Promise<string> {
  const assets = await db.all<{ currency: string }>(
    "SELECT DISTINCT currency FROM assets WHERE holding_entity_id = ?",
    [holdingEntityId],
  );
  const currencies = [...new Set(assets.map((row) => row.currency))];
  if (requested) {
    const currency = assertCurrency(requested);
    if (currencies.length === 1 && currencies[0] !== currency) {
      currencyMismatch("Book currency must match the entity asset currency");
    }
    return currency;
  }
  if (currencies.length > 1) {
    throw badRequest("Holding Entity assets use more than one currency; choose a book currency");
  }
  return currencies[0] ?? "CAD";
}

export async function ensureBook(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  currency: string | undefined,
  correlationId: string,
  createPeriodStart?: string,
): Promise<LedgerBook> {
  const existing = await getBookByEntity(db, holdingEntityId);
  if (existing) {
    if (currency && currency !== existing.currency) {
      currencyMismatch();
    }
    if (createPeriodStart) {
      await ensureFirstPeriod(db, holdingEntityId, createPeriodStart);
    }
    return existing;
  }
  const entity = await db.get("SELECT id FROM holding_entities WHERE id = ?", [holdingEntityId]);
  if (!entity) {
    throw badRequest("Unknown holding entity");
  }
  const bookCurrency = await inferredCurrency(db, holdingEntityId, currency);
  const now = nowIso();
  const bookId = newId();
  await db.run(
    "INSERT INTO ledger_books (id, holding_entity_id, currency, created_at) VALUES (?, ?, ?, ?)",
    [bookId, holdingEntityId, bookCurrency, now],
  );
  for (const account of DEFAULT_CHART) {
    await db.run(
      `INSERT INTO ledger_accounts (
        id, book_id, code, name, type, classification, system_key, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [newId(), bookId, account.code, account.name, account.type, account.classification, account.systemKey, now, now],
    );
  }
  if (createPeriodStart) {
    await ensureFirstPeriod(db, holdingEntityId, createPeriodStart);
  }
  await writeAudit(db, {
    actor,
    action: "ledger.book.setup",
    targetType: "ledger_book",
    targetId: bookId,
    holdingEntityId,
    category: "financial",
    after: { holdingEntityId, currency: bookCurrency },
    correlationId,
  });
  return { id: bookId, holdingEntityId, currency: bookCurrency, createdAt: now };
}

async function ensureFirstPeriod(db: DbAdapter, holdingEntityId: string, startDate: string): Promise<void> {
  const existing = await db.get("SELECT id FROM accounting_periods WHERE holding_entity_id = ?", [holdingEntityId]);
  if (existing) {
    return;
  }
  const start = assertIsoDate(startDate, "periodStart");
  await db.run(
    `INSERT INTO accounting_periods (
      id, holding_entity_id, start_date, end_date, status, closed_by, closed_at, reopened_by, reopened_at, reopen_reason, created_at
    ) VALUES (?, ?, ?, ?, 'open', NULL, NULL, NULL, NULL, NULL, ?)`,
    [newId(), holdingEntityId, start, monthEnd(start), nowIso()],
  );
}

export async function setupBook(
  db: DbAdapter,
  actor: AuthUser,
  input: { holdingEntityId: string; currency?: string; periodStart: string },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "ledger_setup");
  assertEntityVisible(actor, input.holdingEntityId);
  return db.transaction(async (tx) => {
    const book = await ensureBook(tx, actor, input.holdingEntityId, input.currency, correlationId, input.periodStart);
    return book;
  });
}

export async function listBooks(db: DbAdapter, actor: AuthUser, page: PageQuery) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ledger_books WHERE ${filter.sql}`, filter.params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM ledger_books WHERE ${filter.sql} ORDER BY created_at LIMIT ? OFFSET ?`,
    [...filter.params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapBook), Number(total?.n ?? 0), page);
}

export async function systemAccount(
  db: DbAdapter,
  bookId: string,
  systemKey: string,
): Promise<Record<string, unknown>> {
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM ledger_accounts WHERE book_id = ? AND system_key = ?",
    [bookId, systemKey],
  );
  if (!row) {
    throw notFound(`System account ${systemKey} is missing`);
  }
  return row;
}

export async function accountByCode(db: DbAdapter, bookId: string, code: string): Promise<Record<string, unknown>> {
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM ledger_accounts WHERE book_id = ? AND code = ?",
    [bookId, code],
  );
  if (!row) {
    throw notFound(`Account ${code} is missing`);
  }
  return row;
}

export function mapAccount(row: Record<string, unknown>) {
  return {
    id: row.id,
    bookId: row.book_id,
    code: row.code,
    name: row.name,
    type: row.type,
    classification: row.classification,
    systemKey: row.system_key,
    isActive: asBool(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function assertAccountInBook(db: DbAdapter, bookId: string, accountId: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM ledger_accounts WHERE id = ?", [accountId]);
  if (!row) {
    throw badRequest("Unknown account");
  }
  if (row.book_id !== bookId) {
    throw conflict("Account belongs to another ledger book", "cross_entity");
  }
  return row;
}

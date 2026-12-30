import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { ensureBook, mapAccount, requireBook } from "./books.js";
import {
  ACCOUNT_TYPES,
  CLASSIFICATIONS_BY_TYPE,
  type AccountType,
  type Classification,
} from "./defaults.js";
import { requireLedgerCapability } from "./rbac.js";

export async function listAccounts(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  holdingEntityId?: string,
) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "b.holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (holdingEntityId) {
    assertEntityVisible(actor, holdingEntityId);
    clauses.push("b.holding_entity_id = ?");
    params.push(holdingEntityId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ledger_accounts a JOIN ledger_books b ON b.id = a.book_id WHERE ${where}`,
    params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT a.*, b.holding_entity_id FROM ledger_accounts a
     JOIN ledger_books b ON b.id = a.book_id
     WHERE ${where} ORDER BY a.code LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(
    rows.map((row) => ({ ...mapAccount(row), holdingEntityId: row.holding_entity_id })),
    Number(total?.n ?? 0),
    page,
  );
}

export async function getAccount(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>(
    `SELECT a.*, b.holding_entity_id FROM ledger_accounts a
     JOIN ledger_books b ON b.id = a.book_id WHERE a.id = ?`,
    [id],
  );
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return { ...mapAccount(row), holdingEntityId: row.holding_entity_id };
}

export async function createAccount(
  db: DbAdapter,
  actor: AuthUser,
  input: { holdingEntityId: string; code: string; name: string; type: string; classification: string },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "manage_coa");
  assertEntityVisible(actor, input.holdingEntityId);
  if (!ACCOUNT_TYPES.includes(input.type as AccountType)) {
    throw badRequest("Invalid account type");
  }
  const allowed = CLASSIFICATIONS_BY_TYPE[input.type as AccountType];
  if (!allowed.includes(input.classification as Classification)) {
    throw badRequest("Classification is not valid for this account type");
  }
  return db.transaction(async (tx) => {
    const book = await ensureBook(tx, actor, input.holdingEntityId, undefined, correlationId);
    const existing = await tx.get("SELECT id FROM ledger_accounts WHERE book_id = ? AND code = ?", [book.id, input.code]);
    if (existing) throw conflict("Account code already exists");
    const id = newId();
    const now = nowIso();
    await tx.run(
      `INSERT INTO ledger_accounts (
        id, book_id, code, name, type, classification, system_key, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
      [id, book.id, input.code, input.name, input.type, input.classification, now, now],
    );
    await writeAudit(tx, {
      actor,
      action: "ledger.account.create",
      targetType: "ledger_account",
      targetId: id,
      holdingEntityId: input.holdingEntityId,
      category: "financial",
      after: { code: input.code, name: input.name, type: input.type },
      correlationId,
    });
    return getAccount(tx, actor, id);
  });
}

export async function patchAccount(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { name?: string; isActive?: boolean },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "manage_coa");
  const current = await getAccount(db, actor, id);
  return db.transaction(async (tx) => {
    if (input.isActive === false && current.systemKey) {
      throw conflict("System accounts cannot be deactivated");
    }
    const name = input.name ?? String(current.name);
    const isActive = input.isActive === undefined ? (current.isActive ? 1 : 0) : input.isActive ? 1 : 0;
    await tx.run("UPDATE ledger_accounts SET name = ?, is_active = ?, updated_at = ? WHERE id = ?", [
      name,
      isActive,
      nowIso(),
      id,
    ]);
    await writeAudit(tx, {
      actor,
      action: "ledger.account.update",
      targetType: "ledger_account",
      targetId: id,
      holdingEntityId: String(current.holdingEntityId),
      category: "financial",
      before: { name: current.name, isActive: current.isActive },
      after: { name, isActive: asBool(isActive) },
      correlationId,
    });
    return getAccount(tx, actor, id);
  });
}

export async function requireActiveAccount(db: DbAdapter, bookId: string, accountId: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM ledger_accounts WHERE id = ?", [accountId]);
  if (!row || row.book_id !== bookId) {
    throw conflict("Account belongs to another ledger book", "cross_entity");
  }
  if (!asBool(row.is_active)) {
    throw conflict("Account is inactive", "account_inactive");
  }
  return row;
}

export { requireBook };

import { createHash } from "node:crypto";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso, normalizeText } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { requireActiveAccount } from "./accounts.js";
import { ensureBook, requireBook } from "./books.js";
import { parseFlexibleDate } from "./dates.js";
import { assertSignedCents, parseDecimalToCents } from "./money-parse.js";
import { subCents } from "../../money.js";
import { requireLedgerCapability } from "./rbac.js";

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const SENSITIVE_COLUMN = /account.?number|card.?number|iban|routing|pan/i;

export interface ColumnMapping {
  date: string;
  description: string;
  amount?: string;
  debit?: string;
  credit?: string;
  reference?: string;
}

function mapBank(row: Record<string, unknown>) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    name: row.name,
    ledgerAccountId: row.ledger_account_id,
    currency: row.currency,
    last4: row.last4,
    createdAt: row.created_at,
  };
}

export async function listBankAccounts(db: DbAdapter, actor: AuthUser, page: PageQuery, holdingEntityId?: string) {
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
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM bank_accounts WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM bank_accounts WHERE ${where} ORDER BY name LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapBank), Number(total?.n ?? 0), page);
}

export async function getBankAccount(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM bank_accounts WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return mapBank(row);
}

export async function createBankAccount(
  db: DbAdapter,
  actor: AuthUser,
  input: { holdingEntityId: string; name: string; ledgerAccountId: string; last4?: string | null },
  correlationId: string,
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  assertEntityVisible(actor, input.holdingEntityId);
  if (input.last4 && !/^\d{4}$/.test(input.last4)) {
    throw badRequest("last4 must be exactly 4 digits");
  }
  const book = await ensureBook(db, actor, input.holdingEntityId, undefined, correlationId);
  const account = await requireActiveAccount(db, book.id, input.ledgerAccountId);
  if (account.classification !== "cash") throw badRequest("Bank accounts must link to a cash ledger account");
  const id = newId();
  await db.run(
    `INSERT INTO bank_accounts (id, holding_entity_id, name, ledger_account_id, currency, last4, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, input.holdingEntityId, input.name, input.ledgerAccountId, book.currency, input.last4 || null, nowIso()],
  );
  await writeAudit(db, {
    actor,
    action: "ledger.bank_account.create",
    targetType: "bank_account",
    targetId: id,
    holdingEntityId: input.holdingEntityId,
    category: "financial",
    after: { name: input.name, last4: input.last4 || null },
    correlationId,
  });
  return getBankAccount(db, actor, id);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      current.push(cell);
      cell = "";
    } else if (ch === "\n") {
      current.push(cell);
      rows.push(current);
      current = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || current.length > 0) {
    current.push(cell);
    rows.push(current);
  }
  return rows.filter((row) => row.some((value) => value.trim() !== ""));
}

function fingerprint(date: string, amountCents: number, description: string, reference: string): string {
  return `${date}|${amountCents}|${normalizeText(description)}|${reference.trim()}`;
}

export async function previewImport(
  db: DbAdapter,
  actor: AuthUser,
  bankAccountId: string,
  input: { csvText: string; mapping: ColumnMapping; dateFormat?: string },
) {
  requireLedgerCapability(actor.role, "bank_reconcile");
  const bank = await getBankAccount(db, actor, bankAccountId);
  if (Buffer.byteLength(input.csvText, "utf8") > MAX_CSV_BYTES) {
    throw badRequest("CSV content exceeds 2 MB");
  }
  const table = parseCsv(input.csvText);
  if (table.length < 2) throw badRequest("CSV must include a header and at least one row");
  const header = table[0].map((value) => value.trim());
  const indexOf = (name?: string) => (name ? header.findIndex((item) => item.toLowerCase() === name.toLowerCase()) : -1);
  const dateIdx = indexOf(input.mapping.date);
  const descIdx = indexOf(input.mapping.description);
  const amountIdx = indexOf(input.mapping.amount);
  const debitIdx = indexOf(input.mapping.debit);
  const creditIdx = indexOf(input.mapping.credit);
  const refIdx = indexOf(input.mapping.reference);
  if (dateIdx < 0 || descIdx < 0 || (amountIdx < 0 && (debitIdx < 0 || creditIdx < 0))) {
    throw badRequest("Column mapping is incomplete");
  }
  const fileSha256 = createHash("sha256").update(input.csvText).digest("hex");
  const priorFile = await db.get(
    "SELECT id FROM bank_imports WHERE bank_account_id = ? AND file_sha256 = ?",
    [bankAccountId, fileSha256],
  );
  const rows = [];
  const seenFingerprints = new Set<string>();
  for (let i = 1; i < table.length; i += 1) {
    const raw = table[i];
    const errors: string[] = [];
    const date = parseFlexibleDate(raw[dateIdx] ?? "", input.dateFormat ?? "YYYY-MM-DD");
    if (!date) errors.push("Invalid date");
    const description = (raw[descIdx] ?? "").trim();
    if (!description) errors.push("Description is required");
    let amountCents = 0;
    try {
      if (amountIdx >= 0) {
        amountCents = parseDecimalToCents(raw[amountIdx] ?? "");
      } else {
        const debit = (raw[debitIdx] ?? "").trim();
        const credit = (raw[creditIdx] ?? "").trim();
        const debitCents = debit ? parseDecimalToCents(debit) : 0;
        const creditCents = credit ? parseDecimalToCents(credit) : 0;
        amountCents = subCents(creditCents, debitCents);
      }
    } catch {
      throw badRequest("Amount must be a decimal string with at most two fractional digits");
    }
    const reference = refIdx >= 0 ? (raw[refIdx] ?? "").trim() : "";
    const fp = date ? fingerprint(date, amountCents, description, reference) : "";
    const duplicateInFile = Boolean(fp && seenFingerprints.has(fp));
    if (fp) seenFingerprints.add(fp);
    const duplicate =
      Boolean(priorFile) ||
      duplicateInFile ||
      (fp
        ? Boolean(await db.get("SELECT id FROM bank_statement_lines WHERE bank_account_id = ? AND fingerprint = ?", [bankAccountId, fp]))
        : false);
    rows.push({
      rowNumber: i + 1,
      postedDate: date,
      description,
      amountCents,
      reference: reference || null,
      fingerprint: fp,
      errors,
      duplicate,
    });
  }
  return {
    bankAccountId: bank.id,
    fileSha256,
    duplicateFile: Boolean(priorFile),
    ignoredSensitiveColumns: header.filter((name) => SENSITIVE_COLUMN.test(name)),
    rows,
  };
}

export async function commitImport(
  db: DbAdapter,
  actor: AuthUser,
  bankAccountId: string,
  input: {
    csvText: string;
    mapping: ColumnMapping;
    dateFormat?: string;
    statementStart?: string;
    statementEnd?: string;
    openingBalanceCents?: number;
    closingBalanceCents?: number;
  },
  correlationId: string,
) {
  if (input.openingBalanceCents !== undefined) assertSignedCents(input.openingBalanceCents, "openingBalanceCents");
  if (input.closingBalanceCents !== undefined) assertSignedCents(input.closingBalanceCents, "closingBalanceCents");
  const preview = await previewImport(db, actor, bankAccountId, input);
  const importId = newId();
  let imported = 0;
  let duplicates = 0;
  await db.run(
    `INSERT INTO bank_imports (
      id, bank_account_id, file_sha256, row_count, imported_count, duplicate_count, statement_start, statement_end,
      opening_balance_cents, closing_balance_cents, created_by, created_at
    ) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`,
    [
      importId, bankAccountId, preview.fileSha256, preview.rows.length, input.statementStart ?? null,
      input.statementEnd ?? null, input.openingBalanceCents ?? null, input.closingBalanceCents ?? null, actor.id, nowIso(),
    ],
  );
  for (const row of preview.rows) {
    if (row.errors.length > 0) continue;
    if (row.duplicate) {
      duplicates += 1;
      continue;
    }
    await db.run(
      `INSERT INTO bank_statement_lines (
        id, bank_account_id, import_id, posted_date, description, amount_cents, reference, fingerprint, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unmatched')`,
      [newId(), bankAccountId, importId, row.postedDate, row.description, row.amountCents, row.reference, row.fingerprint],
    );
    imported += 1;
  }
  await db.run("UPDATE bank_imports SET imported_count = ?, duplicate_count = ? WHERE id = ?", [imported, duplicates, importId]);
  const bank = await getBankAccount(db, actor, bankAccountId);
  await writeAudit(db, {
    actor,
    action: "ledger.bank_import.commit",
    targetType: "bank_account",
    targetId: bankAccountId,
    holdingEntityId: String(bank.holdingEntityId),
    category: "financial",
    after: { imported, duplicates },
    correlationId,
  });
  return { importId, imported, duplicates, preview };
}

export async function listStatementLines(db: DbAdapter, actor: AuthUser, bankAccountId: string, page: PageQuery) {
  await getBankAccount(db, actor, bankAccountId);
  const total = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM bank_statement_lines WHERE bank_account_id = ?",
    [bankAccountId],
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM bank_statement_lines WHERE bank_account_id = ? ORDER BY posted_date, description LIMIT ? OFFSET ?`,
    [bankAccountId, page.limit, page.offset],
  );
  return pageResult(
    rows.map((row) => ({
      id: row.id,
      bankAccountId: row.bank_account_id,
      postedDate: row.posted_date,
      description: row.description,
      amountCents: Number(row.amount_cents),
      reference: row.reference,
      status: row.status,
    })),
    Number(total?.n ?? 0),
    page,
  );
}

export { requireBook, conflict };

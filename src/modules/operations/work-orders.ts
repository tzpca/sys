import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso, todayUtc } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { postExpense, type ExpenseInput } from "../ledger/expenses.js";
import { entryIsReversed } from "../ledger/reversals.js";
import { requireOperationsView, requireOperationsWrite, requireWorkOrderExpense } from "./rbac.js";
import { addCents } from "../../money.js";

const TRANSITIONS: Record<string, string[]> = {
  open: ["in_progress", "on_hold", "cancelled"],
  in_progress: ["on_hold", "completed", "cancelled"],
  on_hold: ["in_progress", "cancelled"],
  completed: ["in_progress"],
  cancelled: ["open"],
};

async function nextNumber(db: DbAdapter, entityId: string): Promise<string> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders WHERE holding_entity_id = ?", [entityId]);
  return `WO-${String(Number(row?.n ?? 0) + 1).padStart(6, "0")}`;
}

async function actualCost(db: DbAdapter, workOrderId: string): Promise<number> {
  const links = await db.all<{ expense_id: string }>("SELECT expense_id FROM work_order_expenses WHERE work_order_id = ?", [workOrderId]);
  let total = 0;
  for (const link of links) {
    const expense = await db.get<{ amount_cents: number; journal_entry_id: string }>(
      "SELECT amount_cents, journal_entry_id FROM expenses WHERE id = ?",
      [link.expense_id],
    );
    if (!expense) continue;
    if (await entryIsReversed(db, expense.journal_entry_id)) continue;
    total = addCents(total, Number(expense.amount_cents));
  }
  return total;
}

async function mapWorkOrder(db: DbAdapter, row: Record<string, unknown>) {
  const asset = row.asset_id
    ? await db.get<{ name: string }>("SELECT name FROM assets WHERE id = ?", [row.asset_id])
    : undefined;
  const space = row.space_id
    ? await db.get<{ code: string; name: string }>("SELECT code, name FROM spaces WHERE id = ?", [row.space_id])
    : undefined;
  const assignee = row.assignee_user_id
    ? await db.get<{ full_name: string }>("SELECT full_name FROM users WHERE id = ?", [row.assignee_user_id])
    : undefined;
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    number: row.number,
    assetId: row.asset_id,
    assetName: asset?.name ?? null,
    spaceId: row.space_id,
    spaceCode: space?.code ?? null,
    spaceName: space?.name ?? null,
    title: row.title,
    description: row.description,
    category: row.category,
    priority: row.priority,
    assigneeUserId: row.assignee_user_id,
    assigneeName: assignee?.full_name ?? null,
    vendorPartyId: row.vendor_party_id,
    dueDate: row.due_date,
    estimatedCostCents: row.estimated_cost_cents === null ? null : Number(row.estimated_cost_cents),
    actualCostCents: await actualCost(db, String(row.id)),
    currency: row.currency,
    status: row.status,
    completionNotes: row.completion_notes,
    cancelReason: row.cancel_reason,
    maintenanceScheduleId: row.maintenance_schedule_id,
    occurrenceDate: row.occurrence_date,
    inspectionId: row.inspection_id,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    overdue: Boolean(row.due_date && String(row.due_date) < todayUtc() && row.status !== "completed" && row.status !== "cancelled"),
  };
}

async function loadWorkOrder(db: DbAdapter, actor: AuthUser, id: string) {
  requireOperationsView(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM work_orders WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

async function assertAssetSpace(db: DbAdapter, entityId: string, assetId: string, spaceId?: string | null) {
  const asset = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [assetId]);
  if (!asset || asset.holding_entity_id !== entityId) throw badRequest("Asset must belong to the Holding Entity");
  if (spaceId) {
    const space = await db.get<{ asset_id: string }>("SELECT asset_id FROM spaces WHERE id = ?", [spaceId]);
    if (!space || space.asset_id !== assetId) throw badRequest("Space must belong to the selected Asset");
  }
}

export async function listWorkOrders(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: { holdingEntityId?: string; assetId?: string; spaceId?: string; status?: string; priority?: string; assigneeUserId?: string; vendorPartyId?: string; overdue?: string },
) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  for (const [column, value] of [
    ["holding_entity_id", filters.holdingEntityId],
    ["asset_id", filters.assetId],
    ["space_id", filters.spaceId],
    ["status", filters.status],
    ["priority", filters.priority],
    ["assignee_user_id", filters.assigneeUserId],
    ["vendor_party_id", filters.vendorPartyId],
  ] as const) {
    if (value) {
      clauses.push(`${column} = ?`);
      params.push(value);
    }
  }
  if (filters.overdue === "1" || filters.overdue === "true") {
    clauses.push("due_date IS NOT NULL AND due_date < ? AND status NOT IN ('completed', 'cancelled')");
    params.push(todayUtc());
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM work_orders WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM work_orders WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) items.push(await mapWorkOrder(db, row));
  return pageResult(items, Number(total?.n ?? 0), page);
}

export async function getWorkOrder(db: DbAdapter, actor: AuthUser, id: string) {
  return mapWorkOrder(db, await loadWorkOrder(db, actor, id));
}

export async function createWorkOrder(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    assetId: string;
    spaceId?: string | null;
    title: string;
    description?: string | null;
    category?: string | null;
    priority?: string;
    assigneeUserId?: string | null;
    vendorPartyId?: string | null;
    dueDate?: string | null;
    estimatedCostCents?: number | null;
    currency?: string | null;
    inspectionId?: string | null;
  },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  assertEntityVisible(actor, input.holdingEntityId);
  if (!input.title?.trim()) throw badRequest("Title is required");
  await assertAssetSpace(db, input.holdingEntityId, input.assetId, input.spaceId);
  const id = newId();
  const now = nowIso();
  const number = await nextNumber(db, input.holdingEntityId);
  await db.run(
    `INSERT INTO work_orders (
      id, holding_entity_id, number, asset_id, space_id, title, description, category, priority,
      assignee_user_id, vendor_party_id, due_date, estimated_cost_cents, currency, status, completion_notes,
      cancel_reason, maintenance_schedule_id, occurrence_date, inspection_id, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, NULL, NULL, ?, 1, ?, ?)`,
    [
      id, input.holdingEntityId, number, input.assetId, input.spaceId ?? null, input.title.trim(),
      input.description ?? null, input.category ?? null, input.priority ?? "normal",
      input.assigneeUserId ?? null, input.vendorPartyId ?? null, input.dueDate ?? null,
      input.estimatedCostCents ?? null, input.currency ?? "CAD", input.inspectionId ?? null, now, now,
    ],
  );
  await writeAudit(db, {
    actor, action: "operations.work_order.create", targetType: "work_order", targetId: id,
    holdingEntityId: input.holdingEntityId, category: "operations",
    after: { number, title: input.title.trim(), status: "open" }, correlationId,
  });
  return getWorkOrder(db, actor, id);
}

export async function patchWorkOrder(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Record<string, unknown> & { expectedVersion: number },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadWorkOrder(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This work order was changed by someone else.", "stale_version");
  if (row.status === "completed" || row.status === "cancelled") throw conflict("Completed or cancelled work orders cannot be edited");
  await db.run(
    `UPDATE work_orders SET title = COALESCE(?, title), description = COALESCE(?, description), category = COALESCE(?, category),
       priority = COALESCE(?, priority), assignee_user_id = COALESCE(?, assignee_user_id), vendor_party_id = COALESCE(?, vendor_party_id),
       due_date = COALESCE(?, due_date), estimated_cost_cents = COALESCE(?, estimated_cost_cents),
       version = version + 1, updated_at = ? WHERE id = ?`,
    [
      (input.title as string | undefined) ?? null,
      (input.description as string | undefined) ?? null,
      (input.category as string | undefined) ?? null,
      (input.priority as string | undefined) ?? null,
      (input.assigneeUserId as string | undefined) ?? null,
      (input.vendorPartyId as string | undefined) ?? null,
      (input.dueDate as string | undefined) ?? null,
      input.estimatedCostCents === undefined ? null : Number(input.estimatedCostCents),
      nowIso(),
      id,
    ],
  );
  await writeAudit(db, {
    actor, action: "operations.work_order.update", targetType: "work_order", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { title: row.title, version: row.version }, after: { title: input.title ?? row.title }, correlationId,
  });
  return getWorkOrder(db, actor, id);
}

export async function transitionWorkOrder(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; status: string; reason?: string; completionNotes?: string },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadWorkOrder(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This work order was changed by someone else.", "stale_version");
  const allowed = TRANSITIONS[String(row.status)] ?? [];
  if (!allowed.includes(input.status)) throw conflict("That status change is not allowed", "invalid_transition");
  if (input.status === "cancelled" && !input.reason?.trim()) throw badRequest("Cancellation requires a reason");
  if ((row.status === "completed" || row.status === "cancelled") && !input.reason?.trim()) {
    throw badRequest("Reopening requires a reason");
  }
  await db.run(
    `UPDATE work_orders SET status = ?, cancel_reason = ?, completion_notes = COALESCE(?, completion_notes),
       version = version + 1, updated_at = ? WHERE id = ?`,
    [
      input.status,
      input.status === "cancelled" ? input.reason!.trim() : row.cancel_reason,
      input.completionNotes ?? null,
      nowIso(),
      id,
    ],
  );
  await writeAudit(db, {
    actor, action: "operations.work_order.transition", targetType: "work_order", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { status: row.status }, after: { status: input.status, reason: input.reason ?? null }, correlationId,
  });
  return getWorkOrder(db, actor, id);
}

export async function linkWorkOrderExpense(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; mode: "record" | "link"; expense?: ExpenseInput; expenseId?: string },
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireWorkOrderExpense(actor);
  const row = await loadWorkOrder(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This work order was changed by someone else.", "stale_version");
  let expenseId = input.expenseId;
  if (input.mode === "record") {
    if (!input.expense) throw badRequest("Expense details are required");
    const expense = await postExpense(
      db,
      actor,
      { ...input.expense, holdingEntityId: String(row.holding_entity_id), assetId: input.expense.assetId ?? String(row.asset_id) },
      correlationId,
      idempotencyRecordId,
    );
    expenseId = String(expense.id);
  }
  if (!expenseId) throw badRequest("expenseId is required");
  const expense = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM expenses WHERE id = ?", [expenseId]);
  if (!expense) throw notFound();
  if (expense.holding_entity_id !== row.holding_entity_id) throw badRequest("Expense belongs to another Holding Entity");
  await db.run(
    "INSERT INTO work_order_expenses (work_order_id, expense_id, linked_by, created_at) VALUES (?, ?, ?, ?)",
    [id, expenseId, actor.id, nowIso()],
  );
  await db.run("UPDATE work_orders SET version = version + 1, updated_at = ? WHERE id = ?", [nowIso(), id]);
  await writeAudit(db, {
    actor, action: "operations.work_order.expense", targetType: "work_order", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    after: { expenseId, mode: input.mode }, correlationId,
  });
  return getWorkOrder(db, actor, id);
}

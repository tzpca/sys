import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { requireOperationsView, requireOperationsWrite } from "./rbac.js";

export interface CriticalDateItem {
  id: string;
  holdingEntityId: string;
  title: string;
  type: string;
  dueDate: string;
  reason: string;
  source: "custom" | "derived";
  targetType?: string | null;
  targetId?: string | null;
  status: string;
  version?: number;
  editable: boolean;
}

async function derivedDates(db: DbAdapter, actor: AuthUser): Promise<CriticalDateItem[]> {
  const filter = entityFilterSql(actor, "holding_entity_id");
  const items: CriticalDateItem[] = [];
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT a.id, a.code, a.end_date, a.holding_entity_id, v.change_type, v.effective_date
     FROM agreements a
     JOIN agreement_versions v ON v.agreement_id = a.id AND v.version_number = a.current_version_number
     WHERE a.status = 'active' AND ${filter.sql}`,
    filter.params,
  );
  for (const agreement of agreements) {
    if (agreement.end_date) {
      items.push({
        id: `derived:agreement_end:${agreement.id}:${agreement.end_date}`,
        holdingEntityId: String(agreement.holding_entity_id),
        title: String(agreement.code),
        type: "lease_end",
        dueDate: String(agreement.end_date),
        reason: "Lease ends",
        source: "derived",
        targetType: "agreement",
        targetId: String(agreement.id),
        status: "open",
        editable: false,
      });
    }
    if (agreement.change_type === "renewal" || agreement.change_type === "escalation") {
      items.push({
        id: `derived:agreement_${agreement.change_type}:${agreement.id}:${agreement.effective_date}`,
        holdingEntityId: String(agreement.holding_entity_id),
        title: String(agreement.code),
        type: String(agreement.change_type),
        dueDate: String(agreement.effective_date),
        reason: agreement.change_type === "renewal" ? "Lease renewal notice" : "Lease escalation",
        source: "derived",
        targetType: "agreement",
        targetId: String(agreement.id),
        status: "open",
        editable: false,
      });
    }
  }
  const coiFilter = entityFilterSql(actor, "holding_entity_id");
  const cois = await db.all<Record<string, unknown>>(
    `SELECT * FROM cois WHERE superseded_by_coi_id IS NULL AND ${coiFilter.sql}`,
    coiFilter.params,
  );
  for (const coi of cois) {
    items.push({
      id: `derived:coi:${coi.id}:${coi.expiry_date}`,
      holdingEntityId: String(coi.holding_entity_id),
      title: String(coi.policy_number),
      type: "coi_expiry",
      dueDate: String(coi.expiry_date),
      reason: "Insurance certificate expires",
      source: "derived",
      targetType: "coi",
      targetId: String(coi.id),
      status: "open",
      editable: false,
    });
  }
  const workOrders = await db.all<Record<string, unknown>>(
    `SELECT * FROM work_orders WHERE due_date IS NOT NULL AND status NOT IN ('completed', 'cancelled') AND ${filter.sql}`,
    filter.params,
  );
  for (const order of workOrders) {
    items.push({
      id: `derived:work_order:${order.id}:${order.due_date}`,
      holdingEntityId: String(order.holding_entity_id),
      title: String(order.title),
      type: "work_order",
      dueDate: String(order.due_date),
      reason: "Work order due",
      source: "derived",
      targetType: "work_order",
      targetId: String(order.id),
      status: "open",
      editable: false,
    });
  }
  const schedules = await db.all<Record<string, unknown>>(
    `SELECT * FROM maintenance_schedules WHERE state = 'active' AND ${filter.sql}`,
    filter.params,
  );
  for (const schedule of schedules) {
    items.push({
      id: `derived:maintenance:${schedule.id}:${schedule.next_due_date}`,
      holdingEntityId: String(schedule.holding_entity_id),
      title: String(schedule.title),
      type: "maintenance",
      dueDate: String(schedule.next_due_date),
      reason: "Preventive maintenance due",
      source: "derived",
      targetType: "maintenance_schedule",
      targetId: String(schedule.id),
      status: "open",
      editable: false,
    });
  }
  const inspections = await db.all<Record<string, unknown>>(
    `SELECT * FROM inspections WHERE status IN ('scheduled', 'in_progress') AND scheduled_date IS NOT NULL AND ${filter.sql}`,
    filter.params,
  );
  for (const inspection of inspections) {
    items.push({
      id: `derived:inspection:${inspection.id}:${inspection.scheduled_date}`,
      holdingEntityId: String(inspection.holding_entity_id),
      title: inspection.type === "move_in" ? "Move-in inspection" : inspection.type === "move_out" ? "Move-out inspection" : "Inspection",
      type: "inspection",
      dueDate: String(inspection.scheduled_date),
      reason: "Inspection scheduled",
      source: "derived",
      targetType: "inspection",
      targetId: String(inspection.id),
      status: "open",
      editable: false,
    });
  }
  return items;
}

export async function listCriticalDates(db: DbAdapter, actor: AuthUser, page: PageQuery) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const custom = await db.all<Record<string, unknown>>(
    `SELECT * FROM critical_dates WHERE ${filter.sql} ORDER BY due_date`,
    filter.params,
  );
  const items: CriticalDateItem[] = [
    ...custom.map((row) => ({
      id: String(row.id),
      holdingEntityId: String(row.holding_entity_id),
      title: String(row.title),
      type: String(row.type),
      dueDate: String(row.due_date),
      reason: String(row.title),
      source: "custom" as const,
      targetType: (row.target_type as string | null) ?? null,
      targetId: (row.target_id as string | null) ?? null,
      status: String(row.status),
      version: Number(row.version),
      editable: true,
    })),
    ...(await derivedDates(db, actor)),
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return pageResult(items.slice(page.offset, page.offset + page.limit), items.length, page);
}

export async function getCriticalDate(db: DbAdapter, actor: AuthUser, id: string) {
  requireOperationsView(actor);
  if (id.startsWith("derived:")) {
    const all = await listCriticalDates(db, actor, { limit: 200, offset: 0 });
    const found = all.items.find((item) => item.id === id);
    if (!found) throw notFound();
    return found;
  }
  const row = await db.get<Record<string, unknown>>("SELECT * FROM critical_dates WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    title: row.title,
    type: row.type,
    dueDate: row.due_date,
    reason: row.title,
    source: "custom",
    targetType: row.target_type,
    targetId: row.target_id,
    status: row.status,
    version: Number(row.version),
    editable: true,
    notes: row.notes,
  };
}

export async function createCriticalDate(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    title: string;
    type: string;
    dueDate: string;
    targetType?: string | null;
    targetId?: string | null;
    assigneeUserId?: string | null;
    notes?: string | null;
  },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  assertEntityVisible(actor, input.holdingEntityId);
  if (!input.title?.trim()) throw badRequest("Title is required");
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO critical_dates (
      id, holding_entity_id, title, type, due_date, target_type, target_id, assignee_user_id, notes, status, status_reason, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, 1, ?, ?)`,
    [id, input.holdingEntityId, input.title.trim(), input.type, input.dueDate, input.targetType ?? null, input.targetId ?? null, input.assigneeUserId ?? null, input.notes ?? null, now, now],
  );
  await writeAudit(db, {
    actor, action: "operations.critical_date.create", targetType: "critical_date", targetId: id,
    holdingEntityId: input.holdingEntityId, category: "operations",
    after: { title: input.title.trim(), dueDate: input.dueDate }, correlationId,
  });
  return getCriticalDate(db, actor, id);
}

export async function patchCriticalDate(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; title?: string; dueDate?: string; status?: string; statusReason?: string; notes?: string },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  if (id.startsWith("derived:")) throw badRequest("Derived dates can only be changed through the source record");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM critical_dates WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  if (Number(row.version) !== input.expectedVersion) throw conflict("This date was changed by someone else.", "stale_version");
  if (input.status && input.status !== "open" && !input.statusReason?.trim()) {
    throw badRequest("Resolving or dismissing a date requires a reason");
  }
  await db.run(
    `UPDATE critical_dates SET title = COALESCE(?, title), due_date = COALESCE(?, due_date), status = COALESCE(?, status),
       status_reason = COALESCE(?, status_reason), notes = COALESCE(?, notes), version = version + 1, updated_at = ? WHERE id = ?`,
    [input.title ?? null, input.dueDate ?? null, input.status ?? null, input.statusReason ?? null, input.notes ?? null, nowIso(), id],
  );
  await writeAudit(db, {
    actor, action: "operations.critical_date.update", targetType: "critical_date", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { status: row.status }, after: { status: input.status ?? row.status }, correlationId,
  });
  return getCriticalDate(db, actor, id);
}

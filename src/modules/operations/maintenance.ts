import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso, todayUtc } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { firstOccurrenceOnOrAfter, occurrencesThrough } from "./recurrence.js";
import { requireOperationsView, requireOperationsWrite } from "./rbac.js";
import { createWorkOrder } from "./work-orders.js";

function mapSchedule(row: Record<string, unknown>) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    title: row.title,
    assetId: row.asset_id,
    spaceId: row.space_id,
    instructions: row.instructions,
    checklist: parseJsonColumn(row.checklist_json) ?? [],
    priority: row.priority,
    assigneeUserId: row.assignee_user_id,
    vendorPartyId: row.vendor_party_id,
    startDate: row.start_date,
    anchorDay: Number(row.anchor_day),
    frequency: row.frequency,
    interval: Number(row.interval),
    nextDueDate: row.next_due_date,
    state: row.state,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadSchedule(db: DbAdapter, actor: AuthUser, id: string) {
  requireOperationsView(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM maintenance_schedules WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

export async function listSchedules(db: DbAdapter, actor: AuthUser, page: PageQuery, holdingEntityId?: string) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (holdingEntityId) {
    clauses.push("holding_entity_id = ?");
    params.push(holdingEntityId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM maintenance_schedules WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM maintenance_schedules WHERE ${where} ORDER BY next_due_date LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapSchedule), Number(total?.n ?? 0), page);
}

export async function getSchedule(db: DbAdapter, actor: AuthUser, id: string) {
  return mapSchedule(await loadSchedule(db, actor, id));
}

export async function createSchedule(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    title: string;
    assetId: string;
    spaceId?: string | null;
    instructions?: string | null;
    checklist?: unknown[];
    priority?: string;
    assigneeUserId?: string | null;
    vendorPartyId?: string | null;
    startDate: string;
    frequency: "daily" | "weekly" | "monthly" | "yearly";
    interval: number;
  },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  assertEntityVisible(actor, input.holdingEntityId);
  if (!input.title?.trim()) throw badRequest("Title is required");
  if (!Number.isInteger(input.interval) || input.interval < 1) throw badRequest("interval must be a positive integer");
  const asset = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [input.assetId]);
  if (!asset || asset.holding_entity_id !== input.holdingEntityId) throw badRequest("Asset must belong to the Holding Entity");
  const anchorDay = Number(input.startDate.slice(8, 10));
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO maintenance_schedules (
      id, holding_entity_id, title, asset_id, space_id, instructions, checklist_json, priority,
      assignee_user_id, vendor_party_id, start_date, anchor_day, frequency, "interval", next_due_date,
      state, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
    [
      id, input.holdingEntityId, input.title.trim(), input.assetId, input.spaceId ?? null, input.instructions ?? null,
      stringifyJson(input.checklist ?? []), input.priority ?? "normal", input.assigneeUserId ?? null, input.vendorPartyId ?? null,
      input.startDate, anchorDay, input.frequency, input.interval, input.startDate, now, now,
    ],
  );
  await writeAudit(db, {
    actor, action: "operations.maintenance.create", targetType: "maintenance_schedule", targetId: id,
    holdingEntityId: input.holdingEntityId, category: "operations",
    after: { title: input.title.trim(), frequency: input.frequency, interval: input.interval }, correlationId,
  });
  return getSchedule(db, actor, id);
}

export async function patchSchedule(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; title?: string; instructions?: string; state?: string; priority?: string },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadSchedule(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This schedule was changed by someone else.", "stale_version");
  if (input.state && !["active", "paused", "ended"].includes(input.state)) throw badRequest("Invalid schedule state");
  await db.run(
    `UPDATE maintenance_schedules SET title = COALESCE(?, title), instructions = COALESCE(?, instructions),
       state = COALESCE(?, state), priority = COALESCE(?, priority), version = version + 1, updated_at = ? WHERE id = ?`,
    [input.title ?? null, input.instructions ?? null, input.state ?? null, input.priority ?? null, nowIso(), id],
  );
  await writeAudit(db, {
    actor, action: "operations.maintenance.update", targetType: "maintenance_schedule", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { state: row.state }, after: { state: input.state ?? row.state }, correlationId,
  });
  return getSchedule(db, actor, id);
}

async function dueOccurrences(db: DbAdapter, actor: AuthUser) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const schedules = await db.all<Record<string, unknown>>(
    `SELECT * FROM maintenance_schedules WHERE state = 'active' AND ${filter.sql}`,
    filter.params,
  );
  const today = todayUtc();
  const due: Array<Record<string, unknown>> = [];
  for (const schedule of schedules) {
    const dates = occurrencesThrough(
      String(schedule.start_date),
      schedule.frequency as "daily" | "weekly" | "monthly" | "yearly",
      Number(schedule.interval),
      Number(schedule.anchor_day),
      today,
    );
    for (const date of dates) {
      const existing = await db.get(
        "SELECT work_order_id FROM maintenance_occurrences WHERE schedule_id = ? AND occurrence_date = ?",
        [schedule.id, date],
      );
      if (!existing) {
        due.push({
          scheduleId: schedule.id,
          title: schedule.title,
          assetId: schedule.asset_id,
          spaceId: schedule.space_id,
          occurrenceDate: date,
          holdingEntityId: schedule.holding_entity_id,
          priority: schedule.priority,
          assigneeUserId: schedule.assignee_user_id,
          vendorPartyId: schedule.vendor_party_id,
        });
      }
    }
  }
  return due;
}

export async function previewGeneration(db: DbAdapter, actor: AuthUser) {
  const due = await dueOccurrences(db, actor);
  return { items: due, total: due.length };
}

export async function generateDue(db: DbAdapter, actor: AuthUser, correlationId: string) {
  requireOperationsWrite(actor);
  const due = await dueOccurrences(db, actor);
  const created = [];
  for (const item of due) {
    const existing = await db.get(
      "SELECT work_order_id FROM maintenance_occurrences WHERE schedule_id = ? AND occurrence_date = ?",
      [item.scheduleId, item.occurrenceDate],
    );
    if (existing) continue;
    const workOrder = await createWorkOrder(db, actor, {
      holdingEntityId: String(item.holdingEntityId),
      assetId: String(item.assetId),
      spaceId: (item.spaceId as string | null) ?? null,
      title: `${item.title} (${item.occurrenceDate})`,
      priority: String(item.priority),
      assigneeUserId: (item.assigneeUserId as string | null) ?? null,
      vendorPartyId: (item.vendorPartyId as string | null) ?? null,
      dueDate: String(item.occurrenceDate),
    }, correlationId);
    try {
      await db.run(
        "INSERT INTO maintenance_occurrences (schedule_id, occurrence_date, work_order_id, created_at) VALUES (?, ?, ?, ?)",
        [item.scheduleId, item.occurrenceDate, workOrder.id, nowIso()],
      );
      await db.run(
        "UPDATE work_orders SET maintenance_schedule_id = ?, occurrence_date = ? WHERE id = ?",
        [item.scheduleId, item.occurrenceDate, workOrder.id],
      );
      created.push(workOrder);
    } catch {
      // unique constraint: another generator won
    }
    const schedule = await db.get<Record<string, unknown>>("SELECT * FROM maintenance_schedules WHERE id = ?", [item.scheduleId]);
    if (schedule) {
      const next = firstOccurrenceOnOrAfter(
        String(schedule.start_date),
        schedule.frequency as "daily" | "weekly" | "monthly" | "yearly",
        Number(schedule.interval),
        Number(schedule.anchor_day),
        todayUtc(),
      );
      const nextAfterToday = next <= todayUtc()
        ? firstOccurrenceOnOrAfter(
            String(schedule.start_date),
            schedule.frequency as "daily" | "weekly" | "monthly" | "yearly",
            Number(schedule.interval),
            Number(schedule.anchor_day),
            todayUtc(),
          )
        : next;
      const advanced = nextAfterToday <= todayUtc()
        ? (await import("./recurrence.js")).nextOccurrence(
            nextAfterToday,
            schedule.frequency as "daily" | "weekly" | "monthly" | "yearly",
            Number(schedule.interval),
            Number(schedule.anchor_day),
            String(schedule.start_date),
          )
        : nextAfterToday;
      await db.run("UPDATE maintenance_schedules SET next_due_date = ?, updated_at = ? WHERE id = ?", [advanced, nowIso(), schedule.id]);
    }
  }
  const entityIds = [...new Set(created.map((item) => String(item.holdingEntityId)))];
  if (entityIds.length === 0) {
    await writeAudit(db, {
      actor, action: "operations.maintenance.generate", targetType: "maintenance_schedule", targetId: null,
      holdingEntityId: null, category: "operations", after: { created: 0 }, correlationId,
    });
  } else {
    for (const holdingEntityId of entityIds) {
      await writeAudit(db, {
        actor, action: "operations.maintenance.generate", targetType: "maintenance_schedule", targetId: null,
        holdingEntityId, category: "operations",
        after: { created: created.filter((item) => String(item.holdingEntityId) === holdingEntityId).length },
        correlationId,
      });
    }
  }
  return { items: created, total: created.length };
}

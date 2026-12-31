import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso, todayUtc } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { requireOperationsView, requireOperationsWrite } from "./rbac.js";

const CONDITIONS = ["good", "fair", "poor", "damaged", "not_applicable"] as const;
const RANK: Record<string, number> = { good: 0, fair: 1, poor: 2, damaged: 3, not_applicable: -1 };

async function loadInspection(db: DbAdapter, actor: AuthUser, id: string) {
  requireOperationsView(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM inspections WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

async function mapInspection(db: DbAdapter, row: Record<string, unknown>) {
  const spaces = await db.all<{ space_id: string }>("SELECT space_id FROM inspection_spaces WHERE inspection_id = ?", [row.id]);
  const items = await db.all<Record<string, unknown>>(
    "SELECT * FROM inspection_items WHERE inspection_id = ? ORDER BY sort_order, area",
    [row.id],
  );
  const mappedItems = [];
  for (const item of items) {
    const photos = await db.all<{ vault_document_id: string }>(
      "SELECT vault_document_id FROM inspection_item_photos WHERE inspection_item_id = ?",
      [item.id],
    );
    mappedItems.push({
      id: item.id,
      spaceId: item.space_id,
      area: item.area,
      condition: item.condition,
      notes: item.notes,
      sortOrder: Number(item.sort_order),
      photoDocumentIds: photos.map((photo) => photo.vault_document_id),
    });
  }
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    type: row.type,
    agreementId: row.agreement_id,
    agreementCode: row.agreement_id
      ? (await db.get<{ code: string }>("SELECT code FROM agreements WHERE id = ?", [row.agreement_id]))?.code ?? null
      : null,
    assetId: row.asset_id,
    scheduledDate: row.scheduled_date,
    completedDate: row.completed_date,
    inspectorUserId: row.inspector_user_id,
    status: row.status,
    compareToInspectionId: row.compare_to_inspection_id,
    revisionOfInspectionId: row.revision_of_inspection_id,
    revisionReason: row.revision_reason,
    cancelReason: row.cancel_reason,
    version: Number(row.version),
    spaceIds: spaces.map((space) => space.space_id),
    items: mappedItems,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function assertAgreementSpaces(db: DbAdapter, agreementId: string, spaceIds: string[]) {
  const agreement = await db.get<{ holding_entity_id: string; id: string }>(
    "SELECT id, holding_entity_id FROM agreements WHERE id = ?",
    [agreementId],
  );
  if (!agreement) throw notFound("Agreement not found");
  const covered = await db.all<{ space_id: string }>("SELECT space_id FROM agreement_spaces WHERE agreement_id = ?", [agreementId]);
  const continuity = await db.all<{ successor_space_id: string }>(
    "SELECT successor_space_id FROM space_lineage_continuity WHERE agreement_id = ?",
    [agreementId],
  );
  const allowed = new Set([...covered.map((row) => row.space_id), ...continuity.map((row) => row.successor_space_id)]);
  for (const spaceId of spaceIds) {
    if (!allowed.has(spaceId)) throw badRequest("Inspection spaces must be covered by the Agreement");
  }
  return agreement;
}

export async function listInspections(db: DbAdapter, actor: AuthUser, page: PageQuery, filters: { agreementId?: string; assetId?: string; status?: string }) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.agreementId) {
    clauses.push("agreement_id = ?");
    params.push(filters.agreementId);
  }
  if (filters.assetId) {
    clauses.push("asset_id = ?");
    params.push(filters.assetId);
  }
  if (filters.status) {
    clauses.push("status = ?");
    params.push(filters.status);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM inspections WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM inspections WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) items.push(await mapInspection(db, row));
  return pageResult(items, Number(total?.n ?? 0), page);
}

export async function getInspection(db: DbAdapter, actor: AuthUser, id: string) {
  return mapInspection(db, await loadInspection(db, actor, id));
}

export async function createInspection(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    agreementId: string;
    type: "move_in" | "move_out" | "routine";
    spaceIds: string[];
    scheduledDate?: string | null;
    inspectorUserId?: string | null;
    compareToInspectionId?: string | null;
    items?: Array<{ spaceId?: string | null; area: string; condition?: string; notes?: string | null }>;
  },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  if (!input.spaceIds?.length) throw badRequest("At least one Space is required");
  const agreement = await assertAgreementSpaces(db, input.agreementId, input.spaceIds);
  assertEntityVisible(actor, agreement.holding_entity_id);
  const space = await db.get<{ asset_id: string }>("SELECT asset_id FROM spaces WHERE id = ?", [input.spaceIds[0]]);
  if (!space) throw notFound();
  if (input.compareToInspectionId) {
    const prior = await db.get<Record<string, unknown>>("SELECT * FROM inspections WHERE id = ?", [input.compareToInspectionId]);
    if (!prior || prior.agreement_id !== input.agreementId || prior.type !== "move_in") {
      throw badRequest("Comparison requires a move-in inspection on the same Agreement");
    }
  }
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO inspections (
      id, holding_entity_id, type, agreement_id, asset_id, scheduled_date, completed_date, inspector_user_id,
      status, compare_to_inspection_id, revision_of_inspection_id, revision_reason, cancel_reason, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'scheduled', ?, NULL, NULL, NULL, 1, ?, ?)`,
    [id, agreement.holding_entity_id, input.type, input.agreementId, space.asset_id, input.scheduledDate ?? todayUtc(), input.inspectorUserId ?? actor.id, input.compareToInspectionId ?? null, now, now],
  );
  for (const spaceId of input.spaceIds) {
    await db.run("INSERT INTO inspection_spaces (inspection_id, space_id) VALUES (?, ?)", [id, spaceId]);
  }
  let order = 0;
  for (const item of input.items ?? []) {
    await db.run(
      "INSERT INTO inspection_items (id, inspection_id, space_id, area, condition, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [newId(), id, item.spaceId ?? input.spaceIds[0], item.area, item.condition ?? "good", item.notes ?? null, order],
    );
    order += 1;
  }
  await writeAudit(db, {
    actor, action: "operations.inspection.create", targetType: "inspection", targetId: id,
    holdingEntityId: agreement.holding_entity_id, category: "operations",
    after: { type: input.type, agreementId: input.agreementId }, correlationId,
  });
  return getInspection(db, actor, id);
}

export async function patchInspection(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: {
    expectedVersion: number;
    status?: string;
    items?: Array<{ id?: string; spaceId?: string | null; area: string; condition: string; notes?: string | null; photoDocumentIds?: string[] }>;
    cancelReason?: string;
  },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadInspection(db, actor, id);
  if (row.status === "completed") throw conflict("Completed inspections are read-only");
  if (Number(row.version) !== input.expectedVersion) throw conflict("This inspection was changed by someone else.", "stale_version");
  if (input.status === "in_progress" && row.status !== "scheduled" && row.status !== "in_progress") {
    throw conflict("That status change is not allowed", "invalid_transition");
  }
  if (input.status === "cancelled") {
    if (!input.cancelReason?.trim()) throw badRequest("Cancellation requires a reason");
  }
  if (input.items) {
    await db.run(
      "DELETE FROM inspection_item_photos WHERE inspection_item_id IN (SELECT id FROM inspection_items WHERE inspection_id = ?)",
      [id],
    );
    await db.run("DELETE FROM inspection_items WHERE inspection_id = ?", [id]);
    let order = 0;
    for (const item of input.items) {
      if (!CONDITIONS.includes(item.condition as (typeof CONDITIONS)[number])) throw badRequest("Invalid condition");
      const itemId = item.id ?? newId();
      await db.run(
        "INSERT INTO inspection_items (id, inspection_id, space_id, area, condition, notes, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [itemId, id, item.spaceId ?? null, item.area, item.condition, item.notes ?? null, order],
      );
      for (const photoId of item.photoDocumentIds ?? []) {
        const doc = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM vault_documents WHERE id = ?", [photoId]);
        if (!doc) throw badRequest("Inspection photos must be approved Vault documents");
        if (doc.holding_entity_id !== row.holding_entity_id) throw badRequest("Inspection photos must belong to the same Holding Entity");
        await db.run("INSERT INTO inspection_item_photos (inspection_item_id, vault_document_id) VALUES (?, ?)", [itemId, photoId]);
      }
      order += 1;
    }
  }
  await db.run(
    `UPDATE inspections SET status = COALESCE(?, status), cancel_reason = COALESCE(?, cancel_reason), version = version + 1, updated_at = ? WHERE id = ?`,
    [input.status ?? null, input.cancelReason ?? null, nowIso(), id],
  );
  await writeAudit(db, {
    actor, action: "operations.inspection.update", targetType: "inspection", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { status: row.status }, after: { status: input.status ?? row.status }, correlationId,
  });
  return getInspection(db, actor, id);
}

export async function completeInspection(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadInspection(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This inspection was changed by someone else.", "stale_version");
  if (row.status !== "in_progress" && row.status !== "scheduled") throw conflict("That status change is not allowed", "invalid_transition");
  await db.run(
    `UPDATE inspections SET status = 'completed', completed_date = ?, version = version + 1, updated_at = ? WHERE id = ?`,
    [todayUtc(), nowIso(), id],
  );
  await writeAudit(db, {
    actor, action: "operations.inspection.complete", targetType: "inspection", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { status: row.status }, after: { status: "completed" }, correlationId,
  });
  return getInspection(db, actor, id);
}

export async function reviseInspection(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { reason: string },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  if (!input.reason?.trim()) throw badRequest("A revision reason is required");
  const original = await getInspection(db, actor, id);
  if (original.status !== "completed") throw conflict("Only completed inspections can be revised");
  const created = await createInspection(db, actor, {
    agreementId: String(original.agreementId),
    type: original.type as "move_in" | "move_out" | "routine",
    spaceIds: original.spaceIds,
    scheduledDate: original.scheduledDate as string | null,
    compareToInspectionId: original.compareToInspectionId as string | null,
    items: original.items.map((item) => ({ spaceId: item.spaceId as string | null, area: String(item.area), condition: String(item.condition), notes: item.notes as string | null })),
  }, correlationId);
  await db.run(
    "UPDATE inspections SET revision_of_inspection_id = ?, revision_reason = ?, status = 'in_progress' WHERE id = ?",
    [id, input.reason.trim(), created.id],
  );
  await writeAudit(db, {
    actor, action: "operations.inspection.revise", targetType: "inspection", targetId: String(created.id),
    holdingEntityId: String(original.holdingEntityId), category: "operations",
    after: { revisionOf: id, reason: input.reason.trim() }, correlationId,
  });
  return getInspection(db, actor, String(created.id));
}

export async function compareInspections(db: DbAdapter, actor: AuthUser, id: string) {
  const current = await getInspection(db, actor, id);
  if (!current.compareToInspectionId) throw badRequest("This inspection has no comparison target");
  const baseline = await getInspection(db, actor, String(current.compareToInspectionId));
  const before = new Map(baseline.items.map((item) => [String(item.area), item]));
  const after = new Map(current.items.map((item) => [String(item.area), item]));
  const areas = new Set([...before.keys(), ...after.keys()]);
  const differences = [];
  for (const area of areas) {
    const left = before.get(area);
    const right = after.get(area);
    if (left && !right) differences.push({ area, change: "removed", from: left.condition, to: null });
    else if (!left && right) differences.push({ area, change: "added", from: null, to: right.condition });
    else if (left && right) {
      const delta = (RANK[String(right.condition)] ?? 0) - (RANK[String(left.condition)] ?? 0);
      differences.push({
        area,
        change: delta === 0 ? "unchanged" : delta > 0 ? "worsened" : "improved",
        from: left.condition,
        to: right.condition,
      });
    }
  }
  return { inspectionId: id, compareToInspectionId: current.compareToInspectionId, differences };
}

import type { DbAdapter } from "../../db/adapter.js";
import { stringifyJson } from "../../db/adapter.js";
import { notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assertParent, assetEntityId, mapSpace } from "./service.js";

export async function listSpaces(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  assetId?: string,
) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "a.holding_entity_id");
  const extra = assetId ? " AND s.asset_id = ?" : "";
  const params = assetId ? [...filter.params, assetId] : filter.params;
  const totalRow = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE ${filter.sql}${extra}`,
    params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT s.* FROM spaces s JOIN assets a ON a.id = s.asset_id
     WHERE ${filter.sql}${extra} ORDER BY s.code LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapSpace), Number(totalRow?.n ?? 0), page);
}

export async function getSpace(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]);
  if (!row) {
    throw notFound("Space not found");
  }
  const entityId = await assetEntityId(db, String(row.asset_id));
  assertEntityVisible(actor, entityId);
  const children = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE parent_space_id = ? ORDER BY code",
    [id],
  );
  return { ...mapSpace(row), holdingEntityId: entityId, children: children.map(mapSpace) };
}

export async function createSpace(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    assetId: string;
    parentSpaceId?: string | null;
    code: string;
    name: string;
    spaceType: string;
    areaSqFt?: number | null;
    isExclusive?: boolean;
    effectiveFrom: string;
    effectiveTo?: string | null;
    geometryGeoJson?: unknown;
    floorplanOverlayJson?: unknown;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const entityId = await assetEntityId(db, input.assetId);
  assertEntityVisible(actor, entityId);
  await assertParent(db, input.assetId, input.parentSpaceId ?? null);
  return db.transaction(async (tx) => {
    const id = newId();
    const now = nowIso();
    await tx.run(
      `INSERT INTO spaces (
        id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
        effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.assetId,
        input.parentSpaceId ?? null,
        input.code.trim(),
        input.name.trim(),
        input.spaceType,
        input.areaSqFt ?? null,
        input.isExclusive === false ? 0 : 1,
        input.effectiveFrom,
        input.effectiveTo ?? null,
        stringifyJson(input.geometryGeoJson ?? null),
        stringifyJson(input.floorplanOverlayJson ?? null),
        now,
        now,
      ],
    );
    const created = mapSpace((await tx.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]))!);
    await writeAudit(tx, {
      actor,
      action: "space.create",
      targetType: "space",
      targetId: id,
      holdingEntityId: entityId,
      category: "asset",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function patchSpace(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Partial<{
    parentSpaceId: string | null;
    code: string;
    name: string;
    spaceType: string;
    areaSqFt: number | null;
    isExclusive: boolean;
    status: "active" | "retired";
    effectiveFrom: string;
    effectiveTo: string | null;
    geometryGeoJson: unknown;
    floorplanOverlayJson: unknown;
  }>,
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const existing = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]);
  if (!existing) {
    throw notFound("Space not found");
  }
  const entityId = await assetEntityId(db, String(existing.asset_id));
  assertEntityVisible(actor, entityId);
  const parentSpaceId = input.parentSpaceId === undefined ? (existing.parent_space_id as string | null) : input.parentSpaceId;
  await assertParent(db, String(existing.asset_id), parentSpaceId, id);
  return db.transaction(async (tx) => {
    await tx.run(
      `UPDATE spaces SET parent_space_id = ?, code = ?, name = ?, space_type = ?, area_sq_ft = ?,
        is_exclusive = ?, status = ?, effective_from = ?, effective_to = ?, geometry_geojson = ?,
        floorplan_overlay_json = ?, updated_at = ? WHERE id = ?`,
      [
        parentSpaceId,
        input.code?.trim() || String(existing.code),
        input.name?.trim() || String(existing.name),
        input.spaceType ?? existing.space_type,
        input.areaSqFt === undefined ? existing.area_sq_ft : input.areaSqFt,
        input.isExclusive === undefined ? existing.is_exclusive : input.isExclusive ? 1 : 0,
        input.status ?? existing.status,
        input.effectiveFrom ?? existing.effective_from,
        input.effectiveTo === undefined ? existing.effective_to : input.effectiveTo,
        input.geometryGeoJson === undefined ? existing.geometry_geojson : stringifyJson(input.geometryGeoJson),
        input.floorplanOverlayJson === undefined
          ? existing.floorplan_overlay_json
          : stringifyJson(input.floorplanOverlayJson),
        nowIso(),
        id,
      ],
    );
    const updated = mapSpace((await tx.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]))!);
    await writeAudit(tx, {
      actor,
      action: "space.update",
      targetType: "space",
      targetId: id,
      holdingEntityId: entityId,
      category: "asset",
      before: mapSpace(existing),
      after: updated,
      correlationId,
    });
    return updated;
  });
}

export async function spaceTree(db: DbAdapter, actor: AuthUser, assetId: string) {
  requireCapability(actor.role, "view");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE asset_id = ? ORDER BY code",
    [assetId],
  );
  const nodes = rows.map((row) => ({ ...mapSpace(row), children: [] as ReturnType<typeof mapSpace>[] }));
  const byId = new Map(nodes.map((node) => [String(node.id), node]));
  const roots: typeof nodes = [];
  for (const node of nodes) {
    if (node.parentSpaceId && byId.has(String(node.parentSpaceId))) {
      byId.get(String(node.parentSpaceId))!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return { assetId, items: roots };
}

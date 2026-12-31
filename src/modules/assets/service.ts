import type { DbAdapter } from "../../db/adapter.js";
import { asBool, parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertCurrency } from "../../money.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

export function mapAsset(row: Record<string, unknown>) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    name: row.name,
    address: row.address,
    assetClass: row.asset_class,
    currency: row.currency,
    notes: row.notes,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapSpace(row: Record<string, unknown>) {
  return {
    id: row.id,
    assetId: row.asset_id,
    parentSpaceId: row.parent_space_id,
    code: row.code,
    name: row.name,
    spaceType: row.space_type,
    areaSqFt: row.area_sq_ft === null || row.area_sq_ft === undefined ? null : Number(row.area_sq_ft),
    isExclusive: asBool(row.is_exclusive),
    status: row.status,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    geometryGeoJson: parseJsonColumn(row.geometry_geojson),
    floorplanOverlayJson: parseJsonColumn(row.floorplan_overlay_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function assetEntityId(db: DbAdapter, assetId: string): Promise<string> {
  const asset = await db.get<{ holding_entity_id: string }>(
    "SELECT holding_entity_id FROM assets WHERE id = ?",
    [assetId],
  );
  if (!asset) {
    throw notFound("Asset not found");
  }
  return asset.holding_entity_id;
}

export async function assertParent(
  db: DbAdapter,
  assetId: string,
  parentSpaceId: string | null | undefined,
  spaceId?: string,
): Promise<void> {
  if (!parentSpaceId) {
    return;
  }
  if (spaceId && parentSpaceId === spaceId) {
    throw conflict("A space cannot be its own parent");
  }
  const parent = await db.get<{ id: string; asset_id: string; parent_space_id: string | null }>(
    "SELECT id, asset_id, parent_space_id FROM spaces WHERE id = ?",
    [parentSpaceId],
  );
  if (!parent) {
    throw badRequest("Parent space not found");
  }
  if (parent.asset_id !== assetId) {
    throw conflict("Parent space must belong to the same asset");
  }
  let cursor: string | null = parent.parent_space_id;
  const seen = new Set<string>([parent.id]);
  while (cursor) {
    if (spaceId && cursor === spaceId) {
      throw conflict("Space nesting cannot create a cycle");
    }
    if (seen.has(cursor)) {
      throw conflict("Space nesting cannot create a cycle");
    }
    seen.add(cursor);
    const next = await db.get<{ parent_space_id: string | null }>(
      "SELECT parent_space_id FROM spaces WHERE id = ?",
      [cursor],
    );
    cursor = next?.parent_space_id ?? null;
  }
}

export async function listAssets(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  holdingEntityId?: string,
) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const extra = holdingEntityId ? " AND holding_entity_id = ?" : "";
  const params = holdingEntityId ? [...filter.params, holdingEntityId] : filter.params;
  const totalRow = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM assets WHERE ${filter.sql}${extra}`,
    params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM assets WHERE ${filter.sql}${extra} ORDER BY name LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapAsset), Number(totalRow?.n ?? 0), page);
}

export async function getAsset(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [id]);
  if (!row) {
    throw notFound("Asset not found");
  }
  assertEntityVisible(actor, String(row.holding_entity_id));
  const { currentAssetVersion } = await import("../atlas/versions.js");
  const version = await currentAssetVersion(db, id);
  const located = Boolean(version?.pin || version?.boundary);
  const payload = {
    ...mapAsset(row),
    spatialVersion: version?.versionNumber ?? 1,
    pin: version?.pin ?? null,
    boundary: version?.boundary ?? null,
    mapLocation: located,
    hasLocation: located,
  };
  const { withDossierVault, operationsSummary } = await import("../vault/dossier.js");
  return {
    ...(await withDossierVault(db, actor, "asset", id, payload)),
    operations: await operationsSummary(db, actor, { assetId: id }),
  };
}

export async function createAsset(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    name: string;
    address?: string | null;
    assetClass: string;
    currency?: string;
    notes?: string | null;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const entity = await db.get("SELECT id FROM holding_entities WHERE id = ?", [input.holdingEntityId]);
  if (!entity) {
    throw badRequest("Unknown holding entity");
  }
  assertEntityVisible(actor, input.holdingEntityId);
  const currency = assertCurrency(input.currency);
  return db.transaction(async (tx) => {
    const id = newId();
    const now = nowIso();
    await tx.run(
      `INSERT INTO assets (
        id, holding_entity_id, name, address, asset_class, currency, notes, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      [
        id,
        input.holdingEntityId,
        input.name.trim(),
        input.address ?? null,
        input.assetClass.trim(),
        currency,
        input.notes ?? null,
        now,
        now,
      ],
    );
    const created = mapAsset((await tx.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [id]))!);
    const { insertInitialAssetVersion } = await import("../atlas/versions.js");
    await insertInitialAssetVersion(tx, id, actor.id, now.slice(0, 10));
    await writeAudit(tx, {
      actor,
      action: "asset.create",
      targetType: "asset",
      targetId: id,
      holdingEntityId: input.holdingEntityId,
      category: "asset",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function patchAsset(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Partial<{
    name: string;
    address: string | null;
    assetClass: string;
    currency: string;
    notes: string | null;
    status: string;
  }>,
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const existing = await db.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [id]);
  if (!existing) {
    throw notFound("Asset not found");
  }
  assertEntityVisible(actor, String(existing.holding_entity_id));
  return db.transaction(async (tx) => {
    await tx.run(
      `UPDATE assets SET name = ?, address = ?, asset_class = ?, currency = ?, notes = ?, status = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.name?.trim() || String(existing.name),
        input.address === undefined ? existing.address : input.address,
        input.assetClass?.trim() || String(existing.asset_class),
        input.currency ? assertCurrency(input.currency) : existing.currency,
        input.notes === undefined ? existing.notes : input.notes,
        input.status ?? existing.status,
        nowIso(),
        id,
      ],
    );
    const updated = mapAsset((await tx.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [id]))!);
    await writeAudit(tx, {
      actor,
      action: "asset.update",
      targetType: "asset",
      targetId: id,
      holdingEntityId: String(existing.holding_entity_id),
      category: "asset",
      before: mapAsset(existing),
      after: updated,
      correlationId,
    });
    return updated;
  });
}

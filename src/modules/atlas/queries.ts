import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assetEntityId, mapAsset, mapSpace } from "../assets/service.js";
import { bboxIntersects, parseOptionalGeometry, type GeoJson } from "./geometry.js";
import { utcToday, inHalfOpen } from "./dates.js";
import { ancestorIds, listPredecessors, listSuccessors } from "./lineage.js";
import { occupancyStatus } from "./occupancy-lineage.js";
import { assetAreaSqFt, assetDisplayOccupancy, displayOccupancy, occupancyMatchesFilter, rollupAreaSqFt } from "./rollups.js";
import { assetVersionAsOf, listAssetVersions, listSpaceVersions, spaceVersionAsOf } from "./versions.js";

export interface AtlasFilters {
  portfolioId?: string;
  holdingEntityId?: string;
  assetId?: string;
  spaceType?: string;
  occupancy?: string;
  q?: string;
  bbox?: string;
  asOf?: string;
}

function parseBbox(value?: string): [number, number, number, number] | null {
  if (!value) return null;
  const parts = value.split(",").map(Number);
  if (parts.length !== 4 || parts.some((item) => !Number.isFinite(item))) {
    throw badRequest("bbox must be minLon,minLat,maxLon,maxLat");
  }
  return parts as [number, number, number, number];
}

function asOfDate(filters: AtlasFilters): string {
  return filters.asOf && /^\d{4}-\d{2}-\d{2}$/.test(filters.asOf) ? filters.asOf : utcToday();
}

async function tenantName(db: DbAdapter, spaceId: string, asOf: string): Promise<string | null> {
  const row = await db.get<{ display_name: string }>(
    `SELECT p.display_name FROM agreement_spaces x
     JOIN agreements a ON a.id = x.agreement_id
     JOIN agreement_parties ap ON ap.agreement_id = a.id
     JOIN parties p ON p.id = ap.party_id
     WHERE x.space_id = ? AND a.status = 'active' AND a.start_date <= ? AND (a.end_date IS NULL OR a.end_date >= ?)
       AND ap.role IN ('occupant', 'co_tenant')
     LIMIT 1`,
    [spaceId, asOf, asOf],
  );
  if (row?.display_name) {
    return row.display_name;
  }
  const continuity = await db.get<{ display_name: string }>(
    `SELECT p.display_name FROM space_lineage_continuity c
     JOIN agreements a ON a.id = c.agreement_id
     JOIN agreement_parties ap ON ap.agreement_id = a.id
     JOIN parties p ON p.id = ap.party_id
     WHERE c.successor_space_id = ? AND a.status = 'active' AND a.start_date <= ? AND (a.end_date IS NULL OR a.end_date >= ?)
       AND ap.role IN ('occupant', 'co_tenant')
     LIMIT 1`,
    [spaceId, asOf, asOf],
  );
  return continuity?.display_name ?? null;
}

export async function atlasFeatures(db: DbAdapter, actor: AuthUser, page: PageQuery, filters: AtlasFilters) {
  requireCapability(actor.role, "view");
  const asOf = asOfDate(filters);
  const bbox = parseBbox(filters.bbox);
  const entity = entityFilterSql(actor, "a.holding_entity_id");
  const assets = await db.all<Record<string, unknown>>(
    `SELECT a.*, e.portfolio_id, e.legal_name FROM assets a
     JOIN holding_entities e ON e.id = a.holding_entity_id
     WHERE ${entity.sql} ORDER BY a.name`,
    entity.params,
  );
  const features = [];
  const unlocated = [];
  let occupied = 0;
  let vacant = 0;
  for (const asset of assets) {
    if (filters.holdingEntityId && asset.holding_entity_id !== filters.holdingEntityId) continue;
    if (filters.portfolioId && asset.portfolio_id !== filters.portfolioId) continue;
    if (filters.assetId && asset.id !== filters.assetId) continue;
    const version = await assetVersionAsOf(db, String(asset.id), asOf);
    let pin: GeoJson | null = null;
    let boundary: GeoJson | null = null;
    try {
      pin = parseOptionalGeometry(version?.pin ?? null, "pin");
    } catch {
      pin = null;
    }
    try {
      boundary = parseOptionalGeometry(version?.boundary ?? null, "boundary");
    } catch {
      boundary = null;
    }
    const spaces = await db.all<Record<string, unknown>>("SELECT * FROM spaces WHERE asset_id = ?", [asset.id]);
    const layoutSpaces = spaces.filter((space) =>
      inHalfOpen(String(space.effective_from), (space.effective_to as string | null) ?? null, asOf),
    );
    const assetDisplay = await assetDisplayOccupancy(db, String(asset.id), asOf);
    const assetStatus = assetDisplay.occupancy;
    for (const space of layoutSpaces) {
      if (filters.spaceType && space.space_type !== filters.spaceType) continue;
      const display = await displayOccupancy(db, String(space.id), asOf);
      const status = display.occupancy;
      const spaceVersion = await spaceVersionAsOf(db, String(space.id), asOf);
      let geometry: GeoJson | null = null;
      try {
        geometry = parseOptionalGeometry(spaceVersion?.geometry ?? parseJsonColumn(space.geometry_geojson), "boundary");
      } catch {
        geometry = null;
      }
      const tenant = display.directTenant ?? display.tenantSummary ?? (await tenantName(db, String(space.id), asOf));
      const hay = `${asset.name} ${space.code} ${space.name} ${tenant ?? ""}`.toLowerCase();
      if (filters.q && !hay.includes(filters.q.toLowerCase())) continue;
      if (!occupancyMatchesFilter(status, filters.occupancy) && filters.occupancy !== status) continue;
      if (bbox && geometry && !bboxIntersects(geometry, bbox) && pin && !bboxIntersects(pin, bbox)) continue;
      features.push({
        type: "Feature",
        id: `space:${space.id}`,
        geometry: geometry ?? pin,
        properties: {
          kind: "space",
          id: space.id,
          assetId: asset.id,
          code: space.code,
          name: space.name,
          spaceType: space.space_type,
          areaSqFt: space.area_sq_ft,
          totalAreaSqFt: await rollupAreaSqFt(db, String(space.id), asOf),
          status,
          occupancy: status,
          occupiedDescendants: display.occupiedDescendants,
          totalDescendants: display.totalDescendants,
          tenantSummary: display.tenantSummary,
          retired: space.status === "retired",
          tenant,
          hasLocation: Boolean(geometry || pin || boundary),
        },
      });
      if (status === "vacant") vacant += 1;
      else occupied += 1;
    }
    const located = Boolean(pin || boundary);
    if (!located) {
      unlocated.push({ id: asset.id, name: asset.name, holdingEntityId: asset.holding_entity_id });
    }
    const assetHay = `${asset.name} ${asset.legal_name}`.toLowerCase();
    if (filters.q && !assetHay.includes(filters.q.toLowerCase()) && !layoutSpaces.some((space) => `${space.code} ${space.name}`.toLowerCase().includes(filters.q!.toLowerCase()))) {
      continue;
    }
    if (bbox && located && !bboxIntersects(boundary ?? pin, bbox)) continue;
    features.push({
      type: "Feature",
      id: `asset:${asset.id}`,
      geometry: boundary ?? pin,
      properties: {
        kind: "asset",
        id: asset.id,
        name: asset.name,
        holdingEntityId: asset.holding_entity_id,
        status: assetStatus,
        occupancy: assetStatus,
        occupiedDescendants: assetDisplay.occupiedDescendants,
        totalDescendants: assetDisplay.totalDescendants,
        tenantSummary: assetDisplay.tenantSummary,
        tenant: assetDisplay.tenantNames.length > 1 ? `${assetDisplay.tenantNames.length} tenants` : assetDisplay.directTenant,
        totalAreaSqFt: await assetAreaSqFt(db, String(asset.id), asOf),
        hasLocation: located,
        currency: asset.currency,
      },
    });
  }
  const sliced = features.slice(page.offset, page.offset + page.limit);
  return {
    type: "FeatureCollection",
    features: sliced,
    total: features.length,
    limit: page.limit,
    offset: page.offset,
    unlocated,
    counts: { occupied, vacant, assets: assets.length, features: features.length },
    asOf,
  };
}

export async function atlasHierarchy(db: DbAdapter, actor: AuthUser, filters: AtlasFilters) {
  requireCapability(actor.role, "view");
  const asOf = asOfDate(filters);
  const entity = entityFilterSql(actor, "a.holding_entity_id");
  const assets = await db.all<Record<string, unknown>>(
    `SELECT a.* FROM assets a WHERE ${entity.sql} ORDER BY a.name`,
    entity.params,
  );
  const items = [];
  for (const asset of assets) {
    if (filters.holdingEntityId && asset.holding_entity_id !== filters.holdingEntityId) continue;
    if (filters.assetId && asset.id !== filters.assetId) continue;
    const version = await assetVersionAsOf(db, String(asset.id), asOf);
    const spaces = await db.all<Record<string, unknown>>("SELECT * FROM spaces WHERE asset_id = ? ORDER BY code", [asset.id]);
    const rows = [];
    for (const space of spaces) {
      if (!inHalfOpen(String(space.effective_from), (space.effective_to as string | null) ?? null, asOf)) continue;
      if (filters.spaceType && space.space_type !== filters.spaceType) continue;
      const display = await displayOccupancy(db, String(space.id), asOf);
      const status = display.occupancy;
      if (!occupancyMatchesFilter(status, filters.occupancy) && filters.occupancy !== status) continue;
      const tenant = display.directTenant ?? display.tenantSummary ?? (await tenantName(db, String(space.id), asOf));
      if (filters.q) {
        const hay = `${asset.name} ${space.code} ${space.name} ${tenant ?? ""}`.toLowerCase();
        if (!hay.includes(filters.q.toLowerCase())) continue;
      }
      rows.push({
        ...mapSpace(space),
        statusLabel: space.status === "retired" ? "retired" : status,
        occupancy: status,
        occupiedDescendants: display.occupiedDescendants,
        totalDescendants: display.totalDescendants,
        tenantSummary: display.tenantSummary,
        totalAreaSqFt: await rollupAreaSqFt(db, String(space.id), asOf),
        tenant,
        parentSpaceId: space.parent_space_id,
      });
    }
    const assetDisplay = await assetDisplayOccupancy(db, String(asset.id), asOf);
    items.push({
      asset: {
        ...mapAsset(asset),
        hasLocation: Boolean(version?.pin || version?.boundary),
        totalAreaSqFt: await assetAreaSqFt(db, String(asset.id), asOf),
        occupancy: assetDisplay.occupancy,
        occupancySummary: assetDisplay.tenantSummary,
        tenantSummary: assetDisplay.tenantSummary,
        tenant: assetDisplay.tenantNames.length > 1 ? `${assetDisplay.tenantNames.length} tenants` : assetDisplay.directTenant,
      },
      spaces: rows,
    });
  }
  return { asOf, items };
}

async function resolveSpaceLocation(db: DbAdapter, spaceId: string, asOf: string) {
  let cursor: string | null = spaceId;
  while (cursor) {
    const space: Record<string, unknown> | undefined = await db.get("SELECT * FROM spaces WHERE id = ?", [cursor]);
    if (!space) break;
    const version = await spaceVersionAsOf(db, cursor, asOf);
    if (version?.geometry) {
      return { located: true, geometry: version.geometry, resolvedFrom: cursor === spaceId ? "space" : "ancestor", assetId: space.asset_id };
    }
    cursor = (space.parent_space_id as string | null) ?? null;
    if (!cursor) {
      const assetVersion = await assetVersionAsOf(db, String(space.asset_id), asOf);
      if (assetVersion?.pin || assetVersion?.boundary) {
        return {
          located: true,
          geometry: assetVersion.boundary ?? assetVersion.pin,
          resolvedFrom: "asset",
          assetId: space.asset_id,
        };
      }
      return { located: false, geometry: null, resolvedFrom: null, assetId: space.asset_id };
    }
  }
  return { located: false, geometry: null, resolvedFrom: null, assetId: null };
}

export async function atlasLocate(
  db: DbAdapter,
  actor: AuthUser,
  type: string,
  id: string,
  asOf?: string,
): Promise<{ type: string; id: string; name: unknown; targets: Array<Record<string, unknown>> }> {
  requireCapability(actor.role, "view");
  const date = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : utcToday();
  if (type === "asset") {
    const asset = await db.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [id]);
    if (!asset) throw notFound();
    assertEntityVisible(actor, String(asset.holding_entity_id));
    const version = await assetVersionAsOf(db, id, date);
    return {
      type,
      id,
      name: asset.name,
      targets: [{ kind: "asset", id, located: Boolean(version?.pin || version?.boundary), geometry: version?.boundary ?? version?.pin ?? null }],
    };
  }
  if (type === "space") {
    const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]);
    if (!space) throw notFound();
    const entityId = await assetEntityId(db, String(space.asset_id));
    assertEntityVisible(actor, entityId);
    const location = await resolveSpaceLocation(db, id, date);
    return { type, id, name: `${space.code} ${space.name}`, targets: [{ kind: "space", id, ...location }] };
  }
  if (type === "agreement") {
    const agreement = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [id]);
    if (!agreement) throw notFound();
    assertEntityVisible(actor, String(agreement.holding_entity_id));
    const spaces = await db.all<{ space_id: string }>("SELECT space_id FROM agreement_spaces WHERE agreement_id = ?", [id]);
    const continuity = await db.all<{ successor_space_id: string }>(
      "SELECT successor_space_id FROM space_lineage_continuity WHERE agreement_id = ?",
      [id],
    );
    const ids = [...new Set([...spaces.map((row) => row.space_id), ...continuity.map((row) => row.successor_space_id)])];
    const targets = [];
    for (const spaceId of ids) {
      targets.push({ kind: "space", id: spaceId, ...(await resolveSpaceLocation(db, spaceId, date)) });
    }
    return { type, id, name: agreement.code, targets };
  }
  if (type === "party") {
    const party = await db.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [id]);
    if (!party) throw notFound();
    const agreements = await db.all<{ agreement_id: string; holding_entity_id: string }>(
      `SELECT a.id AS agreement_id, a.holding_entity_id FROM agreement_parties ap
       JOIN agreements a ON a.id = ap.agreement_id WHERE ap.party_id = ?`,
      [id],
    );
    const visible = agreements.filter((row) => {
      try {
        assertEntityVisible(actor, row.holding_entity_id);
        return true;
      } catch {
        return false;
      }
    });
    if (visible.length === 0) {
      const role = await db.get("SELECT id FROM party_roles WHERE party_id = ?", [id]);
      if (!role) throw notFound();
    }
    const targets = [];
    for (const agreement of visible) {
      const locatedAgreement = await atlasLocate(db, actor, "agreement", agreement.agreement_id, date);
      targets.push(...locatedAgreement.targets);
    }
    return { type, id, name: party.display_name, targets };
  }
  throw badRequest("type must be asset, space, party, or agreement");
}

export async function assetSpatialHistory(db: DbAdapter, actor: AuthUser, assetId: string) {
  requireCapability(actor.role, "view");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  return { assetId, versions: await listAssetVersions(db, assetId) };
}

export async function spaceSpatialHistory(db: DbAdapter, actor: AuthUser, spaceId: string) {
  requireCapability(actor.role, "view");
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  if (!space) throw notFound("Space not found");
  const entityId = await assetEntityId(db, String(space.asset_id));
  assertEntityVisible(actor, entityId);
  const operations = await db.all<Record<string, unknown>>(
    `SELECT o.* FROM space_operations o
     JOIN space_lineage l ON l.operation_id = o.id
     WHERE l.predecessor_space_id = ? OR l.successor_space_id = ?
     ORDER BY o.created_at`,
    [spaceId, spaceId],
  );
  const continuity = await db.all<Record<string, unknown>>(
    `SELECT c.* FROM space_lineage_continuity c
     JOIN space_lineage l ON l.operation_id = c.operation_id
     WHERE l.predecessor_space_id = ? OR c.successor_space_id = ?`,
    [spaceId, spaceId],
  );
  return {
    spaceId,
    versions: await listSpaceVersions(db, spaceId),
    predecessors: await listPredecessors(db, spaceId),
    successors: await listSuccessors(db, spaceId),
    operations,
    continuity,
  };
}

export async function spaceFinancialHistory(db: DbAdapter, actor: AuthUser, spaceId: string) {
  requireCapability(actor.role, "view");
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  if (!space) throw notFound("Space not found");
  const entityId = await assetEntityId(db, String(space.asset_id));
  assertEntityVisible(actor, entityId);
  const ids = [spaceId, ...(await ancestorIds(db, spaceId))];
  const lineage = await db.all<{ predecessor_space_id: string; successor_space_id: string }>(
    "SELECT predecessor_space_id, successor_space_id FROM space_lineage",
  );
  const related = new Set<string>([spaceId]);
  const queue = [spaceId];
  while (queue.length) {
    const current = queue.pop()!;
    for (const row of lineage) {
      if (row.predecessor_space_id === current && !related.has(row.successor_space_id)) {
        related.add(row.successor_space_id);
        queue.push(row.successor_space_id);
      }
      if (row.successor_space_id === current && !related.has(row.predecessor_space_id)) {
        related.add(row.predecessor_space_id);
        queue.push(row.predecessor_space_id);
      }
    }
  }
  void ids;
  const placeholders = [...related].map(() => "?").join(", ");
  const params = [...related];
  const lines = await db.all<Record<string, unknown>>(
    `SELECT id, entry_id, space_id, debit_cents, credit_cents FROM journal_lines WHERE space_id IN (${placeholders})`,
    params,
  );
  const charges = await db.all<Record<string, unknown>>(
    `SELECT id, agreement_id, space_id, amount_cents, currency FROM charges WHERE space_id IN (${placeholders})`,
    params,
  );
  const expenses = await db.all<Record<string, unknown>>(
    `SELECT id, space_id, amount_cents, currency FROM expenses WHERE space_id IN (${placeholders})`,
    params,
  );
  const uniq = (rows: Array<Record<string, unknown>>) => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      const id = String(row.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  };
  return { spaceId, journalLines: uniq(lines), charges: uniq(charges), expenses: uniq(expenses) };
}

export async function agreementFootprints(db: DbAdapter, actor: AuthUser, agreementId: string) {
  requireCapability(actor.role, "view");
  const agreement = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
  if (!agreement) throw notFound("Agreement not found");
  assertEntityVisible(actor, String(agreement.holding_entity_id));
  const rows = await db.all<Record<string, unknown>>(
    `SELECT f.*, v.geometry_geojson, v.area_sq_ft, v.version_number, s.code, s.name
     FROM agreement_space_footprints f
     JOIN space_spatial_versions v ON v.id = f.space_spatial_version_id
     JOIN spaces s ON s.id = f.space_id
     WHERE f.agreement_id = ?`,
    [agreementId],
  );
  return {
    agreementId,
    items: rows.map((row) => ({
      spaceId: row.space_id,
      code: row.code,
      name: row.name,
      versionNumber: Number(row.version_number),
      geometry: parseJsonColumn(row.geometry_geojson),
      areaSqFt: row.area_sq_ft,
      backfilled: Number(row.backfilled) === 1,
      note:
        Number(row.backfilled) === 1
          ? "Footprint recorded from the initial layout captured when map history began; earlier boundary changes were not tracked."
          : null,
      capturedAt: row.captured_at,
    })),
  };
}

export { pageResult };

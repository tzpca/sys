import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { apiError } from "../../errors.js";
import { utcToday, inHalfOpen } from "./dates.js";
import {
  exclusiveOverlapRejected,
  geometryContains,
  parseOptionalGeometry,
  type GeoJson,
} from "./geometry.js";
import { assetVersionAsOf, spaceVersionAsOf } from "./versions.js";

export async function nearestContainerGeometry(
  db: DbAdapter,
  spaceId: string,
  asOf = utcToday(),
): Promise<GeoJson | null> {
  const space = await db.get<{ parent_space_id: string | null; asset_id: string }>(
    "SELECT parent_space_id, asset_id FROM spaces WHERE id = ?",
    [spaceId],
  );
  if (!space) {
    return null;
  }
  let parentId = space.parent_space_id;
  while (parentId) {
    const version = await spaceVersionAsOf(db, parentId, asOf);
    const geometry = parseOptionalGeometry(version?.geometry ?? null, "boundary");
    if (geometry) {
      return geometry;
    }
    const parent = await db.get<{ parent_space_id: string | null }>("SELECT parent_space_id FROM spaces WHERE id = ?", [
      parentId,
    ]);
    parentId = parent?.parent_space_id ?? null;
  }
  const asset = await assetVersionAsOf(db, space.asset_id, asOf);
  return parseOptionalGeometry(asset?.boundary ?? null, "boundary");
}

export async function assertChildContained(
  db: DbAdapter,
  spaceId: string,
  geometry: GeoJson | null,
  asOf = utcToday(),
): Promise<void> {
  if (!geometry || geometry.type === "Point") {
    return;
  }
  const container = await nearestContainerGeometry(db, spaceId, asOf);
  if (container && !geometryContains(container, geometry, true)) {
    throw apiError(400, "geometry_outside_parent", "Child boundary lies outside the parent beyond 0.5 m");
  }
}

export async function assertExclusiveSiblings(
  db: DbAdapter,
  input: {
    spaceId?: string;
    assetId: string;
    parentSpaceId: string | null;
    isExclusive: boolean;
    geometry: GeoJson | null;
    asOf?: string;
  },
): Promise<void> {
  if (!input.isExclusive || !input.geometry || input.geometry.type === "Point") {
    return;
  }
  const asOf = input.asOf ?? utcToday();
  const siblings = await db.all<Record<string, unknown>>(
    `SELECT * FROM spaces WHERE asset_id = ? AND ${input.parentSpaceId ? "parent_space_id = ?" : "parent_space_id IS NULL"}`,
    input.parentSpaceId ? [input.assetId, input.parentSpaceId] : [input.assetId],
  );
  for (const sibling of siblings) {
    if (input.spaceId && sibling.id === input.spaceId) {
      continue;
    }
    if (!inHalfOpen(String(sibling.effective_from), (sibling.effective_to as string | null) ?? null, asOf)) {
      continue;
    }
    if (Number(sibling.is_exclusive) !== 1) {
      continue;
    }
    const version = await spaceVersionAsOf(db, String(sibling.id), asOf);
    const other = parseOptionalGeometry(version?.geometry ?? parseJsonColumn(sibling.geometry_geojson), "boundary");
    if (other && exclusiveOverlapRejected(input.geometry, other)) {
      throw apiError(400, "geometry_overlap_sibling", "Exclusive sibling spaces overlap by more than 1 m²");
    }
  }
}

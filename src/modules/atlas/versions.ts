import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { newId, nowIso } from "../../ids.js";
import { utcToday } from "./dates.js";

export interface AssetVersion {
  id: string;
  assetId: string;
  versionNumber: number;
  pin: unknown;
  boundary: unknown;
  effectiveFrom: string;
  effectiveTo: string | null;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface SpaceVersion {
  id: string;
  spaceId: string;
  versionNumber: number;
  parentSpaceId: string | null;
  areaSqFt: number | null;
  isExclusive: boolean;
  geometry: unknown;
  floorplanId: string | null;
  floorplanGeometry: unknown;
  effectiveFrom: string;
  effectiveTo: string | null;
  changeKind: string;
  operationId: string | null;
  actorUserId: string | null;
  reason: string | null;
  createdAt: string;
}

function mapAssetVersion(row: Record<string, unknown>): AssetVersion {
  return {
    id: String(row.id),
    assetId: String(row.asset_id),
    versionNumber: Number(row.version_number),
    pin: parseJsonColumn(row.pin_geojson),
    boundary: parseJsonColumn(row.boundary_geojson),
    effectiveFrom: String(row.effective_from),
    effectiveTo: (row.effective_to as string | null) ?? null,
    actorUserId: (row.actor_user_id as string | null) ?? null,
    reason: (row.reason as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapSpaceVersion(row: Record<string, unknown>): SpaceVersion {
  return {
    id: String(row.id),
    spaceId: String(row.space_id),
    versionNumber: Number(row.version_number),
    parentSpaceId: (row.parent_space_id as string | null) ?? null,
    areaSqFt: row.area_sq_ft === null || row.area_sq_ft === undefined ? null : Number(row.area_sq_ft),
    isExclusive: Number(row.is_exclusive) === 1,
    geometry: parseJsonColumn(row.geometry_geojson),
    floorplanId: (row.floorplan_id as string | null) ?? null,
    floorplanGeometry: parseJsonColumn(row.floorplan_geometry_json),
    effectiveFrom: String(row.effective_from),
    effectiveTo: (row.effective_to as string | null) ?? null,
    changeKind: String(row.change_kind),
    operationId: (row.operation_id as string | null) ?? null,
    actorUserId: (row.actor_user_id as string | null) ?? null,
    reason: (row.reason as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

export async function currentAssetVersion(db: DbAdapter, assetId: string): Promise<AssetVersion | null> {
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM asset_spatial_versions WHERE asset_id = ? AND effective_to IS NULL ORDER BY version_number DESC LIMIT 1",
    [assetId],
  );
  return row ? mapAssetVersion(row) : null;
}

export async function currentSpaceVersion(db: DbAdapter, spaceId: string): Promise<SpaceVersion | null> {
  const row = await db.get<Record<string, unknown>>(
    "SELECT * FROM space_spatial_versions WHERE space_id = ? AND effective_to IS NULL ORDER BY version_number DESC LIMIT 1",
    [spaceId],
  );
  return row ? mapSpaceVersion(row) : null;
}

export async function assetVersionAsOf(db: DbAdapter, assetId: string, asOf: string): Promise<AssetVersion | null> {
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM asset_spatial_versions WHERE asset_id = ? ORDER BY version_number",
    [assetId],
  );
  if (rows.length === 0) {
    return null;
  }
  const match = rows.find((row) => {
    const from = String(row.effective_from);
    const to = (row.effective_to as string | null) ?? null;
    return from <= asOf && (to == null || asOf < to);
  });
  return mapAssetVersion(match ?? rows[0]);
}

export async function spaceVersionAsOf(db: DbAdapter, spaceId: string, asOf: string): Promise<SpaceVersion | null> {
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM space_spatial_versions WHERE space_id = ? ORDER BY version_number",
    [spaceId],
  );
  if (rows.length === 0) {
    return null;
  }
  const match = rows.find((row) => {
    const from = String(row.effective_from);
    const to = (row.effective_to as string | null) ?? null;
    return from <= asOf && (to == null || asOf < to);
  });
  return mapSpaceVersion(match ?? rows[0]);
}

export async function listAssetVersions(db: DbAdapter, assetId: string): Promise<AssetVersion[]> {
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM asset_spatial_versions WHERE asset_id = ? ORDER BY version_number",
    [assetId],
  );
  return rows.map(mapAssetVersion);
}

export async function listSpaceVersions(db: DbAdapter, spaceId: string): Promise<SpaceVersion[]> {
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM space_spatial_versions WHERE space_id = ? ORDER BY version_number",
    [spaceId],
  );
  return rows.map(mapSpaceVersion);
}

export async function insertInitialAssetVersion(
  db: DbAdapter,
  assetId: string,
  actorUserId: string | null,
  effectiveFrom = utcToday(),
): Promise<void> {
  const existing = await currentAssetVersion(db, assetId);
  if (existing) {
    return;
  }
  await db.run(
    `INSERT INTO asset_spatial_versions (
      id, asset_id, version_number, pin_geojson, boundary_geojson, effective_from, effective_to,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, 1, NULL, NULL, ?, NULL, ?, NULL, ?)`,
    [newId(), assetId, effectiveFrom, actorUserId, nowIso()],
  );
}

export async function insertInitialSpaceVersion(
  db: DbAdapter,
  input: {
    spaceId: string;
    parentSpaceId: string | null;
    areaSqFt: number | null;
    isExclusive: boolean;
    geometry: unknown;
    actorUserId: string | null;
    effectiveFrom: string;
  },
): Promise<string> {
  const id = newId();
  await db.run(
    `INSERT INTO space_spatial_versions (
      id, space_id, version_number, parent_space_id, area_sq_ft, is_exclusive, geometry_geojson,
      floorplan_id, floorplan_geometry_json, effective_from, effective_to, change_kind, operation_id,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, 1, ?, ?, ?, ?, NULL, NULL, ?, NULL, 'initial', NULL, ?, NULL, ?)`,
    [
      id,
      input.spaceId,
      input.parentSpaceId,
      input.areaSqFt,
      input.isExclusive ? 1 : 0,
      stringifyJson(input.geometry ?? null),
      input.effectiveFrom,
      input.actorUserId,
      nowIso(),
    ],
  );
  return id;
}

export async function appendAssetVersion(
  db: DbAdapter,
  input: {
    assetId: string;
    pin: unknown;
    boundary: unknown;
    actorUserId: string;
    reason: string | null;
    effectiveFrom: string;
  },
): Promise<AssetVersion> {
  const current = await currentAssetVersion(db, input.assetId);
  const nextNumber = (current?.versionNumber ?? 0) + 1;
  if (current) {
    await db.run("UPDATE asset_spatial_versions SET effective_to = ? WHERE id = ?", [input.effectiveFrom, current.id]);
  }
  const id = newId();
  await db.run(
    `INSERT INTO asset_spatial_versions (
      id, asset_id, version_number, pin_geojson, boundary_geojson, effective_from, effective_to,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    [
      id,
      input.assetId,
      nextNumber,
      stringifyJson(input.pin ?? null),
      stringifyJson(input.boundary ?? null),
      input.effectiveFrom,
      input.actorUserId,
      input.reason,
      nowIso(),
    ],
  );
  return (await currentAssetVersion(db, input.assetId))!;
}

export async function appendSpaceVersion(
  db: DbAdapter,
  input: {
    spaceId: string;
    parentSpaceId: string | null;
    areaSqFt: number | null;
    isExclusive: boolean;
    geometry: unknown;
    floorplanId: string | null;
    floorplanGeometry: unknown;
    changeKind: string;
    operationId?: string | null;
    actorUserId: string | null;
    reason: string | null;
    effectiveFrom: string;
  },
): Promise<SpaceVersion> {
  const current = await currentSpaceVersion(db, input.spaceId);
  const nextNumber = (current?.versionNumber ?? 0) + 1;
  if (current) {
    await db.run("UPDATE space_spatial_versions SET effective_to = ? WHERE id = ?", [input.effectiveFrom, current.id]);
  }
  await db.run(
    `INSERT INTO space_spatial_versions (
      id, space_id, version_number, parent_space_id, area_sq_ft, is_exclusive, geometry_geojson,
      floorplan_id, floorplan_geometry_json, effective_from, effective_to, change_kind, operation_id,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    [
      newId(),
      input.spaceId,
      nextNumber,
      input.parentSpaceId,
      input.areaSqFt,
      input.isExclusive ? 1 : 0,
      stringifyJson(input.geometry ?? null),
      input.floorplanId,
      stringifyJson(input.floorplanGeometry ?? null),
      input.effectiveFrom,
      input.changeKind,
      input.operationId ?? null,
      input.actorUserId,
      input.reason,
      nowIso(),
    ],
  );
  await db.run(
    `UPDATE spaces SET parent_space_id = ?, area_sq_ft = ?, is_exclusive = ?, geometry_geojson = ?, updated_at = ?
     WHERE id = ?`,
    [
      input.parentSpaceId,
      input.areaSqFt,
      input.isExclusive ? 1 : 0,
      stringifyJson(input.geometry ?? null),
      nowIso(),
      input.spaceId,
    ],
  );
  return (await currentSpaceVersion(db, input.spaceId))!;
}

export async function recordAgreementFootprints(
  db: DbAdapter,
  agreementId: string,
  spaceIds: string[],
  backfilled = false,
): Promise<void> {
  const capturedAt = nowIso();
  for (const spaceId of spaceIds) {
    const version = await currentSpaceVersion(db, spaceId);
    if (!version) {
      continue;
    }
    const existing = await db.get(
      "SELECT agreement_id FROM agreement_space_footprints WHERE agreement_id = ? AND space_id = ?",
      [agreementId, spaceId],
    );
    if (existing) {
      continue;
    }
    await db.run(
      `INSERT INTO agreement_space_footprints (
        agreement_id, space_id, space_spatial_version_id, backfilled, captured_at
      ) VALUES (?, ?, ?, ?, ?)`,
      [agreementId, spaceId, version.id, backfilled ? 1 : 0, capturedAt],
    );
  }
}

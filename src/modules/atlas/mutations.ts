import type { DbAdapter } from "../../db/adapter.js";
import { apiError, conflict, notFound } from "../../errors.js";
import { assertEntityVisible } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assetEntityId } from "../assets/service.js";
import { assertChildContained, assertExclusiveSiblings } from "./checks.js";
import { classifyEffectiveDate, utcToday } from "./dates.js";
import { geometrySummary, parseOptionalGeometry } from "./geometry.js";
import {
  appendAssetVersion,
  appendSpaceVersion,
  currentAssetVersion,
  currentSpaceVersion,
} from "./versions.js";

export function requireEffectiveDate(value: string | undefined): string {
  const result = classifyEffectiveDate(value);
  if (!result.ok) {
    throw apiError(400, result.code, result.message);
  }
  return result.date;
}

export async function assertExpectedVersions(
  db: DbAdapter,
  expected: Record<string, number> | undefined,
  records: Array<{ id: string; version: number }>,
): Promise<void> {
  if (!expected) {
    throw apiError(409, "stale_version", "expectedVersions is required");
  }
  for (const record of records) {
    if (expected[record.id] !== record.version) {
      throw conflict("Spatial version is stale", "stale_version");
    }
  }
}

export async function previewAssetLocation(
  db: DbAdapter,
  actor: AuthUser,
  assetId: string,
  input: { pin?: unknown; boundary?: unknown; effectiveDate?: string; reason?: string },
) {
  requireCapability(actor.role, "mutate_assets");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  const pin = parseOptionalGeometry(input.pin ?? null, "pin");
  const boundary = parseOptionalGeometry(input.boundary ?? null, "boundary");
  const current = await currentAssetVersion(db, assetId);
  return {
    assetId,
    before: { pin: current?.pin ?? null, boundary: current?.boundary ?? null, versionNumber: current?.versionNumber ?? 0 },
    after: { pin, boundary },
    warnings: [],
  };
}

export async function saveAssetLocation(
  db: DbAdapter,
  actor: AuthUser,
  assetId: string,
  input: {
    pin?: unknown;
    boundary?: unknown;
    expectedVersions?: Record<string, number>;
    effectiveDate?: string;
    reason?: string;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  const today = requireEffectiveDate(input.effectiveDate);
  const pin = parseOptionalGeometry(input.pin ?? null, "pin");
  const boundary = parseOptionalGeometry(input.boundary ?? null, "boundary");
  const current = await currentAssetVersion(db, assetId);
  await assertExpectedVersions(db, input.expectedVersions, [{ id: assetId, version: current?.versionNumber ?? 0 }]);
  const next = await appendAssetVersion(db, {
    assetId,
    pin: pin ?? current?.pin ?? null,
    boundary: boundary ?? current?.boundary ?? null,
    actorUserId: actor.id,
    reason: input.reason ?? null,
    effectiveFrom: today,
  });
  await writeAudit(db, {
    actor,
    action: "asset.location.update",
    targetType: "asset",
    targetId: assetId,
    holdingEntityId: entityId,
    category: "asset",
    before: { pin: geometrySummary(current?.pin), boundary: geometrySummary(current?.boundary), versionNumber: current?.versionNumber },
    after: { pin: geometrySummary(next.pin), boundary: geometrySummary(next.boundary), versionNumber: next.versionNumber },
    correlationId,
  });
  return { assetId, version: next };
}

export async function previewSpaceGeometry(
  db: DbAdapter,
  actor: AuthUser,
  spaceId: string,
  input: {
    geometry?: unknown;
    floorplanGeometry?: unknown;
    floorplanId?: string | null;
    areaSqFt?: number | null;
    effectiveDate?: string;
  },
) {
  requireCapability(actor.role, "mutate_assets");
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  if (!space) {
    throw notFound("Space not found");
  }
  const entityId = await assetEntityId(db, String(space.asset_id));
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  const geometry = input.geometry === undefined ? undefined : parseOptionalGeometry(input.geometry, "boundary");
  if (input.floorplanGeometry !== undefined && input.floorplanGeometry !== null) {
    parseOptionalGeometry(input.floorplanGeometry, "floorplan");
  }
  const current = await currentSpaceVersion(db, spaceId);
  return {
    spaceId,
    before: { geometry: current?.geometry ?? null, areaSqFt: current?.areaSqFt ?? null, versionNumber: current?.versionNumber ?? 0 },
    after: { geometry: geometry ?? current?.geometry ?? null, areaSqFt: input.areaSqFt === undefined ? current?.areaSqFt ?? null : input.areaSqFt },
    warnings: [],
  };
}

export async function saveSpaceGeometry(
  db: DbAdapter,
  actor: AuthUser,
  spaceId: string,
  input: {
    geometry?: unknown;
    floorplanGeometry?: unknown;
    floorplanId?: string | null;
    areaSqFt?: number | null;
    expectedVersions?: Record<string, number>;
    effectiveDate?: string;
    reason?: string;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  if (!space) {
    throw notFound("Space not found");
  }
  if (space.status === "retired") {
    throw conflict("Retired spaces cannot change geometry");
  }
  const entityId = await assetEntityId(db, String(space.asset_id));
  assertEntityVisible(actor, entityId);
  const today = requireEffectiveDate(input.effectiveDate);
  const current = await currentSpaceVersion(db, spaceId);
  await assertExpectedVersions(db, input.expectedVersions, [{ id: spaceId, version: current?.versionNumber ?? 0 }]);
  const geometry =
    input.geometry === undefined
      ? parseOptionalGeometry(current?.geometry ?? null, "boundary")
      : parseOptionalGeometry(input.geometry, "boundary");
  const floorplanGeometry =
    input.floorplanGeometry === undefined
      ? current?.floorplanGeometry ?? null
      : input.floorplanGeometry === null
        ? null
        : parseOptionalGeometry(input.floorplanGeometry, "floorplan");
  if (input.floorplanId) {
    const floorplan = await db.get<{ asset_id: string }>("SELECT asset_id FROM floorplans WHERE id = ?", [input.floorplanId]);
    if (!floorplan) {
      throw notFound("Floorplan not found");
    }
    const floorplanEntity = await assetEntityId(db, floorplan.asset_id);
    if (floorplanEntity !== entityId || floorplan.asset_id !== String(space.asset_id)) {
      throw notFound("Floorplan not found");
    }
  }
  await assertChildContained(db, spaceId, geometry);
  await assertExclusiveSiblings(db, {
    spaceId,
    assetId: String(space.asset_id),
    parentSpaceId: (space.parent_space_id as string | null) ?? null,
    isExclusive: Number(space.is_exclusive) === 1,
    geometry,
  });
  const next = await appendSpaceVersion(db, {
    spaceId,
    parentSpaceId: (current?.parentSpaceId ?? (space.parent_space_id as string | null)) ?? null,
    areaSqFt: input.areaSqFt === undefined ? (current?.areaSqFt ?? (space.area_sq_ft as number | null)) : input.areaSqFt,
    isExclusive: current?.isExclusive ?? Number(space.is_exclusive) === 1,
    geometry,
    floorplanId: input.floorplanId === undefined ? current?.floorplanId ?? null : input.floorplanId,
    floorplanGeometry,
    changeKind: input.areaSqFt !== undefined && input.geometry === undefined ? "area" : "geometry",
    actorUserId: actor.id,
    reason: input.reason ?? null,
    effectiveFrom: today,
  });
  await writeAudit(db, {
    actor,
    action: "space.geometry.update",
    targetType: "space",
    targetId: spaceId,
    holdingEntityId: entityId,
    category: "asset",
    before: { geometry: geometrySummary(current?.geometry), versionNumber: current?.versionNumber },
    after: { geometry: geometrySummary(next.geometry), versionNumber: next.versionNumber },
    correlationId,
  });
  return { spaceId, version: next };
}

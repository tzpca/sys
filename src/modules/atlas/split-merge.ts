import type { DbAdapter } from "../../db/adapter.js";
import { apiError, badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { assertEntityVisible } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assertParent, assetEntityId, mapSpace } from "../assets/service.js";
import { SPACE_TYPES } from "../assets/schemas.js";
import { assertChildContained, assertExclusiveSiblings } from "./checks.js";
import { inHalfOpen, utcToday } from "./dates.js";
import {
  geometryContains,
  parseOptionalGeometry,
  polygonsAdjacentOrOverlap,
  unionGeometries,
  type GeoJson,
} from "./geometry.js";
import { descendantIds } from "./lineage.js";
import { occupyingAgreementsForSpace } from "./occupancy-lineage.js";
import { assertExpectedVersions, requireEffectiveDate } from "./mutations.js";
import { appendSpaceVersion, currentSpaceVersion, insertInitialSpaceVersion } from "./versions.js";

export let atlasInjectedFailure: string | null = null;
export function setAtlasInjectedFailure(point: string | null): void {
  atlasInjectedFailure = point;
}

interface SuccessorInput {
  code: string;
  name: string;
  spaceType?: string;
  isExclusive?: boolean;
  areaSqFt?: number | null;
  geometry?: unknown;
}

interface SplitInput {
  successors?: SuccessorInput[];
  childAssignments?: Array<{ childSpaceId: string; successorIndex: number }>;
  commonAreaRemainderSqFt?: number;
  occupancyResolution?: "none" | "continue";
  expectedVersions?: Record<string, number>;
  effectiveDate?: string;
  reason?: string;
}

interface MergeInput {
  sourceSpaceIds: string[];
  successor: SuccessorInput;
  occupancyResolution?: "none" | "continue";
  expectedVersions?: Record<string, number>;
  effectiveDate?: string;
  reason?: string;
}

async function loadSpace(db: DbAdapter, id: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]);
  if (!row) {
    throw notFound("Space not found");
  }
  return row;
}

function assertInLayoutToday(space: Record<string, unknown>): void {
  const today = utcToday();
  if (space.status === "retired" || !inHalfOpen(String(space.effective_from), (space.effective_to as string | null) ?? null, today)) {
    throw conflict("Source space is retired or not in the layout today");
  }
}

async function activeChildren(db: DbAdapter, spaceId: string) {
  const today = utcToday();
  const rows = await db.all<Record<string, unknown>>("SELECT * FROM spaces WHERE parent_space_id = ?", [spaceId]);
  return rows.filter((row) => inHalfOpen(String(row.effective_from), (row.effective_to as string | null) ?? null, today) && row.status !== "retired");
}

async function codesInLayout(db: DbAdapter, assetId: string): Promise<Set<string>> {
  const today = utcToday();
  const rows = await db.all<Record<string, unknown>>("SELECT code, status, effective_from, effective_to FROM spaces WHERE asset_id = ?", [assetId]);
  return new Set(
    rows
      .filter((row) => row.status !== "retired" && inHalfOpen(String(row.effective_from), (row.effective_to as string | null) ?? null, today))
      .map((row) => String(row.code)),
  );
}

function areaOrNull(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw badRequest("Area must be a non-negative integer");
  }
  return n;
}

async function occupancyPreview(db: DbAdapter, sourceIds: string[]) {
  const agreements = [];
  const seen = new Set<string>();
  for (const id of sourceIds) {
    for (const item of await occupyingAgreementsForSpace(db, id)) {
      const key = `${item.id}:${item.spaceId}`;
      if (!seen.has(key)) {
        seen.add(key);
        agreements.push(item);
      }
    }
  }
  const blocking = agreements.filter((item) => item.status === "active");
  return { agreements, blocking };
}

async function assertSourcesVisible(db: DbAdapter, actor: AuthUser, sourceIds: string[]) {
  if (new Set(sourceIds).size !== sourceIds.length) {
    throw badRequest("Merge source spaces must be unique");
  }
  const sources = [];
  for (const id of sourceIds) {
    const source = await loadSpace(db, id);
    const entityId = await assetEntityId(db, String(source.asset_id));
    assertEntityVisible(actor, entityId);
    sources.push(source);
  }
  return sources;
}

export async function previewSplit(db: DbAdapter, actor: AuthUser, spaceId: string, input: SplitInput) {
  requireCapability(actor.role, "mutate_assets");
  const source = await loadSpace(db, spaceId);
  const entityId = await assetEntityId(db, String(source.asset_id));
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  assertInLayoutToday(source);
  if (input.successors && (!Array.isArray(input.successors) || input.successors.length < 2 || input.successors.length > 20)) {
    throw badRequest("Split requires 2 to 20 successor spaces");
  }
  const children = await activeChildren(db, spaceId);
  const assigned = new Set((input.childAssignments ?? []).map((item) => item.childSpaceId));
  const unassigned = children.filter((child) => !assigned.has(String(child.id)));
  const warnings: string[] = [];
  if (source.area_sq_ft == null) {
    warnings.push("source_area_unknown");
  }
  const occ = await occupancyPreview(db, [spaceId]);
  const descendants = await descendantIds(db, spaceId);
  const descendantOccupied = occ.blocking.some((item) => descendants.includes(item.spaceId) && item.spaceId !== spaceId);
  return {
    source: mapSpace(source),
    successors: input.successors ?? [],
    children: children.map(mapSpace),
    unassignedChildren: unassigned.map(mapSpace),
    affectedAgreements: occ.agreements,
    blockingConflicts: occ.blocking.map((item) => ({ id: item.id, code: item.code, status: item.status, spaceId: item.spaceId })),
    continuityAvailable: occ.blocking.length > 0 && !descendantOccupied,
    warnings,
  };
}

export async function previewMerge(db: DbAdapter, actor: AuthUser, input: MergeInput) {
  requireCapability(actor.role, "mutate_assets");
  if (!Array.isArray(input.sourceSpaceIds) || input.sourceSpaceIds.length < 2 || input.sourceSpaceIds.length > 20) {
    throw badRequest("Merge requires 2 to 20 source spaces");
  }
  const sources = await assertSourcesVisible(db, actor, input.sourceSpaceIds);
  requireEffectiveDate(input.effectiveDate);
  const warnings: string[] = [];
  if (sources.some((source) => source.area_sq_ft == null)) {
    warnings.push("source_area_unknown");
  }
  const occ = await occupancyPreview(db, input.sourceSpaceIds);
  const agreementIds = new Set(occ.blocking.map((item) => item.id));
  return {
    sources: sources.map(mapSpace),
    successor: input.successor,
    affectedAgreements: occ.agreements,
    blockingConflicts: occ.blocking.map((item) => ({ id: item.id, code: item.code, status: item.status, spaceId: item.spaceId })),
    continuityAvailable:
      occ.blocking.length > 0 &&
      (agreementIds.size === 1 || sources.every((source) => Number(source.is_exclusive) !== 1)),
    warnings,
  };
}

async function insertSuccessor(
  db: DbAdapter,
  actor: AuthUser,
  source: Record<string, unknown>,
  successor: SuccessorInput,
  geometry: GeoJson | null,
  today: string,
) {
  const id = newId();
  const now = nowIso();
  const spaceType = successor.spaceType ?? String(source.space_type);
  if (!(SPACE_TYPES as readonly string[]).includes(spaceType)) {
    throw badRequest("Invalid space type");
  }
  await db.run(
    `INSERT INTO spaces (
      id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
      effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, ?, NULL, ?, ?)`,
    [
      id,
      source.asset_id,
      source.parent_space_id,
      successor.code.trim(),
      successor.name.trim(),
      spaceType,
      successor.areaSqFt ?? null,
      successor.isExclusive === undefined ? source.is_exclusive : successor.isExclusive ? 1 : 0,
      today,
      geometry ? JSON.stringify(geometry) : null,
      now,
      now,
    ],
  );
  await insertInitialSpaceVersion(db, {
    spaceId: id,
    parentSpaceId: (source.parent_space_id as string | null) ?? null,
    areaSqFt: successor.areaSqFt ?? null,
    isExclusive: successor.isExclusive === undefined ? Number(source.is_exclusive) === 1 : successor.isExclusive,
    geometry,
    actorUserId: actor.id,
    effectiveFrom: today,
  });
  return mapSpace((await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]))!);
}

export async function commitSplit(
  db: DbAdapter,
  actor: AuthUser,
  spaceId: string,
  input: SplitInput,
  correlationId: string,
) {
  if (!Array.isArray(input.successors) || input.successors.length < 2 || input.successors.length > 20) {
    throw badRequest("Split requires 2 to 20 successor spaces");
  }
  const successorsInput = input.successors;
  const preview = await previewSplit(db, actor, spaceId, input);
  const source = await loadSpace(db, spaceId);
  const entityId = await assetEntityId(db, String(source.asset_id));
  const today = requireEffectiveDate(input.effectiveDate);
  const current = await currentSpaceVersion(db, spaceId);
  const expectedRecords = [{ id: spaceId, version: current?.versionNumber ?? 0 }];
  for (const child of preview.children) {
    const version = await currentSpaceVersion(db, String(child.id));
    expectedRecords.push({ id: String(child.id), version: version?.versionNumber ?? 0 });
  }
  await assertExpectedVersions(db, input.expectedVersions, expectedRecords);
  if (preview.unassignedChildren.length > 0) {
    throw apiError(400, "child_assignment_required", "Every active child must be assigned to exactly one successor", {
      unassignedChildren: preview.unassignedChildren,
    });
  }
  const assignments = input.childAssignments ?? [];
  if (new Set(assignments.map((item) => item.childSpaceId)).size !== assignments.length) {
    throw apiError(400, "child_assignment_required", "Every active child must be assigned to exactly one successor");
  }
  for (const assignment of assignments) {
    if (!preview.children.some((child) => child.id === assignment.childSpaceId)) {
      throw apiError(400, "child_assignment_required", "Unknown child assignment");
    }
    if (assignment.successorIndex < 0 || assignment.successorIndex >= successorsInput.length) {
      throw apiError(400, "child_assignment_required", "Invalid successor index");
    }
  }
  const remainder = input.commonAreaRemainderSqFt ?? 0;
  if (!Number.isInteger(remainder) || remainder < 0) {
    throw badRequest("commonAreaRemainderSqFt must be a non-negative integer");
  }
  if (remainder > 0 && !(input.reason && input.reason.trim())) {
    throw badRequest("A non-zero common-area remainder must be explained in the reason");
  }
  const sourceArea = areaOrNull(source.area_sq_ft);
  if (sourceArea != null) {
    const successorAreas = successorsInput.map((item) => areaOrNull(item.areaSqFt ?? null));
    if (successorAreas.some((value) => value == null)) {
      throw apiError(400, "area_not_conserved", "Successor areas must conserve the source area");
    }
    const sum = successorAreas.reduce<number>((total, value) => total + (value ?? 0), 0) + remainder;
    if (sum !== sourceArea) {
      throw apiError(400, "area_not_conserved", "Successor areas plus remainder must equal the source area");
    }
  }
  const codes = await codesInLayout(db, String(source.asset_id));
  codes.delete(String(source.code));
  for (const successor of successorsInput) {
    if (codes.has(successor.code.trim())) {
      throw conflict("Space code already exists in the current layout", "space_code_conflict");
    }
    codes.add(successor.code.trim());
  }
  const sourceGeometry = parseOptionalGeometry(current?.geometry ?? source.geometry_geojson, "boundary");
  const successorGeoms: Array<GeoJson | null> = [];
  for (const successor of successorsInput) {
    const geometry = parseOptionalGeometry(successor.geometry ?? null, "boundary");
    if (geometry && sourceGeometry && !geometryContains(sourceGeometry, geometry, true)) {
      throw apiError(400, "geometry_outside_parent", "Successor boundary must lie within the source boundary");
    }
    successorGeoms.push(geometry);
  }
  const blocking = preview.blockingConflicts;
  const resolution = input.occupancyResolution ?? "none";
  if (blocking.length > 0 && resolution !== "continue") {
    throw apiError(409, "occupancy_conflict", "Active occupancy blocks this split", { conflictingAgreements: blocking });
  }
  if (resolution === "continue" && !preview.continuityAvailable) {
    throw apiError(409, "occupancy_conflict", "Continuity is not available for this occupancy", { conflictingAgreements: blocking });
  }

  const operationId = newId();
  await db.run(
    `INSERT INTO space_operations (
      id, kind, asset_id, holding_entity_id, effective_date, common_area_remainder_sq_ft,
      occupancy_resolution, reason, actor_user_id, created_at
    ) VALUES (?, 'split', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [operationId, source.asset_id, entityId, today, remainder, resolution, input.reason ?? null, actor.id, nowIso()],
  );
  if (current) {
    await appendSpaceVersion(db, {
      spaceId,
      parentSpaceId: current.parentSpaceId,
      areaSqFt: current.areaSqFt,
      isExclusive: current.isExclusive,
      geometry: current.geometry,
      floorplanId: current.floorplanId,
      floorplanGeometry: current.floorplanGeometry,
      changeKind: "retire",
      operationId,
      actorUserId: actor.id,
      reason: input.reason ?? null,
      effectiveFrom: today,
    });
  }
  await db.run("UPDATE spaces SET status = 'retired', effective_to = ?, updated_at = ? WHERE id = ?", [today, nowIso(), spaceId]);
  if (atlasInjectedFailure === "after-retire") {
    throw new Error("injected atlas failure");
  }
  const successors = [];
  for (let i = 0; i < successorsInput.length; i += 1) {
    const created = await insertSuccessor(db, actor, source, successorsInput[i], successorGeoms[i], today);
    successors.push(created);
    await db.run(
      "INSERT INTO space_lineage (operation_id, predecessor_space_id, successor_space_id) VALUES (?, ?, ?)",
      [operationId, spaceId, created.id],
    );
    await assertExclusiveSiblings(db, {
      spaceId: String(created.id),
      assetId: String(source.asset_id),
      parentSpaceId: (source.parent_space_id as string | null) ?? null,
      isExclusive: Boolean(created.isExclusive),
      geometry: successorGeoms[i],
    });
  }
  for (const assignment of assignments) {
    const successor = successors[assignment.successorIndex];
    const child = await loadSpace(db, assignment.childSpaceId);
    await assertParent(db, String(source.asset_id), String(successor.id), assignment.childSpaceId);
    const childVersion = await currentSpaceVersion(db, assignment.childSpaceId);
    await appendSpaceVersion(db, {
      spaceId: assignment.childSpaceId,
      parentSpaceId: String(successor.id),
      areaSqFt: childVersion?.areaSqFt ?? ((child.area_sq_ft as number | null) ?? null),
      isExclusive: childVersion?.isExclusive ?? Number(child.is_exclusive) === 1,
      geometry: childVersion?.geometry ?? null,
      floorplanId: childVersion?.floorplanId ?? null,
      floorplanGeometry: childVersion?.floorplanGeometry ?? null,
      changeKind: "reparent",
      operationId,
      actorUserId: actor.id,
      reason: input.reason ?? null,
      effectiveFrom: today,
    });
    await writeAudit(db, {
      actor,
      action: "space.child.reparent",
      targetType: "space",
      targetId: assignment.childSpaceId,
      holdingEntityId: entityId,
      category: "asset",
      before: { parentSpaceId: spaceId },
      after: { parentSpaceId: successor.id },
      correlationId,
    });
  }
  if (resolution === "continue") {
    const agreementIds = [...new Set(blocking.map((item) => item.id))];
    for (const agreementId of agreementIds) {
      for (const successor of successors) {
        await db.run(
          "INSERT INTO space_lineage_continuity (operation_id, agreement_id, successor_space_id) VALUES (?, ?, ?)",
          [operationId, agreementId, successor.id],
        );
      }
    }
  }
  await writeAudit(db, {
    actor,
    action: "space.split",
    targetType: "space",
    targetId: spaceId,
    holdingEntityId: entityId,
    category: "asset",
    before: { spaceId, code: source.code },
    after: { successorIds: successors.map((item) => item.id), operationId },
    correlationId,
  });
  return { operationId, sourceId: spaceId, successors, effectiveDate: today };
}

export async function commitMerge(db: DbAdapter, actor: AuthUser, input: MergeInput, correlationId: string) {
  const preview = await previewMerge(db, actor, input);
  const sources = await assertSourcesVisible(db, actor, input.sourceSpaceIds);
  for (const source of sources) {
    assertInLayoutToday(source);
  }
  const assetId = String(sources[0].asset_id);
  const parentId = (sources[0].parent_space_id as string | null) ?? null;
  const entityId = await assetEntityId(db, assetId);
  for (const source of sources) {
    if (String(source.asset_id) !== assetId) {
      throw badRequest("Merge sources must belong to the same asset");
    }
    if (((source.parent_space_id as string | null) ?? null) !== parentId) {
      throw badRequest("Merge sources must share the same parent");
    }
    const otherEntity = await assetEntityId(db, String(source.asset_id));
    if (otherEntity !== entityId) {
      throw badRequest("Merge sources must belong to the same holding entity");
    }
  }
  const today = requireEffectiveDate(input.effectiveDate);
  const expectedRecords = [];
  for (const source of sources) {
    const version = await currentSpaceVersion(db, String(source.id));
    expectedRecords.push({ id: String(source.id), version: version?.versionNumber ?? 0 });
    for (const child of await activeChildren(db, String(source.id))) {
      const childVersion = await currentSpaceVersion(db, String(child.id));
      expectedRecords.push({ id: String(child.id), version: childVersion?.versionNumber ?? 0 });
    }
  }
  await assertExpectedVersions(db, input.expectedVersions, expectedRecords);
  const knownAreas = sources.map((source) => areaOrNull(source.area_sq_ft));
  if (knownAreas.every((value) => value != null)) {
    const successorArea = areaOrNull(input.successor.areaSqFt ?? null);
    const sum = knownAreas.reduce((total, value) => total + (value ?? 0), 0);
    if (successorArea !== sum) {
      throw apiError(400, "area_not_conserved", "Merged area must equal the sum of source areas");
    }
  }
  const codes = await codesInLayout(db, assetId);
  for (const source of sources) {
    codes.delete(String(source.code));
  }
  if (codes.has(input.successor.code.trim())) {
    throw conflict("Space code already exists in the current layout", "space_code_conflict");
  }
  const geometries: GeoJson[] = [];
  for (const source of sources) {
    const version = await currentSpaceVersion(db, String(source.id));
    const geometry = parseOptionalGeometry(version?.geometry ?? source.geometry_geojson, "boundary");
    if (geometry) {
      geometries.push(geometry);
    }
  }
  if (geometries.length === sources.length) {
    for (let i = 0; i < geometries.length; i += 1) {
      const adjacent = geometries.some((other, index) => index !== i && polygonsAdjacentOrOverlap(geometries[i], other));
      if (!adjacent) {
        throw apiError(400, "merge_not_adjacent", "Merged spaces must share a boundary or overlap");
      }
    }
  }
  const successorGeometry =
    input.successor.geometry !== undefined
      ? parseOptionalGeometry(input.successor.geometry, "boundary")
      : geometries.length === sources.length
        ? unionGeometries(geometries)
        : null;
  const blocking = preview.blockingConflicts;
  const resolution = input.occupancyResolution ?? "none";
  const exclusiveConflict =
    blocking.length > 0 &&
    new Set(blocking.map((item) => item.id)).size > 1 &&
    sources.some((source) => Number(source.is_exclusive) === 1);
  if ((blocking.length > 0 && resolution !== "continue") || exclusiveConflict) {
    if (!(resolution === "continue" && preview.continuityAvailable && !exclusiveConflict)) {
      throw apiError(409, "occupancy_conflict", "Active occupancy blocks this merge", { conflictingAgreements: blocking });
    }
  }

  const operationId = newId();
  await db.run(
    `INSERT INTO space_operations (
      id, kind, asset_id, holding_entity_id, effective_date, common_area_remainder_sq_ft,
      occupancy_resolution, reason, actor_user_id, created_at
    ) VALUES (?, 'merge', ?, ?, ?, NULL, ?, ?, ?, ?)`,
    [operationId, assetId, entityId, today, resolution, input.reason ?? null, actor.id, nowIso()],
  );
  for (const source of sources) {
    const current = await currentSpaceVersion(db, String(source.id));
    if (current) {
      await appendSpaceVersion(db, {
        spaceId: String(source.id),
        parentSpaceId: current.parentSpaceId,
        areaSqFt: current.areaSqFt,
        isExclusive: current.isExclusive,
        geometry: current.geometry,
        floorplanId: current.floorplanId,
        floorplanGeometry: current.floorplanGeometry,
        changeKind: "retire",
        operationId,
        actorUserId: actor.id,
        reason: input.reason ?? null,
        effectiveFrom: today,
      });
    }
    await db.run("UPDATE spaces SET status = 'retired', effective_to = ?, updated_at = ? WHERE id = ?", [
      today,
      nowIso(),
      source.id,
    ]);
  }
  if (atlasInjectedFailure === "after-retire") {
    throw new Error("injected atlas failure");
  }
  const successor = await insertSuccessor(db, actor, sources[0], input.successor, successorGeometry, today);
  for (const source of sources) {
    await db.run(
      "INSERT INTO space_lineage (operation_id, predecessor_space_id, successor_space_id) VALUES (?, ?, ?)",
      [operationId, source.id, successor.id],
    );
    for (const child of await activeChildren(db, String(source.id))) {
      const childVersion = await currentSpaceVersion(db, String(child.id));
      await appendSpaceVersion(db, {
        spaceId: String(child.id),
        parentSpaceId: String(successor.id),
        areaSqFt: childVersion?.areaSqFt ?? ((child.area_sq_ft as number | null) ?? null),
        isExclusive: childVersion?.isExclusive ?? Number(child.is_exclusive) === 1,
        geometry: childVersion?.geometry ?? null,
        floorplanId: childVersion?.floorplanId ?? null,
        floorplanGeometry: childVersion?.floorplanGeometry ?? null,
        changeKind: "reparent",
        operationId,
        actorUserId: actor.id,
        reason: input.reason ?? null,
        effectiveFrom: today,
      });
    }
  }
  if (resolution === "continue") {
    for (const agreementId of [...new Set(blocking.map((item) => item.id))]) {
      await db.run(
        "INSERT INTO space_lineage_continuity (operation_id, agreement_id, successor_space_id) VALUES (?, ?, ?)",
        [operationId, agreementId, successor.id],
      );
    }
  }
  await writeAudit(db, {
    actor,
    action: "space.merge",
    targetType: "space",
    targetId: String(successor.id),
    holdingEntityId: entityId,
    category: "asset",
    before: { sourceIds: sources.map((item) => item.id) },
    after: { successorId: successor.id, operationId },
    correlationId,
  });
  return { operationId, sourceIds: sources.map((item) => item.id), successor, effectiveDate: today };
}

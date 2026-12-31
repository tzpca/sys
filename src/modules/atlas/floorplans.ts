import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { apiError, badRequest, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { assertEntityVisible } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assetEntityId } from "../assets/service.js";
import { assertExpectedVersions, requireEffectiveDate } from "./mutations.js";
import { currentAssetVersion } from "./versions.js";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_DIM = 10000;

export interface DetectedImage {
  contentType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
}

export interface FloorplanStore {
  save(bytes: Uint8Array): Promise<Uint8Array>;
  load(bytes: Uint8Array): Promise<Uint8Array>;
}

export const dbFloorplanStore: FloorplanStore = {
  async save(bytes) {
    return bytes;
  },
  async load(bytes) {
    return bytes;
  },
};

function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function u32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function detectPng(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  return { contentType: "image/png", width: u32(bytes, 16), height: u32(bytes, 20) };
}

function detectJpeg(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    const size = u16(bytes, offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { contentType: "image/jpeg", height: u16(bytes, offset + 5), width: u16(bytes, offset + 7) };
    }
    offset += 2 + size;
  }
  return null;
}

function detectWebp(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length < 30) return null;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== "RIFF" || webp !== "WEBP") return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === "VP8X" && bytes.length >= 30) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return { contentType: "image/webp", width, height };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    const width = bytes[26] | (bytes[27] << 8);
    const height = bytes[28] | (bytes[29] << 8);
    return { contentType: "image/webp", width: width & 0x3fff, height: height & 0x3fff };
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return { contentType: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function detectFloorplanImage(bytes: Uint8Array): DetectedImage {
  if (bytes.byteLength > MAX_BYTES) {
    throw apiError(400, "floorplan_too_large", "Floorplan images must be 5 MiB or smaller");
  }
  const detected = detectPng(bytes) ?? detectJpeg(bytes) ?? detectWebp(bytes);
  if (!detected) {
    throw apiError(400, "unsupported_floorplan_type", "Floorplans must be PNG, JPEG, or WebP");
  }
  if (detected.width < 1 || detected.height < 1 || detected.width > MAX_DIM || detected.height > MAX_DIM) {
    throw apiError(400, "floorplan_too_large", "Floorplan dimensions must be at most 10000 by 10000 pixels");
  }
  return detected;
}

function decodeBase64(value: string): Uint8Array {
  try {
    return Uint8Array.from(Buffer.from(value, "base64"));
  } catch {
    throw badRequest("contentBase64 is invalid");
  }
}

async function floorplanEntity(db: DbAdapter, floorplanId: string): Promise<{ assetId: string; entityId: string; row: Record<string, unknown> }> {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM floorplans WHERE id = ?", [floorplanId]);
  if (!row) {
    throw notFound("Floorplan not found");
  }
  const entityId = await assetEntityId(db, String(row.asset_id));
  return { assetId: String(row.asset_id), entityId, row };
}

function mapFloorplan(row: Record<string, unknown>, versions: Record<string, unknown>[]) {
  return {
    id: row.id,
    assetId: row.asset_id,
    spaceId: row.space_id,
    name: row.name,
    currentVersionNumber: Number(row.current_version_number),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    versions: versions.map((version) => ({
      id: version.id,
      versionNumber: Number(version.version_number),
      contentType: version.content_type,
      byteSize: Number(version.byte_size),
      widthPx: Number(version.width_px),
      heightPx: Number(version.height_px),
      overlayBounds: parseJsonColumn(version.overlay_bounds_json),
      rotationDeg: Number(version.rotation_deg),
      opacity: Number(version.opacity),
      createdAt: version.created_at,
    })),
  };
}

export async function listFloorplans(db: DbAdapter, actor: AuthUser, assetId: string) {
  requireCapability(actor.role, "view");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  const rows = await db.all<Record<string, unknown>>("SELECT * FROM floorplans WHERE asset_id = ? ORDER BY name", [assetId]);
  const items = [];
  for (const row of rows) {
    const versions = await db.all<Record<string, unknown>>(
      "SELECT id, floorplan_id, version_number, content_type, byte_size, width_px, height_px, overlay_bounds_json, rotation_deg, opacity, created_at FROM floorplan_versions WHERE floorplan_id = ? ORDER BY version_number",
      [row.id],
    );
    items.push(mapFloorplan(row, versions));
  }
  return { items };
}

export async function getFloorplan(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const { entityId, row } = await floorplanEntity(db, id);
  assertEntityVisible(actor, entityId);
  const versions = await db.all<Record<string, unknown>>(
    "SELECT id, floorplan_id, version_number, content_type, byte_size, width_px, height_px, overlay_bounds_json, rotation_deg, opacity, created_at FROM floorplan_versions WHERE floorplan_id = ? ORDER BY version_number",
    [id],
  );
  return mapFloorplan(row, versions);
}

async function insertVersion(
  db: DbAdapter,
  actor: AuthUser,
  floorplanId: string,
  versionNumber: number,
  bytes: Uint8Array,
  overlay: { bounds?: unknown; rotationDeg?: number; opacity?: number },
) {
  const detected = detectFloorplanImage(bytes);
  const stored = await dbFloorplanStore.save(bytes);
  const id = newId();
  await db.run(
    `INSERT INTO floorplan_versions (
      id, floorplan_id, version_number, content_type, byte_size, width_px, height_px, image_bytes,
      overlay_bounds_json, rotation_deg, opacity, actor_user_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      floorplanId,
      versionNumber,
      detected.contentType,
      stored.byteLength,
      detected.width,
      detected.height,
      stored,
      stringifyJson(overlay.bounds ?? null),
      overlay.rotationDeg ?? 0,
      overlay.opacity ?? 1,
      actor.id,
      nowIso(),
    ],
  );
  return { id, detected };
}

export async function createFloorplan(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    assetId: string;
    spaceId?: string | null;
    name: string;
    fileName: string;
    contentBase64: string;
    overlayBounds?: unknown;
    rotationDeg?: number;
    opacity?: number;
    expectedVersions?: Record<string, number>;
    effectiveDate?: string;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const entityId = await assetEntityId(db, input.assetId);
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  const assetVersion = await currentAssetVersion(db, input.assetId);
  await assertExpectedVersions(db, input.expectedVersions, [{ id: input.assetId, version: assetVersion?.versionNumber ?? 0 }]);
  if (input.spaceId) {
    const space = await db.get<{ asset_id: string }>("SELECT asset_id FROM spaces WHERE id = ?", [input.spaceId]);
    if (!space || space.asset_id !== input.assetId) {
      throw badRequest("Floorplan space must belong to the asset");
    }
  }
  const bytes = decodeBase64(input.contentBase64);
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO floorplans (id, asset_id, space_id, name, current_version_number, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, ?, ?)`,
    [id, input.assetId, input.spaceId ?? null, input.name.trim(), now, now],
  );
  const version = await insertVersion(db, actor, id, 1, bytes, {
    bounds: input.overlayBounds,
    rotationDeg: input.rotationDeg,
    opacity: input.opacity,
  });
  await writeAudit(db, {
    actor,
    action: "floorplan.create",
    targetType: "floorplan",
    targetId: id,
    holdingEntityId: entityId,
    category: "asset",
    after: { id, assetId: input.assetId, contentType: version.detected.contentType, versionNumber: 1 },
    correlationId,
  });
  return getFloorplan(db, actor, id);
}

export async function addFloorplanVersion(
  db: DbAdapter,
  actor: AuthUser,
  floorplanId: string,
  input: { fileName: string; contentBase64: string; expectedVersions?: Record<string, number>; effectiveDate?: string },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const { entityId, row } = await floorplanEntity(db, floorplanId);
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  await assertExpectedVersions(db, input.expectedVersions, [
    { id: floorplanId, version: Number(row.current_version_number) },
  ]);
  const bytes = decodeBase64(input.contentBase64);
  const next = Number(row.current_version_number) + 1;
  const current = await db.get<Record<string, unknown>>(
    "SELECT overlay_bounds_json, rotation_deg, opacity FROM floorplan_versions WHERE floorplan_id = ? AND version_number = ?",
    [floorplanId, row.current_version_number],
  );
  const version = await insertVersion(db, actor, floorplanId, next, bytes, {
    bounds: parseJsonColumn(current?.overlay_bounds_json),
    rotationDeg: Number(current?.rotation_deg ?? 0),
    opacity: Number(current?.opacity ?? 1),
  });
  await db.run("UPDATE floorplans SET current_version_number = ?, updated_at = ? WHERE id = ?", [next, nowIso(), floorplanId]);
  await writeAudit(db, {
    actor,
    action: "floorplan.version.create",
    targetType: "floorplan",
    targetId: floorplanId,
    holdingEntityId: entityId,
    category: "asset",
    after: { versionNumber: next, contentType: version.detected.contentType },
    correlationId,
  });
  return getFloorplan(db, actor, floorplanId);
}

export async function saveFloorplanOverlay(
  db: DbAdapter,
  actor: AuthUser,
  floorplanId: string,
  input: {
    overlayBounds?: unknown;
    rotationDeg?: number;
    opacity?: number;
    expectedVersions?: Record<string, number>;
    effectiveDate?: string;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const { entityId, row } = await floorplanEntity(db, floorplanId);
  assertEntityVisible(actor, entityId);
  requireEffectiveDate(input.effectiveDate);
  await assertExpectedVersions(db, input.expectedVersions, [
    { id: floorplanId, version: Number(row.current_version_number) },
  ]);
  if (input.rotationDeg !== undefined && (!Number.isInteger(input.rotationDeg) || input.rotationDeg < 0 || input.rotationDeg > 359)) {
    throw badRequest("rotationDeg must be an integer from 0 to 359");
  }
  if (input.opacity !== undefined && (input.opacity < 0 || input.opacity > 1)) {
    throw badRequest("opacity must be between 0 and 1");
  }
  const current = await db.get<Record<string, unknown>>(
    "SELECT * FROM floorplan_versions WHERE floorplan_id = ? AND version_number = ?",
    [floorplanId, row.current_version_number],
  );
  if (!current) {
    throw notFound("Floorplan version not found");
  }
  const bytes = current.image_bytes instanceof Uint8Array ? current.image_bytes : Uint8Array.from(current.image_bytes as Buffer);
  const next = Number(row.current_version_number) + 1;
  await insertVersion(db, actor, floorplanId, next, bytes, {
    bounds: input.overlayBounds === undefined ? parseJsonColumn(current.overlay_bounds_json) : input.overlayBounds,
    rotationDeg: input.rotationDeg ?? Number(current.rotation_deg),
    opacity: input.opacity ?? Number(current.opacity),
  });
  await db.run("UPDATE floorplans SET current_version_number = ?, updated_at = ? WHERE id = ?", [next, nowIso(), floorplanId]);
  await writeAudit(db, {
    actor,
    action: "floorplan.overlay.update",
    targetType: "floorplan",
    targetId: floorplanId,
    holdingEntityId: entityId,
    category: "asset",
    after: { versionNumber: next, rotationDeg: input.rotationDeg, opacity: input.opacity },
    correlationId,
  });
  return getFloorplan(db, actor, floorplanId);
}

export async function readFloorplanImage(db: DbAdapter, actor: AuthUser, floorplanId: string, versionId: string) {
  requireCapability(actor.role, "view");
  const { entityId } = await floorplanEntity(db, floorplanId);
  assertEntityVisible(actor, entityId);
  const version = await db.get<Record<string, unknown>>(
    "SELECT * FROM floorplan_versions WHERE id = ? AND floorplan_id = ?",
    [versionId, floorplanId],
  );
  if (!version) {
    throw notFound("Floorplan image not found");
  }
  const raw = version.image_bytes;
  const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw as Buffer);
  return {
    bytes: await dbFloorplanStore.load(bytes),
    contentType: String(version.content_type),
  };
}

import { reshapeGuard, type ReshapeGeometry } from "./reshape-guard.js";

export type LatLng = { lat: number; lng: number };

export interface DraftHistory<T> {
  past: T[];
  present: T;
  future: T[];
}

export function emptyDraftHistory<T>(present: T): DraftHistory<T> {
  return { past: [], present, future: [] };
}

export function pushDraft<T>(history: DraftHistory<T>, next: T): DraftHistory<T> {
  return { past: [...history.past, history.present], present: next, future: [] };
}

export function undoDraft<T>(history: DraftHistory<T>): DraftHistory<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoDraft<T>(history: DraftHistory<T>): DraftHistory<T> {
  const next = history.future[0];
  if (next === undefined) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function reshapeDraftDecision(
  geometry: ReshapeGeometry | null | undefined,
  draftPoints: LatLng[],
): { allowed: boolean; preserveDraft: boolean; loadSaved: boolean; reason: string | null } {
  const guard = reshapeGuard(geometry);
  if (geometry?.type === "MultiPolygon" || (geometry?.type === "Polygon" && Array.isArray(geometry.coordinates) && geometry.coordinates.length > 1)) {
    return { allowed: false, preserveDraft: false, loadSaved: false, reason: guard.reason };
  }
  if (draftPoints.length >= 3) {
    return { allowed: true, preserveDraft: true, loadSaved: false, reason: null };
  }
  return {
    allowed: guard.allowed,
    preserveDraft: false,
    loadSaved: guard.allowed,
    reason: guard.reason,
  };
}

export function unlocatedMapMessage(name: string): string {
  return `${name} has no map location yet.`;
}

export interface AtlasSelectionFeature {
  geometry?: { type?: string } | null;
  properties?: {
    kind?: string;
    id?: string;
    name?: string;
    code?: string;
    hasLocation?: boolean;
    assetId?: string;
  };
}

export interface AtlasSelectionResult {
  kind: "asset" | "space" | null;
  id: string | null;
  name: string | null;
  preview: AtlasSelectionFeature["properties"] | null;
  unlocatedMessage: string | null;
  openPreview: boolean;
}

export function resolveAtlasSelection(input: {
  select: string | null;
  features: AtlasSelectionFeature[];
  unlocated?: Array<{ id: string; name: string }>;
  hierarchy?: Array<{
    asset: { id: string; name: string; hasLocation?: boolean };
    spaces: Array<{ id: string; name: string; code?: string }>;
  }>;
}): AtlasSelectionResult {
  const empty: AtlasSelectionResult = {
    kind: null,
    id: null,
    name: null,
    preview: null,
    unlocatedMessage: null,
    openPreview: false,
  };
  if (!input.select) return empty;
  const [kind, id] = input.select.split(":");
  if ((kind !== "asset" && kind !== "space") || !id) return empty;

  const feature = input.features.find(
    (item) => item.properties?.kind === kind && item.properties?.id === id,
  );
  const unlocatedAsset = (input.unlocated ?? []).find((item) => kind === "asset" && item.id === id);
  const hierarchyAsset = (input.hierarchy ?? []).find((item) => item.asset.id === id);
  const hierarchySpace = (input.hierarchy ?? [])
    .flatMap((item) => item.spaces.map((space) => ({ space, asset: item.asset })))
    .find((item) => item.space.id === id);

  const name =
    feature?.properties?.name ??
    unlocatedAsset?.name ??
    hierarchyAsset?.asset.name ??
    hierarchySpace?.space.name ??
    null;
  const preview = feature?.properties ?? (name
    ? {
        kind,
        id,
        name,
        code: hierarchySpace?.space.code,
        assetId: hierarchySpace?.asset.id,
        hasLocation: false,
      }
    : null);

  const located = Boolean(
    feature?.geometry && feature.properties?.hasLocation !== false,
  );
  const hierarchyUnlocated =
    (kind === "asset" && hierarchyAsset?.asset.hasLocation === false) ||
    (kind === "space" && hierarchySpace?.asset.hasLocation === false && !feature?.geometry);
  const unlocated = Boolean(unlocatedAsset) || feature?.properties?.hasLocation === false || hierarchyUnlocated || (!located && Boolean(preview));

  return {
    kind,
    id,
    name,
    preview,
    unlocatedMessage: unlocated && name ? unlocatedMapMessage(name) : null,
    openPreview: Boolean(preview),
  };
}

export interface OverlayCorners {
  south: number;
  west: number;
  north: number;
  east: number;
}

export function overlayBoundsFromCorners(input: {
  south: string | number;
  west: string | number;
  north: string | number;
  east: string | number;
}): OverlayCorners {
  const south = Number(input.south);
  const west = Number(input.west);
  const north = Number(input.north);
  const east = Number(input.east);
  if (![south, west, north, east].every((value) => Number.isFinite(value))) {
    throw new Error("Floorplan bounds must be finite coordinates");
  }
  if (south < -90 || north > 90 || west < -180 || east > 180) {
    throw new Error("Floorplan bounds must be valid WGS84 coordinates");
  }
  if (!(south < north) || !(west < east)) {
    throw new Error("Floorplan bounds need south < north and west < east");
  }
  return { south, west, north, east };
}

export function cornersFromOverlayBounds(bounds: unknown): OverlayCorners | null {
  if (!bounds || typeof bounds !== "object") return null;
  const value = bounds as Record<string, unknown>;
  try {
    return overlayBoundsFromCorners({
      south: value.south as number,
      west: value.west as number,
      north: value.north as number,
      east: value.east as number,
    });
  } catch {
    return null;
  }
}

export function parseOverlayPlacement(input: {
  south: string;
  west: string;
  north: string;
  east: string;
  rotationDeg: string;
  opacity: string;
}): { overlayBounds: OverlayCorners; rotationDeg: number; opacity: number } {
  const overlayBounds = overlayBoundsFromCorners(input);
  const rotationDeg = Number(input.rotationDeg);
  const opacity = Number(input.opacity);
  if (!Number.isInteger(rotationDeg) || rotationDeg < 0 || rotationDeg > 359) {
    throw new Error("rotationDeg must be an integer from 0 to 359");
  }
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new Error("opacity must be between 0 and 1");
  }
  return { overlayBounds, rotationDeg, opacity };
}

export function holdingEntityFilterId(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}

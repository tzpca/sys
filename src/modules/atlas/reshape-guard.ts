export interface ReshapeGeometry {
  type?: string;
  coordinates?: unknown;
}

export function reshapeGuard(geometry: ReshapeGeometry | null | undefined): {
  allowed: boolean;
  reason: string | null;
} {
  if (!geometry || !geometry.type) {
    return { allowed: false, reason: "Reshape needs a saved polygon boundary." };
  }
  if (geometry.type === "MultiPolygon") {
    return {
      allowed: false,
      reason: "Reshape is unavailable for MultiPolygon boundaries so remaining parts are not dropped.",
    };
  }
  if (geometry.type === "Polygon") {
    const rings = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    if (rings.length > 1) {
      return {
        allowed: false,
        reason: "Reshape is unavailable for polygons with holes so inner rings are not dropped.",
      };
    }
    return { allowed: true, reason: null };
  }
  return { allowed: false, reason: "Reshape needs a saved polygon boundary." };
}

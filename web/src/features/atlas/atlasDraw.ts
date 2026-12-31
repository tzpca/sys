export type LatLng = { lat: number; lng: number };

export function snapPoint(
  point: LatLng,
  candidates: LatLng[],
  map: { latLngToContainerPoint: (ll: LatLng) => { x: number; y: number } },
  pixels = 10,
): LatLng {
  const origin = map.latLngToContainerPoint(point);
  let best = point;
  let bestDist = pixels;
  for (const candidate of candidates) {
    const other = map.latLngToContainerPoint(candidate);
    const dist = Math.hypot(origin.x - other.x, origin.y - other.y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

export function closeRing(points: LatLng[]): LatLng[] {
  if (points.length === 0) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first.lat === last.lat && first.lng === last.lng) return points;
  return [...points, first];
}

export function ringToPolygon(points: LatLng[]) {
  const ring = closeRing(points).map((point) => [point.lng, point.lat]);
  return { type: "Polygon", coordinates: [ring] };
}

export function polygonVertices(geometry?: { type?: string; coordinates?: unknown } | null): LatLng[] {
  if (!geometry) return [];
  if (geometry.type === "Polygon") {
    const ring = ((geometry.coordinates as number[][][])[0] ?? []) as Array<[number, number]>;
    const points = ring.map((pos) => ({ lat: pos[1], lng: pos[0] }));
    if (points.length > 1) {
      const first = points[0];
      const last = points[points.length - 1];
      if (first.lat === last.lat && first.lng === last.lng) points.pop();
    }
    return points;
  }
  if (geometry.type === "MultiPolygon") {
    return polygonVertices({ type: "Polygon", coordinates: (geometry.coordinates as number[][][][])[0] });
  }
  return [];
}

export function featureVertices(features: Array<{ geometry?: { type?: string; coordinates?: unknown } }>): LatLng[] {
  const points: LatLng[] = [];
  for (const feature of features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    if (geometry.type === "Point") {
      const [lng, lat] = geometry.coordinates as [number, number];
      points.push({ lat, lng });
    } else if (geometry.type === "Polygon") {
      for (const pos of ((geometry.coordinates as number[][][])[0] ?? [])) {
        points.push({ lat: pos[1], lng: pos[0] });
      }
    }
  }
  return points;
}

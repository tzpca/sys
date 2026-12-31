export interface RingPoint {
  lng: number;
  lat: number;
}

const EPS = 1e-12;
const SQ_M_TO_SQ_FT = 10.7639104167;

function closeRing(points: RingPoint[]): RingPoint[] {
  if (points.length === 0) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first.lng === last.lng && first.lat === last.lat) return points;
  return [...points, first];
}

function area(points: RingPoint[]): number {
  const ring = closeRing(points);
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i].lng * ring[i + 1].lat - ring[i + 1].lng * ring[i].lat;
  }
  return Math.abs(sum) / 2;
}

function side(a: RingPoint, b: RingPoint, p: RingPoint): number {
  return (b.lng - a.lng) * (p.lat - a.lat) - (b.lat - a.lat) * (p.lng - a.lng);
}

function dist2(a: RingPoint, b: RingPoint): number {
  const dlng = a.lng - b.lng;
  const dlat = a.lat - b.lat;
  return dlng * dlng + dlat * dlat;
}

export function pointOnSegment(a: RingPoint, b: RingPoint, p: RingPoint, tolerance = 1e-10): boolean {
  const cross = Math.abs(side(a, b, p));
  if (cross > tolerance) return false;
  const dot = (p.lng - a.lng) * (b.lng - a.lng) + (p.lat - a.lat) * (b.lat - a.lat);
  if (dot < -tolerance) return false;
  return dist2(a, b) + tolerance >= dist2(a, p);
}

function intersect(a: RingPoint, b: RingPoint, c: RingPoint, d: RingPoint): RingPoint | null {
  const den = (a.lng - b.lng) * (c.lat - d.lat) - (a.lat - b.lat) * (c.lng - d.lng);
  if (Math.abs(den) < EPS) return null;
  const t = ((a.lng - c.lng) * (c.lat - d.lat) - (a.lat - c.lat) * (c.lng - d.lng)) / den;
  const u = -((a.lng - b.lng) * (a.lat - c.lat) - (a.lat - b.lat) * (a.lng - c.lng)) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { lng: a.lng + t * (b.lng - a.lng), lat: a.lat + t * (b.lat - a.lat) };
}

export function splitPolygonByLine(ring: RingPoint[], line: RingPoint[]): [RingPoint[], RingPoint[]] | null {
  if (ring.length < 3 || line.length < 2) return null;
  const poly = closeRing(ring).slice(0, -1);
  const hits: Array<{ index: number; point: RingPoint }> = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    for (let j = 0; j < line.length - 1; j += 1) {
      const hit = intersect(a, b, line[j], line[j + 1]);
      if (hit) hits.push({ index: i, point: hit });
    }
  }
  const unique: typeof hits = [];
  for (const hit of hits) {
    if (!unique.some((item) => dist2(item.point, hit.point) < 1e-16)) unique.push(hit);
  }
  if (unique.length < 2) return null;
  const first = unique[0];
  const second = unique[unique.length - 1];
  const left: RingPoint[] = [first.point];
  let i = (first.index + 1) % poly.length;
  while (true) {
    left.push(poly[i]);
    if (i === second.index) break;
    i = (i + 1) % poly.length;
    if (left.length > poly.length + 2) break;
  }
  left.push(second.point);
  const right: RingPoint[] = [second.point];
  i = (second.index + 1) % poly.length;
  while (true) {
    right.push(poly[i]);
    if (i === first.index) break;
    i = (i + 1) % poly.length;
    if (right.length > poly.length + 2) break;
  }
  right.push(first.point);
  if (left.length < 3 || right.length < 3) return null;
  return [left, right];
}

export function splitPiecesByLine(pieces: RingPoint[][], line: RingPoint[]): RingPoint[][] {
  if (pieces.length === 0) return [];
  const next: RingPoint[][] = [];
  let splitAny = false;
  for (const piece of pieces) {
    const split = splitPolygonByLine(piece, line);
    if (split) {
      next.push(split[0], split[1]);
      splitAny = true;
    } else {
      next.push(piece);
    }
  }
  return splitAny ? next : pieces;
}

export function polygonArea(points: RingPoint[]): number {
  return area(points);
}

export function geodesicAreaSqFt(points: RingPoint[]): number {
  if (points.length < 3) return 0;
  const ring = closeRing(points);
  const lat0 = ring.reduce((sum, point) => sum + point.lat, 0) / ring.length;
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const x1 = ring[i].lng * mPerDegLng;
    const y1 = ring[i].lat * mPerDegLat;
    const x2 = ring[i + 1].lng * mPerDegLng;
    const y2 = ring[i + 1].lat * mPerDegLat;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2 * SQ_M_TO_SQ_FT;
}

export function allocatedAreaSqFt(
  piece: RingPoint[],
  parent: RingPoint[],
  sourceAreaSqFt?: number | null,
): number {
  const pieceArea = polygonArea(piece);
  const parentArea = polygonArea(parent);
  if (sourceAreaSqFt && sourceAreaSqFt > 0 && parentArea > 0) {
    return Math.max(0, Math.round((pieceArea / parentArea) * sourceAreaSqFt));
  }
  return Math.max(0, Math.round(geodesicAreaSqFt(piece)));
}

export function ringFromGeometry(geometry: { type?: string; coordinates?: unknown } | null | undefined): RingPoint[] {
  const rings = ringsFromGeometry(geometry);
  return rings[0] ?? [];
}

export function ringsFromGeometry(geometry: { type?: string; coordinates?: unknown } | null | undefined): RingPoint[][] {
  if (!geometry || !Array.isArray(geometry.coordinates)) return [];
  if (geometry.type === "Polygon") {
    const ring = (geometry.coordinates as number[][][])[0] ?? [];
    return [ring.map((pair) => ({ lng: Number(pair[0]), lat: Number(pair[1]) }))];
  }
  if (geometry.type === "MultiPolygon") {
    return (geometry.coordinates as number[][][][]).map((polygon) =>
      (polygon[0] ?? []).map((pair) => ({ lng: Number(pair[0]), lat: Number(pair[1]) })),
    );
  }
  return [];
}

export function geometryFromRing(points: RingPoint[]) {
  const ring = closeRing(points).map((point) => [point.lng, point.lat]);
  return { type: "Polygon" as const, coordinates: [ring] };
}

export function geometryFromPieces(pieces: RingPoint[][]) {
  const rings = pieces.filter((piece) => piece.length >= 3);
  if (rings.length === 0) return undefined;
  if (rings.length === 1) return geometryFromRing(rings[0]);
  return {
    type: "MultiPolygon" as const,
    coordinates: rings.map((piece) => [closeRing(piece).map((point) => [point.lng, point.lat])]),
  };
}

export function centroid(points: RingPoint[]): RingPoint {
  const ring = points.length ? points : [{ lng: 0, lat: 0 }];
  return {
    lng: ring.reduce((sum, point) => sum + point.lng, 0) / ring.length,
    lat: ring.reduce((sum, point) => sum + point.lat, 0) / ring.length,
  };
}

export function pointInPolygon(point: RingPoint, parent: RingPoint[]): boolean {
  const ring = closeRing(parent);
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (pointOnSegment(ring[i], ring[i + 1], point)) return true;
  }
  let wn = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (ring[i].lat <= point.lat) {
      if (ring[i + 1].lat > point.lat && side(ring[i], ring[i + 1], point) > 0) wn += 1;
    } else if (ring[i + 1].lat <= point.lat && side(ring[i], ring[i + 1], point) < 0) {
      wn -= 1;
    }
  }
  return wn !== 0;
}

function segmentsProperlyIntersect(a: RingPoint, b: RingPoint, c: RingPoint, d: RingPoint): boolean {
  const hit = intersect(a, b, c, d);
  if (!hit) return false;
  const onEnd =
    dist2(hit, a) < 1e-16 || dist2(hit, b) < 1e-16 || dist2(hit, c) < 1e-16 || dist2(hit, d) < 1e-16;
  return !onEnd;
}

function strictlyInside(point: RingPoint, polygon: RingPoint[]): boolean {
  const ring = closeRing(polygon);
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (pointOnSegment(ring[i], ring[i + 1], point, 1e-9)) return false;
  }
  return pointInPolygon(point, polygon);
}

export function polygonsOverlap(a: RingPoint[], b: RingPoint[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const ringA = closeRing(a);
  const ringB = closeRing(b);
  for (let i = 0; i < ringA.length - 1; i += 1) {
    for (let j = 0; j < ringB.length - 1; j += 1) {
      if (segmentsProperlyIntersect(ringA[i], ringA[i + 1], ringB[j], ringB[j + 1])) return true;
    }
  }
  if (a.some((point) => strictlyInside(point, b))) return true;
  if (b.some((point) => strictlyInside(point, a))) return true;
  const midA = centroid(a);
  const midB = centroid(b);
  return strictlyInside(midA, b) || strictlyInside(midB, a);
}

export function splitIssues(
  parent: RingPoint[],
  children: RingPoint[][],
): { outside: boolean; overlap: boolean; gap: boolean } {
  if (parent.length < 3 || children.length === 0) {
    return { outside: false, overlap: false, gap: false };
  }
  const parentArea = polygonArea(parent);
  const childArea = children.reduce((sum, child) => sum + polygonArea(child), 0);
  const outside = children.some((child) => child.some((point) => !pointInPolygon(point, parent)));
  let overlap = false;
  for (let i = 0; i < children.length; i += 1) {
    for (let j = i + 1; j < children.length; j += 1) {
      if (polygonsOverlap(children[i], children[j])) overlap = true;
    }
  }
  const gap = parentArea > 0 && childArea < parentArea * 0.99;
  return { outside, overlap, gap };
}

import { apiError } from "../../errors.js";

export type Position = [number, number];
export type GeoJson =
  | { type: "Point"; coordinates: Position }
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };

const MAX_POSITIONS = 1000;
const MAX_JSON_BYTES = 64 * 1024;
const CONTAIN_TOLERANCE_M = 0.5;
const OVERLAP_AREA_M2 = 1;
const ADJACENT_LENGTH_M = 0.5;

function invalid(message: string): never {
  throw apiError(400, "invalid_geometry", message);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asPosition(value: unknown, geographic: boolean): Position {
  if (!Array.isArray(value) || value.length < 2 || !isFiniteNumber(value[0]) || !isFiniteNumber(value[1])) {
    invalid("Geometry coordinates must be finite numbers");
  }
  const x = value[0];
  const y = value[1];
  if (geographic) {
    if (x < -180 || x > 180) {
      invalid("Longitude must be between -180 and 180");
    }
    if (y < -90 || y > 90) {
      invalid("Latitude must be between -90 and 90");
    }
  } else if (x < 0 || x > 1 || y < 0 || y > 1) {
    invalid("Floorplan coordinates must be between 0 and 1");
  }
  return [x, y];
}

function samePos(a: Position, b: Position): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function ringPositions(ring: unknown, geographic: boolean): Position[] {
  if (!Array.isArray(ring) || ring.length < 4) {
    invalid("A ring needs at least 3 distinct vertices and a closing position");
  }
  const positions = ring.map((item) => asPosition(item, geographic));
  if (!samePos(positions[0], positions[positions.length - 1])) {
    invalid("A ring must be closed: the first and last positions must match");
  }
  for (let i = 1; i < positions.length; i += 1) {
    if (samePos(positions[i], positions[i - 1])) {
      invalid("Consecutive duplicate vertices are not allowed");
    }
  }
  const distinct = new Set(positions.slice(0, -1).map((pos) => `${pos[0]},${pos[1]}`));
  if (distinct.size < 3) {
    invalid("A ring needs at least 3 distinct vertices");
  }
  if (selfIntersects(positions)) {
    invalid("Self-intersecting rings are not allowed");
  }
  if (Math.abs(signedArea(positions)) === 0) {
    invalid("Polygon area must be greater than zero");
  }
  return positions;
}

function orient(a: Position, b: Position, c: Position): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: Position, b: Position, c: Position): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}

function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function selfIntersects(ring: Position[]): boolean {
  const edges = ring.length - 1;
  for (let i = 0; i < edges; i += 1) {
    for (let j = i + 1; j < edges; j += 1) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === edges - 1)) {
        continue;
      }
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

function signedArea(ring: Position[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return area / 2;
}

function countPositions(value: unknown): number {
  if (!Array.isArray(value)) {
    return 0;
  }
  if (value.length >= 2 && typeof value[0] === "number") {
    return 1;
  }
  return value.reduce((sum, item) => sum + countPositions(item), 0);
}

function parsePolygonRings(coords: unknown, geographic: boolean): Position[][] {
  if (!Array.isArray(coords) || coords.length < 1) {
    invalid("Polygon coordinates are required");
  }
  const rings = coords.map((ring) => ringPositions(ring, geographic));
  for (let i = 0; i < rings.length; i += 1) {
    for (let j = i + 1; j < rings.length; j += 1) {
      if (ringsIntersect(rings[i], rings[j])) {
        invalid("Polygon rings must not intersect each other");
      }
    }
  }
  return rings;
}

function ringsIntersect(a: Position[], b: Position[]): boolean {
  for (let i = 0; i < a.length - 1; i += 1) {
    for (let j = 0; j < b.length - 1; j += 1) {
      if (segmentsIntersect(a[i], a[i + 1], b[j], b[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

export function parseGeometry(value: unknown, kind: "pin" | "boundary" | "floorplan"): GeoJson {
  if (value === null || value === undefined) {
    invalid("Geometry is required");
  }
  const encoded = JSON.stringify(value);
  if (encoded.length > MAX_JSON_BYTES) {
    invalid("Geometry payload exceeds 64 KiB");
  }
  if (countPositions((value as { coordinates?: unknown }).coordinates) > MAX_POSITIONS) {
    invalid("Geometry exceeds 1,000 positions");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid("Geometry must be a GeoJSON object");
  }
  const geo = value as { type?: unknown; coordinates?: unknown };
  const geographic = kind !== "floorplan";
  if (kind === "pin") {
    if (geo.type !== "Point") {
      invalid("Pins must be GeoJSON Point geometries");
    }
    return { type: "Point", coordinates: asPosition(geo.coordinates, true) };
  }
  if (geo.type === "Polygon") {
    return { type: "Polygon", coordinates: parsePolygonRings(geo.coordinates, geographic) };
  }
  if (geo.type === "MultiPolygon") {
    if (!Array.isArray(geo.coordinates) || geo.coordinates.length < 1) {
      invalid("MultiPolygon coordinates are required");
    }
    return {
      type: "MultiPolygon",
      coordinates: geo.coordinates.map((polygon) => parsePolygonRings(polygon, geographic)),
    };
  }
  invalid("Unsupported geometry type");
}

export function parseOptionalGeometry(value: unknown, kind: "pin" | "boundary" | "floorplan"): GeoJson | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value === "string") {
    try {
      return parseGeometry(JSON.parse(value) as unknown, kind);
    } catch (error) {
      if (error instanceof Error && "statusCode" in error) {
        throw error;
      }
      invalid("Geometry must be a GeoJSON object");
    }
  }
  return parseGeometry(value, kind);
}

function polygonsOf(geometry: GeoJson): Position[][][] {
  if (geometry.type === "Point") {
    return [];
  }
  if (geometry.type === "Polygon") {
    return [geometry.coordinates];
  }
  return geometry.coordinates;
}

function centroid(geometry: GeoJson): Position {
  const positions: Position[] = [];
  if (geometry.type === "Point") {
    return geometry.coordinates;
  }
  for (const polygon of polygonsOf(geometry)) {
    positions.push(...polygon[0].slice(0, -1));
  }
  const lon = positions.reduce((sum, pos) => sum + pos[0], 0) / positions.length;
  const lat = positions.reduce((sum, pos) => sum + pos[1], 0) / positions.length;
  return [lon, lat];
}

function project(pos: Position, origin: Position): Position {
  const latRad = (origin[1] * Math.PI) / 180;
  const x = (pos[0] - origin[0]) * 111320 * Math.cos(latRad);
  const y = (pos[1] - origin[1]) * 110540;
  return [x, y];
}

function projectRing(ring: Position[], origin: Position): Position[] {
  return ring.map((pos) => project(pos, origin));
}

function pointInRing(point: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi + 0) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function distToSegment(point: Position, a: Position, b: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) {
    return Math.hypot(point[0] - a[0], point[1] - a[1]);
  }
  let t = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

function distToRing(point: Position, ring: Position[]): number {
  let min = Infinity;
  for (let i = 0; i < ring.length - 1; i += 1) {
    min = Math.min(min, distToSegment(point, ring[i], ring[i + 1]));
  }
  return min;
}

function pointInPolygon(point: Position, rings: Position[][]): boolean {
  if (!pointInRing(point, rings[0])) {
    return false;
  }
  for (let i = 1; i < rings.length; i += 1) {
    if (pointInRing(point, rings[i])) {
      return false;
    }
  }
  return true;
}

export function geometryContains(parent: GeoJson, child: GeoJson, geographic = true): boolean {
  if (parent.type === "Point" || child.type === "Point") {
    return false;
  }
  const origin = centroid(parent);
  const parentPolys = polygonsOf(parent).map((rings) =>
    geographic ? rings.map((ring) => projectRing(ring, origin)) : rings,
  );
  const childVerts: Position[] = [];
  for (const polygon of polygonsOf(child)) {
    const ring = geographic ? projectRing(polygon[0], origin) : polygon[0];
    childVerts.push(...ring.slice(0, -1));
  }
  const tolerance = geographic ? CONTAIN_TOLERANCE_M : 0.005;
  for (const vertex of childVerts) {
    const inside = parentPolys.some((rings) => pointInPolygon(vertex, rings) || distToRing(vertex, rings[0]) <= tolerance);
    if (!inside) {
      return false;
    }
  }
  return true;
}

function clipRing(subject: Position[], clip: Position[]): Position[] {
  let output = subject.slice(0, -1);
  const clipPts = clip.slice(0, -1);
  for (let i = 0; i < clipPts.length; i += 1) {
    const a = clipPts[i];
    const b = clipPts[(i + 1) % clipPts.length];
    const input = output;
    output = [];
    if (input.length === 0) {
      break;
    }
    let prev = input[input.length - 1];
    for (const curr of input) {
      const currIn = orient(a, b, curr) >= 0;
      const prevIn = orient(a, b, prev) >= 0;
      if (currIn) {
        if (!prevIn) {
          output.push(intersection(prev, curr, a, b));
        }
        output.push(curr);
      } else if (prevIn) {
        output.push(intersection(prev, curr, a, b));
      }
      prev = curr;
    }
  }
  if (output.length === 0) {
    return [];
  }
  return [...output, output[0]];
}

function intersection(p1: Position, p2: Position, p3: Position, p4: Position): Position {
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  if (d === 0) {
    return p1;
  }
  const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
}

function isConvex(ring: Position[]): boolean {
  const pts = ring.slice(0, -1);
  let sign = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const o = orient(pts[i], pts[(i + 1) % pts.length], pts[(i + 2) % pts.length]);
    if (o === 0) continue;
    const next = o > 0 ? 1 : -1;
    if (sign === 0) sign = next;
    else if (sign !== next) return false;
  }
  return true;
}

function ensureCcw(ring: Position[]): Position[] {
  return signedArea(ring) < 0 ? [...ring].reverse() : ring;
}

export function overlapAreaM2(a: GeoJson, b: GeoJson): number {
  if (a.type === "Point" || b.type === "Point") {
    return 0;
  }
  const origin = centroid(a);
  let total = 0;
  for (const polyA of polygonsOf(a)) {
    for (const polyB of polygonsOf(b)) {
      const ringA = ensureCcw(projectRing(polyA[0], origin));
      const ringB = ensureCcw(projectRing(polyB[0], origin));
      if (isConvex(ringA) && isConvex(ringB)) {
        const clipped = clipRing(ringA, ringB);
        total += clipped.length ? Math.abs(signedArea(clipped)) : 0;
      } else {
        const clipped = clipRing(ringA, ensureCcw(ringB));
        total += clipped.length ? Math.abs(signedArea(clipped)) : bboxOverlap(ringA, ringB);
      }
    }
  }
  return total;
}

function bboxOverlap(a: Position[], b: Position[]): number {
  const ax = a.map((p) => p[0]);
  const ay = a.map((p) => p[1]);
  const bx = b.map((p) => p[0]);
  const by = b.map((p) => p[1]);
  const w = Math.max(0, Math.min(Math.max(...ax), Math.max(...bx)) - Math.max(Math.min(...ax), Math.min(...bx)));
  const h = Math.max(0, Math.min(Math.max(...ay), Math.max(...by)) - Math.max(Math.min(...ay), Math.min(...by)));
  return w * h * 0.25;
}

export function sharedBoundaryLengthM(a: GeoJson, b: GeoJson): number {
  if (a.type === "Point" || b.type === "Point") {
    return 0;
  }
  const origin = centroid(a);
  let length = 0;
  for (const polyA of polygonsOf(a)) {
    for (const polyB of polygonsOf(b)) {
      const ringA = projectRing(polyA[0], origin);
      const ringB = projectRing(polyB[0], origin);
      for (let i = 0; i < ringA.length - 1; i += 1) {
        for (let j = 0; j < ringB.length - 1; j += 1) {
          length += collinearOverlap(ringA[i], ringA[i + 1], ringB[j], ringB[j + 1]);
        }
      }
    }
  }
  return length;
}

function collinearOverlap(a1: Position, a2: Position, b1: Position, b2: Position): number {
  if (Math.abs(orient(a1, a2, b1)) > 1e-6 || Math.abs(orient(a1, a2, b2)) > 1e-6) {
    return 0;
  }
  const axis = Math.abs(a2[0] - a1[0]) >= Math.abs(a2[1] - a1[1]) ? 0 : 1;
  const aMin = Math.min(a1[axis], a2[axis]);
  const aMax = Math.max(a1[axis], a2[axis]);
  const bMin = Math.min(b1[axis], b2[axis]);
  const bMax = Math.max(b1[axis], b2[axis]);
  const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
  if (overlap <= 0) {
    return 0;
  }
  const aLen = Math.hypot(a2[0] - a1[0], a2[1] - a1[1]);
  const aSpan = aMax - aMin || 1;
  return overlap * (aLen / aSpan);
}

export function polygonsAdjacentOrOverlap(a: GeoJson, b: GeoJson): boolean {
  return sharedBoundaryLengthM(a, b) > ADJACENT_LENGTH_M || overlapAreaM2(a, b) > 0;
}

export function unionGeometries(geometries: GeoJson[]): GeoJson | null {
  const polygons: Position[][][] = [];
  for (const geometry of geometries) {
    if (!geometry || geometry.type === "Point") {
      return null;
    }
    polygons.push(...polygonsOf(geometry));
  }
  if (polygons.length === 0) {
    return null;
  }
  if (polygons.length === 1) {
    return { type: "Polygon", coordinates: polygons[0] };
  }
  return { type: "MultiPolygon", coordinates: polygons };
}

export function geometrySummary(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  try {
    const geo = value as GeoJson;
    const positions: Position[] = [];
    if (geo.type === "Point") {
      positions.push(geo.coordinates);
    } else {
      for (const polygon of polygonsOf(geo)) {
        positions.push(...polygon[0]);
      }
    }
    const lons = positions.map((pos) => pos[0]);
    const lats = positions.map((pos) => pos[1]);
    return {
      type: geo.type,
      vertexCount: positions.length,
      bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)],
    };
  } catch {
    return { type: "unknown" };
  }
}

export function bboxIntersects(geometry: GeoJson | null, bbox: [number, number, number, number]): boolean {
  if (!geometry) {
    return false;
  }
  const summary = geometrySummary(geometry);
  if (!summary || !Array.isArray(summary.bbox)) {
    return false;
  }
  const [minX, minY, maxX, maxY] = summary.bbox as number[];
  return !(maxX < bbox[0] || minX > bbox[2] || maxY < bbox[1] || minY > bbox[3]);
}

export function exclusiveOverlapRejected(a: GeoJson, b: GeoJson): boolean {
  return overlapAreaM2(a, b) > OVERLAP_AREA_M2;
}

import { badRequest } from "./errors.js";

export const EARTH_RADIUS_METERS = 6_371_008.8;
export const SQ_METERS_TO_SQ_FT = 10.7639104167;
export const SQ_METERS_PER_ACRE = 4046.8564224;

const EPS = 1e-12;
const AREA_EPS = 1e-6;

export type Position = [number, number];

export interface PolygonGeometry {
  type: "Polygon";
  coordinates: Position[][];
}

export interface MultiPolygonGeometry {
  type: "MultiPolygon";
  coordinates: Position[][][];
}

export type AreaGeometry = PolygonGeometry | MultiPolygonGeometry;

export interface LineStringGeometry {
  type: "LineString";
  coordinates: Position[];
}

export interface AreaResult {
  areaSqMeters: number;
  areaSqFt: number;
  areaAcres: number;
}

export interface SplitPreview {
  polygons: [PolygonGeometry, PolygonGeometry];
  areas: [AreaResult, AreaResult];
}

export function areaFromSqMeters(areaSqMeters: number): AreaResult {
  return {
    areaSqMeters,
    areaSqFt: areaSqMeters * SQ_METERS_TO_SQ_FT,
    areaAcres: areaSqMeters / SQ_METERS_PER_ACRE,
  };
}

export function isMappedGeometry(value: unknown): value is AreaGeometry {
  try {
    parseAreaGeometry(value);
    return true;
  } catch {
    return false;
  }
}

export function parseAreaGeometry(value: unknown): AreaGeometry {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw badRequest("geometryGeoJson must be a GeoJSON Polygon or MultiPolygon");
  }
  const geometry = value as { type?: unknown; coordinates?: unknown };
  if (geometry.type === "Polygon") {
    return { type: "Polygon", coordinates: parsePolygonCoordinates(geometry.coordinates, "Polygon") };
  }
  if (geometry.type === "MultiPolygon") {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 1) {
      throw badRequest("MultiPolygon coordinates must contain at least one polygon");
    }
    return {
      type: "MultiPolygon",
      coordinates: geometry.coordinates.map((polygon, index) =>
        parsePolygonCoordinates(polygon, `MultiPolygon[${index}]`),
      ),
    };
  }
  throw badRequest("geometryGeoJson must be a GeoJSON Polygon or MultiPolygon");
}

export function parseLineString(value: unknown): LineStringGeometry {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw badRequest("cutLine must be a GeoJSON LineString");
  }
  const geometry = value as { type?: unknown; coordinates?: unknown };
  if (geometry.type !== "LineString") {
    throw badRequest("cutLine must be a GeoJSON LineString");
  }
  if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
    throw badRequest("cutLine must contain at least two positions");
  }
  const coordinates = geometry.coordinates.map((position, index) => parsePosition(position, `cutLine[${index}]`));
  for (let i = 1; i < coordinates.length; i += 1) {
    if (samePosition(coordinates[i - 1], coordinates[i])) {
      throw badRequest("cutLine positions must be distinct");
    }
  }
  return { type: "LineString", coordinates };
}

export function computeArea(value: unknown): AreaResult {
  const geometry = parseAreaGeometry(value);
  const areaSqMeters = geometryAreaSqMeters(geometry);
  if (!(areaSqMeters > AREA_EPS)) {
    throw badRequest("geometry area must be greater than zero");
  }
  return areaFromSqMeters(areaSqMeters);
}

export function tryComputeArea(value: unknown): AreaResult | null {
  try {
    return computeArea(value);
  } catch {
    return null;
  }
}

export function splitGeometry(geometryValue: unknown, cutLineValue: unknown): SplitPreview {
  const geometry = parseAreaGeometry(geometryValue);
  const cutLine = parseLineString(cutLineValue);
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (polygons.length !== 1) {
    throw badRequest("cutLine split requires a single polygon");
  }
  const pieces = splitPolygon(polygons[0], cutLine.coordinates);
  const first = computeArea(pieces[0]);
  const second = computeArea(pieces[1]);
  return { polygons: pieces, areas: [first, second] };
}

export function geometryCentroid(value: unknown): { latitude: number; longitude: number } | null {
  if (!isMappedGeometry(value)) {
    return null;
  }
  const geometry = parseAreaGeometry(value);
  const positions: Position[] = [];
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) {
    for (const position of polygon[0].slice(0, -1)) {
      positions.push(position);
    }
  }
  if (!positions.length) {
    return null;
  }
  const longitude = positions.reduce((sum, position) => sum + position[0], 0) / positions.length;
  const latitude = positions.reduce((sum, position) => sum + position[1], 0) / positions.length;
  return { latitude, longitude };
}

function parsePolygonCoordinates(value: unknown, label: string): Position[][] {
  if (!Array.isArray(value) || value.length < 1) {
    throw badRequest(`${label} coordinates must contain at least one ring`);
  }
  const rings = value.map((ring, index) => parseRing(ring, `${label} ring ${index}`));
  const area = polygonAreaSqMeters(rings);
  if (!(area > AREA_EPS)) {
    throw badRequest("geometry area must be greater than zero");
  }
  return rings;
}

function parseRing(value: unknown, label: string): Position[] {
  if (!Array.isArray(value) || value.length < 4) {
    throw badRequest(`${label} must contain at least 4 positions`);
  }
  const ring = value.map((position, index) => parsePosition(position, `${label}[${index}]`));
  if (!samePosition(ring[0], ring[ring.length - 1])) {
    throw badRequest(`${label} must be closed`);
  }
  if (ringSelfIntersects(ring)) {
    throw badRequest(`${label} must not self-intersect`);
  }
  return ring;
}

function parsePosition(value: unknown, label: string): Position {
  if (!Array.isArray(value) || value.length < 2) {
    throw badRequest(`${label} must be a [longitude, latitude] pair`);
  }
  const longitude = value[0];
  const latitude = value[1];
  if (typeof longitude !== "number" || typeof latitude !== "number" || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    throw badRequest(`${label} coordinates must be finite numbers`);
  }
  if (longitude < -180 || longitude > 180) {
    throw badRequest(`${label} longitude must be between -180 and 180`);
  }
  if (latitude < -90 || latitude > 90) {
    throw badRequest(`${label} latitude must be between -90 and 90`);
  }
  return [longitude, latitude];
}

function geometryAreaSqMeters(geometry: AreaGeometry): number {
  if (geometry.type === "Polygon") {
    return polygonAreaSqMeters(geometry.coordinates);
  }
  return geometry.coordinates.reduce((sum, polygon) => sum + polygonAreaSqMeters(polygon), 0);
}

function polygonAreaSqMeters(rings: Position[][]): number {
  const outer = ringAreaSqMeters(rings[0]);
  const holes = rings.slice(1).reduce((sum, ring) => sum + ringAreaSqMeters(ring), 0);
  return outer - holes;
}

function ringAreaSqMeters(ring: Position[]): number {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const lon1 = toRad(ring[i][0]);
    const lat1 = toRad(ring[i][1]);
    const lon2 = toRad(ring[i + 1][0]);
    const lat2 = toRad(ring[i + 1][1]);
    let deltaLon = lon2 - lon1;
    if (deltaLon > Math.PI) {
      deltaLon -= 2 * Math.PI;
    } else if (deltaLon < -Math.PI) {
      deltaLon += 2 * Math.PI;
    }
    total += deltaLon * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  return Math.abs((total * EARTH_RADIUS_METERS * EARTH_RADIUS_METERS) / 2);
}

function ringSelfIntersects(ring: Position[]): boolean {
  const edgeCount = ring.length - 1;
  for (let i = 0; i < edgeCount; i += 1) {
    const a1 = ring[i];
    const a2 = ring[i + 1];
    for (let j = i + 1; j < edgeCount; j += 1) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === edgeCount - 1)) {
        continue;
      }
      if (segmentsIntersect(a1, a2, ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

function splitPolygon(rings: Position[][], cut: Position[]): [PolygonGeometry, PolygonGeometry] {
  const outer = rings[0];
  const holes = rings.slice(1);
  const extended = extendCutThroughPolygon(outer, cut);
  const hits = uniqueHits(collectBoundaryHits(outer, extended));
  if (hits.length !== 2) {
    throw badRequest("cutLine must cross the polygon boundary exactly twice");
  }
  const [leftRing, rightRing] = splitRing(outer, hits[0], hits[1]);
  const leftHoles: Position[][] = [];
  const rightHoles: Position[][] = [];
  for (const hole of holes) {
    if (collectBoundaryHits(hole, extended).length > 0) {
      throw badRequest("cutLine must not cross polygon holes");
    }
    const sample = hole[0];
    if (pointInRing(sample, leftRing)) {
      leftHoles.push(hole);
    } else if (pointInRing(sample, rightRing)) {
      rightHoles.push(hole);
    } else {
      throw badRequest("cutLine did not produce two valid polygons");
    }
  }
  const left: PolygonGeometry = { type: "Polygon", coordinates: [closeRing(leftRing), ...leftHoles] };
  const right: PolygonGeometry = { type: "Polygon", coordinates: [closeRing(rightRing), ...rightHoles] };
  parseAreaGeometry(left);
  parseAreaGeometry(right);
  return [left, right];
}

function extendCutThroughPolygon(ring: Position[], cut: Position[]): Position[] {
  const start = cut[0];
  const end = cut[cut.length - 1];
  const startInside = pointInRing(start, ring) && !pointOnRing(start, ring);
  const endInside = pointInRing(end, ring) && !pointOnRing(end, ring);
  if (!startInside && !endInside) {
    return cut;
  }
  const extended = cut.map((position) => [position[0], position[1]] as Position);
  if (startInside) {
    const next = cut[1];
    extended[0] = extendRayToBoundary(ring, start, start[0] - (next[0] - start[0]), start[1] - (next[1] - start[1]));
  }
  if (endInside) {
    const prev = cut[cut.length - 2];
    extended[extended.length - 1] = extendRayToBoundary(ring, end, end[0] + (end[0] - prev[0]), end[1] + (end[1] - prev[1]));
  }
  return extended;
}

function extendRayToBoundary(ring: Position[], origin: Position, dirLon: number, dirLat: number): Position {
  const far: Position = [origin[0] + dirLon * 1e6, origin[1] + dirLat * 1e6];
  const hits = collectBoundaryHits(ring, [origin, far]).filter((hit) => !samePosition(hit.point, origin));
  if (!hits.length) {
    throw badRequest("cutLine must cross the polygon boundary exactly twice");
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits[0].point;
}

interface BoundaryHit {
  point: Position;
  edgeIndex: number;
  t: number;
  distance: number;
}

function collectBoundaryHits(ring: Position[], line: Position[]): BoundaryHit[] {
  const hits: BoundaryHit[] = [];
  for (let i = 0; i < line.length - 1; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    for (let edge = 0; edge < ring.length - 1; edge += 1) {
      const hit = segmentIntersectionPoint(a, b, ring[edge], ring[edge + 1]);
      if (!hit) {
        continue;
      }
      hits.push({
        point: hit,
        edgeIndex: edge,
        t: edgeParameter(ring[edge], ring[edge + 1], hit),
        distance: distanceSq(line[0], hit),
      });
    }
  }
  return hits;
}

function uniqueHits(hits: BoundaryHit[]): BoundaryHit[] {
  const unique: BoundaryHit[] = [];
  for (const hit of hits) {
    if (!unique.some((existing) => samePosition(existing.point, hit.point))) {
      unique.push(hit);
    }
  }
  unique.sort((a, b) => a.edgeIndex - b.edgeIndex || a.t - b.t);
  return unique;
}

function splitRing(ring: Position[], first: BoundaryHit, second: BoundaryHit): [Position[], Position[]] {
  const withHits = insertHits(ring, [first, second]);
  const start = indexOfPosition(withHits, first.point);
  const end = indexOfPosition(withHits, second.point);
  if (start < 0 || end < 0) {
    throw badRequest("cutLine did not produce two valid polygons");
  }
  const pathA = walkRing(withHits, start, end);
  const pathB = walkRing(withHits, end, start);
  if (pathA.length < 3 || pathB.length < 3) {
    throw badRequest("cutLine did not produce two valid polygons");
  }
  return [pathA, pathB];
}

function insertHits(ring: Position[], hits: BoundaryHit[]): Position[] {
  const ordered = [...hits].sort((a, b) => a.edgeIndex - b.edgeIndex || a.t - b.t);
  const next: Position[] = [];
  for (let i = 0; i < ring.length - 1; i += 1) {
    next.push(ring[i]);
    for (const hit of ordered) {
      if (hit.edgeIndex === i && !samePosition(hit.point, ring[i]) && !samePosition(hit.point, ring[i + 1])) {
        next.push(hit.point);
      }
    }
  }
  next.push(ring[ring.length - 1]);
  return next;
}

function walkRing(ring: Position[], from: number, to: number): Position[] {
  const open = ring.slice(0, -1);
  const path: Position[] = [];
  let index = from;
  path.push(open[index]);
  while (index !== to) {
    index = (index + 1) % open.length;
    path.push(open[index]);
    if (path.length > open.length + 1) {
      break;
    }
  }
  return path;
}

function closeRing(path: Position[]): Position[] {
  if (!path.length) {
    return path;
  }
  if (samePosition(path[0], path[path.length - 1])) {
    return path;
  }
  return [...path, [path[0][0], path[0][1]]];
}

function indexOfPosition(ring: Position[], point: Position): number {
  const open = ring.slice(0, -1);
  return open.findIndex((position) => samePosition(position, point));
}

function segmentIntersectionPoint(a: Position, b: Position, c: Position, d: Position): Position | null {
  const denom = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
  if (Math.abs(denom) < EPS) {
    if (pointOnSegment(a, c, d)) {
      return a;
    }
    if (pointOnSegment(b, c, d)) {
      return b;
    }
    if (pointOnSegment(c, a, b)) {
      return c;
    }
    if (pointOnSegment(d, a, b)) {
      return d;
    }
    return null;
  }
  const t = ((a[0] - c[0]) * (c[1] - d[1]) - (a[1] - c[1]) * (c[0] - d[0])) / denom;
  const u = ((a[0] - c[0]) * (a[1] - b[1]) - (a[1] - c[1]) * (a[0] - b[0])) / denom;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) {
    return null;
  }
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  return segmentIntersectionPoint(a, b, c, d) !== null;
}

function pointOnSegment(point: Position, a: Position, b: Position): boolean {
  const cross = (point[1] - a[1]) * (b[0] - a[0]) - (point[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(cross) > 1e-9) {
    return false;
  }
  const dot = (point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1]);
  if (dot < -EPS) {
    return false;
  }
  const lengthSq = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  return dot - lengthSq <= EPS;
}

function pointOnRing(point: Position, ring: Position[]): boolean {
  for (let i = 0; i < ring.length - 1; i += 1) {
    if (pointOnSegment(point, ring[i], ring[i + 1])) {
      return true;
    }
  }
  return false;
}

function pointInRing(point: Position, ring: Position[]): boolean {
  if (pointOnRing(point, ring)) {
    return true;
  }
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

function edgeParameter(a: Position, b: Position, point: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq < EPS) {
    return 0;
  }
  return ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq;
}

function samePosition(a: Position, b: Position): boolean {
  return Math.abs(a[0] - b[0]) <= 1e-10 && Math.abs(a[1] - b[1]) <= 1e-10;
}

function distanceSq(a: Position, b: Position): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
}

function toRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

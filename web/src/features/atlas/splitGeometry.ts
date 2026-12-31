export interface RingPoint {
  lng: number;
  lat: number;
}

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

function intersect(a: RingPoint, b: RingPoint, c: RingPoint, d: RingPoint): RingPoint | null {
  const den = (a.lng - b.lng) * (c.lat - d.lat) - (a.lat - b.lat) * (c.lng - d.lng);
  if (Math.abs(den) < 1e-12) return null;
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
  if (hits.length < 2) return null;
  const first = hits[0];
  const second = hits[hits.length - 1];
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

export function polygonArea(points: RingPoint[]): number {
  return area(points);
}

export function ringFromGeometry(geometry: { type?: string; coordinates?: unknown } | null | undefined): RingPoint[] {
  if (!geometry || geometry.type !== "Polygon" || !Array.isArray(geometry.coordinates)) return [];
  const ring = (geometry.coordinates as number[][][])[0] ?? [];
  return ring.map((pair) => ({ lng: Number(pair[0]), lat: Number(pair[1]) }));
}

export function geometryFromRing(points: RingPoint[]) {
  const ring = closeRing(points).map((point) => [point.lng, point.lat]);
  return { type: "Polygon" as const, coordinates: [ring] };
}

export function centroid(points: RingPoint[]): RingPoint {
  const ring = points.length ? points : [{ lng: 0, lat: 0 }];
  return {
    lng: ring.reduce((sum, point) => sum + point.lng, 0) / ring.length,
    lat: ring.reduce((sum, point) => sum + point.lat, 0) / ring.length,
  };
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
  const outside = children.some((child) =>
    child.some((point) => {
      const ring = closeRing(parent);
      let wn = 0;
      for (let i = 0; i < ring.length - 1; i += 1) {
        if (ring[i].lat <= point.lat) {
          if (ring[i + 1].lat > point.lat && side(ring[i], ring[i + 1], point) > 0) wn += 1;
        } else if (ring[i + 1].lat <= point.lat && side(ring[i], ring[i + 1], point) < 0) {
          wn -= 1;
        }
      }
      return wn === 0;
    }),
  );
  const overlap = children.length > 1 && childArea > parentArea * 1.01;
  const gap = parentArea > 0 && childArea < parentArea * 0.99;
  return { outside, overlap, gap };
}

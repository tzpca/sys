import { statusColor } from "./atlasState";

interface Feature {
  id?: string;
  geometry?: { type: string; coordinates: unknown } | null;
  properties?: { name?: string; code?: string; status?: string; kind?: string; id?: string };
}

function positionsOf(geometry: Feature["geometry"]): Array<[number, number]> {
  if (!geometry) return [];
  if (geometry.type === "Point") return [geometry.coordinates as [number, number]];
  if (geometry.type === "Polygon") return ((geometry.coordinates as number[][][])[0] ?? []) as Array<[number, number]>;
  if (geometry.type === "MultiPolygon") {
    return ((geometry.coordinates as number[][][][])[0]?.[0] ?? []) as Array<[number, number]>;
  }
  return [];
}

export function FallbackCanvas({
  features,
  selected,
  highlights,
  onSelect,
}: {
  features: Feature[];
  selected: string | null;
  highlights?: string[];
  onSelect: (id: string) => void;
}) {
  const located = features.filter((feature) => positionsOf(feature.geometry).length > 0);
  if (located.length === 0) {
    return <p>No mapped locations yet.</p>;
  }
  const highlightSet = new Set(highlights?.length ? highlights : selected ? [selected] : []);
  const focused = highlightSet.size > 0
    ? located.filter((feature) => highlightSet.has(`${feature.properties?.kind ?? "asset"}:${feature.properties?.id ?? feature.id}`))
    : [];
  const points = (focused.length > 0 ? focused : located).flatMap((feature) => positionsOf(feature.geometry));
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 0.002;
  const width = Math.max(maxX - minX, 0.001) + pad * 2;
  const height = Math.max(maxY - minY, 0.001) + pad * 2;
  const project = (point: [number, number]) => {
    const x = ((point[0] - minX + pad) / width) * 100;
    const y = (1 - (point[1] - minY + pad) / height) * 100;
    return `${x},${y}`;
  };
  return (
    <svg className="atlas-fallback" viewBox="0 0 100 100" role="img" aria-label="Saved boundaries">
      {[20, 40, 60, 80].map((value) => (
        <g key={value}>
          <line x1={value} y1={0} x2={value} y2={100} className="graticule" />
          <line x1={0} y1={value} x2={100} y2={value} className="graticule" />
        </g>
      ))}
      {located.map((feature) => {
        const id = String(feature.properties?.id ?? feature.id);
        const selectId = `${feature.properties?.kind ?? "asset"}:${id}`;
        const pts = positionsOf(feature.geometry);
        const color = statusColor(feature.properties?.status ?? "vacant");
        if (feature.geometry?.type === "Point" || pts.length === 1) {
          const [x, y] = project(pts[0]).split(",").map(Number);
          return (
            <circle
              key={selectId}
              cx={x}
              cy={y}
              r={highlightSet.has(selectId) ? 2.4 : 1.8}
              fill={color}
              tabIndex={0}
              onClick={() => onSelect(selectId)}
            />
          );
        }
        return (
          <polygon
            key={selectId}
            points={pts.map(project).join(" ")}
            fill={color}
            fillOpacity={0.35}
            stroke={highlightSet.has(selectId) ? "#111" : color}
            strokeWidth={highlightSet.has(selectId) ? 0.8 : 0.4}
            tabIndex={0}
            onClick={() => onSelect(selectId)}
          />
        );
      })}
    </svg>
  );
}

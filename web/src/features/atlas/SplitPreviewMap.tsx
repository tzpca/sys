import { useEffect, useRef } from "react";
import L from "leaflet";
import { centroid, type RingPoint } from "./splitGeometry";

const COLORS = ["#0f6b5c", "#b45309", "#1d4ed8", "#7c3aed"];

export function SplitPreviewMap({
  parent,
  pieces,
  labels,
  line,
  onAddPoint,
  onAssign,
}: {
  parent: RingPoint[];
  pieces: RingPoint[][];
  labels: string[];
  line: RingPoint[];
  onAddPoint: (point: RingPoint) => void;
  onAssign: (index: number) => void;
}) {
  const node = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!node.current) return;
    const map = L.map(node.current, { zoomControl: true, attributionControl: false }).setView([parent[0]?.lat ?? 43.5, parent[0]?.lng ?? -79.7], 16);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const group = L.featureGroup();
    if (parent.length >= 3) {
      L.polygon(parent.map((point) => [point.lat, point.lng] as [number, number]), { color: "#111", weight: 2, fillOpacity: 0.05 }).addTo(group);
    }
    pieces.forEach((piece, index) => {
      const layer = L.polygon(piece.map((point) => [point.lat, point.lng] as [number, number]), {
        color: COLORS[index % COLORS.length],
        fillOpacity: 0.35,
      });
      layer.on("click", () => onAssign(index));
      layer.addTo(group);
      const center = centroid(piece);
      L.marker([center.lat, center.lng], {
        icon: L.divIcon({ className: "split-label", html: labels[index] ?? `Successor ${index + 1}` }),
      }).addTo(group);
    });
    if (line.length > 0) {
      L.polyline(line.map((point) => [point.lat, point.lng] as [number, number]), { color: "#b91c1c" }).addTo(group);
    }
    group.addTo(map);
    if (group.getLayers().length > 0) {
      map.fitBounds(group.getBounds().pad(0.2));
    }
    const click = (event: L.LeafletMouseEvent) => onAddPoint({ lat: event.latlng.lat, lng: event.latlng.lng });
    const dbl = () => undefined;
    map.on("click", click);
    map.on("dblclick", dbl);
    return () => {
      map.removeLayer(group);
      map.off("click", click);
      map.off("dblclick", dbl);
    };
  }, [parent, pieces, labels, line, onAddPoint, onAssign]);

  return <div ref={node} className="split-preview-map" role="application" aria-label="Split preview map" />;
}

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { api } from "../../api/client";
import { centroid, type RingPoint } from "./splitGeometry";
import type { AtlasConfig } from "./AtlasMap";

const COLORS = ["#0f6b5c", "#b45309", "#1d4ed8", "#7c3aed"];

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function SplitPreviewMap({
  parent,
  pieces,
  labels,
  line,
  floorplanUrl,
  floorplanOnly,
  onAddPoint,
  onFinishLine,
  onAssign,
}: {
  parent: RingPoint[];
  pieces: RingPoint[][];
  labels: string[];
  line: RingPoint[];
  floorplanUrl?: string | null;
  floorplanOnly?: boolean;
  onAddPoint: (point: RingPoint) => void;
  onFinishLine: () => void;
  onAssign: (index: number) => void;
}) {
  const node = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [config, setConfig] = useState<AtlasConfig | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    api.get<AtlasConfig>("/api/v1/atlas/config").then(setConfig).catch(() => setTilesFailed(true));
  }, []);

  useEffect(() => {
    if (!node.current) return;
    const map = L.map(node.current, { zoomControl: true, attributionControl: true, doubleClickZoom: false })
      .setView([parent[0]?.lat ?? 43.5, parent[0]?.lng ?? -79.7], 16);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !config || floorplanOnly) return;
    map.eachLayer((item) => {
      if (item instanceof L.TileLayer) map.removeLayer(item);
    });
    const tiles = L.tileLayer(config.street.tileUrl, {
      attribution: config.street.attribution,
      maxZoom: config.street.maxZoom,
    });
    tiles.on("tileerror", () => setTilesFailed(true));
    tiles.addTo(map);
  }, [config, floorplanOnly]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const group = L.featureGroup();
    if (floorplanUrl) {
      const source = parent.length >= 3 ? parent : pieces.flat();
      const lats = source.length ? source.map((point) => point.lat) : [0, 1];
      const lngs = source.length ? source.map((point) => point.lng) : [0, 1];
      L.imageOverlay(floorplanUrl, [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]], {
        opacity: 0.9,
        interactive: false,
      }).addTo(group);
    }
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
      const label = document.createElement("span");
      label.textContent = labels[index] ?? `Successor ${index + 1}`;
      L.marker([center.lat, center.lng], {
        icon: L.divIcon({ className: "split-label", html: label.outerHTML || escapeHtml(labels[index] ?? "") }),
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
    const dbl = (event: L.LeafletMouseEvent) => {
      L.DomEvent.stop(event);
      onFinishLine();
    };
    map.on("click", click);
    map.on("dblclick", dbl);
    return () => {
      map.removeLayer(group);
      map.off("click", click);
      map.off("dblclick", dbl);
    };
  }, [parent, pieces, labels, line, floorplanUrl, floorplanOnly, onAddPoint, onFinishLine, onAssign]);

  return (
    <div className="stack">
      {tilesFailed ? <p className="muted">Map tiles unavailable. Showing the split on a blank canvas.</p> : null}
      <div ref={node} className="split-preview-map" role="application" aria-label="Split preview map" />
    </div>
  );
}

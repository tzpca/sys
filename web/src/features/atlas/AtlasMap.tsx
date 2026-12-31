import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { statusColor } from "./atlasState";

L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
});

export interface AtlasConfig {
  street: { tileUrl: string; attribution: string; maxZoom: number; enabled: boolean };
  satellite: { tileUrl: string; attribution: string; maxZoom: number; enabled: boolean };
  tileTimeoutMs: number;
}

export function AtlasMap({
  config,
  layer,
  features,
  selected,
  editMode,
  tool,
  onSelect,
  onMapClick,
  onTilesFailed,
  retryToken,
}: {
  config: AtlasConfig;
  layer: "street" | "satellite";
  features: any[];
  selected: string | null;
  editMode: boolean;
  tool: string;
  onSelect: (id: string) => void;
  onMapClick: (lat: number, lng: number) => void;
  onTilesFailed: () => void;
  retryToken: number;
}) {
  const node = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!node.current) return;
    const map = L.map(node.current, { zoomControl: true, attributionControl: true }).setView([20, 0], 2);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.eachLayer((item) => {
      if (item instanceof L.TileLayer) map.removeLayer(item);
    });
    const active = layer === "satellite" && config.satellite.enabled ? config.satellite : config.street;
    let loaded = 0;
    let failed = 0;
    const tiles = L.tileLayer(active.tileUrl, {
      attribution: active.attribution,
      maxZoom: active.maxZoom,
    });
    const timer = window.setTimeout(() => {
      if (loaded === 0) onTilesFailed();
    }, config.tileTimeoutMs);
    tiles.on("tileload", () => {
      loaded += 1;
    });
    tiles.on("tileerror", () => {
      failed += 1;
      if (failed > loaded) onTilesFailed();
    });
    tiles.addTo(map);
    return () => window.clearTimeout(timer);
  }, [config, layer, retryToken, onTilesFailed]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const group = L.featureGroup();
    for (const feature of features) {
      const props = feature.properties ?? {};
      const selectId = `${props.kind}:${props.id}`;
      const color = statusColor(props.status ?? "vacant");
      if (!feature.geometry) continue;
      if (feature.geometry.type === "Point") {
        const [lng, lat] = feature.geometry.coordinates;
        const marker = L.circleMarker([lat, lng], {
          radius: selected === selectId ? 10 : 7,
          color,
          fillColor: color,
          fillOpacity: 0.9,
        });
        marker.on("click", () => onSelect(selectId));
        marker.addTo(group);
      } else {
        const layerGeo = L.geoJSON(feature as GeoJSON.GeoJsonObject, {
          style: { color, weight: selected === selectId ? 3 : 2, fillOpacity: 0.25 },
        });
        layerGeo.on("click", () => onSelect(selectId));
        layerGeo.addTo(group);
      }
    }
    group.addTo(map);
    if (group.getLayers().length > 0) {
      map.fitBounds(group.getBounds().pad(0.2));
    }
    const click = (event: L.LeafletMouseEvent) => {
      if (editMode && tool === "pin") onMapClick(event.latlng.lat, event.latlng.lng);
    };
    map.on("click", click);
    return () => {
      map.removeLayer(group);
      map.off("click", click);
    };
  }, [features, selected, editMode, tool, onSelect, onMapClick]);

  return <div ref={node} className="atlas-map" role="application" aria-label="Portfolio atlas map" />;
}

export function resetMapExtent(features: any[]): void {
  void features;
}

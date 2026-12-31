import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { statusColor } from "./atlasState";
import { featureVertices, ringToPolygon, snapPoint, type LatLng } from "./atlasDraw";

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
  highlights,
  editMode,
  tool,
  draftPoints,
  floorplanOverlay,
  onSelect,
  onMapClick,
  onDraftChange,
  onTilesFailed,
  retryToken,
}: {
  config: AtlasConfig;
  layer: "street" | "satellite";
  features: any[];
  selected: string | null;
  highlights?: string[];
  editMode: boolean;
  tool: string;
  draftPoints: LatLng[];
  floorplanOverlay?: {
    url: string;
    south: number;
    west: number;
    north: number;
    east: number;
    rotationDeg: number;
    opacity: number;
  } | null;
  onSelect: (id: string) => void;
  onMapClick: (lat: number, lng: number) => void;
  onDraftChange: (points: LatLng[]) => void;
  onTilesFailed: () => void;
  retryToken: number;
}) {
  const node = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const fitted = useRef(false);
  const fittedSelection = useRef<string | null>(null);
  const appliedRetryToken = useRef(0);
  const featuresRef = useRef(features);
  const selectedRef = useRef(selected);
  const highlightsRef = useRef(highlights);
  featuresRef.current = features;
  selectedRef.current = selected;
  highlightsRef.current = highlights;

  useEffect(() => {
    if (!node.current) return;
    const map = L.map(node.current, { zoomControl: true, attributionControl: true }).setView([20, 0], 2);
    mapRef.current = map;
    const resize = () => map.invalidateSize();
    window.addEventListener("resize", resize);
    const observer = new ResizeObserver(resize);
    observer.observe(node.current);
    return () => {
      window.removeEventListener("resize", resize);
      observer.disconnect();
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
    const highlightSet = new Set(highlights?.length ? highlights : selected ? [selected] : []);
    for (const feature of features) {
      const props = feature.properties ?? {};
      const selectId = `${props.kind}:${props.id}`;
      const color = statusColor(props.status ?? "vacant");
      if (!feature.geometry) continue;
      const active = highlightSet.has(selectId);
      if (feature.geometry.type === "Point") {
        const [lng, lat] = feature.geometry.coordinates;
        const marker = L.circleMarker([lat, lng], {
          radius: active ? 10 : 7,
          color,
          fillColor: color,
          fillOpacity: 0.9,
        });
        marker.on("click", () => {
          if (editMode) return;
          onSelect(selectId);
        });
        marker.addTo(group);
      } else {
        const layerGeo = L.geoJSON(feature as GeoJSON.GeoJsonObject, {
          style: { color, weight: active ? 3 : 2, fillOpacity: 0.25, className: active ? "atlas-highlight" : "" },
        });
        layerGeo.on("click", () => {
          if (editMode) return;
          onSelect(selectId);
        });
        layerGeo.addTo(group);
      }
    }
    group.addTo(map);
    const selectionKey = highlights?.length ? highlights.join("|") : selected;
    if (!editMode && selectionKey && selectionKey !== fittedSelection.current) {
      const focus = L.featureGroup();
      for (const feature of features) {
        const props = feature.properties ?? {};
        const selectId = `${props.kind}:${props.id}`;
        const wanted = highlights?.length ? highlights.includes(selectId) : selectId === selected;
        if (!wanted || !feature.geometry) continue;
        if (feature.geometry.type === "Point") {
          const [lng, lat] = feature.geometry.coordinates;
          L.circleMarker([lat, lng]).addTo(focus);
        } else {
          L.geoJSON(feature as GeoJSON.GeoJsonObject).addTo(focus);
        }
      }
      if (focus.getLayers().length > 0) {
        const bounds = focus.getBounds();
        if (bounds.isValid()) {
          if (focus.getLayers().length === 1 && features.find((feature) => `${feature.properties?.kind}:${feature.properties?.id}` === selected)?.geometry?.type === "Point") {
            map.setView(bounds.getCenter(), 17);
          } else {
            map.fitBounds(bounds.pad(0.2));
          }
        }
        fittedSelection.current = selectionKey;
        fitted.current = true;
      }
    } else if (!editMode && !fitted.current && group.getLayers().length > 0) {
      map.fitBounds(group.getBounds().pad(0.2));
      fitted.current = true;
    }
    map.invalidateSize();
    const draftLayer = L.featureGroup();
    if (draftPoints.length > 0) {
      L.polyline(draftPoints.map((point) => [point.lat, point.lng] as [number, number]), { color: "#0f6b5c" }).addTo(draftLayer);
      draftPoints.forEach((point, index) => {
        const handle = L.circleMarker([point.lat, point.lng], { radius: 6, color: "#0f6b5c" });
        if (editMode && tool === "reshape") {
          handle.on("mousedown", () => {
            map.dragging.disable();
            const move = (event: L.LeafletMouseEvent) => {
              const snapped = snapPoint(event.latlng, featureVertices(features), map);
              const next = [...draftPoints];
              next[index] = snapped;
              onDraftChange(next);
            };
            const up = () => {
              map.dragging.enable();
              map.off("mousemove", move);
              map.off("mouseup", up);
            };
            map.on("mousemove", move);
            map.on("mouseup", up);
          });
        }
        handle.addTo(draftLayer);
      });
      if (draftPoints.length >= 3) {
        L.polygon(draftPoints.map((point) => [point.lat, point.lng] as [number, number]), { color: "#0f6b5c", fillOpacity: 0.15 }).addTo(draftLayer);
      }
    }
    draftLayer.addTo(map);
    let overlay: L.ImageOverlay | null = null;
    if (floorplanOverlay) {
      overlay = L.imageOverlay(
        floorplanOverlay.url,
        [[floorplanOverlay.south, floorplanOverlay.west], [floorplanOverlay.north, floorplanOverlay.east]],
        { opacity: floorplanOverlay.opacity, interactive: false },
      );
      overlay.addTo(map);
      overlay.on("load", () => {
        const image = overlay?.getElement();
        if (!image) return;
        image.style.transformOrigin = "center center";
        image.style.transform = `${image.style.transform} rotate(${floorplanOverlay.rotationDeg}deg)`;
      });
    }
    const click = (event: L.LeafletMouseEvent) => {
      if (!editMode) return;
      const snapped = snapPoint(event.latlng, [...featureVertices(features), ...draftPoints], map);
      if (tool === "pin") onMapClick(snapped.lat, snapped.lng);
      if (tool === "draw" || tool === "split") onDraftChange([...draftPoints, snapped]);
    };
    const dbl = () => {
      if (editMode && (tool === "draw" || tool === "split") && draftPoints.length >= 3) {
        onDraftChange(draftPoints);
      }
    };
    map.on("click", click);
    map.on("dblclick", dbl);
    return () => {
      map.removeLayer(group);
      map.removeLayer(draftLayer);
      if (overlay) map.removeLayer(overlay);
      map.off("click", click);
      map.off("dblclick", dbl);
    };
  }, [features, selected, highlights, editMode, tool, draftPoints, floorplanOverlay, onSelect, onMapClick, onDraftChange]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (retryToken && retryToken !== appliedRetryToken.current && !editMode) {
      const group = L.featureGroup();
      for (const feature of featuresRef.current) {
        if (!feature.geometry) continue;
        if (feature.geometry.type === "Point") {
          const [lng, lat] = feature.geometry.coordinates;
          L.circleMarker([lat, lng]).addTo(group);
        } else {
          L.geoJSON(feature as GeoJSON.GeoJsonObject).addTo(group);
        }
      }
      if (group.getLayers().length > 0) {
        map.fitBounds(group.getBounds().pad(0.2));
      }
      fitted.current = true;
      fittedSelection.current = highlightsRef.current?.length
        ? highlightsRef.current.join("|")
        : selectedRef.current;
      appliedRetryToken.current = retryToken;
    }
    map.invalidateSize();
  }, [retryToken, editMode]);

  return <div ref={node} className="atlas-map" role="application" aria-label="Portfolio atlas map" />;
}

export function draftPolygon(points: LatLng[]) {
  return points.length >= 3 ? ringToPolygon(points) : null;
}

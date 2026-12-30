export function latLngsToPolygon(latlngs) {
  const ring = latlngs.map((point) => [point.lng, point.lat]);
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
    ring.push([ring[0][0], ring[0][1]]);
  }
  return { type: "Polygon", coordinates: [ring] };
}

export function polygonToLatLngs(geometry) {
  if (!geometry || geometry.type !== "Polygon" || !Array.isArray(geometry.coordinates) || !geometry.coordinates[0]) {
    return [];
  }
  const ring = geometry.coordinates[0];
  const open = ring.length > 1 ? ring.slice(0, -1) : ring;
  return open.map((position) => ({ lat: position[1], lng: position[0] }));
}

export function formatArea(area) {
  if (!area || area.areaSqMeters == null) {
    return "Area: —";
  }
  const sqft = Math.round(area.areaSqFt).toLocaleString("en-CA");
  const acres = area.areaAcres.toFixed(3);
  const sqm = area.areaSqMeters.toFixed(1);
  return `Area: ${sqft} sq ft · ${acres} acres · ${sqm} m²`;
}

export function dashArrayFor(status) {
  const styles = getComputedStyle(document.documentElement);
  if (status === "occupied") {
    return styles.getPropertyValue("--map-occupied-dash").trim() || "0";
  }
  if (status === "retired") {
    return styles.getPropertyValue("--map-retired-dash").trim() || "2 6";
  }
  return styles.getPropertyValue("--map-vacant-dash").trim() || "8 6";
}

export function zoneStyle(status, selected) {
  const styles = getComputedStyle(document.documentElement);
  const color =
    status === "occupied"
      ? styles.getPropertyValue("--map-occupied-stroke").trim()
      : status === "retired"
        ? styles.getPropertyValue("--map-retired-stroke").trim()
        : styles.getPropertyValue("--map-vacant-stroke").trim();
  const fill =
    status === "occupied"
      ? styles.getPropertyValue("--map-occupied-fill").trim()
      : status === "retired"
        ? styles.getPropertyValue("--map-retired-fill").trim()
        : styles.getPropertyValue("--map-vacant-fill").trim();
  return {
    color,
    fillColor: fill,
    weight: selected ? 4 : 2,
    dashArray: dashArrayFor(status),
    fillOpacity: 0.35,
  };
}

export function propertyStyle() {
  const styles = getComputedStyle(document.documentElement);
  return {
    color: styles.getPropertyValue("--map-property-stroke").trim() || "#1f3a5f",
    weight: 3,
    dashArray: styles.getPropertyValue("--map-property-dash").trim() || "10 4",
    fill: false,
  };
}

export function centreLabel(props) {
  if (props.featureType === "property") {
    return props.name;
  }
  if (props.occupancyStatus === "occupied") {
    const active = (props.agreements || []).filter((item) => item.status === "active");
    if (active.length > 1) {
      return `OCCUPIED · ${active.length} agreements`;
    }
    const tenant = active[0] ? active[0].tenantName : "";
    return tenant ? `OCCUPIED · ${tenant}` : "OCCUPIED";
  }
  return props.statusLabel || "VACANT";
}

export function accessibleName(props) {
  if (props.featureType === "property") {
    return `${props.name}, property boundary`;
  }
  const label = centreLabel(props);
  return `${props.name}, ${label}`;
}

export function createOfflineGridLayer(L) {
  const Grid = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement("canvas");
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;
      const ctx = tile.getContext("2d");
      const styles = getComputedStyle(document.documentElement);
      ctx.fillStyle = styles.getPropertyValue("--map-grid-bg").trim() || "#d9e2ea";
      ctx.fillRect(0, 0, size.x, size.y);
      ctx.strokeStyle = styles.getPropertyValue("--map-grid-line").trim() || "#8a96a3";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(size.x, 0);
      ctx.lineTo(size.x, size.y);
      ctx.stroke();
      ctx.fillStyle = styles.getPropertyValue("--map-grid-label").trim() || "#1b1f24";
      ctx.font = "12px sans-serif";
      ctx.fillText(`${coords.z}/${coords.x}/${coords.y}`, 8, 16);
      return tile;
    },
  });
  return new Grid({ tileSize: 256, attribution: "Offline Grid" });
}

export function applyBasemap(map, L, kind, config, offlineLayer, onTileError) {
  map.eachLayer((layer) => {
    if (layer && layer._sysBasemap) {
      map.removeLayer(layer);
    }
  });
  if (kind === "street" && config.streetTileUrl) {
    const layer = L.tileLayer(config.streetTileUrl, { attribution: "Street" });
    layer._sysBasemap = true;
    layer.on("tileerror", onTileError);
    layer.addTo(map);
    return "street";
  }
  if (kind === "satellite" && config.satelliteTileUrl) {
    const layer = L.tileLayer(config.satelliteTileUrl, { attribution: "Satellite" });
    layer._sysBasemap = true;
    layer.on("tileerror", onTileError);
    layer.addTo(map);
    return "satellite";
  }
  offlineLayer._sysBasemap = true;
  offlineLayer.addTo(map);
  return "offline";
}

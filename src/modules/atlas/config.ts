export const DEFAULT_STREET_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_STREET_ATTRIBUTION = "© OpenStreetMap contributors";
export const DEFAULT_SATELLITE_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const DEFAULT_SATELLITE_ATTRIBUTION =
  "Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";

export interface AtlasLayerConfig {
  tileUrl: string;
  attribution: string;
  maxZoom: number;
  enabled: boolean;
}

export interface AtlasRuntimeConfig {
  street: AtlasLayerConfig;
  satellite: AtlasLayerConfig;
  tileTimeoutMs: number;
}

function validTemplate(value: string): boolean {
  return (value.startsWith("https://") || value.startsWith("/")) && value.includes("{z}") && value.includes("{x}") && value.includes("{y}");
}

function readTemplate(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  if (!validTemplate(raw)) {
    console.error(`Invalid ${name}; using default tile template`);
    return fallback;
  }
  return raw;
}

function readText(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  return raw && raw.length > 0 ? raw : fallback;
}

function readZoom(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 22) {
    console.error(`Invalid ${name}; using default max zoom`);
    return fallback;
  }
  return value;
}

function readTimeout(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 120000) {
    console.error(`Invalid ${name}; using default tile timeout`);
    return fallback;
  }
  return value;
}

export function loadAtlasConfig(): AtlasRuntimeConfig {
  const satelliteEnabled = process.env.SYS_ATLAS_SATELLITE_ENABLED?.trim() !== "0";
  return {
    street: {
      tileUrl: readTemplate("SYS_ATLAS_STREET_TILE_URL", DEFAULT_STREET_TILE_URL),
      attribution: readText("SYS_ATLAS_STREET_ATTRIBUTION", DEFAULT_STREET_ATTRIBUTION),
      maxZoom: readZoom("SYS_ATLAS_STREET_MAX_ZOOM", 19),
      enabled: true,
    },
    satellite: {
      tileUrl: readTemplate("SYS_ATLAS_SATELLITE_TILE_URL", DEFAULT_SATELLITE_TILE_URL),
      attribution: readText("SYS_ATLAS_SATELLITE_ATTRIBUTION", DEFAULT_SATELLITE_ATTRIBUTION),
      maxZoom: readZoom("SYS_ATLAS_SATELLITE_MAX_ZOOM", 19),
      enabled: satelliteEnabled,
    },
    tileTimeoutMs: readTimeout("SYS_ATLAS_TILE_TIMEOUT_MS", 8000),
  };
}

export function publicAtlasConfig() {
  const config = loadAtlasConfig();
  return {
    street: {
      tileUrl: config.street.tileUrl,
      attribution: config.street.attribution,
      maxZoom: config.street.maxZoom,
      enabled: config.street.enabled,
    },
    satellite: {
      tileUrl: config.satellite.tileUrl,
      attribution: config.satellite.attribution,
      maxZoom: config.satellite.maxZoom,
      enabled: config.satellite.enabled,
    },
    tileTimeoutMs: config.tileTimeoutMs,
  };
}

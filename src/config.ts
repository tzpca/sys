import { defaultDbPath } from "./paths.js";

export type DbDriver = "sqlite" | "postgres";

export interface AppConfig {
  host: string;
  port: number;
  dbDriver: DbDriver;
  dbPath: string;
  pgUrl: string | null;
  cookieSecure: boolean;
}

export function resolveBindHost(): string {
  const host = process.env.SYS_HOST?.trim();
  return host && host.length > 0 ? host : "127.0.0.1";
}

export function resolveBindPort(): number {
  const raw = process.env.SYS_PORT?.trim();
  if (!raw) {
    return 3000;
  }
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 ? port : 3000;
}

export function resolveDbPath(explicit?: string): string {
  if (explicit && explicit.trim() !== "") {
    return explicit;
  }
  const fromEnv = process.env.SYS_DB_PATH?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return defaultDbPath();
}

export function resolveDbDriver(): DbDriver {
  return process.env.SYS_DB_DRIVER === "postgres" ? "postgres" : "sqlite";
}

export { loadAtlasConfig, publicAtlasConfig } from "./modules/atlas/config.js";

export function loadConfig(): AppConfig {
  return {
    host: resolveBindHost(),
    port: resolveBindPort(),
    dbDriver: resolveDbDriver(),
    dbPath: resolveDbPath(),
    pgUrl: process.env.SYS_PG_URL?.trim() || process.env.DATABASE_URL?.trim() || null,
    cookieSecure: process.env.SYS_COOKIE_SECURE === "1",
  };
}

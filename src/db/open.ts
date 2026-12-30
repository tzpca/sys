import { loadConfig, resolveDbPath } from "../config.js";
import type { DbAdapter } from "./adapter.js";
import { openPostgres } from "./postgres.js";
import { openSqlite } from "./sqlite.js";

export function openDatabase(explicitPath?: string): DbAdapter {
  const config = loadConfig();
  if (config.dbDriver === "postgres") {
    if (!config.pgUrl) {
      throw new Error("SYS_PG_URL or DATABASE_URL is required when SYS_DB_DRIVER=postgres");
    }
    return openPostgres(config.pgUrl);
  }
  return openSqlite(resolveDbPath(explicitPath));
}

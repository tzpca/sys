import { join } from "node:path";
import { projectRoot } from "../paths.js";
import type { StorageAdapter } from "./adapter.js";
import { LocalFilesystemStorageAdapter } from "./local.js";

export type { StorageAdapter } from "./adapter.js";
export { STORAGE_KEY_RE, isStorageKey } from "./adapter.js";
export { LocalFilesystemStorageAdapter } from "./local.js";

export function defaultStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.SYS_STORAGE_DIR;
  if (fromEnv && fromEnv.trim() !== "") {
    return fromEnv.trim();
  }
  return join(projectRoot(), "data", "documents");
}

export function createStorageAdapter(env: NodeJS.ProcessEnv = process.env, override?: StorageAdapter): StorageAdapter {
  if (override) {
    return override;
  }
  const driver = (env.SYS_STORAGE_DRIVER ?? "local").trim().toLowerCase() || "local";
  if (driver !== "local") {
    throw new Error(`Unknown SYS_STORAGE_DRIVER: ${driver}`);
  }
  return new LocalFilesystemStorageAdapter(defaultStorageDir(env));
}

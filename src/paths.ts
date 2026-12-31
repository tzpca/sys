import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function projectRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(dir, "package.json")) && existsSync(join(dir, "openapi", "openapi.yaml"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return process.cwd();
}

export function migrationsDir(): string {
  return join(projectRoot(), "src", "db", "migrations");
}

export function openApiYamlPath(): string {
  return join(projectRoot(), "openapi", "openapi.yaml");
}

export function webDistDir(): string {
  return join(projectRoot(), "dist", "web");
}

export function defaultDbPath(): string {
  return join(projectRoot(), "data", "sys-v2.sqlite");
}

export function defaultVaultDir(): string {
  return join(projectRoot(), "data", "vault");
}

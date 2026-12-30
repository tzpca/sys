import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { isStorageKey, type StorageAdapter } from "./adapter.js";

export class LocalFilesystemStorageAdapter implements StorageAdapter {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  put(key: string, bytes: Uint8Array, _mimeType: string): void {
    const path = this.resolveKey(key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }

  get(key: string): Uint8Array | null {
    const path = this.resolveKey(key);
    if (!existsSync(path)) {
      return null;
    }
    return readFileSync(path);
  }

  delete(key: string): void {
    const path = this.resolveKey(key);
    if (existsSync(path)) {
      unlinkSync(path);
    }
  }

  exists(key: string): boolean {
    return existsSync(this.resolveKey(key));
  }

  resolveKey(key: string): string {
    if (!isStorageKey(key)) {
      throw new Error("Invalid storage key");
    }
    const resolved = resolve(this.root, key);
    const prefix = this.root.endsWith(sep) ? this.root : `${this.root}${sep}`;
    if (resolved !== this.root && !resolved.startsWith(prefix)) {
      throw new Error("Storage key escapes the storage directory");
    }
    return resolved;
  }
}

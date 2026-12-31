import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { StorageAdapter, StoragePutResult } from "../../extensions/storage.js";
import { apiError } from "../../errors.js";
import { loadVaultConfig, type VaultKey } from "./config.js";

const MAGIC = Buffer.from("SYSVAULT1");
const FORMAT_VERSION = 1;

function unavailable(): never {
  throw apiError(503, "storage_unavailable", "Document storage is unavailable");
}

function objectPath(vaultDir: string, key: string): string {
  if (!/^[0-9a-f]{32}$/.test(key) && !/^[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]+\.bin$/.test(key)) {
    throw apiError(400, "invalid_input", "Invalid object key");
  }
  return join(vaultDir, key);
}

export function newObjectKey(): string {
  const hex = randomBytes(16).toString("hex");
  return `${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex}.bin`;
}

function findKey(keys: VaultKey[], id: string): VaultKey | undefined {
  return keys.find((item) => item.id === id);
}

export class LocalEncryptedStorageAdapter implements StorageAdapter {
  readonly name = "local-encrypted";

  constructor(
    private readonly vaultDir: string,
    private readonly current: VaultKey,
    private readonly previous: VaultKey[],
  ) {}

  async put(key: string, plaintext: Uint8Array): Promise<StoragePutResult> {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.current.bytes, iv);
    cipher.setAAD(Buffer.from(key, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()]);
    const tag = cipher.getAuthTag();
    const packed = Buffer.concat([
      MAGIC,
      Buffer.from([FORMAT_VERSION]),
      Buffer.from(this.current.id.padEnd(8, "0").slice(0, 8), "utf8"),
      iv,
      tag,
      ciphertext,
    ]);
    const path = objectPath(this.vaultDir, key);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, packed, { mode: 0o600 });
    return {
      byteSize: plaintext.byteLength,
      sha256: createHash("sha256").update(plaintext).digest("hex"),
      keyId: this.current.id,
    };
  }

  async get(key: string): Promise<Uint8Array> {
    const path = objectPath(this.vaultDir, key);
    if (!existsSync(path)) {
      throw apiError(404, "not_found", "Stored file not found");
    }
    const packed = readFileSync(path);
    if (packed.length < 9 + 1 + 8 + 12 + 16 || !packed.subarray(0, 9).equals(MAGIC)) {
      throw apiError(503, "storage_unavailable", "Stored file could not be read");
    }
    const keyId = packed.subarray(10, 18).toString("utf8").replace(/0+$/, "") || packed.subarray(10, 18).toString("utf8");
    const storedId = packed.subarray(10, 18).toString("utf8");
    const material = findKey([this.current, ...this.previous], storedId) ?? findKey([this.current, ...this.previous], keyId);
    if (!material) {
      throw apiError(503, "storage_unavailable", "Stored file could not be read");
    }
    const iv = packed.subarray(18, 30);
    const tag = packed.subarray(30, 46);
    const ciphertext = packed.subarray(46);
    try {
      const decipher = createDecipheriv("aes-256-gcm", material.bytes, iv);
      decipher.setAAD(Buffer.from(key, "utf8"));
      decipher.setAuthTag(tag);
      return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
    } catch {
      throw apiError(503, "storage_unavailable", "Stored file could not be read");
    }
  }

  async delete(key: string): Promise<void> {
    const path = objectPath(this.vaultDir, key);
    if (existsSync(path)) {
      unlinkSync(path);
    }
  }

  async exists(key: string): Promise<boolean> {
    return existsSync(objectPath(this.vaultDir, key));
  }

  async checksum(key: string): Promise<string> {
    const bytes = await this.get(key);
    return createHash("sha256").update(bytes).digest("hex");
  }
}

export class MemoryStorageAdapter implements StorageAdapter {
  readonly name = "memory";
  private readonly objects = new Map<string, Uint8Array>();

  async put(key: string, plaintext: Uint8Array): Promise<StoragePutResult> {
    this.objects.set(key, new Uint8Array(plaintext));
    return {
      byteSize: plaintext.byteLength,
      sha256: createHash("sha256").update(plaintext).digest("hex"),
      keyId: "memory",
    };
  }

  async get(key: string): Promise<Uint8Array> {
    const value = this.objects.get(key);
    if (!value) throw apiError(404, "not_found", "Stored file not found");
    return new Uint8Array(value);
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async checksum(key: string): Promise<string> {
    return createHash("sha256").update(await this.get(key)).digest("hex");
  }
}

let overrideAdapter: StorageAdapter | null = null;

export function setStorageAdapterForTests(adapter: StorageAdapter | null): void {
  overrideAdapter = adapter;
}

export function getStorageAdapter(): StorageAdapter {
  if (overrideAdapter) return overrideAdapter;
  const config = loadVaultConfig();
  if (!config.storageAvailable || !config.encryptionKey) {
    unavailable();
  }
  return new LocalEncryptedStorageAdapter(config.vaultDir, config.encryptionKey, config.previousKeys);
}

export function storageIsAvailable(): boolean {
  if (overrideAdapter) return true;
  return loadVaultConfig().storageAvailable;
}

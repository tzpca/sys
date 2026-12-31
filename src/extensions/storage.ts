/** Phase 4 document vault storage adapter. */
export interface StoragePutResult {
  byteSize: number;
  sha256: string;
  keyId: string;
}

export interface StorageAdapter {
  readonly name: string;
  put(key: string, plaintext: Uint8Array): Promise<StoragePutResult>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  checksum(key: string): Promise<string>;
}

export type StorageExtension = StorageAdapter;

export async function createStorageAdapter(): Promise<StorageAdapter> {
  const { getStorageAdapter } = await import("../modules/vault/storage.js");
  return getStorageAdapter();
}

export interface StorageAdapter {
  put(key: string, bytes: Uint8Array, mimeType: string): Promise<void> | void;
  get(key: string): Promise<Uint8Array | null> | Uint8Array | null;
  delete(key: string): Promise<void> | void;
  exists(key: string): Promise<boolean> | boolean;
}

export const STORAGE_KEY_RE = /^\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/;

export function isStorageKey(key: string): boolean {
  return STORAGE_KEY_RE.test(key);
}

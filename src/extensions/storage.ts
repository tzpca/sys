/** Phase 4 extension slot: document vault storage adapter. */
export interface StorageExtension {
  readonly phase: 4;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

export const storageExtension: StorageExtension | null = null;

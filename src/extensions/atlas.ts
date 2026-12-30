/** Phase 3 extension slot: portfolio atlas, geometry, and space split/merge. */
export interface AtlasExtension {
  readonly phase: 3;
  loadFeatures(input: unknown): Promise<unknown>;
}

export const atlasExtension: AtlasExtension | null = null;

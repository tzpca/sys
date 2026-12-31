/** Phase 3 portfolio atlas, geometry, and space split/merge. */
export { registerAtlasRoutes } from "../modules/atlas/routes.js";
export { loadAtlasConfig, publicAtlasConfig } from "../modules/atlas/config.js";

export interface AtlasExtension {
  readonly phase: 3;
}

export const atlasExtension: AtlasExtension = { phase: 3 };

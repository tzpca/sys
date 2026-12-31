import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { assetSchema, spaceSchema } from "./schemas.js";
import {
  createAsset,
  getAsset,
  listAssets,
  patchAsset,
} from "./service.js";
import { createSpace, getSpace, listSpaces, patchSpace, spaceTree } from "./spaces.js";
import { assetSummary, spaceSummary } from "../dossiers/summaries.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

export async function registerAssetRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/assets", async (request) => {
    const query = request.query as Record<string, unknown>;
    const holdingEntityId = typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined;
    return listAssets(db, actor(request), parsePage(query), holdingEntityId);
  });

  app.post("/api/v1/assets", async (request) => {
    const parsed = assetSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid asset payload");
    }
    return createAsset(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/assets/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getAsset(db, actor(request), id);
  });

  app.get("/api/v1/assets/:id/summary", async (request) => {
    const { id } = request.params as { id: string };
    return assetSummary(db, actor(request), id);
  });

  app.patch("/api/v1/assets/:id", async (request) => {
    const parsed = assetSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid asset payload");
    }
    const { id } = request.params as { id: string };
    return patchAsset(db, actor(request), id, parsed.data, request.correlationId);
  });

  app.get("/api/v1/assets/:id/space-tree", async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as Record<string, unknown>;
    return spaceTree(db, actor(request), id, typeof query.asOf === "string" ? query.asOf : undefined);
  });

  app.get("/api/v1/spaces", async (request) => {
    const query = request.query as Record<string, unknown>;
    const assetId = typeof query.assetId === "string" ? query.assetId : undefined;
    return listSpaces(db, actor(request), parsePage(query), assetId);
  });

  app.post("/api/v1/spaces", async (request) => {
    const parsed = spaceSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid space payload");
    }
    return createSpace(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/spaces/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getSpace(db, actor(request), id);
  });

  app.get("/api/v1/spaces/:id/summary", async (request) => {
    const { id } = request.params as { id: string };
    return spaceSummary(db, actor(request), id);
  });

  app.patch("/api/v1/spaces/:id", async (request) => {
    const parsed = spaceSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid space payload");
    }
    const { id } = request.params as { id: string };
    return patchSpace(db, actor(request), id, parsed.data, request.correlationId);
  });
}

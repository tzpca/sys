import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import { requireIdempotencyKey, withIdempotency } from "../ledger/idempotency.js";
import type { AuthUser } from "../auth/types.js";
import { publicAtlasConfig } from "./config.js";
import {
  addFloorplanVersion,
  createFloorplan,
  getFloorplan,
  listFloorplans,
  readFloorplanImage,
  saveFloorplanOverlay,
} from "./floorplans.js";
import { previewAssetLocation, previewSpaceGeometry, saveAssetLocation, saveSpaceGeometry } from "./mutations.js";
import {
  agreementFootprints,
  assetSpatialHistory,
  atlasFeatures,
  atlasHierarchy,
  atlasLocate,
  spaceFinancialHistory,
  spaceSpatialHistory,
} from "./queries.js";
import {
  atlasQuerySchema,
  floorplanCreateSchema,
  floorplanListQuerySchema,
  floorplanOverlaySchema,
  floorplanVersionSchema,
  geometryBodySchema,
  locateQuerySchema,
  locationBodySchema,
  mergeBodySchema,
  splitBodySchema,
  splitPreviewSchema,
} from "./schemas.js";
import { commitMerge, commitSplit, previewMerge, previewSplit } from "./split-merge.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

function parseBody<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } }, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw badRequest(parsed.error.issues[0]?.message ?? "Invalid payload");
  }
  return parsed.data;
}

async function atlasPost<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  route: string,
  run: (tx: DbAdapter) => Promise<T>,
) {
  const key = requireIdempotencyKey(request);
  const result = await withIdempotency(db, actor(request), route, key, request.body ?? {}, async (tx) => ({
    status: 200,
    body: await run(tx),
  }));
  return reply.code(result.status).send(result.body);
}

export async function registerAtlasRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/atlas/config", async (request) => {
    actor(request);
    return publicAtlasConfig();
  });

  app.get("/api/v1/atlas", async (request) => {
    const query = parseBody(atlasQuerySchema, request.query);
    return atlasFeatures(db, actor(request), parsePage(query as Record<string, unknown>), query);
  });

  app.get("/api/v1/atlas/hierarchy", async (request) => {
    const query = parseBody(atlasQuerySchema, request.query);
    return atlasHierarchy(db, actor(request), query);
  });

  app.get("/api/v1/atlas/locate", async (request) => {
    const query = parseBody(locateQuerySchema, request.query);
    return atlasLocate(db, actor(request), query.type, query.id, query.asOf);
  });

  app.get("/api/v1/assets/:id/spatial-history", async (request) => {
    const { id } = request.params as { id: string };
    return assetSpatialHistory(db, actor(request), id);
  });

  app.get("/api/v1/spaces/:id/spatial-history", async (request) => {
    const { id } = request.params as { id: string };
    return spaceSpatialHistory(db, actor(request), id);
  });

  app.get("/api/v1/spaces/:id/financial-history", async (request) => {
    const { id } = request.params as { id: string };
    return spaceFinancialHistory(db, actor(request), id);
  });

  app.get("/api/v1/agreements/:id/footprints", async (request) => {
    const { id } = request.params as { id: string };
    return agreementFootprints(db, actor(request), id);
  });

  app.post("/api/v1/assets/:id/location/preview", async (request) => {
    const { id } = request.params as { id: string };
    return previewAssetLocation(db, actor(request), id, parseBody(locationBodySchema, request.body));
  });

  app.post("/api/v1/assets/:id/location", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(locationBodySchema, request.body);
    return atlasPost(request, reply, db, `POST /assets/${id}/location`, (tx) =>
      saveAssetLocation(tx, actor(request), id, body, request.correlationId),
    );
  });

  app.post("/api/v1/spaces/:id/geometry/preview", async (request) => {
    const { id } = request.params as { id: string };
    return previewSpaceGeometry(db, actor(request), id, parseBody(geometryBodySchema, request.body));
  });

  app.post("/api/v1/spaces/:id/geometry", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(geometryBodySchema, request.body);
    return atlasPost(request, reply, db, `POST /spaces/${id}/geometry`, (tx) =>
      saveSpaceGeometry(tx, actor(request), id, body, request.correlationId),
    );
  });

  app.post("/api/v1/spaces/:id/split/preview", async (request) => {
    const { id } = request.params as { id: string };
    return previewSplit(db, actor(request), id, parseBody(splitPreviewSchema, request.body));
  });

  app.post("/api/v1/spaces/:id/split", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(splitBodySchema, request.body);
    return atlasPost(request, reply, db, `POST /spaces/${id}/split`, (tx) =>
      commitSplit(tx, actor(request), id, body, request.correlationId),
    );
  });

  app.post("/api/v1/spaces/merge/preview", async (request) => {
    return previewMerge(db, actor(request), parseBody(mergeBodySchema, request.body));
  });

  app.post("/api/v1/spaces/merge", async (request, reply) => {
    const body = parseBody(mergeBodySchema, request.body);
    return atlasPost(request, reply, db, "POST /spaces/merge", (tx) =>
      commitMerge(tx, actor(request), body, request.correlationId),
    );
  });

  app.get("/api/v1/floorplans", async (request) => {
    const query = parseBody(floorplanListQuerySchema, request.query);
    return listFloorplans(db, actor(request), query.assetId);
  });

  app.post("/api/v1/floorplans", async (request, reply) => {
    const body = parseBody(floorplanCreateSchema, request.body);
    return atlasPost(request, reply, db, "POST /floorplans", (tx) =>
      createFloorplan(tx, actor(request), body, request.correlationId),
    );
  });

  app.get("/api/v1/floorplans/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getFloorplan(db, actor(request), id);
  });

  app.post("/api/v1/floorplans/:id/versions", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(floorplanVersionSchema, request.body);
    return atlasPost(request, reply, db, `POST /floorplans/${id}/versions`, (tx) =>
      addFloorplanVersion(tx, actor(request), id, body, request.correlationId),
    );
  });

  app.post("/api/v1/floorplans/:id/overlay", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = parseBody(floorplanOverlaySchema, request.body);
    return atlasPost(request, reply, db, `POST /floorplans/${id}/overlay`, (tx) =>
      saveFloorplanOverlay(tx, actor(request), id, body, request.correlationId),
    );
  });

  app.get("/api/v1/floorplans/:id/versions/:versionId/image", async (request, reply) => {
    const { id, versionId } = request.params as { id: string; versionId: string };
    const image = await readFloorplanImage(db, actor(request), id, versionId);
    return reply
      .header("Content-Type", image.contentType)
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Content-Disposition", "inline")
      .header("Cache-Control", "private, no-store")
      .send(Buffer.from(image.bytes));
  });
}

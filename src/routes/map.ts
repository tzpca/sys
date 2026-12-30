import type { FastifyInstance } from "fastify";
import { queryBoolean, queryString } from "../domain/validate.js";
import type { Services } from "../services.js";

export const MAP_ROUTE_TABLE: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/api/v1/map/config" },
  { method: "GET", path: "/api/v1/map/features" },
  { method: "PUT", path: "/api/v1/properties/:id/geometry" },
  { method: "PUT", path: "/api/v1/spaces/:id/geometry" },
  { method: "POST", path: "/api/v1/geometry/area" },
  { method: "POST", path: "/api/v1/geometry/split-preview" },
];

export async function registerMapRoutes(app: FastifyInstance, services: Services): Promise<void> {
  app.get("/api/v1/map/config", async () => services.mapConfig());

  app.get("/api/v1/map/features", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.mapFeatures({
      entityId: queryString(query.entityId),
      propertyId: queryString(query.propertyId),
      spaceType: queryString(query.spaceType),
      includeRetired: queryBoolean(query.includeRetired, false),
    });
  });

  app.put("/api/v1/properties/:id/geometry", async (request) =>
    services.putPropertyGeometry((request.params as { id: string }).id, request.body),
  );

  app.put("/api/v1/spaces/:id/geometry", async (request) =>
    services.putSpaceGeometry((request.params as { id: string }).id, request.body),
  );

  app.post("/api/v1/geometry/area", async (request) => services.geometryArea(request.body));

  app.post("/api/v1/geometry/split-preview", async (request) => services.geometrySplitPreview(request.body));
}

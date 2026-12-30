import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import { requireCapability } from "../auth/rbac.js";
import {
  createEntity,
  createPortfolio,
  createUser,
  getEntity,
  listEntities,
  listPortfolios,
  listUsers,
  patchEntity,
  patchUser,
  putScopes,
} from "./service.js";
import { createUserSchema, entitySchema, patchUserSchema, portfolioSchema, scopesSchema } from "./schemas.js";

function actor(request: { user: import("../auth/types.js").AuthUser | null }) {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

export async function registerAdminRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/admin/users", async (request) => {
    const user = actor(request);
    requireCapability(user.role, "manage_admin");
    return listUsers(db, user, parsePage(request.query as Record<string, unknown>));
  });

  app.post("/api/v1/admin/users", async (request) => {
    const parsed = createUserSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid user payload");
    }
    return createUser(db, actor(request), parsed.data, request.correlationId);
  });

  app.patch("/api/v1/admin/users/:id", async (request) => {
    const parsed = patchUserSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid user payload");
    }
    const { id } = request.params as { id: string };
    return patchUser(db, actor(request), id, parsed.data, request.correlationId);
  });

  app.put("/api/v1/admin/users/:id/scopes", async (request) => {
    const parsed = scopesSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw badRequest("Invalid scopes payload");
    }
    const { id } = request.params as { id: string };
    return putScopes(db, actor(request), id, parsed.data, request.correlationId);
  });

  app.get("/api/v1/portfolios", async (request) => {
    return listPortfolios(db, actor(request), parsePage(request.query as Record<string, unknown>));
  });

  app.post("/api/v1/portfolios", async (request) => {
    const parsed = portfolioSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest("name is required");
    }
    return createPortfolio(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/entities", async (request) => {
    return listEntities(db, actor(request), parsePage(request.query as Record<string, unknown>));
  });

  app.post("/api/v1/entities", async (request) => {
    const parsed = entitySchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid entity payload");
    }
    return createEntity(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/entities/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getEntity(db, actor(request), id);
  });

  app.patch("/api/v1/entities/:id", async (request) => {
    const parsed = entitySchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid entity payload");
    }
    const { id } = request.params as { id: string };
    return patchEntity(db, actor(request), id, parsed.data, request.correlationId);
  });
}

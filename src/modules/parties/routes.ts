import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { partySchema } from "./schemas.js";
import { createParty, findDuplicates, getParty, listParties, patchParty } from "./service.js";
import { partySummary } from "../dossiers/summaries.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

export async function registerPartyRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/parties/duplicates", async (request) => {
    const query = request.query as Record<string, unknown>;
    return findDuplicates(
      db,
      actor(request),
      typeof query.displayName === "string" ? query.displayName : undefined,
      typeof query.email === "string" ? query.email : undefined,
    );
  });

  app.get("/api/v1/parties", async (request) => {
    const query = request.query as Record<string, unknown>;
    const role = typeof query.role === "string" ? query.role : undefined;
    return listParties(db, actor(request), parsePage(query), role);
  });

  app.post("/api/v1/parties", async (request) => {
    const parsed = partySchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid party payload");
    }
    return createParty(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/parties/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getParty(db, actor(request), id);
  });

  app.get("/api/v1/parties/:id/summary", async (request) => {
    const { id } = request.params as { id: string };
    return partySummary(db, actor(request), id);
  });

  app.patch("/api/v1/parties/:id", async (request) => {
    const parsed = partySchema.partial().safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid party payload");
    }
    const { id } = request.params as { id: string };
    return patchParty(db, actor(request), id, parsed.data, request.correlationId);
  });
}

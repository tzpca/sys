import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { getAgreement, listAgreements } from "./read.js";
import { amendAgreementSchema, createAgreementSchema, terminateAgreementSchema } from "./schemas.js";
import { activateAgreement, amendAgreement, createAgreement, terminateAgreement } from "./write.js";
import { agreementSummary } from "../dossiers/summaries.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

export async function registerAgreementRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/agreements", async (request) => {
    const query = request.query as Record<string, unknown>;
    const status = typeof query.status === "string" ? query.status : undefined;
    return listAgreements(db, actor(request), parsePage(query), status);
  });

  app.post("/api/v1/agreements", async (request) => {
    const parsed = createAgreementSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid agreement payload");
    }
    return createAgreement(db, actor(request), parsed.data, request.correlationId);
  });

  app.get("/api/v1/agreements/:id", async (request) => {
    const { id } = request.params as { id: string };
    return getAgreement(db, actor(request), id);
  });

  app.get("/api/v1/agreements/:id/summary", async (request) => {
    const { id } = request.params as { id: string };
    return agreementSummary(db, actor(request), id);
  });

  app.post("/api/v1/agreements/:id/activate", async (request) => {
    const { id } = request.params as { id: string };
    return activateAgreement(db, actor(request), id, request.correlationId);
  });

  app.post("/api/v1/agreements/:id/amend", async (request) => {
    const parsed = amendAgreementSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid amendment payload");
    }
    const { id } = request.params as { id: string };
    return amendAgreement(db, actor(request), id, parsed.data, request.correlationId);
  });

  app.post("/api/v1/agreements/:id/terminate", async (request) => {
    const parsed = terminateAgreementSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid termination payload");
    }
    const { id } = request.params as { id: string };
    return terminateAgreement(db, actor(request), id, parsed.data, request.correlationId);
  });
}

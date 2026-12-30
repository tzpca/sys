import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { loadConfig } from "../../config.js";
import { badRequest, unauthorized } from "../../errors.js";
import { clearSessionCookie, readCookie, setSessionCookie } from "../../http.js";
import { SESSION_COOKIE, SESSION_DAYS } from "./types.js";
import { bootstrapSchema, loginSchema } from "./schemas.js";
import {
  bootstrapAdmin,
  bootstrapStatus,
  login,
  logout,
  publicUser,
} from "./service.js";

export async function registerAuthRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  const cookieSecure = loadConfig().cookieSecure;
  const maxAge = SESSION_DAYS * 24 * 60 * 60;

  app.get("/api/v1/auth/bootstrap-status", async () => bootstrapStatus(db));

  app.post("/api/v1/auth/bootstrap", async (request, reply) => {
    const parsed = bootstrapSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? "Invalid bootstrap payload");
    }
    const result = await bootstrapAdmin(db, parsed.data, request.correlationId);
    setSessionCookie(reply, result.token, cookieSecure, maxAge);
    return { user: publicUser(result.user) };
  });

  app.post("/api/v1/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest("email and password are required");
    }
    const result = await login(db, parsed.data, request.correlationId);
    setSessionCookie(reply, result.token, cookieSecure, maxAge);
    return { user: publicUser(result.user) };
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    await logout(db, readCookie(request, SESSION_COOKIE), request.user, request.correlationId);
    clearSessionCookie(reply, cookieSecure);
    return { ok: true };
  });

  app.get("/api/v1/auth/me", async (request) => {
    if (!request.user) {
      throw unauthorized();
    }
    return { user: publicUser(request.user) };
  });
}

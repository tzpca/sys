import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { parse as parseYaml } from "yaml";
import type { DbAdapter } from "./db/adapter.js";
import { ApiError, errorBody } from "./errors.js";
import { correlationIdFrom, PUBLIC_ROUTES, readCookie, redactSignedFileUrl, routeKey } from "./http.js";
import { registerAdminRoutes } from "./modules/admin/routes.js";
import { registerAgreementRoutes } from "./modules/agreements/routes.js";
import { registerAssetRoutes } from "./modules/assets/routes.js";
import { registerAuditRoutes } from "./modules/audit/routes.js";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import { userFromSession } from "./modules/auth/service.js";
import { SESSION_COOKIE } from "./modules/auth/types.js";
import { registerAtlasRoutes } from "./modules/atlas/routes.js";
import { registerLedgerRoutes } from "./modules/ledger/routes.js";
import { registerOperationsRoutes } from "./modules/operations/routes.js";
import { registerPartyRoutes } from "./modules/parties/routes.js";
import { recoverInterruptedExtractions } from "./modules/vault/extraction.js";
import { registerVaultRoutes } from "./modules/vault/routes.js";
import { assertCanAccessData } from "./scope.js";
import { openApiYamlPath, webDistDir } from "./paths.js";

export { resolveBindHost, resolveBindPort } from "./config.js";

export interface AppOptions {
  db: DbAdapter;
  logger?: boolean;
}

function loadOpenApi(): unknown {
  return parseYaml(readFileSync(openApiYamlPath(), "utf8"));
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger
      ? {
          serializers: {
            req(request) {
              return {
                method: request.method,
                url: redactSignedFileUrl(request.url),
                host: request.host,
                remoteAddress: request.ip,
              };
            },
          },
        }
      : false,
    bodyLimit: 8 * 1024 * 1024,
    routerOptions: { maxParamLength: 2048 },
  });
  await app.register(cookie);

  app.decorateRequest("correlationId", "");
  app.decorateRequest("user", null);

  app.addHook("onRequest", async (request, reply) => {
    const correlationId = correlationIdFrom(request);
    request.correlationId = correlationId;
    reply.header("X-Correlation-Id", correlationId);
    const path = request.url.split("?")[0];
    if (!path.startsWith("/api/v1/")) {
      return;
    }
    const key = routeKey(request.method, path);
    const token = readCookie(request, SESSION_COOKIE);
    request.user = await userFromSession(options.db, token);
    if (PUBLIC_ROUTES.has(key)) {
      return;
    }
    if (!request.user) {
      return reply.code(401).send(errorBody("unauthorized", "Authentication required"));
    }
    if (path !== "/api/v1/auth/me" && path !== "/api/v1/auth/logout") {
      try {
        assertCanAccessData(request.user.role);
      } catch (error) {
        if (error instanceof ApiError) {
          return reply.code(error.statusCode).send(errorBody(error.code, error.message));
        }
        throw error;
      }
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message, error.details));
    }
    const err = error as { statusCode?: number; message?: string; code?: string };
    const status = typeof err.statusCode === "number" ? err.statusCode : 500;
    if (status === 400) {
      return reply.code(400).send(errorBody("invalid_input", err.message || "Invalid input"));
    }
    if (status >= 500) {
      requestLog(error);
      return reply.code(500).send(errorBody("internal_error", "Internal server error"));
    }
    return reply.code(status).send(errorBody(status === 400 ? "invalid_input" : "internal_error", err.message || "Error"));
  });

  app.get("/api/v1/health", async () => ({ status: "ok" }));
  app.get("/api/v1/openapi.json", async () => loadOpenApi());

  await registerAuthRoutes(app, options.db);
  await registerAdminRoutes(app, options.db);
  await registerAssetRoutes(app, options.db);
  await registerPartyRoutes(app, options.db);
  await registerAgreementRoutes(app, options.db);
  await registerLedgerRoutes(app, options.db);
  await registerAtlasRoutes(app, options.db);
  await registerVaultRoutes(app, options.db);
  await registerOperationsRoutes(app, options.db);
  await registerAuditRoutes(app, options.db);
  await recoverInterruptedExtractions(options.db);

  const webRoot = webDistDir();
  if (existsSync(webRoot)) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false });
  }

  app.setNotFoundHandler(async (request, reply) => {
    const path = request.url.split("?")[0];
    if (path.startsWith("/api/")) {
      return reply.code(404).send(errorBody("not_found", "Not found"));
    }
    const index = join(webRoot, "index.html");
    if (existsSync(index)) {
      return reply.type("text/html").send(readFileSync(index, "utf8"));
    }
    return reply.code(404).send("UI bundle is missing. Run npm run build.");
  });

  return app;
}

function requestLog(error: unknown): void {
  const message = error instanceof Error ? error.message : "Internal server error";
  console.error(message);
}

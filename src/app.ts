import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize, relative } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { ApiError, errorBody } from "./domain/errors.js";
import type { OcrAdapter } from "./ocr/adapter.js";
import { publicDir } from "./paths.js";
import { registerApiRoutes } from "./routes/api.js";
import { Services, type ServiceAdapters } from "./services.js";
import type { StorageAdapter } from "./storage/adapter.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

export interface AppOptions {
  db: DatabaseSync;
  apiToken?: string | null;
  logger?: boolean;
  storage?: StorageAdapter;
  ocr?: OcrAdapter;
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });
  const adapters: ServiceAdapters = { storage: options.storage, ocr: options.ocr };
  const services = new Services(options.db, adapters);
  const token = options.apiToken ?? process.env.SYS_API_TOKEN ?? "";

  app.addHook("onRequest", async (request, reply) => {
    if (!token) {
      return;
    }
    const path = request.url.split("?")[0];
    if (!path.startsWith("/api/v1/")) {
      return;
    }
    if (request.method === "GET" && path === "/api/v1/health") {
      return;
    }
    const header = request.headers.authorization;
    if (header !== `Bearer ${token}`) {
      return reply.code(401).send(errorBody("unauthorized", "Missing or invalid bearer token"));
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message));
    }
    const err = error as { statusCode?: number; message?: string; code?: string };
    const status = typeof err.statusCode === "number" ? err.statusCode : 500;
    if (status === 400) {
      return reply.code(400).send(errorBody("invalid_input", err.message || "Invalid input"));
    }
    if (status === 413 || err.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      return reply.code(413).send(errorBody("payload_too_large", "Request body is too large"));
    }
    if (status === 415) {
      return reply.code(415).send(errorBody("unsupported_media_type", err.message || "Unsupported media type"));
    }
    requestLog(error);
    return reply.code(500).send(errorBody("internal_error", "Internal server error"));
  });

  await registerApiRoutes(app, services);

  app.get("/*", async (request, reply) => {
    const urlPath = request.url.split("?")[0];
    if (urlPath.startsWith("/api/")) {
      return reply.code(404).send(errorBody("not_found", "Not found"));
    }
    const filePath = resolvePublicFile(urlPath === "/" ? "/index.html" : urlPath);
    if (!filePath) {
      const indexPath = resolvePublicFile("/index.html");
      if (!indexPath) {
        return reply.code(404).send("Not found");
      }
      return reply.type("text/html; charset=utf-8").send(readFileSync(indexPath));
    }
    const type = MIME[extname(filePath)] ?? "application/octet-stream";
    return reply.type(type).send(readFileSync(filePath));
  });

  return app;
}

function resolvePublicFile(urlPath: string): string | null {
  const root = publicDir();
  const decoded = decodeURIComponent(urlPath);
  const resolved = normalize(join(root, decoded));
  const rel = relative(root, resolved);
  if (rel.startsWith("..") || rel.includes("..")) {
    return null;
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    return null;
  }
  return resolved;
}

function requestLog(error: unknown): void {
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(message);
}

export function resolveBindHost(env: NodeJS.ProcessEnv = process.env): string {
  const host = env.SYS_HOST;
  if (host && host.trim() !== "") {
    return host.trim();
  }
  return "127.0.0.1";
}

export function resolveBindPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.SYS_PORT;
  if (!raw) {
    return 3000;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0) {
    return 3000;
  }
  return port;
}

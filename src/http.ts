import type { FastifyReply, FastifyRequest } from "fastify";
import { newId } from "./ids.js";
import { badRequest } from "./errors.js";

export interface PageQuery {
  limit: number;
  offset: number;
}

export function correlationIdFrom(request: FastifyRequest): string {
  const header = request.headers["x-correlation-id"];
  if (typeof header === "string" && header.trim() !== "") {
    return header.trim();
  }
  return newId();
}

export function parsePage(query: Record<string, unknown>): PageQuery {
  const limitRaw = query.limit === undefined ? 50 : Number(query.limit);
  const offsetRaw = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 200) {
    throw badRequest("limit must be an integer between 1 and 200");
  }
  if (!Number.isInteger(offsetRaw) || offsetRaw < 0) {
    throw badRequest("offset must be a non-negative integer");
  }
  return { limit: limitRaw, offset: offsetRaw };
}

export function pageResult<T>(items: T[], total: number, page: PageQuery) {
  return { items, total, limit: page.limit, offset: page.offset };
}

export function readCookie(request: FastifyRequest, name: string): string | null {
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  const value = cookies?.[name];
  return value && value.length > 0 ? value : null;
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  secure: boolean,
  maxAgeSeconds: number,
): void {
  const parts = [
    `sys_session=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  reply.header("Set-Cookie", parts.join("; "));
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  const parts = ["sys_session=", "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (secure) {
    parts.push("Secure");
  }
  reply.header("Set-Cookie", parts.join("; "));
}

export const PUBLIC_ROUTES = new Set([
  "GET /api/v1/health",
  "GET /api/v1/openapi.json",
  "GET /api/v1/auth/bootstrap-status",
  "POST /api/v1/auth/bootstrap",
  "POST /api/v1/auth/login",
]);

export function routeKey(method: string, url: string): string {
  const path = url.split("?")[0];
  return `${method.toUpperCase()} ${path}`;
}

export function redactSignedFileUrl(url: string): string {
  return url
    .replace(/\/document-files\/[^/?#]+/g, "/document-files/[redacted]")
    .replace(/([?&](?:token|sig|signature|signedUrl)=)[^&]*/gi, "$1[redacted]");
}

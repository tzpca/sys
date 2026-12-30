import createClient from "openapi-fetch";
import type { paths } from "./schema";

export type ApiPaths = paths;

export const apiClient = createClient<paths>({
  baseUrl: "/api/v1",
  credentials: "include",
});

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type SchemaPath = keyof paths & string;

function toSchemaPath(url: string): { path: SchemaPath; query: Record<string, string> } {
  const stripped = url.replace(/^\/api\/v1/, "");
  const [pathname, search = ""] = stripped.split("?");
  const query = Object.fromEntries(new URLSearchParams(search).entries());
  const templates = [
    [/^\/admin\/users\/[^/]+\/scopes$/, "/admin/users/{id}/scopes"],
    [/^\/admin\/users\/[^/]+$/, "/admin/users/{id}"],
    [/^\/entities\/[^/]+$/, "/entities/{id}"],
    [/^\/assets\/[^/]+\/space-tree$/, "/assets/{id}/space-tree"],
    [/^\/assets\/[^/]+$/, "/assets/{id}"],
    [/^\/spaces\/[^/]+$/, "/spaces/{id}"],
    [/^\/parties\/duplicates$/, "/parties/duplicates"],
    [/^\/parties\/[^/]+$/, "/parties/{id}"],
    [/^\/agreements\/[^/]+\/activate$/, "/agreements/{id}/activate"],
    [/^\/agreements\/[^/]+\/amend$/, "/agreements/{id}/amend"],
    [/^\/agreements\/[^/]+\/terminate$/, "/agreements/{id}/terminate"],
    [/^\/agreements\/[^/]+$/, "/agreements/{id}"],
  ] as const;
  for (const [pattern, template] of templates) {
    if (pattern.test(pathname)) {
      return { path: template, query };
    }
  }
  return { path: pathname as SchemaPath, query };
}

function pathParams(url: string): Record<string, string> {
  const pathname = url.replace(/^\/api\/v1/, "").split("?")[0];
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "admin" && parts[1] === "users" && parts[2]) {
    return { id: parts[2] };
  }
  if (["entities", "assets", "spaces", "parties", "agreements"].includes(parts[0]) && parts[1] && parts[1] !== "duplicates") {
    return { id: parts[1] };
  }
  return {};
}

async function request<T>(method: "GET" | "POST" | "PATCH" | "PUT", url: string, body?: unknown): Promise<T> {
  const { path, query } = toSchemaPath(url);
  const params = { path: pathParams(url), query };
  const init = {
    params,
    body: body as never,
  };
  const result =
    method === "GET"
      ? await apiClient.GET(path as never, init as never)
      : method === "POST"
        ? await apiClient.POST(path as never, init as never)
        : method === "PATCH"
          ? await apiClient.PATCH(path as never, init as never)
          : await apiClient.PUT(path as never, init as never);
  if (result.error || !result.response.ok) {
    const err = result.error as { error?: { code?: string; message?: string } } | undefined;
    throw new ApiError(
      result.response.status,
      err?.error?.code ?? "error",
      err?.error?.message ?? "Request failed",
    );
  }
  return result.data as T;
}

export const api = {
  get: <T>(path: `/api/v1${string}`) => request<T>("GET", path),
  post: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("PUT", path, body),
};

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  mfaEnabled: boolean;
  scopes: { holdingEntityIds: string[]; directHoldingEntityIds: string[]; portfolioIds: string[] };
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export async function getMe(): Promise<AuthUser | null> {
  const result = await apiClient.GET("/auth/me");
  if (!result.response.ok || !result.data) {
    return null;
  }
  return (result.data as { user: AuthUser }).user;
}

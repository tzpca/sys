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

const TEMPLATES: Array<[RegExp, string]> = [
  [/^\/admin\/users\/[^/]+\/scopes$/, "/admin/users/{id}/scopes"],
  [/^\/admin\/users\/[^/]+$/, "/admin/users/{id}"],
  [/^\/entities\/[^/]+$/, "/entities/{id}"],
  [/^\/assets\/[^/]+\/space-tree$/, "/assets/{id}/space-tree"],
  [/^\/assets\/[^/]+\/spatial-history$/, "/assets/{id}/spatial-history"],
  [/^\/assets\/[^/]+\/location\/preview$/, "/assets/{id}/location/preview"],
  [/^\/assets\/[^/]+\/location$/, "/assets/{id}/location"],
  [/^\/assets\/[^/]+$/, "/assets/{id}"],
  [/^\/spaces\/merge\/preview$/, "/spaces/merge/preview"],
  [/^\/spaces\/merge$/, "/spaces/merge"],
  [/^\/spaces\/[^/]+\/spatial-history$/, "/spaces/{id}/spatial-history"],
  [/^\/spaces\/[^/]+\/financial-history$/, "/spaces/{id}/financial-history"],
  [/^\/spaces\/[^/]+\/geometry\/preview$/, "/spaces/{id}/geometry/preview"],
  [/^\/spaces\/[^/]+\/geometry$/, "/spaces/{id}/geometry"],
  [/^\/spaces\/[^/]+\/split\/preview$/, "/spaces/{id}/split/preview"],
  [/^\/spaces\/[^/]+\/split$/, "/spaces/{id}/split"],
  [/^\/spaces\/[^/]+$/, "/spaces/{id}"],
  [/^\/agreements\/[^/]+\/footprints$/, "/agreements/{id}/footprints"],
  [/^\/floorplans\/[^/]+\/versions\/[^/]+\/image$/, "/floorplans/{id}/versions/{versionId}/image"],
  [/^\/floorplans\/[^/]+\/versions$/, "/floorplans/{id}/versions"],
  [/^\/floorplans\/[^/]+\/overlay$/, "/floorplans/{id}/overlay"],
  [/^\/floorplans\/[^/]+$/, "/floorplans/{id}"],
  [/^\/parties\/duplicates$/, "/parties/duplicates"],
  [/^\/parties\/[^/]+$/, "/parties/{id}"],
  [/^\/agreements\/[^/]+\/activate$/, "/agreements/{id}/activate"],
  [/^\/agreements\/[^/]+\/amend$/, "/agreements/{id}/amend"],
  [/^\/agreements\/[^/]+\/terminate$/, "/agreements/{id}/terminate"],
  [/^\/agreements\/[^/]+$/, "/agreements/{id}"],
  [/^\/ledger\/books\/by-entity\/[^/]+$/, "/ledger/books/by-entity/{id}"],
  [/^\/ledger\/accounts\/[^/]+$/, "/ledger/accounts/{id}"],
  [/^\/ledger\/periods\/[^/]+\/close-checklist$/, "/ledger/periods/{id}/close-checklist"],
  [/^\/ledger\/periods\/[^/]+\/close$/, "/ledger/periods/{id}/close"],
  [/^\/ledger\/periods\/[^/]+\/reopen$/, "/ledger/periods/{id}/reopen"],
  [/^\/ledger\/entries\/preview$/, "/ledger/entries/preview"],
  [/^\/ledger\/entries\/[^/]+\/reverse$/, "/ledger/entries/{id}/reverse"],
  [/^\/ledger\/entries\/[^/]+\/adjust$/, "/ledger/entries/{id}/adjust"],
  [/^\/ledger\/entries\/[^/]+$/, "/ledger/entries/{id}"],
  [/^\/ledger\/charges\/preview$/, "/ledger/charges/preview"],
  [/^\/ledger\/charges\/[^/]+$/, "/ledger/charges/{id}"],
  [/^\/ledger\/payments\/preview$/, "/ledger/payments/preview"],
  [/^\/ledger\/payments\/[^/]+\/allocations$/, "/ledger/payments/{id}/allocations"],
  [/^\/ledger\/payments\/[^/]+$/, "/ledger/payments/{id}"],
  [/^\/ledger\/expenses\/preview$/, "/ledger/expenses/preview"],
  [/^\/ledger\/expenses\/[^/]+\/payments\/preview$/, "/ledger/expenses/{id}/payments/preview"],
  [/^\/ledger\/expenses\/[^/]+\/payments$/, "/ledger/expenses/{id}/payments"],
  [/^\/ledger\/expenses\/[^/]+$/, "/ledger/expenses/{id}"],
  [/^\/ledger\/bank-accounts\/[^/]+\/imports\/preview$/, "/ledger/bank-accounts/{id}/imports/preview"],
  [/^\/ledger\/bank-accounts\/[^/]+\/imports$/, "/ledger/bank-accounts/{id}/imports"],
  [/^\/ledger\/bank-accounts\/[^/]+\/statement-lines$/, "/ledger/bank-accounts/{id}/statement-lines"],
  [/^\/ledger\/bank-accounts\/[^/]+\/journal-lines$/, "/ledger/bank-accounts/{id}/journal-lines"],
  [/^\/ledger\/bank-accounts\/[^/]+$/, "/ledger/bank-accounts/{id}"],
  [/^\/ledger\/statement-lines\/[^/]+\/suggestions$/, "/ledger/statement-lines/{id}/suggestions"],
  [/^\/ledger\/statement-lines\/[^/]+\/create-entry$/, "/ledger/statement-lines/{id}/create-entry"],
  [/^\/ledger\/matches\/[^/]+\/unmatch$/, "/ledger/matches/{id}/unmatch"],
  [/^\/ledger\/reconciliations\/[^/]+\/complete$/, "/ledger/reconciliations/{id}/complete"],
  [/^\/ledger\/reconciliations\/[^/]+\/reopen$/, "/ledger/reconciliations/{id}/reopen"],
  [/^\/ledger\/reconciliations\/[^/]+$/, "/ledger/reconciliations/{id}"],
  [/^\/triage\/[^/]+\/extract$/, "/triage/{id}/extract"],
  [/^\/triage\/[^/]+\/preview$/, "/triage/{id}/preview"],
  [/^\/triage\/[^/]+\/approve$/, "/triage/{id}/approve"],
  [/^\/triage\/[^/]+\/reject$/, "/triage/{id}/reject"],
  [/^\/triage\/[^/]+\/restore$/, "/triage/{id}/restore"],
  [/^\/triage\/[^/]+\/file-access$/, "/triage/{id}/file-access"],
  [/^\/triage\/[^/]+$/, "/triage/{id}"],
  [/^\/vault\/documents\/[^/]+\/versions\/[^/]+\/file-access$/, "/vault/documents/{id}/versions/{versionId}/file-access"],
  [/^\/vault\/documents\/[^/]+\/versions$/, "/vault/documents/{id}/versions"],
  [/^\/vault\/documents\/[^/]+\/archive$/, "/vault/documents/{id}/archive"],
  [/^\/vault\/documents\/[^/]+\/restore$/, "/vault/documents/{id}/restore"],
  [/^\/vault\/documents\/[^/]+$/, "/vault/documents/{id}"],
  [/^\/document-files\/.+$/, "/document-files/{token}"],
  [/^\/operations\/work-orders\/[^/]+\/transition$/, "/operations/work-orders/{id}/transition"],
  [/^\/operations\/work-orders\/[^/]+\/expenses$/, "/operations/work-orders/{id}/expenses"],
  [/^\/operations\/work-orders\/[^/]+$/, "/operations/work-orders/{id}"],
  [/^\/operations\/maintenance-schedules\/generate\/preview$/, "/operations/maintenance-schedules/generate/preview"],
  [/^\/operations\/maintenance-schedules\/generate$/, "/operations/maintenance-schedules/generate"],
  [/^\/operations\/maintenance-schedules\/[^/]+$/, "/operations/maintenance-schedules/{id}"],
  [/^\/operations\/inspections\/[^/]+\/complete$/, "/operations/inspections/{id}/complete"],
  [/^\/operations\/inspections\/[^/]+\/revise$/, "/operations/inspections/{id}/revise"],
  [/^\/operations\/inspections\/[^/]+\/comparison$/, "/operations/inspections/{id}/comparison"],
  [/^\/operations\/inspections\/[^/]+$/, "/operations/inspections/{id}"],
  [/^\/operations\/coi\/[^/]+\/renew$/, "/operations/coi/{id}/renew"],
  [/^\/operations\/coi\/[^/]+$/, "/operations/coi/{id}"],
  [/^\/operations\/critical-dates\/[^/]+$/, "/operations/critical-dates/{id}"],
  [/^\/operations\/alerts\/[^/]+\/acknowledge$/, "/operations/alerts/{id}/acknowledge"],
];

function toSchemaPath(url: string): { path: SchemaPath; query: Record<string, string> } {
  const stripped = url.replace(/^\/api\/v1/, "");
  const [pathname, search = ""] = stripped.split("?");
  const query = Object.fromEntries(new URLSearchParams(search).entries());
  for (const [pattern, template] of TEMPLATES) {
    if (pattern.test(pathname)) {
      return { path: template as SchemaPath, query };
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
  if (parts[0] === "floorplans" && parts[1] && parts[3]) {
    return { id: parts[1], versionId: parts[3] };
  }
  if (parts[0] === "floorplans" && parts[1]) {
    return { id: parts[1] };
  }
  if (["entities", "assets", "spaces", "parties", "agreements"].includes(parts[0]) && parts[1] && parts[1] !== "duplicates" && parts[1] !== "merge") {
    return { id: parts[1] };
  }
  if (parts[0] === "triage" && parts[1]) return { id: parts[1] };
  if (parts[0] === "vault" && parts[1] === "documents" && parts[2] && parts[4]) return { id: parts[2], versionId: parts[4] };
  if (parts[0] === "vault" && parts[1] === "documents" && parts[2]) return { id: parts[2] };
  if (parts[0] === "document-files" && parts[1]) return { token: parts.slice(1).join("/") };
  if (parts[0] === "operations" && parts[2] && parts[1] !== "maintenance-schedules") return { id: parts[2] };
  if (parts[0] === "operations" && parts[1] === "maintenance-schedules" && parts[2] && parts[2] !== "generate") return { id: parts[2] };
  if (parts[0] === "ledger") {
    if (parts[1] === "books" && parts[2] === "by-entity" && parts[3]) return { id: parts[3] };
    if (parts[1] === "accounts" && parts[2]) return { id: parts[2] };
    if (parts[1] === "periods" && parts[2]) return { id: parts[2] };
    if (parts[1] === "entries" && parts[2] && parts[2] !== "preview") return { id: parts[2] };
    if (parts[1] === "charges" && parts[2] && parts[2] !== "preview") return { id: parts[2] };
    if (parts[1] === "payments" && parts[2] && parts[2] !== "preview") return { id: parts[2] };
    if (parts[1] === "expenses" && parts[2] && parts[2] !== "preview") return { id: parts[2] };
    if (parts[1] === "bank-accounts" && parts[2]) return { id: parts[2] };
    if (parts[1] === "statement-lines" && parts[2]) return { id: parts[2] };
    if (parts[1] === "matches" && parts[2]) return { id: parts[2] };
    if (parts[1] === "reconciliations" && parts[2]) return { id: parts[2] };
  }
  return {};
}

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "PUT",
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const { path, query } = toSchemaPath(url);
  const params = { path: pathParams(url), query };
  const init = {
    params,
    body: body as never,
    headers,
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

function idempotencyHeaders(): Record<string, string> {
  return { "Idempotency-Key": crypto.randomUUID() };
}

export const api = {
  get: <T>(path: `/api/v1${string}`) => request<T>("GET", path),
  post: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("POST", path, body),
  postFinancial: <T>(path: `/api/v1${string}`, body?: unknown) =>
    request<T>("POST", path, body, idempotencyHeaders()),
  postAtlas: <T>(path: `/api/v1${string}`, body?: unknown) =>
    request<T>("POST", path, body, idempotencyHeaders()),
  patch: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: `/api/v1${string}`, body?: unknown) => request<T>("PUT", path, body),
  getBlob: async (path: `/api/v1${string}`) => {
    const { path: schemaPath } = toSchemaPath(path);
    const result = await apiClient.GET(schemaPath as never, {
      params: { path: pathParams(path), query: {} },
      parseAs: "blob",
    } as never);
    if (!result.response.ok) {
      throw new ApiError(result.response.status, "error", "Unable to load image");
    }
    return result.data as unknown as Blob;
  },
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

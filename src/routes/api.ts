import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { parse as parseYaml } from "yaml";
import { openApiYamlPath } from "../paths.js";
import { queryBoolean, queryString } from "../domain/validate.js";
import type { Services } from "../services.js";
import { DOCUMENT_ROUTE_TABLE, registerDocumentRoutes } from "./documents.js";
import { MAP_ROUTE_TABLE, registerMapRoutes } from "./map.js";

export const API_ROUTE_TABLE: Array<{ method: string; path: string }> = [
  { method: "GET", path: "/api/v1/health" },
  { method: "GET", path: "/api/v1/openapi.json" },
  { method: "GET", path: "/api/v1/entities" },
  { method: "POST", path: "/api/v1/entities" },
  { method: "GET", path: "/api/v1/entities/:id" },
  { method: "PATCH", path: "/api/v1/entities/:id" },
  { method: "GET", path: "/api/v1/properties" },
  { method: "POST", path: "/api/v1/properties" },
  { method: "GET", path: "/api/v1/properties/:id" },
  { method: "PATCH", path: "/api/v1/properties/:id" },
  { method: "GET", path: "/api/v1/spaces" },
  { method: "POST", path: "/api/v1/spaces" },
  { method: "GET", path: "/api/v1/spaces/:id" },
  { method: "PATCH", path: "/api/v1/spaces/:id" },
  { method: "POST", path: "/api/v1/spaces/:id/split" },
  { method: "GET", path: "/api/v1/hierarchy" },
  { method: "GET", path: "/api/v1/tenants" },
  { method: "POST", path: "/api/v1/tenants" },
  { method: "GET", path: "/api/v1/tenants/:id" },
  { method: "PATCH", path: "/api/v1/tenants/:id" },
  { method: "GET", path: "/api/v1/leases" },
  { method: "POST", path: "/api/v1/leases" },
  { method: "GET", path: "/api/v1/leases/:id" },
  { method: "PATCH", path: "/api/v1/leases/:id" },
  { method: "GET", path: "/api/v1/payments" },
  { method: "POST", path: "/api/v1/payments" },
  { method: "PATCH", path: "/api/v1/payments/:id" },
  { method: "GET", path: "/api/v1/deposits" },
  { method: "POST", path: "/api/v1/deposits" },
  { method: "PATCH", path: "/api/v1/deposits/:id" },
  { method: "GET", path: "/api/v1/expenses" },
  { method: "POST", path: "/api/v1/expenses" },
  { method: "GET", path: "/api/v1/expenses/:id" },
  { method: "PATCH", path: "/api/v1/expenses/:id" },
  { method: "GET", path: "/api/v1/dashboard" },
  { method: "GET", path: "/api/v1/reminders" },
  ...MAP_ROUTE_TABLE,
  ...DOCUMENT_ROUTE_TABLE,
];

let cachedOpenApi: unknown;

export function loadOpenApiContract(): unknown {
  if (!cachedOpenApi) {
    cachedOpenApi = parseYaml(readFileSync(openApiYamlPath(), "utf8"));
  }
  return cachedOpenApi;
}

export async function registerApiRoutes(app: FastifyInstance, services: Services): Promise<void> {
  app.get("/api/v1/health", async () => ({ status: "ok" }));

  app.get("/api/v1/openapi.json", async () => loadOpenApiContract());

  app.get("/api/v1/entities", async () => services.listEntities());
  app.post("/api/v1/entities", async (request, reply) => {
    const created = services.createEntity(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/entities/:id", async (request) => services.getEntity((request.params as { id: string }).id));
  app.patch("/api/v1/entities/:id", async (request) => services.patchEntity((request.params as { id: string }).id, request.body));

  app.get("/api/v1/properties", async (request) => services.listProperties(queryString((request.query as Record<string, unknown>).entityId)));
  app.post("/api/v1/properties", async (request, reply) => {
    const created = services.createProperty(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/properties/:id", async (request) => services.getProperty((request.params as { id: string }).id));
  app.patch("/api/v1/properties/:id", async (request) =>
    services.patchProperty((request.params as { id: string }).id, request.body),
  );

  app.get("/api/v1/spaces", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listSpaces(queryString(query.propertyId), queryBoolean(query.includeRetired, false));
  });
  app.post("/api/v1/spaces", async (request, reply) => {
    const created = services.createSpace(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/spaces/:id", async (request) => services.getSpace((request.params as { id: string }).id));
  app.patch("/api/v1/spaces/:id", async (request) => services.patchSpace((request.params as { id: string }).id, request.body));
  app.post("/api/v1/spaces/:id/split", async (request, reply) => {
    const result = services.splitSpace((request.params as { id: string }).id, request.body);
    return reply.code(201).send(result);
  });

  app.get("/api/v1/hierarchy", async () => services.hierarchy());

  app.get("/api/v1/tenants", async () => services.listTenants());
  app.post("/api/v1/tenants", async (request, reply) => {
    const created = services.createTenant(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/tenants/:id", async (request) => services.getTenant((request.params as { id: string }).id));
  app.patch("/api/v1/tenants/:id", async (request) => services.patchTenant((request.params as { id: string }).id, request.body));

  app.get("/api/v1/leases", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listLeases({
      spaceId: queryString(query.spaceId),
      tenantId: queryString(query.tenantId),
      status: queryString(query.status),
    });
  });
  app.post("/api/v1/leases", async (request, reply) => {
    const created = services.createLease(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/leases/:id", async (request) => services.getLease((request.params as { id: string }).id));
  app.patch("/api/v1/leases/:id", async (request) => services.patchLease((request.params as { id: string }).id, request.body));

  app.get("/api/v1/payments", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listPayments({
      leaseId: queryString(query.leaseId),
      status: queryString(query.status),
      from: queryString(query.from),
      to: queryString(query.to),
    });
  });
  app.post("/api/v1/payments", async (request, reply) => {
    const created = services.createPayment(request.body);
    return reply.code(201).send(created);
  });
  app.patch("/api/v1/payments/:id", async (request) => services.patchPayment((request.params as { id: string }).id, request.body));

  app.get("/api/v1/deposits", async (request) => services.listDeposits(queryString((request.query as Record<string, unknown>).leaseId)));
  app.post("/api/v1/deposits", async (request, reply) => {
    const created = services.createDeposit(request.body);
    return reply.code(201).send(created);
  });
  app.patch("/api/v1/deposits/:id", async (request) => services.patchDeposit((request.params as { id: string }).id, request.body));

  app.get("/api/v1/expenses", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listExpenses({
      entityId: queryString(query.entityId),
      propertyId: queryString(query.propertyId),
      spaceId: queryString(query.spaceId),
      from: queryString(query.from),
      to: queryString(query.to),
    });
  });
  app.post("/api/v1/expenses", async (request, reply) => {
    const created = services.createExpense(request.body);
    return reply.code(201).send(created);
  });
  app.get("/api/v1/expenses/:id", async (request) => services.getExpense((request.params as { id: string }).id));
  app.patch("/api/v1/expenses/:id", async (request) => services.patchExpense((request.params as { id: string }).id, request.body));

  app.get("/api/v1/dashboard", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.dashboard({
      entityId: queryString(query.entityId),
      propertyId: queryString(query.propertyId),
      spaceType: queryString(query.spaceType),
      from: queryString(query.from),
      to: queryString(query.to),
    });
  });

  app.get("/api/v1/reminders", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.reminders(queryString(query.asOf), queryString(query.windowDays));
  });

  await registerMapRoutes(app, services);
  await registerDocumentRoutes(app, services);
}

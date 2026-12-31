import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { requireIdempotencyKey, withIdempotency } from "../ledger/idempotency.js";
import { parseStrict } from "../vault/schemas.js";
import { acknowledgeAlert, listAlerts } from "./alerts.js";
import { createCoi, getCoi, listCois, patchCoi, renewCoi } from "./coi.js";
import { createCriticalDate, getCriticalDate, listCriticalDates, patchCriticalDate } from "./critical-dates.js";
import {
  compareInspections,
  completeInspection,
  createInspection,
  getInspection,
  listInspections,
  patchInspection,
  reviseInspection,
} from "./inspections.js";
import { createSchedule, generateDue, getSchedule, listSchedules, patchSchedule, previewGeneration } from "./maintenance.js";
import {
  coiCreateSchema,
  coiPatchSchema,
  coiRenewSchema,
  criticalDateCreateSchema,
  criticalDatePatchSchema,
  expectedVersionSchema,
  inspectionCreateSchema,
  inspectionPatchSchema,
  reviseSchema,
  scheduleCreateSchema,
  schedulePatchSchema,
  workOrderCreateSchema,
  workOrderExpenseSchema,
  workOrderPatchSchema,
  workOrderTransitionSchema,
} from "./schemas.js";
import {
  createWorkOrder,
  getWorkOrder,
  linkWorkOrderExpense,
  listWorkOrders,
  patchWorkOrder,
  transitionWorkOrder,
} from "./work-orders.js";
import type { ExpenseInput } from "../ledger/expenses.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) throw unauthorized();
  return request.user;
}

export async function registerOperationsRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/operations/work-orders", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listWorkOrders(db, actor(request), parsePage(query), {
      holdingEntityId: typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined,
      assetId: typeof query.assetId === "string" ? query.assetId : undefined,
      spaceId: typeof query.spaceId === "string" ? query.spaceId : undefined,
      status: typeof query.status === "string" ? query.status : undefined,
      priority: typeof query.priority === "string" ? query.priority : undefined,
      assigneeUserId: typeof query.assigneeUserId === "string" ? query.assigneeUserId : undefined,
      vendorPartyId: typeof query.vendorPartyId === "string" ? query.vendorPartyId : undefined,
      overdue: typeof query.overdue === "string" ? query.overdue : undefined,
    });
  });
  app.post("/api/v1/operations/work-orders", async (request) =>
    createWorkOrder(db, actor(request), parseStrict(workOrderCreateSchema, request.body), request.correlationId),
  );
  app.get("/api/v1/operations/work-orders/:id", async (request) =>
    getWorkOrder(db, actor(request), (request.params as { id: string }).id),
  );
  app.patch("/api/v1/operations/work-orders/:id", async (request) =>
    patchWorkOrder(db, actor(request), (request.params as { id: string }).id, parseStrict(workOrderPatchSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/work-orders/:id/transition", async (request) =>
    transitionWorkOrder(db, actor(request), (request.params as { id: string }).id, parseStrict(workOrderTransitionSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/work-orders/:id/expenses", async (request, reply) => {
    const key = requireIdempotencyKey(request);
    const body = parseStrict(workOrderExpenseSchema, request.body);
    const result = await withIdempotency(db, actor(request), "POST /operations/work-orders/:id/expenses", key, body, async (tx, recordId) => ({
      status: 200,
      body: await linkWorkOrderExpense(
        tx,
        actor(request),
        (request.params as { id: string }).id,
        { ...body, expense: body.expense as ExpenseInput | undefined },
        request.correlationId,
        recordId,
      ),
    }));
    return reply.code(result.status).send(result.body);
  });

  app.get("/api/v1/operations/maintenance-schedules", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listSchedules(db, actor(request), parsePage(query), typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined);
  });
  app.post("/api/v1/operations/maintenance-schedules", async (request) =>
    createSchedule(db, actor(request), parseStrict(scheduleCreateSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/maintenance-schedules/generate/preview", async (request) => previewGeneration(db, actor(request)));
  app.post("/api/v1/operations/maintenance-schedules/generate", async (request, reply) => {
    const key = requireIdempotencyKey(request);
    const result = await withIdempotency(db, actor(request), "POST /operations/maintenance-schedules/generate", key, request.body ?? {}, async (tx) => ({
      status: 200,
      body: await generateDue(tx, actor(request), request.correlationId),
    }));
    return reply.code(result.status).send(result.body);
  });
  app.get("/api/v1/operations/maintenance-schedules/:id", async (request) =>
    getSchedule(db, actor(request), (request.params as { id: string }).id),
  );
  app.patch("/api/v1/operations/maintenance-schedules/:id", async (request) =>
    patchSchedule(db, actor(request), (request.params as { id: string }).id, parseStrict(schedulePatchSchema, request.body), request.correlationId),
  );

  app.get("/api/v1/operations/inspections", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listInspections(db, actor(request), parsePage(query), {
      agreementId: typeof query.agreementId === "string" ? query.agreementId : undefined,
      assetId: typeof query.assetId === "string" ? query.assetId : undefined,
      status: typeof query.status === "string" ? query.status : undefined,
    });
  });
  app.post("/api/v1/operations/inspections", async (request) =>
    createInspection(db, actor(request), parseStrict(inspectionCreateSchema, request.body), request.correlationId),
  );
  app.get("/api/v1/operations/inspections/:id", async (request) =>
    getInspection(db, actor(request), (request.params as { id: string }).id),
  );
  app.patch("/api/v1/operations/inspections/:id", async (request) =>
    patchInspection(db, actor(request), (request.params as { id: string }).id, parseStrict(inspectionPatchSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/inspections/:id/complete", async (request) =>
    completeInspection(db, actor(request), (request.params as { id: string }).id, parseStrict(expectedVersionSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/inspections/:id/revise", async (request) =>
    reviseInspection(db, actor(request), (request.params as { id: string }).id, parseStrict(reviseSchema, request.body), request.correlationId),
  );
  app.get("/api/v1/operations/inspections/:id/comparison", async (request) =>
    compareInspections(db, actor(request), (request.params as { id: string }).id),
  );

  app.get("/api/v1/operations/coi", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listCois(db, actor(request), parsePage(query), {
      holdingEntityId: typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined,
      partyId: typeof query.partyId === "string" ? query.partyId : undefined,
    });
  });
  app.post("/api/v1/operations/coi", async (request) =>
    createCoi(db, actor(request), parseStrict(coiCreateSchema, request.body), request.correlationId),
  );
  app.get("/api/v1/operations/coi/:id", async (request) => getCoi(db, actor(request), (request.params as { id: string }).id));
  app.patch("/api/v1/operations/coi/:id", async (request) =>
    patchCoi(db, actor(request), (request.params as { id: string }).id, parseStrict(coiPatchSchema, request.body), request.correlationId),
  );
  app.post("/api/v1/operations/coi/:id/renew", async (request) =>
    renewCoi(db, actor(request), (request.params as { id: string }).id, parseStrict(coiRenewSchema, request.body), request.correlationId),
  );

  app.get("/api/v1/operations/critical-dates", async (request) =>
    listCriticalDates(db, actor(request), parsePage(request.query as Record<string, unknown>)),
  );
  app.post("/api/v1/operations/critical-dates", async (request) =>
    createCriticalDate(db, actor(request), parseStrict(criticalDateCreateSchema, request.body), request.correlationId),
  );
  app.get("/api/v1/operations/critical-dates/:id", async (request) =>
    getCriticalDate(db, actor(request), (request.params as { id: string }).id),
  );
  app.patch("/api/v1/operations/critical-dates/:id", async (request) =>
    patchCriticalDate(db, actor(request), (request.params as { id: string }).id, parseStrict(criticalDatePatchSchema, request.body), request.correlationId),
  );

  app.get("/api/v1/operations/alerts", async (request) => listAlerts(db, actor(request)));
  app.post("/api/v1/operations/alerts/:id/acknowledge", async (request) =>
    acknowledgeAlert(db, actor(request), (request.params as { id: string }).id, request.correlationId),
  );
}

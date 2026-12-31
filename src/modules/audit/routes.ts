import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { forbidden, unauthorized } from "../../errors.js";
import { pageResult, parsePage } from "../../http.js";
import { assertEntityVisible, entityFilterSql, visibleEntityIds } from "../../scope.js";
import { partyVisibleTo } from "../parties/service.js";
import { categoryVisibleTo, requireTriageAccess } from "../vault/rbac.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) {
    throw unauthorized();
  }
  return request.user;
}

function filterPartyAuditPayload(user: AuthUser, targetType: unknown, payload: unknown): unknown {
  if (targetType !== "party" || !payload || typeof payload !== "object") {
    return payload;
  }
  const visible = visibleEntityIds(user);
  if (visible === null) {
    return payload;
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.roles)) {
    return payload;
  }
  return {
    ...record,
    roles: record.roles.filter((role) => {
      const entityId = (role as { holdingEntityId?: string | null }).holdingEntityId;
      return entityId == null || visible.includes(entityId);
    }),
  };
}

export async function listAudit(db: DbAdapter, user: AuthUser, query: Record<string, unknown>) {
  requireCapability(user.role, "inspect_audit");
  const page = parsePage(query);
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (user.role === "operator_manager") {
    const filter = entityFilterSql(user, "holding_entity_id");
    clauses.push(`(${filter.sql} OR (holding_entity_id IS NULL AND actor_user_id = ?))`);
    params.push(...filter.params, user.id);
  } else if (user.role === "accountant_bookkeeper") {
    clauses.push("category IN ('financial', 'leasing', 'document', 'operations')");
  } else if (user.role !== "owner_admin") {
    throw forbidden();
  }
  if (typeof query.targetType === "string") {
    clauses.push("target_type = ?");
    params.push(query.targetType);
  }
  if (typeof query.targetId === "string") {
    clauses.push("target_id = ?");
    params.push(query.targetId);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const totalRow = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_events ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM audit_events ${where} ORDER BY occurred_at DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(
    rows.map((row) => ({
      id: row.id,
      actorUserId: row.actor_user_id,
      actorRole: row.actor_role,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      holdingEntityId: row.holding_entity_id,
      category: row.category,
      before: filterPartyAuditPayload(user, row.target_type, parseJsonColumn(row.before_json)),
      after: filterPartyAuditPayload(user, row.target_type, parseJsonColumn(row.after_json)),
      correlationId: row.correlation_id,
      occurredAt: row.occurred_at,
    })),
    Number(totalRow?.n ?? 0),
    page,
  );
}

export async function activityFor(
  db: DbAdapter,
  user: AuthUser,
  targetType: string,
  targetId: string,
  agreementId?: string,
) {
  requireCapability(user.role, "view");
  await assertActivityTargetVisible(db, user, targetType, targetId);
  if (agreementId) {
    await assertAgreementVisible(db, user, agreementId);
  }
  const categoryClause =
    user.role === "accountant_bookkeeper" ? " AND category IN ('financial', 'leasing', 'document', 'operations')" : "";
  const audits = await db.all<Record<string, unknown>>(
    `SELECT * FROM audit_events WHERE target_type = ? AND target_id = ?${categoryClause} ORDER BY occurred_at`,
    [targetType, targetId],
  );
  const related = await relatedFinancialAudits(db, user, targetType, targetId, categoryClause);
  const events = agreementId
    ? await db.all<Record<string, unknown>>(
        "SELECT * FROM agreement_events WHERE agreement_id = ? ORDER BY occurred_at",
        [agreementId],
      )
    : [];
  const items = [
    ...[...audits, ...related].map((row) => ({
      id: row.id,
      source: "audit",
      summary: String(row.action),
      occurredAt: row.occurred_at,
      actorRole: row.actor_role,
      before: filterPartyAuditPayload(user, row.target_type, parseJsonColumn(row.before_json)),
      after: filterPartyAuditPayload(user, row.target_type, parseJsonColumn(row.after_json)),
    })),
    ...events.map((row) => ({
      id: row.id,
      source: "agreement",
      summary: String(row.summary),
      occurredAt: row.occurred_at,
      actorRole: null,
    })),
  ].sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)));
  return { items };
}

async function relatedFinancialAudits(
  db: DbAdapter,
  user: AuthUser,
  targetType: string,
  targetId: string,
  categoryClause: string,
) {
  const filter = entityFilterSql(user, "holding_entity_id");
  if (targetType === "holding_entity") {
    return db.all<Record<string, unknown>>(
      `SELECT * FROM audit_events WHERE holding_entity_id = ? AND category = 'financial'${categoryClause} AND target_id != ? ORDER BY occurred_at`,
      [targetId, targetId],
    );
  }
  if (targetType === "agreement") {
    return db.all<Record<string, unknown>>(
      `SELECT * FROM audit_events WHERE category = 'financial' AND ${filter.sql}${categoryClause}
         AND (after_json LIKE ? OR before_json LIKE ?) ORDER BY occurred_at`,
      [...filter.params, `%${targetId}%`, `%${targetId}%`],
    );
  }
  if (targetType === "party" || targetType === "asset" || targetType === "space") {
    return db.all<Record<string, unknown>>(
      `SELECT * FROM audit_events WHERE category = 'financial' AND ${filter.sql}${categoryClause}
         AND (after_json LIKE ? OR before_json LIKE ?) ORDER BY occurred_at`,
      [...filter.params, `%${targetId}%`, `%${targetId}%`],
    );
  }
  return [];
}

async function assertActivityTargetVisible(
  db: DbAdapter,
  user: AuthUser,
  targetType: string,
  targetId: string,
): Promise<void> {
  if (targetType === "holding_entity") {
    assertEntityVisible(user, targetId);
    return;
  }
  if (targetType === "asset") {
    const row = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [targetId]);
    if (!row) {
      throw forbidden("Activity target is not visible");
    }
    assertEntityVisible(user, row.holding_entity_id);
    return;
  }
  if (targetType === "space") {
    const row = await db.get<{ holding_entity_id: string }>(
      `SELECT a.holding_entity_id FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?`,
      [targetId],
    );
    if (!row) {
      throw forbidden("Activity target is not visible");
    }
    assertEntityVisible(user, row.holding_entity_id);
    return;
  }
  if (targetType === "agreement") {
    await assertAgreementVisible(db, user, targetId);
    return;
  }
  if (targetType === "party") {
    if (!(await partyVisibleTo(db, user, targetId))) {
      throw forbidden("Activity target is not visible");
    }
    return;
  }
  const financial = await financialTargetEntity(db, targetType, targetId);
  if (financial) {
    assertEntityVisible(user, financial);
    return;
  }
  if (targetType === "triage_item") {
    requireTriageAccess(user);
    const row = await db.get<{
      holding_entity_id: string;
      selected_category: string | null;
      detected_category: string | null;
      uploaded_by: string | null;
    }>("SELECT holding_entity_id, selected_category, detected_category, uploaded_by FROM triage_items WHERE id = ?", [targetId]);
    if (!row) {
      throw forbidden("Activity target is not visible");
    }
    assertEntityVisible(user, row.holding_entity_id);
    if (!categoryVisibleTo(user, row.selected_category ?? row.detected_category, row.uploaded_by)) {
      throw forbidden("Activity target is not visible");
    }
    return;
  }
  const phase4 = await phase4TargetEntity(db, targetType, targetId);
  if (phase4) {
    assertEntityVisible(user, phase4);
    return;
  }
  throw forbidden("Activity target is not visible");
}

async function phase4TargetEntity(db: DbAdapter, targetType: string, targetId: string): Promise<string | null> {
  const tables: Record<string, string> = {
    vault_document: "vault_documents",
    work_order: "work_orders",
    inspection: "inspections",
    coi: "cois",
    maintenance_schedule: "maintenance_schedules",
    critical_date: "critical_dates",
  };
  if (!tables[targetType]) return null;
  const row = await db.get<{ holding_entity_id: string }>(
    `SELECT holding_entity_id FROM ${tables[targetType]} WHERE id = ?`,
    [targetId],
  );
  return row?.holding_entity_id ?? null;
}

async function financialTargetEntity(db: DbAdapter, targetType: string, targetId: string): Promise<string | null> {
  const tables: Record<string, string> = {
    journal_entry: "journal_entries",
    payment: "payments",
    charge: "charges",
    expense: "expenses",
    bank_account: "bank_accounts",
    ledger_book: "ledger_books",
    accounting_period: "accounting_periods",
  };
  if (tables[targetType]) {
    const row = await db.get<{ holding_entity_id: string }>(
      `SELECT holding_entity_id FROM ${tables[targetType]} WHERE id = ?`,
      [targetId],
    );
    return row?.holding_entity_id ?? null;
  }
  if (targetType === "ledger_account") {
    const row = await db.get<{ holding_entity_id: string }>(
      `SELECT b.holding_entity_id FROM ledger_accounts a JOIN ledger_books b ON b.id = a.book_id WHERE a.id = ?`,
      [targetId],
    );
    return row?.holding_entity_id ?? null;
  }
  if (targetType === "reconciliation") {
    const row = await db.get<{ holding_entity_id: string }>(
      `SELECT b.holding_entity_id FROM reconciliations r JOIN bank_accounts b ON b.id = r.bank_account_id WHERE r.id = ?`,
      [targetId],
    );
    return row?.holding_entity_id ?? null;
  }
  return null;
}

async function assertAgreementVisible(db: DbAdapter, user: AuthUser, agreementId: string): Promise<void> {
  const row = await db.get<{ holding_entity_id: string }>(
    "SELECT holding_entity_id FROM agreements WHERE id = ?",
    [agreementId],
  );
  if (!row) {
    throw forbidden("Activity target is not visible");
  }
  assertEntityVisible(user, row.holding_entity_id);
}

export async function registerAuditRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/audit", async (request) => {
    return listAudit(db, actor(request), request.query as Record<string, unknown>);
  });

  app.get("/api/v1/activity", async (request) => {
    const query = request.query as Record<string, unknown>;
    return activityFor(
      db,
      actor(request),
      String(query.targetType ?? ""),
      String(query.targetId ?? ""),
      typeof query.agreementId === "string" ? query.agreementId : undefined,
    );
  });

  app.get("/api/v1/rent-roll", async (request) => {
    const { deriveRentRoll } = await import("../rent-roll/service.js");
    const query = request.query as Record<string, unknown>;
    return deriveRentRoll(db, actor(request), parsePage(query), {
      entityId: typeof query.entityId === "string" ? query.entityId : undefined,
      assetId: typeof query.assetId === "string" ? query.assetId : undefined,
      spaceType: typeof query.spaceType === "string" ? query.spaceType : undefined,
      occupancy: typeof query.occupancy === "string" ? query.occupancy : undefined,
      portfolioId: typeof query.portfolioId === "string" ? query.portfolioId : undefined,
      partyId: typeof query.partyId === "string" ? query.partyId : undefined,
      asOf: typeof query.asOf === "string" ? query.asOf : undefined,
    });
  });

  app.get("/api/v1/overview", async (request) => {
    const { deriveOverview } = await import("../rent-roll/service.js");
    return deriveOverview(db, actor(request));
  });

  app.get("/api/v1/search", async (request) => {
    const { searchRecords } = await import("../search/service.js");
    const query = request.query as Record<string, unknown>;
    return searchRecords(
      db,
      actor(request),
      typeof query.q === "string" ? query.q : "",
      query.includeRetired === "true" || query.includeRetired === true,
    );
  });
}

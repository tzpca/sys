import type { DbAdapter } from "./db/adapter.js";
import { forbidden, notFound } from "./errors.js";
import { isScopedRole, isUnrestricted, type Role } from "./modules/auth/rbac.js";
import type { AuthUser, ScopeSet } from "./modules/auth/types.js";

export async function loadScopes(db: DbAdapter, userId: string): Promise<ScopeSet> {
  const rows = await db.all<{ holding_entity_id: string | null; portfolio_id: string | null }>(
    "SELECT holding_entity_id, portfolio_id FROM user_entity_scopes WHERE user_id = ?",
    [userId],
  );
  const holdingEntityIds = new Set<string>();
  const directHoldingEntityIds = new Set<string>();
  const portfolioIds = new Set<string>();
  for (const row of rows) {
    if (row.holding_entity_id) {
      holdingEntityIds.add(row.holding_entity_id);
      directHoldingEntityIds.add(row.holding_entity_id);
    }
    if (row.portfolio_id) {
      portfolioIds.add(row.portfolio_id);
      const entities = await db.all<{ id: string }>(
        "SELECT id FROM holding_entities WHERE portfolio_id = ?",
        [row.portfolio_id],
      );
      for (const entity of entities) {
        holdingEntityIds.add(entity.id);
      }
    }
  }
  return {
    holdingEntityIds: [...holdingEntityIds],
    directHoldingEntityIds: [...directHoldingEntityIds],
    portfolioIds: [...portfolioIds],
  };
}

export function visibleEntityIds(user: AuthUser): string[] | null {
  if (isUnrestricted(user.role)) {
    return null;
  }
  if (isScopedRole(user.role)) {
    return user.scopes.holdingEntityIds;
  }
  return [];
}

export function assertEntityVisible(user: AuthUser, entityId: string | null | undefined): void {
  if (!entityId) {
    if (isUnrestricted(user.role)) {
      return;
    }
    throw notFound();
  }
  const visible = visibleEntityIds(user);
  if (visible === null) {
    return;
  }
  if (!visible.includes(entityId)) {
    throw notFound();
  }
}

export function entityFilterSql(
  user: AuthUser,
  column: string,
): { sql: string; params: string[] } {
  const visible = visibleEntityIds(user);
  if (visible === null) {
    return { sql: "1=1", params: [] };
  }
  if (visible.length === 0) {
    return { sql: "1=0", params: [] };
  }
  return {
    sql: `${column} IN (${visible.map(() => "?").join(", ")})`,
    params: visible,
  };
}

export function assertCanAccessData(role: Role): void {
  if (role === "partner_portal" || role === "occupant_portal") {
    throw forbidden("Portal roles cannot access Phase 1 records");
  }
}

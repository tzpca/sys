import type { DbAdapter } from "../../db/adapter.js";
import { asBool, parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { createUserRecord, loadUserById } from "../auth/service.js";
import { hashPassword, assertPassword } from "../auth/password.js";
import { requireCapability, type Role } from "../auth/rbac.js";
import type { AuthUser, UserRecord } from "../auth/types.js";
import { loadScopes } from "../../scope.js";

function publicAdminUser(row: UserRecord, scopes: AuthUser["scopes"]) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    isActive: asBool(row.is_active),
    mfaEnabled: asBool(row.mfa_enabled),
    scopes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEntity(row: Record<string, unknown>) {
  return {
    id: row.id,
    portfolioId: row.portfolio_id,
    legalName: row.legal_name,
    ownershipSplits: parseJsonColumn(row.ownership_splits_json) ?? [],
    taxJurisdiction: row.tax_jurisdiction,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assertSplits(splits: Array<{ percentBps: number }> | undefined): void {
  if (!splits || splits.length === 0) {
    return;
  }
  const total = splits.reduce((sum, item) => sum + item.percentBps, 0);
  if (total !== 10000) {
    throw badRequest("ownershipSplits percentBps values must sum to 10000");
  }
}

export async function listUsers(db: DbAdapter, actor: AuthUser, page: PageQuery) {
  requireCapability(actor.role, "manage_admin");
  const totalRow = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users");
  const rows = await db.all<UserRecord>("SELECT * FROM users ORDER BY email LIMIT ? OFFSET ?", [
    page.limit,
    page.offset,
  ]);
  const items = [];
  for (const row of rows) {
    items.push(publicAdminUser(row, await loadScopes(db, row.id)));
  }
  return pageResult(items, Number(totalRow?.n ?? 0), page);
}

export async function createUser(
  db: DbAdapter,
  actor: AuthUser,
  input: { email: string; fullName: string; password: string; role: Role },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  return db.transaction(async (tx) => {
    const row = await createUserRecord(tx, input);
    const user = publicAdminUser(row, { holdingEntityIds: [], directHoldingEntityIds: [], portfolioIds: [] });
    await writeAudit(tx, {
      actor,
      action: "admin.user.create",
      targetType: "user",
      targetId: row.id,
      category: "admin",
      after: { id: row.id, email: row.email, role: row.role },
      correlationId,
    });
    return user;
  });
}

export async function patchUser(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { fullName?: string; role?: Role; isActive?: boolean; password?: string },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  const existing = await db.get<UserRecord>("SELECT * FROM users WHERE id = ?", [id]);
  if (!existing) {
    throw notFound("User not found");
  }
  return db.transaction(async (tx) => {
    const now = nowIso();
    const fullName = input.fullName?.trim() || existing.full_name;
    const role = input.role ?? existing.role;
    const isActive = input.isActive === undefined ? existing.is_active : input.isActive ? 1 : 0;
    let passwordHash = existing.password_hash;
    if (input.password) {
      passwordHash = await hashPassword(assertPassword(input.password));
    }
    await tx.run(
      "UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ? WHERE id = ?",
      [fullName, role, isActive, passwordHash, now, id],
    );
    if (input.password) {
      await tx.run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [now, id]);
    }
    const updated = (await tx.get<UserRecord>("SELECT * FROM users WHERE id = ?", [id]))!;
    const user = publicAdminUser(updated, await loadScopes(tx, id));
    await writeAudit(tx, {
      actor,
      action: "admin.user.update",
      targetType: "user",
      targetId: id,
      category: "admin",
      before: { id, role: existing.role, isActive: asBool(existing.is_active) },
      after: { id, role: updated.role, isActive: asBool(updated.is_active) },
      correlationId,
    });
    return user;
  });
}

export async function putScopes(
  db: DbAdapter,
  actor: AuthUser,
  userId: string,
  input: { holdingEntityIds: string[]; portfolioIds: string[] },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  const existing = await db.get("SELECT id FROM users WHERE id = ?", [userId]);
  if (!existing) {
    throw notFound("User not found");
  }
  return db.transaction(async (tx) => {
    const before = await loadScopes(tx, userId);
    await tx.run("DELETE FROM user_entity_scopes WHERE user_id = ?", [userId]);
    const now = nowIso();
    for (const entityId of input.holdingEntityIds) {
      const entity = await tx.get("SELECT id FROM holding_entities WHERE id = ?", [entityId]);
      if (!entity) {
        throw badRequest("Unknown holding entity in scopes");
      }
      await tx.run(
        "INSERT INTO user_entity_scopes (id, user_id, holding_entity_id, portfolio_id, created_at) VALUES (?, ?, ?, NULL, ?)",
        [newId(), userId, entityId, now],
      );
    }
    for (const portfolioId of input.portfolioIds) {
      const portfolio = await tx.get("SELECT id FROM portfolios WHERE id = ?", [portfolioId]);
      if (!portfolio) {
        throw badRequest("Unknown portfolio in scopes");
      }
      await tx.run(
        "INSERT INTO user_entity_scopes (id, user_id, holding_entity_id, portfolio_id, created_at) VALUES (?, ?, NULL, ?, ?)",
        [newId(), userId, portfolioId, now],
      );
    }
    const after = await loadScopes(tx, userId);
    await writeAudit(tx, {
      actor,
      action: "admin.user.scopes",
      targetType: "user",
      targetId: userId,
      category: "admin",
      before,
      after,
      correlationId,
    });
    return after;
  });
}

export async function listPortfolios(db: DbAdapter, actor: AuthUser, page: PageQuery) {
  requireCapability(actor.role, "view");
  const entityFilter = entityFilterSql(actor, "e.id");
  const portfolioFilter =
    entityFilter.sql === "1=1"
      ? { sql: "1=1", params: [] as string[] }
      : {
          sql: `(p.id IN (SELECT portfolio_id FROM holding_entities e WHERE e.portfolio_id IS NOT NULL AND ${entityFilter.sql})
            OR p.id IN (SELECT portfolio_id FROM user_entity_scopes WHERE user_id = ? AND portfolio_id IS NOT NULL))`,
          params: [...entityFilter.params, actor.id],
        };
  const totalRow = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM portfolios p WHERE ${portfolioFilter.sql}`,
    portfolioFilter.params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT p.* FROM portfolios p WHERE ${portfolioFilter.sql} ORDER BY p.name LIMIT ? OFFSET ?`,
    [...portfolioFilter.params, page.limit, page.offset],
  );
  return pageResult(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    Number(totalRow?.n ?? 0),
    page,
  );
}

export async function createPortfolio(
  db: DbAdapter,
  actor: AuthUser,
  input: { name: string; description?: string | null },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  return db.transaction(async (tx) => {
    const id = newId();
    const now = nowIso();
    await tx.run(
      "INSERT INTO portfolios (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      [id, input.name.trim(), input.description ?? null, now, now],
    );
    const created = { id, name: input.name.trim(), description: input.description ?? null };
    await writeAudit(tx, {
      actor,
      action: "admin.portfolio.create",
      targetType: "portfolio",
      targetId: id,
      category: "admin",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function listEntities(db: DbAdapter, actor: AuthUser, page: PageQuery) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "id");
  const totalRow = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM holding_entities WHERE ${filter.sql}`,
    filter.params,
  );
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM holding_entities WHERE ${filter.sql} ORDER BY legal_name LIMIT ? OFFSET ?`,
    [...filter.params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapEntity), Number(totalRow?.n ?? 0), page);
}

export async function getEntity(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM holding_entities WHERE id = ?", [id]);
  if (!row) {
    throw notFound("Holding entity not found");
  }
  assertEntityVisible(actor, id);
  const assets = await db.all<Record<string, unknown>>(
    "SELECT id, name, asset_class, status FROM assets WHERE holding_entity_id = ? ORDER BY name",
    [id],
  );
  const { withDossierVault } = await import("../vault/dossier.js");
  return withDossierVault(db, actor, "holding_entity", id, {
    ...mapEntity(row),
    assets: assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      assetClass: asset.asset_class,
      status: asset.status,
    })),
  });
}

export async function createEntity(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    legalName: string;
    portfolioId?: string | null;
    ownershipSplits?: Array<{ partyId?: string; partyName?: string; percentBps: number }>;
    taxJurisdiction?: string | null;
    notes?: string | null;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  assertSplits(input.ownershipSplits);
  if (input.portfolioId) {
    const portfolio = await db.get("SELECT id FROM portfolios WHERE id = ?", [input.portfolioId]);
    if (!portfolio) {
      throw badRequest("Unknown portfolio");
    }
  }
  return db.transaction(async (tx) => {
    const id = newId();
    const now = nowIso();
    await tx.run(
      `INSERT INTO holding_entities (
        id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.portfolioId ?? null,
        input.legalName.trim(),
        stringifyJson(input.ownershipSplits ?? []),
        input.taxJurisdiction ?? null,
        input.notes ?? null,
        now,
        now,
      ],
    );
    const created = mapEntity((await tx.get<Record<string, unknown>>("SELECT * FROM holding_entities WHERE id = ?", [id]))!);
    await writeAudit(tx, {
      actor,
      action: "admin.entity.create",
      targetType: "holding_entity",
      targetId: id,
      holdingEntityId: id,
      category: "admin",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function patchEntity(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: {
    legalName?: string;
    portfolioId?: string | null;
    ownershipSplits?: Array<{ partyId?: string; partyName?: string; percentBps: number }>;
    taxJurisdiction?: string | null;
    notes?: string | null;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "manage_admin");
  const existing = await db.get<Record<string, unknown>>("SELECT * FROM holding_entities WHERE id = ?", [id]);
  if (!existing) {
    throw notFound("Holding entity not found");
  }
  if (input.ownershipSplits) {
    assertSplits(input.ownershipSplits);
  }
  return db.transaction(async (tx) => {
    const now = nowIso();
    await tx.run(
      `UPDATE holding_entities SET
        legal_name = ?, portfolio_id = ?, ownership_splits_json = ?, tax_jurisdiction = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.legalName?.trim() || String(existing.legal_name),
        input.portfolioId === undefined ? existing.portfolio_id : input.portfolioId,
        input.ownershipSplits ? stringifyJson(input.ownershipSplits) : existing.ownership_splits_json,
        input.taxJurisdiction === undefined ? existing.tax_jurisdiction : input.taxJurisdiction,
        input.notes === undefined ? existing.notes : input.notes,
        now,
        id,
      ],
    );
    const updated = mapEntity((await tx.get<Record<string, unknown>>("SELECT * FROM holding_entities WHERE id = ?", [id]))!);
    await writeAudit(tx, {
      actor,
      action: "admin.entity.update",
      targetType: "holding_entity",
      targetId: id,
      holdingEntityId: id,
      category: "admin",
      before: mapEntity(existing),
      after: updated,
      correlationId,
    });
    return updated;
  });
}

export async function reloadActor(db: DbAdapter, id: string): Promise<AuthUser | null> {
  return loadUserById(db, id);
}

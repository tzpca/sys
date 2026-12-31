import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { newId, normalizeText, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql, visibleEntityIds } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

function mapParty(row: Record<string, unknown>, roles: unknown[] = []) {
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.display_name,
    email: row.email,
    phone: row.phone,
    address: row.address,
    taxProfile: parseJsonColumn(row.tax_profile_json),
    insuranceProfile: parseJsonColumn(row.insurance_profile_json),
    notes: row.notes,
    roles,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadRoles(db: DbAdapter, actor: AuthUser, partyId: string) {
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM party_roles WHERE party_id = ? AND (holding_entity_id IS NULL AND ? = 1 OR ${filter.sql}) ORDER BY role`,
    [partyId, filter.sql === "1=1" ? 1 : 0, ...filter.params],
  );
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    holdingEntityId: row.holding_entity_id,
    notes: row.notes,
  }));
}

async function assertRoleScopes(
  db: DbAdapter,
  actor: AuthUser,
  roles: Array<{ role: string; holdingEntityId?: string | null; notes?: string | null }> | undefined,
): Promise<void> {
  if (!roles) {
    return;
  }
  for (const role of roles) {
    if (!role.holdingEntityId) {
      throw badRequest("Party roles must be scoped to a holding entity");
    }
    const entity = await db.get("SELECT id FROM holding_entities WHERE id = ?", [role.holdingEntityId]);
    if (!entity) {
      throw badRequest("Unknown holding entity on party role");
    }
    assertEntityVisible(actor, role.holdingEntityId);
  }
}

export async function partyVisibleTo(db: DbAdapter, actor: AuthUser, partyId: string): Promise<boolean> {
  return partyVisible(db, actor, partyId);
}

async function partyVisible(db: DbAdapter, actor: AuthUser, partyId: string): Promise<boolean> {
  const visible = visibleEntityIds(actor);
  if (visible === null) {
    return true;
  }
  if (visible.length === 0) {
    return false;
  }
  const placeholders = visible.map(() => "?").join(", ");
  const roleHit = await db.get(
    `SELECT id FROM party_roles WHERE party_id = ? AND holding_entity_id IN (${placeholders})`,
    [partyId, ...visible],
  );
  if (roleHit) {
    return true;
  }
  const agreementHit = await db.get(
    `SELECT ap.party_id FROM agreement_parties ap
     JOIN agreements a ON a.id = ap.agreement_id
     WHERE ap.party_id = ? AND a.holding_entity_id IN (${placeholders})`,
    [partyId, ...visible],
  );
  return Boolean(agreementHit);
}

async function replaceRoles(
  db: DbAdapter,
  actor: AuthUser,
  partyId: string,
  roles: Array<{ role: string; holdingEntityId?: string | null; notes?: string | null }> | undefined,
): Promise<void> {
  if (!roles) {
    return;
  }
  const visible = visibleEntityIds(actor);
  if (visible === null) {
    await db.run("DELETE FROM party_roles WHERE party_id = ?", [partyId]);
  } else if (visible.length > 0) {
    await db.run(
      `DELETE FROM party_roles WHERE party_id = ? AND holding_entity_id IN (${visible.map(() => "?").join(", ")})`,
      [partyId, ...visible],
    );
  }
  const now = nowIso();
  for (const role of roles) {
    await db.run(
      "INSERT INTO party_roles (id, party_id, role, holding_entity_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [newId(), partyId, role.role, role.holdingEntityId ?? null, role.notes ?? null, now],
    );
  }
}

async function loadAuditRoles(
  db: DbAdapter,
  actor: AuthUser,
  partyId: string,
  entityIds: string[],
) {
  const roles = await loadRoles(db, actor, partyId);
  if (entityIds.length === 0) {
    return roles;
  }
  return roles.filter((role) => role.holdingEntityId && entityIds.includes(String(role.holdingEntityId)));
}

export async function listParties(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  role?: string,
) {
  requireCapability(actor.role, "view");
  const rows = await db.all<Record<string, unknown>>("SELECT * FROM parties ORDER BY display_name");
  const items = [];
  for (const row of rows) {
    if (!(await partyVisible(db, actor, String(row.id)))) {
      continue;
    }
    const roles = await loadRoles(db, actor, String(row.id));
    if (role && role !== "all" && !roles.some((item) => item.role === role)) {
      continue;
    }
    items.push(mapParty(row, roles));
  }
  return pageResult(items.slice(page.offset, page.offset + page.limit), items.length, page);
}

export async function getParty(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [id]);
  if (!row || !(await partyVisible(db, actor, id))) {
    throw notFound("Party not found");
  }
  const roles = await loadRoles(db, actor, id);
  const filter = entityFilterSql(actor, "a.holding_entity_id");
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT a.id, a.code, a.status, a.start_date, a.end_date, ap.role
     FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
     WHERE ap.party_id = ? AND ${filter.sql} ORDER BY a.start_date DESC`,
    [id, ...filter.params],
  );
  const { withDossierVault, operationsSummary } = await import("../vault/dossier.js");
  return {
    ...(await withDossierVault(db, actor, "party", id, {
      ...mapParty(row, roles),
      agreements: agreements.map((item) => ({
        id: item.id,
        code: item.code,
        status: item.status,
        startDate: item.start_date,
        endDate: item.end_date,
        role: item.role,
      })),
    })),
    operations: await operationsSummary(db, actor, { partyId: id }),
  };
}

export async function findDuplicates(
  db: DbAdapter,
  actor: AuthUser,
  displayName?: string,
  email?: string,
) {
  requireCapability(actor.role, "view");
  const name = displayName ? normalizeText(displayName) : "";
  const mail = email ? normalizeText(email) : "";
  if (!name && !mail) {
    return { items: [] };
  }
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM parties
     WHERE (? <> '' AND normalized_name = ?) OR (? <> '' AND normalized_email = ?)`,
    [name, name, mail, mail],
  );
  const items = [];
  for (const row of rows) {
    if (await partyVisible(db, actor, String(row.id))) {
      items.push(mapParty(row, await loadRoles(db, actor, String(row.id))));
    }
  }
  return { items };
}

export async function createParty(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    kind: "person" | "organization";
    displayName: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    taxProfile?: unknown;
    insuranceProfile?: unknown;
    notes?: string | null;
    roles?: Array<{ role: string; holdingEntityId?: string | null; notes?: string | null }>;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  await assertRoleScopes(db, actor, input.roles);
  if (!input.roles || input.roles.length === 0) {
    throw badRequest("At least one entity-scoped role is required");
  }
  return db.transaction(async (tx) => {
    const id = newId();
    const now = nowIso();
    await tx.run(
      `INSERT INTO parties (
        id, kind, display_name, normalized_name, email, normalized_email, phone, address,
        tax_profile_json, insurance_profile_json, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.kind,
        input.displayName.trim(),
        normalizeText(input.displayName),
        input.email ?? null,
        input.email ? normalizeText(input.email) : null,
        input.phone ?? null,
        input.address ?? null,
        stringifyJson(input.taxProfile ?? null),
        stringifyJson(input.insuranceProfile ?? null),
        input.notes ?? null,
        now,
        now,
      ],
    );
    await replaceRoles(tx, actor, id, input.roles);
    const affected = (input.roles ?? []).map((role) => String(role.holdingEntityId));
    const created = mapParty(
      (await tx.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [id]))!,
      await loadAuditRoles(tx, actor, id, affected),
    );
    await writeAudit(tx, {
      actor,
      action: "party.create",
      targetType: "party",
      targetId: id,
      holdingEntityId: input.roles?.[0]?.holdingEntityId ?? null,
      category: "party",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function patchParty(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Partial<{
    kind: "person" | "organization";
    displayName: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    taxProfile: unknown;
    insuranceProfile: unknown;
    notes: string | null;
    roles: Array<{ role: string; holdingEntityId?: string | null; notes?: string | null }>;
  }>,
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_assets");
  const existing = await db.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [id]);
  if (!existing || !(await partyVisible(db, actor, id))) {
    throw notFound("Party not found");
  }
  await assertRoleScopes(db, actor, input.roles);
  const affected = (input.roles ?? []).map((role) => String(role.holdingEntityId)).filter(Boolean);
  const beforeRoles = await loadAuditRoles(db, actor, id, affected);
  return db.transaction(async (tx) => {
    const displayName = input.displayName?.trim() || String(existing.display_name);
    const email = input.email === undefined ? (existing.email as string | null) : input.email;
    await tx.run(
      `UPDATE parties SET kind = ?, display_name = ?, normalized_name = ?, email = ?, normalized_email = ?,
        phone = ?, address = ?, tax_profile_json = ?, insurance_profile_json = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.kind ?? existing.kind,
        displayName,
        normalizeText(displayName),
        email,
        email ? normalizeText(email) : null,
        input.phone === undefined ? existing.phone : input.phone,
        input.address === undefined ? existing.address : input.address,
        input.taxProfile === undefined ? existing.tax_profile_json : stringifyJson(input.taxProfile),
        input.insuranceProfile === undefined
          ? existing.insurance_profile_json
          : stringifyJson(input.insuranceProfile),
        input.notes === undefined ? existing.notes : input.notes,
        nowIso(),
        id,
      ],
    );
    await replaceRoles(tx, actor, id, input.roles);
    const updated = mapParty(
      (await tx.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [id]))!,
      await loadAuditRoles(tx, actor, id, affected),
    );
    const holdingEntityId =
      (updated.roles[0] as { holdingEntityId?: string | null } | undefined)?.holdingEntityId ??
      (beforeRoles[0] as { holdingEntityId?: string | null } | undefined)?.holdingEntityId ??
      null;
    await writeAudit(tx, {
      actor,
      action: "party.update",
      targetType: "party",
      targetId: id,
      holdingEntityId,
      category: "party",
      before: mapParty(existing, beforeRoles),
      after: updated,
      correlationId,
    });
    return updated;
  });
}

export function assertPartyPayload(kind: unknown): void {
  if (kind !== "person" && kind !== "organization") {
    throw badRequest("kind must be person or organization");
  }
}

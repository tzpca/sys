import type { DbAdapter } from "../../db/adapter.js";
import { entityFilterSql, visibleEntityIds } from "../../scope.js";
import { permittedActions, requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

export async function searchRecords(db: DbAdapter, actor: AuthUser, q: string) {
  requireCapability(actor.role, "view");
  const query = q.trim().toLowerCase();
  const like = `%${query}%`;
  const assetFilter = entityFilterSql(actor, "holding_entity_id");
  const assets = query
    ? await db.all<Record<string, unknown>>(
        `SELECT id, name, address FROM assets
         WHERE ${assetFilter.sql} AND (LOWER(name) LIKE ? OR LOWER(COALESCE(address, '')) LIKE ?)
         ORDER BY name LIMIT 20`,
        [...assetFilter.params, like, like],
      )
    : [];
  const spaceFilter = entityFilterSql(actor, "a.holding_entity_id");
  const spaces = query
    ? await db.all<Record<string, unknown>>(
        `SELECT s.id, s.code, s.name, s.space_type FROM spaces s
         JOIN assets a ON a.id = s.asset_id
         WHERE ${spaceFilter.sql} AND (
           LOWER(s.code) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(s.space_type) LIKE ?
         ) ORDER BY s.code LIMIT 20`,
        [...spaceFilter.params, like, like, like],
      )
    : [];
  const roleFilter = entityFilterSql(actor, "r.holding_entity_id");
  const parties = query
    ? await db.all<Record<string, unknown>>(
        `SELECT DISTINCT p.id, p.display_name, p.email FROM parties p
         LEFT JOIN party_roles r ON r.party_id = p.id AND ${roleFilter.sql}
         WHERE LOWER(p.display_name) LIKE ? OR LOWER(COALESCE(p.email, '')) LIKE ?
           OR LOWER(COALESCE(r.role, '')) LIKE ?
         ORDER BY p.display_name LIMIT 20`,
        [...roleFilter.params, like, like, like],
      )
    : [];
  const visible = visibleEntityIds(actor);
  const scopedParties = [];
  for (const party of parties) {
    if (visible === null) {
      scopedParties.push(party);
      continue;
    }
    if (visible.length === 0) {
      continue;
    }
    const placeholders = visible.map(() => "?").join(", ");
    const hit = await db.get(
      `SELECT id FROM party_roles WHERE party_id = ? AND holding_entity_id IN (${placeholders})
       UNION
       SELECT ap.party_id FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
       WHERE ap.party_id = ? AND a.holding_entity_id IN (${placeholders})`,
      [party.id, ...visible, party.id, ...visible],
    );
    if (hit) {
      scopedParties.push(party);
    }
  }
  const agreementFilter = entityFilterSql(actor, "holding_entity_id");
  const agreements = query
    ? await db.all<Record<string, unknown>>(
        `SELECT id, code, status FROM agreements
         WHERE ${agreementFilter.sql} AND (LOWER(code) LIKE ? OR LOWER(status) LIKE ?)
         ORDER BY code LIMIT 20`,
        [...agreementFilter.params, like, like],
      )
    : [];
  return {
    query: q,
    assets: assets.map((row) => ({ id: row.id, name: row.name, address: row.address, href: `/assets/${row.id}` })),
    spaces: spaces.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      spaceType: row.space_type,
      href: `/spaces/${row.id}`,
    })),
    parties: scopedParties.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      email: row.email,
      href: `/parties/${row.id}`,
    })),
    agreements: agreements.map((row) => ({
      id: row.id,
      code: row.code,
      status: row.status,
      href: `/agreements/${row.id}`,
    })),
    actions: permittedActions(actor.role),
  };
}

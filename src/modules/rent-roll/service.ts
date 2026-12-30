import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { pageResult, type PageQuery } from "../../http.js";
import { entityFilterSql } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { spaceIsOccupied } from "../agreements/occupancy.js";

export interface RentRollFilters {
  entityId?: string;
  assetId?: string;
  spaceType?: string;
  occupancy?: string;
}

export async function deriveRentRoll(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: RentRollFilters,
) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "a.holding_entity_id");
  const clauses = [filter.sql, "s.status = 'active'"];
  const params: Array<string | number> = [...filter.params];
  if (filters.entityId) {
    clauses.push("a.holding_entity_id = ?");
    params.push(filters.entityId);
  }
  if (filters.assetId) {
    clauses.push("s.asset_id = ?");
    params.push(filters.assetId);
  }
  if (filters.spaceType) {
    clauses.push("s.space_type = ?");
    params.push(filters.spaceType);
  }
  const spaces = await db.all<Record<string, unknown>>(
    `SELECT s.*, a.name AS asset_name, a.holding_entity_id, e.legal_name AS entity_name, a.currency AS asset_currency
     FROM spaces s
     JOIN assets a ON a.id = s.asset_id
     JOIN holding_entities e ON e.id = a.holding_entity_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY e.legal_name, a.name, s.code`,
    params,
  );
  const rows = [];
  for (const space of spaces) {
    const occupied = await spaceIsOccupied(db, String(space.id));
    const occupancy = occupied ? "occupied" : "vacant";
    if (filters.occupancy && filters.occupancy !== "all" && filters.occupancy !== occupancy) {
      continue;
    }
    const agreement = await db.get<Record<string, unknown>>(
      `SELECT ag.id, ag.code, ag.start_date, ag.end_date, ag.current_version_number
       FROM agreement_spaces x JOIN agreements ag ON ag.id = x.agreement_id
       WHERE x.space_id = ? AND ag.status = 'active' LIMIT 1`,
      [space.id],
    );
    let version: Record<string, unknown> | undefined;
    let parties: Array<{ id: string; displayName: string; role: string }> = [];
    if (agreement) {
      version = await db.get<Record<string, unknown>>(
        "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
        [agreement.id, agreement.current_version_number],
      );
      const partyRows = await db.all<Record<string, unknown>>(
        `SELECT p.id, p.display_name, ap.role FROM agreement_parties ap
         JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
        [agreement.id],
      );
      parties = partyRows.map((party) => ({
        id: String(party.id),
        displayName: String(party.display_name),
        role: String(party.role),
      }));
    }
    rows.push({
      spaceId: space.id,
      spaceCode: space.code,
      spaceName: space.name,
      spaceType: space.space_type,
      areaSqFt: space.area_sq_ft === null ? null : Number(space.area_sq_ft),
      assetId: space.asset_id,
      assetName: space.asset_name,
      holdingEntityId: space.holding_entity_id,
      holdingEntityName: space.entity_name,
      occupancy,
      agreementId: agreement?.id ?? null,
      agreementCode: agreement?.code ?? null,
      startDate: agreement?.start_date ?? null,
      endDate: agreement?.end_date ?? null,
      parties,
      baseRentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? version.currency : space.asset_currency,
      depositCents: version ? Number(version.deposit_cents) : null,
      escalationType: version ? version.escalation_type : null,
      escalationValue: version ? parseJsonColumn(version.escalation_value_json) : null,
    });
  }
  return pageResult(rows.slice(page.offset, page.offset + page.limit), rows.length, page);
}

export async function deriveOverview(db: DbAdapter, actor: AuthUser) {
  requireCapability(actor.role, "view");
  const spaceFilter = entityFilterSql(actor, "a.holding_entity_id");
  const spaces = await db.all<{ id: string }>(
    `SELECT s.id FROM spaces s JOIN assets a ON a.id = s.asset_id
     WHERE s.status = 'active' AND ${spaceFilter.sql}`,
    spaceFilter.params,
  );
  let occupied = 0;
  for (const space of spaces) {
    if (await spaceIsOccupied(db, space.id)) {
      occupied += 1;
    }
  }
  const totalSpaces = spaces.length;
  const vacant = totalSpaces - occupied;
  const assetsFilter = entityFilterSql(actor, "holding_entity_id");
  const assetCount = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM assets WHERE ${assetsFilter.sql}`,
    assetsFilter.params,
  );
  const agreementFilter = entityFilterSql(actor, "holding_entity_id");
  const activeAgreements = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM agreements WHERE status = 'active' AND ${agreementFilter.sql}`,
    agreementFilter.params,
  );
  const occupancyPercent = totalSpaces === 0 ? 0 : Math.round((occupied / totalSpaces) * 100);
  const horizon = new Date();
  horizon.setDate(horizon.getDate() + 90);
  const horizonIso = horizon.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = await db.all<Record<string, unknown>>(
    `SELECT ag.id, ag.code, ag.end_date, ag.holding_entity_id, v.escalation_type, v.change_type
     FROM agreements ag
     JOIN agreement_versions v ON v.agreement_id = ag.id AND v.version_number = ag.current_version_number
     WHERE ag.status = 'active' AND ${agreementFilter.sql}
       AND ag.end_date IS NOT NULL AND ag.end_date >= ? AND ag.end_date <= ?
     ORDER BY ag.end_date`,
    [...agreementFilter.params, today, horizonIso],
  );
  return {
    totalAssets: Number(assetCount?.n ?? 0),
    totalSpaces,
    occupiedSpaces: occupied,
    vacantSpaces: vacant,
    occupancyPercent,
    activeAgreements: Number(activeAgreements?.n ?? 0),
    upcoming: upcoming.map((row) => ({
      agreementId: row.id,
      code: row.code,
      endDate: row.end_date,
      holdingEntityId: row.holding_entity_id,
      escalationType: row.escalation_type,
      kind: row.escalation_type && row.escalation_type !== "none" ? "escalation" : "expiration",
    })),
  };
}

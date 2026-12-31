import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { pageResult, type PageQuery } from "../../http.js";
import { entityFilterSql } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { occupancyStatus } from "../atlas/occupancy-lineage.js";
import { displayOccupancy, occupancyMatchesFilter, rollupAreaSqFt } from "../atlas/rollups.js";
import { inHalfOpen, utcToday } from "../atlas/dates.js";

export interface RentRollFilters {
  entityId?: string;
  assetId?: string;
  spaceType?: string;
  occupancy?: string;
  portfolioId?: string;
  partyId?: string;
  asOf?: string;
}

export async function deriveRentRoll(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: RentRollFilters,
) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "a.holding_entity_id");
  const asOfLayout = filters.asOf && /^\d{4}-\d{2}-\d{2}$/.test(filters.asOf) ? filters.asOf : utcToday();
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.entityId) {
    clauses.push("a.holding_entity_id = ?");
    params.push(filters.entityId);
  }
  if (filters.portfolioId) {
    clauses.push("e.portfolio_id = ?");
    params.push(filters.portfolioId);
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
    if (!inHalfOpen(String(space.effective_from), (space.effective_to as string | null) ?? null, asOfLayout)) {
      continue;
    }
    const display = await displayOccupancy(db, String(space.id), asOfLayout);
    const occupancy = display.occupancy === "notice" ? "occupied" : display.occupancy;
    if (filters.occupancy && filters.occupancy !== "all" && !occupancyMatchesFilter(display.occupancy, filters.occupancy) && filters.occupancy !== occupancy) {
      continue;
    }
    const agreement = await db.get<Record<string, unknown>>(
      `SELECT ag.id, ag.code, ag.start_date, ag.end_date, ag.current_version_number
       FROM agreement_spaces x JOIN agreements ag ON ag.id = x.agreement_id
       WHERE x.space_id = ? AND ag.status = 'active' AND ag.start_date <= ? AND (ag.end_date IS NULL OR ag.end_date >= ?)
       LIMIT 1`,
      [space.id, asOfLayout, asOfLayout],
    );
    if (filters.partyId) {
      const partyHit = agreement
        ? await db.get("SELECT party_id FROM agreement_parties WHERE agreement_id = ? AND party_id = ?", [
            agreement.id,
            filters.partyId,
          ])
        : undefined;
      if (!partyHit) {
        continue;
      }
    }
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
      parties = partyRows
        .filter((party) => party.role === "occupant" || party.role === "co_tenant")
        .map((party) => ({
          id: String(party.id),
          displayName: String(party.display_name),
          role: String(party.role),
        }));
    }
    if (parties.length === 0) {
      parties = display.tenantParties.map((party) => ({ id: party.id, displayName: party.displayName, role: "occupant" }));
    }
    rows.push({
      spaceId: space.id,
      spaceCode: space.code,
      spaceName: space.name,
      spaceType: space.space_type,
      areaSqFt: await rollupAreaSqFt(db, String(space.id), asOfLayout),
      assetId: space.asset_id,
      assetName: space.asset_name,
      holdingEntityId: space.holding_entity_id,
      holdingEntityName: space.entity_name,
      occupancy: display.occupancy,
      occupiedDescendants: display.occupiedDescendants,
      totalDescendants: display.totalDescendants,
      tenantSummary: display.tenantSummary,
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
      ...(await rentRollMoney(db, agreement ? String(agreement.id) : null, filters.asOf)),
    });
  }
  return pageResult(rows.slice(page.offset, page.offset + page.limit), rows.length, page);
}

async function rentRollMoney(db: DbAdapter, agreementId: string | null, asOf?: string) {
  if (!agreementId) {
    return { chargedCents: 0, paidCents: 0, outstandingCents: 0, overdueCents: 0, depositHeldCents: 0 };
  }
  try {
    const { agreementReceivable } = await import("../ledger/statements.js");
    const asOfDate = asOf ?? new Date().toISOString().slice(0, 10);
    const rec = await agreementReceivable(db, agreementId, asOfDate);
    return {
      chargedCents: rec.chargedCents,
      paidCents: rec.paidCents,
      outstandingCents: rec.outstandingCents,
      overdueCents: rec.overdueCents,
      depositHeldCents: rec.depositHeldCents,
    };
  } catch {
    return { chargedCents: 0, paidCents: 0, outstandingCents: 0, overdueCents: 0, depositHeldCents: 0 };
  }
}

export async function deriveOverview(db: DbAdapter, actor: AuthUser) {
  requireCapability(actor.role, "view");
  const spaceFilter = entityFilterSql(actor, "a.holding_entity_id");
  const today = utcToday();
  const spaceRows = await db.all<{ id: string; effective_from: string; effective_to: string | null }>(
    `SELECT s.id, s.effective_from, s.effective_to FROM spaces s JOIN assets a ON a.id = s.asset_id
     WHERE ${spaceFilter.sql}`,
    spaceFilter.params,
  );
  const spaces = spaceRows.filter((space) => inHalfOpen(space.effective_from, space.effective_to, today));
  let occupied = 0;
  for (const space of spaces) {
    if ((await occupancyStatus(db, space.id, today)) !== "vacant") {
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
    financials: await overviewMoney(db, actor),
    phase4: await overviewPhase4(db, actor),
  };
}

async function overviewPhase4(db: DbAdapter, actor: AuthUser) {
  try {
    const { listTriage } = await import("../vault/triage.js");
    const { listWorkOrders } = await import("../operations/work-orders.js");
    const { listAlerts } = await import("../operations/alerts.js");
    const { listCriticalDates } = await import("../operations/critical-dates.js");
    const waiting = actor.role === "viewer" ? 0 : (await listTriage(db, actor, { limit: 1, offset: 0 }, { reviewState: "awaiting_review" })).total;
    const overdue = (await listWorkOrders(db, actor, { limit: 1, offset: 0 }, { overdue: "true" })).total;
    const alerts = await listAlerts(db, actor);
    const coiAlerts = alerts.items.filter((item) => item.sourceType === "coi_expiry" || item.sourceType === "coi");
    const dates = await listCriticalDates(db, actor, { limit: 1, offset: 0 });
    return {
      filesWaitingForReview: waiting,
      filesWaitingLabel: waiting === 1 ? "1 uploaded file waiting for your review" : `${waiting} uploaded files waiting for your review`,
      overdueWorkOrders: overdue,
      overdueWorkOrdersLabel: overdue === 1 ? "1 overdue work order" : `${overdue} overdue work orders`,
      expiringOrExpiredCois: coiAlerts.length,
      expiringOrExpiredCoisLabel: coiAlerts.length === 1 ? "1 insurance certificate needs attention" : `${coiAlerts.length} insurance certificates need attention`,
      upcomingCriticalDates: dates.total,
      upcomingCriticalDatesLabel: dates.total === 1 ? "1 upcoming critical date" : `${dates.total} upcoming critical dates`,
    };
  } catch {
    return {
      filesWaitingForReview: 0,
      filesWaitingLabel: "0 uploaded files waiting for your review",
      overdueWorkOrders: 0,
      overdueWorkOrdersLabel: "0 overdue work orders",
      expiringOrExpiredCois: 0,
      expiringOrExpiredCoisLabel: "0 insurance certificates need attention",
      upcomingCriticalDates: 0,
      upcomingCriticalDatesLabel: "0 upcoming critical dates",
    };
  }
}

async function overviewMoney(db: DbAdapter, actor: AuthUser) {
  try {
    const { overviewFinancials } = await import("../ledger/reports.js");
    return overviewFinancials(db, actor);
  } catch {
    return { totalsByCurrency: {} };
  }
}

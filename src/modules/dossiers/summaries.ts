import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { notFound } from "../../errors.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assetEntityId } from "../assets/service.js";
import { utcToday } from "../atlas/dates.js";
import { agreementLinksForSpace, descendantIds, effectiveCoveredSpaces } from "../atlas/lineage.js";
import { assetAreaSqFt, assetDisplayOccupancy, displayOccupancy, rollupAreaSqFt } from "../atlas/rollups.js";
import { agreementReceivable } from "../ledger/statements.js";
import { hasLedgerCapability } from "../ledger/rbac.js";
import { getParty } from "../parties/service.js";
import { addCents, isMonetaryError, subCents } from "../../money.js";

const TENANT_ROLES = new Set(["occupant", "co_tenant"]);

function moneyBucket() {
  return { chargesCents: 0, collectionsCents: 0, outstandingCents: 0, expensesCents: 0, incomeCents: 0, noiCents: 0 };
}

async function agreementMoney(db: DbAdapter, agreementId: string, asOf: string) {
  try {
    return await agreementReceivable(db, agreementId, asOf);
  } catch (error) {
    if (isMonetaryError(error)) throw error;
    return { chargedCents: 0, paidCents: 0, outstandingCents: 0, overdueCents: 0, depositHeldCents: 0 };
  }
}

function coversAsOf(start: string, end: string | null, asOf: string): boolean {
  return start <= asOf && (end == null || asOf <= end);
}

function isCurrentAgreement(agreement: Record<string, unknown>, asOf: string): boolean {
  const status = String(agreement.status);
  if (status === "terminated" || status === "ended") return false;
  const end = (agreement.end_date as string | null) ?? null;
  if (end && end < asOf) return false;
  return status === "active" || status === "draft";
}

function isInForce(agreement: Record<string, unknown>, asOf: string): boolean {
  return String(agreement.status) === "active" && coversAsOf(String(agreement.start_date), (agreement.end_date as string | null) ?? null, asOf);
}

function tenantFromParties(parties: Array<{ id?: string; display_name: string; role: string }>) {
  return parties.find((party) => TENANT_ROLES.has(party.role)) ?? null;
}

function addMoney(
  financials: Record<string, ReturnType<typeof moneyBucket>>,
  currency: string,
  rec: { chargedCents: number; paidCents: number; outstandingCents: number },
) {
  financials[currency] ??= moneyBucket();
  financials[currency].chargesCents = addCents(financials[currency].chargesCents, rec.chargedCents);
  financials[currency].collectionsCents = addCents(financials[currency].collectionsCents, rec.paidCents);
  financials[currency].outstandingCents = addCents(financials[currency].outstandingCents, rec.outstandingCents);
}

function finishFinancials(financials: Record<string, ReturnType<typeof moneyBucket>>) {
  for (const bucket of Object.values(financials)) {
    bucket.incomeCents = bucket.chargesCents;
    bucket.noiCents = subCents(bucket.incomeCents, bucket.expensesCents);
  }
}

export async function assetSummary(db: DbAdapter, actor: AuthUser, assetId: string) {
  requireCapability(actor.role, "view");
  const entityId = await assetEntityId(db, assetId);
  assertEntityVisible(actor, entityId);
  const asset = await db.get<Record<string, unknown>>("SELECT * FROM assets WHERE id = ?", [assetId]);
  if (!asset) throw notFound();
  const entity = await db.get<{ legal_name: string }>("SELECT legal_name FROM holding_entities WHERE id = ?", [entityId]);
  const asOf = utcToday();
  const spaces = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE asset_id = ? AND status != 'retired'",
    [assetId],
  );
  const assetOccupancy = await assetDisplayOccupancy(db, assetId, asOf);
  const occupancy = assetOccupancy.occupancy;
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT DISTINCT a.* FROM agreements a
     JOIN agreement_spaces x ON x.agreement_id = a.id
     JOIN spaces s ON s.id = x.space_id
     WHERE s.asset_id = ?`,
    [assetId],
  );
  const continued = await db.all<Record<string, unknown>>(
    `SELECT DISTINCT a.* FROM agreements a
     JOIN space_lineage_continuity c ON c.agreement_id = a.id
     JOIN space_operations o ON o.id = c.operation_id
     JOIN spaces s ON s.id = c.successor_space_id
     JOIN assets ast ON ast.id = s.asset_id
     WHERE s.asset_id = ?
       AND o.occupancy_resolution = 'continue'
       AND o.effective_date <= ?
       AND a.holding_entity_id = ast.holding_entity_id
       AND o.holding_entity_id = ast.holding_entity_id`,
    [assetId, asOf],
  );
  const agreementById = new Map<string, Record<string, unknown>>();
  for (const agreement of [...agreements, ...continued]) {
    agreementById.set(String(agreement.id), agreement);
  }
  const current = [];
  const historical = [];
  const financials: Record<string, ReturnType<typeof moneyBucket>> = {};
  const monthlyRent: Record<string, number> = {};
  const tenants = new Map<string, { id: string; displayName: string }>();
  const seen = new Set<string>();
  const directIds = new Set(agreements.map((agreement) => String(agreement.id)));
  for (const agreement of agreementById.values()) {
    if (seen.has(String(agreement.id))) continue;
    if (!directIds.has(String(agreement.id)) && String(agreement.status) === "draft") continue;
    seen.add(String(agreement.id));
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const parties = await db.all<{ id: string; display_name: string; role: string }>(
      `SELECT p.id, p.display_name, ap.role FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
      [agreement.id],
    );
    const recorded = await db.all<{ id: string; code: string; name: string }>(
      `SELECT s.id, s.code, s.name FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id WHERE x.agreement_id = ?`,
      [agreement.id],
    );
    const covered = isCurrentAgreement(agreement, asOf)
      ? await effectiveCoveredSpaces(db, String(agreement.id), asOf)
      : recorded;
    const tenant = tenantFromParties(parties);
    const row = {
      id: agreement.id,
      code: agreement.code,
      status: agreement.status,
      startDate: agreement.start_date,
      endDate: agreement.end_date,
      tenant: tenant?.display_name ?? null,
      spaces: covered,
      rentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? String(version.currency) : String(asset.currency),
    };
    if (isCurrentAgreement(agreement, asOf)) current.push(row);
    else historical.push(row);
    if (isInForce(agreement, asOf)) {
      for (const party of parties) {
        if (TENANT_ROLES.has(party.role)) tenants.set(party.id, { id: party.id, displayName: party.display_name });
      }
      monthlyRent[row.currency] = addCents(monthlyRent[row.currency] ?? 0, row.rentCents ?? 0);
    }
    if (hasLedgerCapability(actor.role, "ledger_view")) {
      addMoney(financials, row.currency, await agreementMoney(db, String(agreement.id), asOf));
    }
  }
  if (hasLedgerCapability(actor.role, "ledger_view")) {
    const expenses = await db.all<Record<string, unknown>>("SELECT * FROM expenses WHERE asset_id = ?", [assetId]);
    for (const expense of expenses) {
      const currency = String(expense.currency ?? asset.currency);
      financials[currency] ??= moneyBucket();
      financials[currency].expensesCents = addCents(financials[currency].expensesCents, Number(expense.amount_cents));
    }
    finishFinancials(financials);
  }
  return {
    holdingEntityId: entityId,
    holdingEntityName: entity?.legal_name ?? null,
    address: asset.address,
    totalAreaSqFt: await assetAreaSqFt(db, assetId, asOf),
    occupancy,
    occupancySummary: assetOccupancy.tenantSummary ?? `${assetOccupancy.occupiedDescendants} of ${assetOccupancy.totalDescendants} spaces occupied`,
    spaceCount: spaces.length,
    tenants: [...tenants.values()],
    monthlyRentByCurrency: monthlyRent,
    outstandingByCurrency: Object.fromEntries(Object.entries(financials).map(([currency, bucket]) => [currency, bucket.outstandingCents])),
    agreements: { current, historical },
    financials,
  };
}

export async function spaceSummary(db: DbAdapter, actor: AuthUser, spaceId: string) {
  requireCapability(actor.role, "view");
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  if (!space) throw notFound();
  const entityId = await assetEntityId(db, String(space.asset_id));
  assertEntityVisible(actor, entityId);
  const asOf = utcToday();
  const asset = await db.get<{ name: string; currency: string }>("SELECT name, currency FROM assets WHERE id = ?", [space.asset_id]);
  const path = [];
  let cursor = space.parent_space_id as string | null;
  while (cursor) {
    const parent = await db.get<Record<string, unknown>>("SELECT id, code, name, parent_space_id FROM spaces WHERE id = ?", [cursor]);
    if (!parent) break;
    path.unshift({ id: parent.id, code: parent.code, name: parent.name });
    cursor = (parent.parent_space_id as string | null) ?? null;
  }
  const descendants = await descendantIds(db, spaceId);
  const relatedIds = [spaceId, ...descendants];
  const placeholders = relatedIds.map(() => "?").join(", ");
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT DISTINCT a.*, x.space_id AS covered_space_id FROM agreements a
     JOIN agreement_spaces x ON x.agreement_id = a.id
     WHERE x.space_id IN (${placeholders})`,
    relatedIds,
  );
  const collected = new Map<string, { agreement: Record<string, unknown>; coveredSpaceId: string; continuedOnly: boolean }>();
  for (const agreement of agreements) {
    const key = String(agreement.id);
    const coveredSpaceId = String(agreement.covered_space_id);
    const existing = collected.get(key);
    if (!existing) {
      collected.set(key, { agreement, coveredSpaceId, continuedOnly: false });
    } else if (coveredSpaceId === spaceId) {
      existing.coveredSpaceId = spaceId;
    } else if (existing.coveredSpaceId !== spaceId) {
      const currentCovered = await db.get<{ code: string }>("SELECT code FROM spaces WHERE id = ?", [existing.coveredSpaceId]);
      const nextCovered = await db.get<{ code: string }>("SELECT code FROM spaces WHERE id = ?", [coveredSpaceId]);
      if (
        String(nextCovered?.code ?? "").localeCompare(String(currentCovered?.code ?? "")) < 0 ||
        (nextCovered?.code === currentCovered?.code && coveredSpaceId.localeCompare(existing.coveredSpaceId) < 0)
      ) {
        existing.coveredSpaceId = coveredSpaceId;
      }
    }
  }
  for (const relatedId of relatedIds) {
    for (const link of await agreementLinksForSpace(db, relatedId, asOf)) {
      if (link.source !== "continued") continue;
      const agreement = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [link.agreementId]);
      if (!agreement || String(agreement.status) === "draft") continue;
      const existing = collected.get(link.agreementId);
      if (!existing) {
        collected.set(link.agreementId, { agreement, coveredSpaceId: relatedId, continuedOnly: true });
      } else if (existing.continuedOnly) {
        if (relatedId === spaceId) {
          existing.coveredSpaceId = spaceId;
        } else if (existing.coveredSpaceId !== spaceId) {
          const currentCovered = await db.get<{ code: string }>("SELECT code FROM spaces WHERE id = ?", [existing.coveredSpaceId]);
          const nextCovered = await db.get<{ code: string }>("SELECT code FROM spaces WHERE id = ?", [relatedId]);
          if (
            String(nextCovered?.code ?? "").localeCompare(String(currentCovered?.code ?? "")) < 0 ||
            (nextCovered?.code === currentCovered?.code && relatedId.localeCompare(existing.coveredSpaceId) < 0)
          ) {
            existing.coveredSpaceId = relatedId;
          }
        }
      }
    }
  }
  const current = [];
  const historical = [];
  const financials: Record<string, ReturnType<typeof moneyBucket>> = {};
  for (const item of collected.values()) {
    const agreement = item.agreement;
    const coveredSpace = await db.get<{ code: string; name: string }>("SELECT code, name FROM spaces WHERE id = ?", [item.coveredSpaceId]);
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const parties = await db.all<{ display_name: string; role: string }>(
      `SELECT p.display_name, ap.role FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
      [agreement.id],
    );
    const tenant = tenantFromParties(parties);
    const row = {
      id: agreement.id,
      code: agreement.code,
      status: agreement.status,
      startDate: agreement.start_date,
      endDate: agreement.end_date,
      tenant: tenant?.display_name ?? null,
      rentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? String(version.currency) : String(asset?.currency ?? ""),
      inSpace: item.coveredSpaceId === spaceId ? null : `${coveredSpace?.code ?? ""} ${coveredSpace?.name ?? ""}`.trim(),
    };
    if (item.continuedOnly) {
      if (isCurrentAgreement(agreement, asOf) && String(agreement.status) !== "draft") current.push(row);
      else historical.push(row);
    } else if (isCurrentAgreement(agreement, asOf)) current.push(row);
    else historical.push(row);
    if (hasLedgerCapability(actor.role, "ledger_view")) {
      addMoney(financials, row.currency || String(asset?.currency ?? "CAD"), await agreementMoney(db, String(agreement.id), asOf));
    }
  }
  if (hasLedgerCapability(actor.role, "ledger_view")) {
    const expenses = await db.all<Record<string, unknown>>(
      `SELECT * FROM expenses WHERE space_id IN (${placeholders})`,
      relatedIds,
    );
    for (const expense of expenses) {
      const currency = String(expense.currency ?? asset?.currency ?? "CAD");
      financials[currency] ??= moneyBucket();
      financials[currency].expensesCents = addCents(financials[currency].expensesCents, Number(expense.amount_cents));
    }
    finishFinancials(financials);
  }
  const occupancy = await displayOccupancy(db, spaceId, asOf);
  const inForce = current.find((row) => row.status === "active" && coversAsOf(String(row.startDate), (row.endDate as string | null) ?? null, asOf));
  return {
    assetId: space.asset_id,
    assetName: asset?.name ?? null,
    parentPath: path,
    spaceType: space.space_type,
    totalAreaSqFt: await rollupAreaSqFt(db, spaceId, asOf),
    occupancy: occupancy.occupancy,
    occupancySummary: occupancy.tenantSummary,
    tenants: occupancy.tenantNames,
    currentAgreement: inForce ?? current[0] ?? null,
    agreements: { current, historical },
    financials,
    relatedSpaceIds: relatedIds,
    includesDescendants: descendants.length > 0,
  };
}

export async function partySummary(db: DbAdapter, actor: AuthUser, partyId: string) {
  requireCapability(actor.role, "view");
  await getParty(db, actor, partyId);
  const party = await db.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [partyId]);
  if (!party) throw notFound();
  const asOf = utcToday();
  const agreementFilter = entityFilterSql(actor, "a.holding_entity_id");
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT a.*, ap.role FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
     WHERE ap.party_id = ? AND ${agreementFilter.sql}`,
    [partyId, ...agreementFilter.params],
  );
  const current = [];
  const historical = [];
  const spaces: Array<{ id: string; code: string; name: string }> = [];
  const balances: Record<string, number> = {};
  for (const agreement of agreements) {
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const recorded = await db.all<{ id: string; code: string; name: string }>(
      `SELECT s.id, s.code, s.name FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id WHERE x.agreement_id = ?`,
      [agreement.id],
    );
    const covered = isCurrentAgreement(agreement, asOf)
      ? await effectiveCoveredSpaces(db, String(agreement.id), asOf)
      : recorded;
    const row = {
      id: agreement.id,
      code: agreement.code,
      status: agreement.status,
      role: agreement.role,
      startDate: agreement.start_date,
      endDate: agreement.end_date,
      spaces: covered,
      rentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? String(version.currency) : "CAD",
    };
    if (isCurrentAgreement(agreement, asOf)) {
      current.push(row);
      if (isInForce(agreement, asOf)) {
        for (const space of covered) {
          if (!spaces.some((item) => item.id === space.id)) spaces.push(space);
        }
      }
      if (hasLedgerCapability(actor.role, "ledger_view")) {
        const rec = await agreementMoney(db, String(agreement.id), asOf);
        balances[row.currency] = addCents(balances[row.currency] ?? 0, rec.outstandingCents);
      }
    } else {
      historical.push(row);
    }
  }
  const roleFilter = entityFilterSql(actor, "holding_entity_id");
  const roles = await db.all<Record<string, unknown>>(
    `SELECT * FROM party_roles WHERE party_id = ? AND (holding_entity_id IS NULL AND ? = 1 OR ${roleFilter.sql})`,
    [partyId, roleFilter.sql === "1=1" ? 1 : 0, ...roleFilter.params],
  );
  const expenseFilter = entityFilterSql(actor, "holding_entity_id");
  const expenses = hasLedgerCapability(actor.role, "ledger_view")
    ? await db.all<Record<string, unknown>>(
        `SELECT * FROM expenses WHERE vendor_party_id = ? AND ${expenseFilter.sql}`,
        [partyId, ...expenseFilter.params],
      )
    : [];
  const workFilter = entityFilterSql(actor, "holding_entity_id");
  const workOrders = await db.all<Record<string, unknown>>(
    `SELECT id, number, title, status FROM work_orders
     WHERE vendor_party_id = ? AND status NOT IN ('completed', 'cancelled') AND ${workFilter.sql}`,
    [partyId, ...workFilter.params],
  );
  return {
    kind: party.kind,
    email: party.email,
    phone: party.phone,
    address: party.address,
    roles: roles.map((role) => ({ id: role.id, role: role.role, holdingEntityId: role.holding_entity_id })),
    currentSpaces: spaces,
    balancesByCurrency: balances,
    agreements: { current, historical },
    expenses: expenses.map((expense) => ({
      id: expense.id,
      expenseDate: expense.expense_date,
      amountCents: Number(expense.amount_cents),
      currency: expense.currency,
    })),
    openWorkOrders: workOrders,
  };
}

export async function agreementSummary(db: DbAdapter, actor: AuthUser, agreementId: string) {
  requireCapability(actor.role, "view");
  const agreement = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
  if (!agreement) throw notFound();
  assertEntityVisible(actor, String(agreement.holding_entity_id));
  const version = await db.get<Record<string, unknown>>(
    "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
    [agreementId, agreement.current_version_number],
  );
  const parties = await db.all<Record<string, unknown>>(
    `SELECT p.id, p.display_name, ap.role FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
    [agreementId],
  );
  const spaces = await db.all<Record<string, unknown>>(
    `SELECT s.id, s.code, s.name, s.asset_id, a.name AS asset_name FROM agreement_spaces x
     JOIN spaces s ON s.id = x.space_id JOIN assets a ON a.id = s.asset_id WHERE x.agreement_id = ?`,
    [agreementId],
  );
  const rec = hasLedgerCapability(actor.role, "ledger_view")
    ? await agreementMoney(db, agreementId, utcToday())
    : { outstandingCents: 0, depositHeldCents: 0 };
  return {
    parties: parties.map((party) => ({ id: party.id, displayName: party.display_name, role: party.role })),
    spaces: spaces.map((space) => ({
      id: space.id,
      code: space.code,
      name: space.name,
      assetId: space.asset_id,
      assetName: space.asset_name,
    })),
    startDate: agreement.start_date,
    endDate: agreement.end_date,
    rentCents: version ? Number(version.base_rent_cents) : null,
    currency: version ? String(version.currency) : "CAD",
    escalationType: version?.escalation_type ?? "none",
    escalationValue: parseJsonColumn(version?.escalation_value_json),
    clauses: parseJsonColumn(version?.nnn_cam_clauses_json),
    balanceDueCents: rec.outstandingCents,
    depositHeldCents: rec.depositHeldCents,
  };
}

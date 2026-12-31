import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { notFound } from "../../errors.js";
import { assertEntityVisible } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assetEntityId } from "../assets/service.js";
import { utcToday } from "../atlas/dates.js";
import { descendantIds } from "../atlas/lineage.js";
import { assetAreaSqFt, displayOccupancy, rollupAreaSqFt } from "../atlas/rollups.js";
import { agreementReceivable } from "../ledger/statements.js";
import { hasLedgerCapability } from "../ledger/rbac.js";

function moneyBucket() {
  return { chargesCents: 0, collectionsCents: 0, outstandingCents: 0, expensesCents: 0, incomeCents: 0, noiCents: 0 };
}

async function agreementMoney(db: DbAdapter, agreementId: string, asOf: string) {
  try {
    return await agreementReceivable(db, agreementId, asOf);
  } catch {
    return { chargedCents: 0, paidCents: 0, outstandingCents: 0, overdueCents: 0, depositHeldCents: 0 };
  }
}

async function expensesFor(db: DbAdapter, where: string, params: unknown[]) {
  return db.all<Record<string, unknown>>(`SELECT * FROM expenses WHERE ${where}`, params);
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
  const occupancy = { occupied: 0, vacant: 0, partial: 0 };
  const tenants = new Map<string, { id: string; displayName: string }>();
  for (const space of spaces) {
    const display = await displayOccupancy(db, String(space.id), asOf);
    if (display.occupancy === "vacant") occupancy.vacant += 1;
    else occupancy.occupied += 1;
  }
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT DISTINCT a.* FROM agreements a
     JOIN agreement_spaces x ON x.agreement_id = a.id
     JOIN spaces s ON s.id = x.space_id
     WHERE s.asset_id = ?`,
    [assetId],
  );
  const current = [];
  const historical = [];
  const financials: Record<string, ReturnType<typeof moneyBucket>> = {};
  let monthlyRent: Record<string, number> = {};
  const seen = new Set<string>();
  for (const agreement of agreements) {
    if (seen.has(String(agreement.id))) continue;
    seen.add(String(agreement.id));
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const parties = await db.all<{ id: string; display_name: string; role: string }>(
      `SELECT p.id, p.display_name, ap.role FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
      [agreement.id],
    );
    const covered = await db.all<{ id: string; code: string; name: string }>(
      `SELECT s.id, s.code, s.name FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id WHERE x.agreement_id = ?`,
      [agreement.id],
    );
    const row = {
      id: agreement.id,
      code: agreement.code,
      status: agreement.status,
      startDate: agreement.start_date,
      endDate: agreement.end_date,
      tenant: parties.find((party) => party.role === "occupant")?.display_name ?? parties[0]?.display_name ?? null,
      spaces: covered,
      rentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? String(version.currency) : String(asset.currency),
    };
    const currentish = agreement.status === "active" || agreement.status === "draft" || String(agreement.start_date) > asOf;
    if (currentish && agreement.status !== "terminated") current.push(row);
    else historical.push(row);
    if (agreement.status === "active") {
      for (const party of parties) tenants.set(party.id, { id: party.id, displayName: party.display_name });
      const currency = row.currency;
      monthlyRent[currency] = (monthlyRent[currency] ?? 0) + (row.rentCents ?? 0);
      if (hasLedgerCapability(actor.role, "ledger_view")) {
        const rec = await agreementMoney(db, String(agreement.id), asOf);
        financials[currency] ??= moneyBucket();
        financials[currency].chargesCents += rec.chargedCents;
        financials[currency].collectionsCents += rec.paidCents;
        financials[currency].outstandingCents += rec.outstandingCents;
      }
    }
  }
  if (hasLedgerCapability(actor.role, "ledger_view")) {
    const expenses = await expensesFor(db, "asset_id = ?", [assetId]);
    for (const expense of expenses) {
      const currency = String(expense.currency ?? asset.currency);
      financials[currency] ??= moneyBucket();
      financials[currency].expensesCents += Number(expense.amount_cents);
    }
    for (const bucket of Object.values(financials)) {
      bucket.incomeCents = bucket.chargesCents;
      bucket.noiCents = bucket.incomeCents - bucket.expensesCents;
    }
  }
  const display = spaces[0] ? await displayOccupancy(db, String(spaces.find((space) => !space.parent_space_id)?.id ?? spaces[0].id), asOf) : null;
  return {
    holdingEntityId: entityId,
    holdingEntityName: entity?.legal_name ?? null,
    address: asset.address,
    totalAreaSqFt: await assetAreaSqFt(db, assetId, asOf),
    occupancy: occupancy.occupied === 0 ? "vacant" : occupancy.vacant === 0 ? "occupied" : "partially_occupied",
    occupancySummary: `${occupancy.occupied} of ${spaces.length} spaces occupied`,
    spaceCount: spaces.length,
    tenants: [...tenants.values()],
    monthlyRentByCurrency: monthlyRent,
    outstandingByCurrency: Object.fromEntries(Object.entries(financials).map(([currency, bucket]) => [currency, bucket.outstandingCents])),
    agreements: { current, historical },
    financials,
    parentOccupancy: display,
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
  const current = [];
  const historical = [];
  const seen = new Set<string>();
  const financials: Record<string, ReturnType<typeof moneyBucket>> = {};
  for (const agreement of agreements) {
    const key = String(agreement.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const coveredSpace = await db.get<{ code: string; name: string }>("SELECT code, name FROM spaces WHERE id = ?", [agreement.covered_space_id]);
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const parties = await db.all<{ display_name: string; role: string }>(
      `SELECT p.display_name, ap.role FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id WHERE ap.agreement_id = ?`,
      [agreement.id],
    );
    const row = {
      id: agreement.id,
      code: agreement.code,
      status: agreement.status,
      startDate: agreement.start_date,
      endDate: agreement.end_date,
      tenant: parties.find((party) => party.role === "occupant")?.display_name ?? parties[0]?.display_name ?? null,
      rentCents: version ? Number(version.base_rent_cents) : null,
      currency: version ? String(version.currency) : asset?.currency ?? "CAD",
      inSpace: String(agreement.covered_space_id) === spaceId ? null : `${coveredSpace?.code ?? ""} ${coveredSpace?.name ?? ""}`.trim(),
    };
    if (agreement.status === "active" || agreement.status === "draft") current.push(row);
    else historical.push(row);
    if (agreement.status === "active" && hasLedgerCapability(actor.role, "ledger_view")) {
      const rec = await agreementMoney(db, String(agreement.id), asOf);
      const currency = row.currency;
      financials[currency] ??= moneyBucket();
      financials[currency].chargesCents += rec.chargedCents;
      financials[currency].collectionsCents += rec.paidCents;
      financials[currency].outstandingCents += rec.outstandingCents;
    }
  }
  if (hasLedgerCapability(actor.role, "ledger_view")) {
    const expenses = await db.all<Record<string, unknown>>(
      `SELECT * FROM expenses WHERE space_id IN (${placeholders}) OR asset_id = ?`,
      [...relatedIds, space.asset_id],
    );
    const counted = new Set<string>();
    for (const expense of expenses) {
      if (counted.has(String(expense.id))) continue;
      if (expense.space_id && !relatedIds.includes(String(expense.space_id))) continue;
      counted.add(String(expense.id));
      const currency = String(expense.currency ?? asset?.currency ?? "CAD");
      financials[currency] ??= moneyBucket();
      financials[currency].expensesCents += Number(expense.amount_cents);
    }
  }
  const occupancy = await displayOccupancy(db, spaceId, asOf);
  return {
    assetId: space.asset_id,
    assetName: asset?.name ?? null,
    parentPath: path,
    spaceType: space.space_type,
    totalAreaSqFt: await rollupAreaSqFt(db, spaceId, asOf),
    occupancy: occupancy.occupancy,
    occupancySummary: occupancy.tenantSummary,
    tenants: occupancy.tenantNames,
    currentAgreement: current[0] ?? null,
    agreements: { current, historical },
    financials,
    includesDescendants: descendants.length > 0,
  };
}

export async function partySummary(db: DbAdapter, actor: AuthUser, partyId: string) {
  requireCapability(actor.role, "view");
  const party = await db.get<Record<string, unknown>>("SELECT * FROM parties WHERE id = ?", [partyId]);
  if (!party) throw notFound();
  const asOf = utcToday();
  const agreements = await db.all<Record<string, unknown>>(
    `SELECT a.*, ap.role FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id WHERE ap.party_id = ?`,
    [partyId],
  );
  const visible = [];
  for (const agreement of agreements) {
    try {
      assertEntityVisible(actor, String(agreement.holding_entity_id));
      visible.push(agreement);
    } catch {
      // scoped out
    }
  }
  const current = [];
  const historical = [];
  const spaces = [];
  const balances: Record<string, number> = {};
  for (const agreement of visible) {
    const version = await db.get<Record<string, unknown>>(
      "SELECT * FROM agreement_versions WHERE agreement_id = ? AND version_number = ?",
      [agreement.id, agreement.current_version_number],
    );
    const covered = await db.all<{ id: string; code: string; name: string }>(
      `SELECT s.id, s.code, s.name FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id WHERE x.agreement_id = ?`,
      [agreement.id],
    );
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
    if (agreement.status === "active") {
      current.push(row);
      spaces.push(...covered);
      if (hasLedgerCapability(actor.role, "ledger_view")) {
        const rec = await agreementMoney(db, String(agreement.id), asOf);
        balances[row.currency] = (balances[row.currency] ?? 0) + rec.outstandingCents;
      }
    } else {
      historical.push(row);
    }
  }
  const roles = await db.all<Record<string, unknown>>("SELECT * FROM party_roles WHERE party_id = ?", [partyId]);
  const expenses = hasLedgerCapability(actor.role, "ledger_view")
    ? await db.all<Record<string, unknown>>("SELECT * FROM expenses WHERE vendor_party_id = ?", [partyId])
    : [];
  const workOrders = await db.all<Record<string, unknown>>(
    "SELECT id, number, title, status FROM work_orders WHERE vendor_party_id = ? AND status NOT IN ('completed', 'cancelled')",
    [partyId],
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

import type { DbAdapter } from "../../db/adapter.js";
import { descendantIds } from "./lineage.js";
import { agreementsOnSpace, occupancyStatus } from "./occupancy-lineage.js";
import { inHalfOpen, utcToday } from "./dates.js";

export interface DisplayOccupancy {
  occupancy: "occupied" | "partially_occupied" | "vacant" | "notice";
  directTenant: string | null;
  occupiedDescendants: number;
  totalDescendants: number;
  tenantSummary: string | null;
  tenantNames: string[];
  tenantParties: Array<{ id: string; displayName: string }>;
}

async function tenantPartiesForSpace(
  db: DbAdapter,
  spaceId: string,
  asOf: string,
): Promise<Array<{ id: string; displayName: string }>> {
  const rows = await db.all<{ id: string; display_name: string }>(
    `SELECT DISTINCT p.id, p.display_name FROM agreement_spaces x
     JOIN agreements a ON a.id = x.agreement_id
     JOIN agreement_parties ap ON ap.agreement_id = a.id
     JOIN parties p ON p.id = ap.party_id
     WHERE x.space_id = ? AND a.status = 'active' AND a.start_date <= ? AND (a.end_date IS NULL OR a.end_date >= ?)
       AND ap.role IN ('occupant', 'co_tenant')`,
    [spaceId, asOf, asOf],
  );
  return rows.map((row) => ({ id: row.id, displayName: row.display_name }));
}

async function tenantNamesForSpace(db: DbAdapter, spaceId: string, asOf: string): Promise<string[]> {
  return (await tenantPartiesForSpace(db, spaceId, asOf)).map((party) => party.displayName);
}

function tenantSummaryText(occupied: number, total: number, names: string[], leasedParent: boolean): string | null {
  const nameText = names.length > 1 ? `${names.length} tenants` : names[0] ?? null;
  if (total > 0 && !leasedParent) {
    return nameText ? `${occupied} of ${total} spaces occupied · ${nameText}` : `${occupied} of ${total} spaces occupied`;
  }
  if (total > 0 && leasedParent) {
    return nameText ? `${occupied} of ${total} spaces occupied · ${nameText}` : `${occupied} of ${total} spaces occupied`;
  }
  return names.length > 1 ? `${names.length} tenants` : names[0] ?? null;
}

async function activeChildren(db: DbAdapter, spaceId: string, asOf: string) {
  const rows = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE parent_space_id = ?",
    [spaceId],
  );
  return rows.filter(
    (row) =>
      row.status !== "retired" &&
      inHalfOpen(String(row.effective_from), (row.effective_to as string | null) ?? null, asOf),
  );
}

async function directLease(db: DbAdapter, spaceId: string, asOf: string): Promise<"occupied" | "vacant" | "notice"> {
  const agreements = (await agreementsOnSpace(db, spaceId)).filter(
    (item) => item.status === "active" && item.startDate <= asOf && (item.endDate == null || asOf <= item.endDate),
  );
  if (agreements.length === 0) return "vacant";
  if (agreements.some((item) => item.moveOutDate && item.moveOutDate >= asOf)) return "notice";
  return "occupied";
}

async function leafDescendants(db: DbAdapter, spaceId: string, asOf: string): Promise<Array<Record<string, unknown>>> {
  const ids = await descendantIds(db, spaceId);
  const leaves = [];
  for (const id of ids) {
    const row = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [id]);
    if (!row || row.status === "retired") continue;
    if (!inHalfOpen(String(row.effective_from), (row.effective_to as string | null) ?? null, asOf)) continue;
    const children = await activeChildren(db, id, asOf);
    if (children.length === 0) {
      leaves.push(row);
    }
  }
  return leaves;
}

export async function displayOccupancy(
  db: DbAdapter,
  spaceId: string,
  asOf = utcToday(),
): Promise<DisplayOccupancy> {
  const space = await db.get<Record<string, unknown>>("SELECT * FROM spaces WHERE id = ?", [spaceId]);
  const directParties = await tenantPartiesForSpace(db, spaceId, asOf);
  const directNames = directParties.map((party) => party.displayName);
  const leased = await directLease(db, spaceId, asOf);
  const leafStatus = await occupancyStatus(db, spaceId, asOf);
  const leaves = space ? await leafDescendants(db, spaceId, asOf) : [];
  if (!space || leaves.length === 0) {
    const occupancy = leafStatus === "notice" ? "notice" : leafStatus === "occupied" ? "occupied" : "vacant";
    return {
      occupancy,
      directTenant: directNames[0] ?? null,
      occupiedDescendants: occupancy === "vacant" ? 0 : 1,
      totalDescendants: 0,
      tenantSummary: tenantSummaryText(occupancy === "vacant" ? 0 : 1, 0, directNames, false),
      tenantNames: directNames,
      tenantParties: directParties,
    };
  }
  let occupied = 0;
  const parties = new Map<string, { id: string; displayName: string }>();
  for (const party of directParties) parties.set(party.id, party);
  for (const leaf of leaves) {
    const status = await occupancyStatus(db, String(leaf.id), asOf);
    if (status !== "vacant") occupied += 1;
    for (const party of await tenantPartiesForSpace(db, String(leaf.id), asOf)) {
      parties.set(party.id, party);
    }
  }
  const tenantParties = [...parties.values()];
  const tenantNames = tenantParties.map((party) => party.displayName);
  const leasedParent = directNames.length > 0 || leased !== "vacant";
  if (leasedParent) {
    const occupancy = leased === "notice" ? "notice" : "occupied";
    return {
      occupancy,
      directTenant: directNames[0] ?? null,
      occupiedDescendants: occupied,
      totalDescendants: leaves.length,
      tenantSummary: tenantSummaryText(occupied, leaves.length, tenantNames, true),
      tenantNames,
      tenantParties,
    };
  }
  const occupancy = occupied === 0 ? "vacant" : occupied === leaves.length ? "occupied" : "partially_occupied";
  return {
    occupancy,
    directTenant: null,
    occupiedDescendants: occupied,
    totalDescendants: leaves.length,
    tenantSummary: tenantSummaryText(occupied, leaves.length, tenantNames, false),
    tenantNames,
    tenantParties,
  };
}

export async function assetDisplayOccupancy(
  db: DbAdapter,
  assetId: string,
  asOf = utcToday(),
): Promise<DisplayOccupancy> {
  const spaces = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE asset_id = ? AND status != 'retired'",
    [assetId],
  );
  const active = spaces.filter((space) =>
    inHalfOpen(String(space.effective_from), (space.effective_to as string | null) ?? null, asOf),
  );
  const leaves = [];
  for (const space of active) {
    const children = await activeChildren(db, String(space.id), asOf);
    if (children.length === 0) leaves.push(space);
  }
  let occupied = 0;
  const parties = new Map<string, { id: string; displayName: string }>();
  for (const leaf of leaves) {
    const status = await occupancyStatus(db, String(leaf.id), asOf);
    if (status !== "vacant") occupied += 1;
    for (const party of await tenantPartiesForSpace(db, String(leaf.id), asOf)) {
      parties.set(party.id, party);
    }
  }
  const tenantParties = [...parties.values()];
  const tenantNames = tenantParties.map((party) => party.displayName);
  const occupancy = leaves.length === 0 || occupied === 0
    ? "vacant"
    : occupied === leaves.length
      ? "occupied"
      : "partially_occupied";
  return {
    occupancy,
    directTenant: tenantNames[0] ?? null,
    occupiedDescendants: occupied,
    totalDescendants: leaves.length,
    tenantSummary: tenantSummaryText(occupied, leaves.length, tenantNames, false),
    tenantNames,
    tenantParties,
  };
}

export async function rollupAreaSqFt(db: DbAdapter, spaceId: string, asOf = utcToday()): Promise<number | null> {
  const space = await db.get<{ area_sq_ft: number | null; status: string; effective_from: string; effective_to: string | null }>(
    "SELECT area_sq_ft, status, effective_from, effective_to FROM spaces WHERE id = ?",
    [spaceId],
  );
  if (!space || space.status === "retired") {
    return null;
  }
  if (space.area_sq_ft !== null && space.area_sq_ft !== undefined) {
    return Number(space.area_sq_ft);
  }
  const children = await activeChildren(db, spaceId, asOf);
  if (children.length === 0) {
    return null;
  }
  let total = 0;
  let any = false;
  for (const child of children) {
    const area = await rollupAreaSqFt(db, String(child.id), asOf);
    if (area !== null) {
      total += area;
      any = true;
    }
  }
  return any ? total : null;
}

export async function assetAreaSqFt(db: DbAdapter, assetId: string, asOf = utcToday()): Promise<number | null> {
  const roots = await db.all<Record<string, unknown>>(
    "SELECT * FROM spaces WHERE asset_id = ? AND parent_space_id IS NULL",
    [assetId],
  );
  let total = 0;
  let any = false;
  for (const root of roots) {
    if (root.status === "retired") continue;
    if (!inHalfOpen(String(root.effective_from), (root.effective_to as string | null) ?? null, asOf)) continue;
    const area = await rollupAreaSqFt(db, String(root.id), asOf);
    if (area !== null) {
      total += area;
      any = true;
    }
  }
  return any ? total : null;
}

export function occupancyMatchesFilter(occupancy: string, filter?: string): boolean {
  if (!filter || filter === "all") return true;
  if (filter === "occupied") return occupancy === "occupied" || occupancy === "partially_occupied" || occupancy === "notice";
  return occupancy === filter;
}

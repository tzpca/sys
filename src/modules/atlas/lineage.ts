import type { DbAdapter } from "../../db/adapter.js";

export async function predecessorIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const found = new Set<string>();
  const queue = [spaceId];
  while (queue.length > 0) {
    const current = queue.pop()!;
    const rows = await db.all<{ predecessor_space_id: string }>(
      "SELECT predecessor_space_id FROM space_lineage WHERE successor_space_id = ?",
      [current],
    );
    for (const row of rows) {
      if (!found.has(row.predecessor_space_id)) {
        found.add(row.predecessor_space_id);
        queue.push(row.predecessor_space_id);
      }
    }
  }
  return [...found];
}

export async function successorIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const found = new Set<string>();
  const queue = [spaceId];
  while (queue.length > 0) {
    const current = queue.pop()!;
    const rows = await db.all<{ successor_space_id: string }>(
      "SELECT successor_space_id FROM space_lineage WHERE predecessor_space_id = ?",
      [current],
    );
    for (const row of rows) {
      if (!found.has(row.successor_space_id)) {
        found.add(row.successor_space_id);
        queue.push(row.successor_space_id);
      }
    }
  }
  return [...found];
}

export async function lineageSpaceIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  return [spaceId, ...(await predecessorIds(db, spaceId)), ...(await successorIds(db, spaceId))];
}

export async function ancestorIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = spaceId;
  const seen = new Set<string>();
  while (cursor) {
    const row: { parent_space_id: string | null } | undefined = await db.get(
      "SELECT parent_space_id FROM spaces WHERE id = ?",
      [cursor],
    );
    cursor = row?.parent_space_id ?? null;
    if (!cursor || seen.has(cursor)) {
      break;
    }
    seen.add(cursor);
    ids.push(cursor);
  }
  return ids;
}

export async function descendantIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const ids: string[] = [];
  const queue = [spaceId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = await db.all<{ id: string }>("SELECT id FROM spaces WHERE parent_space_id = ?", [current]);
    for (const child of children) {
      ids.push(child.id);
      queue.push(child.id);
    }
  }
  return ids;
}

export async function continuityAgreementIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const rows = await db.all<{ agreement_id: string }>(
    "SELECT DISTINCT agreement_id FROM space_lineage_continuity WHERE successor_space_id = ?",
    [spaceId],
  );
  return rows.map((row) => row.agreement_id);
}

export interface AgreementLink {
  agreementId: string;
  source: "direct" | "continued";
  continuityEffectiveDate: string | null;
}

export interface ContinuedAgreementLink {
  agreementId: string;
  successorSpaceId: string;
  effectiveDate: string;
}

function coversDate(start: string, end: string | null, asOf: string): boolean {
  return start <= asOf && (end == null || asOf <= end);
}

export function agreementInForce(
  agreement: Record<string, unknown> | { status: unknown; start_date?: unknown; startDate?: unknown; end_date?: unknown; endDate?: unknown },
  asOf: string,
): boolean {
  const start = String(agreement.start_date ?? agreement.startDate ?? "");
  const end = (agreement.end_date ?? agreement.endDate ?? null) as string | null;
  return String(agreement.status) === "active" && coversDate(start, end, asOf);
}

export async function continuedLinksForSpace(
  db: DbAdapter,
  spaceId: string,
  asOf: string,
): Promise<ContinuedAgreementLink[]> {
  const rows = await db.all<{ agreement_id: string; successor_space_id: string; effective_date: string }>(
    `SELECT c.agreement_id, c.successor_space_id, o.effective_date
     FROM space_lineage_continuity c
     JOIN space_operations o ON o.id = c.operation_id
     JOIN agreements ag ON ag.id = c.agreement_id
     JOIN spaces s ON s.id = c.successor_space_id
     JOIN assets ast ON ast.id = s.asset_id
     WHERE c.successor_space_id = ?
       AND o.occupancy_resolution = 'continue'
       AND o.effective_date <= ?
       AND ag.holding_entity_id = ast.holding_entity_id
       AND o.holding_entity_id = ast.holding_entity_id
     ORDER BY o.effective_date, c.agreement_id`,
    [spaceId, asOf],
  );
  return rows.map((row) => ({
    agreementId: row.agreement_id,
    successorSpaceId: row.successor_space_id,
    effectiveDate: row.effective_date,
  }));
}

export async function agreementLinksForSpace(db: DbAdapter, spaceId: string, asOf: string): Promise<AgreementLink[]> {
  const links = new Map<string, AgreementLink>();
  const direct = await db.all<{ agreement_id: string }>(
    "SELECT agreement_id FROM agreement_spaces WHERE space_id = ?",
    [spaceId],
  );
  for (const row of direct) {
    links.set(row.agreement_id, { agreementId: row.agreement_id, source: "direct", continuityEffectiveDate: null });
  }
  for (const row of await continuedLinksForSpace(db, spaceId, asOf)) {
    if (!links.has(row.agreementId)) {
      links.set(row.agreementId, {
        agreementId: row.agreementId,
        source: "continued",
        continuityEffectiveDate: row.effectiveDate,
      });
    }
  }
  return [...links.values()];
}

export async function spaceLinkedToAgreement(
  db: DbAdapter,
  spaceId: string,
  agreementId: string,
  asOf: string,
): Promise<boolean> {
  const direct = await db.get("SELECT space_id FROM agreement_spaces WHERE agreement_id = ? AND space_id = ?", [
    agreementId,
    spaceId,
  ]);
  if (direct) {
    return true;
  }
  const continued = await continuedLinksForSpace(db, spaceId, asOf);
  return continued.some((row) => row.agreementId === agreementId);
}

export async function continuityStartedOn(
  db: DbAdapter,
  spaceId: string,
  agreementId: string,
  asOf: string,
): Promise<string | null> {
  const links = await continuedLinksForSpace(db, spaceId, asOf);
  const match = links.find((row) => row.agreementId === agreementId);
  return match?.effectiveDate ?? null;
}

export async function recordedSpaceLinkedToAgreement(
  db: DbAdapter,
  recordedSpaceId: string | null,
  agreementId: string,
  asOf: string,
): Promise<boolean> {
  if (!recordedSpaceId) {
    return true;
  }
  return spaceLinkedToAgreement(db, recordedSpaceId, agreementId, asOf);
}

export async function spaceInLayout(db: DbAdapter, spaceId: string, asOf: string): Promise<boolean> {
  const space = await db.get<{ effective_from: string; effective_to: string | null }>(
    "SELECT effective_from, effective_to FROM spaces WHERE id = ?",
    [spaceId],
  );
  if (!space) {
    return false;
  }
  return space.effective_from <= asOf && (space.effective_to == null || space.effective_to === "" || asOf < space.effective_to);
}

export async function inheritedRecordMatchesSpace(
  db: DbAdapter,
  requestedSpaceId: string,
  agreementId: string | null,
  recordedSpaceId: string | null,
  cutoff: string,
): Promise<boolean> {
  if (!agreementId) {
    return false;
  }
  const started = await continuityStartedOn(db, requestedSpaceId, agreementId, cutoff);
  if (!started || cutoff < started) {
    return false;
  }
  if (!(await recordedSpaceLinkedToAgreement(db, recordedSpaceId, agreementId, cutoff))) {
    return false;
  }
  if (!recordedSpaceId || recordedSpaceId === requestedSpaceId) {
    return true;
  }
  const recordedDirect = await db.get("SELECT space_id FROM agreement_spaces WHERE agreement_id = ? AND space_id = ?", [
    agreementId,
    recordedSpaceId,
  ]);
  if (recordedDirect) {
    return true;
  }
  if (await spaceInLayout(db, requestedSpaceId, cutoff)) {
    return spaceLinkedToAgreement(db, recordedSpaceId, agreementId, cutoff);
  }
  return false;
}

export async function effectiveCoveredSpaces(
  db: DbAdapter,
  agreementId: string,
  asOf: string,
): Promise<Array<{ id: string; code: string; name: string }>> {
  const direct = await db.all<{ id: string; code: string; name: string; effective_from: string; effective_to: string | null }>(
    `SELECT s.id, s.code, s.name, s.effective_from, s.effective_to
     FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id
     WHERE x.agreement_id = ?`,
    [agreementId],
  );
  const continued = await db.all<{ id: string; code: string; name: string; effective_from: string; effective_to: string | null }>(
    `SELECT s.id, s.code, s.name, s.effective_from, s.effective_to
     FROM space_lineage_continuity c
     JOIN space_operations o ON o.id = c.operation_id
     JOIN spaces s ON s.id = c.successor_space_id
     JOIN assets ast ON ast.id = s.asset_id
     JOIN agreements ag ON ag.id = c.agreement_id
     WHERE c.agreement_id = ?
       AND o.occupancy_resolution = 'continue'
       AND o.effective_date <= ?
       AND ag.holding_entity_id = ast.holding_entity_id
       AND o.holding_entity_id = ast.holding_entity_id`,
    [agreementId, asOf],
  );
  const found = new Map<string, { id: string; code: string; name: string }>();
  for (const row of [...direct, ...continued]) {
    if (row.effective_from <= asOf && (row.effective_to == null || row.effective_to === "" || asOf < row.effective_to)) {
      found.set(row.id, { id: row.id, code: row.code, name: row.name });
    }
  }
  return [...found.values()].sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
}

export async function continuitySuccessorIds(db: DbAdapter, agreementId: string): Promise<string[]> {
  const rows = await db.all<{ successor_space_id: string }>(
    "SELECT successor_space_id FROM space_lineage_continuity WHERE agreement_id = ?",
    [agreementId],
  );
  return rows.map((row) => row.successor_space_id);
}

export async function listPredecessors(db: DbAdapter, spaceId: string) {
  return db.all<Record<string, unknown>>(
    `SELECT s.id, s.code, s.name, s.status, s.effective_to, l.operation_id
     FROM space_lineage l JOIN spaces s ON s.id = l.predecessor_space_id
     WHERE l.successor_space_id = ? ORDER BY s.code`,
    [spaceId],
  );
}

export async function listSuccessors(db: DbAdapter, spaceId: string) {
  return db.all<Record<string, unknown>>(
    `SELECT s.id, s.code, s.name, s.status, s.effective_from, l.operation_id
     FROM space_lineage l JOIN spaces s ON s.id = l.successor_space_id
     WHERE l.predecessor_space_id = ? ORDER BY s.code`,
    [spaceId],
  );
}

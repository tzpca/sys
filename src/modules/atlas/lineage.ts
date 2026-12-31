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

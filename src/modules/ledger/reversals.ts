import type { DbAdapter } from "../../db/adapter.js";

export async function entryIsReversed(db: DbAdapter, entryId: string | null | undefined): Promise<boolean> {
  if (!entryId) return false;
  const row = await db.get("SELECT id FROM journal_entries WHERE reverses_entry_id = ?", [entryId]);
  return Boolean(row);
}

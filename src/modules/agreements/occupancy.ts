import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { conflict } from "../../errors.js";

function overlaps(aStart: string, aEnd: string | null, bStart: string, bEnd: string | null): boolean {
  const aTo = aEnd ?? "9999-12-31";
  const bTo = bEnd ?? "9999-12-31";
  return aStart <= bTo && bStart <= aTo;
}

export async function assertExclusiveAvailability(
  db: DbAdapter,
  spaceIds: string[],
  startDate: string,
  endDate: string | null,
  ignoreAgreementId?: string,
): Promise<void> {
  for (const spaceId of spaceIds) {
    const space = await db.get<{ is_exclusive: number; status: string; code: string }>(
      "SELECT is_exclusive, status, code FROM spaces WHERE id = ?",
      [spaceId],
    );
    if (!space) {
      throw conflict("Unknown space on agreement");
    }
    if (!asBool(space.is_exclusive)) {
      continue;
    }
    const rows = await db.all<{
      id: string;
      start_date: string;
      end_date: string | null;
      status: string;
    }>(
      `SELECT a.id, a.start_date, a.end_date, a.status
       FROM agreement_spaces s
       JOIN agreements a ON a.id = s.agreement_id
       WHERE s.space_id = ? AND a.status = 'active'`,
      [spaceId],
    );
    for (const row of rows) {
      if (ignoreAgreementId && row.id === ignoreAgreementId) {
        continue;
      }
      if (overlaps(startDate, endDate, row.start_date, row.end_date)) {
        throw conflict(`Space ${space.code} already has an overlapping exclusive agreement`);
      }
    }
  }
}

export async function spaceIsOccupied(db: DbAdapter, spaceId: string): Promise<boolean> {
  const row = await db.get(
    `SELECT a.id FROM agreement_spaces s
     JOIN agreements a ON a.id = s.agreement_id
     WHERE s.space_id = ? AND a.status = 'active' LIMIT 1`,
    [spaceId],
  );
  return Boolean(row);
}

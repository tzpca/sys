import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { apiError, conflict } from "../../errors.js";
import { utcToday, inHalfOpen } from "./dates.js";
import {
  ancestorIds,
  continuityAgreementIds,
  continuitySuccessorIds,
  descendantIds,
  lineageSpaceIds,
  listSuccessors,
} from "./lineage.js";

export interface OccupyingAgreement {
  id: string;
  code: string;
  status: string;
  spaceId: string;
  startDate: string;
  endDate: string | null;
  moveOutDate: string | null;
}

function coversDate(start: string, end: string | null, asOf: string): boolean {
  return start <= asOf && (end == null || asOf <= end);
}

export async function agreementsOnSpace(db: DbAdapter, spaceId: string): Promise<OccupyingAgreement[]> {
  const rows = await db.all<Record<string, unknown>>(
    `SELECT a.id, a.code, a.status, a.start_date, a.end_date, a.move_out_date, x.space_id
     FROM agreement_spaces x JOIN agreements a ON a.id = x.agreement_id
     WHERE x.space_id = ?`,
    [spaceId],
  );
  return rows.map((row) => ({
    id: String(row.id),
    code: String(row.code),
    status: String(row.status),
    spaceId: String(row.space_id),
    startDate: String(row.start_date),
    endDate: (row.end_date as string | null) ?? null,
    moveOutDate: (row.move_out_date as string | null) ?? null,
  }));
}

export async function occupyingAgreementsForSpace(
  db: DbAdapter,
  spaceId: string,
  asOf = utcToday(),
): Promise<OccupyingAgreement[]> {
  const related = new Set<string>([spaceId, ...(await ancestorIds(db, spaceId)), ...(await descendantIds(db, spaceId))]);
  for (const pred of await lineageSpaceIds(db, spaceId)) {
    related.add(pred);
  }
  const found = new Map<string, OccupyingAgreement>();
  for (const id of related) {
    for (const agreement of await agreementsOnSpace(db, id)) {
      if (agreement.status === "draft" || agreement.status === "active") {
        if (agreement.status === "draft" || coversDate(agreement.startDate, agreement.endDate, asOf) || agreement.startDate > asOf) {
          found.set(`${agreement.id}:${agreement.spaceId}`, agreement);
        }
      }
    }
  }
  for (const agreementId of await continuityAgreementIds(db, spaceId)) {
    const row = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
    if (row && (row.status === "active" || row.status === "draft")) {
      found.set(`${row.id}:${spaceId}`, {
        id: String(row.id),
        code: String(row.code),
        status: String(row.status),
        spaceId,
        startDate: String(row.start_date),
        endDate: (row.end_date as string | null) ?? null,
        moveOutDate: (row.move_out_date as string | null) ?? null,
      });
    }
  }
  return [...found.values()];
}

export async function occupancyStatus(
  db: DbAdapter,
  spaceId: string,
  asOf = utcToday(),
): Promise<"occupied" | "vacant" | "notice"> {
  const agreements = await occupyingAgreementsForSpace(db, spaceId, asOf);
  const active = agreements.filter(
    (item) => item.status === "active" && coversDate(item.startDate, item.endDate, asOf),
  );
  if (active.length === 0) {
    const continuity = await continuityAgreementIds(db, spaceId);
    for (const agreementId of continuity) {
      const row = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
      if (row && row.status === "active" && coversDate(String(row.start_date), (row.end_date as string | null) ?? null, asOf)) {
        if (row.move_out_date && String(row.move_out_date) >= asOf) {
          return "notice";
        }
        return "occupied";
      }
    }
    return "vacant";
  }
  if (active.some((item) => item.moveOutDate && item.moveOutDate >= asOf)) {
    return "notice";
  }
  return "occupied";
}

export async function assertSpaceLeasable(
  db: DbAdapter,
  spaceId: string,
  startDate: string,
  endDate: string | null,
): Promise<void> {
  const space = await db.get<{ status: string; effective_from: string; effective_to: string | null; code: string }>(
    "SELECT status, effective_from, effective_to, code FROM spaces WHERE id = ?",
    [spaceId],
  );
  if (!space) {
    throw conflict("Unknown space on agreement");
  }
  const last = endDate ?? "9999-12-31";
  const retired = space.status === "retired" || (space.effective_to != null && space.effective_to <= startDate);
  if (retired) {
    const successors = (await listSuccessors(db, spaceId)).map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
    }));
    throw apiError(409, "space_retired", `Space ${space.code} is retired`, { successors });
  }
  const layoutEnd = space.effective_to ?? "9999-12-31";
  const overlapsLayout = space.effective_from <= last && startDate < layoutEnd;
  if (!overlapsLayout) {
    throw apiError(409, "space_not_effective", `Space ${space.code} is not in the layout for the requested term`);
  }
}

export async function relatedExclusiveSpaceIds(db: DbAdapter, spaceId: string): Promise<string[]> {
  const ids = new Set<string>([spaceId, ...(await lineageSpaceIds(db, spaceId))]);
  const agreements = await db.all<{ agreement_id: string }>(
    "SELECT agreement_id FROM agreement_spaces WHERE space_id = ?",
    [spaceId],
  );
  for (const row of agreements) {
    for (const successor of await continuitySuccessorIds(db, row.agreement_id)) {
      ids.add(successor);
    }
  }
  for (const agreementId of await continuityAgreementIds(db, spaceId)) {
    const linked = await db.all<{ space_id: string }>("SELECT space_id FROM agreement_spaces WHERE agreement_id = ?", [
      agreementId,
    ]);
    for (const row of linked) {
      ids.add(row.space_id);
    }
    for (const successor of await continuitySuccessorIds(db, agreementId)) {
      ids.add(successor);
    }
  }
  return [...ids];
}

export async function assertExclusiveAvailabilityWithLineage(
  db: DbAdapter,
  spaceIds: string[],
  startDate: string,
  endDate: string | null,
  ignoreAgreementId?: string,
  options?: { allowRetiredContinuing?: boolean },
): Promise<void> {
  for (const spaceId of spaceIds) {
    if (!options?.allowRetiredContinuing) {
      await assertSpaceLeasable(db, spaceId, startDate, endDate);
    }
    const space = await db.get<{ is_exclusive: number; code: string }>(
      "SELECT is_exclusive, code FROM spaces WHERE id = ?",
      [spaceId],
    );
    if (!space || !asBool(space.is_exclusive)) {
      continue;
    }
    const related = await relatedExclusiveSpaceIds(db, spaceId);
    for (const relatedId of related) {
      const rows = await db.all<{
        id: string;
        start_date: string;
        end_date: string | null;
      }>(
        `SELECT a.id, a.start_date, a.end_date
         FROM agreement_spaces s JOIN agreements a ON a.id = s.agreement_id
         WHERE s.space_id = ? AND a.status = 'active'`,
        [relatedId],
      );
      const continuity = await db.all<{ agreement_id: string; start_date: string; end_date: string | null }>(
        `SELECT c.agreement_id, a.start_date, a.end_date
         FROM space_lineage_continuity c JOIN agreements a ON a.id = c.agreement_id
         WHERE c.successor_space_id = ? AND a.status = 'active'`,
        [relatedId],
      );
      const candidates = [
        ...rows,
        ...continuity.map((row) => ({ id: row.agreement_id, start_date: row.start_date, end_date: row.end_date })),
      ];
      for (const row of candidates) {
        if (ignoreAgreementId && row.id === ignoreAgreementId) {
          continue;
        }
        const aTo = endDate ?? "9999-12-31";
        const bTo = row.end_date ?? "9999-12-31";
        if (startDate <= bTo && row.start_date <= aTo) {
          throw conflict(`Space ${space.code} already has an overlapping exclusive agreement`);
        }
      }
    }
  }
}

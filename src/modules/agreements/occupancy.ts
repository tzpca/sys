import type { DbAdapter } from "../../db/adapter.js";

export async function assertExclusiveAvailability(
  db: DbAdapter,
  spaceIds: string[],
  startDate: string,
  endDate: string | null,
  ignoreAgreementId?: string,
  options?: { allowRetiredContinuing?: boolean },
): Promise<void> {
  const { assertExclusiveAvailabilityWithLineage } = await import("../atlas/occupancy-lineage.js");
  await assertExclusiveAvailabilityWithLineage(db, spaceIds, startDate, endDate, ignoreAgreementId, options);
}

export async function spaceIsOccupied(db: DbAdapter, spaceId: string): Promise<boolean> {
  const { occupancyStatus } = await import("../atlas/occupancy-lineage.js");
  return (await occupancyStatus(db, spaceId)) !== "vacant";
}

import { conflict } from "./errors.js";
import { rangesOverlap } from "./dates.js";
import type { Lease, Space } from "../types.js";

export function assertNoExclusiveOverlap(candidate: Lease, existing: Lease[], spacesById: Map<string, Space>): void {
  if (candidate.status !== "active") {
    return;
  }
  for (const spaceId of candidate.spaceIds) {
    const space = spacesById.get(spaceId);
    if (!space || !space.isExclusive) {
      continue;
    }
    for (const other of existing) {
      if (other.id === candidate.id || other.status !== "active") {
        continue;
      }
      if (!other.spaceIds.includes(spaceId)) {
        continue;
      }
      if (rangesOverlap(candidate.startDate, candidate.endDate, other.startDate, other.endDate)) {
        throw conflict("An exclusive space cannot have overlapping active leases");
      }
    }
  }
}

export function leaseCoversSplitDate(lease: Lease, space: Space, effectiveDate: string): boolean {
  if (lease.status !== "active" || !space.isExclusive) {
    return false;
  }
  if (!lease.spaceIds.includes(space.id)) {
    return false;
  }
  return lease.startDate <= effectiveDate && (lease.endDate === null || lease.endDate >= effectiveDate);
}

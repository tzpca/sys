import { addDays } from "./dates.js";
import type { Lease, Payment, Reminder, Space } from "../types.js";

export interface ReminderScope {
  leaseIds?: Set<string>;
}

export function computeReminders(
  leases: Lease[],
  payments: Payment[],
  asOf: string,
  windowDays: number,
  scope?: ReminderScope,
): Reminder[] {
  const windowEnd = addDays(asOf, windowDays);
  const reminders: Reminder[] = [];
  const leaseById = new Map(leases.map((lease) => [lease.id, lease]));

  for (const lease of leases) {
    if (scope?.leaseIds && !scope.leaseIds.has(lease.id)) {
      continue;
    }
    if (lease.status !== "active") {
      continue;
    }
    if (lease.endDate && lease.endDate >= asOf && lease.endDate <= windowEnd) {
      reminders.push({
        type: "lease_expiration",
        date: lease.endDate,
        leaseId: lease.id,
        spaceIds: lease.spaceIds,
        tenantId: lease.tenantId,
        message: `Lease expires on ${lease.endDate}`,
      });
    }
    if (lease.endDate && lease.renewalNoticeDays !== null) {
      const noticeDate = addDays(lease.endDate, -lease.renewalNoticeDays);
      if (noticeDate >= asOf && noticeDate <= windowEnd) {
        reminders.push({
          type: "renewal_notice",
          date: noticeDate,
          leaseId: lease.id,
          spaceIds: lease.spaceIds,
          tenantId: lease.tenantId,
          message: `Renewal notice date is ${noticeDate}`,
        });
      }
    }
    if (lease.endDate && lease.terminationNoticeDays !== null) {
      const noticeDate = addDays(lease.endDate, -lease.terminationNoticeDays);
      if (noticeDate >= asOf && noticeDate <= windowEnd) {
        reminders.push({
          type: "termination_notice",
          date: noticeDate,
          leaseId: lease.id,
          spaceIds: lease.spaceIds,
          tenantId: lease.tenantId,
          message: `Termination notice date is ${noticeDate}`,
        });
      }
    }
    for (const coi of lease.cois) {
      if (coi.expiryDate <= windowEnd) {
        reminders.push({
          type: "coi_expiry",
          date: coi.expiryDate,
          leaseId: lease.id,
          spaceIds: lease.spaceIds,
          tenantId: lease.tenantId,
          message: `Certificate of insurance expires on ${coi.expiryDate}`,
        });
      }
    }
  }

  for (const payment of payments) {
    if (scope?.leaseIds && !scope.leaseIds.has(payment.leaseId)) {
      continue;
    }
    if (payment.dueDate < asOf && payment.receivedAmountCents < payment.expectedAmountCents && payment.status !== "paid") {
      const lease = leaseById.get(payment.leaseId);
      reminders.push({
        type: "overdue_rent",
        date: payment.dueDate,
        leaseId: payment.leaseId,
        spaceIds: lease?.spaceIds ?? [],
        tenantId: lease?.tenantId ?? null,
        message: `Rent due ${payment.dueDate} is overdue`,
      });
    }
  }

  reminders.sort((a, b) => (a.date === b.date ? a.type.localeCompare(b.type) : a.date.localeCompare(b.date)));
  return reminders;
}

export function spacesInDashboardScope(
  spaces: Space[],
  propertyIds: Set<string> | null,
  spaceType: string | undefined,
): Space[] {
  return spaces.filter((space) => {
    if (space.status !== "active") {
      return false;
    }
    if (propertyIds && !propertyIds.has(space.propertyId)) {
      return false;
    }
    if (spaceType && space.spaceType !== spaceType) {
      return false;
    }
    return true;
  });
}

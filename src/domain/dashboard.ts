import { leaseCoversDate } from "./dates.js";
import { DEFAULT_CURRENCY } from "./money.js";
import { computeReminders, spacesInDashboardScope } from "./reminders.js";
import type { Repository } from "../db/repository.js";
import type { Dashboard, Expense, Lease, Space } from "../types.js";

export interface DashboardQuery {
  entityId?: string;
  propertyId?: string;
  spaceType?: string;
  from?: string;
  to?: string;
  today: string;
}

export function buildDashboard(repo: Repository, query: DashboardQuery): Dashboard {
  const properties = repo.listProperties(query.entityId);
  let propertyIds: Set<string> | null = null;
  if (query.propertyId) {
    propertyIds = new Set([query.propertyId]);
  } else if (query.entityId) {
    propertyIds = new Set(properties.map((property) => property.id));
  }

  const allSpaces = repo.allSpaces();
  const scopedActiveSpaces = spacesInDashboardScope(allSpaces, propertyIds, query.spaceType);
  const scopedSpaceIds = new Set(scopedActiveSpaces.map((space) => space.id));
  const matchingSpaceIds = new Set(
    allSpaces
      .filter((space) => {
        if (propertyIds && !propertyIds.has(space.propertyId)) {
          return false;
        }
        if (query.spaceType && space.spaceType !== query.spaceType) {
          return false;
        }
        return true;
      })
      .map((space) => space.id),
  );

  const leases = repo.allLeases().filter((lease) => leaseMatchesScope(lease, matchingSpaceIds, propertyIds, query.spaceType, allSpaces));
  const leaseIds = new Set(leases.map((lease) => lease.id));
  const payments = repo.allPayments().filter((payment) => leaseIds.has(payment.leaseId));
  const expenses = repo.allExpenses().filter((expense) => expenseMatchesScope(expense, repo, query, matchingSpaceIds, propertyIds));

  const expectedRentCents = payments
    .filter((payment) => inOptionalRange(payment.dueDate, query.from, query.to))
    .reduce((sum, payment) => sum + payment.expectedAmountCents, 0);
  const receivedRentCents = payments
    .filter((payment) => payment.receivedDate !== null && inOptionalRange(payment.receivedDate, query.from, query.to))
    .reduce((sum, payment) => sum + payment.receivedAmountCents, 0);

  const scopedExpenses = expenses.filter((expense) => inOptionalRange(expense.incurredDate, query.from, query.to));
  const operatingExpensesCents = scopedExpenses
    .filter((expense) => expense.classification === "operating")
    .reduce((sum, expense) => sum + expense.amountCents, 0);
  const capitalExpensesCents = scopedExpenses
    .filter((expense) => expense.classification === "capital")
    .reduce((sum, expense) => sum + expense.amountCents, 0);
  const totalExpensesCents = operatingExpensesCents + capitalExpensesCents;

  const asOf = query.to ?? query.today;
  const occupiedSpaces = scopedActiveSpaces.filter((space) =>
    leases.some((lease) => lease.status === "active" && lease.spaceIds.includes(space.id) && leaseCoversDate(lease.startDate, lease.endDate, asOf)),
  ).length;
  const totalSpaces = scopedActiveSpaces.length;
  const occupancyRateBps = totalSpaces === 0 ? 0 : Math.round((occupiedSpaces * 10000) / totalSpaces);
  const vacancyRateBps = totalSpaces === 0 ? 0 : 10000 - occupancyRateBps;

  const upcomingReminders = computeReminders(leases, payments, asOf, 30, { leaseIds });

  return {
    expectedRentCents,
    receivedRentCents,
    totalExpensesCents,
    operatingExpensesCents,
    capitalExpensesCents,
    noiCents: receivedRentCents - operatingExpensesCents,
    netCashFlowCents: receivedRentCents - totalExpensesCents,
    totalSpaces,
    occupiedSpaces,
    occupancyRateBps,
    vacancyRateBps,
    currency: DEFAULT_CURRENCY,
    upcomingReminders,
  };
}

function inOptionalRange(date: string, from?: string, to?: string): boolean {
  if (from && date < from) {
    return false;
  }
  if (to && date > to) {
    return false;
  }
  return true;
}

function leaseMatchesScope(
  lease: Lease,
  matchingSpaceIds: Set<string>,
  propertyIds: Set<string> | null,
  spaceType: string | undefined,
  allSpaces: Space[],
): boolean {
  if (!propertyIds && !spaceType) {
    return true;
  }
  return lease.spaceIds.some((spaceId) => {
    if (spaceType) {
      return matchingSpaceIds.has(spaceId);
    }
    const space = allSpaces.find((item) => item.id === spaceId);
    return space ? matchingSpaceIds.has(space.id) || (propertyIds ? propertyIds.has(space.propertyId) && !spaceType : true) : false;
  });
}

function expenseMatchesScope(
  expense: Expense,
  repo: Repository,
  query: DashboardQuery,
  matchingSpaceIds: Set<string>,
  propertyIds: Set<string> | null,
): boolean {
  if (query.spaceType) {
    const scopedToMatchingSpace = expense.scopeType === "space" && matchingSpaceIds.has(expense.scopeId);
    const allocatedToMatchingSpace = expense.allocations.some((row) => matchingSpaceIds.has(row.spaceId));
    return scopedToMatchingSpace || allocatedToMatchingSpace;
  }
  if (!propertyIds && !query.entityId) {
    return true;
  }
  if (query.entityId && expense.scopeType === "entity" && expense.scopeId === query.entityId) {
    return true;
  }
  if (expense.scopeType === "property") {
    const property = repo.getProperty(expense.scopeId);
    if (!property) {
      return false;
    }
    if (query.propertyId) {
      return property.id === query.propertyId;
    }
    return query.entityId ? property.entityId === query.entityId : true;
  }
  if (expense.scopeType === "space") {
    const space = repo.getSpace(expense.scopeId);
    if (!space) {
      return false;
    }
    if (propertyIds && !propertyIds.has(space.propertyId)) {
      return false;
    }
    return true;
  }
  if (expense.scopeType === "entity" && query.propertyId) {
    return expense.allocations.some((row) => {
      const space = repo.getSpace(row.spaceId);
      return space ? propertyIds?.has(space.propertyId) ?? false : false;
    });
  }
  return expense.allocations.some((row) => matchingSpaceIds.has(row.spaceId));
}

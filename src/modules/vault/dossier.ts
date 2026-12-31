import type { DbAdapter } from "../../db/adapter.js";
import type { AuthUser } from "../auth/types.js";
import { documentsForTarget, predecessorDocuments } from "./documents.js";

export async function withDossierVault<T extends Record<string, unknown>>(
  db: DbAdapter,
  actor: AuthUser,
  targetType: string,
  targetId: string,
  payload: T,
  spaceIdForHistory?: string,
): Promise<T & { documents: unknown[]; pendingTriageCount: number; historicalDocuments?: unknown[] }> {
  try {
    const summary = await documentsForTarget(db, actor, targetType, targetId);
    const historicalDocuments = spaceIdForHistory ? await predecessorDocuments(db, actor, spaceIdForHistory) : undefined;
    return { ...payload, documents: summary.documents, pendingTriageCount: summary.pendingTriageCount, historicalDocuments };
  } catch {
    return { ...payload, documents: [], pendingTriageCount: 0 };
  }
}

export async function operationsSummary(
  db: DbAdapter,
  actor: AuthUser,
  filters: { assetId?: string; spaceId?: string; partyId?: string; agreementId?: string },
) {
  try {
    const { listWorkOrders } = await import("../operations/work-orders.js");
    const { listInspections } = await import("../operations/inspections.js");
    const { listCois } = await import("../operations/coi.js");
    const workOrders = await listWorkOrders(db, actor, { limit: 20, offset: 0 }, {
      assetId: filters.assetId,
      spaceId: filters.spaceId,
      vendorPartyId: filters.partyId,
    });
    const inspections = filters.agreementId || filters.assetId
      ? await listInspections(db, actor, { limit: 20, offset: 0 }, { agreementId: filters.agreementId, assetId: filters.assetId })
      : { items: [], total: 0 };
    const cois = filters.partyId
      ? await listCois(db, actor, { limit: 20, offset: 0 }, { partyId: filters.partyId })
      : { items: [], total: 0 };
    return { workOrders: workOrders.items, inspections: inspections.items, cois: cois.items };
  } catch {
    return { workOrders: [], inspections: [], cois: [] };
  }
}

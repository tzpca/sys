import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

export function mapVersion(row: Record<string, unknown>) {
  return {
    id: row.id,
    agreementId: row.agreement_id,
    versionNumber: Number(row.version_number),
    changeType: row.change_type,
    effectiveDate: row.effective_date,
    startDate: row.start_date,
    endDate: row.end_date,
    baseRentCents: Number(row.base_rent_cents),
    currency: row.currency,
    depositCents: Number(row.deposit_cents),
    escalationType: row.escalation_type,
    escalationValue: parseJsonColumn(row.escalation_value_json),
    nnnCamClauses: parseJsonColumn(row.nnn_cam_clauses_json),
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export async function loadAgreementDetail(db: DbAdapter, id: string) {
  const row = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [id]);
  if (!row) {
    throw notFound("Agreement not found");
  }
  const versions = await db.all<Record<string, unknown>>(
    "SELECT * FROM agreement_versions WHERE agreement_id = ? ORDER BY version_number",
    [id],
  );
  const current = versions.find((item) => Number(item.version_number) === Number(row.current_version_number));
  const spaces = await db.all<Record<string, unknown>>(
    `SELECT s.id, s.code, s.name, s.space_type, s.asset_id, a.name AS asset_name
     FROM agreement_spaces x JOIN spaces s ON s.id = x.space_id
     JOIN assets a ON a.id = s.asset_id
     WHERE x.agreement_id = ? ORDER BY s.code`,
    [id],
  );
  const parties = await db.all<Record<string, unknown>>(
    `SELECT p.id, p.display_name, p.kind, ap.role
     FROM agreement_parties ap JOIN parties p ON p.id = ap.party_id
     WHERE ap.agreement_id = ? ORDER BY p.display_name`,
    [id],
  );
  const events = await db.all<Record<string, unknown>>(
    "SELECT * FROM agreement_events WHERE agreement_id = ? ORDER BY occurred_at",
    [id],
  );
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    code: row.code,
    status: row.status,
    currentVersionNumber: Number(row.current_version_number),
    startDate: row.start_date,
    endDate: row.end_date,
    moveOutDate: row.move_out_date,
    terminationReason: row.termination_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    currentVersion: current ? mapVersion(current) : null,
    versions: versions.map(mapVersion),
    spaces: spaces.map((space) => ({
      id: space.id,
      code: space.code,
      name: space.name,
      spaceType: space.space_type,
      assetId: space.asset_id,
      assetName: space.asset_name,
    })),
    parties: parties.map((party) => ({
      id: party.id,
      displayName: party.display_name,
      kind: party.kind,
      role: party.role,
    })),
    events: events.map((event) => ({
      id: event.id,
      eventType: event.event_type,
      actorUserId: event.actor_user_id,
      summary: event.summary,
      payload: parseJsonColumn(event.payload_json),
      occurredAt: event.occurred_at,
    })),
    footprints: await loadFootprintSummaries(db, id),
  };
}

async function loadFootprintSummaries(db: DbAdapter, agreementId: string) {
  try {
    const rows = await db.all<Record<string, unknown>>(
      `SELECT f.space_id, f.backfilled, v.version_number, v.geometry_geojson
       FROM agreement_space_footprints f
       JOIN space_spatial_versions v ON v.id = f.space_spatial_version_id
       WHERE f.agreement_id = ?`,
      [agreementId],
    );
    return rows.map((row) => ({
      spaceId: row.space_id,
      versionNumber: Number(row.version_number),
      geometry: parseJsonColumn(row.geometry_geojson),
      backfilled: Number(row.backfilled) === 1,
      note:
        Number(row.backfilled) === 1
          ? "Footprint recorded from the initial layout captured when map history began; earlier boundary changes were not tracked."
          : null,
    }));
  } catch {
    return [];
  }
}

export async function listAgreements(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  status?: string,
) {
  requireCapability(actor.role, "view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const extra = status ? " AND status = ?" : "";
  const params = status ? [...filter.params, status] : filter.params;
  const totalRow = await db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM agreements WHERE ${filter.sql}${extra}`,
    params,
  );
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM agreements WHERE ${filter.sql}${extra} ORDER BY code LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) {
    items.push(await loadAgreementDetail(db, row.id));
  }
  return pageResult(items, Number(totalRow?.n ?? 0), page);
}

export async function getAgreement(db: DbAdapter, actor: AuthUser, id: string) {
  requireCapability(actor.role, "view");
  const detail = await loadAgreementDetail(db, id);
  assertEntityVisible(actor, String(detail.holdingEntityId));
  const { withDossierVault, operationsSummary } = await import("../vault/dossier.js");
  return {
    ...(await withDossierVault(db, actor, "agreement", id, detail as Record<string, unknown>)),
    operations: await operationsSummary(db, actor, { agreementId: id }),
  };
}

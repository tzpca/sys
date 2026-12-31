import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso, todayUtc } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { partyVisibleTo } from "../parties/service.js";
import { canMutateOperations } from "../vault/rbac.js";
import { requireOperationsView, requireOperationsWrite } from "./rbac.js";

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function coiStatus(row: Record<string, unknown>, today = todayUtc()): string {
  if (row.superseded_by_coi_id) return "superseded";
  if (String(row.effective_date) > today) return "upcoming";
  if (String(row.expiry_date) < today) return "expired";
  if (String(row.expiry_date) <= addDays(today, 30)) return "expiring";
  return "valid";
}

async function mapCoi(db: DbAdapter, row: Record<string, unknown>) {
  const party = row.insured_party_id
    ? await db.get<{ display_name: string }>("SELECT display_name FROM parties WHERE id = ?", [row.insured_party_id])
    : undefined;
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    insuredPartyId: row.insured_party_id,
    insuredPartyName: party?.display_name ?? null,
    holderName: row.holder_name,
    assetId: row.asset_id,
    spaceId: row.space_id,
    agreementId: row.agreement_id,
    insurer: row.insurer,
    policyNumber: row.policy_number,
    coverageType: row.coverage_type,
    coverageAmountCents: row.coverage_amount_cents === null ? null : Number(row.coverage_amount_cents),
    currency: row.currency,
    effectiveDate: row.effective_date,
    expiryDate: row.expiry_date,
    vaultDocumentId: row.vault_document_id,
    supersedesCoiId: row.supersedes_coi_id,
    supersededByCoiId: row.superseded_by_coi_id,
    status: coiStatus(row),
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadCoi(db: DbAdapter, actor: AuthUser, id: string) {
  requireOperationsView(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM cois WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

export async function listCois(db: DbAdapter, actor: AuthUser, page: PageQuery, filters: { holdingEntityId?: string; partyId?: string }) {
  requireOperationsView(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.holdingEntityId) {
    clauses.push("holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.partyId) {
    clauses.push("insured_party_id = ?");
    params.push(filters.partyId);
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cois WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM cois WHERE ${where} ORDER BY expiry_date LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  const items = [];
  for (const row of rows) items.push(await mapCoi(db, row));
  return pageResult(items, Number(total?.n ?? 0), page);
}

export async function getCoi(db: DbAdapter, actor: AuthUser, id: string) {
  return mapCoi(db, await loadCoi(db, actor, id));
}

async function insertCoi(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  input: Record<string, unknown>,
  vaultDocumentId: string | null,
  supersedes: string | null,
) {
  if (String(input.expiryDate) < String(input.effectiveDate)) throw badRequest("expiryDate must be on or after effectiveDate");
  if (!(await partyVisibleTo(db, actor, String(input.insuredPartyId)))) throw notFound();
  if (vaultDocumentId) {
    const doc = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM vault_documents WHERE id = ?", [vaultDocumentId]);
    if (!doc || doc.holding_entity_id !== holdingEntityId) throw badRequest("Certificate document must belong to the same Holding Entity");
  }
  if (input.assetId) {
    const asset = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [input.assetId]);
    if (!asset || asset.holding_entity_id !== holdingEntityId) throw badRequest("Asset must belong to the same Holding Entity");
  }
  if (input.spaceId) {
    const space = await db.get<{ holding_entity_id: string }>(
      "SELECT a.holding_entity_id FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?",
      [input.spaceId],
    );
    if (!space || space.holding_entity_id !== holdingEntityId) throw badRequest("Space must belong to the same Holding Entity");
  }
  if (input.agreementId) {
    const agreement = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM agreements WHERE id = ?", [input.agreementId]);
    if (!agreement || agreement.holding_entity_id !== holdingEntityId) throw badRequest("Agreement must belong to the same Holding Entity");
  }
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO cois (
      id, holding_entity_id, insured_party_id, holder_name, asset_id, space_id, agreement_id, insurer, policy_number,
      coverage_type, coverage_amount_cents, currency, effective_date, expiry_date, vault_document_id,
      supersedes_coi_id, superseded_by_coi_id, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
    [
      id, holdingEntityId, input.insuredPartyId, input.holderName ?? null, input.assetId ?? null, input.spaceId ?? null,
      input.agreementId ?? null, input.insurer, input.policyNumber, input.coverageType ?? null,
      input.coverageAmountCents ?? null, input.currency ?? "CAD", input.effectiveDate, input.expiryDate,
      vaultDocumentId, supersedes, now, now,
    ],
  );
  return id;
}

export async function createCoi(db: DbAdapter, actor: AuthUser, input: Record<string, unknown>, correlationId: string) {
  requireOperationsWrite(actor);
  const holdingEntityId = String(input.holdingEntityId);
  assertEntityVisible(actor, holdingEntityId);
  const id = await insertCoi(db, actor, holdingEntityId, input, (input.vaultDocumentId as string | null) ?? null, null);
  await writeAudit(db, {
    actor, action: "operations.coi.create", targetType: "coi", targetId: id,
    holdingEntityId, category: "operations",
    after: { policyNumber: input.policyNumber, expiryDate: input.expiryDate }, correlationId,
  });
  return getCoi(db, actor, id);
}

export async function createCoiFromApproval(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  vaultDocumentId: string,
  input: Record<string, unknown>,
  correlationId: string,
) {
  if (!canMutateOperations(actor.role) && actor.role !== "accountant_bookkeeper") {
    requireOperationsWrite(actor);
  }
  const id = await insertCoi(db, actor, holdingEntityId, input, vaultDocumentId, (input.supersedesCoiId as string | null) ?? null);
  if (input.supersedesCoiId) {
    await db.run("UPDATE cois SET superseded_by_coi_id = ?, version = version + 1, updated_at = ? WHERE id = ?", [
      id, nowIso(), input.supersedesCoiId,
    ]);
  }
  await writeAudit(db, {
    actor, action: "operations.coi.create", targetType: "coi", targetId: id,
    holdingEntityId, category: "operations",
    after: { policyNumber: input.policyNumber, vaultDocumentId }, correlationId,
  });
  return getCoi(db, actor, id);
}

export async function patchCoi(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Record<string, unknown> & { expectedVersion: number },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadCoi(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This certificate was changed by someone else.", "stale_version");
  await db.run(
    `UPDATE cois SET holder_name = COALESCE(?, holder_name), insurer = COALESCE(?, insurer),
       coverage_type = COALESCE(?, coverage_type), version = version + 1, updated_at = ? WHERE id = ?`,
    [input.holderName ?? null, input.insurer ?? null, input.coverageType ?? null, nowIso(), id],
  );
  await writeAudit(db, {
    actor, action: "operations.coi.update", targetType: "coi", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    before: { insurer: row.insurer }, after: { insurer: input.insurer ?? row.insurer }, correlationId,
  });
  return getCoi(db, actor, id);
}

export async function renewCoi(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: Record<string, unknown> & { expectedVersion: number },
  correlationId: string,
) {
  requireOperationsWrite(actor);
  const row = await loadCoi(db, actor, id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This certificate was changed by someone else.", "stale_version");
  if (row.superseded_by_coi_id) throw conflict("This certificate was already renewed");
  const createdId = await insertCoi(
    db,
    actor,
    String(row.holding_entity_id),
    {
      insuredPartyId: input.insuredPartyId ?? row.insured_party_id,
      holderName: input.holderName ?? row.holder_name,
      assetId: input.assetId ?? row.asset_id,
      spaceId: input.spaceId ?? row.space_id,
      agreementId: input.agreementId ?? row.agreement_id,
      insurer: input.insurer ?? row.insurer,
      policyNumber: input.policyNumber ?? row.policy_number,
      coverageType: input.coverageType ?? row.coverage_type,
      coverageAmountCents: input.coverageAmountCents ?? row.coverage_amount_cents,
      currency: input.currency ?? row.currency,
      effectiveDate: input.effectiveDate,
      expiryDate: input.expiryDate,
    },
    (input.vaultDocumentId as string | null) ?? null,
    id,
  );
  await db.run("UPDATE cois SET superseded_by_coi_id = ?, version = version + 1, updated_at = ? WHERE id = ?", [createdId, nowIso(), id]);
  await writeAudit(db, {
    actor, action: "operations.coi.renew", targetType: "coi", targetId: createdId,
    holdingEntityId: String(row.holding_entity_id), category: "operations",
    after: { supersedes: id, expiryDate: input.expiryDate }, correlationId,
  });
  return getCoi(db, actor, createdId);
}

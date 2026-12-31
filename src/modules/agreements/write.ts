import type { DbAdapter } from "../../db/adapter.js";
import { stringifyJson } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { assertCents, assertCurrency } from "../../money.js";
import { assertEntityVisible } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";
import { assertExclusiveAvailability } from "./occupancy.js";
import { loadAgreementDetail } from "./read.js";

async function nextCode(db: DbAdapter): Promise<string> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreements");
  return `AGR-${String(Number(row?.n ?? 0) + 1).padStart(4, "0")}`;
}

async function assertSpacesBelong(
  db: DbAdapter,
  holdingEntityId: string,
  spaceIds: string[],
): Promise<void> {
  for (const spaceId of spaceIds) {
    const row = await db.get<{ holding_entity_id: string }>(
      `SELECT a.holding_entity_id FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?`,
      [spaceId],
    );
    if (!row) {
      throw badRequest("Unknown space");
    }
    if (row.holding_entity_id !== holdingEntityId) {
      throw badRequest("All spaces must belong to the agreement holding entity");
    }
  }
}

async function writeEvent(
  db: DbAdapter,
  agreementId: string,
  actor: AuthUser,
  eventType: string,
  summary: string,
  payload: unknown,
): Promise<void> {
  await db.run(
    `INSERT INTO agreement_events (id, agreement_id, event_type, actor_user_id, summary, payload_json, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [newId(), agreementId, eventType, actor.id, summary, stringifyJson(payload), nowIso()],
  );
}

export async function createAgreement(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    code?: string;
    spaceIds: string[];
    parties: Array<{ partyId: string; role: string }>;
    startDate: string;
    endDate?: string | null;
    baseRentCents: number;
    currency?: string;
    depositCents: number;
    escalationType?: string;
    escalationValue?: unknown;
    nnnCamClauses?: unknown;
    notes?: string | null;
    activate?: boolean;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_agreements");
  assertEntityVisible(actor, input.holdingEntityId);
  const entity = await db.get("SELECT id FROM holding_entities WHERE id = ?", [input.holdingEntityId]);
  if (!entity) {
    throw badRequest("Unknown holding entity");
  }
  assertCents(input.baseRentCents, "baseRentCents");
  assertCents(input.depositCents, "depositCents");
  const currency = assertCurrency(input.currency);
  await assertSpacesBelong(db, input.holdingEntityId, input.spaceIds);
  for (const party of input.parties) {
    const found = await db.get("SELECT id FROM parties WHERE id = ?", [party.partyId]);
    if (!found) {
      throw badRequest("Unknown party");
    }
    const inScope = await db.get(
      `SELECT party_id FROM party_roles WHERE party_id = ? AND holding_entity_id = ?
       UNION
       SELECT ap.party_id FROM agreement_parties ap
       JOIN agreements a ON a.id = ap.agreement_id
       WHERE ap.party_id = ? AND a.holding_entity_id = ?`,
      [party.partyId, input.holdingEntityId, party.partyId, input.holdingEntityId],
    );
    if (!inScope) {
      throw badRequest("Party is not in the agreement holding entity scope");
    }
  }
  return db.transaction(async (tx) => {
    const { assertSpaceLeasable } = await import("../atlas/occupancy-lineage.js");
    for (const spaceId of input.spaceIds) {
      await assertSpaceLeasable(tx, spaceId, input.startDate, input.endDate ?? null);
    }
    if (input.activate) {
      await assertExclusiveAvailability(tx, input.spaceIds, input.startDate, input.endDate ?? null);
    }
    const id = newId();
    const now = nowIso();
    const code = input.code?.trim() || (await nextCode(tx));
    const existingCode = await tx.get("SELECT id FROM agreements WHERE code = ?", [code]);
    if (existingCode) {
      throw conflict("Agreement code already exists");
    }
    const status = input.activate ? "active" : "draft";
    await tx.run(
      `INSERT INTO agreements (
        id, holding_entity_id, code, status, current_version_number, start_date, end_date,
        move_out_date, termination_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, NULL, NULL, ?, ?)`,
      [id, input.holdingEntityId, code, status, input.startDate, input.endDate ?? null, now, now],
    );
    await tx.run(
      `INSERT INTO agreement_versions (
        id, agreement_id, version_number, change_type, effective_date, start_date, end_date,
        base_rent_cents, currency, deposit_cents, escalation_type, escalation_value_json,
        nnn_cam_clauses_json, notes, created_by, created_at
      ) VALUES (?, ?, 1, 'initial', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        id,
        input.startDate,
        input.startDate,
        input.endDate ?? null,
        input.baseRentCents,
        currency,
        input.depositCents,
        input.escalationType ?? "none",
        stringifyJson(input.escalationValue ?? null),
        stringifyJson(input.nnnCamClauses ?? null),
        input.notes ?? null,
        actor.id,
        now,
      ],
    );
    for (const spaceId of input.spaceIds) {
      await tx.run("INSERT INTO agreement_spaces (agreement_id, space_id) VALUES (?, ?)", [id, spaceId]);
    }
    const { recordAgreementFootprints } = await import("../atlas/versions.js");
    await recordAgreementFootprints(tx, id, input.spaceIds, false);
    for (const party of input.parties) {
      await tx.run(
        "INSERT INTO agreement_parties (agreement_id, party_id, role) VALUES (?, ?, ?)",
        [id, party.partyId, party.role],
      );
    }
    await writeEvent(tx, id, actor, input.activate ? "activated" : "drafted", `Agreement ${code} ${status}`, {
      status,
    });
    const created = await loadAgreementDetail(tx, id);
    await writeAudit(tx, {
      actor,
      action: input.activate ? "agreement.activate" : "agreement.create",
      targetType: "agreement",
      targetId: id,
      holdingEntityId: input.holdingEntityId,
      category: "leasing",
      after: created,
      correlationId,
    });
    return created;
  });
}

export async function activateAgreement(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_agreements");
  const existing = await loadAgreementDetail(db, id);
  assertEntityVisible(actor, String(existing.holdingEntityId));
  if (existing.status !== "draft") {
    throw conflict("Only draft agreements can be activated");
  }
  return db.transaction(async (tx) => {
    await assertExclusiveAvailability(
      tx,
      existing.spaces.map((space) => String(space.id)),
      String(existing.startDate),
      (existing.endDate as string | null) ?? null,
      id,
    );
    await tx.run("UPDATE agreements SET status = 'active', updated_at = ? WHERE id = ?", [nowIso(), id]);
    await writeEvent(tx, id, actor, "activated", `Agreement ${existing.code} activated`, { status: "active" });
    const updated = await loadAgreementDetail(tx, id);
    await writeAudit(tx, {
      actor,
      action: "agreement.activate",
      targetType: "agreement",
      targetId: id,
      holdingEntityId: String(existing.holdingEntityId),
      category: "leasing",
      before: existing,
      after: updated,
      correlationId,
    });
    return updated;
  });
}

export async function amendAgreement(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: {
    effectiveDate: string;
    changeType: "amendment" | "escalation" | "renewal";
    endDate?: string | null;
    baseRentCents?: number;
    currency?: string;
    depositCents?: number;
    escalationType?: string;
    escalationValue?: unknown;
    nnnCamClauses?: unknown;
    notes?: string | null;
    reason: string;
  },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_agreements");
  const existing = await loadAgreementDetail(db, id);
  assertEntityVisible(actor, String(existing.holdingEntityId));
  if (existing.status !== "active") {
    throw conflict("Only active agreements can be amended");
  }
  const current = existing.currentVersion;
  if (!current) {
    throw notFound("Current agreement version not found");
  }
  if (input.baseRentCents !== undefined) {
    assertCents(input.baseRentCents, "baseRentCents");
  }
  if (input.depositCents !== undefined) {
    assertCents(input.depositCents, "depositCents");
  }
  const nextEnd = input.endDate === undefined ? current.endDate : input.endDate;
  return db.transaction(async (tx) => {
    await assertExclusiveAvailability(
      tx,
      existing.spaces.map((space) => String(space.id)),
      String(existing.startDate),
      (nextEnd as string | null) ?? null,
      id,
      { allowRetiredContinuing: true },
    );
    const versionNumber = existing.currentVersionNumber + 1;
    const now = nowIso();
    await tx.run(
      `INSERT INTO agreement_versions (
        id, agreement_id, version_number, change_type, effective_date, start_date, end_date,
        base_rent_cents, currency, deposit_cents, escalation_type, escalation_value_json,
        nnn_cam_clauses_json, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        id,
        versionNumber,
        input.changeType,
        input.effectiveDate,
        current.startDate,
        nextEnd,
        input.baseRentCents ?? current.baseRentCents,
        input.currency ? assertCurrency(input.currency) : current.currency,
        input.depositCents ?? current.depositCents,
        input.escalationType ?? current.escalationType,
        stringifyJson(input.escalationValue === undefined ? current.escalationValue : input.escalationValue),
        stringifyJson(input.nnnCamClauses === undefined ? current.nnnCamClauses : input.nnnCamClauses),
        input.notes === undefined ? current.notes : input.notes,
        actor.id,
        now,
      ],
    );
    await tx.run(
      "UPDATE agreements SET current_version_number = ?, end_date = ?, updated_at = ? WHERE id = ?",
      [versionNumber, nextEnd, now, id],
    );
    await writeEvent(tx, id, actor, input.changeType, input.reason, {
      versionNumber,
      changeType: input.changeType,
    });
    const updated = await loadAgreementDetail(tx, id);
    await writeAudit(tx, {
      actor,
      action: "agreement.amend",
      targetType: "agreement",
      targetId: id,
      holdingEntityId: String(existing.holdingEntityId),
      category: "leasing",
      before: existing,
      after: updated,
      correlationId,
    });
    return updated;
  });
}

export async function terminateAgreement(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { moveOutDate: string; reason: string; status?: "terminated" | "settled" },
  correlationId: string,
) {
  requireCapability(actor.role, "mutate_agreements");
  const existing = await loadAgreementDetail(db, id);
  assertEntityVisible(actor, String(existing.holdingEntityId));
  if (existing.status !== "active" && existing.status !== "draft") {
    throw conflict("Agreement is already closed");
  }
  return db.transaction(async (tx) => {
    const status = input.status ?? "terminated";
    await tx.run(
      `UPDATE agreements SET status = ?, move_out_date = ?, termination_reason = ?, end_date = ?, updated_at = ?
       WHERE id = ?`,
      [status, input.moveOutDate, input.reason, input.moveOutDate, nowIso(), id],
    );
    await writeEvent(tx, id, actor, status, input.reason, { moveOutDate: input.moveOutDate, status });
    const updated = await loadAgreementDetail(tx, id);
    await writeAudit(tx, {
      actor,
      action: "agreement.terminate",
      targetType: "agreement",
      targetId: id,
      holdingEntityId: String(existing.holdingEntityId),
      category: "leasing",
      before: existing,
      after: updated,
      correlationId,
    });
    return updated;
  });
}

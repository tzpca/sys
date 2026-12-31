import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import { pageResult, type PageQuery } from "../../http.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { accountByCode, ensureBook, systemAccount } from "./books.js";
import { CHARGE_TYPES, incomeCodeForCharge, type ChargeType } from "./defaults.js";
import { assertIsoDate, wholeYearsElapsed } from "./dates.js";
import { applyPercentBps, assertPositiveCents } from "./money-parse.js";
import { postJournalEntry } from "./posting.js";
import { requireLedgerCapability } from "./rbac.js";
import { entryIsReversed } from "./reversals.js";
import { writeAudit } from "../audit/service.js";
import { utcToday } from "../atlas/dates.js";
import { inheritedRecordMatchesSpace } from "../atlas/lineage.js";
import { subCents } from "../../money.js";

export interface ChargePreviewInput {
  agreementId: string;
  chargeType: string;
  serviceStart: string;
  serviceEnd: string;
  dueDate: string;
  amountCents?: number;
  overrideReason?: string;
  description?: string;
}

async function loadAgreement(db: DbAdapter, agreementId: string) {
  const agreement = await db.get<Record<string, unknown>>("SELECT * FROM agreements WHERE id = ?", [agreementId]);
  if (!agreement) throw notFound("Agreement not found");
  return agreement;
}

async function applicableVersion(db: DbAdapter, agreementId: string, periodStart: string) {
  const versions = await db.all<Record<string, unknown>>(
    "SELECT * FROM agreement_versions WHERE agreement_id = ? ORDER BY version_number",
    [agreementId],
  );
  if (versions.length === 0) throw badRequest("Agreement has no versions");
  const eligible = versions.filter((row) => String(row.effective_date) <= periodStart);
  if (eligible.length === 0) return versions[0];
  eligible.sort((a, b) => {
    const dateCmp = String(b.effective_date).localeCompare(String(a.effective_date));
    if (dateCmp !== 0) return dateCmp;
    return Number(b.version_number) - Number(a.version_number);
  });
  return eligible[0];
}

function escalationAmount(version: Record<string, unknown>, periodStart: string): {
  amountCents: number;
  cpiRateMissing: boolean;
  n: number;
} {
  const base = Number(version.base_rent_cents);
  const type = String(version.escalation_type);
  const value = (parseJsonColumn(version.escalation_value_json) ?? {}) as { amountCents?: number; percentBps?: number };
  const n = wholeYearsElapsed(String(version.effective_date), periodStart);
  if (type === "none") return { amountCents: base, cpiRateMissing: false, n };
  if (type === "fixed_amount") {
    return { amountCents: base + n * Number(value.amountCents ?? 0), cpiRateMissing: false, n };
  }
  if (type === "fixed_percent" || type === "cpi") {
    if (type === "cpi" && (value.percentBps === undefined || value.percentBps === null)) {
      return { amountCents: base, cpiRateMissing: true, n };
    }
    let amount = base;
    const bps = Number(value.percentBps ?? 0);
    for (let i = 0; i < n; i += 1) {
      amount = applyPercentBps(amount, bps);
    }
    return { amountCents: amount, cpiRateMissing: false, n };
  }
  return { amountCents: base, cpiRateMissing: false, n };
}

export async function previewCharge(db: DbAdapter, actor: AuthUser, input: ChargePreviewInput) {
  requireLedgerCapability(actor.role, "post_charges");
  const agreement = await loadAgreement(db, input.agreementId);
  assertEntityVisible(actor, String(agreement.holding_entity_id));
  if (!CHARGE_TYPES.includes(input.chargeType as ChargeType)) throw badRequest("Invalid charge type");
  const serviceStart = assertIsoDate(input.serviceStart, "serviceStart");
  const version = await applicableVersion(db, input.agreementId, serviceStart);
  const derived = input.chargeType === "rent"
    ? escalationAmount(version, serviceStart)
    : { amountCents: Number(input.amountCents ?? 0), cpiRateMissing: false, n: 0 };
  const amountCents = input.amountCents ?? derived.amountCents;
  return {
    agreementId: input.agreementId,
    holdingEntityId: agreement.holding_entity_id,
    agreementVersionId: version.id,
    chargeType: input.chargeType,
    previewAmountCents: derived.amountCents,
    amountCents,
    cpiRateMissing: derived.cpiRateMissing,
    yearsElapsed: derived.n,
    currency: version.currency,
    informational: input.chargeType === "deposit_due",
    lines: input.chargeType === "deposit_due" ? [] : [
      { accountCode: "1100", debitCents: amountCents, creditCents: 0 },
      { accountCode: incomeCodeForCharge(input.chargeType as ChargeType), debitCents: 0, creditCents: amountCents },
    ],
  };
}

export async function postCharge(
  db: DbAdapter,
  actor: AuthUser,
  input: ChargePreviewInput,
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireLedgerCapability(actor.role, "post_charges");
  const preview = await previewCharge(db, actor, input);
  if (preview.cpiRateMissing && input.amountCents === undefined) {
    throw badRequest("CPI rate is missing; enter the charge amount explicitly");
  }
  const amountCents = input.amountCents ?? preview.previewAmountCents;
  if (amountCents !== preview.previewAmountCents && !input.overrideReason?.trim() && input.chargeType === "rent") {
    throw badRequest("Override requires a reason");
  }
  if (input.chargeType !== "rent" && input.amountCents === undefined) {
    throw badRequest("amountCents is required for this charge type");
  }
  assertPositiveCents(amountCents, "amountCents");
  const agreement = await loadAgreement(db, input.agreementId);
  const holdingEntityId = String(agreement.holding_entity_id);
  const book = await ensureBook(db, actor, holdingEntityId, String(preview.currency), correlationId);
  const occupant = await db.get<{ party_id: string }>(
    "SELECT party_id FROM agreement_parties WHERE agreement_id = ? AND role = 'occupant' LIMIT 1",
    [input.agreementId],
  );
  const space = await db.get<{ space_id: string }>(
    "SELECT space_id FROM agreement_spaces WHERE agreement_id = ? LIMIT 1",
    [input.agreementId],
  );
  const spaceRow = space
    ? await db.get<{ asset_id: string }>("SELECT asset_id FROM spaces WHERE id = ?", [space.space_id])
    : undefined;
  const chargeId = newId();
  let journalEntryId: string | null = null;
  if (input.chargeType !== "deposit_due") {
    const ar = await systemAccount(db, book.id, "accounts_receivable");
    const income = await accountByCode(db, book.id, incomeCodeForCharge(input.chargeType as ChargeType));
    const entry = await postJournalEntry(
      db,
      actor,
      {
        holdingEntityId,
        postingDate: input.dueDate,
        memo: input.description ?? `${input.chargeType} charge`,
        sourceType: "charge",
        currency: book.currency,
        partyId: occupant?.party_id ?? null,
        agreementId: input.agreementId,
        agreementVersionId: String(preview.agreementVersionId),
        assetId: spaceRow?.asset_id ?? null,
        spaceId: space?.space_id ?? null,
        sourceDocumentType: "charge",
        sourceDocumentId: chargeId,
        idempotencyRecordId,
        lines: [
          { accountId: String(ar.id), debitCents: amountCents, creditCents: 0 },
          { accountId: String(income.id), debitCents: 0, creditCents: amountCents },
        ],
      },
      correlationId,
    );
    journalEntryId = entry.id;
  }
  await db.run(
    `INSERT INTO charges (
      id, holding_entity_id, agreement_id, agreement_version_id, party_id, space_id, charge_type, amount_cents,
      currency, service_start, service_end, due_date, description, override_reason, journal_entry_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      chargeId, holdingEntityId, input.agreementId, preview.agreementVersionId, occupant?.party_id ?? null,
      space?.space_id ?? null, input.chargeType, amountCents, book.currency, input.serviceStart, input.serviceEnd,
      input.dueDate, input.description ?? null, input.overrideReason ?? null, journalEntryId, nowIso(),
    ],
  );
  if (input.chargeType === "deposit_due") {
    await writeAudit(db, {
      actor,
      action: "ledger.charge.deposit_due",
      targetType: "charge",
      targetId: chargeId,
      holdingEntityId,
      category: "financial",
      after: { agreementId: input.agreementId, amountCents, chargeType: "deposit_due" },
      correlationId,
    });
  }
  return getCharge(db, actor, chargeId);
}

export async function chargeIsReversed(db: DbAdapter, chargeId: string): Promise<boolean> {
  const charge = await db.get<{ journal_entry_id: string | null }>(
    "SELECT journal_entry_id FROM charges WHERE id = ?",
    [chargeId],
  );
  return entryIsReversed(db, charge?.journal_entry_id);
}

export async function chargeOpenAmount(db: DbAdapter, chargeId: string): Promise<number> {
  const charge = await db.get<{ amount_cents: number; charge_type: string; journal_entry_id: string | null }>(
    "SELECT amount_cents, charge_type, journal_entry_id FROM charges WHERE id = ?",
    [chargeId],
  );
  if (!charge || charge.charge_type === "deposit_due") return 0;
  if (await entryIsReversed(db, charge.journal_entry_id)) return 0;
  const allocated = await db.get<{ n: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payment_allocations
     WHERE charge_id = ? AND reversed_by_entry_id IS NULL`,
    [chargeId],
  );
  return subCents(Number(charge.amount_cents), Number(allocated?.n ?? 0));
}

export async function chargeStatus(db: DbAdapter, chargeId: string): Promise<"open" | "partially_paid" | "paid" | "informational" | "reversed"> {
  const charge = await db.get<{ amount_cents: number; charge_type: string }>(
    "SELECT amount_cents, charge_type FROM charges WHERE id = ?",
    [chargeId],
  );
  if (!charge) throw notFound();
  if (charge.charge_type === "deposit_due") return "informational";
  if (await chargeIsReversed(db, chargeId)) return "reversed";
  const open = await chargeOpenAmount(db, chargeId);
  if (open <= 0) return "paid";
  if (open < Number(charge.amount_cents)) return "partially_paid";
  return "open";
}

function mapCharge(row: Record<string, unknown>, status: string, openCents: number) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    agreementId: row.agreement_id,
    agreementVersionId: row.agreement_version_id,
    partyId: row.party_id,
    spaceId: row.space_id,
    chargeType: row.charge_type,
    amountCents: Number(row.amount_cents),
    openCents,
    currency: row.currency,
    serviceStart: row.service_start,
    serviceEnd: row.service_end,
    dueDate: row.due_date,
    description: row.description,
    overrideReason: row.override_reason,
    journalEntryId: row.journal_entry_id,
    status,
    createdAt: row.created_at,
  };
}

export async function listCharges(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: { holdingEntityId?: string; agreementId?: string; partyId?: string; assetId?: string; spaceId?: string },
) {
  requireLedgerCapability(actor.role, "ledger_view");
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.agreementId) {
    clauses.push("agreement_id = ?");
    params.push(filters.agreementId);
  }
  if (filters.partyId) {
    clauses.push("party_id = ?");
    params.push(filters.partyId);
  }
  if (filters.assetId) {
    clauses.push(`(
      space_id IN (SELECT id FROM spaces WHERE asset_id = ?)
      OR agreement_id IN (
        SELECT x.agreement_id FROM agreement_spaces x
        JOIN spaces s ON s.id = x.space_id WHERE s.asset_id = ?
      )
    )`);
    params.push(filters.assetId, filters.assetId);
  }
  const where = clauses.join(" AND ");
  const candidates = await db.all<Record<string, unknown>>(
    `SELECT * FROM charges WHERE ${where} ORDER BY due_date, created_at`,
    params,
  );
  const rows = [];
  const seen = new Set<string>();
  if (filters.spaceId) {
    const { descendantIds } = await import("../atlas/lineage.js");
    const related = [filters.spaceId, ...(await descendantIds(db, filters.spaceId))];
    const relatedSet = new Set(related);
    const cutoff = utcToday();
    for (const row of candidates) {
      const chargeId = String(row.id);
      if (seen.has(chargeId)) continue;
      const recorded = (row.space_id as string | null) ?? null;
      let matched = recorded != null && relatedSet.has(recorded);
      if (!matched && row.agreement_id) {
        for (const spaceId of related) {
          const direct = await db.get("SELECT space_id FROM agreement_spaces WHERE agreement_id = ? AND space_id = ?", [
            row.agreement_id,
            spaceId,
          ]);
          if (direct) {
            matched = true;
            break;
          }
          if (await inheritedRecordMatchesSpace(db, spaceId, String(row.agreement_id), recorded, cutoff)) {
            matched = true;
            break;
          }
        }
      } else if (!matched) {
        for (const spaceId of related) {
          if (await inheritedRecordMatchesSpace(db, spaceId, (row.agreement_id as string | null) ?? null, recorded, cutoff)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) continue;
      seen.add(chargeId);
      rows.push(row);
    }
  } else {
    for (const row of candidates) {
      const chargeId = String(row.id);
      if (seen.has(chargeId)) continue;
      seen.add(chargeId);
      rows.push(row);
    }
  }
  const pageRows = rows.slice(page.offset, page.offset + page.limit);
  const items = [];
  for (const row of pageRows) {
    items.push(mapCharge(row, await chargeStatus(db, String(row.id)), await chargeOpenAmount(db, String(row.id))));
  }
  return pageResult(items, rows.length, page);
}

export async function getCharge(db: DbAdapter, actor: AuthUser, id: string) {
  requireLedgerCapability(actor.role, "ledger_view");
  const row = await db.get<Record<string, unknown>>("SELECT * FROM charges WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return mapCharge(row, await chargeStatus(db, id), await chargeOpenAmount(db, id));
}

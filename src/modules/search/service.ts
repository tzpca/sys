import type { DbAdapter } from "../../db/adapter.js";
import { entityFilterSql, visibleEntityIds } from "../../scope.js";
import { permittedActions, requireCapability } from "../auth/rbac.js";
import type { AuthUser } from "../auth/types.js";

const KIND_ORDER = [
  "agreement",
  "space",
  "asset",
  "party",
  "work_order",
  "document",
  "payment",
  "journal_entry",
  "coi",
] as const;

export interface SearchHit {
  kind: string;
  id: string;
  label: string;
  sublabel?: string;
  retired: boolean;
  href: string;
  score: number;
}

function scoreMatch(query: string, ...fields: Array<string | null | undefined>): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  let best = 0;
  for (const field of fields) {
    const value = (field ?? "").toLowerCase();
    if (!value) continue;
    if (value === q) best = Math.max(best, 400);
    else if (value.startsWith(q)) best = Math.max(best, 300);
    else if (value.split(/[\s/_-]+/).some((part) => part.startsWith(q))) best = Math.max(best, 200);
    else if (value.includes(q)) best = Math.max(best, 100);
  }
  return best;
}

function rank(hits: SearchHit[]): SearchHit[] {
  return hits
    .map((hit) => ({ ...hit, score: hit.score > 0 ? hit.score : 1 }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const kind = KIND_ORDER.indexOf(a.kind as (typeof KIND_ORDER)[number]) - KIND_ORDER.indexOf(b.kind as (typeof KIND_ORDER)[number]);
      if (kind !== 0) return kind;
      return a.label.localeCompare(b.label);
    });
}

function takeTop<T>(rows: T[], score: (row: T) => number, limit = 20): T[] {
  return [...rows].sort((a, b) => score(b) - score(a)).slice(0, limit);
}

export async function searchRecords(db: DbAdapter, actor: AuthUser, q: string, includeRetired = false) {
  requireCapability(actor.role, "view");
  const query = q.trim().toLowerCase();
  const like = `%${query}%`;
  const assetFilter = entityFilterSql(actor, "holding_entity_id");
  const assets = query
    ? await db.all<Record<string, unknown>>(
        `SELECT id, name, address FROM assets
         WHERE ${assetFilter.sql} AND (LOWER(name) LIKE ? OR LOWER(COALESCE(address, '')) LIKE ?)
         ORDER BY name`,
        [...assetFilter.params, like, like],
      )
    : [];
  const spaceFilter = entityFilterSql(actor, "a.holding_entity_id");
  const spaces = query
    ? await db.all<Record<string, unknown>>(
        `SELECT s.id, s.code, s.name, s.space_type, s.status FROM spaces s
         JOIN assets a ON a.id = s.asset_id
         WHERE ${spaceFilter.sql} ${includeRetired ? "" : "AND s.status != 'retired'"} AND (
           LOWER(s.code) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(s.space_type) LIKE ?
         ) ORDER BY s.code`,
        [...spaceFilter.params, like, like, like],
      )
    : [];
  const roleFilter = entityFilterSql(actor, "r.holding_entity_id");
  const parties = query
    ? await db.all<Record<string, unknown>>(
        `SELECT DISTINCT p.id, p.display_name, p.email, r.role FROM parties p
         LEFT JOIN party_roles r ON r.party_id = p.id AND ${roleFilter.sql}
         WHERE LOWER(p.display_name) LIKE ? OR LOWER(COALESCE(p.email, '')) LIKE ?
           OR LOWER(COALESCE(r.role, '')) LIKE ?
         ORDER BY p.display_name`,
        [...roleFilter.params, like, like, like],
      )
    : [];
  const visible = visibleEntityIds(actor);
  const scopedParties: Array<Record<string, unknown>> = [];
  const seenParties = new Set<string>();
  for (const party of parties) {
    const partyId = String(party.id);
    if (seenParties.has(partyId)) {
      const existing = scopedParties.find((row) => String(row.id) === partyId);
      if (existing && party.role) {
        existing.role = [existing.role, party.role].filter(Boolean).join(" ");
      }
      continue;
    }
    if (visible === null) {
      seenParties.add(partyId);
      scopedParties.push(party);
      continue;
    }
    if (visible.length === 0) continue;
    const placeholders = visible.map(() => "?").join(", ");
    const hit = await db.get(
      `SELECT id FROM party_roles WHERE party_id = ? AND holding_entity_id IN (${placeholders})
       UNION
       SELECT ap.party_id FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
       WHERE ap.party_id = ? AND a.holding_entity_id IN (${placeholders})`,
      [party.id, ...visible, party.id, ...visible],
    );
    if (hit) {
      seenParties.add(partyId);
      scopedParties.push(party);
    }
  }
  const agreementFilter = entityFilterSql(actor, "holding_entity_id");
  const agreements = query
    ? await db.all<Record<string, unknown>>(
        `SELECT id, code, status FROM agreements
         WHERE ${agreementFilter.sql} AND (LOWER(code) LIKE ? OR LOWER(status) LIKE ?)
         ORDER BY code`,
        [...agreementFilter.params, like, like],
      )
    : [];
  const payments = await searchPayments(db, actor, query, like);
  const journalEntries = await searchEntries(db, actor, query, like);
  const documents = await searchDocuments(db, actor, query, like);
  const workOrders = await searchWorkOrders(db, actor, query, like);
  const cois = await searchCois(db, actor, query, like);

  const rankedAssets = takeTop(assets, (row) => scoreMatch(query, String(row.name), String(row.address ?? "")));
  const rankedSpaces = takeTop(spaces, (row) => scoreMatch(query, String(row.code), String(row.name), String(row.space_type)));
  const rankedParties = takeTop(scopedParties, (row) => scoreMatch(query, String(row.display_name), String(row.email ?? ""), String(row.role ?? "")));
  const rankedAgreements = takeTop(agreements, (row) => scoreMatch(query, String(row.code), String(row.status)));
  const grouped = {
    assets: rankedAssets.map((row) => ({ id: row.id, name: row.name, address: row.address, href: `/assets/${row.id}` })),
    spaces: rankedSpaces.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      spaceType: row.space_type,
      status: row.status,
      retired: row.status === "retired",
      href: `/spaces/${row.id}`,
      mapHref: `/assets/atlas?select=space:${row.id}`,
    })),
    parties: rankedParties.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      email: row.email,
      href: `/parties/${row.id}`,
    })),
    agreements: rankedAgreements.map((row) => ({
      id: row.id,
      code: row.code,
      status: row.status,
      href: `/agreements/${row.id}`,
    })),
    payments: takeTop(payments, (row) => scoreMatch(query, String(row.reference ?? ""), String(row.label))),
    journalEntries: takeTop(journalEntries, (row) => scoreMatch(query, String(row.entryNumber), String(row.reference ?? ""))),
    documents: takeTop(documents, (row) => scoreMatch(query, String(row.title), String(row.reference ?? ""), String(row.category ?? ""), String(row.metadata ?? ""))),
    workOrders: takeTop(workOrders, (row) => scoreMatch(query, String(row.number), String(row.title))),
    cois: takeTop(cois, (row) => scoreMatch(query, String(row.policyNumber), String(row.insurer ?? ""))),
  };

  const results = rank([
    ...grouped.agreements.map((row) => ({
      kind: "agreement",
      id: String(row.id),
      label: String(row.code),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.code), String(row.status)),
    })),
    ...grouped.spaces.map((row) => ({
      kind: "space",
      id: String(row.id),
      label: `${row.code} ${row.name}`,
      sublabel: row.retired ? "Retired" : undefined,
      retired: Boolean(row.retired),
      href: row.href,
      score: scoreMatch(query, String(row.code), String(row.name), String(row.spaceType)),
    })),
    ...grouped.assets.map((row) => ({
      kind: "asset",
      id: String(row.id),
      label: String(row.name),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.name), String(row.address ?? "")),
    })),
    ...grouped.parties.map((row) => ({
      kind: "party",
      id: String(row.id),
      label: String(row.displayName),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.displayName), String(row.email ?? ""), String((scopedParties.find((party) => party.id === row.id) as { role?: string } | undefined)?.role ?? "")),
    })),
    ...grouped.workOrders.map((row) => ({
      kind: "work_order",
      id: String(row.id),
      label: `${row.number} ${row.title}`,
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.number), String(row.title)),
    })),
    ...grouped.documents.map((row) => ({
      kind: "document",
      id: String(row.id),
      label: String(row.title || "Untitled file"),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.title), String(row.reference ?? ""), String(row.category ?? ""), String(row.metadata ?? "")),
    })),
    ...grouped.payments.map((row) => ({
      kind: "payment",
      id: String(row.id),
      label: row.reference ? String(row.reference) : String(row.label),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.reference ?? ""), String(row.label)),
    })),
    ...grouped.journalEntries.map((row) => ({
      kind: "journal_entry",
      id: String(row.id),
      label: String(row.entryNumber),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.entryNumber), String(row.reference ?? "")),
    })),
    ...grouped.cois.map((row) => ({
      kind: "coi",
      id: String(row.id),
      label: String(row.policyNumber),
      retired: false,
      href: row.href,
      score: scoreMatch(query, String(row.policyNumber), String(row.insurer ?? "")),
    })),
  ]);

  const allActions = permittedActions(actor.role);
  const preferred = ["New Agreement", "New Asset", "New Space", "New Party", "New Holding Entity", "Upload document"];
  const relevant = query
    ? allActions.filter((action) => action.toLowerCase().includes(query) || synonyms(action).some((item) => item.includes(query)))
    : [...preferred.filter((action) => allActions.includes(action)), ...allActions.filter((action) => !preferred.includes(action))].slice(0, 6);
  const actions = relevant;

  return {
    query: q,
    includeRetired,
    results,
    ...grouped,
    triageWaitingCount: await triageWaitingCount(db, actor),
    actions,
  };
}

function formatCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  return `${negative ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function synonyms(action: string): string[] {
  if (action === "Split space") return ["split"];
  if (action === "Merge spaces") return ["merge"];
  if (action === "Log Payment") return ["payment", "pay"];
  if (action === "Post Charge") return ["charge"];
  if (action === "Record Expense") return ["expense"];
  return [];
}

async function searchDocuments(db: DbAdapter, actor: AuthUser, query: string, like: string) {
  if (!query) return [];
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, title, reference, category, metadata_json FROM vault_documents
     WHERE status = 'active' AND ${filter.sql}
       AND (LOWER(title) LIKE ? OR LOWER(COALESCE(reference, '')) LIKE ? OR LOWER(COALESCE(category, '')) LIKE ? OR LOWER(COALESCE(metadata_json, '')) LIKE ?)
     ORDER BY title`,
    [...filter.params, like, like, like, like],
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    reference: row.reference,
    category: row.category,
    metadata: row.metadata_json,
    href: `/vault/documents/${row.id}`,
  }));
}

async function searchWorkOrders(db: DbAdapter, actor: AuthUser, query: string, like: string) {
  if (!query) return [];
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, number, title FROM work_orders
     WHERE ${filter.sql} AND (LOWER(title) LIKE ? OR LOWER(number) LIKE ?)
     ORDER BY created_at DESC`,
    [...filter.params, like, like],
  );
  return rows.map((row) => ({ id: row.id, number: row.number, title: row.title, href: `/operations/work-orders/${row.id}` }));
}

async function searchCois(db: DbAdapter, actor: AuthUser, query: string, like: string) {
  if (!query) return [];
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, policy_number, insurer FROM cois
     WHERE ${filter.sql} AND (LOWER(policy_number) LIKE ? OR LOWER(insurer) LIKE ?)
     ORDER BY expiry_date`,
    [...filter.params, like, like],
  );
  return rows.map((row) => ({ id: row.id, policyNumber: row.policy_number, insurer: row.insurer, href: `/operations/coi/${row.id}` }));
}

async function triageWaitingCount(db: DbAdapter, actor: AuthUser) {
  if (actor.role === "viewer" || actor.role === "partner_portal" || actor.role === "occupant_portal") return 0;
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT selected_category, detected_category, uploaded_by FROM triage_items WHERE review_state = 'awaiting_review' AND ${filter.sql}`,
    filter.params,
  );
  if (actor.role !== "accountant_bookkeeper") return rows.length;
  return rows.filter((row) => {
    const category = (row.selected_category ?? row.detected_category) as string | null;
    if (!category) return row.uploaded_by === actor.id;
    return ["cheque", "receipt", "vendor_invoice", "bank_statement"].includes(category);
  }).length;
}

async function searchPayments(db: DbAdapter, actor: AuthUser, query: string, like: string) {
  if (!query) return [];
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, reference, amount_cents, payment_date, currency FROM payments
     WHERE ${filter.sql} AND (LOWER(COALESCE(reference, '')) LIKE ? OR LOWER(payment_date) LIKE ?)
     ORDER BY payment_date DESC`,
    [...filter.params, like, like],
  );
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    amountCents: Number(row.amount_cents),
    paymentDate: row.payment_date,
    currency: row.currency,
    label: row.reference
      ? String(row.reference)
      : `Payment · ${row.payment_date} · ${row.currency} ${formatCents(Number(row.amount_cents))}`,
    href: `/ledger/payments/${row.id}`,
  }));
}

async function searchEntries(db: DbAdapter, actor: AuthUser, query: string, like: string) {
  if (!query) return [];
  const filter = entityFilterSql(actor, "holding_entity_id");
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, entry_number, reference FROM journal_entries
     WHERE ${filter.sql} AND (LOWER(COALESCE(reference, '')) LIKE ? OR LOWER(entry_number) LIKE ?)
     ORDER BY posting_date DESC`,
    [...filter.params, like, like],
  );
  return rows.map((row) => ({
    id: row.id,
    entryNumber: row.entry_number,
    reference: row.reference,
    href: `/ledger/entries/${row.id}`,
  }));
}

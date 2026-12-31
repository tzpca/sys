import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import { migrate } from "../../src/db/migrate.js";
import { asInt } from "../../src/db/adapter.js";
import { parseDecimalToCents } from "../../src/modules/ledger/money-parse.js";
import { addCents, subCents } from "../../src/money.js";
import { parsePgInt8, parsePgNumeric } from "../../src/db/numeric.js";
import {
  bootstrapAdmin,
  copyMigrations,
  createTestApp,
  createUser,
  json,
  login,
  openTestDatabase,
  seedPortfolio,
  tableColumns,
} from "./helpers.js";
import { accountByKey, createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

const LARGE = 3_000_000_000;
const CLOCK = "2026-06-15T12:00:00Z";
const TODAY = "2026-06-15";

const MONEY_COLUMNS = [
  ["agreement_versions", "base_rent_cents"],
  ["agreement_versions", "deposit_cents"],
  ["journal_lines", "debit_cents"],
  ["journal_lines", "credit_cents"],
  ["charges", "amount_cents"],
  ["payments", "amount_cents"],
  ["payment_allocations", "amount_cents"],
  ["credit_events", "amount_cents"],
  ["expenses", "amount_cents"],
  ["bill_payments", "amount_cents"],
  ["deposit_events", "amount_cents"],
  ["bank_imports", "opening_balance_cents"],
  ["bank_imports", "closing_balance_cents"],
  ["bank_statement_lines", "amount_cents"],
  ["reconciliations", "opening_balance_cents"],
  ["reconciliations", "closing_balance_cents"],
  ["work_orders", "estimated_cost_cents"],
  ["cois", "coverage_amount_cents"],
] as const;

function idem(cookie: string) {
  return idemHeaders(cookie);
}

async function expectAppendOnly(db: Awaited<ReturnType<typeof openTestDatabase>>, sql: string, params: unknown[] = []) {
  await assert.rejects(() => db.run(sql, params), /append-only table/);
}

async function snapshot(db: Awaited<ReturnType<typeof openTestDatabase>>, table: string, id: string) {
  return db.get<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
}

function alternateValue(column: string, current: unknown): unknown {
  if (current === null || current === undefined) {
    if (column.includes("geojson") || column.endsWith("_json")) return "{}";
    if (column === "area_sq_ft" || column === "is_exclusive" || column === "version_number") return 1;
    return "changed";
  }
  if (typeof current === "number") return current + 1;
  if (typeof current === "string") return `${current}-changed`;
  return "changed";
}

async function exerciseSpatialGuards(
  db: Awaited<ReturnType<typeof openTestDatabase>>,
  table: "asset_spatial_versions" | "space_spatial_versions",
  rowId: string,
) {
  const columns = (await tableColumns(db, table)).map((column) => column.name);
  assert.ok(columns.includes("effective_to"), `${table} missing effective_to`);
  const immutable = columns.filter((name) => name !== "effective_to");
  assert.ok(immutable.length >= (table === "asset_spatial_versions" ? 9 : 15));
  const original = await snapshot(db, table, rowId);
  assert.ok(original);
  assert.equal(original?.effective_to ?? null, null);

  for (const column of immutable) {
    const next = alternateValue(column, original?.[column]);
    await expectAppendOnly(db, `UPDATE ${table} SET ${column} = ? WHERE id = ?`, [next, rowId]);
    assert.deepEqual(await snapshot(db, table, rowId), original);
    await expectAppendOnly(
      db,
      `UPDATE ${table} SET ${column} = ?, effective_to = ? WHERE id = ?`,
      [next, "2026-07-01", rowId],
    );
    assert.deepEqual(await snapshot(db, table, rowId), original);
    if (original?.[column] !== null && original?.[column] !== undefined) {
      await expectAppendOnly(db, `UPDATE ${table} SET ${column} = NULL WHERE id = ?`, [rowId]);
      assert.deepEqual(await snapshot(db, table, rowId), original);
    } else {
      await expectAppendOnly(db, `UPDATE ${table} SET ${column} = ? WHERE id = ?`, [alternateValue(column, null), rowId]);
      assert.deepEqual(await snapshot(db, table, rowId), original);
    }
  }

  await expectAppendOnly(db, `UPDATE ${table} SET effective_to = effective_to WHERE id = ?`, [rowId]);
  await db.run(`UPDATE ${table} SET effective_to = ? WHERE id = ?`, ["2026-07-01", rowId]);
  const closed = await snapshot(db, table, rowId);
  assert.equal(closed?.effective_to, "2026-07-01");
  await expectAppendOnly(db, `UPDATE ${table} SET effective_to = NULL WHERE id = ?`, [rowId]);
  await expectAppendOnly(db, `UPDATE ${table} SET effective_to = ? WHERE id = ?`, ["2026-08-01", rowId]);
  await expectAppendOnly(db, `DELETE FROM ${table} WHERE id = ?`, [rowId]);
  assert.deepEqual(await snapshot(db, table, rowId), closed);
}

async function setupLedgerApp() {
  setClockForTests(() => new Date(CLOCK));
  const ctx = await createTestApp();
  const { cookie } = await bootstrapAdmin(ctx.app);
  const seeded = await seedPortfolio(ctx.app, cookie);
  await setupLedger(ctx.app, cookie, seeded.entityA.id, "2026-01-01");
  for (const [startDate, endDate] of [
    ["2026-02-01", "2026-02-28"],
    ["2026-03-01", "2026-03-31"],
    ["2026-04-01", "2026-04-30"],
    ["2026-05-01", "2026-05-31"],
    ["2026-06-01", "2026-06-30"],
  ]) {
    const period = await json(ctx.app, "POST", "/api/v1/ledger/periods", {
      holdingEntityId: seeded.entityA.id, startDate, endDate,
    }, idem(cookie));
    assert.equal(period.status, 200, JSON.stringify(period.body));
  }
  return { ...ctx, cookie, seeded };
}

describe("PostgreSQL parity AC-1 spatial-version immutability", () => {
  it("allows closing an open version and rejects every other spatial-version mutation", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const assetVersion = await db.get<{ id: string }>(
      "SELECT id FROM asset_spatial_versions WHERE asset_id = ? AND effective_to IS NULL",
      [seeded.assetA.id],
    );
    const spaceVersion = await db.get<{ id: string }>(
      "SELECT id FROM space_spatial_versions WHERE space_id = ? AND effective_to IS NULL",
      [seeded.space.id],
    );
    assert.ok(assetVersion?.id);
    assert.ok(spaceVersion?.id);

    const asset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}`, undefined, { cookie });
    const located = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      boundary: { type: "Polygon", coordinates: [[[12.339, 56.779], [12.342, 56.779], [12.342, 56.781], [12.339, 56.781], [12.339, 56.779]]] },
      expectedVersions: { [seeded.assetA.id]: Number(asset.body.spatialVersion ?? 1) },
    }, idem(cookie));
    assert.equal(located.status, 200, JSON.stringify(located.body));
    const space = await json(app, "GET", `/api/v1/spaces/${seeded.space.id}`, undefined, { cookie });
    const edited = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      geometry: { type: "Polygon", coordinates: [[[12.3394, 56.7794], [12.3402, 56.7794], [12.3402, 56.7800], [12.3394, 56.7800], [12.3394, 56.7794]]] },
      expectedVersions: { [seeded.space.id]: Number(space.body.spatialVersion ?? 1) },
    }, idem(cookie));
    assert.equal(edited.status, 200, JSON.stringify(edited.body));

    const openAsset = await db.get<{ id: string }>(
      "SELECT id FROM asset_spatial_versions WHERE asset_id = ? AND effective_to IS NULL",
      [seeded.assetA.id],
    );
    const openSpace = await db.get<{ id: string }>(
      "SELECT id FROM space_spatial_versions WHERE space_id = ? AND effective_to IS NULL",
      [seeded.space.id],
    );
    if (db.driver === "postgres") {
      await exerciseSpatialGuards(db, "asset_spatial_versions", String(openAsset?.id));
      await exerciseSpatialGuards(db, "space_spatial_versions", String(openSpace?.id));
    } else {
      const assetTrigger = await db.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE name = 'asset_spatial_versions_update_guard'",
      );
      const spaceTrigger = await db.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE name = 'space_spatial_versions_update_guard'",
      );
      assert.match(String(assetTrigger?.sql), /IFNULL/);
      assert.match(String(spaceTrigger?.sql), /IFNULL/);
      await expectAppendOnly(db, "UPDATE space_spatial_versions SET reason = ? WHERE id = ?", ["changed", openSpace?.id]);
      await expectAppendOnly(db, "DELETE FROM asset_spatial_versions WHERE id = ?", [openAsset?.id]);
    }
    await app.close();
    await db.close();
    setClockForTests(null);
  });

  it("keeps upgraded PostgreSQL spatial guards equivalent after 0001-0004", async () => {
    const db = await openTestDatabase();
    await migrate(db, copyMigrations([
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
    ]));
    const ran = await migrate(db);
    assert.deepEqual(ran, ["0005_postgres_parity.sql"]);
    if (db.driver === "postgres") {
      const fn = await db.get<{ src: string }>(
        "SELECT pg_get_functiondef('atlas_version_close_only'::regproc) AS src",
      );
      assert.match(String(fn?.src), /IS NOT DISTINCT FROM/);
      assert.match(String(fn?.src), /pin_geojson/);
      assert.match(String(fn?.src), /floorplan_geometry_json/);
    }
    await db.close();
  });
});

describe("PostgreSQL parity AC-2 monetary columns", () => {
  async function assertMoneyTypes(db: Awaited<ReturnType<typeof openTestDatabase>>) {
    for (const [table, column] of MONEY_COLUMNS) {
      const columns = await tableColumns(db, table);
      const found = columns.find((item) => item.name === column);
      assert.ok(found, `${table}.${column}`);
      if (db.driver === "postgres") {
        assert.equal(found?.type, "bigint", `${table}.${column}`);
      } else {
        assert.equal(found?.type.toUpperCase(), "INTEGER", `${table}.${column}`);
      }
    }
  }

  it("widens all 18 monetary columns and round-trips large values", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    await assertMoneyTypes(db);
    const agreement = await createActiveAgreement(app, cookie, seeded, {
      baseRentCents: LARGE, depositCents: LARGE,
    });
    const rent = await db.get<{ base_rent_cents: number; deposit_cents: number }>(
      "SELECT base_rent_cents, deposit_cents FROM agreement_versions WHERE agreement_id = ?",
      [agreement.id],
    );
    assert.equal(rent?.base_rent_cents, LARGE);
    assert.equal(rent?.deposit_cents, LARGE);
    assert.equal(typeof rent?.base_rent_cents, "number");

    const work = await json(app, "POST", "/api/v1/operations/work-orders", {
      holdingEntityId: seeded.entityA.id, assetId: seeded.assetA.id, title: "Sample repair",
      estimatedCostCents: LARGE,
    }, { cookie });
    assert.equal(work.status, 200, JSON.stringify(work.body));
    assert.equal(work.body.estimatedCostCents, LARGE);
    const nullable = await json(app, "POST", "/api/v1/operations/work-orders", {
      holdingEntityId: seeded.entityA.id, assetId: seeded.assetA.id, title: "No estimate",
    }, { cookie });
    assert.equal(nullable.body.estimatedCostCents, null);

    await app.close();
    await db.close();
    setClockForTests(null);
  });

  it("upgrades a populated 0001-0004 database without losing values, constraints, or append-only protection", async () => {
    const db = await openTestDatabase();
    await migrate(db, copyMigrations([
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
    ]));
    await db.run(
      `INSERT INTO holding_entities (id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at)
       VALUES ('entity-parity', NULL, 'North Sample Holdings', '[]', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO agreements (id, holding_entity_id, code, status, current_version_number, start_date, end_date, move_out_date, termination_reason, created_at, updated_at)
       VALUES ('agr-parity', 'entity-parity', 'AGR-P', 'draft', 1, '2026-01-01', NULL, NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO agreement_versions (
         id, agreement_id, version_number, change_type, effective_date, start_date, end_date, base_rent_cents, currency, deposit_cents,
         escalation_type, escalation_value_json, nnn_cam_clauses_json, notes, created_by, created_at
       ) VALUES ('agrv-parity', 'agr-parity', 1, 'initial', '2026-01-01', '2026-01-01', NULL, 125000, 'CAD', 50000, 'none', NULL, NULL, NULL, NULL, '2026-01-01T00:00:00.000Z')`,
    );
    const ran = await migrate(db);
    assert.deepEqual(ran, ["0005_postgres_parity.sql"]);
    await assertMoneyTypes(db);
    const kept = await db.get<{ base_rent_cents: number; deposit_cents: number }>(
      "SELECT base_rent_cents, deposit_cents FROM agreement_versions WHERE id = 'agrv-parity'",
    );
    assert.equal(kept?.base_rent_cents, 125000);
    assert.equal(kept?.deposit_cents, 50000);
    await db.run("UPDATE agreement_versions SET base_rent_cents = ?, deposit_cents = ? WHERE id = 'agrv-parity'", [LARGE, LARGE]);
    const wide = await db.get<{ base_rent_cents: number }>("SELECT base_rent_cents FROM agreement_versions WHERE id = 'agrv-parity'");
    assert.equal(wide?.base_rent_cents, LARGE);

    await db.run(
      `INSERT INTO users (id, email, full_name, password_hash, role, is_active, mfa_enabled, mfa_secret_encrypted, mfa_recovery_codes_hash, created_at, updated_at)
       VALUES ('user-parity', 'parity.user@example.com', 'Parity User', 'hash', 'owner_admin', 1, 0, NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO ledger_books (id, holding_entity_id, currency, created_at)
       VALUES ('book-parity', 'entity-parity', 'CAD', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO ledger_accounts (id, book_id, code, name, type, classification, system_key, is_active, created_at, updated_at)
       VALUES ('acct-cash', 'book-parity', '1100', 'Cash', 'asset', 'cash', 'cash_operating', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO ledger_accounts (id, book_id, code, name, type, classification, system_key, is_active, created_at, updated_at)
       VALUES ('acct-inc', 'book-parity', '4000', 'Income', 'income', 'operating_income', 'rental_income', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO accounting_periods (id, holding_entity_id, start_date, end_date, status, closed_by, closed_at, reopened_by, reopened_at, reopen_reason, created_at)
       VALUES ('per-parity', 'entity-parity', '2026-01-01', '2026-01-31', 'open', NULL, NULL, NULL, NULL, NULL, '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO journal_entries (
         id, book_id, holding_entity_id, entry_number, posting_date, period_id, memo, source_type, reference, currency,
         party_id, agreement_id, agreement_version_id, asset_id, space_id, source_document_type, source_document_id,
         reverses_entry_id, adjusts_entry_id, correction_reason, idempotency_record_id, created_by, created_at, correlation_id
       ) VALUES (
         'je-parity', 'book-parity', 'entity-parity', 'JE-000001', '2026-01-15', 'per-parity', NULL, 'manual', NULL, 'CAD',
         NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'user-parity', '2026-01-01T00:00:00.000Z', 'c'
       )`,
    );
    await db.run(
      `INSERT INTO journal_lines (id, entry_id, account_id, line_number, debit_cents, credit_cents, memo, party_id, agreement_id, asset_id, space_id)
       VALUES ('jl-1', 'je-parity', 'acct-cash', 1, ?, 0, NULL, NULL, NULL, NULL, NULL)`,
      [LARGE],
    );
    await db.run(
      `INSERT INTO journal_lines (id, entry_id, account_id, line_number, debit_cents, credit_cents, memo, party_id, agreement_id, asset_id, space_id)
       VALUES ('jl-2', 'je-parity', 'acct-inc', 2, 0, ?, NULL, NULL, NULL, NULL, NULL)`,
      [LARGE],
    );
    await assert.rejects(() => db.run(
      `INSERT INTO journal_lines (id, entry_id, account_id, line_number, debit_cents, credit_cents, memo, party_id, agreement_id, asset_id, space_id)
       VALUES ('jl-bad', 'je-parity', 'acct-cash', 3, 1, 1, NULL, NULL, NULL, NULL, NULL)`,
    ));
    await assert.rejects(() => db.run("UPDATE journal_entries SET memo = 'x' WHERE id = 'je-parity'"));
    await assert.rejects(() => db.run("DELETE FROM journal_entries WHERE id = 'je-parity'"));
    await assert.rejects(() => db.run("UPDATE journal_lines SET memo = 'x' WHERE id = 'jl-1'"));
    await assert.rejects(() => db.run("DELETE FROM journal_lines WHERE id = 'jl-1'"));
    await db.run(
      `INSERT INTO audit_events (id, actor_user_id, actor_role, action, target_type, target_id, holding_entity_id, category, before_json, after_json, correlation_id, occurred_at)
       VALUES ('aud-parity', NULL, NULL, 'parity.test', 'agreement', 'agr-parity', 'entity-parity', 'leasing', NULL, NULL, 'c', '2026-01-01T00:00:00.000Z')`,
    );
    await assert.rejects(() => db.run("UPDATE audit_events SET action = 'x' WHERE id = 'aud-parity'"));
    await assert.rejects(() => db.run("DELETE FROM audit_events WHERE id = 'aud-parity'"));
    const sum = await db.get<{ n: number }>("SELECT SUM(debit_cents) AS n FROM journal_lines");
    assert.equal(sum?.n, LARGE);
    assert.equal(typeof sum?.n, "number");
    await db.close();
  });
});

describe("PostgreSQL parity AC-3 and AC-4 money representation", () => {
  it("stores and returns large amounts through agreements, ledger, rent roll, and reports", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const agreement = await createActiveAgreement(app, cookie, seeded, {
      baseRentCents: LARGE, depositCents: 0,
    });
    assert.equal(agreement.currentVersion.baseRentCents, LARGE);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-06-01", serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(cookie));
    assert.equal(charge.status, 200, JSON.stringify(charge.body));
    assert.equal(charge.body.amountCents, LARGE);
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: LARGE, paymentDate: "2026-06-10", method: "cheque",
      allocations: [{ chargeId: charge.body.id, amountCents: LARGE }],
    }, idem(cookie));
    assert.equal(payment.status, 200, JSON.stringify(payment.body));
    assert.equal(payment.body.amountCents, LARGE);

    const second = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "other", amountCents: LARGE, serviceStart: "2026-06-01",
      serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(cookie));
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const roll = await json(app, "GET", `/api/v1/rent-roll?entityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(roll.status, 200);
    assert.equal(roll.body.items[0].baseRentCents, LARGE);
    const tb = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=${TODAY}&holdingEntityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(tb.status, 200, JSON.stringify(tb.body));
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const bank = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cash.id, last4: "1234",
    }, idem(cookie));
    const csv = "date,description,amount,reference\n2026-06-12,Sample debit,-30000000.00,REF-NEG";
    const imported = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
      openingBalanceCents: -LARGE, closingBalanceCents: -LARGE,
    }, idem(cookie));
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    const lines = await json(app, "GET", `/api/v1/ledger/bank-accounts/${bank.body.id}/statement-lines?limit=50`, undefined, { cookie });
    assert.equal(lines.body.items[0].amountCents, -LARGE);
    const count = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM charges");
    assert.equal(typeof count?.n, "number");
    const summed = await db.get<{ n: number }>("SELECT SUM(amount_cents) AS n FROM charges");
    assert.equal(summed?.n, LARGE + LARGE);
    const maxOk = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "other", amountCents: Number.MAX_SAFE_INTEGER,
      serviceStart: "2026-06-01", serviceEnd: "2026-06-30", dueDate: "2026-06-02",
    }, idem(cookie));
    assert.equal(maxOk.status, 200, JSON.stringify(maxOk.body));
    await app.close();
    await db.close();
    setClockForTests(null);
  });

  it("rejects unsafe and fractional money and fails closed when reading unsafe integers", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const before = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreements");
    for (const amount of [9007199254740992, -9007199254740992, 10.5]) {
      const created = await json(app, "POST", "/api/v1/agreements", {
        holdingEntityId: seeded.entityA.id, spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate: "2026-01-01", baseRentCents: amount, depositCents: 0, activate: false,
      }, { cookie });
      assert.equal(created.status, 400, JSON.stringify(created.body));
      assert.equal(created.body.error.code, "invalid_input");
    }
    const after = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreements");
    assert.equal(after?.n, before?.n);
    assert.throws(() => parseDecimalToCents("90071992547409.92"));
    assert.throws(() => parseDecimalToCents("10.555"));
    assert.throws(() => parsePgInt8("9007199254740992"));
    assert.throws(() => parsePgNumeric("9007199254740992"));
    assert.throws(() => parsePgNumeric("NaN"));
    assert.throws(() => asInt(9007199254740992));
    await assert.rejects(() => db.run("SELECT ?", [9007199254740992]));

    const agreement = await createActiveAgreement(app, cookie, seeded);
    await db.run("UPDATE agreement_versions SET base_rent_cents = ? WHERE agreement_id = ?", [LARGE, agreement.id]);
    await db.exec(`UPDATE agreement_versions SET base_rent_cents = 9007199254740993 WHERE agreement_id = '${agreement.id}'`);
    await assert.rejects(() => db.get("SELECT base_rent_cents FROM agreement_versions WHERE agreement_id = ?", [agreement.id]));
    await app.close();
    await db.close();
    setClockForTests(null);
  });
});

describe("PostgreSQL parity AC-5 migrations", () => {
  it("applies 0001-0005 in order, is idempotent, and rolls back a failed 0005", async () => {
    const db = await openTestDatabase();
    const first = await migrate(db);
    assert.deepEqual(first, [
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql", "0005_postgres_parity.sql",
    ]);
    const stamps = await db.all<{ id: string; applied_at: string }>("SELECT id, applied_at FROM schema_migrations ORDER BY id");
    const second = await migrate(db);
    assert.deepEqual(second, []);
    const again = await db.all<{ id: string; applied_at: string }>("SELECT id, applied_at FROM schema_migrations ORDER BY id");
    assert.deepEqual(again, stamps);
    await db.close();

    const upgraded = await openTestDatabase();
    const prefix = await migrate(upgraded, copyMigrations([
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
    ]));
    assert.deepEqual(prefix, [
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
    ]);
    const upgrade = await migrate(upgraded);
    assert.deepEqual(upgrade, ["0005_postgres_parity.sql"]);
    await upgraded.close();

    const failing = await openTestDatabase();
    await migrate(failing, copyMigrations([
      "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
    ]));
    if (failing.driver === "postgres") {
      await failing.exec("DROP TABLE cois CASCADE");
      await assert.rejects(() => migrate(failing));
    } else {
      const dir = copyMigrations([
        "0001_v2_core.sql", "0002_v2_ledger.sql", "0003_v2_atlas.sql", "0004_v2_vault_operations.sql",
      ]);
      writeFileSync(join(dir, "0005_postgres_parity.sql"), "SELECT * FROM missing_parity_table;\n");
      await assert.rejects(() => migrate(failing, dir));
    }
    const recorded = await failing.get<{ id: string }>("SELECT id FROM schema_migrations WHERE id = '0005_postgres_parity.sql'");
    assert.equal(recorded, undefined);
    if (failing.driver === "postgres") {
      const col = await failing.get<{ data_type: string }>(
        "SELECT data_type FROM information_schema.columns WHERE table_name = 'agreement_versions' AND column_name = 'base_rent_cents'",
      );
      assert.equal(col?.data_type, "integer");
    }
    await failing.close();
  });
});

describe("PostgreSQL parity AC-6 cross-feature flow", () => {
  it("keeps split and merge continuity, rent counted once, and holding-entity permissions", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const leased = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "STE-LEASE", name: "Leased Suite", spaceType: "commercial",
        effectiveFrom: "2026-01-01", isExclusive: true, areaSqFt: 1200,
      }, { cookie })
    ).body;
    const agreement = await createActiveAgreement(app, cookie, { ...seeded, space: leased }, { baseRentCents: 100000, depositCents: 50000 });
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-06-01", serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(cookie));
    assert.equal(charge.status, 200, JSON.stringify(charge.body));
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: 40000, paymentDate: "2026-06-10", method: "cheque",
      allocations: [{ chargeId: charge.body.id, amountCents: 40000 }],
    }, idem(cookie));
    assert.equal(payment.status, 200, JSON.stringify(payment.body));

    const space = await json(app, "GET", `/api/v1/spaces/${leased.id}`, undefined, { cookie });
    const split = await json(app, "POST", `/api/v1/spaces/${leased.id}/split`, {
      successors: [
        { code: "STE-100A", name: "STE-100A", areaSqFt: 600 },
        { code: "STE-100B", name: "STE-100B", areaSqFt: 600 },
      ],
      expectedVersions: { [leased.id]: Number(space.body.spatialVersion ?? 1) },
      occupancyResolution: "continue",
      reason: "Continue occupancy across successors",
    }, idem(cookie));
    assert.equal(split.status, 200, JSON.stringify(split.body));
    const successors = split.body.successors as Array<{ id: string }>;
    const roll = await json(app, "GET", `/api/v1/rent-roll?entityId=${seeded.entityA.id}`, undefined, { cookie });
    const continued = roll.body.items.filter((item: { agreementId: string }) => item.agreementId === agreement.id);
    assert.equal(continued.length, 2);
    assert.equal(roll.body.totalsByCurrency.CAD.baseRentCents, 100000);
    const tb = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=${TODAY}&holdingEntityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(tb.status, 200);

    const versions: Record<string, number> = {};
    for (const successor of successors) {
      const current = await json(app, "GET", `/api/v1/spaces/${successor.id}`, undefined, { cookie });
      versions[successor.id] = Number(current.body.spatialVersion ?? 1);
    }
    const merged = await json(app, "POST", "/api/v1/spaces/merge", {
      sourceSpaceIds: successors.map((item) => item.id),
      successor: { code: "STE-100M", name: "STE-100M", areaSqFt: 1200 },
      expectedVersions: versions,
      occupancyResolution: "continue",
      reason: "Continue occupancy onto merged successor",
    }, idem(cookie));
    assert.equal(merged.status, 200, JSON.stringify(merged.body));
    const afterMerge = await json(app, "GET", `/api/v1/rent-roll?entityId=${seeded.entityA.id}`, undefined, { cookie });
    const mergedRows = afterMerge.body.items.filter((item: { agreementId: string }) => item.agreementId === agreement.id);
    assert.equal(mergedRows.length, 1);
    assert.equal(afterMerge.body.totalsByCurrency.CAD.baseRentCents, 100000);

    await createUser(app, cookie, {
      email: "viewer.parity@example.com", fullName: "Parity Viewer", role: "viewer",
    });
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie })).body
      .items.find((item: { email: string }) => item.email === "viewer.parity@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, {
      holdingEntityIds: [seeded.entityB.id], portfolioIds: [],
    }, { cookie });
    const viewer = await login(app, "viewer.parity@example.com");
    const hidden = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}`, undefined, { cookie: viewer.cookie });
    assert.equal(hidden.status === 403 || hidden.status === 404, true);
    const mutate = await json(app, "POST", "/api/v1/assets", {
      holdingEntityId: seeded.entityA.id, name: "Blocked Campus", assetClass: "mixed",
    }, { cookie: viewer.cookie });
    assert.equal(mutate.status, 403);
    await app.close();
    await db.close();
    setClockForTests(null);
  });
});

describe("PostgreSQL parity review fixes for monetary reads and sums", () => {
  it("propagates out-of-range and overflow money through Rent Roll and dossier summaries", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const agreement = await createActiveAgreement(app, cookie, seeded, { baseRentCents: 100000, depositCents: 0 });
    const first = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "other", amountCents: Number.MAX_SAFE_INTEGER,
      serviceStart: "2026-06-01", serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(cookie));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "other", amountCents: Number.MAX_SAFE_INTEGER,
      serviceStart: "2026-06-01", serviceEnd: "2026-06-30", dueDate: "2026-06-02",
    }, idem(cookie));
    assert.equal(second.status, 200, JSON.stringify(second.body));

    const overflowRoll = await json(app, "GET", `/api/v1/rent-roll?entityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(overflowRoll.status, 500, JSON.stringify(overflowRoll.body));
    assert.notEqual(overflowRoll.body?.items?.[0]?.chargedCents, 0);
    const overflowSummary = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}/summary`, undefined, { cookie });
    assert.equal(overflowSummary.status, 500, JSON.stringify(overflowSummary.body));
    const overflowOverview = await json(app, "GET", "/api/v1/overview", undefined, { cookie });
    assert.equal(overflowOverview.status, 500, JSON.stringify(overflowOverview.body));

    await app.close();
    await db.close();

    const unsafe = await setupLedgerApp();
    const unsafeAgreement = await createActiveAgreement(unsafe.app, unsafe.cookie, unsafe.seeded);
    const charge = await json(unsafe.app, "POST", "/api/v1/ledger/charges", {
      agreementId: unsafeAgreement.id, chargeType: "rent", serviceStart: "2026-06-01",
      serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(unsafe.cookie));
    assert.equal(charge.status, 200, JSON.stringify(charge.body));
    await unsafe.db.exec(`UPDATE charges SET amount_cents = 9007199254740993 WHERE id = '${charge.body.id}'`);
    const unsafeRoll = await json(unsafe.app, "GET", `/api/v1/rent-roll?entityId=${unsafe.seeded.entityA.id}`, undefined, { cookie: unsafe.cookie });
    assert.equal(unsafeRoll.status, 500, JSON.stringify(unsafeRoll.body));
    const unsafeSummary = await json(unsafe.app, "GET", `/api/v1/assets/${unsafe.seeded.assetA.id}/summary`, undefined, { cookie: unsafe.cookie });
    assert.equal(unsafeSummary.status, 500, JSON.stringify(unsafeSummary.body));
    await unsafe.app.close();
    await unsafe.db.close();
    setClockForTests(null);
  });

  it("rejects unsafe or fractional bank CSV amounts with HTTP 400 and no writes", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const bank = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cash.id, last4: "1234",
    }, idem(cookie));
    assert.equal(bank.status, 200, JSON.stringify(bank.body));
    const mapping = { date: "date", description: "description", amount: "amount", reference: "reference" };
    const beforeImports = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM bank_imports");
    const beforeLines = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM bank_statement_lines");
    const beforeAudit = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events");
    for (const amount of ["90071992547409.92", "10.555"]) {
      const csvText = `date,description,amount,reference\n2026-06-14,Unsafe,${amount},REF-UNSAFE`;
      const preview = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports/preview`, {
        csvText, mapping,
      }, { cookie });
      assert.equal(preview.status, 400, JSON.stringify(preview.body));
      assert.equal(preview.body.error.code, "invalid_input");
      const commit = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
        csvText, mapping,
      }, idem(cookie));
      assert.equal(commit.status, 400, JSON.stringify(commit.body));
      assert.equal(commit.body.error.code, "invalid_input");
    }
    const debitCredit = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: "date,description,debit,credit,reference\n2026-06-14,Unsafe,90071992547409.92,0.00,REF-DC",
      mapping: { date: "date", description: "description", debit: "debit", credit: "credit", reference: "reference" },
    }, idem(cookie));
    assert.equal(debitCredit.status, 400, JSON.stringify(debitCredit.body));
    assert.equal(debitCredit.body.error.code, "invalid_input");
    const afterImports = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM bank_imports");
    const afterLines = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM bank_statement_lines");
    const afterAudit = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events");
    assert.equal(afterImports?.n, beforeImports?.n);
    assert.equal(afterLines?.n, beforeLines?.n);
    assert.equal(afterAudit?.n, beforeAudit?.n);
    const valid = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: "date,description,amount,reference\n2026-06-14,Sample deposit,100.00,REF-OK",
      mapping,
    }, idem(cookie));
    assert.equal(valid.status, 200, JSON.stringify(valid.body));
    assert.equal(valid.body.imported, 1);
    await app.close();
    await db.close();
    setClockForTests(null);
  });

  it("rejects fractional or out-of-range payment allocations with HTTP 400", async () => {
    const { app, db, cookie, seeded } = await setupLedgerApp();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-06-01",
      serviceEnd: "2026-06-30", dueDate: "2026-06-01",
    }, idem(cookie));
    assert.equal(charge.status, 200, JSON.stringify(charge.body));
    const before = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM payments");
    for (const amountCents of [10.5, 9007199254740992, -9007199254740992]) {
      const preview = await json(app, "POST", "/api/v1/ledger/payments/preview", {
        partyId: seeded.party.id, agreementId: agreement.id, amountCents: 100000, paymentDate: "2026-06-10",
        method: "cheque", allocations: [{ chargeId: charge.body.id, amountCents }],
      }, { cookie });
      assert.equal(preview.status, 400, JSON.stringify(preview.body));
      assert.equal(preview.body.error.code, "invalid_input");
      const posted = await json(app, "POST", "/api/v1/ledger/payments", {
        partyId: seeded.party.id, agreementId: agreement.id, amountCents: 100000, paymentDate: "2026-06-10",
        method: "cheque", allocations: [{ chargeId: charge.body.id, amountCents }],
      }, idem(cookie));
      assert.equal(posted.status, 400, JSON.stringify(posted.body));
      assert.equal(posted.body.error.code, "invalid_input");
    }
    const after = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM payments");
    assert.equal(after?.n, before?.n);
    await app.close();
    await db.close();
    setClockForTests(null);
  });

  it("keeps checked monetary addition and subtraction inside the safe-integer range", () => {
    assert.equal(addCents(3_000_000_000, 3_000_000_000), 6_000_000_000);
    assert.equal(subCents(6_000_000_000, 3_000_000_000), 3_000_000_000);
    assert.throws(() => addCents(Number.MAX_SAFE_INTEGER, 1), /safe integer range/);
    assert.throws(() => subCents(Number.MIN_SAFE_INTEGER, 1), /safe integer range/);
  });
});

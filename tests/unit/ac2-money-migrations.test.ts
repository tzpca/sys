import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openDatabase } from "../../src/db/database.js";
import { migrate } from "../../src/db/migrate.js";
import { createTestApp, json, seedMinimal, tempDbPath } from "./helpers.js";

describe("AC-2 money integers and idempotent migrations", () => {
  it("stores and returns money as integer *Cents plus currency and rejects floats", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, tenant } = await seedMinimal(app);
      const leaseRes = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "fixed",
        monthlyRentCents: 125000,
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      assert.equal(leaseRes.status, 201);
      assert.equal(leaseRes.body.monthlyRentCents, 125000);
      assert.equal(leaseRes.body.currency, "CAD");
      assert.equal(Number.isInteger(leaseRes.body.monthlyRentCents), true);

      const floatLease = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "fixed",
        monthlyRentCents: 1250.5,
        startDate: "2027-01-01",
      });
      assert.equal(floatLease.status, 400);
      assert.equal(floatLease.body.error.code, "invalid_input");

      const payment = await json(app, "POST", "/api/v1/payments", {
        leaseId: leaseRes.body.id,
        expectedAmountCents: 125000,
        receivedAmountCents: 0,
        dueDate: "2026-01-01",
        method: "cheque",
        status: "expected",
      });
      assert.equal(payment.status, 201);
      assert.equal(payment.body.currency, "CAD");
      assert.equal(Number.isInteger(payment.body.expectedAmountCents), true);

      const floatPayment = await json(app, "POST", "/api/v1/payments", {
        leaseId: leaseRes.body.id,
        expectedAmountCents: 10.25,
        dueDate: "2026-02-01",
        method: "cash",
      });
      assert.equal(floatPayment.status, 400);

      const deposit = await json(app, "POST", "/api/v1/deposits", {
        leaseId: leaseRes.body.id,
        amountCents: 125000,
        status: "held",
      });
      assert.equal(deposit.body.amountCents, 125000);
      assert.equal(deposit.body.currency, "CAD");

      const expense = await json(app, "POST", "/api/v1/expenses", {
        scopeType: "space",
        scopeId: space.id,
        category: "utilities",
        classification: "operating",
        frequency: "one_off",
        amountCents: 18000,
        incurredDate: "2026-01-20",
      });
      assert.equal(expense.body.amountCents, 18000);
      assert.equal(expense.body.currency, "CAD");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("runs migrations idempotently on a fresh database and an existing migrated database with foreign keys", () => {
    const path = tempDbPath();
    const fresh = openDatabase(path);
    const first = migrate(fresh);
    assert.ok(first.includes("001_init.sql"));
    const second = migrate(fresh);
    assert.deepEqual(second, []);
    const fk = fresh.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
    assert.equal(Number(fk.foreign_keys), 1);
    fresh.close();

    const existing = openDatabase(path);
    const third = migrate(existing);
    assert.deepEqual(third, []);
    existing.prepare("INSERT INTO entities (id, name) VALUES (?, ?)").run("ent-1", "North Holdings");
    assert.throws(() => {
      existing.prepare("INSERT INTO properties (id, entity_id, name, property_type) VALUES (?, ?, ?, ?)").run(
        "prop-1",
        "missing-entity",
        "Maple Court",
        "residential",
      );
    });
    existing.close();
  });
});

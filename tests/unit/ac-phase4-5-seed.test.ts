import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import { migrate } from "../../src/db/migrate.js";
import { randomBytes } from "node:crypto";
import { runSeed } from "../../src/scripts/seed.js";
import { withSeedDatabase } from "./helpers.js";

const CLOCKS = [
  "2026-02-01T12:00:00Z",
  "2026-02-14T12:00:00Z",
  "2026-02-28T12:00:00Z",
  "2026-12-31T12:00:00Z",
  "2027-01-01T12:00:00Z",
];

function inBox(lng: number, lat: number, box: [number, number, number, number]) {
  return lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3];
}

describe("AC-17 relative on-land demo seed", () => {
  for (const clock of CLOCKS) {
    it(`seeds valid demo data for ${clock.slice(0, 10)}`, async () => {
      setClockForTests(() => new Date(clock));
      try {
        await withSeedDatabase(async (openVerifyDb) => {
          process.env.SYS_SEED_DEMO_PASSWORD = "DemoPass12ok";
          process.env.SYS_VAULT_DIR = mkdtempSync(join(tmpdir(), "sys-seed-vault-"));
          process.env.SYS_VAULT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
          await runSeed();
          const db = await openVerifyDb();
          await migrate(db);
          const harbor = await db.get<{ pin_geojson: string; boundary_geojson: string }>(
            `SELECT pin_geojson, boundary_geojson FROM asset_spatial_versions v
             JOIN assets a ON a.id = v.asset_id WHERE a.name = 'Harbor Sample Campus'`,
          );
          const yard = await db.get<{ pin_geojson: string; boundary_geojson: string }>(
            `SELECT pin_geojson, boundary_geojson FROM asset_spatial_versions v
             JOIN assets a ON a.id = v.asset_id WHERE a.name = 'Prairie Sample Yard'`,
          );
          const harborPin = JSON.parse(String(harbor?.pin_geojson)).coordinates as [number, number];
          const yardPin = JSON.parse(String(yard?.pin_geojson)).coordinates as [number, number];
          assert.equal(inBox(harborPin[0], harborPin[1], [-79.71, 43.48, -79.69, 43.50]), true);
          assert.equal(inBox(yardPin[0], yardPin[1], [-79.67, 43.60, -79.65, 43.62]), true);
          for (const raw of [harbor?.boundary_geojson, yard?.boundary_geojson]) {
            const ring = JSON.parse(String(raw)).coordinates[0] as Array<[number, number]>;
            for (const [lng, lat] of ring) {
              assert.equal(lat > 43.47, true);
            }
          }
          const active = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreements WHERE status = 'active'");
          const historical = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreements WHERE status != 'active'");
          assert.ok(Number(active?.n) >= 4);
          assert.ok(Number(historical?.n) >= 1);
          const charges = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM charges");
          assert.ok(Number(charges?.n) >= 1);
          const payments = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM payments");
          const expenses = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses");
          const linkedExpenses = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses WHERE asset_id IS NOT NULL AND space_id IS NOT NULL");
          const paid = await db.get<{ n: number }>(
            `SELECT COUNT(*) AS n FROM charges c WHERE NOT EXISTS (
               SELECT 1 FROM payment_allocations a WHERE a.charge_id = c.id
             ) AND c.amount_cents > 0`,
          );
          void paid;
          const fullyPaid = await db.all<{ id: string; amount_cents: number }>("SELECT id, amount_cents FROM charges");
          let paidCount = 0;
          for (const charge of fullyPaid) {
            const alloc = await db.get<{ n: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payment_allocations WHERE charge_id = ?", [charge.id]);
            if (Number(alloc?.n) >= Number(charge.amount_cents)) paidCount += 1;
          }
          assert.ok(Number(payments?.n) >= 1);
          assert.ok(Number(expenses?.n) >= 1);
          assert.ok(Number(linkedExpenses?.n) >= 1);
          assert.ok(paidCount >= 1);
          const cross = await db.get<{ n: number }>(
            `SELECT COUNT(*) AS n FROM agreements a
             JOIN agreement_spaces x ON x.agreement_id = a.id
             JOIN spaces s ON s.id = x.space_id
             JOIN assets t ON t.id = s.asset_id
             WHERE a.holding_entity_id != t.holding_entity_id`,
          );
          assert.equal(Number(cross?.n), 0);
          const entityBCharges = await db.get<{ n: number }>(
            `SELECT COUNT(*) AS n FROM charges c JOIN agreements a ON a.id = c.agreement_id
             JOIN holding_entities e ON e.id = a.holding_entity_id WHERE e.legal_name = 'South Sample Holdings'`,
          );
          assert.ok(Number(entityBCharges?.n) >= 1);
          const matched = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM bank_statement_lines WHERE status = 'matched'");
          assert.ok(Number(matched?.n) >= 1);
          const triage = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM triage_items WHERE review_state = 'awaiting_review'");
          assert.ok(Number(triage?.n) >= 2);
          const vault = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_documents WHERE status = 'active'");
          if (process.env.SYS_VAULT_ENCRYPTION_KEY) {
            assert.ok(Number(vault?.n) >= 2);
          }
          const unbalanced = await db.all<{ entry_id: string; debit: number; credit: number }>(
            `SELECT entry_id, SUM(debit_cents) AS debit, SUM(credit_cents) AS credit FROM journal_lines GROUP BY entry_id`,
          );
          for (const row of unbalanced) {
            assert.equal(Number(row.debit), Number(row.credit));
          }
          const workOrders = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM work_orders");
          assert.ok(Number(workOrders?.n) >= 3);
          const before = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holding_entities");
          await runSeed();
          const after = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holding_entities");
          assert.equal(Number(after?.n), Number(before?.n));
          await db.close();
        });
      } finally {
        setClockForTests(null);
      }
    });
  }

  it("seeds visitable Vault documents without demo users", async () => {
    setClockForTests(() => new Date("2026-06-15T12:00:00Z"));
    try {
      await withSeedDatabase(async (openVerifyDb) => {
        delete process.env.SYS_SEED_DEMO_PASSWORD;
        process.env.SYS_VAULT_DIR = mkdtempSync(join(tmpdir(), "sys-seed-vault-files-"));
        process.env.SYS_VAULT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
        await runSeed();
        const db = await openVerifyDb();
        await migrate(db);
        const vault = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_documents WHERE status = 'active'");
        const users = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users");
        assert.ok(Number(vault?.n) >= 2);
        assert.equal(Number(users?.n), 0);
        await db.close();
      });
    } finally {
      setClockForTests(null);
    }
  });
});

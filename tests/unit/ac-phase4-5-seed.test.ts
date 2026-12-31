import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import { migrate } from "../../src/db/migrate.js";
import { openSqlite } from "../../src/db/sqlite.js";
import { runSeed } from "../../src/scripts/seed.js";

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
      process.env.SYS_DB_PATH = join(mkdtempSync(join(tmpdir(), "sys-seed-")), "demo.sqlite");
      process.env.SYS_SEED_DEMO_PASSWORD = "DemoPass12ok";
      process.env.SYS_VAULT_DIR = mkdtempSync(join(tmpdir(), "sys-seed-vault-"));
      await runSeed();
      const db = openSqlite(process.env.SYS_DB_PATH);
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
      setClockForTests(null);
    });
  }
});

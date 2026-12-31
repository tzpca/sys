import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";

describe("AC-8 Live rent roll and scoped search", () => {
  it("derives occupied and vacant rows, filters, and returns permitted search actions", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);

    const vacantFirst = await json(app, "GET", "/api/v1/rent-roll?limit=50", undefined, { cookie });
    assert.equal(vacantFirst.body.items.some((row: { occupancy: string }) => row.occupancy === "vacant"), true);

    await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        baseRentCents: 125000,
        depositCents: 50000,
        activate: true,
      },
      { cookie },
    );

    const occupied = await json(
      app,
      "GET",
      `/api/v1/rent-roll?entityId=${seeded.entityA.id}&assetId=${seeded.assetA.id}&spaceType=commercial&occupancy=occupied&limit=50`,
      undefined,
      { cookie },
    );
    assert.equal(occupied.body.items.length, 1);
    assert.equal(occupied.body.items[0].baseRentCents, 125000);
    assert.equal(occupied.body.items[0].parties[0].id, seeded.party.id);

    const search = await json(app, "GET", "/api/v1/search?q=Sample", undefined, { cookie });
    assert.ok(search.body.assets.length >= 1);
    assert.equal(search.body.actions.includes("New Agreement"), false);
    const emptySearch = await json(app, "GET", "/api/v1/search?q=", undefined, { cookie });
    assert.ok(emptySearch.body.actions.includes("New Agreement"));
    assert.ok(emptySearch.body.actions.includes("New Holding Entity"));
    assert.equal(typeof occupied.body.items[0].areaSqFt === "number" || occupied.body.items[0].areaSqFt === null, true);

    const roleSearch = await json(app, "GET", "/api/v1/search?q=occupant", undefined, { cookie });
    assert.ok(roleSearch.body.parties.some((party: { id: string }) => party.id === seeded.party.id));

    const overview = await json(app, "GET", "/api/v1/overview", undefined, { cookie });
    assert.equal(overview.body.totalSpaces >= 1, true);
    await app.close();
    await db.close();
  });
});

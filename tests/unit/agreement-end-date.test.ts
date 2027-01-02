import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";

describe("Agreement inclusive end-date occupancy", () => {
  it("keeps a space occupied on the agreement end date and vacant the following day", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);

    const created = await json(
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
        depositCents: 0,
        activate: true,
      },
      { cookie },
    );
    assert.equal(created.status, 200, JSON.stringify(created.body));

    const onEnd = await json(
      app,
      "GET",
      `/api/v1/rent-roll?occupancy=occupied&limit=50&asOf=2026-12-31`,
      undefined,
      { cookie },
    );
    assert.equal(onEnd.status, 200, JSON.stringify(onEnd.body));
    assert.equal(
      onEnd.body.items.some((row: { spaceId: string; occupancy: string }) => row.spaceId === seeded.space.id && row.occupancy === "occupied"),
      true,
    );

    const dayAfter = await json(
      app,
      "GET",
      `/api/v1/rent-roll?occupancy=vacant&limit=50&asOf=2027-01-01`,
      undefined,
      { cookie },
    );
    assert.equal(dayAfter.status, 200, JSON.stringify(dayAfter.body));
    assert.equal(
      dayAfter.body.items.some((row: { spaceId: string; occupancy: string }) => row.spaceId === seeded.space.id && row.occupancy === "vacant"),
      true,
    );

    await app.close();
    await db.close();
  });
});

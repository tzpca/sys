import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addUtcDays, utcToday } from "../date-helpers.js";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";

describe("AC-7 Versioned agreements and lifecycle", () => {
  it("enforces cents, exclusive occupancy, immutable versions, and vacancy after termination", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const today = utcToday();
    const startDate = addUtcDays(today, -30);
    const endDate = addUtcDays(today, 180);
    const overlapStart = addUtcDays(today, -20);
    const overlapEnd = addUtcDays(today, 30);
    const amendDate = addUtcDays(today, -20);
    const moveOutDate = addUtcDays(today, -10);

    const floatRent = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate,
        endDate,
        baseRentCents: 1000.5,
        depositCents: 1000,
        currency: "CAD",
      },
      { cookie },
    );
    assert.equal(floatRent.status, 400);

    const draft = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate,
        endDate,
        baseRentCents: 125000,
        depositCents: 125000,
        currency: "CAD",
        escalationType: "fixed_percent",
        escalationValue: { percentBps: 300 },
      },
      { cookie },
    );
    assert.equal(draft.status, 200);
    assert.equal(draft.body.status, "draft");

    const activated = await json(app, "POST", `/api/v1/agreements/${draft.body.id}/activate`, {}, { cookie });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.status, "active");

    const overlap = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate: overlapStart,
        endDate: overlapEnd,
        baseRentCents: 90000,
        depositCents: 90000,
        activate: true,
      },
      { cookie },
    );
    assert.equal(overlap.status, 409);

    const amended = await json(
      app,
      "POST",
      `/api/v1/agreements/${draft.body.id}/amend`,
      {
        effectiveDate: amendDate,
        changeType: "escalation",
        baseRentCents: 130000,
        reason: "Annual step",
      },
      { cookie },
    );
    assert.equal(amended.status, 200);
    assert.equal(amended.body.versions.length, 2);
    assert.equal(amended.body.versions[0].baseRentCents, 125000);
    assert.equal(amended.body.currentVersion.baseRentCents, 130000);

    const occupied = await json(app, "GET", "/api/v1/rent-roll?occupancy=occupied&limit=50", undefined, { cookie });
    assert.equal(occupied.body.items.some((row: { spaceId: string }) => row.spaceId === seeded.space.id), true);

    const ended = await json(
      app,
      "POST",
      `/api/v1/agreements/${draft.body.id}/terminate`,
      { moveOutDate, reason: "Move-out" },
      { cookie },
    );
    assert.equal(ended.status, 200);
    assert.equal(ended.body.status, "terminated");
    const vacant = await json(app, "GET", "/api/v1/rent-roll?occupancy=vacant&limit=50", undefined, { cookie });
    assert.equal(vacant.body.items.some((row: { spaceId: string }) => row.spaceId === seeded.space.id), true);
    await app.close();
    await db.close();
  });

  it("serializes overlapping activations so only one exclusive agreement becomes active", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const first = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        baseRentCents: 100000,
        depositCents: 100000,
      },
      { cookie },
    );
    const second = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: seeded.party.id, role: "occupant" }],
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        baseRentCents: 110000,
        depositCents: 110000,
      },
      { cookie },
    );
    const [a, b] = await Promise.all([
      json(app, "POST", `/api/v1/agreements/${first.body.id}/activate`, {}, { cookie }),
      json(app, "POST", `/api/v1/agreements/${second.body.id}/activate`, {}, { cookie }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    await app.close();
    await db.close();
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json } from "./helpers.js";

describe("AC-6 Canonical parties and duplicate guard", () => {
  it("stores one party with multiple roles and flags normalized duplicates", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const entity = (await json(app, "POST", "/api/v1/entities", { legalName: "North Sample Holdings" }, { cookie })).body;
    const created = await json(
      app,
      "POST",
      "/api/v1/parties",
      {
        kind: "organization",
        displayName: "Example Occupant Co",
        email: "Occupant.Demo@example.com",
        roles: [
          { role: "occupant", holdingEntityId: entity.id },
          { role: "vendor", holdingEntityId: entity.id },
          { role: "contact", holdingEntityId: entity.id },
        ],
      },
      { cookie },
    );
    assert.equal(created.status, 200);
    assert.equal(created.body.roles.length, 3);

    const dupName = await json(
      app,
      "GET",
      "/api/v1/parties/duplicates?displayName=example%20occupant%20co",
      undefined,
      { cookie },
    );
    assert.equal(dupName.body.items.length, 1);
    const dupEmail = await json(
      app,
      "GET",
      "/api/v1/parties/duplicates?email=occupant.demo@example.com",
      undefined,
      { cookie },
    );
    assert.equal(dupEmail.body.items[0].id, created.body.id);

    const fetched = await json(app, "GET", `/api/v1/parties/${created.body.id}`, undefined, { cookie });
    assert.equal(fetched.body.displayName, "Example Occupant Co");
    await app.close();
    await db.close();
  });
});

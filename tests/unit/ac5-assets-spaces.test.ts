import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json } from "./helpers.js";

describe("AC-5 Holding entities, assets, and recursive spaces", () => {
  it("supports six space types, nesting, and rejects cycles or cross-asset parents", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const entity = (await json(app, "POST", "/api/v1/entities", { legalName: "North Sample Holdings" }, { cookie })).body;
    const asset = (
      await json(
        app,
        "POST",
        "/api/v1/assets",
        { holdingEntityId: entity.id, name: "Harbor Sample Campus", assetClass: "mixed" },
        { cookie },
      )
    ).body;
    const other = (
      await json(
        app,
        "POST",
        "/api/v1/assets",
        { holdingEntityId: entity.id, name: "Other Campus", assetClass: "industrial" },
        { cookie },
      )
    ).body;

    const types = ["residential", "commercial", "industrial", "land", "parking", "storage"] as const;
    const created = [];
    for (const spaceType of types) {
      const space = await json(
        app,
        "POST",
        "/api/v1/spaces",
        {
          assetId: asset.id,
          code: spaceType.slice(0, 3).toUpperCase(),
          name: `${spaceType} space`,
          spaceType,
          effectiveFrom: "2026-01-01",
        },
        { cookie },
      );
      assert.equal(space.status, 200, spaceType);
      created.push(space.body);
    }

    const building = (
      await json(
        app,
        "POST",
        "/api/v1/spaces",
        { assetId: asset.id, code: "BLDG", name: "Building", spaceType: "commercial", effectiveFrom: "2026-01-01" },
        { cookie },
      )
    ).body;
    const floor = (
      await json(
        app,
        "POST",
        "/api/v1/spaces",
        {
          assetId: asset.id,
          parentSpaceId: building.id,
          code: "FL1",
          name: "Floor",
          spaceType: "commercial",
          effectiveFrom: "2026-01-01",
        },
        { cookie },
      )
    ).body;
    const suite = (
      await json(
        app,
        "POST",
        "/api/v1/spaces",
        {
          assetId: asset.id,
          parentSpaceId: floor.id,
          code: "STE",
          name: "Suite",
          spaceType: "commercial",
          effectiveFrom: "2026-01-01",
        },
        { cookie },
      )
    ).body;
    const stall = await json(
      app,
      "POST",
      "/api/v1/spaces",
      {
        assetId: asset.id,
        parentSpaceId: suite.id,
        code: "PK1",
        name: "Stall",
        spaceType: "parking",
        effectiveFrom: "2026-01-01",
      },
      { cookie },
    );
    assert.equal(stall.status, 200);

    const tree = await json(app, "GET", `/api/v1/assets/${asset.id}/space-tree`, undefined, { cookie });
    assert.equal(tree.status, 200);
    assert.ok(tree.body.items.length >= 1);

    const cross = await json(
      app,
      "POST",
      "/api/v1/spaces",
      {
        assetId: other.id,
        parentSpaceId: building.id,
        code: "BAD",
        name: "Cross",
        spaceType: "storage",
        effectiveFrom: "2026-01-01",
      },
      { cookie },
    );
    assert.equal(cross.status === 400 || cross.status === 409, true);

    const cycle = await json(
      app,
      "PATCH",
      `/api/v1/spaces/${building.id}`,
      { parentSpaceId: stall.body.id },
      { cookie },
    );
    assert.equal(cycle.status === 400 || cycle.status === 409, true);
    await app.close();
    await db.close();
  });
});

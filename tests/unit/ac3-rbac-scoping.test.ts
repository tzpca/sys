import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parse as parseYaml } from "yaml";
import { readFileSync } from "node:fs";
import { openApiYamlPath } from "../../src/paths.js";
import {
  ADMIN_PASSWORD,
  bootstrapAdmin,
  createTestApp,
  createUser,
  json,
  login,
  seedPortfolio,
} from "./helpers.js";

const PUBLIC = new Set([
  "GET /api/v1/health",
  "GET /api/v1/openapi.json",
  "GET /api/v1/auth/bootstrap-status",
  "POST /api/v1/auth/bootstrap",
  "POST /api/v1/auth/login",
]);

function concrete(path: string): string {
  return path.replace("{id}", "missing-id");
}

describe("AC-3 Default-deny RBAC and entity scoping", () => {
  it("rejects unauthenticated non-public routes and enforces the capability matrix", async () => {
    const { app, db } = await createTestApp();
    const yaml = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as {
      paths: Record<string, Record<string, unknown>>;
    };
    for (const [path, methods] of Object.entries(yaml.paths)) {
      for (const method of Object.keys(methods)) {
        const key = `${method.toUpperCase()} /api/v1${concrete(path)}`;
        if (PUBLIC.has(`${method.toUpperCase()} /api/v1${path}`)) {
          continue;
        }
        const result = await json(app, method.toUpperCase(), `/api/v1${concrete(path)}`, method === "get" ? undefined : {});
        assert.equal(result.status, 401, key);
      }
    }

    const { cookie: adminCookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, adminCookie);
    await createUser(app, adminCookie, {
      email: "operator.demo@example.com",
      fullName: "Operator",
      role: "operator_manager",
    });
    await createUser(app, adminCookie, {
      email: "accountant.demo@example.com",
      fullName: "Accountant",
      role: "accountant_bookkeeper",
    });
    await createUser(app, adminCookie, {
      email: "viewer.demo@example.com",
      fullName: "Viewer",
      role: "viewer",
    });
    await createUser(app, adminCookie, {
      email: "partner.demo@example.com",
      fullName: "Partner",
      role: "partner_portal",
    });
    await createUser(app, adminCookie, {
      email: "occupant.portal@example.com",
      fullName: "Occupant Portal",
      role: "occupant_portal",
    });

    const operatorUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body
      .items.find((item: { email: string }) => item.email === "operator.demo@example.com");
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body
      .items.find((item: { email: string }) => item.email === "viewer.demo@example.com");
    await json(
      app,
      "PUT",
      `/api/v1/admin/users/${operatorUser.id}/scopes`,
      { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] },
      { cookie: adminCookie },
    );
    await json(
      app,
      "PUT",
      `/api/v1/admin/users/${viewerUser.id}/scopes`,
      { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] },
      { cookie: adminCookie },
    );

    const operator = await login(app, "operator.demo@example.com");
    const accountant = await login(app, "accountant.demo@example.com");
    const viewer = await login(app, "viewer.demo@example.com");
    const partner = await login(app, "partner.demo@example.com");
    const occupant = await login(app, "occupant.portal@example.com");

    const operatorEntities = await json(app, "GET", "/api/v1/entities?limit=50", undefined, { cookie: operator.cookie });
    assert.equal(operatorEntities.body.items.length, 1);
    assert.equal(operatorEntities.body.items[0].id, seeded.entityA.id);
    const hidden = await json(app, "GET", `/api/v1/entities/${seeded.entityB.id}`, undefined, { cookie: operator.cookie });
    assert.equal(hidden.status, 404);

    const accountantCreate = await json(
      app,
      "POST",
      "/api/v1/assets",
      { holdingEntityId: seeded.entityA.id, name: "Nope", assetClass: "commercial" },
      { cookie: accountant.cookie },
    );
    assert.equal(accountantCreate.status, 403);
    const viewerCreate = await json(
      app,
      "POST",
      "/api/v1/parties",
      { kind: "person", displayName: "Nope" },
      { cookie: viewer.cookie },
    );
    assert.equal(viewerCreate.status, 403);
    const operatorAdmin = await json(app, "GET", "/api/v1/admin/users", undefined, { cookie: operator.cookie });
    assert.equal(operatorAdmin.status, 403);
    const viewerAudit = await json(app, "GET", "/api/v1/audit", undefined, { cookie: viewer.cookie });
    assert.equal(viewerAudit.status, 403);
    const partnerView = await json(app, "GET", "/api/v1/overview", undefined, { cookie: partner.cookie });
    assert.equal(partnerView.status, 403);
    const occupantView = await json(app, "GET", "/api/v1/rent-roll", undefined, { cookie: occupant.cookie });
    assert.equal(occupantView.status, 403);

    const search = await json(app, "GET", "/api/v1/search?q=South", undefined, { cookie: operator.cookie });
    assert.equal(search.body.assets.length, 0);
    const rent = await json(app, "GET", "/api/v1/rent-roll?limit=50", undefined, { cookie: viewer.cookie });
    assert.equal(rent.body.items.every((row: { holdingEntityId: string }) => row.holdingEntityId === seeded.entityA.id), true);

    await json(app, "POST", "/api/v1/portfolios", { name: "Sample Portfolio" }, { cookie: adminCookie });
    const portfolios = await json(app, "GET", "/api/v1/portfolios?limit=50", undefined, { cookie: operator.cookie });
    assert.equal(portfolios.status, 200);

    const hiddenActivity = await json(
      app,
      "GET",
      `/api/v1/activity?targetType=holding_entity&targetId=${seeded.entityB.id}`,
      undefined,
      { cookie: operator.cookie },
    );
    assert.equal(hiddenActivity.status === 403 || hiddenActivity.status === 404, true);

    const partyB = (
      await json(
        app,
        "POST",
        "/api/v1/parties",
        {
          kind: "organization",
          displayName: "South Sample Party",
          roles: [{ role: "vendor", holdingEntityId: seeded.entityB.id }],
        },
        { cookie: adminCookie },
      )
    ).body;
    const hiddenParty = await json(app, "GET", `/api/v1/parties/${partyB.id}`, undefined, { cookie: operator.cookie });
    assert.equal(hiddenParty.status, 404);
    const patchHidden = await json(
      app,
      "PATCH",
      `/api/v1/parties/${partyB.id}`,
      { displayName: "Nope" },
      { cookie: operator.cookie },
    );
    assert.equal(patchHidden.status, 404);
    const attachOutOfScope = await json(
      app,
      "POST",
      "/api/v1/agreements",
      {
        holdingEntityId: seeded.entityA.id,
        spaceIds: [seeded.space.id],
        parties: [{ partyId: partyB.id, role: "occupant" }],
        startDate: "2026-01-01",
        baseRentCents: 1000,
        depositCents: 1000,
      },
      { cookie: adminCookie },
    );
    assert.equal(attachOutOfScope.status, 400);

    void ADMIN_PASSWORD;
    await app.close();
    await db.close();
  });
});

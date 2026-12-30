import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { API_ROUTE_TABLE } from "../../src/routes/api.js";
import { openApiYamlPath } from "../../src/paths.js";
import { createTestApp, json, seedMinimal } from "./helpers.js";

const STATUSES = ["expected", "partial", "paid", "nsf", "overdue"] as const;
const METHODS = ["cheque", "etransfer", "cash", "bank_transfer", "other"] as const;

describe("AC-6 payments, deposits, and tracking-only API", () => {
  it("tracks expected vs received amounts across statuses and methods, including NSF with zero received", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, tenant } = await seedMinimal(app);
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 125000,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        })
      ).body;

      for (const [index, status] of STATUSES.entries()) {
        const method = METHODS[index];
        const created = await json(app, "POST", "/api/v1/payments", {
          leaseId: lease.id,
          expectedAmountCents: 125000,
          receivedAmountCents: status === "paid" ? 125000 : status === "partial" ? 50000 : 80000,
          dueDate: `2026-0${index + 1}-01`,
          receivedDate: status === "expected" ? null : `2026-0${index + 1}-02`,
          method,
          status,
          reference: `REF-${status}`,
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.status, status);
        assert.equal(created.body.method, method);
        if (status === "nsf") {
          assert.equal(created.body.receivedAmountCents, 0);
        }
      }

      const listed = await json(app, "GET", `/api/v1/payments?leaseId=${lease.id}&status=nsf&from=2026-01-01&to=2026-12-31`);
      assert.equal(listed.body.length, 1);
      const patched = await json(app, "PATCH", `/api/v1/payments/${listed.body[0].id}`, { status: "nsf", receivedAmountCents: 999 });
      assert.equal(patched.body.receivedAmountCents, 0);

      for (const status of ["held", "returned", "applied"] as const) {
        const deposit = await json(app, "POST", "/api/v1/deposits", {
          leaseId: lease.id,
          amountCents: 125000,
          receivedDate: "2026-01-01",
          status,
        });
        assert.equal(deposit.status, 201);
        assert.equal(deposit.body.status, status);
        const updated = await json(app, "PATCH", `/api/v1/deposits/${deposit.body.id}`, { status: "returned" });
        assert.equal(updated.body.status, "returned");
      }
      const deposits = await json(app, "GET", `/api/v1/deposits?leaseId=${lease.id}`);
      assert.equal(deposits.body.length, 3);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("contains no billing, invoice, or payment-collection endpoint in the contract or route table", () => {
    const yaml = readFileSync(openApiYamlPath(), "utf8").toLowerCase();
    const routes = API_ROUTE_TABLE.map((route) => `${route.method} ${route.path}`.toLowerCase()).join("\n");
    for (const banned of ["billing", "collect", "checkout", "stripe"]) {
      assert.equal(yaml.includes(banned), false, `OpenAPI mentions ${banned}`);
      assert.equal(routes.includes(banned), false, `route table mentions ${banned}`);
    }
    assert.equal(yaml.includes("/invoices"), false, "OpenAPI must not add billing invoice endpoints");
    assert.equal(routes.includes("invoice"), false, "route table must not add billing invoice endpoints");
  });
});

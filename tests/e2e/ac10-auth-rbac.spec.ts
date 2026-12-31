import { expect, test } from "@playwright/test";
import {
  ACCOUNTANT,
  ASSET_B,
  ENTITY_A,
  OPERATOR,
  OWNER,
  VIEWER,
  assertNoOutOfScopeRecords,
  bootstrapStatus,
  ensureRoleUsers,
  findByName,
  signIn,
  signOut,
} from "./helpers";

test.describe("AC-10 first-admin bootstrap, login/logout, and RBAC UI", () => {
  test("bootstraps the first owner_admin on a fresh database and rejects a second bootstrap", async ({
    page,
    request,
  }) => {
    expect(await bootstrapStatus(request)).toBeTruthy();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "First-Admin Setup" })).toBeVisible();
    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();

    await page.getByLabel("Full name").fill(OWNER.fullName);
    await page.getByLabel("Email").fill(OWNER.email);
    await page.getByLabel("Password").fill(OWNER.password);
    await page.getByRole("button", { name: "Create administrator" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(page.getByText(OWNER.fullName)).toBeVisible();

    const cookies = await page.context().cookies();
    const session = cookies.find((cookie) => cookie.name === "sys_session");
    expect(session, "session cookie").toBeTruthy();
    expect(session?.httpOnly).toBeTruthy();
    expect(await page.evaluate(() => document.cookie)).not.toContain("sys_session");

    const second = await request.post("/api/v1/auth/bootstrap", {
      data: {
        fullName: "QA Second Admin",
        email: "qa.second.admin@example.com",
        password: OWNER.password,
      },
    });
    expect(second.status()).toBe(409);
    expect(await bootstrapStatus(request)).toBeFalsy();

    await signOut(page);
    await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "First-Admin Setup" })).toHaveCount(0);
  });

  test("signs in and out through the Sign In screen and revokes the session", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
    await signIn(page, OWNER.email, OWNER.password);
    await expect(page.getByText(/Owner \/ Admin/i)).toBeVisible();

    const me = await page.request.get("/api/v1/auth/me");
    expect(me.ok()).toBeTruthy();

    await signOut(page);
    await expect(page.getByLabel("Email")).toBeVisible();
    const after = await page.request.get("/api/v1/auth/me");
    expect(after.status()).toBe(401);
  });

  test("signs in as all four core roles and hides out-of-scope records plus unauthorized actions", async ({
    page,
  }) => {
    await ensureRoleUsers(page);

    await signIn(page, OWNER.email, OWNER.password);
    await expect(page.getByRole("link", { name: "Admin & Access" })).toBeVisible();
    await page.goto("/assets");
    await expect(page.getByRole("button", { name: "New Asset" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Harbor Sample Campus" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Prairie Sample Yard" })).toBeVisible();

    await signIn(page, OPERATOR.email, OPERATOR.password);
    await expect(page.getByText(/Operator \/ Manager/i)).toBeVisible();
    await expect(page.getByRole("link", { name: "Admin & Access" })).toBeVisible();
    await page.goto("/assets");
    await expect(page.getByRole("button", { name: "New Asset" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New Space" })).toBeVisible();
    await assertNoOutOfScopeRecords(page);
    await page.goto("/admin");
    await expect(page.getByText(/Scoped activity/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "New Holding Entity" })).toHaveCount(0);

    const entityB = await findByName<{ id: string; legalName: string }>(
      page,
      "/api/v1/entities?limit=200",
      "legalName",
      ENTITY_A,
    );
    const operatorCreateEntity = await page.request.post("/api/v1/entities", {
      data: { legalName: "QA Forbidden Entity" },
    });
    expect(operatorCreateEntity.status()).toBe(403);
    const operatorUsers = await page.request.get("/api/v1/admin/users");
    expect(operatorUsers.status()).toBe(403);

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    await expect(page.getByText(/Accountant \/ Bookkeeper/i)).toBeVisible();
    await expect(page.getByRole("link", { name: "Admin & Access" })).toBeVisible();
    await page.goto("/assets");
    await expect(page.getByRole("button", { name: "New Asset" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New Space" })).toHaveCount(0);
    await page.goto("/parties");
    await expect(page.getByRole("button", { name: "New Party" })).toHaveCount(0);
    await page.goto("/agreements");
    await expect(page.getByRole("button", { name: "New Agreement" })).toHaveCount(0);
    await page.goto("/assets");
    await expect(page.getByRole("link", { name: "Harbor Sample Campus" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Prairie Sample Yard" })).toBeVisible();
    await page.goto("/admin");
    await expect(page.getByText(/Financial and leasing audit/i)).toBeVisible();
    const accountantCreate = await page.request.post("/api/v1/assets", {
      data: { holdingEntityId: entityB.id, name: "QA Forbidden Asset", assetClass: "commercial" },
    });
    expect(accountantCreate.status()).toBe(403);

    await signIn(page, VIEWER.email, VIEWER.password);
    await expect(page.getByText(/viewer/i)).toBeVisible();
    await expect(page.getByRole("link", { name: "Admin & Access" })).toHaveCount(0);
    await page.goto("/assets");
    await expect(page.getByRole("button", { name: "New Asset" })).toHaveCount(0);
    await page.goto("/agreements");
    await page.getByRole("link", { name: "AGR-0001" }).click();
    await expect(page.getByRole("button", { name: "Actions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Renew or Escalate" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "End Agreement" })).toHaveCount(0);
    await assertNoOutOfScopeRecords(page);
    await page.goto("/admin");
    await expect(page.getByText("Access Denied")).toBeVisible();

    const viewerAudit = await page.request.get("/api/v1/audit");
    expect(viewerAudit.status()).toBe(403);
    const viewerCreate = await page.request.post("/api/v1/parties", {
      data: { kind: "person", displayName: "QA Forbidden Party" },
    });
    expect(viewerCreate.status()).toBe(403);

    await signIn(page, OWNER.email, OWNER.password);
    const south = await findByName<{ id: string; name: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_B,
    );
    await signIn(page, VIEWER.email, VIEWER.password);
    const hiddenAsset = await page.request.get(`/api/v1/assets/${south.id}`);
    expect([403, 404]).toContain(hiddenAsset.status());
  });
});

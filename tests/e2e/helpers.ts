import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const ENTITY_A = "North Sample Holdings";
export const ENTITY_B = "South Sample Holdings";
export const ASSET_A = "Harbor Sample Campus";
export const ASSET_B = "Prairie Sample Yard";
export const SPACE_A = "STE-100 Sample Suite";
export const AGREEMENT_A = "AGR-0001";
export const PARTY_A = "Example Occupant Co";

type RuntimeAccount = {
  fullName: string;
  email: string;
  password: string;
  role?: string;
};

type RuntimeCreds = {
  owner: RuntimeAccount;
  operator: RuntimeAccount;
  accountant: RuntimeAccount;
  viewer: RuntimeAccount;
};

function runtimePassword(): string {
  return `E2e${randomBytes(9).toString("hex")}Aa1`;
}

function loadRuntimeCreds(): RuntimeCreds {
  const key = (process.env.SYS_E2E_BASE_URL ?? "local").replace(/[^a-zA-Z0-9]+/g, "_");
  const path = join(tmpdir(), `sys-e2e-creds-${key}.json`);
  if (existsSync(path)) {
    return JSON.parse(readFileSync(path, "utf8")) as RuntimeCreds;
  }
  const creds: RuntimeCreds = {
    owner: {
      fullName: "QA Owner Admin",
      email: "qa.owner.admin@example.com",
      password: runtimePassword(),
    },
    operator: {
      fullName: "QA Operator Manager",
      email: "qa.operator.manager@example.com",
      password: runtimePassword(),
      role: "operator_manager",
    },
    accountant: {
      fullName: "QA Accountant",
      email: "qa.accountant.books@example.com",
      password: runtimePassword(),
      role: "accountant_bookkeeper",
    },
    viewer: {
      fullName: "QA Viewer",
      email: "qa.viewer.scope@example.com",
      password: runtimePassword(),
      role: "viewer",
    },
  };
  writeFileSync(path, JSON.stringify(creds), { mode: 0o600 });
  return creds;
}

const CREDS = loadRuntimeCreds();

export const OWNER = CREDS.owner;
export const OPERATOR = CREDS.operator as RuntimeAccount & { role: string };
export const ACCOUNTANT = CREDS.accountant as RuntimeAccount & { role: string };
export const VIEWER = CREDS.viewer as RuntimeAccount & { role: string };

export function uniqueLabel(prefix: string): string {
  return `${prefix} ${randomBytes(3).toString("hex")}`;
}

export async function bootstrapStatus(request: APIRequestContext): Promise<boolean> {
  const response = await request.get("/api/v1/auth/bootstrap-status");
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { needsBootstrap: boolean };
  return body.needsBootstrap;
}

export async function apiLogin(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<void> {
  const response = await request.post("/api/v1/auth/login", {
    data: { email, password },
  });
  expect(response.ok(), `login failed for ${email}: ${response.status()}`).toBeTruthy();
}

export async function expectSignInScreen(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
}

export async function waitForAuthGate(page: Page): Promise<void> {
  await expect(
    page
      .getByRole("heading", { name: /First-Admin Setup|Sign In/ })
      .or(page.getByRole("button", { name: "Sign out" })),
  ).toBeVisible();
}

export async function ensureOwnerAdmin(page: Page): Promise<void> {
  await page.goto("/");
  await waitForAuthGate(page);

  if (await page.getByRole("heading", { name: "First-Admin Setup" }).isVisible()) {
    await page.getByLabel("Full name").fill(OWNER.fullName);
    await page.getByLabel("Email").fill(OWNER.email);
    await page.getByLabel("Password").fill(OWNER.password);
    await page.getByRole("button", { name: "Create administrator" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    return;
  }

  if (await page.getByRole("button", { name: "Sign out" }).isVisible()) {
    return;
  }

  await signIn(page, OWNER.email, OWNER.password);
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/");
  await waitForAuthGate(page);
  if (await page.getByRole("button", { name: "Sign out" }).isVisible()) {
    await signOut(page);
  }
  await expectSignInScreen(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign out" }).click();
  await expectSignInScreen(page);
}

export function drawer(page: Page) {
  return page.locator(".drawer");
}

export async function waitForWorkspace(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.getByText(/Loading/i)).toHaveCount(0);
}

export async function ensureRoleUsers(page: Page): Promise<void> {
  await ensureOwnerAdmin(page);
  const entities = await page.request.get("/api/v1/entities");
  expect(entities.ok()).toBeTruthy();
  const entityItems = ((await entities.json()) as { items: Array<{ id: string; legalName: string }> }).items;
  const entityA = entityItems.find((item) => item.legalName === ENTITY_A);
  expect(entityA, "seeded Entity A").toBeTruthy();

  const usersResponse = await page.request.get("/api/v1/admin/users?limit=200");
  expect(usersResponse.ok()).toBeTruthy();
  const users = ((await usersResponse.json()) as { items: Array<{ id: string; email: string }> }).items;

  for (const account of [OPERATOR, ACCOUNTANT, VIEWER]) {
    let user = users.find((item) => item.email === account.email);
    if (!user) {
      const created = await page.request.post("/api/v1/admin/users", {
        data: {
          email: account.email,
          fullName: account.fullName,
          password: account.password,
          role: account.role,
        },
      });
      expect(created.ok(), `create ${account.role}`).toBeTruthy();
      user = (await created.json()) as { id: string; email: string };
    }
    if (account.role === "operator_manager" || account.role === "viewer") {
      const scoped = await page.request.put(`/api/v1/admin/users/${user.id}/scopes`, {
        data: { holdingEntityIds: [entityA!.id], portfolioIds: [] },
      });
      expect(scoped.ok(), `scope ${account.role}`).toBeTruthy();
    }
  }
}

export async function jsonItems<T>(response: { json: () => Promise<unknown> }): Promise<T[]> {
  const body = (await response.json()) as { items: T[] };
  return body.items;
}

export async function findByName<T extends Record<string, unknown>>(
  page: Page,
  path: string,
  key: keyof T,
  value: string,
): Promise<T> {
  const response = await page.request.get(path);
  expect(response.ok(), path).toBeTruthy();
  const items = await jsonItems<T>(response);
  const match = items.find((item) => item[key] === value);
  expect(match, `${String(key)}=${value} at ${path}`).toBeTruthy();
  return match!;
}

export async function assertNoOutOfScopeRecords(page: Page): Promise<void> {
  const forbidden = [ENTITY_B, ASSET_B, "Prairie Sample Yard", "Sample Industrial Bay", "IND-1"];
  for (const path of ["/", "/assets", "/parties", "/agreements"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    await waitForWorkspace(page);
    const text = await page.locator("body").innerText();
    for (const name of forbidden) {
      expect(text, `${path} leaked ${name}`).not.toContain(name);
    }
  }

  await page.goto("/agreements");
  await page.getByRole("button", { name: "Live Rent Roll" }).click();
  const rentRoll = await page.locator("body").innerText();
  for (const name of forbidden) {
    expect(rentRoll, `rent roll leaked ${name}`).not.toContain(name);
  }

  await page.getByRole("button", { name: "Search" }).click();
  await page.getByLabel("Search records").fill("Prairie");
  await expect(page.getByText("No matching records.")).toBeVisible();
  await page.keyboard.press("Escape");
}

export async function assertDossierReadOnly(page: Page): Promise<void> {
  await expect(page.locator("input, textarea, select")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Save$/i })).toHaveCount(0);
}

export async function openActivity(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  return page.locator("body").innerText();
}

export function attachRuntimeGuards(page: Page): {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
} {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(String(error));
  });
  page.on("requestfailed", (request) => {
    const errorText = request.failure()?.errorText ?? "";
    if (errorText.includes("ERR_ABORTED")) {
      return;
    }
    failedRequests.push(`${request.method()} ${request.url()} ${errorText}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failedRequests.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  return { consoleErrors, pageErrors, failedRequests };
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
}

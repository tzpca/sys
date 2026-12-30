import { expect, type Page, type Request } from "@playwright/test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const APP_VIEWS = [
  "#/dashboard",
  "#/hierarchy",
  "#/tenants",
  "#/payments",
  "#/expenses",
  "#/reminders",
  "#/documents",
] as const;

export type PageMonitor = {
  consoleErrors: string[];
  pageErrors: string[];
  dataRequests: string[];
  apiRequests: string[];
};

export function monitorPage(page: Page): PageMonitor {
  const monitor: PageMonitor = {
    consoleErrors: [],
    pageErrors: [],
    dataRequests: [],
    apiRequests: [],
  };

  page.on("console", (message) => {
    if (message.type() === "error") {
      monitor.consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    monitor.pageErrors.push(String(error));
  });
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) {
      monitor.apiRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    }
    if (request.resourceType() === "fetch" || request.resourceType() === "xhr") {
      monitor.dataRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    }
  });

  return monitor;
}

export function assertNoClientErrors(monitor: PageMonitor): void {
  expect(monitor.consoleErrors, "console errors").toEqual([]);
  expect(monitor.pageErrors, "page errors").toEqual([]);
}

export function assertDataRequestsAreApiV1(monitor: PageMonitor): void {
  expect(monitor.dataRequests.length, "client issued data requests").toBeGreaterThan(0);
  for (const entry of monitor.dataRequests) {
    const path = entry.split(" ")[1] ?? "";
    expect(path.startsWith("/api/v1/"), `data request ${entry} must go to /api/v1/*`).toBeTruthy();
  }
}

export async function gotoHash(page: Page, hash: string): Promise<void> {
  await page.goto(`/${hash.startsWith("#") ? hash : `#${hash}`}`);
  await page.locator("main").waitFor();
}

export async function waitForApi(page: Page, pathPart: string, method = "GET"): Promise<void> {
  await page.waitForResponse(
    (response) =>
      response.url().includes(pathPart) &&
      response.request().method() === method &&
      response.ok(),
  );
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(metrics.doc, "documentElement scrollWidth").toBeLessThanOrEqual(metrics.client);
  expect(metrics.body, "body scrollWidth").toBeLessThanOrEqual(metrics.client);
}

export async function assertVisibleLabels(page: Page): Promise<void> {
  const unlabeled = await page.evaluate(() => {
    const issues: string[] = [];
    for (const el of document.querySelectorAll("input, select, textarea")) {
      const input = el as HTMLInputElement;
      if (input.type === "hidden") {
        continue;
      }
      const id = input.id;
      const label = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
      const wrapped = input.closest("label");
      const visible = (node: Element | null) =>
        !!node &&
        ((node as HTMLElement).offsetWidth > 0 ||
          (node as HTMLElement).offsetHeight > 0 ||
          node.getClientRects().length > 0);
      if (!visible(label) && !visible(wrapped)) {
        issues.push(`${input.tagName.toLowerCase()}#${id || "(no id)"}`);
      }
    }
    return issues;
  });
  expect(unlabeled, "visible inputs must have visible labels").toEqual([]);
}

export function walkFiles(root: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) {
      files.push(...walkFiles(path));
    } else {
      files.push(path);
    }
  }
  return files;
}

export function readClientSources(root = "public"): string[] {
  return walkFiles(root).filter((path) => /\.(js|html|css)$/.test(path));
}

export function fileContains(path: string, needle: string): boolean {
  return readFileSync(path, "utf8").includes(needle);
}

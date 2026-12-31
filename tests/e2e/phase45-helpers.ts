import { expect, type Browser, type Page } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  PARTY_A,
  SPACE_A,
  ensureOwnerAdmin,
  findByName,
  waitForWorkspace,
} from "./helpers";
import { LEDGER_TABS } from "./ledger-helpers";
import { mockAtlasTiles } from "./atlas-helpers";

export const DESKTOP = { width: 1440, height: 900 } as const;
export const LAPTOP = { width: 1280, height: 800 } as const;
export const MOBILE = { width: 390, height: 844 } as const;

export const ASSET_TABS = [
  "Overview",
  "Spaces",
  "Agreements",
  "Financials",
  "Documents",
  "Operations",
  "Activity",
] as const;

export const SPACE_TABS = [
  "Overview",
  "Sub-Spaces",
  "Current & Past Agreements",
  "Financials",
  "Documents",
  "Operations",
  "Activity",
] as const;

export const PARTY_TABS = [
  "Profile",
  "Roles & Agreements",
  "Financials",
  "Work Orders",
  "COIs & Docs",
  "Activity",
] as const;

export const AGREEMENT_TABS = [
  "Overview",
  "Terms & Clauses",
  "Covered Spaces",
  "Parties",
  "Amendments",
  "Receivables",
  "Deposits",
  "Documents",
  "Inspections",
  "Activity",
] as const;

export const REPORTS = ["Profit & Loss", "NOI", "Cash flow", "Trial balance"] as const;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const ISO_TS_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})\b/;
const SNAKE_RE = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/;
const CENTS_RE = /\b(?:[A-Za-z]+)?Cents\b|\bamountCents\b|\bcents\b/;
const JSON_RE = /\{[^{}]*"[^"]+"\s*:/;
const RAW_MONEY_CENTS = /\b\d{4,}(?:\.\d+)?\s*cents\b/i;

export type SeedIds = {
  assetA: { id: string; name: string };
  assetB: { id: string; name: string };
  spaceA: { id: string; code: string; name: string };
  building: { id: string; code: string };
  floor: { id: string; code: string };
  vacantOffice: { id: string; code: string };
  partyA: { id: string; displayName: string };
  agreementA: { id: string; code: string };
  workOrder: { id: string; title: string };
  inspection: { id: string };
  coi: { id: string; policyNumber: string };
  maintenance: { id: string; title: string };
  triage: Array<{ id: string; fileName: string }>;
};

export async function prepareDesktop(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await mockAtlasTiles(page);
}

export async function setTheme(page: Page, theme: "light" | "dark"): Promise<void> {
  const current = await page.locator("html").getAttribute("data-theme");
  if (theme === "dark" && current !== "dark") {
    await page.getByRole("button", { name: /dark theme/i }).click();
  }
  if (theme === "light" && current === "dark") {
    await page.getByRole("button", { name: /light theme/i }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

export async function loadSeedIds(page: Page): Promise<SeedIds> {
  const assetA = await findByName<{ id: string; name: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
  const assetB = await findByName<{ id: string; name: string }>(
    page,
    "/api/v1/assets?limit=200",
    "name",
    "Prairie Sample Yard",
  );
  const spaceA = await findByName<{ id: string; code: string; name: string }>(
    page,
    "/api/v1/spaces?limit=200",
    "code",
    "STE-100",
  );
  const building = await findByName<{ id: string; code: string }>(page, "/api/v1/spaces?limit=200", "code", "BLDG-A");
  const floor = await findByName<{ id: string; code: string }>(page, "/api/v1/spaces?limit=200", "code", "FL-1");
  const vacantOffice = await findByName<{ id: string; code: string }>(page, "/api/v1/spaces?limit=200", "code", "OFF-1");
  const partyA = await findByName<{ id: string; displayName: string }>(
    page,
    "/api/v1/parties?limit=200",
    "displayName",
    PARTY_A,
  );
  const agreementA = await findByName<{ id: string; code: string }>(
    page,
    "/api/v1/agreements?limit=200",
    "code",
    AGREEMENT_A,
  );
  const workOrders = (await (await page.request.get("/api/v1/operations/work-orders?limit=50")).json()) as {
    items: Array<{ id: string; title: string }>;
  };
  const inspections = (await (await page.request.get("/api/v1/operations/inspections?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const cois = (await (await page.request.get("/api/v1/operations/coi?limit=50")).json()) as {
    items: Array<{ id: string; policyNumber: string }>;
  };
  const maintenance = (await (await page.request.get("/api/v1/operations/maintenance-schedules?limit=50")).json()) as {
    items: Array<{ id: string; title: string }>;
  };
  const triage = (await (await page.request.get("/api/v1/triage?limit=50")).json()) as {
    items: Array<{ id: string; fileName: string }>;
  };
  const seededWorkOrder = workOrders.items.find((item) => item.title === "Sample lobby latch") ?? workOrders.items[0];
  expect(seededWorkOrder, "seeded work order").toBeTruthy();
  expect(inspections.items[0], "seeded inspection").toBeTruthy();
  expect(cois.items[0], "seeded COI").toBeTruthy();
  expect(maintenance.items[0], "seeded maintenance schedule").toBeTruthy();
  const seededTriage = triage.items.find((item) => item.fileName === "sample-receipt.pdf" || item.fileName === "sample-invoice.pdf") ?? triage.items[0];
  expect(seededTriage, "seeded triage item").toBeTruthy();
  return {
    assetA,
    assetB,
    spaceA,
    building,
    floor,
    vacantOffice,
    partyA,
    agreementA,
    workOrder: seededWorkOrder!,
    inspection: inspections.items[0]!,
    coi: cois.items[0]!,
    maintenance: maintenance.items[0]!,
    triage: seededTriage ? [seededTriage, ...triage.items.filter((item) => item.id !== seededTriage.id)] : triage.items,
  };
}

export async function collectVisibleCopy(page: Page): Promise<string> {
  return page.evaluate(() => {
    const chunks: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (parent) {
        const style = getComputedStyle(parent);
        const hidden =
          style.display === "none" ||
          style.visibility === "hidden" ||
          parent.closest("[hidden], [aria-hidden='true']");
        const text = node.textContent?.replace(/\s+/g, " ").trim() ?? "";
        if (!hidden && text) {
          chunks.push(text);
        }
      }
      node = walker.nextNode();
    }
    for (const option of document.querySelectorAll("option")) {
      const label = option.textContent?.replace(/\s+/g, " ").trim();
      if (label) {
        chunks.push(label);
      }
    }
    for (const el of document.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const attr of ["aria-label", "title", "placeholder"]) {
        const value = el.getAttribute(attr)?.trim();
        if (value) {
          chunks.push(value);
        }
      }
    }
    return chunks.join("\n");
  });
}

export function presentationDefects(copy: string): string[] {
  const defects: string[] = [];
  const snake = copy.match(SNAKE_RE);
  if (snake) {
    defects.push(`raw snake_case "${snake[0]}"`);
  }
  const uuid = copy.match(UUID_RE);
  if (uuid) {
    defects.push(`raw UUID "${uuid[0]}"`);
  }
  const iso = copy.match(ISO_TS_RE);
  if (iso) {
    defects.push(`raw UTC ISO timestamp "${iso[0]}"`);
  }
  const cents = copy.match(CENTS_RE);
  if (cents) {
    defects.push(`raw cents label "${cents[0]}"`);
  }
  const json = copy.match(JSON_RE);
  if (json) {
    defects.push(`raw JSON "${json[0]}"`);
  }
  const rawMoney = copy.match(RAW_MONEY_CENTS);
  if (rawMoney) {
    defects.push(`raw cents money "${rawMoney[0]}"`);
  }
  return defects;
}

export async function assertReadablePage(page: Page, label: string): Promise<void> {
  await waitForWorkspace(page);
  const copy = await collectVisibleCopy(page);
  const defects = presentationDefects(copy);
  expect(defects, `${label} readable presentation`).toEqual([]);
}

export async function visitAc2Pages(
  page: Page,
  ids: SeedIds,
  onPage: (label: string) => Promise<void>,
): Promise<void> {
  const visit = async (label: string, path: string) => {
    await page.goto(path);
    await waitForWorkspace(page);
    await onPage(label);
  };

  await visit("Overview", "/");
  await visit("Assets directory", "/assets");
  await visit("Space Hierarchy", "/assets?view=hierarchy");
  await visit("Atlas property preview", `/assets/atlas?select=asset:${ids.assetA.id}`);
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await onPage("Atlas property preview loaded");
  await visit("Atlas space preview", `/assets/atlas?select=space:${ids.spaceA.id}`);
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await onPage("Atlas space preview loaded");

  await visit("Asset dossier", `/assets/${ids.assetA.id}`);
  for (const tab of ASSET_TABS) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await waitForWorkspace(page);
    await onPage(`Asset ${tab}`);
  }

  await visit("Space dossier", `/spaces/${ids.spaceA.id}`);
  for (const tab of SPACE_TABS) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await waitForWorkspace(page);
    await onPage(`Space ${tab}`);
  }

  await visit("Party dossier", `/parties/${ids.partyA.id}`);
  for (const tab of PARTY_TABS) {
    const button = page.getByRole("button", { name: tab, exact: true });
    if (await button.count()) {
      await button.click();
      await waitForWorkspace(page);
      await onPage(`Party ${tab}`);
    }
  }

  await visit("Agreement dossier", `/agreements/${ids.agreementA.id}`);
  for (const tab of AGREEMENT_TABS) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await waitForWorkspace(page);
    await onPage(`Agreement ${tab}`);
  }

  await visit("Agreements list", "/agreements");
  await page.getByRole("button", { name: "Live Rent Roll" }).click();
  await waitForWorkspace(page);
  await onPage("Rent Roll");

  await visit("Ledger", "/ledger");
  for (const tab of LEDGER_TABS) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await waitForWorkspace(page);
    await onPage(`Ledger ${tab}`);
    if (tab === "Reports") {
      for (const report of REPORTS) {
        await page.getByRole("button", { name: report, exact: true }).click();
        await waitForWorkspace(page);
        await onPage(`Ledger report ${report}`);
      }
    }
  }

  await visit("Admin & Access", "/admin");
  await visit("Triage Inbox", "/vault?section=triage");
  await visit("Triage review", `/vault/triage/${ids.triage[0]!.id}`);
  await visit("Document Vault", "/vault?section=vault");

  const vault = (await (await page.request.get("/api/v1/vault/documents?limit=50")).json()) as {
    items: Array<{ id: string; title: string }>;
  };
  if (vault.items[0]) {
    await visit("Document dossier", `/vault/documents/${vault.items[0].id}`);
  } else {
    await onPage("Document dossier missing from default seed");
  }

  await visit("Operations Work Orders", "/operations?section=work-orders");
  await visit("Operations Maintenance", "/operations?section=maintenance");
  await visit("Operations Inspections", "/operations?section=inspections");
  await visit("Operations Insurance", "/operations?section=insurance");
  await expect(page.getByText(/Show all|Insurance certificate|Inspection scheduled/).first()).toBeVisible();
  const showAll = page.getByRole("button", { name: /Show all/ });
  if (await showAll.count()) {
    await showAll.click();
    await expect(page.getByText(/Inspection scheduled|Move-in inspection|move_in/).first()).toBeVisible();
    await onPage("Operations Insurance expanded");
  }
  await visit("Work order dossier", `/operations/work-orders/${ids.workOrder.id}`);
  await visit("Inspection dossier", `/operations/inspections/${ids.inspection.id}`);
  await visit("COI dossier", `/operations/coi/${ids.coi.id}`);
  await visit("Maintenance dossier", `/operations/maintenance/${ids.maintenance.id}`);
}

export async function atlasLayoutMetrics(page: Page): Promise<{
  mapHeight: number;
  mapWidth: number;
  sideWidth: number;
  gap: number;
  mapRatio: number;
  fallback: boolean;
}> {
  return page.evaluate(() => {
    const map = document.querySelector(".atlas-map, .atlas-fallback") as HTMLElement | null;
    const layout = document.querySelector(".atlas-layout") as HTMLElement | null;
    if (!map || !layout) {
      throw new Error("Atlas map or layout missing");
    }
    const side = layout.children[1] as HTMLElement | undefined;
    const mapBox = map.getBoundingClientRect();
    const sideBox = side?.getBoundingClientRect();
    const sideWidth = sideBox?.width ?? 0;
    const gap = sideBox ? Math.max(0, sideBox.left - mapBox.right) : 0;
    const combined = mapBox.width + sideWidth;
    return {
      mapHeight: mapBox.height,
      mapWidth: mapBox.width,
      sideWidth,
      gap,
      mapRatio: combined > 0 ? mapBox.width / combined : 0,
      fallback: map.classList.contains("atlas-fallback"),
    };
  });
}

export async function visibleMapRatio(page: Page): Promise<number> {
  return page.evaluate(() => {
    const map = document.querySelector(".atlas-map, .atlas-fallback") as HTMLElement | null;
    if (!map) {
      return 0;
    }
    const box = map.getBoundingClientRect();
    const visible = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
    return box.height > 0 ? Math.max(0, visible) / box.height : 0;
  });
}

export async function leafletZoom(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const tile = document.querySelector(".leaflet-tile") as HTMLImageElement | null;
    const match = tile?.src.match(/\/(\d+)\/\d+\/\d+/);
    return match ? Number(match[1]) : null;
  });
}

export function viewOnMap(page: Page) {
  return page.getByRole("link", { name: "View on map" }).or(page.getByRole("button", { name: "View on map" }));
}

export async function openSignedInContext(
  browser: Browser,
  timezoneId: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({
    viewport: DESKTOP,
    timezoneId,
    baseURL: process.env.SYS_E2E_BASE_URL ?? "http://127.0.0.1:3000",
  });
  const page = await context.newPage();
  await mockAtlasTiles(page);
  await ensureOwnerAdmin(page);
  return {
    page,
    close: async () => {
      await context.close();
    },
  };
}

export { SPACE_A };

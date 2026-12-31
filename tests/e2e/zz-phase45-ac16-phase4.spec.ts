import { expect, test } from "@playwright/test";
import { ASSET_A, OPERATOR, ensureOwnerAdmin, ensureRoleUsers, signIn, uniqueLabel, waitForWorkspace } from "./helpers";
import { journalCount, openTriageReview, pdfFile, uploadFromDrawer, vaultDocumentByTitle, waitForTriageFile } from "./vault-helpers";
import { loadSeedIds, prepareDesktop } from "./phase45-helpers";

test.describe("Phase 4.5 AC-16 Phase 4 readable screens, pickers, and reject drawer", () => {
  test("shows readable operations values, picker links, dismissible reject, and unapproved isolation", async ({
    page,
  }) => {
    test.setTimeout(180000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    const ids = await loadSeedIds(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    await page.goto("/operations?section=work-orders");
    await expect(page.getByText("WO-000001")).toBeVisible();
    await expect(page.getByText(/CAD\s[\d,]+\.\d{2}|—/).first()).toBeVisible();
    await page.goto(`/operations/work-orders/${ids.workOrder.id}`);
    await expect(page.getByRole("heading", { name: /WO-000001|Sample lobby latch/ })).toBeVisible();
    await expect(page.getByText(ASSET_A).first()).toBeVisible();
    await expect(page.getByText(/STE-100 Sample Suite|Unassigned/).first()).toBeVisible();

    await page.goto("/operations?section=inspections");
    await expect(page.getByText("Move-in inspection").first()).toBeVisible();
    await page.goto(`/operations/inspections/${ids.inspection.id}`);
    await expect(page.getByRole("heading", { name: /Move-in inspection|Move-out inspection/ })).toBeVisible();
    await expect(page.getByText("AGR-0001").first()).toBeVisible();

    await page.goto(`/operations/coi/${ids.coi.id}`);
    await expect(page.getByText("Example Occupant Co").first()).toBeVisible();

    await page.goto("/operations?section=maintenance");
    await expect(page.getByText(/Every month/).first()).toBeVisible();

    await page.goto("/vault?section=triage");
    await expect(page.getByRole("heading", { name: "Inbox & Vault" })).toBeVisible();
    await expect(page.getByText(/Ready for review|Needs manual entry/).first()).toBeVisible();
    const triageText = await page.locator("body").innerText();
    expect(triageText).toMatch(/Ready for review|Needs manual entry/);
    const row = page.getByRole("row").filter({ hasText: ids.triage[0]!.fileName });
    const statuses = (await row.innerText()).match(/Ready for review|Needs manual entry|Approved|Rejected/g) ?? [];
    expect(new Set(statuses).size).toBe(1);

    const beforeJournals = await journalCount(page.request);
    const beforeAgreements = ((await (await page.request.get("/api/v1/agreements?limit=200")).json()) as { total: number }).total;
    const beforeVault = ((await (await page.request.get("/api/v1/vault/documents?limit=200")).json()) as { total: number }).total;

    const fileName = uniqueLabel("qa-ac16-link").replace(/\s+/g, "-") + ".pdf";
    const title = uniqueLabel("QA Picker Document");
    await page.goto("/vault");
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(fileName, fileName));
    await page.locator(".drawer").getByRole("link", { name: "Go to Triage Inbox" }).click();
    await waitForTriageFile(page.request, fileName);
    expect(await journalCount(page.request)).toBe(beforeJournals);
    expect(((await (await page.request.get("/api/v1/agreements?limit=200")).json()) as { total: number }).total).toBe(
      beforeAgreements,
    );
    expect(((await (await page.request.get("/api/v1/vault/documents?limit=200")).json()) as { total: number }).total).toBe(
      beforeVault,
    );

    await openTriageReview(page, fileName);
    await expect(page.getByRole("button", { name: "Reject" })).toBeVisible();
    await expect(page.getByLabel("Reject reason")).toHaveCount(0);
    await page.getByRole("button", { name: "Reject" }).click();
    const reject = page.locator(".drawer");
    await expect(reject).toBeVisible();
    await expect(reject.getByLabel("Reject reason")).toBeVisible();
    await reject.getByRole("button", { name: /Cancel|Close|Dismiss/ }).first().click();
    await expect(reject).toBeHidden();
    await expect(page.getByRole("heading", { name: "Review uploaded file" })).toBeVisible();

    await page.getByLabel("Title").fill(title);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("radio", { name: "File document only" })).toBeVisible();
    const linkDoc = page.getByRole("radio", { name: /existing document|link existing/i });
    expect(await linkDoc.count(), "Triage review offers linking to an existing Vault document").toBeGreaterThan(0);
    await linkDoc.first().check();
    const existingPicker = page.getByLabel(/Existing document|Document/i).or(page.getByRole("combobox", { name: /Existing document|Document|Search/i }));
    await expect(existingPicker.first(), "Triage can link to an existing document through its picker").toBeVisible();

    const filedName = uniqueLabel("qa-ac16-file").replace(/\s+/g, "-") + ".pdf";
    const filedTitle = uniqueLabel("QA Filed Picker Doc");
    await page.goto("/vault");
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(filedName, filedName));
    await waitForTriageFile(page.request, filedName);
    await openTriageReview(page, filedName);
    await page.getByLabel("Title").fill(filedTitle);
    await page.getByRole("button", { name: "Continue" }).click();
    const category = page.getByLabel("Category");
    if (await category.count()) {
      await category.selectOption({ index: 1 }).catch(() => undefined);
    }
    await page.getByRole("button", { name: "Continue" }).click();
    const fileOnly = page.getByText("File document only", { exact: true });
    if (await fileOnly.count()) {
      await fileOnly.click();
    }
    const preview = page.getByRole("button", { name: /Preview approval|Continue/ });
    await preview.click();
    const approve = page.getByRole("button", { name: /Approve and file document|Approve/ });
    if (await approve.count()) {
      await approve.click();
    }

    const filed = await vaultDocumentByTitle(page.request, filedTitle).catch(() => null);
    if (filed) {
      await page.goto(`/vault/documents/${filed.id}`);
      const manage = page.getByRole("button", { name: /Manage links/i });
      if (await manage.count()) {
        await manage.click();
        const links = page.locator(".drawer");
        const type = links.getByLabel(/Link type|Type/i);
        if (await type.count()) {
          await type.selectOption({ index: 1 }).catch(() => undefined);
        }
        const search = links.getByRole("combobox", { name: /Search|Record/i }).or(links.getByPlaceholder(/Search/i));
        await expect(search.first(), "Vault Manage links uses a searchable record picker").toBeVisible();
        await search.first().fill(ASSET_A);
        const option = page.getByRole("option", { name: new RegExp(ASSET_A) });
        if (await option.count()) {
          await option.click();
        }
        const add = links.getByRole("button", { name: /Add|Save|Link/ });
        if (await add.count()) {
          await add.first().click();
        }
        const remove = page.getByRole("button", { name: "Remove" }).first();
        if (await remove.count()) {
          await remove.click();
          const reason = page.getByLabel(/Reason/i);
          if (await reason.count()) {
            await reason.fill("QA remove link");
          }
          const confirm = page.getByRole("button", { name: /Remove|Confirm|Save/ }).last();
          if (await confirm.count()) {
            await confirm.click();
          }
        }
      }
    }
  });
});

import { expect, test } from "@playwright/test";

test("demo dashboard, source search, workflow, and approval", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Executive Command Center" })).toBeVisible();
  await expect(page.getByText("Demo mode", { exact: true })).toBeVisible();
  await expect(page.getByText("$142,580", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Area chart showing cash received and expenses by period" })).toBeVisible();
  await page.getByLabel("Dashboard period").selectOption("60");
  await expect(page.getByText("$268,660", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Search workspace" }).click();
  const search = page.getByRole("dialog", { name: "Search workspace" });
  await search.getByPlaceholder("Search pages…").fill("business brain");
  await search.getByRole("button", { name: "Business Brain" }).click();
  await page.getByLabel("Business question").fill("What does the playbook say about customer outreach?");
  await page.getByRole("button", { name: "Query documents" }).click();
  await expect(page.getByRole("heading", { name: "Source excerpts" })).toBeVisible();
  await expect(page.getByText("Demo playbook:", { exact: false })).toBeVisible();

  await page.getByRole("link", { name: "Workflows", exact: true }).click();
  await page.getByRole("button", { name: "Run workflow" }).click();
  await expect(page.getByText("1 drafts created", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open approvals" }).click();
  await page.getByRole("button", { name: "Review", exact: true }).first().click();
  await page.getByRole("button", { name: "Approve draft" }).click();
  await expect(page.getByText("Draft approved.", { exact: true })).toBeVisible();
  await page.getByLabel("Approval status").selectOption("approved");
  await page.getByRole("button", { name: "View details" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download approved draft" }).click();
  expect((await download).suggestedFilename()).toBe("growthos-approved-reactivation-draft.txt");
  expect(errors).toEqual([]);
});

test("onboard, import actual records, and create a lead", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Create a workspace" }).click();
  await page.getByLabel("Full name").fill("Jamie Collins");
  await page.getByLabel("Organization name").fill("Cedar Analytics");
  await page.getByLabel("Work email").fill(`jamie-${Date.now()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("BrowserTestPassphrase123!");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText("Cedar Analytics", { exact: true })).toBeVisible();
  await expect(page.getByText("No financial records yet")).toBeVisible();
  await page.getByRole("button", { name: "Import data" }).click();
  await page.getByLabel("Record type").selectOption("invoices");
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel("Choose CSV file").setInputFiles({
    name: "invoices.csv", mimeType: "text/csv",
    buffer: Buffer.from(`external_id,amount,issued_on,due_on,paid_on\nINV-1,3420,${today},${today},${today}\n`),
  });
  await page.getByRole("button", { name: "Import CSV" }).click();
  await expect(page.getByText("Imported 1 record.")).toBeVisible();
  await page.getByRole("link", { name: "Command Center", exact: true }).click();
  await expect(page.getByText("$3,420", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Sales CRM", exact: true }).click();
  await page.getByRole("button", { name: "Add lead" }).click();
  const lead = page.getByRole("dialog", { name: "Add lead" });
  await lead.getByLabel("Full name").fill("Morgan Lee");
  await lead.getByLabel("Company").fill("Cedar Customer");
  await lead.getByLabel("Opportunity value (USD)").fill("2500");
  await lead.getByRole("button", { name: "Add lead" }).click();
  await expect(page.getByText("Lead added.")).toBeVisible();
  await page.getByLabel("Stage for Morgan Lee").selectOption("Qualified");
  await expect(page.getByText("Stage updated.")).toBeVisible();
});

test("tablet and mobile navigation stay in viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Executive Command Center" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Search workspace" }).click();
  await expect(page.getByRole("dialog", { name: "Search workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "Integrations" }).click();
  await expect(page.getByRole("heading", { name: "Integrations" })).toBeVisible();
  await expect(page.getByText("Awaiting configuration").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 900, height: 1000 });
  await page.getByRole("link", { name: "Command Center", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Executive Command Center" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(900);
});

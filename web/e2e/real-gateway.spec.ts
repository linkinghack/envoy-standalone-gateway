import {expect, test, type Page} from "@playwright/test";

const adminPassword = process.env.ESGW_REAL_ADMIN_PASSWORD ?? "";

test.describe.configure({mode: "serial"});

test("real configuration form round-trips through YAML", async ({page}) => {
  await login(page);
  await page.goto("/configuration");
  await expect(page.getByRole("heading", {name: "Edit gateway routes"})).toBeVisible();

  await page.getByLabel("New object kind").selectOption("Policy");
  await page.getByLabel("New object name").fill("browser-proof");
  await page.getByRole("button", {name: "Start object"}).click();
  await page.getByText("Header Modifier", {exact: true}).locator("xpath=../..").getByRole("button", {name: "Add"}).click();
  await page.getByRole("button", {name: "Save object"}).click();
  await expect(page.getByRole("status")).toContainText("Object saved to the filesystem draft.");

  await page.getByRole("tab", {name: "YAML source"}).click();
  await page.getByRole("button", {name: /90-api-policy-browser-proof\.yaml/}).click();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await expect(page.locator(".view-lines")).toContainText("browser-proof");

  await page.getByRole("tab", {name: "Objects"}).click();
  await page.getByRole("button", {name: /browser-proof/}).click();
  await expect(page.getByRole("heading", {name: "browser-proof"})).toBeVisible();

  page.once("dialog", async (dialog) => await dialog.accept());
  await page.getByRole("button", {name: "Delete"}).click();
  await expect(page.getByRole("status")).toContainText("Object removed from the filesystem draft.");
  await page.getByRole("group", {name: "Protocol resource type"})
    .getByRole("button", {name: /^Upstream \d+$/}).click();
  await page.getByRole("button", {name: /echo.*Upstream/}).click();
  await page.getByLabel("Weight").fill("3");
  await page.getByRole("button", {name: "Save object"}).click();
  await expect(page.getByRole("status")).toContainText("Object saved to the filesystem draft.");
});

test("real release publishes and rolls back through Envoy confirmation", async ({page}) => {
  await login(page);
  await page.goto("/releases");
  await page.getByRole("button", {name: "Preview current draft"}).click();
  await expect(page.getByText("Preview is ready for operator review.")).toBeVisible();
  await expect(page.getByText("static", {exact: true})).toBeVisible();
  await page.getByLabel("Change message").fill("browser real release");
  await page.getByRole("button", {name: "Publish reviewed draft"}).click();
  await expect(page.getByText("Publish accepted. The delivery run is now confirming with Envoy.")).toBeVisible();
  await expect(page.getByText("Envoy confirmed")).toBeVisible({timeout: 20_000});
  await expect(page.getByText("browser real release").first()).toBeVisible();

  await page.getByRole("button", {name: /v1.*static hot restart e2e/}).click();
  await page.getByRole("button", {name: "Roll back selected"}).click();
  await expect(page.getByText("Unsaved draft content is overwritten.")).toBeVisible();
  await page.getByRole("button", {name: "Replace draft and publish"}).click();
  await expect(page.getByText("Rollback publish accepted; confirmation is in progress.")).toBeVisible();
  await expect(page.getByText("Envoy confirmed")).toBeVisible({timeout: 20_000});
});

async function login(page: Page) {
  if (!adminPassword) throw new Error("ESGW_REAL_ADMIN_PASSWORD is required");
  await page.goto("/");
  const loginHeading = page.getByRole("heading", {name: "Welcome back"});
  const overviewHeading = page.getByRole("heading", {name: "Gateway operations"});
  await expect(loginHeading.or(overviewHeading)).toBeVisible();
  if (await loginHeading.isVisible()) {
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password").fill(adminPassword);
    await page.getByRole("button", {name: "Sign in"}).click();
  }
  await expect(overviewHeading).toBeVisible();
}

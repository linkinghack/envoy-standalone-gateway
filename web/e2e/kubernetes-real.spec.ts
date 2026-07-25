import {expect, test, type Page} from "@playwright/test";

const adminPassword = process.env.ESGW_REAL_ADMIN_PASSWORD ?? "";
const kubernetesRuntime = process.env.ESGW_REAL_KUBERNETES === "1";

test("real Kubernetes Service snapshots into a platform-neutral Upstream", async ({page}) => {
  test.skip(!kubernetesRuntime, "requires the kind runtime fixture");
  await login(page);
  await page.goto("/configuration");
  await expect(page.getByRole("heading", {name: "Edit gateway routes"})).toBeVisible();

  await page.getByRole("group", {name: "Protocol resource type"})
    .getByRole("button", {name: /^Upstream \d+$/}).click();
  await page.getByRole("button", {name: /placeholder.*Upstream/}).click();
  await page.getByRole("button", {name: /Snapshot a Kubernetes Service/}).click();
  await page.getByRole("combobox", {name: "Namespace", exact: true}).selectOption("shop");
  await page.getByRole("combobox", {name: "Service", exact: true}).selectOption("shop/backend");
  await page.getByRole("combobox", {name: "Service port", exact: true}).selectOption("80");
  await expect(page.getByText(/\d+\.\d+\.\d+\.\d+:8080/)).toBeVisible();
  await page.getByRole("button", {name: "Use 1 endpoints"}).click();
  await page.getByRole("button", {name: "Save object"}).click();
  await expect(page.getByRole("status")).toContainText("Object saved to the filesystem draft.");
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

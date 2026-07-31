import {expect, test, type Page} from "@playwright/test";

const adminPassword = process.env.ESGW_REAL_ADMIN_PASSWORD ?? "";
const proxyURL = process.env.ESGW_REAL_PROXY_URL ?? "";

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

test("real Graph saves, validates, publishes and resolves to Envoy topology metrics", async ({page}) => {
  test.setTimeout(90_000);
  if (!proxyURL) throw new Error("ESGW_REAL_PROXY_URL is required");
  await login(page);
  await page.goto("/configuration");
  await page.getByRole("tab", {name: "Graph"}).click();
  await page.getByText("Object type").locator("..").getByRole("combobox").selectOption("Policy");
  await page.getByPlaceholder("orders-api").fill("graph-proof");
  await page.getByRole("button", {name: "Add to draft"}).click();
  await page.getByLabel("Relationship target").selectOption({label: "Route / echo"});
  await page.getByRole("button", {name: "Connect"}).click();
  await expect(page.getByText("2 pending")).toBeVisible();
  await page.getByRole("button", {name: "Save graph"}).click();
  await expect(page.getByRole("status")).toContainText("2 graph mutations saved atomically.");

  await page.getByRole("button", {name: "Validate draft"}).click();
  await expect(page.getByText("Draft compiles cleanly")).toBeVisible();
  await page.getByRole("button", {name: "Review & publish"}).click();
  await page.getByRole("button", {name: "Build publish preview"}).click();
  await expect(page.getByText(/Preview is valid/)).toBeVisible();
  await page.getByLabel("Change message").fill("graph editor real release");
  await page.getByRole("button", {name: "Publish to Envoy"}).click();
  await expect.poll(async () => {
    const response = await page.request.get("/api/v1/config/status");
    if (!response.ok()) return false;
    const status = await response.json() as {delivery?: {state?: string}};
    return status.delivery?.state === "awaiting_confirm" || status.delivery?.state === "effective";
  }, {timeout: 20_000}).toBe(true);

  // Exercise both sides of the static hot-restart window. Requests remain 200
  // while the final epoch also accumulates enough samples for the metric graph.
  for (let batch = 0; batch < 20; batch++) {
    for (let index = 0; index < 10; index++) {
      const response = await page.request.get(proxyURL, {headers: {Host: "gateway.test"}});
      expect(response.status()).toBe(200);
    }
    await page.waitForTimeout(1_000);
  }

  await page.goto("/topology");
  await expect(page.getByRole("heading", {name: "Effective traffic topology"})).toBeVisible();
  await expect(page.getByRole("button", {name: /Route condition:.*gateway\.test/}).first()).toBeVisible({timeout: 20_000});
  await expect(page.getByText("us/echo", {exact: true}).first()).toBeVisible();
  await page.getByText("us/echo", {exact: true}).first().click();
  await expect(page.getByRole("button", {name: "Show 1 endpoint in graph"})).toBeVisible();
  await page.getByRole("button", {name: "Show 1 endpoint in graph"}).click();
  const endpointNode = page.locator('article[aria-roledescription="traffic topology node"]')
    .filter({hasText: /^endpoint/});
  await expect(endpointNode).toBeVisible();
  await expect(endpointNode).toContainText(/\d+\.\d+\.\d+\.\d+:\d+/);
  await expect(endpointNode).toContainText("HEALTHY");
  let liveMetricsVisible = false;
  for (let batch = 0; batch < 20 && !liveMetricsVisible; batch++) {
    for (let index = 0; index < 10; index++) {
      const response = await page.request.get(proxyURL, {headers: {Host: "gateway.test"}});
      expect(response.status()).toBe(200);
    }
    await page.getByRole("button", {name: "Refresh snapshot"}).click();
    await page.waitForTimeout(500);
    const body = await page.locator("body").innerText();
    liveMetricsVisible = body.includes("2xx") && /(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9])\/s/.test(body);
  }
  expect(liveMetricsVisible).toBe(true);
  await expect(page.getByText("5xx", {exact: false}).first()).toBeVisible();
  await expect(page.getByText("conn", {exact: false}).first()).toBeVisible();
});

test("real Graph preserves local work after an external resource-version conflict", async ({page}) => {
  await login(page);
  await page.goto("/configuration");
  await page.getByRole("tab", {name: "Graph"}).click();
  await page.getByPlaceholder("orders-api").fill("conflict-local");
  await page.getByRole("button", {name: "Add to draft"}).click();

  const origin = new URL(page.url()).origin;
  const current = await page.request.get(`${origin}/api/v1/config/objects`);
  expect(current.status()).toBe(200);
  const list = await current.json() as {resourceVersion: string};
  const external = await page.request.post(`${origin}/api/v1/config/objects/batch`, {
    headers: {"Content-Type": "application/json", "X-ESGW-Request": "1"},
    data: {
      expectedResourceVersion: list.resourceVersion,
      mutations: [{op: "upsert", object: {apiVersion: "esgw/v1alpha1", kind: "Policy", metadata: {name: "external-revision"}, spec: {headerModifier: {request: {}}}}}],
    },
  });
  expect(external.status()).toBe(200);

  await page.getByRole("button", {name: "Save graph"}).click();
  await expect(page.getByText(/Your local graph is preserved/)).toBeVisible();
  await expect(page.getByText("1 pending")).toBeVisible();
  await expect(page.getByRole("button", {name: "Download changes"})).toBeVisible();
});

test("real release publishes and rolls back through Envoy confirmation", async ({page}) => {
  await login(page);
  await page.goto("/configuration");
  await page.getByRole("group", {name: "Protocol resource type"})
    .getByRole("button", {name: /^Upstream \d+$/}).click();
  await page.getByRole("button", {name: /echo.*Upstream/}).click();
  await page.getByLabel("Weight").fill("4");
  await page.getByRole("button", {name: "Save object"}).click();
  await expect(page.getByRole("status")).toContainText("Object saved to the filesystem draft.");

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

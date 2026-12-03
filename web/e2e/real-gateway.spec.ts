import { expect, test } from "@playwright/test";

const gatewayUrl = process.env.ESGW_REAL_GATEWAY_URL;
const adminPassword = process.env.ESGW_REAL_ADMIN_PASSWORD ?? "";

test.describe("Real gateway end-to-end console journey", () => {
  test.skip(!gatewayUrl || process.env.ESGW_REAL_KUBERNETES === "1", "requires ESGW_REAL_GATEWAY_URL");

  test("logs in, edits and publishes twice, inspects observability, and rolls back to v1", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel("用户名").fill("admin");
    await page.getByLabel("密码").fill(adminPassword);
    await page.getByRole("button", { name: /登录控制台/ }).click();
    await expect(page.getByRole("heading", { name: "网关概览" })).toBeVisible();

    // Edit & publish #1: add a Policy
    await page.goto("/config/policies");
    await page.getByRole("button", { name: /新建 Policy/ }).click();
    await page.getByLabel("Policy 名称").fill("console-e2e-headers");
    await page.getByRole("button", { name: /创建并写入草稿/ }).click();
    await expect(page.getByText("console-e2e-headers")).toBeVisible();

    await page.goto("/releases");
    await expect(page.getByText("校验通过")).toBeVisible();
    await page.getByLabel(/发布说明/).fill("real-desktop publish 1");
    await page.getByRole("button", { name: "确认发布至 Envoy" }).click();
    await expect(page.getByText(/Envoy 已确认加载并生效新配置/)).toBeVisible({ timeout: 25_000 });

    // Edit & publish #2: update Gateway serverHeader
    await page.goto("/config/gateway");
    await page.getByPlaceholder(/esgw/).fill("esgw-e2e");
    await page.getByRole("button", { name: "保存全局设置" }).click();

    await page.goto("/releases");
    await expect(page.getByText("校验通过")).toBeVisible();
    await page.getByLabel(/发布说明/).fill("real-desktop publish 2");
    await page.getByRole("button", { name: "确认发布至 Envoy" }).click();
    await expect(page.getByText(/Envoy 已确认加载并生效新配置/)).toBeVisible({ timeout: 25_000 });

    // Inspect runtime, topology, and stats
    await page.goto("/runtime");
    await expect(page.getByRole("heading", { name: /运行状态/ })).toBeVisible();
    await page.goto("/topology");
    await expect(page.getByRole("heading", { name: "实时生效流量拓扑" })).toBeVisible();
    await page.goto("/stats");
    await expect(page.getByRole("heading", { name: "流量统计" })).toBeVisible();

    // Rollback to v1 with immediate publish (#3)
    await page.goto("/releases");
    await page.getByRole("tab", { name: /版本历史与回滚/ }).click();
    const v1Row = page.locator("tr", { hasText: /^v1\b/ }).first();
    await v1Row.getByRole("button", { name: "回滚" }).click();
    await page.getByLabel(/立即回滚并直接发布至 Envoy/).check();
    await page.getByRole("button", { name: "立即回滚并发布" }).click();
    await expect(page.getByText(/Envoy 已确认加载并生效新配置/)).toBeVisible({ timeout: 25_000 });

    expect(consoleErrors).toEqual([]);
  });
});

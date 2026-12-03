import { expect, test } from "@playwright/test";

const gatewayUrl = process.env.ESGW_REAL_GATEWAY_URL;
const adminPassword = process.env.ESGW_REAL_ADMIN_PASSWORD ?? "";

test.describe("Kubernetes real discovery console snapshot", () => {
  test.skip(
    !gatewayUrl || process.env.ESGW_REAL_KUBERNETES !== "1",
    "requires ESGW_REAL_GATEWAY_URL and ESGW_REAL_KUBERNETES=1",
  );

  test("fills static endpoint snapshot from discovered Kubernetes service into placeholder upstream", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel("用户名").fill("admin");
    await page.getByLabel("密码").fill(adminPassword);
    await page.getByRole("button", { name: /登录控制台/ }).click();
    await expect(page.getByRole("heading", { name: "网关概览" })).toBeVisible();

    await page.goto("/config/upstreams");
    const row = page.locator("tr", { hasText: "placeholder" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "编辑" }).click();

    await expect(page.getByText("Kubernetes Service 发现", { exact: true })).toBeVisible();
    const serviceButton = page.locator("button", { hasText: "8080" }).first();
    await expect(serviceButton).toBeVisible();
    await serviceButton.click();

    await page.getByRole("button", { name: "填入静态端点快照" }).click();
    await page.getByRole("button", { name: "保存至草稿" }).click();
    await expect(page.getByText(/已保存 Upstream/)).toBeVisible();
  });
});

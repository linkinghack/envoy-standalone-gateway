import { defineConfig } from "@playwright/test";

const realGatewayUrl = process.env.ESGW_REAL_GATEWAY_URL;
const previewPort = 4173;
const previewUrl = `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: realGatewayUrl ?? previewUrl,
    trace: "retain-on-failure",
  },
  webServer: realGatewayUrl
    ? undefined
    : {
        command: `npm run preview -- --host 127.0.0.1 --port ${previewPort} --strictPort`,
        url: previewUrl,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      },
  projects: [
    {
      name: "desktop",
      testMatch: /console\.spec\.ts/,
      use: {
        browserName: "chromium",
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile",
      testMatch: /console\.spec\.ts/,
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: "real-desktop",
      testMatch: /(real-gateway|kubernetes-real)\.spec\.ts/,
      use: {
        browserName: "chromium",
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
});

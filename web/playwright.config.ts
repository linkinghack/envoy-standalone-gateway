import {defineConfig, devices} from "@playwright/test";

const realGatewayURL = process.env.ESGW_REAL_GATEWAY_URL;
const realTestMatch = /(?:real-gateway|kubernetes-real)\.spec\.ts/;
const noProxy = [process.env.NO_PROXY, process.env.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");

// Playwright's webServer probe honors proxy environment variables, but not the
// operating system's localhost bypass list. Keep local readiness checks local.
process.env.NO_PROXY = noProxy;
process.env.no_proxy = noProxy;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: 0,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  projects: [
    {name: "desktop", testIgnore: realTestMatch, use: {...devices["Desktop Chrome"]}},
    ...(realGatewayURL ? [
      {name: "real-desktop", testMatch: realTestMatch, use: {...devices["Desktop Chrome"], baseURL: realGatewayURL}},
    ] : []),
  ],
  webServer: realGatewayURL ? undefined : {
    command: "npm run dev -- --host 127.0.0.1 --port 4173",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
  },
});

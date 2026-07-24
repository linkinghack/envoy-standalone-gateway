import {defineConfig, devices} from "@playwright/test";

const realGatewayURL = process.env.ESGW_REAL_GATEWAY_URL;
const realTestMatch = /(?:real-gateway|kubernetes-real)\.spec\.ts/;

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
    {
      name: "mobile",
      testIgnore: realTestMatch,
      use: {
        ...devices["Desktop Chrome"],
        viewport: {width: 390, height: 844},
        hasTouch: true,
        isMobile: true,
      },
    },
    ...(realGatewayURL ? [
      {name: "real-desktop", testMatch: realTestMatch, use: {...devices["Desktop Chrome"], baseURL: realGatewayURL}},
      {name: "real-mobile", testMatch: realTestMatch, use: {...devices["Desktop Chrome"], viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true, baseURL: realGatewayURL}},
    ] : []),
  ],
  webServer: realGatewayURL ? undefined : {
    command: "npm run dev -- --host 127.0.0.1 --port 4173",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
  },
});

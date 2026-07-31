import {expect, test, type Page} from "@playwright/test";

test("restores a session and renders the operational overview", async ({page}) => {
  await mockAuthenticatedGateway(page);
  await page.goto("/");
  await expect(page.getByRole("heading", {name: "Gateway operations"})).toBeVisible();
  await expect(page.getByText("Ready", {exact: true}).first()).toBeVisible();
  await expect(page.getByText("1.39.0")).toBeVisible();
  if (process.env.ESGW_SCREENSHOT) {
    await page.screenshot({path: process.env.ESGW_SCREENSHOT, fullPage: true});
  }
});

test("releases workbench previews a draft and exposes confirmation evidence", async ({page}) => {
  await mockAuthenticatedGateway(page);
  await page.route("**/api/v1/config/draft", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "draft-rv-1", files: [{path: "config.d/listener.yaml", content: "kind: Listener"}]})}));
  await page.route(/\/api\/v1\/config\/versions(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [{id: 2, createdAt: "2026-07-23T12:00:00Z", author: "admin", message: "edge listener", mode: "xds", irVersion: "ir-2", state: "effective", parentId: 1}], total: 1})}));
  await page.route(/\/api\/v1\/config\/publish-runs(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [{id: 9, versionId: 2, triggerBy: "admin", state: "EFFECTIVE", baseResourceVersion: "draft-rv-1", diagnostics: [], diff: {}, createdAt: "2026-07-23T12:00:00Z", updatedAt: "2026-07-23T12:01:00Z"}], total: 1})}));
  await page.route("**/api/v1/config/versions/2", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({id: 2, createdAt: "2026-07-23T12:00:00Z", author: "admin", message: "edge listener", mode: "xds", irVersion: "ir-2", state: "effective", parentId: 1})}));
  await page.route("**/api/v1/config/versions/2/config", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "snapshot-2", files: [{path: "config.d/listener.yaml", content: "kind: Listener"}]})}));
  await page.route("**/api/v1/config/versions/2/compiled**", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({version: "ir-2", resources: []})}));
  await page.route("**/api/v1/config/versions/2/diff**", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({from: 1, to: 2, files: [{path: "config.d/listener.yaml", status: "changed"}], changes: [{kind: "listener", name: "edge", status: "changed"}]})}));
  await page.route("**/api/v1/config/preview", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({ok: true, mode: "xds", draftResourceVersion: "draft-rv-1", previewToken: "v1:preview", diagnostics: [], sourceDiff: {from: 1, to: 2, files: []}, resourceDiff: {changes: []}, target: {irVersion: "ir-preview", counts: {listeners: 1, clusters: 0, routes: 0, endpoints: 0, secrets: 0}}})}));
  await page.goto("/releases");
  await expect(page.getByRole("heading", {name: "Ship with evidence."})).toBeVisible();
  await page.getByRole("button", {name: "Preview current draft"}).click();
  await expect(page.getByText("Preview is ready for operator review.")).toBeVisible();
  await expect(page.getByText("Envoy confirmed")).toBeVisible();
  await expect(page.getByText("edge listener").first()).toBeVisible();
});

test("traffic workbench switches window and dimension with bounded telemetry", async ({page}) => {
  await mockAuthenticatedGateway(page);
  await page.route(/\/api\/v1\/stats\/overview(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({window: "15m0s", collectedAt: "2026-07-23T12:00:00Z", startedAt: "2026-07-23T11:45:00Z", stale: false, series: 7, byDimension: {route: 4, cluster: 3}, requestsRate: 18.4, successRate: 0.987, status: {"2xx": 17, "3xx": 0.4, "4xx": 0.7, "5xx": 0.3}, latency: {p50: 12, p90: 38, p99: 92}, connections: 6, health: {total: 4, healthy: 3, degraded: 1, healthyRate: 0.75}, circuit: {remainingRequests: 94, remainingConnections: 48}, reset: true})}));
  await page.route(/\/api\/v1\/stats\/series(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [
    {key: {dim: "route", name: "rt/checkout/primary", metric: "requests_total"}, kind: "counter", points: [{at: "2026-07-23T11:59:00Z", value: 16}, {at: "2026-07-23T12:00:00Z", value: 18}], resetAt: null},
    {key: {dim: "route", name: "rt/checkout/primary", metric: "responses_2xx"}, kind: "counter", points: [{at: "2026-07-23T11:59:00Z", value: 15}, {at: "2026-07-23T12:00:00Z", value: 17}], resetAt: null},
    {key: {dim: "route", name: "rt/checkout/primary", metric: "responses_5xx"}, kind: "counter", points: [{at: "2026-07-23T11:59:00Z", value: 0}, {at: "2026-07-23T12:00:00Z", value: 1}], resetAt: null},
    {key: {dim: "route", name: "rt/checkout/primary", metric: "latency_ms.p99"}, kind: "gauge", points: [{at: "2026-07-23T11:59:00Z", value: 76}, {at: "2026-07-23T12:00:00Z", value: 92}]},
  ], total: 4, window: "15m0s"})}));
  await page.goto("/stats");
  await expect(page.getByRole("heading", {name: "Traffic metrics"})).toBeVisible();
  await expect(page.getByText("A counter reset was detected")).toBeVisible();
  await expect(page.getByText("18.4 /s")).toBeVisible();
  await expect(page.getByText("rt/checkout/primary")).toBeVisible();
  await page.getByRole("button", {name: "cluster"}).click();
  await expect(page.getByRole("heading", {name: "cluster inventory"})).toBeVisible();
  await page.getByRole("button", {name: "1h"}).click();
  await expect(page.getByRole("button", {name: "1h"})).toHaveAttribute("aria-pressed", "true");
});

test("effective topology exposes labeled route flow, metrics, evidence and endpoint expansion", async ({page}) => {
  await mockAuthenticatedGateway(page);
  await page.route("**/api/v1/status/topology", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({
    nodeId: "esgw-node",
    ready: true,
    readyStatus: "LIVE",
    stale: false,
    collectedAt: "2026-07-31T12:00:00Z",
    lastSuccessAt: "2026-07-31T12:00:00Z",
    envoy: {version: "1.39.0", state: "LIVE", uptime: 120000000000, hot_restart_epoch: 0},
    version: {expected: "42", observed: "42", status: "CONFIRMED", at: "2026-07-31T12:00:00Z", elapsed: 1000000},
    nodes: [
      {id: "listener:public", kind: "listener", name: "lis/public", protocol: "HTTP", summary: "0.0.0.0:8080", owner: {kind: "Listener", name: "public"}, resourcePath: "config_dump.listeners[0]", metricRefs: [{dimension: "listener", name: "lis/public"}]},
      {id: "vhost:shop", kind: "virtual_host", name: "vh/shop", summary: "shop.example.test", owner: {kind: "Route", name: "shop"}, resourcePath: "routeConfigs[0].virtualHosts[0]"},
      {id: "route:shop:0", kind: "route", name: "rt/shop/main", summary: "#1 · GET|POST · prefix /api", owner: {kind: "Route", name: "shop"}, resourcePath: "routeConfigs[0].virtualHosts[0].routes[0]", metricRefs: [{dimension: "route", name: "rt/shop/main"}]},
      {id: "cluster:catalog", kind: "cluster", name: "us/catalog", summary: "1 endpoints", health: "HEALTHY", owner: {kind: "Upstream", name: "catalog"}, metricRefs: [{dimension: "cluster", name: "us/catalog"}], endpoints: [{address: "10.0.0.8", port: 8080, health: "HEALTHY"}]},
      {id: "endpoint:catalog:1", kind: "endpoint", name: "10.0.0.8:8080", summary: "HEALTHY", health: "HEALTHY"},
    ],
    edges: [
      {id: "edge:listener-vhost", source: "listener:public", target: "vhost:shop", kind: "host", match: {hostnames: ["shop.example.test"], priority: 0, summary: "#1 · host shop.example.test", ariaLabel: "Route condition: host shop.example.test"}},
      {id: "edge:vhost-route", source: "vhost:shop", target: "route:shop:0", kind: "route", match: {hostnames: ["shop.example.test"], methods: ["GET", "POST"], pathType: "prefix", path: "/api", headers: ["x-tenant=shop"], priority: 0, summary: "#1 · GET|POST · prefix /api · x-tenant=shop", ariaLabel: "Route condition: host shop.example.test, methods GET POST, prefix /api, header x-tenant=shop"}},
      {id: "edge:route-cluster", source: "route:shop:0", target: "cluster:catalog", kind: "backend", weight: 100},
      {id: "edge:cluster-endpoint", source: "cluster:catalog", target: "endpoint:catalog:1", kind: "endpoint"},
    ],
    warnings: [],
  })}));
  await page.route(/\/api\/v1\/stats\/series(?:\?.*)?$/, async (route) => {
    const dimension = new URL(route.request().url()).searchParams.get("dimension") ?? "route";
    const name = dimension === "listener" ? "lis/public" : dimension === "cluster" ? "us/catalog" : "rt/shop/main";
    await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [
      {key: {dim: dimension, name, metric: "requests_total"}, kind: "counter", points: [{at: "2026-07-31T12:00:00Z", value: 12}]},
      {key: {dim: dimension, name, metric: "responses_2xx"}, kind: "counter", points: [{at: "2026-07-31T12:00:00Z", value: 11}]},
      {key: {dim: dimension, name, metric: "responses_5xx"}, kind: "counter", points: [{at: "2026-07-31T12:00:00Z", value: 1}]},
    ], total: 3, window: "15m0s"})});
  });

  await page.goto("/topology");
  await expect(page.getByRole("heading", {name: "Effective traffic topology"})).toBeVisible();
  await expect(page.getByLabel("Effective traffic graph observed from Envoy")).toBeVisible();
  await expect(page.getByRole("button", {name: "Auto layout"})).toBeDisabled();
  expect(await page.getByLabel("Protocol").evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
  const listenerNode = page.locator(".react-flow__node").filter({hasText: "lis/public"});
  expect(await listenerNode.locator("h3").evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
  await expectGraphToFillCanvas(page, "Effective traffic graph observed from Envoy", 100);
  const listenerBox = await listenerNode.boundingBox();
  if (!listenerBox) throw new Error("runtime topology listener did not render");
  await page.mouse.move(listenerBox.x + listenerBox.width / 2, listenerBox.y + listenerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(listenerBox.x + listenerBox.width / 2 + 64, listenerBox.y + listenerBox.height / 2 + 32, {steps: 4});
  const movingListenerBox = await listenerNode.boundingBox();
  expect(movingListenerBox?.x).toBeGreaterThan(listenerBox.x + 32);
  expect(movingListenerBox?.y).toBeGreaterThan(listenerBox.y + 16);
  await page.mouse.up();
  await expect(page.getByRole("button", {name: "Auto layout"})).toBeEnabled();
  await page.getByRole("button", {name: "Auto layout"}).click();
  await expect(page.getByRole("button", {name: "Auto layout"})).toBeDisabled();
  const resetListenerBox = await listenerNode.boundingBox();
  expect(Math.abs((resetListenerBox?.x ?? 0) - listenerBox.x)).toBeLessThan(3);
  expect(Math.abs((resetListenerBox?.y ?? 0) - listenerBox.y)).toBeLessThan(3);
  await expect(page.getByRole("button", {name: /Route condition: host shop\.example\.test, methods GET POST/})).toBeVisible();
  await page.getByRole("button", {name: /Route condition: host shop\.example\.test, methods GET POST/}).click();
  await expect(page.getByText("x-tenant=shop", {exact: true})).toBeVisible();
  await expect(page.getByText("This edge does not claim synthetic QPS.")).toBeVisible();
  await page.getByRole("button", {name: "Close topology inspector"}).click();
  await page.getByText("us/catalog", {exact: true}).first().click();
  await page.getByRole("button", {name: "Show 1 endpoint in graph"}).click();
  await expect(page.getByText("10.0.0.8:8080").first()).toBeVisible();
  await expect(page.getByRole("link", {name: "Open configuration"})).toHaveAttribute("href", "/configuration?kind=Upstream&name=catalog");
  await expect(page.getByText("11.0 2xx").first()).toBeVisible();
  if (process.env.ESGW_TOPOLOGY_SCREENSHOT) {
    await page.screenshot({path: process.env.ESGW_TOPOLOGY_SCREENSHOT, fullPage: true});
  }
});

test("configuration graph opens in traffic lanes and follows pointer movement while dragging", async ({page}) => {
  await mockAuthenticatedGateway(page);
  const objects = [
    {apiVersion: "esgw/v1alpha1", kind: "Listener", metadata: {name: "detached-listener"}, spec: {port: 8080, protocol: "HTTP"}},
    {apiVersion: "esgw/v1alpha1", kind: "Route", metadata: {name: "detached-route"}, spec: {listeners: [], rules: []}},
    {apiVersion: "esgw/v1alpha1", kind: "Upstream", metadata: {name: "detached-upstream"}, spec: {endpoints: []}},
  ];
  await page.route("**/api/v1/config/draft", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "rv-lanes", files: [{path: "config.d/all.yaml", content: ""}]})}));
  await page.route(/\/api\/v1\/config\/objects(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: objects, total: objects.length, resourceVersion: "rv-lanes"})}));
  await page.route("**/api/v1/config/schemas", async (route) => await route.fulfill({status: 200, contentType: "application/schema+json", body: JSON.stringify({oneOf: []})}));

  await page.goto("/configuration");
  await page.getByRole("tab", {name: "Graph"}).click();
  await expect(page.getByLabel("Editable gateway traffic graph")).toBeVisible();
  expect(await page.getByRole("button", {name: "Undo"}).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
  expect(await page.getByLabel("Object type").evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);

  const listener = page.locator(".react-flow__node").filter({hasText: "detached-listener"});
  const route = page.locator(".react-flow__node").filter({hasText: "detached-route"});
  const upstream = page.locator(".react-flow__node").filter({hasText: "detached-upstream"});
  expect(await listener.locator("h3").evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
  await listener.scrollIntoViewIfNeeded();
  await expectGraphToFillCanvas(page, "Editable gateway traffic graph", 120);
  const [listenerBox, routeBox, upstreamBox] = await Promise.all([listener.boundingBox(), route.boundingBox(), upstream.boundingBox()]);
  if (!listenerBox || !routeBox || !upstreamBox) throw new Error("traffic lane nodes did not render");
  expect(listenerBox.x).toBeLessThan(routeBox.x);
  expect(routeBox.x).toBeLessThan(upstreamBox.x);

  await page.mouse.move(listenerBox.x + listenerBox.width / 2, listenerBox.y + listenerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(listenerBox.x + listenerBox.width / 2 + 80, listenerBox.y + listenerBox.height / 2 + 40, {steps: 4});
  await page.waitForTimeout(50);
  const movingBox = await listener.boundingBox();
  expect(movingBox?.x).toBeGreaterThan(listenerBox.x + 40);
  expect(movingBox?.y).toBeGreaterThan(listenerBox.y + 20);
  await page.mouse.up();

  if (process.env.ESGW_GRAPH_LAYOUT_SCREENSHOT) {
    await page.screenshot({path: process.env.ESGW_GRAPH_LAYOUT_SCREENSHOT, fullPage: true});
  }

  await page.getByRole("tab", {name: "YAML source"}).click();
  const editorLines = page.locator(".monaco-editor .view-lines");
  await expect(editorLines).toBeVisible();
  expect(await editorLines.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(15);
});

async function expectGraphToFillCanvas(page: Page, graphLabel: string, minimumGap: number) {
  const graph = page.getByLabel(graphLabel);
  const graphBox = await graph.boundingBox();
  const nodeBoxes = await graph.locator(".react-flow__node").evaluateAll((elements) => elements
    .map((element) => {
      const box = element.getBoundingClientRect();
      return {left: box.left, right: box.right};
    })
    .sort((left, right) => left.left - right.left));
  if (!graphBox || nodeBoxes.length < 2) throw new Error(`${graphLabel} did not render enough nodes to verify its default fit`);
  expect(nodeBoxes[0].left - graphBox.x).toBeLessThanOrEqual(50);
  expect(graphBox.x + graphBox.width - nodeBoxes.at(-1)!.right).toBeLessThanOrEqual(50);
  for (let index = 1; index < nodeBoxes.length; index += 1) {
    expect(nodeBoxes[index].left - nodeBoxes[index - 1].right).toBeGreaterThanOrEqual(minimumGap);
  }
}

test("design-maximum configuration graph stays interactive and bounded", async ({page}) => {
  await page.addInitScript(() => {
    const measurements: number[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) measurements.push(entry.duration);
    }).observe({type: "longtask", buffered: true});
    (window as unknown as {__graphLongTasks: number[]}).__graphLongTasks = measurements;
  });
  await mockAuthenticatedGateway(page);
  const objects = designMaximumObjects();
  await page.route("**/api/v1/config/draft", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "rv-design-max", files: [{path: "config.d/all.yaml", content: ""}]})}));
  await page.route(/\/api\/v1\/config\/objects(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: objects, total: objects.length, resourceVersion: "rv-design-max"})}));
  await page.route("**/api/v1/config/schemas", async (route) => await route.fulfill({status: 200, contentType: "application/schema+json", body: JSON.stringify({oneOf: []})}));

  await page.goto("/configuration");
  const started = performance.now();
  await page.getByRole("tab", {name: "Graph"}).click();
  await expect(page.getByLabel("Editable gateway traffic graph")).toBeVisible({timeout: 10_000});
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  const firstInteractiveMs = performance.now() - started;
  await page.getByRole("button", {name: "Fit all gateway objects"}).click();
  await page.getByRole("button", {name: "Zoom into gateway graph"}).click();
  await page.getByRole("button", {name: "Zoom out of gateway graph"}).click();
  await page.waitForTimeout(100);
  const browser = await page.evaluate(() => {
    const memory = performance as Performance & {memory?: {usedJSHeapSize: number}};
    const longTasks = (window as unknown as {__graphLongTasks: number[]}).__graphLongTasks;
    return {heapBytes: memory.memory?.usedJSHeapSize ?? 0, maxLongTaskMs: Math.max(0, ...longTasks), longTaskCount: longTasks.length};
  });
  console.info(`[graph-benchmark] browser first-interactive=${firstInteractiveMs.toFixed(1)}ms heap=${browser.heapBytes}B max-long-task=${browser.maxLongTaskMs.toFixed(1)}ms count=${browser.longTaskCount}`);
  if (process.env.ESGW_HEAP_SNAPSHOT) {
    const session = await page.context().newCDPSession(page);
    const chunks: string[] = [];
    session.on("HeapProfiler.addHeapSnapshotChunk", ({chunk}: {chunk: string}) => chunks.push(chunk));
    await session.send("HeapProfiler.enable");
    await session.send("HeapProfiler.takeHeapSnapshot", {reportProgress: false});
    console.info(`[graph-benchmark] heap-snapshot=${chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk), 0)}B`);
    await session.detach();
  }
  // These are contention-tolerant regression guards. The recorded single-worker
  // baseline is kept in the Sprint evidence rather than encoded as a flaky CI SLA.
  expect(firstInteractiveMs).toBeLessThan(10_000);
  expect(browser.maxLongTaskMs).toBeLessThan(2_000);
  if (browser.heapBytes) expect(browser.heapBytes).toBeLessThan(256 * 1024 * 1024);
});

test("graph workspaces use semantic lists on narrow reduced-motion screens", async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.emulateMedia({reducedMotion: "reduce"});
  await mockAuthenticatedGateway(page);
  const objects = [
    {apiVersion: "esgw/v1alpha1", kind: "Listener", metadata: {name: "mobile"}, spec: {port: 8080, protocol: "HTTP"}},
    {apiVersion: "esgw/v1alpha1", kind: "Route", metadata: {name: "mobile"}, spec: {listeners: ["mobile"], hostnames: ["mobile.example.test"], rules: []}},
  ];
  await page.route("**/api/v1/config/draft", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "rv-mobile", files: [{path: "config.d/mobile.yaml", content: ""}]})}));
  await page.route(/\/api\/v1\/config\/objects(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: objects, total: objects.length, resourceVersion: "rv-mobile"})}));
  await page.route("**/api/v1/config/schemas", async (route) => await route.fulfill({status: 200, contentType: "application/schema+json", body: JSON.stringify({oneOf: []})}));
  await page.goto("/configuration");
  await page.getByRole("tab", {name: "Graph"}).click();
  await expect(page.getByLabel("Configuration graph list fallback")).toBeVisible();
  await expect(page.getByLabel("Editable gateway traffic graph")).toBeHidden();
  await page.getByLabel("Configuration graph list fallback").getByRole("button", {name: /mobile/}).first().click();
  await expect(page.getByText("Identity & impact")).toBeVisible();
  const transitionDuration = await page.getByRole("button", {name: "Save graph"}).evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(["0s", "0.00001s", "1e-05s"]).toContain(transitionDuration);

  await page.route("**/api/v1/status/topology", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({
    nodeId: "mobile-node", ready: true, readyStatus: "LIVE", stale: false,
    collectedAt: "2026-07-31T12:00:00Z", lastSuccessAt: "2026-07-31T12:00:00Z",
    envoy: {version: "1.39.0", state: "LIVE", uptime: 1, hot_restart_epoch: 0},
    version: {expected: "1", observed: "1", status: "CONFIRMED", at: "2026-07-31T12:00:00Z", elapsed: 1},
    nodes: [{id: "listener:mobile", kind: "listener", name: "mobile", protocol: "HTTP", summary: "0.0.0.0:8080"}],
    edges: [], warnings: [],
  })}));
  await page.route(/\/api\/v1\/stats\/series(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [], total: 0, window: "15m0s"})}));
  await page.goto("/topology");
  await expect(page.getByLabel("Traffic topology list")).toBeVisible();
  await expect(page.getByLabel("Effective traffic graph observed from Envoy")).toBeHidden();
  await page.getByLabel("Traffic topology list").getByRole("button", {name: /mobile/}).click();
  await expect(page.getByText("Admin evidence")).toBeVisible();
});

test("configuration snapshots a Kubernetes Service into static endpoints", async ({page}) => {
  await mockAuthenticatedGateway(page);
  const upstream = {apiVersion: "esgw/v1alpha1", kind: "Upstream", metadata: {name: "payments"}, spec: {dns: {hostname: "payments.internal", port: 80}}};
  const schema = {
    oneOf: [{$ref: "#/$defs/Upstream"}],
    $defs: {Upstream: {type: "object", properties: {
      apiVersion: {const: "esgw/v1alpha1"}, kind: {const: "Upstream"},
      metadata: {type: "object", properties: {name: {type: "string"}}},
      spec: {type: "object", properties: {
        endpoints: {type: "array", items: {type: "object", properties: {address: {type: "string"}, port: {type: "integer"}}}},
        dns: {type: "object", properties: {hostname: {type: "string"}, port: {type: "integer"}}},
      }},
    }}},
  };
  let savedBody: Record<string, unknown> | null = null;
  await page.route("**/api/v1/config/draft", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({sourceType: "protocol", resourceVersion: "draft-rv-1", files: [{path: "config.d/upstream.yaml", content: "kind: Upstream"}]})}));
  await page.route(/\/api\/v1\/config\/objects(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [upstream], total: 1, resourceVersion: "draft-rv-1"})}));
  await page.route("**/api/v1/config/schemas", async (route) => await route.fulfill({status: 200, contentType: "application/schema+json", body: JSON.stringify(schema)}));
  await page.route("**/api/v1/disco/environment", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({state: "active", kubernetes: true, namespaces: ["shop"], observedAt: "2026-07-24T12:00:00Z", stale: false})}));
  await page.route(/\/api\/v1\/disco\/k8s\/services(?:\?.*)?$/, async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({items: [{namespace: "shop", name: "payments", readyEndpoints: 2, ports: [{name: "http", port: 80, targetPort: "8080", protocol: "TCP"}]}], total: 1})}));
  await page.route("**/api/v1/disco/k8s/services/shop/payments", async (route) => await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({namespace: "shop", name: "payments", headless: false, snapshots: [{port: {name: "http", port: 80, targetPort: "8080", protocol: "TCP"}, endpoints: [{address: "10.0.0.8", port: 8080}, {address: "10.0.0.9", port: 8080}]}]})}));
  await page.route("**/api/v1/config/objects/Upstream/payments**", async (route) => {
    savedBody = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({draftResourceVersion: "draft-rv-2", object: savedBody})});
  });

  await page.goto("/configuration");
  await page.getByRole("button", {name: /payments/}).click();
  await page.getByRole("button", {name: /Snapshot a Kubernetes Service/}).click();
  await page.getByRole("combobox", {name: "Namespace", exact: true}).selectOption("shop");
  await page.getByRole("combobox", {name: "Service", exact: true}).selectOption("shop/payments");
  await page.getByRole("combobox", {name: "Service port", exact: true}).selectOption("80");
  await expect(page.getByText("10.0.0.8:8080")).toBeVisible();
  await page.getByRole("button", {name: "Use 2 endpoints"}).click();
  await page.getByRole("button", {name: "Save object"}).click();

  await expect.poll(() => savedBody).not.toBeNull();
  expect(savedBody).toMatchObject({spec: {endpoints: [{address: "10.0.0.8", port: 8080}, {address: "10.0.0.9", port: 8080}]}});
  expect(JSON.stringify(savedBody)).not.toContain("kubernetesService");
  expect(JSON.stringify(savedBody)).not.toContain("payments.internal");
});

test("fresh gateways show the one-time bootstrap surface", async ({page}) => {
  await page.route("**/api/v1/auth/bootstrap", async (route) => {
    await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({required: true, expiresAt: "2026-07-22T12:30:00Z"})});
  });
  await page.goto("/");
  await expect(page.getByRole("heading", {name: "Claim this gateway"})).toBeVisible();
  await expect(page.getByLabel(/New password/)).toBeVisible();
});

async function mockAuthenticatedGateway(page: Page) {
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const payloads: Record<string, unknown> = {
      "/api/v1/auth/bootstrap": {required: false, expiresAt: null},
      "/api/v1/auth/session": {user: {name: "admin", roles: ["admin"]}, expiresAt: "2026-07-23T12:00:00Z"},
      "/api/v1/status/summary": {nodeId: "esgw-node", ready: true, readyStatus: "LIVE", stale: false, collectedAt: "2026-07-22T12:00:00Z", envoy: {version: "1.39.0", state: "LIVE"}, counts: {listeners: 2, clusters: 3, endpoints: 4, routes: 1, certs: 1}},
      "/api/v1/config/status": {delivery: {mode: "xds", state: "effective"}},
      "/api/v1/status/listeners": {items: [{name: "web", address: "0.0.0.0:8080"}], stale: false},
      "/api/v1/status/clusters": {items: [{name: "backend", endpoints: []}], stale: false},
      "/api/v1/status/routes": {items: [{name: "main", virtualHosts: []}], stale: false},
      "/api/v1/status/certs": {items: [], stale: false},
    };
    await route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify(payloads[path] ?? {})});
  });
}

function designMaximumObjects() {
  const envelope = (kind: string, name: string, spec: Record<string, unknown>) => ({apiVersion: "esgw/v1alpha1", kind, metadata: {name}, spec});
  return [
    ...Array.from({length: 20}, (_, index) => envelope("Listener", `listener-${index}`, {port: 8000 + index, protocol: "HTTP"})),
    ...Array.from({length: 100}, (_, index) => envelope("Upstream", `upstream-${index}`, {endpoints: [{address: `10.${Math.floor(index / 255)}.${index % 255}.1`, port: 8080}]})),
    ...Array.from({length: 200}, (_, index) => envelope("Route", `route-${index}`, {
      listeners: [`listener-${index % 20}`],
      hostnames: [`service-${index}.example.com`],
      rules: [{name: "main", match: {path: {prefix: `/service-${index}/`}, methods: ["GET"]}, backends: [{upstream: `upstream-${index % 100}`}]}],
    })),
  ];
}

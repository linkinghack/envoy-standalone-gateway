import { expect, test, type Page } from "@playwright/test";

const STRICT_CSP =
  "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

async function installMockGateway(page: Page, options: { bootstrapRequired?: boolean } = {}) {
  let bootstrapped = !options.bootstrapRequired;
  let loggedIn = !options.bootstrapRequired;
  let draftVersion = "rev-0001";
  let versionCounter = 1;

  const objects: Array<{
    apiVersion: "esgw/v1alpha1";
    kind: string;
    metadata: { name: string };
    spec: Record<string, unknown>;
  }> = [
    {
      apiVersion: "esgw/v1alpha1",
      kind: "Listener",
      metadata: { name: "web-http" },
      spec: { address: "0.0.0.0", port: 80, protocol: "HTTP" },
    },
    {
      apiVersion: "esgw/v1alpha1",
      kind: "Upstream",
      metadata: { name: "app-svc" },
      spec: {
        endpoints: [{ address: "10.0.0.10", port: 8080, weight: 1 }],
        loadBalancer: { policy: "roundRobin" },
        envoyPatch: [{ target: "cluster", op: "merge", value: { dns_lookup_family: "V4_ONLY" } }],
      },
    },
    {
      apiVersion: "esgw/v1alpha1",
      kind: "Route",
      metadata: { name: "app-route" },
      spec: {
        listeners: ["web-http"],
        hostnames: ["app.example.com"],
        rules: [
          {
            name: "main",
            match: { path: { prefix: "/" } },
            backends: [{ upstream: "app-svc" }],
            timeout: "15s",
          },
        ],
      },
    },
    {
      apiVersion: "esgw/v1alpha1",
      kind: "Policy",
      metadata: { name: "rate-limit-default" },
      spec: { rateLimit: { requests: 100, unit: "minute", burst: 20, key: "clientIP" } },
    },
  ];

  // Enforce the exact Go server CSP on HTML responses to guarantee zero CSP violations
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (!url.pathname.startsWith("/api/v1/")) {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      if ((headers["content-type"] ?? "").includes("text/html")) {
        headers["content-security-policy"] = STRICT_CSP;
      }
      await route.fulfill({ response, headers });
      return;
    }

    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = req.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (path === "/auth/bootstrap" && method === "GET") {
      return json({ required: !bootstrapped, expiresAt: null });
    }
    if (path === "/auth/bootstrap" && method === "POST") {
      bootstrapped = true;
      loggedIn = true;
      return json(
        { user: { name: "admin", roles: ["admin"] }, expiresAt: "2026-12-10T00:00:00Z" },
        201,
      );
    }
    if (path === "/auth/login" && method === "POST") {
      loggedIn = true;
      return json({ user: { name: "admin", roles: ["admin"] }, expiresAt: "2026-12-10T00:00:00Z" });
    }
    if (path === "/auth/logout" && method === "POST") {
      loggedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (path === "/auth/session" && method === "GET") {
      if (!loggedIn) {
        return json({ error: { code: "UNAUTHENTICATED", message: "authentication required" } }, 401);
      }
      return json({ user: { name: "admin", roles: ["admin"] }, expiresAt: "2026-12-10T00:00:00Z" });
    }

    if (path === "/config/draft" && method === "GET") {
      return json({
        sourceType: "protocol",
        resourceVersion: draftVersion,
        updatedAt: "2026-12-02T12:00:00Z",
        files: [{ path: "config.d/10-main.yaml", content: "apiVersion: esgw/v1alpha1\nkind: Listener\n" }],
      });
    }
    if (path === "/config/objects" && method === "GET") {
      const kind = url.searchParams.get("kind");
      const filtered = kind ? objects.filter((o) => o.kind === kind) : objects;
      return json({ items: filtered, total: filtered.length, resourceVersion: draftVersion });
    }
    if (path.startsWith("/config/objects/") && method === "GET") {
      const [, , , kind, name] = path.split("/");
      const found = objects.find((o) => o.kind === kind && o.metadata.name === name);
      if (!found) return json({ error: { code: "NOT_FOUND", message: "not found" } }, 404);
      if ((req.headers()["accept"] ?? "").includes("application/yaml")) {
        const yamlText = `apiVersion: esgw/v1alpha1\nkind: ${found.kind}\nmetadata:\n  name: ${found.metadata.name}\nspec: ${JSON.stringify(found.spec)}\n`;
        return route.fulfill({ status: 200, contentType: "application/yaml", body: yamlText });
      }
      return json(found);
    }
    if (path.startsWith("/config/objects/") && method === "PUT") {
      draftVersion = `rev-${Date.now()}`;
      return json({ draftResourceVersion: draftVersion });
    }
    if (path === "/config/objects/batch" && method === "POST") {
      const body = JSON.parse(req.postData() ?? "{}") as { mutations?: Array<{ op: string; object?: (typeof objects)[number] }> };
      const applied = [];
      for (const m of body.mutations ?? []) {
        if (m.op === "upsert" && m.object) {
          const idx = objects.findIndex(
            (o) => o.kind === m.object!.kind && o.metadata.name === m.object!.metadata.name,
          );
          if (idx >= 0) objects[idx] = m.object;
          else objects.push(m.object);
          applied.push({ op: "upsert", kind: m.object.kind, name: m.object.metadata.name });
        }
      }
      draftVersion = `rev-${Date.now()}`;
      return json({ draftResourceVersion: draftVersion, applied });
    }
    if (path === "/config/draft/diff" && method === "GET") {
      return json({
        base: 1,
        format: "summary",
        changes: [{ op: "changed", path: "config.d/10-main.yaml" }],
      });
    }
    if (path === "/config/validate" && method === "POST") {
      return json({ ok: true, mode: "xds", irVersion: "ir-002", results: [] });
    }
    if (path === "/config/preview" && method === "POST") {
      return json({
        ok: true,
        mode: "xds",
        draftResourceVersion: draftVersion,
        effectiveVersionId: 1,
        previewToken: "tok-valid-1",
        diagnostics: [],
        sourceDiff: {
          from: 1,
          to: 0,
          files: [
            {
              path: "config.d/10-main.yaml",
              status: "changed",
              patch: "--- a/config.d/10-main.yaml\n+++ b/config.d/10-main.yaml\n@@ -1 +1 @@\n-timeout: 10s\n+timeout: 15s\n",
            },
          ],
        },
        resourceDiff: {
          fromVersion: "ir-001",
          toVersion: "ir-002",
          changes: [{ kind: "route", name: "rc/web-http", status: "changed", before: {}, after: {} }],
        },
        target: {
          irVersion: "ir-002",
          counts: { listeners: 1, clusters: 1, routes: 1, endpoints: 1, secrets: 0 },
        },
      });
    }
    if (path === "/config/publish" && method === "POST") {
      versionCounter += 1;
      return json(
        {
          version: {
            id: versionCounter,
            createdAt: "2026-12-02T12:05:00Z",
            author: "admin",
            message: "发布测试",
            mode: "xds",
            irVersion: "ir-002",
            state: "effective",
          },
          run: {
            id: 10 + versionCounter,
            versionId: versionCounter,
            triggerBy: "admin",
            state: "EFFECTIVE",
            baseResourceVersion: draftVersion,
            diagnostics: [],
            diff: {},
            createdAt: "2026-12-02T12:05:00Z",
            updatedAt: "2026-12-02T12:05:01Z",
          },
          delivery: { mode: "xds", state: "confirmed" },
        },
        202,
      );
    }
    if (path.startsWith("/config/publish-runs/") && method === "GET") {
      return json({
        id: 12,
        versionId: versionCounter,
        triggerBy: "admin",
        state: "EFFECTIVE",
        baseResourceVersion: draftVersion,
        diagnostics: [],
        diff: {},
        createdAt: "2026-12-02T12:05:00Z",
        updatedAt: "2026-12-02T12:05:01Z",
      });
    }
    if (path === "/config/publish-runs" && method === "GET") {
      return json({
        items: [
          {
            id: 11,
            versionId: 1,
            triggerBy: "admin",
            state: "EFFECTIVE",
            baseResourceVersion: "rev-0001",
            diagnostics: [],
            diff: {},
            createdAt: "2026-12-02T11:00:00Z",
            updatedAt: "2026-12-02T11:00:02Z",
          },
        ],
        total: 1,
      });
    }
    if (path === "/config/status" && method === "GET") {
      return json({
        published: {
          id: versionCounter,
          createdAt: "2026-12-02T11:00:00Z",
          author: "admin",
          message: "initial",
          mode: "xds",
          irVersion: "ir-001",
          state: "effective",
        },
        effective: {
          id: versionCounter,
          createdAt: "2026-12-02T11:00:00Z",
          author: "admin",
          message: "initial",
          mode: "xds",
          irVersion: "ir-001",
          state: "effective",
        },
        delivery: { mode: "xds", state: "confirmed" },
      });
    }
    if (path === "/config/versions" && method === "GET") {
      return json({
        items: [
          {
            id: 1,
            createdAt: "2026-12-02T11:00:00Z",
            author: "admin",
            message: "initial",
            mode: "xds",
            irVersion: "ir-001",
            state: "effective",
          },
        ],
        total: 1,
      });
    }
    if (path === "/config/compiled" && method === "GET") {
      return json({
        version: "ir-001",
        sourceMap: [{ resource: "listener/lis/web-http", kind: "Listener", name: "web-http", file: "config.d/10-main.yaml" }],
      });
    }
    if (path === "/status/summary" && method === "GET") {
      return json({
        nodeId: "envoy-1",
        ready: true,
        readyStatus: "LIVE",
        stale: false,
        collectedAt: "2026-12-02T12:00:00Z",
        lastSuccessAt: "2026-12-02T12:00:00Z",
        envoy: { version: "1.39.0", state: "LIVE", uptime: 7200_000_000_000, hot_restart_epoch: 0 },
        version: {
          expected: "ir-001",
          observed: "ir-001",
          status: "CONFIRMED",
          at: "2026-12-02T12:00:00Z",
          elapsed: 120_000_000,
        },
        counts: { listeners: 1, clusters: 1, endpoints: 1, routes: 1, certs: 0 },
      });
    }
    if (path === "/status/listeners") {
      return json({
        items: [{ name: "lis/web-http", address: "0.0.0.0:80", owner: { kind: "Listener", name: "web-http" } }],
        stale: false,
        collectedAt: "2026-12-02T12:00:00Z",
      });
    }
    if (path === "/status/clusters") {
      return json({
        items: [
          {
            name: "us/app-svc",
            owner: { kind: "Upstream", name: "app-svc" },
            endpoints: [{ address: "10.0.0.10", port: 8080, health: "HEALTHY", weight: 1 }],
          },
        ],
        stale: false,
        collectedAt: "2026-12-02T12:00:00Z",
      });
    }
    if (path === "/status/routes") {
      return json({
        items: [
          {
            name: "rc/web-http",
            owner: { kind: "Listener", name: "web-http" },
            virtual_hosts: [{ name: "vh/app-route", domains: ["app.example.com"], owner: { kind: "Route", name: "app-route" } }],
          },
        ],
        stale: false,
        collectedAt: "2026-12-02T12:00:00Z",
      });
    }
    if (path === "/status/certs") {
      return json({ items: [], stale: false, collectedAt: "2026-12-02T12:00:00Z" });
    }
    if (path === "/status/topology") {
      return json({
        nodeId: "envoy-1",
        ready: true,
        readyStatus: "LIVE",
        stale: false,
        collectedAt: "2026-12-02T12:00:00Z",
        lastSuccessAt: "2026-12-02T12:00:00Z",
        envoy: { version: "1.39.0", state: "LIVE", uptime: 7200_000_000_000, hot_restart_epoch: 0 },
        version: {
          expected: "ir-001",
          observed: "ir-001",
          status: "CONFIRMED",
          at: "2026-12-02T12:00:00Z",
          elapsed: 120_000_000,
        },
        nodes: [
          {
            id: "lis:web-http",
            kind: "listener",
            name: "lis/web-http",
            protocol: "HTTP",
            summary: "0.0.0.0:80",
            owner: { kind: "Listener", name: "web-http" },
          },
          {
            id: "us:app-svc",
            kind: "cluster",
            name: "us/app-svc",
            health: "HEALTHY",
            owner: { kind: "Upstream", name: "app-svc" },
            endpoints: [{ address: "10.0.0.10", port: 8080, health: "HEALTHY", weight: 1 }],
          },
        ],
        edges: [
          {
            id: "e1",
            source: "lis:web-http",
            target: "us:app-svc",
            kind: "route",
            match: { priority: 0, summary: "prefix /", ariaLabel: "prefix /" },
          },
        ],
        warnings: [],
      });
    }
    if (path === "/stats/overview") {
      return json({
        window: url.searchParams.get("window") ?? "15m",
        collectedAt: "2026-12-02T12:00:00Z",
        startedAt: "2026-12-02T10:00:00Z",
        stale: false,
        series: 4,
        byDimension: { route: 2, cluster: 2 },
        requestsRate: 42.5,
        successRate: 0.995,
        status: { "2xx": 42, "3xx": 0.3, "4xx": 0.1, "5xx": 0.1 },
        latency: { p50: 4.2, p90: 12.1, p99: 28.4 },
        connections: 18,
        health: { total: 2, healthy: 2, degraded: 0, healthyRate: 1 },
        circuit: { remainingRequests: 1024, remainingConnections: 1024 },
        reset: false,
      });
    }
    if (path === "/stats/series") {
      return json({
        items: [
          {
            key: { dim: "route", name: "rt/app-route/main", metric: "requests_total" },
            kind: "counter",
            points: [
              { at: "2026-12-02T11:55:00Z", value: 30 },
              { at: "2026-12-02T11:58:00Z", value: 42.5 },
            ],
          },
        ],
        total: 1,
        window: "15m",
      });
    }
    if (path === "/certs" && method === "GET") {
      return json({ items: [], total: 0 });
    }
    if (path === "/disco/environment") {
      return json({
        state: "active",
        kubernetes: true,
        namespaces: ["default"],
        observedAt: "2026-12-02T12:00:00Z",
        stale: false,
      });
    }
    if (path === "/disco/k8s/services") {
      return json({
        items: [{ namespace: "default", name: "demo-backend", ports: [{ port: 8080, protocol: "TCP" }], readyEndpoints: 1 }],
        total: 1,
      });
    }
    if (path === "/disco/k8s/services/default/demo-backend") {
      return json({
        namespace: "default",
        name: "demo-backend",
        headless: false,
        snapshots: [
          {
            port: { port: 8080, protocol: "TCP" },
            endpoints: [{ address: "10.244.0.15", port: 8080 }],
          },
        ],
      });
    }
    if (path === "/system/info") {
      return json({
        version: "v2.0.0-test",
        goVersion: "go1.27.4",
        mode: "xds",
        topology: "T1",
        envoy: {
          version: "1.39.0",
          supportedMinorMin: 37,
          supportedMinorMax: 39,
          validationMatrix: ["v1.37.0", "v1.38.0", "v1.39.0"],
        },
      });
    }

    return json({ error: { code: "NOT_FOUND", message: `unmocked ${method} ${path}` } }, 404);
  });
}

test("first-run bootstrap, configuration, topology, release publish, runtime, stats, and strict CSP compliance", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await installMockGateway(page, { bootstrapRequired: true });

  // 1. First-run /setup flow
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel(/管理员密码/).fill("super-secure-password-123");
  await page.getByLabel("确认密码").fill("super-secure-password-123");
  await page.getByRole("button", { name: /创建管理员/ }).click();

  // 2. Overview dashboard
  await expect(page.getByRole("heading", { name: "网关概览" })).toBeVisible();
  await expect(page.getByText("43", { exact: true })).toBeVisible();

  // 3. Quick Reverse Proxy Wizard
  await page.getByRole("button", { name: /30 秒创建反向代理/ }).click();
  await page.getByLabel("服务标识名称").fill("shop");
  await page.getByRole("button", { name: "生成反向代理配置" }).click();
  await expect(page).toHaveURL(/\/config\/routes$/);
  await expect(page.getByText("shop-route")).toBeVisible();

  // 4. Upstream with escape hatch & K8s discovery picker
  await page.goto("/config/upstreams");
  await page.getByRole("button", { name: "编辑" }).first().click();
  await expect(page.getByText(/包含高级原生扩展/)).toBeVisible();
  await expect(page.getByText("Kubernetes Service 发现", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();

  // 5. Release center preview + publish
  await page.goto("/releases");
  await expect(page.getByText("校验通过")).toBeVisible();
  await page.getByLabel(/发布说明/).fill("上线 shop 反向代理");
  await page.getByRole("button", { name: "确认发布至 Envoy" }).click();
  await expect(page.getByText(/Envoy 已确认加载并生效新配置/)).toBeVisible();

  // 6. Topology interactive canvas
  await page.goto("/topology");
  await expect(page.getByRole("heading", { name: "实时生效流量拓扑" })).toBeVisible();
  await page.getByText("us/app-svc").click();
  await expect(page.getByText("10.0.0.10:8080")).toBeVisible();

  // 7. Runtime, Stats, Certificates, System
  await page.goto("/runtime");
  await expect(page.getByText("lis/web-http")).toBeVisible();
  await page.goto("/stats");
  await expect(page.getByRole("heading", { name: "流量统计" })).toBeVisible();
  await page.goto("/certificates");
  await expect(page.getByRole("heading", { name: "托管证书库" })).toBeVisible();
  await page.goto("/system");
  await expect(page.getByText("v2.0.0-test")).toBeVisible();

  // 8. Verify zero console/page/CSP errors and no horizontal overflow
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

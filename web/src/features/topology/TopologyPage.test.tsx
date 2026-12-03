import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TopologyPage } from "./TopologyPage";
import { api } from "@/api/client";

describe("TopologyPage", () => {
  it("renders interactive topology nodes and opens node inspector on click", async () => {
    vi.spyOn(api, "getStatusTopology").mockResolvedValue({
      nodeId: "envoy-1",
      ready: true,
      readyStatus: "LIVE",
      stale: false,
      collectedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
      envoy: { version: "1.39.0", state: "LIVE", uptime: 3600_000_000_000, hot_restart_epoch: 0 },
      version: {
        expected: "v1hash",
        observed: "v1hash",
        status: "CONFIRMED",
        at: new Date().toISOString(),
        elapsed: 100_000_000,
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
          id: "us:api-svc",
          kind: "cluster",
          name: "us/api-svc",
          health: "HEALTHY",
          owner: { kind: "Upstream", name: "api-svc" },
          endpoints: [{ address: "10.0.0.10", port: 8080, health: "HEALTHY", weight: 1 }],
        },
      ],
      edges: [
        {
          id: "edge-1",
          source: "lis:web-http",
          target: "us:api-svc",
          kind: "route",
          match: { priority: 0, summary: "prefix /api/", ariaLabel: "prefix /api/" },
        },
      ],
      warnings: [],
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TopologyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("实时生效流量拓扑")).toBeInTheDocument();
    const clusterText = await screen.findByText("us/api-svc");
    const user = userEvent.setup();
    await user.click(clusterText);

    expect(await screen.findByText("10.0.0.10:8080")).toBeInTheDocument();
    expect(screen.getByText("Upstream / api-svc")).toBeInTheDocument();
  });
});

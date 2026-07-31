import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {cleanup, render, screen, waitFor} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach, describe, expect, it, vi} from "vitest";
import TopologyPage from "./topology-page";

const mocks = vi.hoisted(() => ({get: vi.fn()}));

vi.mock("../api/client", () => ({
  api: {GET: mocks.get},
  unwrap: ({data}: {data: unknown}) => data,
}));

vi.mock("../features/runtime-topology/runtime-topology-workspace", () => ({
  default: ({topology, metricsError}: {topology: {nodes: {name: string}[]}; metricsError?: string}) =>
    <div aria-label="mock topology workspace">{topology.nodes.map((node) => <span key={node.name}>{node.name}</span>)}{metricsError}</div>,
}));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
});

describe("effective topology page", () => {
  it("loads observed topology and all three semantic metric dimensions", async () => {
    mocks.get.mockImplementation(async (path: string, options?: {params?: {query?: {dimension?: string}}}) => {
      if (path === "/status/topology") return result(snapshot(false));
      if (path === "/stats/series") return result({
        items: [{key: {dim: options?.params?.query?.dimension, name: "lis/public", metric: "requests_total"}, kind: "counter", points: [{at: "2026-07-31T12:00:00Z", value: 3}]}],
        total: 1,
        window: "15m",
      });
      throw new Error(`unexpected path ${path}`);
    });
    renderPage();

    expect(await screen.findByRole("heading", {name: "Effective traffic topology"})).toBeVisible();
    expect(await screen.findByText("lis/public")).toBeVisible();
    expect(screen.getByText("Current")).toBeVisible();
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(4));
    expect(mocks.get.mock.calls.filter(([path]) => path === "/stats/series").map(([, options]) => options.params.query.dimension).sort()).toEqual(["cluster", "listener", "route"]);
  });

  it("keeps stale evidence visible with the last successful timestamp", async () => {
    mocks.get.mockImplementation(async (path: string) => path === "/status/topology" ? result(snapshot(true)) : result({items: [], total: 0, window: "15m"}));
    renderPage();

    expect(await screen.findByText("This snapshot should not be treated as live")).toBeVisible();
    expect(await screen.findByText("lis/public")).toBeVisible();
  });
});

function renderPage() {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter><TopologyPage /></MemoryRouter></QueryClientProvider>);
}

function result(data: unknown) {
  return {data, response: {ok: true}};
}

function snapshot(stale: boolean) {
  return {
    nodeId: "default",
    ready: true,
    readyStatus: "LIVE",
    stale,
    collectedAt: "2026-07-31T12:00:00Z",
    lastSuccessAt: "2026-07-31T11:59:00Z",
    envoy: {version: "1.37.0", state: "LIVE", uptime: 10, hot_restart_epoch: 0},
    version: {expected: "42", observed: "42", status: "CONFIRMED", at: "2026-07-31T12:00:00Z", elapsed: 1},
    nodes: [{id: "listener:public", kind: "listener", name: "lis/public", protocol: "HTTP", metricRefs: [{dimension: "listener", name: "lis/public"}]}],
    edges: [],
    warnings: [],
  };
}

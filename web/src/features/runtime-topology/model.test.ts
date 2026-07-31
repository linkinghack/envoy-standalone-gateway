import {describe, expect, it} from "vitest";
import {buildMetricIndex, metricsForNode, projectRuntimeTopology, type TrafficTopology} from "./model";

const topology = {
  nodes: [
    {id: "listener:web", kind: "listener", name: "lis/web", protocol: "HTTP", owner: {kind: "Listener", name: "web"}, metricRefs: [{dimension: "listener", name: "lis/web"}]},
    {id: "route:main", kind: "route", name: "rt/main/rule", owner: {kind: "Route", name: "main"}},
    {id: "cluster:api", kind: "cluster", name: "us/api", owner: {kind: "Upstream", name: "api"}, health: "HEALTHY"},
    {id: "endpoint:api:1", kind: "endpoint", name: "10.0.0.1:8080", health: "HEALTHY"},
    {id: "cluster:native", kind: "cluster", name: "native/cluster", health: "UNKNOWN"},
  ],
  edges: [
    {id: "e1", source: "listener:web", target: "route:main", kind: "route", match: {priority: 0, summary: "#1 · GET · prefix /api", ariaLabel: "Route condition: GET prefix /api"}},
    {id: "e2", source: "route:main", target: "cluster:api", kind: "backend"},
    {id: "e3", source: "cluster:api", target: "endpoint:api:1", kind: "endpoint"},
  ],
} as Pick<TrafficTopology, "nodes" | "edges">;

describe("runtime topology projection", () => {
  it("keeps endpoint nodes collapsed until their observed cluster is expanded", () => {
    const collapsed = projectRuntimeTopology(topology, filters());
    expect(collapsed.nodes.map((node) => node.id)).not.toContain("endpoint:api:1");
    expect(collapsed.edges.every((edge) => collapsed.nodes.some((node) => node.id === edge.source) && collapsed.nodes.some((node) => node.id === edge.target))).toBe(true);
    const listener = collapsed.nodes.find((node) => node.id === "listener:web");
    const route = collapsed.nodes.find((node) => node.id === "route:main");
    const cluster = collapsed.nodes.find((node) => node.id === "cluster:api");
    expect(route!.position.x - listener!.position.x).toBeGreaterThanOrEqual(730);
    expect(cluster!.position.x - route!.position.x).toBeGreaterThanOrEqual(700);

    const expanded = projectRuntimeTopology(topology, filters({expandedClusters: new Set(["cluster:api"])}));
    expect(expanded.nodes.map((node) => node.id)).toContain("endpoint:api:1");
    expect(new Set(expanded.nodes.map((node) => `${node.position.x}:${node.position.y}`)).size).toBeGreaterThan(1);
  });

  it("filters by protocol, ownership, health and route condition text without dangling edges", () => {
    const projected = projectRuntimeTopology(topology, filters({search: "GET", protocol: "HTTP", ownership: "owned", health: "HEALTHY"}));
    const ids = new Set(projected.nodes.map((node) => node.id));
    expect(ids).toContain("route:main");
    expect(ids).not.toContain("cluster:native");
    expect(projected.edges.every((edge) => ids.has(edge.source) && ids.has(edge.target))).toBe(true);
  });
});

describe("topology metric index", () => {
  it("joins semantic series by stable metric references and preserves reset/sample evidence", () => {
    const index = buildMetricIndex([
      series("listener", "lis/web", "requests_total", 12),
      series("listener", "lis/web", "responses_2xx", 10),
      series("listener", "lis/web", "responses_5xx", 2, true),
      series("listener", "lis/web", "connections_active", 4),
      series("listener", "lis/web", "latency_ms.p99", 37),
    ]);
    const snapshot = metricsForNode(topology.nodes[0], index);
    expect(snapshot).toMatchObject({
      requestsPerSecond: 12,
      responses2xx: 10,
      responses5xx: 2,
      activeConnections: 4,
      p99Ms: 37,
      successRate: 10 / 12,
      sampledAt: "2026-07-31T12:00:00Z",
      reset: true,
    });
  });
});

function filters(overrides: Partial<Parameters<typeof projectRuntimeTopology>[1]> = {}) {
  return {
    search: "",
    protocol: "all" as const,
    health: "all" as const,
    ownership: "all" as const,
    expandedClusters: new Set<string>(),
    ...overrides,
  };
}

function series(dim: "listener" | "route" | "cluster", name: string, metric: string, value: number, reset = false) {
  return {
    key: {dim, name, metric},
    kind: metric === "connections_active" ? "gauge" as const : "counter" as const,
    points: [{at: "2026-07-31T12:00:00Z", value}],
    resetAt: reset ? "2026-07-31T11:59:00Z" : undefined,
  };
}

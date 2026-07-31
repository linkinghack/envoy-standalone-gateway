import {describe, expect, it} from "vitest";
import {designMaxGraphFixture, projectConfig} from "../config-graph";
import {projectRuntimeTopology, type TrafficTopology} from "../runtime-topology";

describe("graph design capacity", () => {
  it("projects the 20 Listener / 200 rule / 100 Upstream design maximum within budget", () => {
    const started = performance.now();
    const model = projectConfig(designMaxGraphFixture(), "rv-design-max");
    const elapsed = performance.now() - started;
    console.info(`[graph-benchmark] config-design-max layout=${elapsed.toFixed(1)}ms nodes=${model.nodes.length} edges=${model.edges.length}`);
    expect(model.nodes).toHaveLength(320);
    expect(model.edges.filter((edge) => edge.participatesInLayout)).toHaveLength(400);
    expect(elapsed).toBeLessThan(2_000);
  }, 10_000);

  it("expands one Cluster with 500 Endpoints without dangling edges", () => {
    const endpoints = Array.from({length: 500}, (_, index) => ({
      id: `endpoint:${index}`,
      kind: "endpoint" as const,
      name: `10.0.${Math.floor(index / 250)}.${index % 250}:8080`,
      health: "HEALTHY",
    }));
    const topology: TrafficTopology = {
      nodes: [
        {id: "cluster:large", kind: "cluster", name: "large", endpoints: endpoints.map((endpoint) => ({address: endpoint.name.split(":")[0], port: 8080, health: "HEALTHY"}))},
        ...endpoints,
      ],
      edges: endpoints.map((endpoint, index) => ({id: `edge:${index}`, source: "cluster:large", target: endpoint.id, kind: "endpoint"})),
      warnings: [],
      nodeId: "benchmark",
      ready: true,
      readyStatus: "LIVE",
      stale: false,
      collectedAt: "2026-07-31T00:00:00Z",
      lastSuccessAt: "2026-07-31T00:00:00Z",
      envoy: {version: "1.39.0", state: "LIVE", uptime: 1, hot_restart_epoch: 0},
      version: {expected: "1", observed: "1", status: "CONFIRMED", at: "2026-07-31T00:00:00Z", elapsed: 1},
    };
    const started = performance.now();
    const projection = projectRuntimeTopology(topology, {search: "", protocol: "all", health: "all", ownership: "all", expandedClusters: new Set(["cluster:large"])});
    const elapsed = performance.now() - started;
    console.info(`[graph-benchmark] endpoint-expansion layout=${elapsed.toFixed(1)}ms nodes=${projection.nodes.length} edges=${projection.edges.length}`);
    expect(projection.nodes).toHaveLength(501);
    expect(projection.edges).toHaveLength(500);
    expect(elapsed).toBeLessThan(2_000);
  }, 10_000);
});

import type {components} from "../../api/generated";
import {DagreLayoutEngine} from "../graph";

export type TrafficTopology = components["schemas"]["TrafficTopologyResponse"];
export type TopologyNode = components["schemas"]["TopologyNode"];
export type TopologyEdge = components["schemas"]["TopologyEdge"];
export type SeriesView = components["schemas"]["SeriesView"];
export type WindowValue = "5m" | "15m" | "1h" | "6h";

export type MetricSnapshot = {
  requestsPerSecond?: number;
  activeConnections?: number;
  responses2xx?: number;
  responses5xx?: number;
  successRate?: number;
  p99Ms?: number;
  healthyEndpoints?: {healthy: number; total: number};
  sampledAt?: string;
  reset: boolean;
};

export type MetricIndex = Map<string, MetricSnapshot>;
export type TopologyMetricRef = NonNullable<TopologyNode["metricRefs"]>[number];

// This read contract isolates the canvas from the current polling transport.
// A future SSE, WebSocket or external time-series provider can implement the
// same join without changing topology DTOs or graph rendering.
export interface TopologyMetricProvider {
  getMetrics(refs: readonly TopologyMetricRef[]): MetricSnapshot;
}

export type TopologyFilters = {
  search: string;
  protocol: "all" | "HTTP" | "HTTPS" | "TCP" | "TLS" | "UDP";
  health: "all" | "HEALTHY" | "DEGRADED" | "UNHEALTHY" | "UNKNOWN";
  ownership: "all" | "owned" | "unowned";
  expandedClusters: ReadonlySet<string>;
};

export type ProjectedNode = TopologyNode & {position: {x: number; y: number}};
export type ProjectedTopology = {nodes: ProjectedNode[]; edges: TopologyEdge[]};

const layoutEngine = new DagreLayoutEngine();

export function projectRuntimeTopology(topology: Pick<TrafficTopology, "nodes" | "edges">, filters: TopologyFilters): ProjectedTopology {
  const byID = new Map(topology.nodes.map((node) => [node.id, node]));
  const candidate = new Set(topology.nodes
    .filter((node) => node.kind !== "endpoint" || endpointVisible(node.id, topology.edges, filters.expandedClusters))
    .map((node) => node.id));

  if (filters.protocol !== "all") {
    const roots = topology.nodes.filter((node) => node.kind === "listener" && node.protocol === filters.protocol).map((node) => node.id);
    intersect(candidate, reachable(roots, topology.edges, "forward"));
  }

  if (filters.ownership !== "all") {
    const matches = new Set([...candidate].filter((id) => filters.ownership === "owned" ? Boolean(byID.get(id)?.owner) : !byID.get(id)?.owner));
    intersect(candidate, withContext(matches, topology.edges));
  }

  if (filters.health !== "all") {
    const matches = new Set([...candidate].filter((id) => normalizedHealth(byID.get(id)?.health) === filters.health));
    intersect(candidate, withContext(matches, topology.edges));
  }

  const needle = filters.search.trim().toLowerCase();
  if (needle) {
    const matches = new Set<string>();
    for (const id of candidate) {
      const node = byID.get(id);
      if (node && nodeSearchText(node).includes(needle)) matches.add(id);
    }
    for (const edge of topology.edges) {
      if (!candidate.has(edge.source) && !candidate.has(edge.target)) continue;
      if (edgeSearchText(edge).includes(needle)) {
        matches.add(edge.source);
        matches.add(edge.target);
      }
    }
    intersect(candidate, withContext(matches, topology.edges));
  }

  const edges = topology.edges.filter((edge) => candidate.has(edge.source) && candidate.has(edge.target));
  const sourceNodes = topology.nodes.filter((node) => candidate.has(node.id));
  const layout = layoutEngine.layout({
    nodes: sourceNodes.map((node) => ({
      id: node.id,
      position: {x: 0, y: 0},
      size: node.kind === "endpoint"
        ? {width: 200, height: 96}
        : {width: 228, height: node.kind === "cluster" && node.endpoints?.length ? 160 : 120},
    })),
    edges: edges.map((edge) => ({id: edge.id, source: edge.source, target: edge.target, participatesInLayout: true})),
  });
  return {
    nodes: sourceNodes.map((node) => ({...node, position: layout.positions[node.id] ?? {x: 0, y: 0}})),
    edges,
  };
}

export function buildMetricIndex(items: readonly SeriesView[]): MetricIndex {
  const raw = new Map<string, Record<string, number | string | boolean>>();
  for (const item of items) {
    const key = `${item.key.dim}:${item.key.name}`;
    const values = raw.get(key) ?? {};
    const latest = [...item.points].reverse().find((point) => point.value != null);
    if (latest?.value != null) {
      values[item.key.metric] = latest.value;
      values.sampledAt = laterTimestamp(typeof values.sampledAt === "string" ? values.sampledAt : undefined, latest.at);
    }
    if (item.resetAt) values.reset = true;
    raw.set(key, values);
  }
  const index: MetricIndex = new Map();
  for (const [key, values] of raw) {
    const responses2xx = numberValue(values.responses_2xx);
    const responses5xx = numberValue(values.responses_5xx);
    const responses = responses2xx + numberValue(values.responses_3xx) + numberValue(values.responses_4xx) + responses5xx;
    const healthy = numberValue(values.members_healthy);
    const total = numberValue(values.members_total);
    index.set(key, {
      requestsPerSecond: optionalNumber(values.requests_total),
      activeConnections: optionalNumber(values.connections_active),
      responses2xx: optionalNumber(values.responses_2xx),
      responses5xx: optionalNumber(values.responses_5xx),
      successRate: responses > 0 ? responses2xx / responses : undefined,
      p99Ms: optionalNumber(values["latency_ms.p99"]),
      healthyEndpoints: total > 0 ? {healthy, total} : undefined,
      sampledAt: typeof values.sampledAt === "string" ? values.sampledAt : undefined,
      reset: Boolean(values.reset),
    });
  }
  return index;
}

export function metricsForNode(node: TopologyNode, index: MetricIndex): MetricSnapshot {
  return metricsForRefs(node.metricRefs ?? [], index);
}

export function createTopologyMetricProvider(index: MetricIndex): TopologyMetricProvider {
  return {getMetrics: (refs) => metricsForRefs(refs, index)};
}

function metricsForRefs(refs: readonly TopologyMetricRef[], index: MetricIndex): MetricSnapshot {
  const snapshots = refs.map((ref) => index.get(`${ref.dimension}:${ref.name}`)).filter((value): value is MetricSnapshot => Boolean(value));
  if (!snapshots.length) return {reset: false};
  const responses2xx = sumDefined(snapshots.map((snapshot) => snapshot.responses2xx));
  const responses5xx = sumDefined(snapshots.map((snapshot) => snapshot.responses5xx));
  const requests = sumDefined(snapshots.map((snapshot) => snapshot.requestsPerSecond));
  const connections = sumDefined(snapshots.map((snapshot) => snapshot.activeConnections));
  const responseTotal = (responses2xx ?? 0) + (responses5xx ?? 0);
  return {
    requestsPerSecond: requests,
    activeConnections: connections,
    responses2xx,
    responses5xx,
    successRate: responseTotal > 0 ? (responses2xx ?? 0) / responseTotal : snapshots.find((snapshot) => snapshot.successRate != null)?.successRate,
    p99Ms: maxDefined(snapshots.map((snapshot) => snapshot.p99Ms)),
    healthyEndpoints: snapshots.find((snapshot) => snapshot.healthyEndpoints)?.healthyEndpoints,
    sampledAt: snapshots.map((snapshot) => snapshot.sampledAt).filter((value): value is string => Boolean(value)).sort().at(-1),
    reset: snapshots.some((snapshot) => snapshot.reset),
  };
}

function endpointVisible(endpointID: string, edges: readonly TopologyEdge[], expanded: ReadonlySet<string>) {
  return edges.some((edge) => edge.kind === "endpoint" && edge.target === endpointID && expanded.has(edge.source));
}

function reachable(roots: readonly string[], edges: readonly TopologyEdge[], direction: "forward" | "both") {
  const result = new Set(roots);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (result.has(edge.source) && !result.has(edge.target)) {
        result.add(edge.target);
        changed = true;
      }
      if (direction === "both" && result.has(edge.target) && !result.has(edge.source)) {
        result.add(edge.source);
        changed = true;
      }
    }
  }
  return result;
}

function withContext(matches: ReadonlySet<string>, edges: readonly TopologyEdge[]) {
  const result = new Set(matches);
  for (const edge of edges) {
    if (matches.has(edge.source)) result.add(edge.target);
    if (matches.has(edge.target)) result.add(edge.source);
  }
  return result;
}

function intersect(target: Set<string>, allowed: ReadonlySet<string>) {
  for (const value of target) if (!allowed.has(value)) target.delete(value);
}

function normalizedHealth(value?: string): TopologyFilters["health"] {
  const upper = value?.toUpperCase();
  if (upper === "HEALTHY" || upper === "DEGRADED" || upper === "UNHEALTHY") return upper;
  return "UNKNOWN";
}

function nodeSearchText(node: TopologyNode) {
  return [node.kind, node.name, node.protocol, node.summary, node.health, node.resourcePath, node.owner?.kind, node.owner?.name].filter(Boolean).join(" ").toLowerCase();
}

function edgeSearchText(edge: TopologyEdge) {
  return [edge.kind, edge.match?.summary, edge.match?.ariaLabel, edge.weight].filter((value) => value != null).join(" ").toLowerCase();
}

function optionalNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function numberValue(value: unknown) {
  return optionalNumber(value) ?? 0;
}

function sumDefined(values: (number | undefined)[]) {
  const present = values.filter((value): value is number => value != null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) : undefined;
}

function maxDefined(values: (number | undefined)[]) {
  const present = values.filter((value): value is number => value != null);
  return present.length ? Math.max(...present) : undefined;
}

function laterTimestamp(left: string | undefined, right: string) {
  return !left || right > left ? right : left;
}

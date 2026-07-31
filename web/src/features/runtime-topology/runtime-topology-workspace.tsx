import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  getBezierPath,
  useNodesState,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {AlertTriangle, Boxes, ChevronRight, ExternalLink, Network, Search, WandSparkles, X} from "lucide-react";
import {memo, useCallback, useEffect, useMemo, useState, type KeyboardEvent} from "react";
import {Link} from "react-router-dom";
import {Badge} from "../../components/ui/badge";
import {Button} from "../../components/ui/button";
import {Input} from "../../components/ui/field";
import {cn, formatTime} from "../../lib/utils";
import {
  projectRuntimeTopology,
  type MetricSnapshot,
  type TopologyEdge,
  type TopologyFilters,
  type TopologyNode,
  type TrafficTopology,
  type TopologyMetricProvider,
  type WindowValue,
} from "./model";

type WorkspaceProps = {
  topology: TrafficTopology;
  metricProvider: TopologyMetricProvider;
  metricsPending: boolean;
  metricsError?: string;
  window: WindowValue;
  onWindowChange: (window: WindowValue) => void;
};

type CanvasNodeData = {
  topology: TopologyNode;
  metrics: MetricSnapshot;
  expanded: boolean;
  onToggleEndpoints: (id: string) => void;
};
type CanvasNode = Node<CanvasNodeData, "runtime">;
type CanvasEdgeData = {topology: TopologyEdge; onSelect: (id: string) => void};
type CanvasEdge = Edge<CanvasEdgeData, "runtime">;

const nodeTypes = {runtime: memo(RuntimeNode)};
const edgeTypes = {runtime: memo(RuntimeEdge)};
const protocols: TopologyFilters["protocol"][] = ["all", "HTTP", "HTTPS", "TCP", "TLS", "UDP"];
const healthValues: TopologyFilters["health"][] = ["all", "HEALTHY", "DEGRADED", "UNHEALTHY", "UNKNOWN"];
const windows: WindowValue[] = ["5m", "15m", "1h", "6h"];
const graphAriaLabels = {
  "node.a11yDescription.default": "Press Enter or Space to inspect this observed Envoy resource. Dragging or keyboard movement changes only this local view. Press Escape to clear selection.",
  "node.a11yDescription.keyboardDisabled": "Press Enter or Space to inspect this observed Envoy resource.",
  "node.a11yDescription.ariaLiveMessage": ({direction, x, y}: {direction: string; x: number; y: number}) => `Observed resource moved ${direction} to ${x}, ${y}.`,
  "edge.a11yDescription.default": "Press Enter or Space to inspect this observed traffic relationship. Press Escape to clear selection.",
  "controls.ariaLabel": "Observed topology viewport controls",
  "controls.zoomIn.ariaLabel": "Zoom into observed topology",
  "controls.zoomOut.ariaLabel": "Zoom out of observed topology",
  "controls.fitView.ariaLabel": "Fit all observed resources",
  "controls.interactive.ariaLabel": "Toggle topology interaction",
  "minimap.ariaLabel": "Observed topology overview",
  "handle.ariaLabel": "Observed relationship endpoint",
} as const;

export default function RuntimeTopologyWorkspace({topology, metricProvider, metricsPending, metricsError, window, onWindowChange}: WorkspaceProps) {
  const [search, setSearch] = useState("");
  const [protocol, setProtocol] = useState<TopologyFilters["protocol"]>("all");
  const [health, setHealth] = useState<TopologyFilters["health"]>("all");
  const [ownership, setOwnership] = useState<TopologyFilters["ownership"]>("all");
  const [expandedClusters, setExpandedClusters] = useState<Set<string>>(() => new Set());
  const [selectedNodeID, setSelectedNodeID] = useState("");
  const [selectedEdgeID, setSelectedEdgeID] = useState("");
  const [manualPositions, setManualPositions] = useState<Record<string, {x: number; y: number}>>({});

  const projection = useMemo(() => projectRuntimeTopology(topology, {search, protocol, health, ownership, expandedClusters}), [topology, search, protocol, health, ownership, expandedClusters]);
  const selectedNode = topology.nodes.find((node) => node.id === selectedNodeID);
  const selectedEdge = topology.edges.find((edge) => edge.id === selectedEdgeID);
  const selectEdge = useCallback((id: string) => { setSelectedEdgeID(id); setSelectedNodeID(""); }, []);
  const selectNode = useCallback((id: string) => { setSelectedNodeID(id); setSelectedEdgeID(""); }, []);
  const clearSelection = useCallback(() => { setSelectedNodeID(""); setSelectedEdgeID(""); }, []);
  const toggleEndpoints = useCallback((id: string) => {
    setExpandedClusters((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const projectedNodes = useMemo<CanvasNode[]>(() => projection.nodes.map((node) => ({
    id: node.id,
    type: "runtime",
    position: manualPositions[node.id] ?? node.position,
    data: {topology: node, metrics: metricProvider.getMetrics(node.metricRefs ?? []), expanded: expandedClusters.has(node.id), onToggleEndpoints: toggleEndpoints},
    draggable: true,
    focusable: true,
    ariaLabel: `${node.kind} ${node.name}. ${node.summary ?? ""}`,
  })), [projection.nodes, metricProvider, expandedClusters, manualPositions, toggleEndpoints]);
  const [canvasNodes, setCanvasNodes, onCanvasNodesChange] = useNodesState<CanvasNode>(projectedNodes);
  useEffect(() => {
    setCanvasNodes(projectedNodes);
  }, [projectedNodes, setCanvasNodes]);
  const edges = useMemo<CanvasEdge[]>(() => projection.edges.map((edge) => ({
    id: edge.id,
    type: "runtime",
    source: edge.source,
    target: edge.target,
    data: {topology: edge, onSelect: selectEdge},
    focusable: true,
    ariaLabel: edge.match?.ariaLabel ?? `${edge.kind} relationship`,
    markerEnd: {type: MarkerType.ArrowClosed, width: 12, height: 12, color: edgeColor(edge)},
    style: {stroke: edgeColor(edge), strokeWidth: edge.kind === "endpoint" ? 1 : 1.4, strokeDasharray: edge.kind === "endpoint" ? "4 3" : undefined},
  })), [projection.edges, selectEdge]);

  const resetFilters = () => {
    setSearch("");
    setProtocol("all");
    setHealth("all");
    setOwnership("all");
  };
  const filtersActive = Boolean(search || protocol !== "all" || health !== "all" || ownership !== "all");
  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    clearSelection();
  };

  return <section className="overflow-hidden rounded-lg border border-line bg-paper shadow-panel" aria-label="Observed Envoy traffic topology" onKeyDown={handleWorkspaceKeyDown}>
    <div className="sr-only" aria-live="polite">{selectedNode ? `${selectedNode.kind} ${selectedNode.name} selected` : selectedEdge ? `${selectedEdge.match?.ariaLabel ?? selectedEdge.kind} selected` : "Topology selection cleared"}</div>
    <div className="flex flex-wrap items-end gap-2 border-b border-line bg-white p-3">
      <div className="relative min-w-[220px] flex-1 md:max-w-xs">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find resource or route condition" aria-label="Find topology resource or route condition" />
      </div>
      <FilterSelect label="Protocol" value={protocol} values={protocols} onChange={(value) => setProtocol(value as TopologyFilters["protocol"])} />
      <FilterSelect label="Health" value={health} values={healthValues} onChange={(value) => setHealth(value as TopologyFilters["health"])} />
      <FilterSelect label="Ownership" value={ownership} values={["all", "owned", "unowned"]} onChange={(value) => setOwnership(value as TopologyFilters["ownership"])} />
      {filtersActive ? <Button variant="ghost" size="sm" onClick={resetFilters}>Reset</Button> : null}
      <Button variant="ghost" size="sm" onClick={() => setManualPositions({})} disabled={!Object.keys(manualPositions).length} title="Discard local node positions"><WandSparkles size={14} /> Auto layout</Button>
      <div className="ml-auto flex border border-ink bg-paper p-1" role="group" aria-label="Metric time window">
        {windows.map((value) => <button key={value} type="button" className={cn("min-h-9 px-3 font-mono text-xs uppercase tracking-wide text-muted", window === value && "bg-ink text-paper")} aria-pressed={window === value} onClick={() => onWindowChange(value)}>{value}</button>)}
      </div>
    </div>

    {topology.warnings.length ? <details className="border-b border-warning/30 bg-amber-50 px-4 py-3 text-sm text-amber-950"><summary className="cursor-pointer font-semibold">{topology.warnings.length} topology fragment{topology.warnings.length === 1 ? "" : "s"} could not be fully decoded</summary><ul className="mt-2 grid gap-1 pl-4 leading-6">{topology.warnings.map((warning, index) => <li key={`${warning.resourcePath}-${index}`}>{warning.resourcePath ? <code>{warning.resourcePath}: </code> : null}{warning.message}</li>)}</ul></details> : null}
    {metricsError ? <div className="flex items-center gap-2 border-b border-warning/30 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status"><AlertTriangle size={15} /><span>Topology is current, but metric overlay is unavailable: {metricsError}</span></div> : null}

    <div className="relative min-h-[720px]">
      <div className="min-w-0 border-b border-line lg:border-b-0">
        <div className="hidden h-[720px] bg-canvas lg:block">
          {canvasNodes.length ? <ReactFlow<CanvasNode, CanvasEdge>
            key={`runtime-topology:${[...expandedClusters].sort().join("|")}`}
            nodes={canvasNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodeClick={(_, node) => selectNode(node.id)}
            onEdgeClick={(_, edge) => selectEdge(edge.id)}
            onPaneClick={clearSelection}
            onNodesChange={onCanvasNodesChange}
            onNodeDragStop={(_, node) => setManualPositions((current) => ({...current, [node.id]: node.position}))}
            autoPanOnNodeFocus
            deleteKeyCode={null}
            nodesDraggable
            nodesConnectable={false}
            edgesFocusable
            elementsSelectable
            onlyRenderVisibleElements
            fitView
            fitViewOptions={{padding: "1%", maxZoom: 1.35}}
            minZoom={0.16}
            maxZoom={1.8}
            proOptions={{hideAttribution: true}}
            aria-label="Effective traffic graph observed from Envoy"
            ariaLabelConfig={graphAriaLabels}
          >
            <Background color="rgb(var(--line))" gap={28} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(node) => nodeColor((node.data as CanvasNodeData).topology)} maskColor="rgb(244 247 251 / .78)" />
          </ReactFlow> : <TopologyEmpty filtersActive={filtersActive} reset={resetFilters} />}
        </div>

        <div className="grid gap-2 bg-canvas p-3 lg:hidden" aria-label="Traffic topology list">
          <p className="mb-1 text-sm font-semibold">Observed traffic resources</p>
          {canvasNodes.map((node) => <button key={node.id} className="flex min-h-16 items-center gap-3 rounded-md border border-line bg-white p-3 text-left" onClick={() => selectNode(node.id)}>
            <span className="h-3 w-3 shrink-0 rounded-full" style={{background: nodeColor(node.data.topology)}} />
            <span className="min-w-0 flex-1"><span className="block truncate font-mono text-sm font-medium">{node.data.topology.name}</span><span className="block truncate text-xs text-muted">{node.data.topology.kind}{node.data.topology.health ? ` · ${node.data.topology.health}` : ""} · {node.data.topology.summary ?? "observed resource"}</span></span><ChevronRight size={16} className="text-muted" />
          </button>)}
          {!canvasNodes.length ? <TopologyEmpty filtersActive={filtersActive} reset={resetFilters} /> : null}
          <p className="mt-3 text-xs leading-5 text-muted">The narrow-screen view preserves every observed resource and inspector detail without requiring precise canvas gestures.</p>
        </div>
      </div>

      {selectedNode || selectedEdge ? <div className="relative lg:absolute lg:inset-y-4 lg:right-4 lg:z-20 lg:w-[320px] lg:overflow-auto lg:rounded-lg lg:border lg:border-line lg:shadow-xl">
        <Button className="absolute right-2 top-2 z-20 bg-white" variant="ghost" size="icon" aria-label="Close topology inspector" onClick={clearSelection}><X size={16} /></Button>
        <TopologyInspector
          node={selectedNode}
          edge={selectedEdge}
          metricProvider={metricProvider}
          metricsPending={metricsPending}
          endpointsExpanded={selectedNode ? expandedClusters.has(selectedNode.id) : false}
          onToggleEndpoints={selectedNode?.kind === "cluster" ? () => toggleEndpoints(selectedNode.id) : undefined}
        />
      </div> : <p className="pointer-events-none absolute bottom-3 right-3 hidden rounded-md bg-white/90 px-2.5 py-1.5 text-xs text-muted lg:block">Drag nodes to arrange this view · select an item for evidence</p>}
    </div>
  </section>;
}

function RuntimeNode({data, selected}: NodeProps<CanvasNode>) {
  const {topology, metrics} = data;
  const endpointCount = topology.endpoints?.length ?? 0;
  return <article className={cn("rounded-md bg-white shadow-[0_2px_8px_rgb(15_23_42_/_0.08)]", selected ? "ring-2 ring-signal" : "border border-line")} style={{width: topology.kind === "endpoint" ? 200 : 228}} aria-roledescription="traffic topology node">
    <Handle type="target" position={Position.Left} className="!h-2.5 !w-2.5 !border-2 !border-white" style={{background: nodeColor(topology)}} />
    <header className="flex items-center gap-2 border-b border-line px-3 py-2">
      <span className="h-2 w-2 rounded-full" style={{background: nodeColor(topology)}} />
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{topology.kind.replace("_", " ")}</span>
      {topology.protocol ? <span className="ml-auto font-mono text-xs text-muted">{topology.protocol}</span> : null}
      {topology.health ? <HealthDot health={topology.health} /> : null}
    </header>
    <div className="px-3 py-2.5">
      <h3 className="truncate font-mono text-sm font-medium" title={topology.name}>{topology.name}</h3>
      <p className="mt-0.5 truncate text-xs text-muted">{topology.summary ?? (topology.owner ? ownerText(topology) : "Observed Envoy resource")}</p>
      {topology.kind !== "endpoint" ? <MetricRow metrics={metrics} /> : null}
      {topology.kind === "cluster" && endpointCount ? <button type="button" className="nodrag nopan mt-2 inline-flex min-h-9 items-center gap-2 rounded-md border border-line px-2.5 text-xs font-medium hover:bg-canvas" aria-expanded={data.expanded} onClick={(event) => { event.stopPropagation(); data.onToggleEndpoints(topology.id); }}><Boxes size={13} /> {data.expanded ? "Hide" : "Show"} {endpointCount} endpoint{endpointCount === 1 ? "" : "s"}</button> : null}
    </div>
    <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !border-2 !border-white" style={{background: nodeColor(topology)}} />
  </article>;
}

function RuntimeEdge(props: EdgeProps<CanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath(props);
  const zoom = useStore((state) => state.transform[2]);
  const [focused, setFocused] = useState(false);
  const edge = props.data?.topology;
  const label = edgeLabel(edge, zoom < .8 && !focused);
  const legibilityScale = zoom < 1 ? Math.min(1 / Math.max(zoom, .8), 1.25) : 1;
  return <><BaseEdge path={path} markerEnd={props.markerEnd} style={props.style} /><EdgeLabelRenderer>{edge && label ? <button
    type="button"
    className="nodrag nopan max-w-[160px] rounded-md border border-line bg-white/95 px-2 py-1 text-left shadow-[0_1px_4px_rgb(15_23_42_/_0.12)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-signal"
    style={{position: "absolute", transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${legibilityScale})`, transformOrigin: "center", pointerEvents: "all"}}
    aria-label={edge.match?.ariaLabel ?? label}
    title={edge.match?.ariaLabel ?? label}
    onClick={() => props.data?.onSelect(edge.id)}
    onFocus={() => { setFocused(true); props.data?.onSelect(edge.id); }}
    onBlur={() => setFocused(false)}
  ><span className="block truncate font-mono text-xs font-medium text-ink">{label}</span></button> : null}</EdgeLabelRenderer></>;
}

function TopologyInspector({node, edge, metricProvider, metricsPending, endpointsExpanded, onToggleEndpoints}: {node?: TopologyNode; edge?: TopologyEdge; metricProvider: TopologyMetricProvider; metricsPending: boolean; endpointsExpanded: boolean; onToggleEndpoints?: () => void}) {
  if (edge) return <EdgeInspector edge={edge} />;
  if (!node) return <aside className="bg-white p-5"><p className="eyebrow text-muted">Evidence inspector</p><h2 className="mt-2 text-xl font-semibold">Select observed traffic</h2><p className="mt-3 text-sm leading-6 text-muted">Choose a node or its labeled Route edge to inspect the exact Envoy resource path, owner identity, match conditions, configured weight, health and semantic metrics.</p><div className="mt-6 border-t border-line pt-5"><p className="text-sm font-semibold">What this graph means</p><ul className="mt-3 grid gap-2 text-xs leading-5 text-muted"><li>Every relationship comes from the current Envoy Admin snapshot.</li><li>Route labels show the condition Envoy evaluates in priority order.</li><li>Metric values join through explicit resource references; backend edges never invent QPS.</li></ul></div></aside>;
  const snapshot = metricProvider.getMetrics(node.metricRefs ?? []);
  return <aside className="scrollbar-thin max-h-[720px] overflow-auto bg-white">
    <div className="sticky top-0 z-10 border-b border-line bg-white px-5 py-4"><p className="eyebrow text-muted">{node.kind} / observed from Envoy</p><h2 className="mt-1 break-words font-mono text-lg font-medium">{node.name}</h2><div className="mt-3 flex flex-wrap gap-2">{node.protocol ? <Badge>{node.protocol}</Badge> : null}{node.health ? <Badge tone={healthTone(node.health)}>{node.health}</Badge> : null}{node.owner ? <Badge tone="healthy">owned</Badge> : <Badge tone="warning">unowned</Badge>}</div></div>
    <div className="grid gap-6 p-5">
      <section><p className="text-sm font-semibold">Admin evidence</p><dl className="mt-3 grid gap-3 text-xs"><Evidence label="Node ID" value={node.id} /><Evidence label="Resource path" value={node.resourcePath ?? "Not reported"} /><Evidence label="Summary" value={node.summary ?? "—"} /></dl></section>
      <section className="border-t border-line pt-5"><p className="text-sm font-semibold">Canonical owner</p>{node.owner ? <><p className="mt-2 font-mono text-xs">{node.owner.kind}/{node.owner.name}</p><Link className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-md bg-ink px-3 text-xs font-semibold text-white" to={`/configuration?kind=${encodeURIComponent(node.owner.kind)}&name=${encodeURIComponent(node.owner.name)}`}>Open configuration <ExternalLink size={13} /></Link></> : <p className="mt-2 text-xs leading-5 text-muted">No gateway protocol object owns this native Envoy resource. It remains visible as runtime evidence.</p>}</section>
      <section className="border-t border-line pt-5"><div className="flex items-center justify-between gap-3"><p className="text-sm font-semibold">Live metric overlay</p>{metricsPending ? <span className="text-xs text-muted">refreshing…</span> : null}</div><MetricDetails metrics={snapshot} /><p className="mt-3 text-xs leading-5 text-muted">{snapshot.sampledAt ? `Latest semantic sample ${formatTime(snapshot.sampledAt)}` : "No matching semantic series has been observed yet."}{snapshot.reset ? " A counter reset gap is present." : ""}</p></section>
      {node.endpoints?.length ? <section className="border-t border-line pt-5"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">Endpoint health</p>{onToggleEndpoints ? <Button variant="secondary" size="sm" aria-expanded={endpointsExpanded} onClick={onToggleEndpoints}><Boxes size={14} /> {endpointsExpanded ? "Hide" : "Show"} {node.endpoints.length} endpoint{node.endpoints.length === 1 ? "" : "s"} in graph</Button> : null}</div><div className="mt-3 grid gap-2">{node.endpoints.map((endpoint) => <div key={`${endpoint.address}:${endpoint.port}`} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-xs"><HealthDot health={endpoint.health} /><span className="font-mono">{endpoint.address}:{endpoint.port}</span><span className="ml-auto text-muted">{endpoint.health}</span></div>)}</div></section> : null}
    </div>
  </aside>;
}

function EdgeInspector({edge}: {edge: TopologyEdge}) {
  return <aside className="bg-white p-5"><p className="eyebrow text-muted">Observed relationship / {edge.kind}</p><h2 className="mt-2 break-words text-lg font-semibold">{edge.source} <ChevronRight className="inline" size={16} /> {edge.target}</h2>{edge.match ? <div className="mt-5 rounded-md border border-line bg-canvas p-4"><p className="font-mono text-xs font-medium">{edge.match.summary}</p><p className="mt-2 text-xs leading-5 text-muted">{edge.match.ariaLabel}</p><dl className="mt-4 grid gap-2"><Evidence label="Priority" value={`#${edge.match.priority + 1}`} /><Evidence label="Hostnames" value={edge.match.hostnames?.join(", ") || "Any"} /><Evidence label="SNI" value={edge.match.sni?.join(", ") || "Any"} /><Evidence label="Methods" value={edge.match.methods?.join(", ") || "Any"} /><Evidence label="Path" value={edge.match.path ? `${edge.match.pathType} ${edge.match.path}` : "Any"} /><Evidence label="Headers" value={edge.match.headers?.join(", ") || "None"} /><Evidence label="Query" value={edge.match.queryParams?.join(", ") || "None"} /></dl></div> : null}{edge.weight != null ? <div className="mt-5"><p className="text-sm font-semibold">Configured backend weight</p><p className="mt-2 font-mono text-2xl">{edge.weight}</p></div> : null}<p className="mt-5 border-t border-line pt-4 text-xs leading-5 text-muted">Metrics are attached only where Envoy exposes an attributable Listener, route action or Cluster series. This edge does not claim synthetic QPS.</p></aside>;
}

function MetricRow({metrics}: {metrics: MetricSnapshot}) {
  if (metrics.requestsPerSecond == null && metrics.activeConnections == null && metrics.responses2xx == null && metrics.responses5xx == null) return <p className="mt-2 font-mono text-xs text-muted">metrics —</p>;
  return <div className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-xs text-muted"><span>{formatMetric(metrics.requestsPerSecond)}/s</span><span>{formatMetric(metrics.activeConnections)} conn</span><span className="text-healthy">{formatMetric(metrics.responses2xx)} 2xx</span><span className="text-red-700">{formatMetric(metrics.responses5xx)} 5xx</span></div>;
}

function MetricDetails({metrics}: {metrics: MetricSnapshot}) {
  return <dl className="mt-3 grid grid-cols-2 gap-px border border-line bg-line text-xs"><MetricCell label="QPS" value={formatMetric(metrics.requestsPerSecond)} /><MetricCell label="Connections" value={formatMetric(metrics.activeConnections)} /><MetricCell label="2xx / s" value={formatMetric(metrics.responses2xx)} /><MetricCell label="5xx / s" value={formatMetric(metrics.responses5xx)} /><MetricCell label="Success" value={metrics.successRate == null ? "—" : `${(metrics.successRate * 100).toFixed(1)}%`} /><MetricCell label="P99" value={metrics.p99Ms == null ? "—" : `${formatMetric(metrics.p99Ms)} ms`} /></dl>;
}

function MetricCell({label, value}: {label: string; value: string}) {
  return <div className="bg-white p-3"><dt className="text-muted">{label}</dt><dd className="mt-1 font-mono text-sm font-medium">{value}</dd></div>;
}

function Evidence({label, value}: {label: string; value: string}) {
  return <div><dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt><dd className="mt-1 break-all font-mono text-xs leading-5">{value}</dd></div>;
}

function FilterSelect({label, value, values, onChange}: {label: string; value: string; values: readonly string[]; onChange: (value: string) => void}) {
  return <label className="grid gap-1 text-sm font-semibold text-muted"><span>{label}</span><select className="min-h-10 rounded-md border border-line bg-white px-3 text-sm text-ink" value={value} onChange={(event) => onChange(event.target.value)}>{values.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>;
}

function TopologyEmpty({filtersActive, reset}: {filtersActive: boolean; reset: () => void}) {
  return <div className="grid min-h-[420px] place-items-center p-6 text-center"><div><Network className="mx-auto text-muted" /><h3 className="mt-4 text-lg font-semibold">{filtersActive ? "No resources match these filters" : "Envoy has not reported traffic resources"}</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">{filtersActive ? "The complete observed snapshot is still available. Reset the filters to restore it." : "The admin connection is available, but the current effective snapshot contains no Listener, Route or Cluster resources."}</p>{filtersActive ? <Button className="mt-4" variant="secondary" size="sm" onClick={reset}>Reset filters</Button> : null}</div></div>;
}

function HealthDot({health}: {health: string}) {
  return <span className={cn("h-2.5 w-2.5 rounded-full", healthColorClass(health))} title={health} aria-label={`Health ${health}`} />;
}

function nodeColor(node: TopologyNode) {
  if (node.kind === "listener") return "#2563eb";
  if (node.kind === "virtual_host") return "#475569";
  if (node.kind === "route") return "#7c3aed";
  if (node.kind === "cluster") return "#0f766e";
  if (node.kind === "endpoint") return node.health === "HEALTHY" ? "#0f9f8c" : "#b91c1c";
  return "#be123c";
}

function edgeColor(edge: TopologyEdge) {
  if (edge.kind === "endpoint") return "#64748b";
  if (edge.kind === "redirect" || edge.kind === "direct_response") return "#be123c";
  return "#2563eb";
}

function edgeLabel(edge: TopologyEdge | undefined, compact: boolean) {
  if (!edge) return "";
  if (edge.match) {
    if (!compact) return edge.match.summary;
    const conditions = (edge.match.hostnames?.length ?? 0) + (edge.match.sni?.length ?? 0) + (edge.match.methods?.length ?? 0) + (edge.match.path ? 1 : 0) + (edge.match.headers?.length ?? 0) + (edge.match.queryParams?.length ?? 0);
    return `#${edge.match.priority + 1} · ${conditions} condition${conditions === 1 ? "" : "s"}`;
  }
  if (edge.weight != null) return `weight ${edge.weight}`;
  return "";
}

function ownerText(node: TopologyNode) {
  return node.owner ? `${node.owner.kind}/${node.owner.name}` : "Unowned native resource";
}

function healthColorClass(health: string) {
  const value = health.toUpperCase();
  if (value === "HEALTHY") return "bg-healthy";
  if (value === "DEGRADED" || value === "DRAINING") return "bg-warning";
  if (value === "UNHEALTHY" || value === "TIMEOUT") return "bg-red-700";
  return "bg-slate-400";
}

function healthTone(health: string): "healthy" | "warning" | "neutral" {
  return health.toUpperCase() === "HEALTHY" ? "healthy" : health.toUpperCase() === "UNKNOWN" ? "neutral" : "warning";
}

function formatMetric(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return new Intl.NumberFormat("en", {notation: "compact", maximumFractionDigits: 1}).format(value);
  if (Math.abs(value) < 10) return value.toFixed(2);
  if (Math.abs(value) < 100) return value.toFixed(1);
  return value.toFixed(0);
}

import {useQuery} from "@tanstack/react-query";
import {AlertTriangle, CircleDot, RefreshCw} from "lucide-react";
import {lazy, Suspense, useMemo, useState} from "react";
import {api, unwrap} from "../api/client";
import {PageHeading} from "../components/page-heading";
import {ErrorBlock} from "../components/query-state";
import {Badge} from "../components/ui/badge";
import {Button} from "../components/ui/button";
import {buildMetricIndex, createTopologyMetricProvider, type SeriesView, type TrafficTopology, type WindowValue} from "../features/runtime-topology";
import {cn, formatTime} from "../lib/utils";

const RuntimeTopologyWorkspace = lazy(() => import("../features/runtime-topology/runtime-topology-workspace"));
type SeriesResponse = {items: SeriesView[]; total: number; window: string};
type Dimension = "listener" | "route" | "cluster";
const dimensions: Dimension[] = ["listener", "route", "cluster"];

export default function TopologyPage() {
  const [window, setWindow] = useState<WindowValue>("15m");
  const topology = useQuery({
    queryKey: ["status", "topology"],
    queryFn: async () => unwrap<TrafficTopology>(await api.GET("/status/topology")),
    refetchInterval: 15_000,
  });
  const series = useQuery({
    queryKey: ["stats", "topology-series", window],
    queryFn: async () => {
      const responses = await Promise.all(dimensions.map(async (dimension) => unwrap<SeriesResponse>(await api.GET("/stats/series", {params: {query: {dimension, window, limit: 200}}}))));
      return responses.flatMap((response) => response.items);
    },
    refetchInterval: 10_000,
  });
  const metricIndex = useMemo(() => buildMetricIndex(series.data ?? []), [series.data]);
  const metricProvider = useMemo(() => createTopologyMetricProvider(metricIndex), [metricIndex]);

  if (topology.isPending) return <TopologySkeleton />;
  if (topology.isError) return <ErrorBlock message={topology.error.message || "The observed Envoy topology could not be loaded."} retry={() => { void topology.refetch(); }} />;
  const snapshot = topology.data;
  const versionStatus = snapshot.version.status.toLowerCase();
  const versionTone = snapshot.version.status === "CONFIRMED" ? "healthy" : snapshot.version.status === "TIMEOUT" ? "warning" : "neutral";
  return <div>
    <PageHeading
      eyebrow="Runtime / observed evidence"
      title="Effective traffic topology"
      description="A read-only graph built from the configuration and health Envoy is actually serving. It never fills missing runtime relationships from the draft."
      action={<Button variant="secondary" size="sm" onClick={() => { void topology.refetch(); void series.refetch(); }} disabled={topology.isFetching}><RefreshCw size={14} className={topology.isFetching ? "animate-spin" : ""} /> Refresh snapshot</Button>}
    />

    <div className="mb-4 grid gap-px border border-ink bg-ink sm:grid-cols-2 md:grid-cols-5" aria-label="Topology snapshot identity">
      <SnapshotCell label="Freshness" value={snapshot.stale ? "Stale" : "Current"} detail={formatTime(snapshot.collectedAt)} tone={snapshot.stale ? "warning" : "healthy"} />
      <SnapshotCell label="Node ID" value={snapshot.nodeId || "—"} detail={snapshot.ready ? snapshot.readyStatus || "ready" : snapshot.readyStatus || "not ready"} tone={snapshot.ready ? "healthy" : "warning"} />
      <SnapshotCell label="Envoy" value={snapshot.envoy.version || "—"} detail={snapshot.envoy.state || "unknown state"} />
      <SnapshotCell label="Version" value={versionStatus} detail={snapshot.version.observed || "not observed"} tone={versionTone} />
      <SnapshotCell label="Graph" value={`${snapshot.nodes.length} / ${snapshot.edges.length}`} detail="nodes / relationships" />
    </div>

    {snapshot.stale ? <div className="mb-4 flex items-start gap-3 border border-warning/40 bg-amber-50 p-3 text-sm text-amber-950" role="alert"><AlertTriangle className="mt-0.5 shrink-0" size={18} /><div><p className="font-semibold">This snapshot should not be treated as live</p><p className="mt-1 text-xs leading-5">The last successful Envoy Admin collection was {formatTime(snapshot.lastSuccessAt)}. The graph and its last metric values remain visible as historical evidence.</p></div><Badge className="ml-auto" tone="warning">stale</Badge></div> : null}

    <Suspense fallback={<TopologyCanvasSkeleton />}>
      <RuntimeTopologyWorkspace
        topology={snapshot}
        metricProvider={metricProvider}
        metricsPending={series.isPending || series.isFetching}
        metricsError={series.isError ? series.error.message : undefined}
        window={window}
        onWindowChange={setWindow}
      />
    </Suspense>
  </div>;
}

function SnapshotCell({label, value, detail, tone = "neutral"}: {label: string; value: string; detail: string; tone?: "neutral" | "healthy" | "warning"}) {
  return <div className="bg-paper p-3"><div className="flex items-center gap-2"><CircleDot size={12} className={tone === "healthy" ? "text-healthy" : tone === "warning" ? "text-warning" : "text-muted"} /><p className="text-[.64rem] font-semibold text-muted">{label}</p></div><p className="mt-2 truncate font-mono text-xs font-medium" title={value}>{value}</p><p className="mt-0.5 truncate text-[.68rem] text-muted" title={detail}>{detail}</p></div>;
}

function TopologySkeleton() {
  return <div aria-label="Loading effective traffic topology"><div className="h-5 w-48 animate-pulse bg-line" /><div className="mt-4 h-12 max-w-2xl animate-pulse bg-line/70" /><div className="mt-10 grid gap-px border border-line bg-line sm:grid-cols-2 xl:grid-cols-5">{Array.from({length: 5}, (_, index) => <div key={index} className="h-24 animate-pulse bg-white" />)}</div><TopologyCanvasSkeleton /></div>;
}

function TopologyCanvasSkeleton() {
  return <div className={cn("mt-6 min-h-[620px] border border-line bg-paper p-4")} aria-label="Preparing topology canvas"><div className="h-10 animate-pulse bg-line/60" /><div className="mt-4 grid gap-8 p-10 md:grid-cols-3">{Array.from({length: 6}, (_, index) => <div key={index} className="h-28 animate-pulse rounded-lg border border-line bg-white" />)}</div></div>;
}

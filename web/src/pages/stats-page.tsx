import {useQuery} from "@tanstack/react-query";
import {Activity, AlertTriangle, Cable, CircleGauge, Clock3, Database, Route, ShieldCheck, Waves} from "lucide-react";
import {useMemo, useState} from "react";
import type {components} from "../api/generated";
import {api, unwrap} from "../api/client";
import {PageHeading} from "../components/page-heading";
import {EmptyBlock, ErrorBlock, LoadingBlock} from "../components/query-state";
import {Badge} from "../components/ui/badge";
import {Panel, PanelHeader} from "../components/ui/panel";
import {cn, formatTime} from "../lib/utils";

type StatsOverview = components["schemas"]["StatsOverview"];
type SeriesView = components["schemas"]["SeriesView"];
type WindowValue = "5m" | "15m" | "1h" | "6h";
type Dimension = "listener" | "route" | "cluster";

const windows: WindowValue[] = ["5m", "15m", "1h", "6h"];

export function StatsPage() {
  const [window, setWindow] = useState<WindowValue>("15m");
  const [dimension, setDimension] = useState<Dimension>("route");
  const overview = useQuery({
    queryKey: ["stats", "overview", window],
    queryFn: async () => unwrap<StatsOverview>(await api.GET("/stats/overview", {params: {query: {window}}})),
    refetchInterval: 10_000,
  });
  const series = useQuery({
    queryKey: ["stats", "series", dimension, window],
    queryFn: async () => unwrap<{items: SeriesView[]; total: number; window: string}>(await api.GET("/stats/series", {params: {query: {dimension, window}}})),
    refetchInterval: 10_000,
  });

  if (overview.isPending || series.isPending) return <LoadingBlock label="Reading traffic telemetry" />;
  if (overview.isError || series.isError) {
    const error = overview.error ?? series.error;
    return <ErrorBlock message={error?.message ?? "Traffic telemetry could not be loaded."} retry={() => { void overview.refetch(); void series.refetch(); }} />;
  }

  const snapshot = overview.data;
  const items = series.data.items;
  const reset = snapshot.reset || items.some((item) => item.resetAt);
  return <div>
    <PageHeading
      eyebrow="Traffic / observed signal"
      title="Traffic metrics"
      description="A bounded view of what Envoy has observed since the management process started. Rates are derived from adjacent counter samples; latency is an interval approximation."
      action={<div className="flex flex-wrap items-center gap-2" aria-label="Traffic controls">
        <div className="flex border border-ink bg-paper p-1" role="group" aria-label="Time window">
          {windows.map((value) => <button key={value} type="button" className={cn("min-h-9 px-3 font-mono text-[.68rem] uppercase tracking-wide text-muted transition hover:bg-ink/[.06] hover:text-ink", window === value && "bg-ink text-paper hover:bg-ink hover:text-paper")} aria-pressed={window === value} onClick={() => setWindow(value)}>{value}</button>)}
        </div>
        <div className="flex border border-ink bg-paper p-1" role="group" aria-label="Traffic dimension">
          {(["listener", "route", "cluster"] as Dimension[]).map((value) => <button key={value} type="button" className={cn("min-h-9 px-3 font-mono text-[.68rem] uppercase tracking-wide text-muted transition hover:bg-ink/[.06] hover:text-ink", dimension === value && "bg-signal text-white hover:bg-signal hover:text-white")} aria-pressed={dimension === value} onClick={() => setDimension(value)}>{value}</button>)}
        </div>
      </div>}
    />

    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-y border-ink/20 py-3 text-xs text-muted">
      <div className="flex flex-wrap items-center gap-3"><span className="inline-flex items-center gap-2"><span className={cn("h-2 w-2", snapshot.stale ? "bg-signal" : "bg-healthy")} />{snapshot.stale ? "Snapshot is stale" : "Collection is current"}</span><span className="h-1 w-1 rounded-full bg-line" /><span>Window {snapshot.window}</span><span className="h-1 w-1 rounded-full bg-line" /><span>Started {formatTime(snapshot.startedAt ?? "")}</span></div>
      <span className="font-mono">{snapshot.collectedAt ? `sample ${formatTime(snapshot.collectedAt)}` : "waiting for first sample"}</span>
    </div>

    {snapshot.stale || reset ? <div className="mb-6 grid gap-3 border border-signal/40 bg-signal/10 p-4 text-sm text-[#7f321b] md:grid-cols-[auto_1fr_auto] md:items-center"><AlertTriangle size={18} /><div><p className="font-semibold">{snapshot.stale ? "Telemetry needs attention" : "A counter reset was detected"}</p><p className="mt-1 text-xs leading-5">{snapshot.stale ? "The last admin sample may be old. Values remain visible, but avoid treating them as live." : "The rate line leaves a deliberate gap across the reset instead of showing a negative spike."}</p></div><Badge tone="warning">{snapshot.stale ? "stale" : "reset"}</Badge></div> : null}

    <MetricStrip snapshot={snapshot} />
    <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_.65fr]">
      <Panel>
        <PanelHeader><div><p className="eyebrow text-muted">Selected dimension / {dimension}</p><h2 className="mt-2 font-display text-2xl">Request rate and latency</h2></div><Badge tone={reset ? "warning" : "neutral"}>{items.length} series</Badge></PanelHeader>
        {items.length ? <div className="p-5 md:p-7"><TrendChart items={items} /><div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted"><Legend color="signal" label="Requests / second" /><Legend color="healthy" label="2xx responses / second" /><Legend color="ink" label="P99 latency (ms)" /></div></div> : <EmptyBlock title={`No ${dimension} telemetry yet`} description="Envoy has not reported a matching series in this window. Send traffic or check the runtime admin connection." />}
      </Panel>
      <SignalAside snapshot={snapshot} dimension={dimension} />
    </div>
    <DimensionTable items={items} dimension={dimension} />
  </div>;
}

function MetricStrip({snapshot}: {snapshot: StatsOverview}) {
  const success = snapshot.successRate == null ? "—" : `${(snapshot.successRate * 100).toFixed(1)}%`;
  return <section className="grid gap-px border border-ink bg-ink sm:grid-cols-2 xl:grid-cols-4" aria-label="Traffic summary">
    <MetricCell label="Request rate" value={`${formatNumber(snapshot.requestsRate)} /s`} detail="selected traffic dimension" icon={<Waves size={17} />} />
    <MetricCell label="Success rate" value={success} detail="1 − 5xx / responses" icon={<ShieldCheck size={17} />} tone={snapshot.successRate != null && snapshot.successRate < .99 ? "warning" : "healthy"} />
    <MetricCell label="P99 latency" value={snapshot.latency?.p99 ? `${formatNumber(snapshot.latency.p99)} ms` : "—"} detail="Envoy interval approximation" icon={<Clock3 size={17} />} />
    <MetricCell label="Active connections" value={formatNumber(snapshot.connections)} detail="across observed clusters" icon={<Cable size={17} />} />
  </section>;
}

function MetricCell({label, value, detail, icon, tone = "neutral"}: {label: string; value: string; detail: string; icon: React.ReactNode; tone?: "neutral" | "healthy" | "warning"}) {
  return <div className="bg-paper p-5"><div className="flex items-center justify-between gap-3 text-muted"><p className="eyebrow">{label}</p><span className={tone === "healthy" ? "text-healthy" : tone === "warning" ? "text-signal" : "text-muted"}>{icon}</span></div><p className="metric-value mt-4 text-3xl leading-none md:text-4xl">{value}</p><p className="mt-2 text-xs text-muted">{detail}</p></div>;
}

function TrendChart({items}: {items: SeriesView[]}) {
  const lines = useMemo(() => aggregateLines(items), [items]);
  const width = 760;
  const height = 250;
  const inset = {top: 18, right: 16, bottom: 26, left: 16};
  const values = lines.flatMap((line) => line.points.map((point) => point.value).filter((value): value is number => value != null));
  const max = Math.max(...values, 1);
  const pointCount = Math.max(...lines.map((line) => line.points.length), 1);
  const x = (index: number) => inset.left + (index / Math.max(pointCount - 1, 1)) * (width - inset.left - inset.right);
  const y = (value: number) => height - inset.bottom - (value / max) * (height - inset.top - inset.bottom);
  return <div className="overflow-hidden border border-line bg-ink p-3" role="img" aria-label="Traffic trend chart">
    {lines.length ? <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" aria-hidden="true"><line x1={inset.left} x2={width - inset.right} y1={height - inset.bottom} y2={height - inset.bottom} stroke="rgba(255,255,255,.16)" /><line x1={inset.left} x2={width - inset.right} y1={inset.top} y2={inset.top} stroke="rgba(255,255,255,.08)" />{lines.flatMap((line) => lineSegments(line.points).map((segment, segmentIndex) => <polyline key={`${line.key}-${segmentIndex}`} fill="none" stroke={line.color} strokeWidth="3" strokeLinecap="square" strokeLinejoin="round" points={segment.map(({index, value}) => `${x(index)},${y(value)}`).join(" ")} />))}</svg> : <div className="grid min-h-52 place-items-center text-sm text-white/55">Waiting for a second sample to draw a trend.</div>}
    <div className="flex justify-between px-1 pt-2 font-mono text-[.62rem] text-white/40"><span>{lines[0]?.points[0]?.at ? formatTime(lines[0].points[0].at) : "—"}</span><span>{lines[0]?.points.at(-1)?.at ? formatTime(lines[0].points.at(-1)?.at ?? "") : "—"}</span></div>
  </div>;
}

type Line = {key: string; color: string; points: {at: string; value: number | null}[]};

function aggregateLines(items: SeriesView[]): Line[] {
  const definitions = [{metric: "requests_total", key: "requests", color: "rgb(229,91,45)"}, {metric: "responses_2xx", key: "2xx", color: "rgb(70,190,164)"}, {metric: "latency_ms.p99", key: "p99", color: "rgb(247,246,240)"}];
  const timestamps = [...new Set(items.flatMap((item) => item.points.map((point) => point.at)))].sort();
  return definitions.map(({metric, key, color}) => {
    const matching = items.filter((item) => item.key.metric === metric);
    const samples = new Map<string, {sum: number; values: number; reset: boolean}>();
    for (const item of matching) for (const point of item.points) {
      const sample = samples.get(point.at) ?? {sum: 0, values: 0, reset: false};
      if (point.value == null) sample.reset = true;
      else {
        sample.sum += point.value;
        sample.values++;
      }
      samples.set(point.at, sample);
    }
    return {key, color, points: timestamps.map((at) => {
      const sample = samples.get(at);
      return {at, value: sample && sample.values > 0 && !sample.reset ? sample.sum : null};
    })};
  }).filter((line) => line.points.some((point) => point.value != null));
}

function lineSegments(points: Line["points"]) {
  const segments: {index: number; value: number}[][] = [];
  let current: {index: number; value: number}[] = [];
  points.forEach((point, index) => {
    if (point.value == null) {
      if (current.length > 0) segments.push(current);
      current = [];
      return;
    }
    current.push({index, value: point.value});
  });
  if (current.length > 0) segments.push(current);
  return segments;
}

function SignalAside({snapshot, dimension}: {snapshot: StatsOverview; dimension: Dimension}) {
  const health = snapshot.health;
  const healthRate = health?.healthyRate == null ? "—" : `${(health.healthyRate * 100).toFixed(0)}%`;
  return <Panel><PanelHeader><div><p className="eyebrow text-muted">Supporting signal</p><h2 className="mt-2 font-display text-3xl">Capacity &amp; health</h2></div><CircleGauge className="text-signal" /></PanelHeader><div className="divide-y divide-line"><SignalRow icon={<Database size={16} />} label="Healthy members" value={`${health?.healthy ?? 0} / ${health?.total ?? 0}`} detail={`${healthRate} healthy · ${health?.degraded ?? 0} degraded`} /><SignalRow icon={<Activity size={16} />} label="Circuit headroom" value={formatNumber(snapshot.circuit?.remainingConnections ?? 0)} detail={`${formatNumber(snapshot.circuit?.remainingRequests ?? 0)} requests remaining`} /><SignalRow icon={<Route size={16} />} label="Scope" value={dimension} detail="Use the selector above to change the view" /></div></Panel>;
}

function SignalRow({icon, label, value, detail}: {icon: React.ReactNode; label: string; value: string; detail: string}) {
  return <div className="flex items-start gap-3 p-5"><span className="mt-0.5 text-muted">{icon}</span><div className="min-w-0 flex-1"><p className="text-xs text-muted">{label}</p><p className="mt-1 font-mono text-lg font-medium">{value}</p><p className="mt-1 text-xs leading-5 text-muted">{detail}</p></div></div>;
}

function DimensionTable({items, dimension}: {items: SeriesView[]; dimension: Dimension}) {
  const rows = useMemo(() => {
    const grouped = new Map<string, Record<string, number>>();
    for (const item of items) {
      const row = grouped.get(item.key.name) ?? {};
      const point = [...item.points].reverse().find((entry) => entry.value != null)?.value;
      if (point != null) row[item.key.metric] = point;
      grouped.set(item.key.name, row);
    }
    return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [items]);
  return <section className="mt-6"><div className="mb-3 flex items-end justify-between gap-4"><div><p className="eyebrow text-muted">Dimension detail</p><h2 className="mt-2 font-display text-3xl">{dimension} inventory</h2></div><span className="font-mono text-xs text-muted">{rows.length} resources</span></div><Panel>{rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse text-left"><thead className="border-b border-line bg-ink/[.035] font-mono text-[.65rem] uppercase tracking-wider text-muted"><tr><th className="px-5 py-3 font-medium">Resource</th><th className="px-5 py-3 font-medium">Requests / s</th><th className="px-5 py-3 font-medium">2xx / s</th><th className="px-5 py-3 font-medium">5xx / s</th><th className="px-5 py-3 font-medium">P99 ms</th></tr></thead><tbody className="divide-y divide-line">{rows.map(([name, values]) => <tr key={name} className="transition hover:bg-ink/[.025]"><td className="px-5 py-4 font-mono text-xs font-medium">{name}</td><td className="px-5 py-4 font-mono text-sm">{formatNumber(values.requests_total)}</td><td className="px-5 py-4 font-mono text-sm">{formatNumber(values.responses_2xx)}</td><td className="px-5 py-4 font-mono text-sm">{formatNumber(values.responses_5xx)}</td><td className="px-5 py-4 font-mono text-sm">{formatNumber(values["latency_ms.p99"])}</td></tr>)}</tbody></table></div> : <EmptyBlock title={`No ${dimension} resources`} description="The collector will show each resource here after Envoy reports its first matching metric." />}</Panel></section>;
}

function Legend({color, label}: {color: "signal" | "healthy" | "ink"; label: string}) {
  const colors = {signal: "bg-signal", healthy: "bg-healthy", ink: "bg-ink"};
  return <span className="inline-flex items-center gap-2"><span className={cn("h-2 w-5", colors[color])} />{label}</span>;
}

function formatNumber(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return new Intl.NumberFormat("en", {notation: "compact", maximumFractionDigits: 1}).format(value);
  if (Math.abs(value) < 10) return value.toFixed(2);
  if (Math.abs(value) < 100) return value.toFixed(1);
  return value.toFixed(0);
}

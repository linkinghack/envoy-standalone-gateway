import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { api } from "@/api/client";
import { queryKeys, useStatsOverview } from "@/api/queries";
import type { SeriesView, StatsWindow } from "@/api/types";
import { StatusDistributionBar, TimeSeriesChart } from "@/components/charts/TimeSeriesChart";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  PageHeader,
  PageLoading,
  Tabs,
} from "@/components/ui/primitives";
import { formatDateTime, formatLatencyMs, formatPercent, formatRate } from "@/lib/format";

const WINDOWS: StatsWindow[] = ["5m", "15m", "1h", "6h"];

function latestValue(series: SeriesView | undefined): number | null {
  if (!series) return null;
  for (let i = series.points.length - 1; i >= 0; i--) {
    if (series.points[i].value !== null) return series.points[i].value;
  }
  return null;
}

export function StatsPage() {
  const [windowVal, setWindowVal] = useState<StatsWindow>("15m");
  const [dimension, setDimension] = useState<"route" | "cluster" | "listener">("route");

  const overviewQuery = useStatsOverview(windowVal);
  const seriesQuery = useQuery({
    queryKey: queryKeys.statsSeries(windowVal, dimension),
    queryFn: () => api.listStatsSeries({ window: windowVal, dimension, limit: 200 }),
    refetchInterval: 10000,
  });

  const overview = overviewQuery.data;
  const allSeries = seriesQuery.data?.items ?? [];

  const requestRateSeries = useMemo(
    () => allSeries.filter((s) => s.key.metric === "requests_total").slice(0, 5),
    [allSeries],
  );
  const latencyP99Series = useMemo(
    () => allSeries.filter((s) => s.key.metric === "latency_ms.p99").slice(0, 5),
    [allSeries],
  );

  // Build dimension breakdown table
  const breakdownRows = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        rps: number | null;
        r2xx: number | null;
        r4xx: number | null;
        r5xx: number | null;
        p50: number | null;
        p99: number | null;
        connections: number | null;
      }
    >();
    for (const s of allSeries) {
      const row = map.get(s.key.name) ?? {
        name: s.key.name,
        rps: null,
        r2xx: null,
        r4xx: null,
        r5xx: null,
        p50: null,
        p99: null,
        connections: null,
      };
      const val = latestValue(s);
      if (s.key.metric === "requests_total") row.rps = val;
      if (s.key.metric === "responses_2xx") row.r2xx = val;
      if (s.key.metric === "responses_4xx") row.r4xx = val;
      if (s.key.metric === "responses_5xx") row.r5xx = val;
      if (s.key.metric === "latency_ms.p50") row.p50 = val;
      if (s.key.metric === "latency_ms.p99") row.p99 = val;
      if (s.key.metric === "connections_active") row.connections = val;
      map.set(s.key.name, row);
    }
    return [...map.values()].sort((a, b) => (b.rps ?? 0) - (a.rps ?? 0));
  }, [allSeries]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="流量统计"
        description="基于内存环形缓冲的 Envoy 实时流量观测（采样始于 esgw 启动至今；延迟分位数为 Envoy 直方图窗口近似值）。"
        meta={
          overview?.startedAt && (
            <Badge tone={overview.stale ? "warning" : "neutral"} mono>
              采集起点 {formatDateTime(overview.startedAt)}
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-[7px] border border-line bg-surface p-0.5">
              {WINDOWS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWindowVal(w)}
                  className={`px-3 py-1.5 text-xs font-mono rounded-[5px] cursor-pointer ${
                    windowVal === w ? "bg-primary text-white font-medium" : "text-muted hover:text-ink"
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void overviewQuery.refetch();
                void seriesQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {overview?.reset && (
        <AlertBanner tone="warning" title="检测到 Envoy 计数器归零 (Counter Reset)">
          窗口期内 Envoy 发生过进程重启或热重启，速率计算已自动跳过归零断点（图中橙色虚线标注），避免产生负值尖刺。
        </AlertBanner>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: "请求速率", value: `${formatRate(overview?.requestsRate)} /s` },
          { label: "成功率 (1-5xx)", value: formatPercent(overview?.successRate) },
          { label: "P50 延迟(近似)", value: formatLatencyMs(overview?.latency?.p50) },
          { label: "P99 延迟(近似)", value: formatLatencyMs(overview?.latency?.p99) },
          { label: "活跃连接", value: String(overview?.connections ?? 0) },
          {
            label: "熔断余量 (RQ/CX)",
            value: `${overview?.circuit?.remainingRequests ?? 0} / ${overview?.circuit?.remainingConnections ?? 0}`,
          },
        ].map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="p-4">
              <div className="text-[11px] font-mono uppercase text-muted">{kpi.label}</div>
              <div className="mt-1.5 text-lg font-semibold font-mono text-ink tabular-nums">
                {kpi.value}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Status distribution bar */}
      <Card>
        <CardHeader>
          <span className="text-sm font-semibold text-ink">HTTP 响应状态码分布</span>
          <span className="text-xs text-muted">成功率口径 = 1 − 5xx / 总响应（4xx 计入正常客户端语义）</span>
        </CardHeader>
        <CardContent>
          <StatusDistributionBar status={overview?.status} />
        </CardContent>
      </Card>

      {/* Dimension tabs + charts + table */}
      <Tabs
        active={dimension}
        onChange={setDimension}
        items={[
          { id: "route", label: "按 Route 维度", count: overview?.byDimension?.route },
          { id: "cluster", label: "按 Cluster 维度", count: overview?.byDimension?.cluster },
          { id: "listener", label: "按 Listener 维度", count: overview?.byDimension?.listener },
        ]}
      />

      {seriesQuery.isLoading ? (
        <PageLoading label="正在加载时间序列..." />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TimeSeriesChart
              series={requestRateSeries}
              title={`请求速率趋势 (${dimension} · ${windowVal})`}
              unit="/s"
            />
            <TimeSeriesChart
              series={latencyP99Series}
              title={`P99 延迟趋势 (${dimension} · 近似 ms)`}
              unit="ms"
            />
          </div>

          <Card raised>
            <CardHeader>
              <span className="text-sm font-semibold text-ink">
                {dimension.toUpperCase()} 维度明细表 ({breakdownRows.length})
              </span>
            </CardHeader>
            {breakdownRows.length === 0 ? (
              <CardContent className="py-10 text-center text-sm text-muted">
                当前维度在 {windowVal} 窗口内暂无统计数据
              </CardContent>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                      <th className="py-3 px-4">资源名称</th>
                      <th className="py-3 px-4">请求速率 (req/s)</th>
                      <th className="py-3 px-4">2xx / 4xx / 5xx</th>
                      <th className="py-3 px-4">P50 / P99 (近似)</th>
                      <th className="py-3 px-4">活跃连接</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-sm font-mono tabular-nums">
                    {breakdownRows.map((row) => (
                      <tr key={row.name} className="hover:bg-primary-soft/25">
                        <td className="py-3 px-4 font-medium text-ink">{row.name}</td>
                        <td className="py-3 px-4 text-ink">{formatRate(row.rps)}</td>
                        <td className="py-3 px-4 text-xs">
                          <span className="text-healthy">{formatRate(row.r2xx)}</span> /{" "}
                          <span className="text-warning">{formatRate(row.r4xx)}</span> /{" "}
                          <span className="text-danger">{formatRate(row.r5xx)}</span>
                        </td>
                        <td className="py-3 px-4 text-xs text-ink">
                          {formatLatencyMs(row.p50)} / {formatLatencyMs(row.p99)}
                        </td>
                        <td className="py-3 px-4 text-ink">{row.connections ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

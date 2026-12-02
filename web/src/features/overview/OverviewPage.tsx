import { useNavigate, useOutletContext } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  KeyRound,
  Network,
  Radio,
  Rocket,
  Route,
  Shield,
  Sparkles,
  Clock,
} from "lucide-react";
import {
  useCertificates,
  useConfigDraft,
  useConfigObjects,
  useConfigStatus,
  useDraftDiffSummary,
  useStatsOverview,
  useStatusSummary,
} from "@/api/queries";
import type { ShellOutletContext } from "@/components/layout/AppShell";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  PageHeader,
} from "@/components/ui/primitives";
import {
  daysUntil,
  formatDateTime,
  formatLatencyMs,
  formatNanosecondsDuration,
  formatPercent,
  formatRate,
  formatRelativeTime,
} from "@/lib/format";
import { shortHash } from "@/lib/utils";

export function OverviewPage() {
  const navigate = useNavigate();
  const { openQuickProxyWizard } = useOutletContext<ShellOutletContext>();

  const statusQuery = useStatusSummary();
  const configStatusQuery = useConfigStatus();
  const statsQuery = useStatsOverview("15m");
  const draftQuery = useConfigDraft();
  const objectsQuery = useConfigObjects(undefined, draftQuery.data?.sourceType !== "native");
  const diffSummaryQuery = useDraftDiffSummary();
  const certsQuery = useCertificates();

  const status = statusQuery.data;
  const configStatus = configStatusQuery.data;
  const stats = statsQuery.data;
  const objects = objectsQuery.data?.items ?? [];
  const pendingChanges = diffSummaryQuery.data?.changes ?? [];

  const countsByKind = {
    Listener: objects.filter((o) => o.kind === "Listener").length,
    Route: objects.filter((o) => o.kind === "Route").length,
    Upstream: objects.filter((o) => o.kind === "Upstream").length,
    Policy: objects.filter((o) => o.kind === "Policy").length,
  };

  const expiringCerts = (certsQuery.data?.items ?? []).filter((cert) => {
    const days = daysUntil(cert.notAfter);
    return days !== null && days <= 30;
  });

  const isSynced =
    configStatus?.published &&
    configStatus?.effective &&
    configStatus.published.id === configStatus.effective.id;

  return (
    <div className="space-y-6">
      <PageHeader
        title="网关概览"
        description="实时掌握 Envoy 数据面健康状态、配置发布闭环与核心流量指标。"
        meta={
          status && (
            <Badge tone={status.stale ? "warning" : status.ready ? "healthy" : "danger"}>
              {status.stale ? "数据陈旧" : status.ready ? "Envoy LIVE" : status.readyStatus || "未就绪"}
            </Badge>
          )
        }
        actions={
          <>
            <Button variant="primary" onClick={openQuickProxyWizard}>
              <Sparkles className="h-4 w-4" />
              <span>30 秒创建反向代理</span>
            </Button>
            <Button variant="secondary" onClick={() => navigate("/topology")}>
              <GitBranch className="h-4 w-4" />
              <span>查看流量拓扑</span>
            </Button>
          </>
        }
      />

      {/* Contextual operational alerts */}
      {status?.stale && (
        <AlertBanner
          tone="warning"
          title="Envoy 状态数据陈旧"
          action={
            <Button size="sm" variant="secondary" onClick={() => void statusQuery.refetch()}>
              立即刷新
            </Button>
          }
        >
          最近一次成功采集于 {formatRelativeTime(status.lastSuccessAt)}（{formatDateTime(status.lastSuccessAt)}）。当前展示最后一次有效快照，数据面仍会按最后有效配置继续转发流量。
        </AlertBanner>
      )}

      {pendingChanges.length > 0 && (
        <AlertBanner
          tone="info"
          title={`草稿包含 ${pendingChanges.length} 处未发布文件变更`}
          action={
            <Button size="sm" variant="primary" onClick={() => navigate("/releases")}>
              前往预览并发布
            </Button>
          }
        >
          修改仅保存在草稿工作副本中，不会影响正在运行的 Envoy，验证并发布后才会原子下发生效。
        </AlertBanner>
      )}

      {expiringCerts.length > 0 && (
        <AlertBanner
          tone="warning"
          title={`${expiringCerts.length} 张托管证书即将到期或已过期`}
          action={
            <Button size="sm" variant="secondary" onClick={() => navigate("/certificates")}>
              管理证书
            </Button>
          }
        >
          {expiringCerts.map((c) => `${c.name}（剩余 ${daysUntil(c.notAfter) ?? 0} 天）`).join("、")}
        </AlertBanner>
      )}

      {/* Primary KPI instrument strip */}
      <section aria-label="关键运行指标" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card raised>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="font-mono uppercase">请求速率 (15m)</span>
              <Activity className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {formatRate(stats?.requestsRate)}
              </span>
              <span className="text-xs font-mono text-muted">req/s</span>
            </div>
            <div className="mt-2 text-xs text-muted tabular-nums">
              活跃连接 {stats?.connections ?? 0} · 采集于 {formatRelativeTime(stats?.collectedAt)}
            </div>
          </CardContent>
        </Card>

        <Card raised>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="font-mono uppercase">请求成功率 (1-5xx)</span>
              <CheckCircle2 className="h-4 w-4 text-healthy" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {formatPercent(stats?.successRate)}
              </span>
            </div>
            <div className="mt-2 text-xs text-muted font-mono tabular-nums">
              2xx: {formatRate(stats?.status?.["2xx"])} · 4xx: {formatRate(stats?.status?.["4xx"])} · 5xx:{" "}
              {formatRate(stats?.status?.["5xx"])}
            </div>
          </CardContent>
        </Card>

        <Card raised>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="font-mono uppercase">P99 延迟（近似）</span>
              <Clock className="h-4 w-4 text-muted" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {formatLatencyMs(stats?.latency?.p99)}
              </span>
            </div>
            <div className="mt-2 text-xs text-muted font-mono tabular-nums">
              P50: {formatLatencyMs(stats?.latency?.p50)} · P90: {formatLatencyMs(stats?.latency?.p90)}
            </div>
          </CardContent>
        </Card>

        <Card raised>
          <CardContent className="p-5">
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="font-mono uppercase">后端健康端点</span>
              <Network className="h-4 w-4 text-healthy" />
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-ink">
                {stats?.health?.healthy ?? 0}
                <span className="text-lg text-muted font-normal">/{stats?.health?.total ?? 0}</span>
              </span>
              {stats?.health?.healthyRate !== null && stats?.health?.healthyRate !== undefined && (
                <Badge tone={stats.health.healthyRate >= 0.99 ? "healthy" : "warning"}>
                  {formatPercent(stats.health.healthyRate)}
                </Badge>
              )}
            </div>
            <div className="mt-2 text-xs text-muted tabular-nums">
              已生效 Cluster {status?.counts?.clusters ?? 0} · Endpoint {status?.counts?.endpoints ?? 0}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Main two-column operational panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Configuration resources & quick entry */}
        <div className="lg:col-span-7 space-y-6">
          <Card raised>
            <CardHeader>
              <div>
                <h2 className="text-base font-semibold text-ink">配置对象工作台</h2>
                <p className="text-xs text-muted mt-0.5">
                  当前草稿模式：
                  <span className="font-mono text-ink ml-1">
                    {draftQuery.data?.sourceType === "native" ? "native (原生 Envoy 配置)" : "protocol (抽象协议)"}
                  </span>
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => navigate("/config/yaml")}>
                YAML 工作区
              </Button>
            </CardHeader>
            <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                {
                  label: "路由 Routes",
                  count: countsByKind.Route,
                  runtime: status?.counts?.routes,
                  to: "/config/routes",
                  icon: <Route className="h-4 w-4 text-primary" />,
                },
                {
                  label: "入口 Listeners",
                  count: countsByKind.Listener,
                  runtime: status?.counts?.listeners,
                  to: "/config/listeners",
                  icon: <Radio className="h-4 w-4 text-primary" />,
                },
                {
                  label: "后端 Upstreams",
                  count: countsByKind.Upstream,
                  runtime: status?.counts?.clusters,
                  to: "/config/upstreams",
                  icon: <Network className="h-4 w-4 text-primary" />,
                },
                {
                  label: "策略 Policies",
                  count: countsByKind.Policy,
                  runtime: undefined,
                  to: "/config/policies",
                  icon: <Shield className="h-4 w-4 text-primary" />,
                },
              ].map((item) => (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => navigate(item.to)}
                  className="text-left p-4 rounded-[8px] border border-line hover:border-primary/50 hover:bg-primary-soft/40 transition-colors cursor-pointer group"
                >
                  <div className="flex items-center justify-between">
                    {item.icon}
                    <ArrowRight className="h-3.5 w-3.5 text-muted group-hover:text-primary transition-colors" />
                  </div>
                  <div className="mt-3 text-2xl font-semibold tabular-nums text-ink">{item.count}</div>
                  <div className="text-xs font-medium text-ink mt-0.5">{item.label}</div>
                  {item.runtime !== undefined && (
                    <div className="text-[11px] font-mono text-muted mt-1">生效 {item.runtime}</div>
                  )}
                </button>
              ))}
            </CardContent>
          </Card>

          <Card raised>
            <CardHeader>
              <div>
                <h2 className="text-base font-semibold text-ink">数据面实例信息</h2>
                <p className="text-xs text-muted mt-0.5">来自 Envoy Admin 只读采集</p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => navigate("/runtime")}>
                <span>运行状态详情</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                <div>
                  <dt className="text-xs text-muted">Envoy 版本</dt>
                  <dd className="font-mono text-ink font-medium mt-1 truncate" title={status?.envoy?.version}>
                    {status?.envoy?.version || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">进程状态</dt>
                  <dd className="font-mono text-ink font-medium mt-1">{status?.envoy?.state || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">运行时长</dt>
                  <dd className="font-mono text-ink font-medium mt-1 tabular-nums">
                    {formatNanosecondsDuration(status?.envoy?.uptime)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">节点标识</dt>
                  <dd className="font-mono text-ink font-medium mt-1 truncate">{status?.nodeId || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">热重启代次 (Epoch)</dt>
                  <dd className="font-mono text-ink font-medium mt-1 tabular-nums">
                    {status?.envoy?.hot_restart_epoch ?? 0}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">托管证书</dt>
                  <dd className="font-mono text-ink font-medium mt-1 tabular-nums flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-muted" />
                    <span>{certsQuery.data?.total ?? 0} 张</span>
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </div>

        {/* Right: Publication & Version Convergence */}
        <div className="lg:col-span-5 space-y-6">
          <Card raised>
            <CardHeader>
              <div>
                <h2 className="text-base font-semibold text-ink">发布与生效闭环</h2>
                <p className="text-xs text-muted mt-0.5">
                  下发模式：<span className="font-mono uppercase">{configStatus?.delivery?.mode ?? "xds"}</span>
                </p>
              </div>
              <Badge tone={isSynced ? "healthy" : configStatus?.published ? "warning" : "neutral"}>
                {isSynced ? "已收敛生效" : configStatus?.published ? "待确认" : "尚未发布"}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-[7px] bg-surface-subtle border border-line">
                  <div className="text-[11px] font-mono uppercase text-muted">最新发布版本</div>
                  <div className="mt-1.5 font-mono text-lg font-semibold text-ink">
                    {configStatus?.published ? `v${configStatus.published.id}` : "—"}
                  </div>
                  <div className="text-xs text-muted truncate mt-0.5">
                    {configStatus?.published?.message || "暂无发布记录"}
                  </div>
                </div>
                <div className="p-3.5 rounded-[7px] bg-surface-subtle border border-line">
                  <div className="text-[11px] font-mono uppercase text-muted">数据面确认版本</div>
                  <div className="mt-1.5 font-mono text-lg font-semibold text-ink">
                    {configStatus?.effective ? `v${configStatus.effective.id}` : "—"}
                  </div>
                  <div className="text-xs font-mono text-muted truncate mt-0.5">
                    IR {shortHash(configStatus?.effective?.irVersion, 10)}
                  </div>
                </div>
              </div>

              <div className="text-xs border-t border-line pt-3.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted">下发引擎状态</span>
                  <span className="font-mono text-ink">{configStatus?.delivery?.state ?? "idle"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">版本观测状态</span>
                  <span className="font-mono text-ink">{status?.version?.status ?? "IDLE"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">期望 / 观测 IR</span>
                  <span className="font-mono text-ink">
                    {shortHash(status?.version?.expected, 8)} / {shortHash(status?.version?.observed, 8)}
                  </span>
                </div>
              </div>

              {configStatus?.delivery?.lastError && (
                <div className="p-3 rounded-[6px] bg-danger-soft border border-danger/25 text-xs text-danger flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="break-all">{String(configStatus.delivery.lastError)}</span>
                </div>
              )}

              <div className="pt-1 flex items-center gap-2">
                <Button variant="primary" className="flex-1" onClick={() => navigate("/releases")}>
                  <Rocket className="h-4 w-4" />
                  <span>打开发布中心</span>
                </Button>
                <Button variant="secondary" onClick={() => navigate("/stats")}>
                  流量统计
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

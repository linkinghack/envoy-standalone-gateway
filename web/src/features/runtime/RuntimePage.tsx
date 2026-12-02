import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ExternalLink, RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "@/api/client";
import { queryKeys } from "@/api/queries";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  Drawer,
  EmptyState,
  PageHeader,
  PageLoading,
  Tabs,
} from "@/components/ui/primitives";
import { daysUntil, formatDateTime, formatRelativeTime } from "@/lib/format";

export function RuntimePage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"listeners" | "clusters" | "routes" | "certs">("listeners");
  const [inspectTitle, setInspectTitle] = useState<string | null>(null);
  const [inspectPayload, setInspectPayload] = useState<unknown>(null);

  const listenersQuery = useQuery({
    queryKey: queryKeys.statusListeners,
    queryFn: api.listStatusListeners,
    refetchInterval: 15000,
  });
  const clustersQuery = useQuery({
    queryKey: queryKeys.statusClusters,
    queryFn: api.listStatusClusters,
    refetchInterval: 15000,
  });
  const routesQuery = useQuery({
    queryKey: queryKeys.statusRoutes,
    queryFn: api.listStatusRoutes,
    refetchInterval: 15000,
  });
  const certsQuery = useQuery({
    queryKey: queryKeys.statusCerts,
    queryFn: api.listStatusCerts,
    refetchInterval: 30000,
  });

  const listeners = listenersQuery.data?.items ?? [];
  const clusters = clustersQuery.data?.items ?? [];
  const routes = routesQuery.data?.items ?? [];
  const certs = certsQuery.data?.items ?? [];

  const isStale =
    listenersQuery.data?.stale ||
    clustersQuery.data?.stale ||
    routesQuery.data?.stale ||
    certsQuery.data?.stale;
  const collectedAt =
    listenersQuery.data?.collectedAt ||
    clustersQuery.data?.collectedAt ||
    routesQuery.data?.collectedAt;

  const refreshAll = () => {
    void listenersQuery.refetch();
    void clustersQuery.refetch();
    void routesQuery.refetch();
    void certsQuery.refetch();
  };

  const openOwner = (kind: string, name: string) => {
    const map: Record<string, string> = {
      Listener: "/config/listeners",
      Route: "/config/routes",
      Upstream: "/config/upstreams",
    };
    navigate(`${map[kind] ?? "/config/yaml"}?edit=${encodeURIComponent(name)}`);
  };

  const inspect = (title: string, data: unknown) => {
    setInspectTitle(title);
    setInspectPayload(data);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="运行状态（Envoy 真实生效）"
        description="从 Envoy Admin API 只读采集并归一化的实际生效资源，排障时用于与配置草稿逐项核对。"
        meta={
          collectedAt && (
            <Badge tone={isStale ? "warning" : "healthy"} mono>
              {isStale ? "陈旧快照" : "实时"} · 采集于 {formatRelativeTime(collectedAt)}
            </Badge>
          )
        }
        actions={
          <Button variant="secondary" onClick={refreshAll}>
            <RefreshCw className="h-4 w-4" />
            <span>刷新状态</span>
          </Button>
        }
      />

      {isStale && (
        <AlertBanner tone="warning" title="数据面采集当前处于陈旧状态">
          展示的是最后一次成功拉取的 Envoy 快照，可排查 Envoy 进程或 Admin 套接字连通性。
        </AlertBanner>
      )}

      <Tabs
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: "listeners", label: "Listeners", count: listeners.length },
          { id: "clusters", label: "Clusters 与 Endpoints", count: clusters.length },
          { id: "routes", label: "Routes", count: routes.length },
          { id: "certs", label: "数据面证书", count: certs.length },
        ]}
      />

      {/* Listeners */}
      {activeTab === "listeners" && (
        <Card raised>
          {listenersQuery.isLoading ? (
            <PageLoading />
          ) : listeners.length === 0 ? (
            <EmptyState title="当前 Envoy 中无生效 Listener" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">Envoy Listener 名称</th>
                    <th className="py-3 px-4">绑定地址</th>
                    <th className="py-3 px-4">归属协议对象</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {listeners.map((item) => (
                    <tr key={item.name} className="hover:bg-primary-soft/25">
                      <td className="py-3.5 px-4 font-mono font-medium text-ink">{item.name}</td>
                      <td className="py-3.5 px-4 font-mono text-ink tabular-nums">{item.address || "—"}</td>
                      <td className="py-3.5 px-4">
                        {item.owner ? (
                          <button
                            type="button"
                            onClick={() => openOwner(item.owner!.kind, item.owner!.name)}
                            className="inline-flex items-center gap-1 text-xs font-mono text-primary hover:underline cursor-pointer"
                          >
                            <span>
                              {item.owner.kind}/{item.owner.name}
                            </span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        ) : (
                          <Badge tone="neutral">未归属（原生资源）</Badge>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <Button size="sm" variant="ghost" onClick={() => inspect(`Listener: ${item.name}`, item)}>
                          查看 JSON
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Clusters & Endpoints */}
      {activeTab === "clusters" && (
        <div className="space-y-4">
          {clustersQuery.isLoading ? (
            <PageLoading />
          ) : clusters.length === 0 ? (
            <Card>
              <EmptyState title="当前 Envoy 中无生效 Cluster" />
            </Card>
          ) : (
            clusters.map((cluster) => {
              const eps = cluster.endpoints ?? [];
              const healthyCount = eps.filter((ep) => ep.health.toUpperCase() === "HEALTHY").length;
              return (
                <Card key={cluster.name} raised>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="font-mono font-semibold text-ink">{cluster.name}</span>
                        <Badge
                          tone={
                            eps.length === 0
                              ? "neutral"
                              : healthyCount === eps.length
                                ? "healthy"
                                : healthyCount > 0
                                  ? "warning"
                                  : "danger"
                          }
                          mono
                        >
                          {healthyCount}/{eps.length} HEALTHY
                        </Badge>
                        {cluster.owner ? (
                          <button
                            type="button"
                            onClick={() => openOwner(cluster.owner!.kind, cluster.owner!.name)}
                            className="inline-flex items-center gap-1 text-xs font-mono text-primary hover:underline cursor-pointer"
                          >
                            <span>
                              {cluster.owner.kind}/{cluster.owner.name}
                            </span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        ) : (
                          <Badge tone="neutral">未归属</Badge>
                        )}
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => inspect(`Cluster: ${cluster.name}`, cluster)}>
                        查看 JSON
                      </Button>
                    </div>

                    {eps.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {eps.map((ep, idx) => (
                          <div
                            key={`${ep.address}:${ep.port}-${idx}`}
                            className="p-3 rounded-[7px] border border-line bg-surface-subtle flex items-start justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-ink">
                                {ep.address}:{ep.port}
                              </div>
                              <div className="text-muted font-mono mt-0.5">
                                weight={ep.weight ?? 1}
                              </div>
                              {ep.fail_flags && ep.fail_flags.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {ep.fail_flags.map((flag) => (
                                    <span
                                      key={flag}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-danger-soft text-danger font-mono text-[10px]"
                                    >
                                      <ShieldAlert className="h-3 w-3" />
                                      {flag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            <Badge
                              tone={
                                ep.health.toUpperCase() === "HEALTHY"
                                  ? "healthy"
                                  : ep.health.toUpperCase() === "DRAINING"
                                    ? "warning"
                                    : "danger"
                              }
                              mono
                            >
                              {ep.health}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* Routes */}
      {activeTab === "routes" && (
        <div className="space-y-4">
          {routesQuery.isLoading ? (
            <PageLoading />
          ) : routes.length === 0 ? (
            <Card>
              <EmptyState title="当前 Envoy 中无生效 RouteConfiguration" />
            </Card>
          ) : (
            routes.map((rc) => (
              <Card key={rc.name} raised>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-ink">{rc.name}</span>
                      {rc.owner && (
                        <Badge tone="neutral" mono>
                          {rc.owner.kind}/{rc.owner.name}
                        </Badge>
                      )}
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => inspect(`RouteConfig: ${rc.name}`, rc)}>
                      查看 JSON
                    </Button>
                  </div>
                  <div className="divide-y divide-line border border-line rounded-[7px]">
                    {(rc.virtual_hosts ?? []).map((vh) => (
                      <div key={vh.name} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="space-y-1 min-w-0">
                          <div className="font-mono font-medium text-ink">{vh.name}</div>
                          <div className="flex flex-wrap gap-1">
                            {(vh.domains ?? []).map((d) => (
                              <Badge key={d} tone="primary" mono>
                                {d}
                              </Badge>
                            ))}
                          </div>
                        </div>
                        {vh.owner && (
                          <button
                            type="button"
                            onClick={() => openOwner(vh.owner!.kind, vh.owner!.name)}
                            className="inline-flex items-center gap-1 font-mono text-primary hover:underline cursor-pointer shrink-0"
                          >
                            <span>{vh.owner.name}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Certs */}
      {activeTab === "certs" && (
        <Card raised>
          {certsQuery.isLoading ? (
            <PageLoading />
          ) : certs.length === 0 ? (
            <EmptyState title="当前数据面未加载 TLS 证书" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">证书标识</th>
                    <th className="py-3 px-4">SAN / Subject</th>
                    <th className="py-3 px-4">过期时间与剩余天数</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {certs.map((cert) => {
                    const left = cert.days_left ?? daysUntil(cert.not_after) ?? 0;
                    const tone = left < 7 ? "danger" : left < 30 ? "warning" : "healthy";
                    return (
                      <tr key={cert.name} className="hover:bg-primary-soft/25">
                        <td className="py-3.5 px-4 font-mono font-medium text-ink">{cert.name}</td>
                        <td className="py-3.5 px-4 text-xs">
                          <div className="flex flex-wrap gap-1">
                            {(cert.sans ?? []).map((s) => (
                              <Badge key={s} tone="neutral" mono>{s}</Badge>
                            ))}
                          </div>
                          {cert.subject && <div className="text-muted mt-1 font-mono">{cert.subject}</div>}
                        </td>
                        <td className="py-3.5 px-4 text-xs tabular-nums">
                          <Badge tone={tone} mono>剩余 {left} 天</Badge>
                          <div className="text-muted mt-1">{formatDateTime(cert.not_after)}</div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <Button size="sm" variant="ghost" onClick={() => inspect(`Cert: ${cert.name}`, cert)}>
                            查看 JSON
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Drawer
        open={inspectTitle !== null}
        onClose={() => setInspectTitle(null)}
        title={inspectTitle ?? "详情"}
        subtitle="归一化运行状态 JSON"
        widthClass="max-w-xl"
      >
        <pre className="p-4 rounded-[8px] bg-rail text-slate-200 font-mono text-xs overflow-x-auto leading-5">
          {JSON.stringify(inspectPayload, null, 2)}
        </pre>
      </Drawer>
    </div>
  );
}

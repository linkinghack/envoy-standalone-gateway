import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ExternalLink, GitBranch, RefreshCw, Search } from "lucide-react";
import { useStatusTopology } from "@/api/queries";
import type { TopologyEdge, TopologyNode } from "@/api/types";
import { TopologyCanvas } from "@/components/topology/TopologyCanvas";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Input,
  PageHeader,
  PageLoading,
} from "@/components/ui/primitives";
import { formatRelativeTime } from "@/lib/format";

const PROTOCOLS = ["ALL", "HTTP", "HTTPS", "TCP", "TLS", "UDP"] as const;

export function TopologyPage() {
  const navigate = useNavigate();
  const topologyQuery = useStatusTopology();

  const [search, setSearch] = useState("");
  const [protocolFilter, setProtocolFilter] = useState<(typeof PROTOCOLS)[number]>("ALL");
  const [selectedNode, setSelectedNode] = useState<TopologyNode | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<TopologyEdge | null>(null);

  const data = topologyQuery.data;

  const filteredGraph = useMemo(() => {
    const nodes = data?.nodes ?? [];
    const edges = data?.edges ?? [];
    if (protocolFilter === "ALL") {
      return { nodes, edges };
    }
    const matchingListeners = new Set(
      nodes
        .filter((n) => n.kind === "listener" && n.protocol === protocolFilter)
        .map((n) => n.id),
    );
    const reachable = new Set<string>(matchingListeners);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const edge of edges) {
        if (reachable.has(edge.source) && !reachable.has(edge.target)) {
          reachable.add(edge.target);
          expanded = true;
        }
      }
    }
    return {
      nodes: nodes.filter((n) => reachable.has(n.id)),
      edges: edges.filter((e) => reachable.has(e.source) && reachable.has(e.target)),
    };
  }, [data, protocolFilter]);

  const highlightedIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const matched = new Set<string>();
    for (const node of filteredGraph.nodes) {
      if (
        node.name.toLowerCase().includes(q) ||
        (node.summary ?? "").toLowerCase().includes(q) ||
        (node.owner?.name ?? "").toLowerCase().includes(q)
      ) {
        matched.add(node.id);
      }
    }
    return matched;
  }, [filteredGraph.nodes, search]);

  const jumpToOwner = (kind: string, name: string) => {
    const map: Record<string, string> = {
      Listener: "/config/listeners",
      Route: "/config/routes",
      Upstream: "/config/upstreams",
      Policy: "/config/policies",
      Gateway: "/config/gateway",
      EnvoyResources: "/config/yaml",
    };
    navigate(`${map[kind] ?? "/config/yaml"}?edit=${encodeURIComponent(name)}`);
  };

  if (topologyQuery.isLoading) {
    return <PageLoading label="正在从 Envoy 获取实时流量拓扑..." />;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="实时生效流量拓扑"
        description="基于单次 Envoy Admin 快照构建的真实生效流量链路（Listener → Route → Cluster → Endpoint），拖拽画布可平移，点击节点或连线查看明细。"
        meta={
          data && (
            <Badge tone={data.stale ? "warning" : data.ready ? "healthy" : "danger"} mono>
              {data.stale ? "陈旧快照" : "实时快照"} · {formatRelativeTime(data.collectedAt)}
            </Badge>
          )
        }
        actions={
          <Button
            variant="secondary"
            loading={topologyQuery.isFetching}
            onClick={() => void topologyQuery.refetch()}
          >
            <RefreshCw className="h-4 w-4" />
            <span>刷新拓扑</span>
          </Button>
        }
      />

      {data?.warnings && data.warnings.length > 0 && (
        <AlertBanner tone="warning" title={`拓扑解析发现 ${data.warnings.length} 条告警`}>
          <ul className="list-disc pl-4 space-y-0.5 text-xs">
            {data.warnings.map((w, idx) => (
              <li key={idx}>
                {w.resourcePath && <span className="font-mono mr-1.5">[{w.resourcePath}]</span>}
                {w.message}
              </li>
            ))}
          </ul>
        </AlertBanner>
      )}

      {/* Filter strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative max-w-sm w-full">
          <Search className="h-4 w-4 text-muted absolute left-3 top-3" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索 Listener、Route、Cluster 名称..."
            className="pl-9"
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {PROTOCOLS.map((proto) => (
            <Button
              key={proto}
              size="sm"
              variant={protocolFilter === proto ? "primary" : "secondary"}
              onClick={() => setProtocolFilter(proto)}
            >
              {proto === "ALL" ? "全部协议" : proto}
            </Button>
          ))}
        </div>
      </div>

      {filteredGraph.nodes.length === 0 ? (
        <Card>
          <EmptyState
            icon={<GitBranch className="h-5 w-5" />}
            title="当前暂无可展示的生效流量拓扑"
            description="请先在配置工作台创建 Listener / Route / Upstream 并发布至 Envoy，生效后此处将自动呈现真实流量链路。"
            action={
              <Button variant="primary" onClick={() => navigate("/config/routes")}>
                前往配置路由
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className={selectedNode || selectedEdge ? "xl:col-span-8" : "xl:col-span-12"}>
            <TopologyCanvas
              nodes={filteredGraph.nodes}
              edges={filteredGraph.edges}
              selectedId={selectedNode?.id ?? selectedEdge?.id ?? null}
              highlightedIds={highlightedIds}
              onSelectNode={(node) => {
                setSelectedNode(node);
                setSelectedEdge(null);
              }}
              onSelectEdge={(edge) => {
                setSelectedEdge(edge);
                setSelectedNode(null);
              }}
            />
          </div>

          {(selectedNode || selectedEdge) && (
            <Card raised className="xl:col-span-4">
              <CardHeader>
                <div className="min-w-0">
                  <div className="text-[11px] font-mono uppercase text-muted">
                    {selectedNode ? `节点 · ${selectedNode.kind}` : `连线 · ${selectedEdge?.kind}`}
                  </div>
                  <h2 className="text-base font-semibold text-ink truncate mt-0.5">
                    {selectedNode ? selectedNode.name : selectedEdge?.match?.summary || selectedEdge?.id}
                  </h2>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSelectedNode(null);
                    setSelectedEdge(null);
                  }}
                >
                  关闭
                </Button>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {selectedNode && (
                  <>
                    <div className="flex items-center gap-2 flex-wrap">
                      {selectedNode.protocol && <Badge tone="primary" mono>{selectedNode.protocol}</Badge>}
                      {selectedNode.health && (
                        <Badge
                          tone={
                            selectedNode.health.toUpperCase().includes("UNHEALTHY")
                              ? "danger"
                              : selectedNode.health.toUpperCase().includes("HEALTHY")
                                ? "healthy"
                                : "neutral"
                          }
                          mono
                        >
                          {selectedNode.health}
                        </Badge>
                      )}
                    </div>

                    {selectedNode.summary && (
                      <div>
                        <div className="text-xs text-muted">摘要</div>
                        <div className="font-mono text-xs text-ink mt-1 break-all">{selectedNode.summary}</div>
                      </div>
                    )}

                    {selectedNode.owner && (
                      <div className="p-3 rounded-[7px] bg-surface-subtle border border-line flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-mono text-muted">归属协议对象</div>
                          <div className="font-mono text-xs font-medium text-ink mt-0.5">
                            {selectedNode.owner.kind} / {selectedNode.owner.name}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            selectedNode.owner && jumpToOwner(selectedNode.owner.kind, selectedNode.owner.name)
                          }
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>编辑</span>
                        </Button>
                      </div>
                    )}

                    {selectedNode.endpoints && selectedNode.endpoints.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-ink mb-2">
                          后端端点 ({selectedNode.endpoints.length})
                        </div>
                        <div className="space-y-1.5 max-h-56 overflow-y-auto">
                          {selectedNode.endpoints.map((ep, idx) => (
                            <div
                              key={`${ep.address}:${ep.port}-${idx}`}
                              className="p-2.5 rounded-[6px] border border-line bg-surface-subtle flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-ink">
                                  {ep.address}:{ep.port}
                                </div>
                                {ep.fail_flags && ep.fail_flags.length > 0 && (
                                  <div className="text-[11px] text-danger font-mono mt-0.5">
                                    {ep.fail_flags.join(", ")}
                                  </div>
                                )}
                              </div>
                              <Badge
                                tone={ep.health.toUpperCase() === "HEALTHY" ? "healthy" : "danger"}
                                mono
                              >
                                {ep.health}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedNode.metricRefs && selectedNode.metricRefs.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-ink mb-1.5">关联监控指标维度</div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedNode.metricRefs.map((ref, idx) => (
                            <Badge key={idx} tone="neutral" mono>
                              {ref.dimension}:{ref.name}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {selectedEdge && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 gap-2 font-mono">
                      <div className="p-2.5 rounded bg-surface-subtle border border-line">
                        <div className="text-muted">来源</div>
                        <div className="text-ink mt-0.5 break-all">{selectedEdge.source}</div>
                      </div>
                      <div className="p-2.5 rounded bg-surface-subtle border border-line">
                        <div className="text-muted">目标</div>
                        <div className="text-ink mt-0.5 break-all">{selectedEdge.target}</div>
                      </div>
                    </div>

                    {selectedEdge.weight !== undefined && (
                      <div className="flex justify-between">
                        <span className="text-muted">流量权重</span>
                        <span className="font-mono font-semibold text-ink">{selectedEdge.weight}</span>
                      </div>
                    )}

                    {selectedEdge.match && (
                      <div className="space-y-2 border-t border-line pt-3">
                        <div className="font-medium text-ink">路由匹配条件</div>
                        {selectedEdge.match.hostnames?.length ? (
                          <div>
                            <span className="text-muted">Hostnames: </span>
                            <span className="font-mono">{selectedEdge.match.hostnames.join(", ")}</span>
                          </div>
                        ) : null}
                        {selectedEdge.match.path && (
                          <div>
                            <span className="text-muted">Path ({selectedEdge.match.pathType ?? "prefix"}): </span>
                            <span className="font-mono">{selectedEdge.match.path}</span>
                          </div>
                        )}
                        {selectedEdge.match.methods?.length ? (
                          <div>
                            <span className="text-muted">Methods: </span>
                            <span className="font-mono">{selectedEdge.match.methods.join(", ")}</span>
                          </div>
                        ) : null}
                        {selectedEdge.match.sni?.length ? (
                          <div>
                            <span className="text-muted">SNI: </span>
                            <span className="font-mono">{selectedEdge.match.sni.join(", ")}</span>
                          </div>
                        ) : null}
                        {selectedEdge.match.headers?.length ? (
                          <div>
                            <span className="text-muted">Headers: </span>
                            <span className="font-mono">{selectedEdge.match.headers.join(", ")}</span>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { Plus, Route as RouteIcon, Search, Sparkles } from "lucide-react";
import { useConfigDraft, useConfigObjects } from "@/api/queries";
import type { ConfigObject } from "@/api/types";
import type { ShellOutletContext } from "@/components/layout/AppShell";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  PageLoading,
} from "@/components/ui/primitives";
import { ConfigObjectDrawer } from "./ConfigObjectDrawer";
import { RouteForm } from "./forms/RouteForm";

function summarizeRoute(obj: ConfigObject): {
  listeners: string[];
  hostnames: string[];
  mode: "HTTP" | "L4";
  summary: string;
  targets: string[];
} {
  const spec = (obj.spec ?? {}) as Record<string, unknown>;
  const listeners = Array.isArray(spec.listeners) ? (spec.listeners as string[]) : [];
  const hostnames = Array.isArray(spec.hostnames) ? (spec.hostnames as string[]) : [];
  const forward = spec.forward as { upstream?: string; sniHosts?: string[] } | undefined;
  if (forward) {
    return {
      listeners,
      hostnames: forward.sniHosts ?? [],
      mode: "L4",
      summary: forward.sniHosts?.length ? `SNI: ${forward.sniHosts.join(", ")}` : "L4 透明转发",
      targets: forward.upstream ? [forward.upstream] : [],
    };
  }
  const rules = Array.isArray(spec.rules) ? (spec.rules as Array<Record<string, unknown>>) : [];
  const targets = new Set<string>();
  for (const r of rules) {
    if (Array.isArray(r.backends)) {
      for (const b of r.backends as Array<{ upstream?: string }>) {
        if (b.upstream) targets.add(b.upstream);
      }
    } else if (r.redirect) {
      targets.add("redirect");
    } else if (r.directResponse) {
      targets.add("directResponse");
    }
  }
  return {
    listeners,
    hostnames,
    mode: "HTTP",
    summary: `${rules.length} 条规则`,
    targets: [...targets],
  };
}

export function RoutesPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { openQuickProxyWizard } = useOutletContext<ShellOutletContext>();

  const draftQuery = useConfigDraft();
  const isNative = draftQuery.data?.sourceType === "native";
  const routesQuery = useConfigObjects("Route", !isNative);

  const [search, setSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ConfigObject | null>(null);

  const items = routesQuery.data?.items ?? [];

  useEffect(() => {
    const editName = searchParams.get("edit");
    if (editName && items.length > 0) {
      const found = items.find((item) => item.metadata.name === editName);
      if (found) {
        setEditing(found);
        setDrawerOpen(true);
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, items, setSearchParams]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((obj) => {
      const info = summarizeRoute(obj);
      return (
        obj.metadata.name.toLowerCase().includes(q) ||
        info.hostnames.some((h) => h.toLowerCase().includes(q)) ||
        info.targets.some((t) => t.toLowerCase().includes(q)) ||
        info.listeners.some((l) => l.toLowerCase().includes(q))
      );
    });
  }, [items, search]);

  if (draftQuery.isLoading) return <PageLoading />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="路由规则 (Routes)"
        description="按域名与自上而下的路径规则，将入口流量转发至后端 Upstream、重定向或直接响应。"
        meta={<Badge tone="neutral" mono>{items.length} 条路由</Badge>}
        actions={
          !isNative && (
            <>
              <Button variant="secondary" onClick={openQuickProxyWizard}>
                <Sparkles className="h-4 w-4" />
                <span>快速反代向导</span>
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setDrawerOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                <span>新建 Route</span>
              </Button>
            </>
          )
        }
      />

      {isNative ? (
        <AlertBanner
          tone="warning"
          title="当前草稿处于原生 Envoy Static 模式 (sourceType=native)"
          action={
            <Button size="sm" variant="primary" onClick={() => navigate("/config/yaml")}>
              前往 YAML 专家工作区
            </Button>
          }
        >
          原生模式下不解析抽象协议对象。如需使用可视化 Route 表单，请在 YAML 工作区切换回抽象协议模式。
        </AlertBanner>
      ) : (
        <>
          <div className="relative max-w-md">
            <Search className="h-4 w-4 text-muted absolute left-3 top-3" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="按名称、域名、Listener 或目标 Upstream 搜索..."
              className="pl-9"
            />
          </div>

          <Card raised>
            {routesQuery.isLoading ? (
              <PageLoading label="正在读取路由列表..." />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<RouteIcon className="h-5 w-5" />}
                title={items.length === 0 ? "尚未配置任何路由" : "未找到匹配的路由"}
                description="可使用 30 秒快速反代向导一次生成完整入口与后端，或手动新建 Route。"
                action={
                  items.length === 0 && (
                    <>
                      <Button variant="primary" onClick={openQuickProxyWizard}>
                        <Sparkles className="h-4 w-4" />
                        <span>快速创建反向代理</span>
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setEditing(null);
                          setDrawerOpen(true);
                        }}
                      >
                        新建 Route
                      </Button>
                    </>
                  )
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                      <th className="py-3 px-4">名称</th>
                      <th className="py-3 px-4">类型 / 域名</th>
                      <th className="py-3 px-4">挂接入口</th>
                      <th className="py-3 px-4">规则与目标</th>
                      <th className="py-3 px-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-sm">
                    {filtered.map((obj) => {
                      const info = summarizeRoute(obj);
                      return (
                        <tr
                          key={obj.metadata.name}
                          className="hover:bg-primary-soft/30 transition-colors"
                        >
                          <td className="py-3.5 px-4 font-mono font-medium text-ink">
                            {obj.metadata.name}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge tone={info.mode === "L4" ? "warning" : "primary"} mono>
                                {info.mode}
                              </Badge>
                              <span className="font-mono text-xs text-ink">
                                {info.hostnames.length > 0 ? info.hostnames.join(", ") : "* (全部域名)"}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap gap-1">
                              {info.listeners.map((l) => (
                                <Badge key={l} tone="neutral" mono>
                                  {l}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-muted">
                            <span className="mr-2">{info.summary}</span>
                            {info.targets.length > 0 && (
                              <span className="font-mono text-ink">→ {info.targets.join(", ")}</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setEditing(obj);
                                setDrawerOpen(true);
                              }}
                            >
                              编辑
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
        </>
      )}

      <ConfigObjectDrawer
        open={drawerOpen}
        kind="Route"
        initialObject={editing}
        onClose={() => setDrawerOpen(false)}
        renderForm={(props) => <RouteForm {...props} />}
      />
    </div>
  );
}

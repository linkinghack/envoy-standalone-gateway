import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Network, Plus } from "lucide-react";
import { useConfigDraft, useConfigObjects } from "@/api/queries";
import type { ConfigObject } from "@/api/types";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  PageLoading,
} from "@/components/ui/primitives";
import { ConfigObjectDrawer } from "./ConfigObjectDrawer";
import { UpstreamForm } from "./forms/UpstreamForm";

function summarizeUpstream(obj: ConfigObject) {
  const spec = (obj.spec ?? {}) as Record<string, unknown>;
  const lb = (spec.loadBalancer as { policy?: string } | undefined)?.policy ?? "roundRobin";
  const hasHc = Boolean(spec.healthCheck);
  const hasTls = Boolean((spec.tls as { enabled?: boolean } | undefined)?.enabled);

  if (Array.isArray(spec.endpoints)) {
    const eps = spec.endpoints as Array<{ address: string; port: number }>;
    return {
      sourceType: "静态端点",
      summary: eps.map((e) => `${e.address}:${e.port}`).join(", "),
      lb,
      hasHc,
      hasTls,
    };
  }
  if (spec.dns) {
    const dns = spec.dns as { hostname: string; port: number; resolution?: string };
    return {
      sourceType: `DNS (${dns.resolution ?? "logical"})`,
      summary: `${dns.hostname}:${dns.port}`,
      lb,
      hasHc,
      hasTls,
    };
  }
  if (spec.kubernetesService) {
    const k8s = spec.kubernetesService as { namespace: string; name: string; port: number };
    return {
      sourceType: "K8s Service",
      summary: `${k8s.namespace}/${k8s.name}:${k8s.port}`,
      lb,
      hasHc,
      hasTls,
    };
  }
  return { sourceType: "未配置", summary: "—", lb, hasHc, hasTls };
}

export function UpstreamsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const draftQuery = useConfigDraft();
  const isNative = draftQuery.data?.sourceType === "native";
  const upstreamsQuery = useConfigObjects("Upstream", !isNative);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ConfigObject | null>(null);

  const items = upstreamsQuery.data?.items ?? [];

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

  if (draftQuery.isLoading) return <PageLoading />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="后端服务 (Upstreams)"
        description="管理后端端点来源（静态 IP、DNS 域名、Kubernetes Service 发现）、负载均衡、主动健康检查与上游 TLS。"
        meta={<Badge tone="neutral" mono>{items.length} 个后端</Badge>}
        actions={
          !isNative && (
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null);
                setDrawerOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              <span>新建 Upstream</span>
            </Button>
          )
        }
      />

      {isNative ? (
        <AlertBanner
          tone="warning"
          title="当前草稿处于原生 Envoy Static 模式"
          action={
            <Button size="sm" variant="primary" onClick={() => navigate("/config/yaml")}>
              前往 YAML 工作区
            </Button>
          }
        />
      ) : (
        <Card raised>
          {upstreamsQuery.isLoading ? (
            <PageLoading label="正在加载 Upstream 列表..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Network className="h-5 w-5" />}
              title="尚未配置任何后端服务"
              description="添加您的第一个后端 Upstream（支持静态 IP、DNS 或 Kubernetes 集群 Service 发现）。"
              action={
                <Button
                  variant="primary"
                  onClick={() => {
                    setEditing(null);
                    setDrawerOpen(true);
                  }}
                >
                  新建 Upstream
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">名称</th>
                    <th className="py-3 px-4">来源类型</th>
                    <th className="py-3 px-4">目标地址</th>
                    <th className="py-3 px-4">负载均衡与特性</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {items.map((obj) => {
                    const info = summarizeUpstream(obj);
                    return (
                      <tr key={obj.metadata.name} className="hover:bg-primary-soft/30 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-medium text-ink">
                          {obj.metadata.name}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge tone="neutral">{info.sourceType}</Badge>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-ink max-w-md truncate" title={info.summary}>
                          {info.summary}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge tone="neutral" mono>{info.lb}</Badge>
                            {info.hasHc && <Badge tone="healthy">健康检查</Badge>}
                            {info.hasTls && <Badge tone="primary">TLS</Badge>}
                          </div>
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
      )}

      <ConfigObjectDrawer
        open={drawerOpen}
        kind="Upstream"
        initialObject={editing}
        onClose={() => setDrawerOpen(false)}
        renderForm={(props) => <UpstreamForm {...props} />}
      />
    </div>
  );
}

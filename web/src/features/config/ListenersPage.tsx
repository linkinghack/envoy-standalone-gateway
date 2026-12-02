import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Lock, Plus, Radio } from "lucide-react";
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
import { ListenerForm } from "./forms/ListenerForm";

export function ListenersPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const draftQuery = useConfigDraft();
  const isNative = draftQuery.data?.sourceType === "native";
  const listenersQuery = useConfigObjects("Listener", !isNative);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ConfigObject | null>(null);

  const items = listenersQuery.data?.items ?? [];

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
        title="入口监听器 (Listeners)"
        description="定义网关对外监听的 IP、端口、协议（HTTP / HTTPS / TCP / TLS / UDP）与 SNI 多证书 TLS 终止。"
        meta={<Badge tone="neutral" mono>{items.length} 个入口</Badge>}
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
              <span>新建 Listener</span>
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
          {listenersQuery.isLoading ? (
            <PageLoading label="正在加载 Listener 列表..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Radio className="h-5 w-5" />}
              title="尚未配置任何入口 Listener"
              description="先创建一个 HTTP 或 HTTPS 监听端口，再将路由规则挂接到此入口。"
              action={
                <Button
                  variant="primary"
                  onClick={() => {
                    setEditing(null);
                    setDrawerOpen(true);
                  }}
                >
                  新建 Listener
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">名称</th>
                    <th className="py-3 px-4">监听地址</th>
                    <th className="py-3 px-4">协议</th>
                    <th className="py-3 px-4">TLS / 特性</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {items.map((obj) => {
                    const spec = obj.spec as Record<string, unknown>;
                    const address = String(spec.address ?? "0.0.0.0");
                    const port = String(spec.port ?? "");
                    const protocol = String(spec.protocol ?? "HTTP");
                    const tls = spec.tls as { certificates?: unknown[]; clientCA?: string } | undefined;
                    const certCount = tls?.certificates?.length ?? 0;

                    return (
                      <tr key={obj.metadata.name} className="hover:bg-primary-soft/30 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-medium text-ink">
                          {obj.metadata.name}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-ink tabular-nums">
                          {address}:{port}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge tone={protocol === "HTTPS" ? "healthy" : "primary"} mono>
                            {protocol}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-muted">
                          {protocol === "HTTPS" ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Lock className="h-3.5 w-3.5 text-healthy" />
                              <span>{certCount} 张证书</span>
                              {tls?.clientCA && <Badge tone="primary" mono>mTLS</Badge>}
                            </span>
                          ) : (
                            <span>—</span>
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
      )}

      <ConfigObjectDrawer
        open={drawerOpen}
        kind="Listener"
        initialObject={editing}
        onClose={() => setDrawerOpen(false)}
        renderForm={(props) => <ListenerForm {...props} />}
      />
    </div>
  );
}

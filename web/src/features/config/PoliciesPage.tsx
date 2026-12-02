import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, Shield } from "lucide-react";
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
import { getPolicyType, POLICY_TYPE_LABELS } from "@/lib/yaml-sync";
import { ConfigObjectDrawer } from "./ConfigObjectDrawer";
import { PolicyForm } from "./forms/PolicyForm";

function describePolicy(obj: ConfigObject): string {
  const spec = (obj.spec ?? {}) as Record<string, unknown>;
  const type = getPolicyType(spec);
  if (type === "rateLimit") {
    const rl = spec.rateLimit as { requests?: number; unit?: string; key?: string };
    return `${rl.requests ?? 0} req/${rl.unit ?? "minute"} · key=${rl.key ?? "clientIP"}`;
  }
  if (type === "cors") {
    const cors = spec.cors as { allowOrigins?: string[] };
    return `Origins: ${(cors.allowOrigins ?? []).join(", ") || "未指定"}`;
  }
  if (type === "jwt") {
    const jwt = spec.jwt as { issuer?: string; optional?: boolean };
    return jwt.optional ? "optional: true（豁免强制校验）" : `Issuer: ${jwt.issuer ?? "—"}`;
  }
  if (type === "ipAccess") {
    const ip = spec.ipAccess as { allow?: string[]; deny?: string[] };
    return `allow ${ip.allow?.length ?? 0} 条 · deny ${ip.deny?.length ?? 0} 条`;
  }
  if (type === "extAuth") {
    const ext = spec.extAuth as { http?: { address?: string }; grpc?: { address?: string }; disabled?: boolean };
    if (ext.disabled) return "disabled: true（局部禁用）";
    return ext.grpc?.address ? `gRPC ${ext.grpc.address}` : `HTTP ${ext.http?.address ?? "—"}`;
  }
  if (type === "headerModifier") {
    const hm = spec.headerModifier as { request?: unknown; response?: unknown };
    return [hm.request ? "改写请求头" : "", hm.response ? "改写响应头" : ""].filter(Boolean).join(" + ") || "Header 改写";
  }
  return "已配置";
}

export function PoliciesPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const draftQuery = useConfigDraft();
  const isNative = draftQuery.data?.sourceType === "native";
  const policiesQuery = useConfigObjects("Policy", !isNative);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ConfigObject | null>(null);

  const items = policiesQuery.data?.items ?? [];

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
        title="可插拔策略 (Policies)"
        description="统一定义限流、CORS、JWT/外部鉴权、IP 访问控制与请求/响应头改写，可复用于 Gateway、Listener、Route 或单条规则。"
        meta={<Badge tone="neutral" mono>{items.length} 个策略</Badge>}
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
              <span>新建 Policy</span>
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
          {policiesQuery.isLoading ? (
            <PageLoading label="正在加载策略列表..." />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-5 w-5" />}
              title="尚未配置任何策略"
              description="创建可复用的限流、CORS、鉴权或安全响应头策略，并附加到任意入口或路由。"
              action={
                <Button
                  variant="primary"
                  onClick={() => {
                    setEditing(null);
                    setDrawerOpen(true);
                  }}
                >
                  新建 Policy
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">名称</th>
                    <th className="py-3 px-4">策略类型</th>
                    <th className="py-3 px-4">规则摘要</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {items.map((obj) => {
                    const type = getPolicyType(obj.spec as Record<string, unknown>);
                    return (
                      <tr key={obj.metadata.name} className="hover:bg-primary-soft/30 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-medium text-ink">
                          {obj.metadata.name}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge tone="primary">{POLICY_TYPE_LABELS[type] ?? type}</Badge>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-muted">
                          {describePolicy(obj)}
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
        kind="Policy"
        initialObject={editing}
        onClose={() => setDrawerOpen(false)}
        renderForm={(props) => <PolicyForm {...props} />}
      />
    </div>
  );
}

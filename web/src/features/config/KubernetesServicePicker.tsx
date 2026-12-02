import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cloud, Download, RefreshCw, Search, Server } from "lucide-react";
import { api } from "@/api/client";
import { queryKeys, useDiscoveryEnvironment } from "@/api/queries";
import { AlertBanner, Badge, Button, Input, Select } from "@/components/ui/primitives";

interface EndpointInput {
  address: string;
  port: number;
  weight?: number;
}

export function KubernetesServicePicker({
  onFillStaticEndpoints,
  onSelectServiceRef,
}: {
  onFillStaticEndpoints: (endpoints: EndpointInput[]) => void;
  onSelectServiceRef: (ref: { namespace: string; name: string; port: number }) => void;
}) {
  const envQuery = useDiscoveryEnvironment();
  const env = envQuery.data;

  const [namespace, setNamespace] = useState("");
  const [search, setSearch] = useState("");
  const [selectedService, setSelectedService] = useState<{ namespace: string; name: string } | null>(null);
  const [selectedPort, setSelectedPort] = useState<number | null>(null);

  const isActive = env?.state === "active";

  const servicesQuery = useQuery({
    queryKey: queryKeys.k8sServices(namespace, search),
    queryFn: () =>
      api.listKubernetesServices({
        namespace: namespace || undefined,
        q: search.trim() || undefined,
        limit: 50,
      }),
    enabled: isActive,
  });

  const detailQuery = useQuery({
    queryKey: queryKeys.k8sServiceDetail(selectedService?.namespace ?? "", selectedService?.name ?? ""),
    queryFn: () => api.getKubernetesService(selectedService!.namespace, selectedService!.name),
    enabled: isActive && selectedService !== null,
  });

  if (!env || env.state === "disabled") {
    return null;
  }

  if (env.state === "degraded") {
    return (
      <AlertBanner tone="warning" title="Kubernetes 服务发现当前处于降级状态">
        {env.message || `原因：${env.reasonCode ?? "UNKNOWN"}`}。仍可手动填写静态端点或 DNS 地址。
      </AlertBanner>
    );
  }

  const detail = detailQuery.data;
  const activeSnapshot =
    detail?.snapshots.find((s) => s.port.port === selectedPort) ?? detail?.snapshots[0];

  return (
    <div className="border border-primary/25 bg-primary-soft/35 rounded-[8px] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold text-ink">Kubernetes Service 发现</span>
          <Badge tone="healthy" mono>
            active
          </Badge>
        </div>
        <Button
          size="sm"
          variant="ghost"
          loading={servicesQuery.isFetching}
          onClick={() => void servicesQuery.refetch()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>刷新列表</span>
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-4">
          <Select
            aria-label="筛选 Namespace"
            value={namespace}
            onChange={(e) => {
              setNamespace(e.target.value);
              setSelectedService(null);
            }}
          >
            <option value="">全部 Namespace</option>
            {env.namespaces.map((ns) => (
              <option key={ns} value={ns}>
                {ns}
              </option>
            ))}
          </Select>
        </div>
        <div className="sm:col-span-8 relative">
          <Search className="h-4 w-4 text-muted absolute left-3 top-3" />
          <Input
            aria-label="搜索 Kubernetes Service"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索 Service 名称..."
            className="pl-9"
          />
        </div>
      </div>

      <div className="max-h-44 overflow-y-auto divide-y divide-line border border-line rounded-[7px] bg-surface">
        {servicesQuery.isLoading ? (
          <div className="p-4 text-center text-xs text-muted">正在加载集群 Service...</div>
        ) : (servicesQuery.data?.items ?? []).length === 0 ? (
          <div className="p-4 text-center text-xs text-muted">未找到匹配的 Kubernetes Service</div>
        ) : (
          (servicesQuery.data?.items ?? []).map((svc) => {
            const active =
              selectedService?.namespace === svc.namespace && selectedService?.name === svc.name;
            return (
              <button
                key={`${svc.namespace}/${svc.name}`}
                type="button"
                onClick={() => {
                  setSelectedService({ namespace: svc.namespace, name: svc.name });
                  setSelectedPort(svc.ports[0]?.port ?? null);
                }}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                  active ? "bg-primary-soft text-ink" : "hover:bg-surface-subtle"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Server className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="font-mono font-medium truncate">
                    {svc.namespace}/{svc.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 font-mono text-muted">
                  <span>{svc.ports.map((p) => p.port).join(",")}</span>
                  <Badge tone={svc.readyEndpoints > 0 ? "healthy" : "warning"} mono>
                    {svc.readyEndpoints} ready
                  </Badge>
                </div>
              </button>
            );
          })
        )}
      </div>

      {selectedService && detail && (
        <div className="p-3 rounded-[7px] bg-surface border border-line space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="font-mono font-semibold text-ink">
              {detail.namespace}/{detail.name}
              {detail.headless && <span className="ml-2 text-muted font-normal">(Headless)</span>}
            </div>
            {detail.snapshots.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="text-muted">端口:</span>
                {detail.snapshots.map((snap) => (
                  <button
                    key={snap.port.port}
                    type="button"
                    onClick={() => setSelectedPort(snap.port.port)}
                    className={`px-2 py-0.5 rounded font-mono border cursor-pointer ${
                      activeSnapshot?.port.port === snap.port.port
                        ? "bg-primary text-white border-primary"
                        : "bg-surface-subtle text-ink border-line"
                    }`}
                  >
                    {snap.port.port}
                    {snap.port.name ? ` (${snap.port.name})` : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeSnapshot && (
            <>
              <div className="text-muted">
                当前就绪端点快照 ({activeSnapshot.endpoints.length})：{" "}
                <span className="font-mono text-ink">
                  {activeSnapshot.endpoints.length > 0
                    ? activeSnapshot.endpoints.map((ep) => `${ep.address}:${ep.port}`).join(", ")
                    : "暂无就绪端点"}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={activeSnapshot.endpoints.length === 0}
                  onClick={() =>
                    onFillStaticEndpoints(
                      activeSnapshot.endpoints.map((ep) => ({
                        address: ep.address,
                        port: ep.port,
                        weight: 1,
                      })),
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>填入静态端点快照</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    onSelectServiceRef({
                      namespace: detail.namespace,
                      name: detail.name,
                      port: activeSnapshot.port.port,
                    })
                  }
                >
                  <span>使用 kubernetesService 引用</span>
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

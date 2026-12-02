import { Plus, Trash2 } from "lucide-react";
import type { ConfigObject } from "@/api/types";
import { Button, FieldHint, Input, Label, Select } from "@/components/ui/primitives";
import { patchObjectSpecInYaml } from "@/lib/yaml-sync";
import { KubernetesServicePicker } from "@/features/config/KubernetesServicePicker";

interface EndpointItem {
  address: string;
  port: number;
  weight?: number;
}

export function UpstreamForm({
  object,
  yamlText,
  onYamlChange,
  isNew,
}: {
  object: ConfigObject;
  yamlText: string;
  onYamlChange: (nextYaml: string) => void;
  isNew: boolean;
}) {
  const spec = (object.spec ?? {}) as Record<string, unknown>;
  const endpoints = Array.isArray(spec.endpoints) ? (spec.endpoints as EndpointItem[]) : undefined;
  const dns = spec.dns as { hostname?: string; port?: number; resolution?: string } | undefined;
  const k8s = spec.kubernetesService as
    | { namespace?: string; name?: string; port?: number }
    | undefined;
  const lb = (spec.loadBalancer as { policy?: string; hashOn?: Array<{ header?: string }> } | undefined) ?? {};
  const hc = spec.healthCheck as
    | {
        http?: { path?: string; expectedStatuses?: number[] };
        tcp?: Record<string, never>;
        interval?: string;
        timeout?: string;
        healthyThreshold?: number;
        unhealthyThreshold?: number;
      }
    | undefined;
  const tls = spec.tls as
    | { enabled?: boolean; sni?: string; caFile?: string; insecureSkipVerify?: boolean }
    | undefined;
  const conn = (spec.connection as
    | { connectTimeout?: string; http2?: boolean; maxConnections?: number; maxPendingRequests?: number }
    | undefined) ?? {};

  const sourceType: "endpoints" | "dns" | "kubernetesService" = k8s
    ? "kubernetesService"
    : dns
      ? "dns"
      : "endpoints";

  const hcType: "none" | "http" | "tcp" = hc?.http ? "http" : hc?.tcp ? "tcp" : "none";

  const update = (mutator: (nextSpec: Record<string, unknown>) => void, nextName?: string) => {
    onYamlChange(
      patchObjectSpecInYaml(yamlText, (curSpec, curMeta) => {
        const draft = structuredClone(curSpec);
        mutator(draft);
        return {
          spec: draft,
          metadata: nextName !== undefined ? { ...curMeta, name: nextName } : undefined,
        };
      }),
    );
  };

  const switchSource = (next: "endpoints" | "dns" | "kubernetesService") => {
    update((s) => {
      delete s.endpoints;
      delete s.dns;
      delete s.kubernetesService;
      if (next === "endpoints") {
        s.endpoints = [{ address: "127.0.0.1", port: 8080, weight: 1 }];
      } else if (next === "dns") {
        s.dns = { hostname: "service.internal", port: 8080, resolution: "logical" };
      } else {
        s.kubernetesService = { namespace: "default", name: "", port: 80 };
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Name */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">后端服务标识与端点来源</h3>
        <div>
          <Label htmlFor="upstream-name">Upstream 名称</Label>
          <Input
            id="upstream-name"
            value={object.metadata.name}
            disabled={!isNew}
            onChange={(e) => update(() => {}, e.target.value)}
            placeholder="例如：user-svc"
          />
        </div>

        {/* Kubernetes discovery helper (only visible when active/degraded) */}
        <KubernetesServicePicker
          onFillStaticEndpoints={(filled) =>
            update((s) => {
              delete s.dns;
              delete s.kubernetesService;
              s.endpoints = filled;
            })
          }
          onSelectServiceRef={(ref) =>
            update((s) => {
              delete s.endpoints;
              delete s.dns;
              s.kubernetesService = ref;
            })
          }
        />

        {/* Source mode switcher */}
        <div>
          <Label>端点来源（三选一）</Label>
          <div className="inline-flex rounded-[7px] border border-line bg-surface-subtle p-0.5 text-xs">
            {(
              [
                ["endpoints", "静态 IP 列表"],
                ["dns", "DNS 域名解析"],
                ["kubernetesService", "Kubernetes Service"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => switchSource(val)}
                className={`px-3 py-1.5 rounded-[5px] cursor-pointer font-medium ${
                  sourceType === val ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {sourceType === "endpoints" && (
          <div className="space-y-2.5">
            {(endpoints ?? []).map((ep, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-6">
                  <Label>地址 (IP)</Label>
                  <Input
                    value={ep.address}
                    onChange={(e) =>
                      update((s) => {
                        const list = [...((s.endpoints as EndpointItem[]) ?? [])];
                        list[idx] = { ...list[idx], address: e.target.value };
                        s.endpoints = list;
                      })
                    }
                    placeholder="10.0.0.1"
                    className="font-mono"
                  />
                </div>
                <div className="col-span-3">
                  <Label>端口</Label>
                  <Input
                    type="number"
                    min={1}
                    max={65535}
                    value={ep.port}
                    onChange={(e) =>
                      update((s) => {
                        const list = [...((s.endpoints as EndpointItem[]) ?? [])];
                        list[idx] = { ...list[idx], port: Number(e.target.value) || 80 };
                        s.endpoints = list;
                      })
                    }
                  />
                </div>
                <div className="col-span-2">
                  <Label>权重</Label>
                  <Input
                    type="number"
                    min={1}
                    value={ep.weight ?? 1}
                    onChange={(e) =>
                      update((s) => {
                        const list = [...((s.endpoints as EndpointItem[]) ?? [])];
                        list[idx] = { ...list[idx], weight: Number(e.target.value) || 1 };
                        s.endpoints = list;
                      })
                    }
                  />
                </div>
                <div className="col-span-1 flex justify-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger"
                    disabled={(endpoints?.length ?? 0) <= 1}
                    onClick={() =>
                      update((s) => {
                        s.endpoints = ((s.endpoints as EndpointItem[]) ?? []).filter((_, i) => i !== idx);
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                update((s) => {
                  s.endpoints = [...((s.endpoints as EndpointItem[]) ?? []), { address: "127.0.0.1", port: 8080, weight: 1 }];
                })
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加静态端点</span>
            </Button>
          </div>
        )}

        {sourceType === "dns" && (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <Label>主机域名 (hostname)</Label>
              <Input
                value={dns?.hostname ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.dns = { ...(s.dns as Record<string, unknown>), hostname: e.target.value };
                  })
                }
                placeholder="user.internal"
                className="font-mono"
              />
            </div>
            <div className="sm:col-span-3">
              <Label>端口</Label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={dns?.port ?? 8080}
                onChange={(e) =>
                  update((s) => {
                    s.dns = { ...(s.dns as Record<string, unknown>), port: Number(e.target.value) || 80 };
                  })
                }
              />
            </div>
            <div className="sm:col-span-3">
              <Label>解析模式</Label>
              <Select
                value={dns?.resolution ?? "logical"}
                onChange={(e) =>
                  update((s) => {
                    s.dns = { ...(s.dns as Record<string, unknown>), resolution: e.target.value };
                  })
                }
              >
                <option value="logical">logical (LOGICAL_DNS)</option>
                <option value="strict">strict (STRICT_DNS)</option>
              </Select>
            </div>
          </div>
        )}

        {sourceType === "kubernetesService" && (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4">
              <Label>Namespace</Label>
              <Input
                value={k8s?.namespace ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.kubernetesService = { ...(s.kubernetesService as Record<string, unknown>), namespace: e.target.value };
                  })
                }
                placeholder="default"
                className="font-mono"
              />
            </div>
            <div className="sm:col-span-5">
              <Label>Service 名称</Label>
              <Input
                value={k8s?.name ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.kubernetesService = { ...(s.kubernetesService as Record<string, unknown>), name: e.target.value };
                  })
                }
                placeholder="api-svc"
                className="font-mono"
              />
            </div>
            <div className="sm:col-span-3">
              <Label>Service 端口</Label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={k8s?.port ?? 80}
                onChange={(e) =>
                  update((s) => {
                    s.kubernetesService = {
                      ...(s.kubernetesService as Record<string, unknown>),
                      port: Number(e.target.value) || 80,
                    };
                  })
                }
              />
            </div>
          </div>
        )}
      </section>

      {/* Load Balancer */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">负载均衡策略</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label>调度算法</Label>
            <Select
              value={lb.policy ?? "roundRobin"}
              onChange={(e) =>
                update((s) => {
                  const policy = e.target.value;
                  const nextLb: Record<string, unknown> = { policy };
                  if (policy === "ringHash" || policy === "maglev") {
                    nextLb.hashOn = lb.hashOn ?? [{ header: "x-user-id" }];
                  }
                  s.loadBalancer = nextLb;
                })
              }
            >
              <option value="roundRobin">roundRobin（轮询，默认）</option>
              <option value="leastRequest">leastRequest（最少请求）</option>
              <option value="random">random（随机）</option>
              <option value="ringHash">ringHash（一致性哈希）</option>
              <option value="maglev">maglev（Maglev 哈希）</option>
            </Select>
          </div>

          {(lb.policy === "ringHash" || lb.policy === "maglev") && (
            <div>
              <Label>哈希请求头 (hashOn.header)</Label>
              <Input
                value={lb.hashOn?.[0]?.header ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.loadBalancer = {
                      ...(s.loadBalancer as Record<string, unknown>),
                      hashOn: [{ header: e.target.value }],
                    };
                  })
                }
                placeholder="x-user-id"
                className="font-mono"
              />
            </div>
          )}
        </div>
      </section>

      {/* Health Check */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">主动健康检查</h3>
        <div>
          <Label>探活模式</Label>
          <Select
            value={hcType}
            onChange={(e) => {
              const next = e.target.value as "none" | "http" | "tcp";
              update((s) => {
                if (next === "none") {
                  delete s.healthCheck;
                } else if (next === "http") {
                  s.healthCheck = {
                    http: { path: "/healthz", expectedStatuses: [200] },
                    interval: "10s",
                    timeout: "2s",
                    healthyThreshold: 2,
                    unhealthyThreshold: 3,
                  };
                } else {
                  s.healthCheck = {
                    tcp: {},
                    interval: "10s",
                    timeout: "2s",
                    healthyThreshold: 2,
                    unhealthyThreshold: 3,
                  };
                }
              });
            }}
          >
            <option value="none">关闭主动健康检查</option>
            <option value="http">HTTP 探活</option>
            <option value="tcp">TCP 端口探活</option>
          </Select>
        </div>

        {hcType !== "none" && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {hcType === "http" && (
              <div className="sm:col-span-3">
                <Label>探活路径 (http.path)</Label>
                <Input
                  value={hc?.http?.path ?? "/healthz"}
                  onChange={(e) =>
                    update((s) => {
                      const nextHc = { ...(s.healthCheck as Record<string, unknown>) };
                      nextHc.http = { ...(nextHc.http as Record<string, unknown>), path: e.target.value };
                      s.healthCheck = nextHc;
                    })
                  }
                  className="font-mono"
                />
              </div>
            )}
            <div>
              <Label>间隔 (interval)</Label>
              <Input
                value={hc?.interval ?? "10s"}
                onChange={(e) =>
                  update((s) => {
                    s.healthCheck = { ...(s.healthCheck as Record<string, unknown>), interval: e.target.value };
                  })
                }
                className="font-mono"
              />
            </div>
            <div>
              <Label>超时 (timeout)</Label>
              <Input
                value={hc?.timeout ?? "2s"}
                onChange={(e) =>
                  update((s) => {
                    s.healthCheck = { ...(s.healthCheck as Record<string, unknown>), timeout: e.target.value };
                  })
                }
                className="font-mono"
              />
            </div>
            <div>
              <Label>不健康阈值</Label>
              <Input
                type="number"
                min={1}
                value={hc?.unhealthyThreshold ?? 3}
                onChange={(e) =>
                  update((s) => {
                    s.healthCheck = {
                      ...(s.healthCheck as Record<string, unknown>),
                      unhealthyThreshold: Number(e.target.value) || 3,
                    };
                  })
                }
              />
            </div>
          </div>
        )}
      </section>

      {/* Upstream TLS & Connection / Circuit Breaker */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">连接、上游 TLS 与熔断保护</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <Label>建连超时 (connectTimeout)</Label>
            <Input
              value={conn.connectTimeout ?? "5s"}
              onChange={(e) =>
                update((s) => {
                  s.connection = { ...(s.connection as Record<string, unknown>), connectTimeout: e.target.value };
                })
              }
              className="font-mono"
            />
          </div>
          <div>
            <Label>最大连接数 (maxConnections)</Label>
            <Input
              type="number"
              min={1}
              value={conn.maxConnections ?? ""}
              placeholder="默认不限制"
              onChange={(e) =>
                update((s) => {
                  const nextConn = { ...(s.connection as Record<string, unknown>) };
                  const val = Number(e.target.value);
                  if (val > 0) nextConn.maxConnections = val;
                  else delete nextConn.maxConnections;
                  s.connection = nextConn;
                })
              }
            />
          </div>
          <div>
            <Label>最大排队请求 (maxPendingRequests)</Label>
            <Input
              type="number"
              min={1}
              value={conn.maxPendingRequests ?? ""}
              placeholder="默认不限制"
              onChange={(e) =>
                update((s) => {
                  const nextConn = { ...(s.connection as Record<string, unknown>) };
                  const val = Number(e.target.value);
                  if (val > 0) nextConn.maxPendingRequests = val;
                  else delete nextConn.maxPendingRequests;
                  s.connection = nextConn;
                })
              }
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(conn.http2)}
              onChange={(e) =>
                update((s) => {
                  s.connection = { ...(s.connection as Record<string, unknown>), http2: e.target.checked };
                })
              }
              className="h-4 w-4 rounded border-line"
            />
            <span>上游使用 HTTP/2（gRPC 后端勾选此项）</span>
          </label>

          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(tls?.enabled)}
              onChange={(e) =>
                update((s) => {
                  if (e.target.checked) {
                    s.tls = { enabled: true };
                  } else {
                    delete s.tls;
                  }
                })
              }
              className="h-4 w-4 rounded border-line"
            />
            <span>启用上游 TLS 加密连接</span>
          </label>
        </div>

        {tls?.enabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-[7px] bg-surface-subtle border border-line">
            <div>
              <Label>上游 SNI（可选）</Label>
              <Input
                value={tls.sni ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const nextTls = { ...(s.tls as Record<string, unknown>) };
                    if (e.target.value.trim()) nextTls.sni = e.target.value.trim();
                    else delete nextTls.sni;
                    s.tls = nextTls;
                  })
                }
                placeholder="默认取 DNS 主机名"
                className="font-mono"
              />
            </div>
            <div>
              <Label>上游 CA 文件路径（可选）</Label>
              <Input
                value={tls.caFile ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const nextTls = { ...(s.tls as Record<string, unknown>) };
                    if (e.target.value.trim()) nextTls.caFile = e.target.value.trim();
                    else delete nextTls.caFile;
                    s.tls = nextTls;
                  })
                }
                placeholder="留空使用系统 CA"
                className="font-mono"
              />
            </div>
            <label className="sm:col-span-2 flex items-center gap-2 text-xs text-warning cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(tls.insecureSkipVerify)}
                onChange={(e) =>
                  update((s) => {
                    s.tls = { ...(s.tls as Record<string, unknown>), insecureSkipVerify: e.target.checked };
                  })
                }
                className="h-4 w-4"
              />
              <span>跳过上游证书校验（insecureSkipVerify，仅建议测试环境使用）</span>
            </label>
          </div>
        )}
        <FieldHint>健康检查与熔断阈值将直接编译为 Envoy Cluster 的 health_checks 与 circuit_breakers。</FieldHint>
      </section>
    </div>
  );
}

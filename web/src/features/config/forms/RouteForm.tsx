import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useConfigObjects } from "@/api/queries";
import type { ConfigObject } from "@/api/types";
import { Badge, Button, FieldHint, Input, Label, Select } from "@/components/ui/primitives";
import { patchObjectSpecInYaml } from "@/lib/yaml-sync";

const HTTP_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const;
const RETRY_ON_OPTIONS = ["5xx", "gateway-error", "connect-failure", "reset", "retriable-4xx"] as const;

interface RuleDraft {
  name?: string;
  match?: {
    path?: { prefix?: string; exact?: string; regex?: string };
    methods?: string[];
    headers?: Array<{ name: string; exact?: string; regex?: string; present?: boolean }>;
    queryParams?: Array<{ name: string; exact?: string; regex?: string; present?: boolean }>;
  };
  rewrite?: { pathPrefix?: string; path?: string; host?: string };
  backends?: Array<{ upstream: string; weight?: number }>;
  redirect?: { scheme?: string; code?: number };
  directResponse?: { status: number; body?: string };
  timeout?: string;
  retry?: { attempts: number; perTryTimeout?: string; on?: string[] };
  policies?: unknown[];
}

export function RouteForm({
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
  const listenersQuery = useConfigObjects("Listener");
  const upstreamsQuery = useConfigObjects("Upstream");
  const policiesQuery = useConfigObjects("Policy");

  const allListeners = listenersQuery.data?.items ?? [];
  const allUpstreams = upstreamsQuery.data?.items ?? [];
  const allPolicies = policiesQuery.data?.items ?? [];

  const spec = (object.spec ?? {}) as Record<string, unknown>;
  const selectedListeners: string[] = Array.isArray(spec.listeners)
    ? (spec.listeners as string[])
    : [];
  const hostnames: string[] = Array.isArray(spec.hostnames) ? (spec.hostnames as string[]) : [];
  const rules: RuleDraft[] = Array.isArray(spec.rules) ? (spec.rules as RuleDraft[]) : [];
  const forward = spec.forward as { upstream?: string; sniHosts?: string[] } | undefined;
  const routePolicies = Array.isArray(spec.policies) ? spec.policies : [];
  const namedRoutePolicies = routePolicies.filter((p): p is string => typeof p === "string");
  const inlineRoutePolicies = routePolicies.filter((p) => typeof p !== "string");

  // Detect if attached listeners are L4 (TCP / TLS / UDP)
  const listenerProtoMap = new Map<string, string>(
    allListeners.map((l) => [l.metadata.name, String((l.spec as Record<string, unknown>).protocol ?? "HTTP")]),
  );
  const selectedProtos = selectedListeners.map((name) => listenerProtoMap.get(name) ?? "HTTP");
  const isL4Mode =
    forward !== undefined ||
    (selectedProtos.length > 0 && selectedProtos.every((p) => p === "TCP" || p === "TLS" || p === "UDP"));
  const isTLSForward = selectedProtos.some((p) => p === "TLS");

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

  const toggleListener = (name: string) => {
    update((s) => {
      const current = Array.isArray(s.listeners) ? (s.listeners as string[]) : [];
      const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name];
      s.listeners = next;

      const protos = next.map((n) => listenerProtoMap.get(n) ?? "HTTP");
      const nextIsL4 = protos.length > 0 && protos.every((p) => p === "TCP" || p === "TLS" || p === "UDP");
      if (nextIsL4) {
        delete s.rules;
        delete s.hostnames;
        delete s.policies;
        if (!s.forward) {
          s.forward = { upstream: allUpstreams[0]?.metadata.name ?? "" };
        }
      } else if (protos.length > 0) {
        delete s.forward;
        if (!Array.isArray(s.rules) || (s.rules as unknown[]).length === 0) {
          s.rules = [
            {
              name: "default",
              match: { path: { prefix: "/" } },
              backends: [{ upstream: allUpstreams[0]?.metadata.name ?? "" }],
            },
          ];
        }
      }
    });
  };

  const updateRules = (nextRules: RuleDraft[]) => {
    update((s) => {
      s.rules = nextRules;
    });
  };

  const moveRule = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    const copy = [...rules];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    updateRules(copy);
  };

  const addRule = () => {
    updateRules([
      ...rules,
      {
        name: `rule-${rules.length + 1}`,
        match: { path: { prefix: "/" } },
        backends: [{ upstream: allUpstreams[0]?.metadata.name ?? "" }],
        timeout: "15s",
      },
    ]);
  };

  const updateRule = (index: number, mutator: (r: RuleDraft) => void) => {
    const copy = structuredClone(rules);
    mutator(copy[index]);
    updateRules(copy);
  };

  const getRuleActionType = (rule: RuleDraft): "backends" | "redirect" | "directResponse" => {
    if (rule.redirect) return "redirect";
    if (rule.directResponse) return "directResponse";
    return "backends";
  };

  const getPathMatchType = (rule: RuleDraft): "prefix" | "exact" | "regex" => {
    if (rule.match?.path?.exact !== undefined) return "exact";
    if (rule.match?.path?.regex !== undefined) return "regex";
    return "prefix";
  };

  return (
    <div className="space-y-6">
      {/* Basic metadata & listener bindings */}
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">路由身份与挂接入口</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="route-name">Route 名称</Label>
            <Input
              id="route-name"
              value={object.metadata.name}
              disabled={!isNew}
              onChange={(e) => update(() => {}, e.target.value)}
              placeholder="例如：api-main"
            />
          </div>
          {!isL4Mode && (
            <div>
              <Label htmlFor="route-hostnames">匹配域名（逗号分隔，留空匹配所有 *）</Label>
              <Input
                id="route-hostnames"
                value={hostnames.join(", ")}
                onChange={(e) =>
                  update((s) => {
                    const list = e.target.value
                      .split(",")
                      .map((v) => v.trim())
                      .filter(Boolean);
                    if (list.length > 0) {
                      s.hostnames = list;
                    } else {
                      delete s.hostnames;
                    }
                  })
                }
                placeholder="api.example.com, *.example.com"
              />
            </div>
          )}
        </div>

        <div>
          <Label>挂接的 Listener（必选）</Label>
          {allListeners.length === 0 ? (
            <FieldHint>当前草稿尚无 Listener，请先创建 Listener 或在 YAML 视图填写名称。</FieldHint>
          ) : (
            <div className="flex flex-wrap gap-2 mt-1.5">
              {allListeners.map((listener) => {
                const lSpec = listener.spec as Record<string, unknown>;
                const active = selectedListeners.includes(listener.metadata.name);
                return (
                  <button
                    key={listener.metadata.name}
                    type="button"
                    onClick={() => toggleListener(listener.metadata.name)}
                    className={`px-3 py-1.5 rounded-[6px] text-xs font-mono border cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? "bg-primary text-white border-primary"
                        : "bg-surface text-ink border-line hover:border-primary/40"
                    }`}
                  >
                    <span>{listener.metadata.name}</span>
                    <span className={active ? "text-blue-100" : "text-muted"}>
                      {String(lSpec.protocol)}:{String(lSpec.port)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* L4 Forward Mode */}
      {isL4Mode ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <h3 className="text-sm font-semibold text-ink">L4 转发配置 (Forward)</h3>
            <Badge tone="primary" mono>
              L4 Mode
            </Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="l4-upstream">目标 Upstream</Label>
              <Select
                id="l4-upstream"
                value={forward?.upstream ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.forward = { ...(s.forward as Record<string, unknown>), upstream: e.target.value };
                  })
                }
              >
                <option value="">-- 选择后端 Upstream --</option>
                {allUpstreams.map((u) => (
                  <option key={u.metadata.name} value={u.metadata.name}>
                    {u.metadata.name}
                  </option>
                ))}
              </Select>
            </div>
            {isTLSForward && (
              <div>
                <Label htmlFor="l4-sni">SNI 域名列表（TLS 透传必填，逗号分隔）</Label>
                <Input
                  id="l4-sni"
                  value={(forward?.sniHosts ?? []).join(", ")}
                  onChange={(e) =>
                    update((s) => {
                      const hosts = e.target.value
                        .split(",")
                        .map((h) => h.trim())
                        .filter(Boolean);
                      const nextFwd = { ...(s.forward as Record<string, unknown>) };
                      if (hosts.length > 0) {
                        nextFwd.sniHosts = hosts;
                      } else {
                        delete nextFwd.sniHosts;
                      }
                      s.forward = nextFwd;
                    })
                  }
                  placeholder="db.example.com"
                />
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* Route-level Policies */}
          {allPolicies.length > 0 && (
            <section className="space-y-2">
              <Label>Route 级策略（作用于本 Route 全部规则）</Label>
              <div className="flex flex-wrap gap-2">
                {allPolicies.map((pol) => {
                  const active = namedRoutePolicies.includes(pol.metadata.name);
                  return (
                    <button
                      key={pol.metadata.name}
                      type="button"
                      onClick={() =>
                        update((s) => {
                          const next = active
                            ? namedRoutePolicies.filter((p) => p !== pol.metadata.name)
                            : [...namedRoutePolicies, pol.metadata.name];
                          const merged = [...next, ...inlineRoutePolicies];
                          if (merged.length > 0) {
                            s.policies = merged;
                          } else {
                            delete s.policies;
                          }
                        })
                      }
                      className={`px-2.5 py-1 rounded-[6px] text-xs font-mono border cursor-pointer ${
                        active
                          ? "bg-primary text-white border-primary"
                          : "bg-surface text-ink border-line hover:border-primary/40"
                      }`}
                    >
                      {pol.metadata.name}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* HTTP Rules List */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">匹配与转发规则 (Rules)</h3>
                <p className="text-xs text-muted">严格按自上而下顺序匹配，命中首条即执行。</p>
              </div>
              <Button size="sm" variant="secondary" onClick={addRule}>
                <Plus className="h-3.5 w-3.5" />
                <span>添加规则</span>
              </Button>
            </div>

            {rules.map((rule, idx) => {
              const pathType = getPathMatchType(rule);
              const pathVal =
                rule.match?.path?.[pathType] ?? (pathType === "prefix" ? "/" : "");
              const actionType = getRuleActionType(rule);
              const methods = rule.match?.methods ?? [];

              return (
                <div
                  key={idx}
                  className="border border-line rounded-[8px] bg-surface-subtle/60 p-4 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="primary" mono>
                        #{idx + 1}
                      </Badge>
                      <Input
                        aria-label={`规则 ${idx + 1} 名称`}
                        value={rule.name ?? ""}
                        onChange={(e) =>
                          updateRule(idx, (r) => {
                            if (e.target.value.trim()) r.name = e.target.value.trim();
                            else delete r.name;
                          })
                        }
                        placeholder="规则名称（可选，用于统计/patch）"
                        className="h-8 w-52 text-xs font-mono"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="上移规则"
                        disabled={idx === 0}
                        onClick={() => moveRule(idx, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="下移规则"
                        disabled={idx === rules.length - 1}
                        onClick={() => moveRule(idx, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="删除规则"
                        className="text-danger"
                        disabled={rules.length <= 1}
                        onClick={() => updateRules(rules.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Match */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-4">
                      <Label>路径匹配方式</Label>
                      <Select
                        value={pathType}
                        onChange={(e) => {
                          const nextType = e.target.value as "prefix" | "exact" | "regex";
                          updateRule(idx, (r) => {
                            r.match = {
                              ...(r.match ?? {}),
                              path: { [nextType]: pathVal || "/" },
                            };
                          });
                        }}
                      >
                        <option value="prefix">前缀匹配 (prefix)</option>
                        <option value="exact">精确匹配 (exact)</option>
                        <option value="regex">正则匹配 (regex)</option>
                      </Select>
                    </div>
                    <div className="sm:col-span-8">
                      <Label>匹配路径</Label>
                      <Input
                        value={pathVal}
                        onChange={(e) =>
                          updateRule(idx, (r) => {
                            r.match = {
                              ...(r.match ?? {}),
                              path: { [pathType]: e.target.value },
                            };
                          })
                        }
                        placeholder="/api/"
                        className="font-mono"
                      />
                    </div>
                  </div>

                  {/* HTTP Methods */}
                  <div>
                    <Label>限定 HTTP 方法（留空表示匹配所有方法）</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {HTTP_METHODS.map((m) => {
                        const active = methods.includes(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              updateRule(idx, (r) => {
                                const next = active
                                  ? methods.filter((x) => x !== m)
                                  : [...methods, m];
                                r.match = { ...(r.match ?? {}) };
                                if (next.length > 0) r.match.methods = next;
                                else delete r.match.methods;
                              })
                            }
                            className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer ${
                              active
                                ? "bg-ink text-white border-ink"
                                : "bg-surface text-muted border-line hover:text-ink"
                            }`}
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Action selector */}
                  <div className="space-y-3 pt-2 border-t border-line">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Label className="mb-0">命中动作</Label>
                      <div className="inline-flex rounded-[6px] border border-line bg-surface p-0.5 text-xs">
                        {(
                          [
                            ["backends", "转发至后端"],
                            ["redirect", "重定向"],
                            ["directResponse", "直接响应"],
                          ] as const
                        ).map(([val, text]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() =>
                              updateRule(idx, (r) => {
                                delete r.backends;
                                delete r.redirect;
                                delete r.directResponse;
                                if (val === "backends") {
                                  r.backends = [{ upstream: allUpstreams[0]?.metadata.name ?? "" }];
                                } else if (val === "redirect") {
                                  r.redirect = { scheme: "https", code: 301 };
                                } else {
                                  r.directResponse = { status: 200, body: "ok" };
                                }
                              })
                            }
                            className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                              actionType === val
                                ? "bg-primary text-white"
                                : "text-muted hover:text-ink"
                            }`}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    </div>

                    {actionType === "backends" && (
                      <div className="space-y-2.5">
                        {(rule.backends ?? []).map((backend, bIdx) => (
                          <div key={bIdx} className="grid grid-cols-12 gap-2 items-end">
                            <div className="col-span-7">
                              <Label>Upstream 名称</Label>
                              {allUpstreams.length > 0 ? (
                                <Select
                                  value={backend.upstream}
                                  onChange={(e) =>
                                    updateRule(idx, (r) => {
                                      if (!r.backends) r.backends = [];
                                      r.backends[bIdx] = { ...r.backends[bIdx], upstream: e.target.value };
                                    })
                                  }
                                >
                                  <option value="">-- 选择 Upstream --</option>
                                  {allUpstreams.map((u) => (
                                    <option key={u.metadata.name} value={u.metadata.name}>
                                      {u.metadata.name}
                                    </option>
                                  ))}
                                </Select>
                              ) : (
                                <Input
                                  value={backend.upstream}
                                  onChange={(e) =>
                                    updateRule(idx, (r) => {
                                      if (!r.backends) r.backends = [];
                                      r.backends[bIdx] = { ...r.backends[bIdx], upstream: e.target.value };
                                    })
                                  }
                                  placeholder="upstream-name"
                                />
                              )}
                            </div>
                            <div className="col-span-3">
                              <Label>权重</Label>
                              <Input
                                type="number"
                                min={1}
                                value={backend.weight ?? ""}
                                placeholder="默认 1"
                                onChange={(e) =>
                                  updateRule(idx, (r) => {
                                    if (!r.backends) return;
                                    const num = Number(e.target.value);
                                    if (num > 0) r.backends[bIdx].weight = num;
                                    else delete r.backends[bIdx].weight;
                                  })
                                }
                              />
                            </div>
                            <div className="col-span-2 flex justify-end">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-danger"
                                disabled={(rule.backends?.length ?? 0) <= 1}
                                onClick={() =>
                                  updateRule(idx, (r) => {
                                    r.backends = (r.backends ?? []).filter((_, i) => i !== bIdx);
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
                          variant="ghost"
                          onClick={() =>
                            updateRule(idx, (r) => {
                              r.backends = [
                                ...(r.backends ?? []),
                                { upstream: allUpstreams[0]?.metadata.name ?? "", weight: 10 },
                              ];
                            })
                          }
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>添加灰度分流后端</span>
                        </Button>

                        {/* Rewrite, Timeout, Retry */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                          <div>
                            <Label>前缀改写 (rewrite.pathPrefix)</Label>
                            <Input
                              value={rule.rewrite?.pathPrefix ?? ""}
                              onChange={(e) =>
                                updateRule(idx, (r) => {
                                  const nextRw = { ...(r.rewrite ?? {}) };
                                  if (e.target.value) nextRw.pathPrefix = e.target.value;
                                  else delete nextRw.pathPrefix;
                                  if (Object.keys(nextRw).length > 0) r.rewrite = nextRw;
                                  else delete r.rewrite;
                                })
                              }
                              placeholder="例如：/"
                              className="font-mono"
                            />
                          </div>
                          <div>
                            <Label>改写上游 Host</Label>
                            <Input
                              value={rule.rewrite?.host ?? ""}
                              onChange={(e) =>
                                updateRule(idx, (r) => {
                                  const nextRw = { ...(r.rewrite ?? {}) };
                                  if (e.target.value.trim()) nextRw.host = e.target.value.trim();
                                  else delete nextRw.host;
                                  if (Object.keys(nextRw).length > 0) r.rewrite = nextRw;
                                  else delete r.rewrite;
                                })
                              }
                              placeholder="可选"
                              className="font-mono"
                            />
                          </div>
                          <div>
                            <Label>请求超时 (timeout)</Label>
                            <Input
                              value={rule.timeout ?? ""}
                              onChange={(e) =>
                                updateRule(idx, (r) => {
                                  if (e.target.value.trim()) r.timeout = e.target.value.trim();
                                  else delete r.timeout;
                                })
                              }
                              placeholder="15s"
                              className="font-mono"
                            />
                          </div>
                        </div>

                        {/* Retry */}
                        <div className="pt-2 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <Label>重试次数（0 表示关闭重试）</Label>
                              <Input
                                type="number"
                                min={0}
                                value={rule.retry?.attempts ?? 0}
                                onChange={(e) =>
                                  updateRule(idx, (r) => {
                                    const attempts = Number(e.target.value) || 0;
                                    if (attempts <= 0) {
                                      delete r.retry;
                                    } else {
                                      r.retry = {
                                        attempts,
                                        perTryTimeout: r.retry?.perTryTimeout ?? "2s",
                                        on: r.retry?.on ?? ["5xx", "connect-failure"],
                                      };
                                    }
                                  })
                                }
                              />
                            </div>
                            {rule.retry && (
                              <div>
                                <Label>单次重试超时 (perTryTimeout)</Label>
                                <Input
                                  value={rule.retry.perTryTimeout ?? ""}
                                  onChange={(e) =>
                                    updateRule(idx, (r) => {
                                      if (!r.retry) return;
                                      if (e.target.value.trim()) r.retry.perTryTimeout = e.target.value.trim();
                                      else delete r.retry.perTryTimeout;
                                    })
                                  }
                                  placeholder="2s"
                                  className="font-mono"
                                />
                              </div>
                            )}
                          </div>
                          {rule.retry && (
                            <div className="flex flex-wrap gap-1.5">
                              {RETRY_ON_OPTIONS.map((cond) => {
                                const onList = rule.retry?.on ?? [];
                                const active = onList.includes(cond);
                                return (
                                  <button
                                    key={cond}
                                    type="button"
                                    onClick={() =>
                                      updateRule(idx, (r) => {
                                        if (!r.retry) return;
                                        const nextOn = active
                                          ? onList.filter((x) => x !== cond)
                                          : [...onList, cond];
                                        r.retry.on = nextOn;
                                      })
                                    }
                                    className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                                      active
                                        ? "bg-primary-soft text-primary-strong border-primary/30"
                                        : "bg-surface text-muted border-line"
                                    }`}
                                  >
                                    {cond}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {actionType === "redirect" && (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label>目标协议 (scheme)</Label>
                          <Select
                            value={rule.redirect?.scheme ?? "https"}
                            onChange={(e) =>
                              updateRule(idx, (r) => {
                                r.redirect = { ...(r.redirect ?? {}), scheme: e.target.value };
                              })
                            }
                          >
                            <option value="https">https</option>
                            <option value="http">http</option>
                          </Select>
                        </div>
                        <div>
                          <Label>状态码 (code)</Label>
                          <Select
                            value={String(rule.redirect?.code ?? 301)}
                            onChange={(e) =>
                              updateRule(idx, (r) => {
                                r.redirect = { ...(r.redirect ?? {}), code: Number(e.target.value) };
                              })
                            }
                          >
                            <option value="301">301 永久重定向</option>
                            <option value="302">302 临时重定向</option>
                            <option value="307">307 保留方法临时重定向</option>
                            <option value="308">308 保留方法永久重定向</option>
                          </Select>
                        </div>
                      </div>
                    )}

                    {actionType === "directResponse" && (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-3">
                          <Label>HTTP 状态码</Label>
                          <Input
                            type="number"
                            min={100}
                            max={599}
                            value={rule.directResponse?.status ?? 200}
                            onChange={(e) =>
                              updateRule(idx, (r) => {
                                r.directResponse = {
                                  ...(r.directResponse ?? { status: 200 }),
                                  status: Number(e.target.value) || 200,
                                };
                              })
                            }
                          />
                        </div>
                        <div className="sm:col-span-9">
                          <Label>响应体文本 (body)</Label>
                          <Input
                            value={rule.directResponse?.body ?? ""}
                            onChange={(e) =>
                              updateRule(idx, (r) => {
                                r.directResponse = {
                                  ...(r.directResponse ?? { status: 200 }),
                                  body: e.target.value,
                                };
                              })
                            }
                            placeholder="ok"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}

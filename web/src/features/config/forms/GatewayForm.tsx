import { useConfigObjects } from "@/api/queries";
import type { ConfigObject } from "@/api/types";
import { FieldHint, Input, Label, Select } from "@/components/ui/primitives";
import { patchObjectSpecInYaml } from "@/lib/yaml-sync";

export function GatewayForm({
  object,
  yamlText,
  onYamlChange,
}: {
  object: ConfigObject;
  yamlText: string;
  onYamlChange: (nextYaml: string) => void;
}) {
  const policiesQuery = useConfigObjects("Policy");
  const allPolicies = policiesQuery.data?.items ?? [];

  const spec = (object.spec ?? {}) as Record<string, unknown>;
  const accessLog = (spec.accessLog as { enabled?: boolean; format?: string; path?: string } | undefined) ?? {};
  const http = (spec.http as {
    idleTimeout?: string;
    maxRequestHeadersKb?: number;
    serverHeader?: string;
  } | undefined) ?? {};
  const policies = Array.isArray(spec.policies) ? spec.policies : [];
  const namedPolicies = policies.filter((p): p is string => typeof p === "string");
  const inlinePolicies = policies.filter((p) => typeof p !== "string");

  const update = (mutator: (nextSpec: Record<string, unknown>) => void) => {
    onYamlChange(
      patchObjectSpecInYaml(yamlText, (curSpec) => {
        const draft = structuredClone(curSpec);
        mutator(draft);
        return { spec: draft };
      }),
    );
  };

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">访问日志 (Access Log)</h3>
        <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(accessLog.enabled)}
            onChange={(e) =>
              update((s) => {
                s.accessLog = {
                  ...(s.accessLog as Record<string, unknown>),
                  enabled: e.target.checked,
                  format: accessLog.format ?? "json",
                };
              })
            }
          />
          <span>启用访问日志</span>
        </label>

        {accessLog.enabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label>日志格式</Label>
              <Select
                value={accessLog.format ?? "json"}
                onChange={(e) =>
                  update((s) => {
                    s.accessLog = { ...(s.accessLog as Record<string, unknown>), format: e.target.value };
                  })
                }
              >
                <option value="json">JSON（结构化推荐）</option>
                <option value="text">纯文本 (text)</option>
              </Select>
            </div>
            <div>
              <Label>日志文件路径（留空输出至 stdout）</Label>
              <Input
                value={accessLog.path ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const next = { ...(s.accessLog as Record<string, unknown>) };
                    if (e.target.value.trim()) next.path = e.target.value.trim();
                    else delete next.path;
                    s.accessLog = next;
                  })
                }
                placeholder="/var/log/esgw/access.log"
                className="font-mono"
              />
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">HTTP 全局默认参数</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <Label>空闲连接超时 (idleTimeout)</Label>
            <Input
              value={http.idleTimeout ?? ""}
              onChange={(e) =>
                update((s) => {
                  const next = { ...(s.http as Record<string, unknown>) };
                  if (e.target.value.trim()) next.idleTimeout = e.target.value.trim();
                  else delete next.idleTimeout;
                  s.http = next;
                })
              }
              placeholder="60s"
              className="font-mono"
            />
          </div>
          <div>
            <Label>最大请求头大小 (KiB)</Label>
            <Input
              type="number"
              min={1}
              value={http.maxRequestHeadersKb ?? ""}
              onChange={(e) =>
                update((s) => {
                  const next = { ...(s.http as Record<string, unknown>) };
                  const v = Number(e.target.value);
                  if (v > 0) next.maxRequestHeadersKb = v;
                  else delete next.maxRequestHeadersKb;
                  s.http = next;
                })
              }
              placeholder="60"
            />
          </div>
          <div>
            <Label>Server 响应头</Label>
            <Input
              value={http.serverHeader ?? ""}
              onChange={(e) =>
                update((s) => {
                  s.http = { ...(s.http as Record<string, unknown>), serverHeader: e.target.value };
                })
              }
              placeholder="esgw（留空透传上游）"
              className="font-mono"
            />
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <Label>全局策略（作用于所有 HTTP/HTTPS Listener）</Label>
        {allPolicies.length === 0 ? (
          <FieldHint>尚未创建任何 Policy 对象。</FieldHint>
        ) : (
          <div className="flex flex-wrap gap-2">
            {allPolicies.map((pol) => {
              const active = namedPolicies.includes(pol.metadata.name);
              return (
                <button
                  key={pol.metadata.name}
                  type="button"
                  onClick={() =>
                    update((s) => {
                      const nextNamed = active
                        ? namedPolicies.filter((p) => p !== pol.metadata.name)
                        : [...namedPolicies, pol.metadata.name];
                      const merged = [...nextNamed, ...inlinePolicies];
                      if (merged.length > 0) s.policies = merged;
                      else delete s.policies;
                    })
                  }
                  className={`px-3 py-1.5 rounded-[6px] text-xs font-mono border cursor-pointer ${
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
        )}
      </section>
    </div>
  );
}

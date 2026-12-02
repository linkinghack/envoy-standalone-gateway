import type { ConfigObject } from "@/api/types";
import { FieldHint, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { getPolicyType, patchObjectSpecInYaml, POLICY_TYPE_LABELS } from "@/lib/yaml-sync";

function parseKeyValueLines(raw: string): Record<string, string> | undefined {
  const result: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim();
    if (key) result[key] = val;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function formatKeyValueLines(obj: Record<string, string> | undefined): string {
  if (!obj) return "";
  return Object.entries(obj)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

function parseList(raw: string): string[] | undefined {
  const list = raw
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

export function PolicyForm({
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
  const policyType = getPolicyType(spec);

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

  const switchPolicyType = (nextType: string) => {
    update((s) => {
      for (const k of ["headerModifier", "cors", "rateLimit", "jwt", "extAuth", "ipAccess", "basicAuth"]) {
        delete s[k];
      }
      if (nextType === "rateLimit") s.rateLimit = { requests: 100, unit: "minute", burst: 20, key: "clientIP" };
      else if (nextType === "cors") s.cors = { allowOrigins: ["*"], allowMethods: ["GET", "POST"] };
      else if (nextType === "headerModifier") s.headerModifier = { response: { set: { "x-frame-options": "DENY" } } };
      else if (nextType === "jwt") s.jwt = { issuer: "https://auth.example.com", jwks: { uri: "https://auth.example.com/.well-known/jwks.json" } };
      else if (nextType === "extAuth") s.extAuth = { http: { address: "http://127.0.0.1:9000" }, failOpen: false };
      else if (nextType === "ipAccess") s.ipAccess = { allow: ["127.0.0.1/32"] };
      else if (nextType === "basicAuth") s.basicAuth = { users: "" };
    });
  };

  const rl = (spec.rateLimit as Record<string, unknown> | undefined) ?? {};
  const cors = (spec.cors as Record<string, unknown> | undefined) ?? {};
  const hm = (spec.headerModifier as {
    request?: { set?: Record<string, string>; remove?: string[] };
    response?: { set?: Record<string, string>; remove?: string[] };
  } | undefined) ?? {};
  const jwt = (spec.jwt as {
    issuer?: string;
    audiences?: string[];
    jwks?: { uri?: string; file?: string };
    forwardPayloadHeader?: string;
    optional?: boolean;
  } | undefined) ?? {};
  const extAuth = (spec.extAuth as {
    grpc?: { address?: string };
    http?: { address?: string; pathPrefix?: string };
    failOpen?: boolean;
    disabled?: boolean;
  } | undefined) ?? {};
  const ipAccess = (spec.ipAccess as { allow?: string[]; deny?: string[] } | undefined) ?? {};
  const basicAuth = (spec.basicAuth as { users?: string } | undefined) ?? {};

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="policy-name">Policy 名称</Label>
          <Input
            id="policy-name"
            value={object.metadata.name}
            disabled={!isNew}
            onChange={(e) => update(() => {}, e.target.value)}
            placeholder="例如：ratelimit-api"
          />
        </div>
        <div>
          <Label htmlFor="policy-type">策略类型（每个 Policy 承载一种策略）</Label>
          <Select
            id="policy-type"
            value={policyType === "unknown" ? "rateLimit" : policyType}
            onChange={(e) => switchPolicyType(e.target.value)}
          >
            {Object.entries(POLICY_TYPE_LABELS)
              .filter(([k]) => k !== "unknown")
              .map(([k, label]) => (
                <option key={k} value={k}>
                  {label} ({k})
                </option>
              ))}
          </Select>
        </div>
      </div>

      {policyType === "rateLimit" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label>允许请求数 (requests)</Label>
            <Input
              type="number"
              min={1}
              value={Number(rl.requests ?? 100)}
              onChange={(e) =>
                update((s) => {
                  s.rateLimit = { ...(s.rateLimit as Record<string, unknown>), requests: Number(e.target.value) || 1 };
                })
              }
            />
          </div>
          <div>
            <Label>时间单位 (unit)</Label>
            <Select
              value={String(rl.unit ?? "minute")}
              onChange={(e) =>
                update((s) => {
                  s.rateLimit = { ...(s.rateLimit as Record<string, unknown>), unit: e.target.value };
                })
              }
            >
              <option value="second">每秒 (second)</option>
              <option value="minute">每分钟 (minute)</option>
              <option value="hour">每小时 (hour)</option>
            </Select>
          </div>
          <div>
            <Label>突发容量 (burst)</Label>
            <Input
              type="number"
              min={1}
              value={Number(rl.burst ?? rl.requests ?? 20)}
              onChange={(e) =>
                update((s) => {
                  s.rateLimit = { ...(s.rateLimit as Record<string, unknown>), burst: Number(e.target.value) || 1 };
                })
              }
            />
          </div>
          <div>
            <Label>限流维度 (key)</Label>
            <Input
              value={String(rl.key ?? "clientIP")}
              onChange={(e) =>
                update((s) => {
                  s.rateLimit = { ...(s.rateLimit as Record<string, unknown>), key: e.target.value };
                })
              }
              placeholder="clientIP 或 header:x-api-key"
              className="font-mono"
            />
          </div>
        </div>
      )}

      {policyType === "cors" && (
        <div className="space-y-4">
          <div>
            <Label>允许来源 (allowOrigins，逗号或换行分隔)</Label>
            <Textarea
              rows={2}
              value={Array.isArray(cors.allowOrigins) ? (cors.allowOrigins as string[]).join(", ") : ""}
              onChange={(e) =>
                update((s) => {
                  s.cors = { ...(s.cors as Record<string, unknown>), allowOrigins: parseList(e.target.value) };
                })
              }
              placeholder="https://*.example.com"
              className="font-mono text-xs"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label>允许方法 (allowMethods)</Label>
              <Input
                value={Array.isArray(cors.allowMethods) ? (cors.allowMethods as string[]).join(", ") : ""}
                onChange={(e) =>
                  update((s) => {
                    s.cors = { ...(s.cors as Record<string, unknown>), allowMethods: parseList(e.target.value) };
                  })
                }
                placeholder="GET, POST, PUT, DELETE"
                className="font-mono"
              />
            </div>
            <div>
              <Label>预检缓存时长 (maxAge)</Label>
              <Input
                value={String(cors.maxAge ?? "")}
                onChange={(e) =>
                  update((s) => {
                    const next = { ...(s.cors as Record<string, unknown>) };
                    if (e.target.value.trim()) next.maxAge = e.target.value.trim();
                    else delete next.maxAge;
                    s.cors = next;
                  })
                }
                placeholder="24h"
                className="font-mono"
              />
            </div>
          </div>
          <div>
            <Label>允许请求头 (allowHeaders)</Label>
            <Input
              value={Array.isArray(cors.allowHeaders) ? (cors.allowHeaders as string[]).join(", ") : ""}
              onChange={(e) =>
                update((s) => {
                  s.cors = { ...(s.cors as Record<string, unknown>), allowHeaders: parseList(e.target.value) };
                })
              }
              placeholder="authorization, content-type"
              className="font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(cors.allowCredentials)}
              onChange={(e) =>
                update((s) => {
                  s.cors = { ...(s.cors as Record<string, unknown>), allowCredentials: e.target.checked };
                })
              }
            />
            <span>允许携带凭证 (allowCredentials)</span>
          </label>
        </div>
      )}

      {policyType === "headerModifier" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-3">
            <Label>设置请求头 (每行 key: value)</Label>
            <Textarea
              rows={4}
              value={formatKeyValueLines(hm.request?.set)}
              onChange={(e) =>
                update((s) => {
                  const nextHm = structuredClone(hm);
                  const setObj = parseKeyValueLines(e.target.value);
                  nextHm.request = { ...(nextHm.request ?? {}), set: setObj };
                  if (!setObj && !nextHm.request.remove?.length) delete nextHm.request;
                  s.headerModifier = nextHm;
                })
              }
              placeholder="x-forwarded-env: prod"
              className="font-mono text-xs"
            />
            <Label>移除请求头（逗号分隔）</Label>
            <Input
              value={(hm.request?.remove ?? []).join(", ")}
              onChange={(e) =>
                update((s) => {
                  const nextHm = structuredClone(hm);
                  const rm = parseList(e.target.value);
                  nextHm.request = { ...(nextHm.request ?? {}), remove: rm };
                  if (!rm && !nextHm.request.set) delete nextHm.request;
                  s.headerModifier = nextHm;
                })
              }
              className="font-mono"
            />
          </div>
          <div className="space-y-3">
            <Label>设置响应头 (每行 key: value)</Label>
            <Textarea
              rows={4}
              value={formatKeyValueLines(hm.response?.set)}
              onChange={(e) =>
                update((s) => {
                  const nextHm = structuredClone(hm);
                  const setObj = parseKeyValueLines(e.target.value);
                  nextHm.response = { ...(nextHm.response ?? {}), set: setObj };
                  if (!setObj && !nextHm.response.remove?.length) delete nextHm.response;
                  s.headerModifier = nextHm;
                })
              }
              placeholder="x-frame-options: DENY"
              className="font-mono text-xs"
            />
            <Label>移除响应头（逗号分隔）</Label>
            <Input
              value={(hm.response?.remove ?? []).join(", ")}
              onChange={(e) =>
                update((s) => {
                  const nextHm = structuredClone(hm);
                  const rm = parseList(e.target.value);
                  nextHm.response = { ...(nextHm.response ?? {}), remove: rm };
                  if (!rm && !nextHm.response.set) delete nextHm.response;
                  s.headerModifier = nextHm;
                })
              }
              className="font-mono"
            />
          </div>
        </div>
      )}

      {policyType === "jwt" && (
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(jwt.optional)}
              onChange={(e) =>
                update((s) => {
                  s.jwt = { ...(s.jwt as Record<string, unknown>), optional: e.target.checked };
                })
              }
            />
            <span>设为可选校验 (optional: true，用于对登录等路径局部豁免 JWT)</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label>Issuer</Label>
              <Input
                value={jwt.issuer ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.jwt = { ...(s.jwt as Record<string, unknown>), issuer: e.target.value };
                  })
                }
                placeholder="https://auth.example.com"
                className="font-mono"
              />
            </div>
            <div>
              <Label>Audiences（逗号分隔）</Label>
              <Input
                value={(jwt.audiences ?? []).join(", ")}
                onChange={(e) =>
                  update((s) => {
                    s.jwt = { ...(s.jwt as Record<string, unknown>), audiences: parseList(e.target.value) };
                  })
                }
                placeholder="api.example.com"
                className="font-mono"
              />
            </div>
            <div>
              <Label>JWKS URI</Label>
              <Input
                value={jwt.jwks?.uri ?? ""}
                onChange={(e) =>
                  update((s) => {
                    s.jwt = {
                      ...(s.jwt as Record<string, unknown>),
                      jwks: e.target.value.trim() ? { uri: e.target.value.trim() } : undefined,
                    };
                  })
                }
                placeholder="https://auth.example.com/.well-known/jwks.json"
                className="font-mono"
              />
            </div>
            <div>
              <Label>透传 Payload 请求头</Label>
              <Input
                value={jwt.forwardPayloadHeader ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const nextJwt = { ...(s.jwt as Record<string, unknown>) };
                    if (e.target.value.trim()) nextJwt.forwardPayloadHeader = e.target.value.trim();
                    else delete nextJwt.forwardPayloadHeader;
                    s.jwt = nextJwt;
                  })
                }
                placeholder="x-jwt-payload"
                className="font-mono"
              />
            </div>
          </div>
        </div>
      )}

      {policyType === "extAuth" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label>HTTP 鉴权服务地址（与 gRPC 二选一）</Label>
              <Input
                value={extAuth.http?.address ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const next = { ...(s.extAuth as Record<string, unknown>) };
                    if (e.target.value.trim()) {
                      delete next.grpc;
                      next.http = { ...(next.http as Record<string, unknown>), address: e.target.value.trim() };
                    } else {
                      delete next.http;
                    }
                    s.extAuth = next;
                  })
                }
                placeholder="http://127.0.0.1:9000"
                className="font-mono"
              />
            </div>
            <div>
              <Label>gRPC 鉴权服务地址</Label>
              <Input
                value={extAuth.grpc?.address ?? ""}
                onChange={(e) =>
                  update((s) => {
                    const next = { ...(s.extAuth as Record<string, unknown>) };
                    if (e.target.value.trim()) {
                      delete next.http;
                      next.grpc = { address: e.target.value.trim() };
                    } else {
                      delete next.grpc;
                    }
                    s.extAuth = next;
                  })
                }
                placeholder="127.0.0.1:9001"
                className="font-mono"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(extAuth.failOpen)}
                onChange={(e) =>
                  update((s) => {
                    s.extAuth = { ...(s.extAuth as Record<string, unknown>), failOpen: e.target.checked };
                  })
                }
              />
              <span>鉴权服务异常时放行 (failOpen)</span>
            </label>
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(extAuth.disabled)}
                onChange={(e) =>
                  update((s) => {
                    s.extAuth = { ...(s.extAuth as Record<string, unknown>), disabled: e.target.checked };
                  })
                }
              />
              <span>局部禁用外部鉴权 (disabled)</span>
            </label>
          </div>
        </div>
      )}

      {policyType === "ipAccess" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label>允许 CIDR 白名单（每行或逗号分隔）</Label>
            <Textarea
              rows={4}
              value={(ipAccess.allow ?? []).join("\n")}
              onChange={(e) =>
                update((s) => {
                  const next = { ...(s.ipAccess as Record<string, unknown>) };
                  const list = parseList(e.target.value);
                  if (list) next.allow = list;
                  else delete next.allow;
                  s.ipAccess = next;
                })
              }
              placeholder="10.0.0.0/8&#10;127.0.0.1/32"
              className="font-mono text-xs"
            />
          </div>
          <div>
            <Label>拒绝 CIDR 黑名单（每行或逗号分隔）</Label>
            <Textarea
              rows={4}
              value={(ipAccess.deny ?? []).join("\n")}
              onChange={(e) =>
                update((s) => {
                  const next = { ...(s.ipAccess as Record<string, unknown>) };
                  const list = parseList(e.target.value);
                  if (list) next.deny = list;
                  else delete next.deny;
                  s.ipAccess = next;
                })
              }
              placeholder="203.0.113.0/24"
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {policyType === "basicAuth" && (
        <div>
          <Label>htpasswd 用户凭据内容或路径 (users)</Label>
          <Textarea
            rows={4}
            value={basicAuth.users ?? ""}
            onChange={(e) =>
              update((s) => {
                s.basicAuth = { users: e.target.value };
              })
            }
            placeholder="admin:{SHA}..."
            className="font-mono text-xs"
          />
        </div>
      )}

      <FieldHint>策略执行顺序由编译器固定：ipAccess → cors → jwt/extAuth/basicAuth → rateLimit → headerModifier；同类型策略遵循就近覆盖原则。</FieldHint>
    </div>
  );
}

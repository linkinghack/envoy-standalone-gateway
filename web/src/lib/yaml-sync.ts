import { parseDocument, stringify } from "yaml";
import type { ConfigKind, ConfigObject } from "@/api/types";

export interface ParsedObjectState {
  ok: boolean;
  error?: string;
  object?: ConfigObject;
  hasEscapeHatch: boolean;
  escapeHatchYaml?: string;
}

export function objectToYaml(object: ConfigObject): string {
  return stringify(object, { indent: 2, lineWidth: 0 });
}

export function parseConfigObjectYaml(yamlText: string): ParsedObjectState {
  try {
    const doc = parseDocument(yamlText);
    if (doc.errors.length > 0) {
      return {
        ok: false,
        error: doc.errors[0].message,
        hasEscapeHatch: false,
      };
    }
    const raw = doc.toJS() as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        error: "YAML 根节点必须是一个配置对象（包含 apiVersion / kind / metadata / spec）",
        hasEscapeHatch: false,
      };
    }
    if (raw.apiVersion !== "esgw/v1alpha1") {
      return {
        ok: false,
        error: 'apiVersion 必须为 "esgw/v1alpha1"',
        hasEscapeHatch: false,
      };
    }
    const validKinds: ConfigKind[] = ["Gateway", "Listener", "Route", "Upstream", "Policy", "EnvoyResources"];
    if (!validKinds.includes(raw.kind as ConfigKind)) {
      return {
        ok: false,
        error: `不支持的 kind: ${String(raw.kind ?? "")}`,
        hasEscapeHatch: false,
      };
    }
    const metadata = raw.metadata as Record<string, unknown> | undefined;
    if (!metadata || typeof metadata !== "object" || typeof metadata.name !== "string") {
      return {
        ok: false,
        error: "缺少 metadata.name 字段",
        hasEscapeHatch: false,
      };
    }
    const spec = (raw.spec && typeof raw.spec === "object" && !Array.isArray(raw.spec)
      ? raw.spec
      : {}) as Record<string, unknown>;

    const hasEscapeHatch =
      raw.kind === "EnvoyResources" ||
      (Array.isArray(spec.envoyPatch) && spec.envoyPatch.length > 0);
    const escapeHatchYaml =
      Array.isArray(spec.envoyPatch) && spec.envoyPatch.length > 0
        ? stringify({ envoyPatch: spec.envoyPatch }, { indent: 2, lineWidth: 0 })
        : undefined;

    return {
      ok: true,
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: raw.kind as ConfigKind,
        metadata: metadata as ConfigObject["metadata"],
        spec,
      },
      hasEscapeHatch,
      escapeHatchYaml,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "YAML 解析失败",
      hasEscapeHatch: false,
    };
  }
}

/**
 * Lossless AST-level update: mutates only the target path in the YAML document,
 * preserving user comments, field ordering, and untouched escape hatch fields (e.g. envoyPatch).
 */
export function updateYamlPath(
  yamlText: string,
  path: Array<string | number>,
  value: unknown,
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) {
    return yamlText;
  }
  if (value === undefined) {
    doc.deleteIn(path);
  } else {
    doc.setIn(path, value);
  }
  return doc.toString({ indent: 2, lineWidth: 0 });
}

/**
 * Replaces metadata.name and spec while preserving any existing envoyPatch and top-level comments.
 */
export function patchObjectSpecInYaml(
  yamlText: string,
  updater: (currentSpec: Record<string, unknown>, metadata: Record<string, unknown>) => {
    spec: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  },
): string {
  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) return yamlText;
  const current = (doc.toJS() ?? {}) as Record<string, unknown>;
  const currentMeta =
    current.metadata && typeof current.metadata === "object"
      ? ({ ...(current.metadata as Record<string, unknown>) })
      : { name: "" };
  const currentSpec =
    current.spec && typeof current.spec === "object"
      ? ({ ...(current.spec as Record<string, unknown>) })
      : {};

  const preservedEnvoyPatch = currentSpec.envoyPatch;
  const next = updater(currentSpec, currentMeta);

  const mergedSpec: Record<string, unknown> = { ...next.spec };
  if (preservedEnvoyPatch !== undefined && mergedSpec.envoyPatch === undefined) {
    mergedSpec.envoyPatch = preservedEnvoyPatch;
  }

  // Update key by key on spec to preserve comments on untouched sibling keys
  const existingKeys = new Set(Object.keys(currentSpec));
  const nextKeys = new Set(Object.keys(mergedSpec));

  for (const key of existingKeys) {
    if (!nextKeys.has(key) || mergedSpec[key] === undefined) {
      doc.deleteIn(["spec", key]);
    }
  }
  for (const [key, val] of Object.entries(mergedSpec)) {
    if (val === undefined) {
      doc.deleteIn(["spec", key]);
    } else {
      doc.setIn(["spec", key], val);
    }
  }

  if (next.metadata) {
    for (const [key, val] of Object.entries(next.metadata)) {
      if (val === undefined) {
        doc.deleteIn(["metadata", key]);
      } else {
        doc.setIn(["metadata", key], val);
      }
    }
  }

  return doc.toString({ indent: 2, lineWidth: 0 });
}

export interface ObjectTemplate {
  id: string;
  label: string;
  description: string;
  object: ConfigObject;
}

export const OBJECT_TEMPLATES: Record<ConfigKind, ObjectTemplate[]> = {
  Listener: [
    {
      id: "http-80",
      label: "HTTP 入口 (80)",
      description: "标准明文 HTTP 监听入口",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Listener",
        metadata: { name: "http-main" },
        spec: { address: "0.0.0.0", port: 80, protocol: "HTTP" },
      },
    },
    {
      id: "https-443",
      label: "HTTPS TLS 终止 (443)",
      description: "支持 SNI 多证书与 HTTP/2",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Listener",
        metadata: { name: "https-main" },
        spec: {
          address: "0.0.0.0",
          port: 443,
          protocol: "HTTPS",
          tls: {
            certificates: [{ ref: "example-cert" }],
            minVersion: "1.2",
            alpn: ["h2", "http/1.1"],
          },
          http: { http2: true },
        },
      },
    },
    {
      id: "tcp-l4",
      label: "TCP 四层转发",
      description: "L4 透传代理（数据库/自定义协议）",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Listener",
        metadata: { name: "tcp-service" },
        spec: { address: "0.0.0.0", port: 3306, protocol: "TCP" },
      },
    },
  ],
  Route: [
    {
      id: "reverse-proxy",
      label: "标准反向代理",
      description: "按域名和路径前缀转发至后端",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Route",
        metadata: { name: "web-route" },
        spec: {
          listeners: [],
          hostnames: ["app.example.com"],
          rules: [
            {
              name: "default",
              match: { path: { prefix: "/" } },
              backends: [{ upstream: "" }],
              timeout: "15s",
            },
          ],
        },
      },
    },
    {
      id: "canary-split",
      label: "灰度权重分流 (90/10)",
      description: "按权重将流量分配至稳定版与灰度版",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Route",
        metadata: { name: "api-canary" },
        spec: {
          listeners: [],
          hostnames: ["api.example.com"],
          rules: [
            {
              name: "v1-api",
              match: { path: { prefix: "/api/" } },
              rewrite: { pathPrefix: "/" },
              backends: [
                { upstream: "app-stable", weight: 90 },
                { upstream: "app-canary", weight: 10 },
              ],
              timeout: "10s",
              retry: { attempts: 2, perTryTimeout: "2s", on: ["5xx", "connect-failure"] },
            },
          ],
        },
      },
    },
    {
      id: "https-redirect",
      label: "HTTP 强制跳转 HTTPS",
      description: "301 永久重定向至 HTTPS",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Route",
        metadata: { name: "http-to-https" },
        spec: {
          listeners: [],
          rules: [
            {
              name: "redirect-https",
              match: { path: { prefix: "/" } },
              redirect: { scheme: "https", code: 301 },
            },
          ],
        },
      },
    },
  ],
  Upstream: [
    {
      id: "static-endpoints",
      label: "静态 IP 端点",
      description: "直接配置后端服务器 IP 与端口",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Upstream",
        metadata: { name: "app-backend" },
        spec: {
          endpoints: [{ address: "127.0.0.1", port: 8080, weight: 1 }],
          loadBalancer: { policy: "roundRobin" },
          connection: { connectTimeout: "5s" },
        },
      },
    },
    {
      id: "dns-upstream",
      label: "DNS 域名解析",
      description: "通过域名动态解析后端地址",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Upstream",
        metadata: { name: "dns-backend" },
        spec: {
          dns: { hostname: "service.internal", port: 8080, resolution: "logical" },
          loadBalancer: { policy: "roundRobin" },
          healthCheck: {
            http: { path: "/healthz", expectedStatuses: [200] },
            interval: "10s",
            timeout: "2s",
            healthyThreshold: 2,
            unhealthyThreshold: 3,
          },
          connection: { connectTimeout: "5s" },
        },
      },
    },
  ],
  Policy: [
    {
      id: "rate-limit",
      label: "本地令牌桶限流",
      description: "按客户端 IP 或请求头限流保护",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Policy",
        metadata: { name: "rate-limit-default" },
        spec: {
          rateLimit: { requests: 100, unit: "minute", burst: 20, key: "clientIP" },
        },
      },
    },
    {
      id: "cors",
      label: "CORS 跨域策略",
      description: "允许指定来源的跨域请求",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Policy",
        metadata: { name: "cors-web" },
        spec: {
          cors: {
            allowOrigins: ["https://*.example.com"],
            allowMethods: ["GET", "POST", "PUT", "DELETE"],
            allowHeaders: ["authorization", "content-type"],
            maxAge: "24h",
          },
        },
      },
    },
    {
      id: "header-mod",
      label: "请求/响应头改写",
      description: "注入安全响应头或透传自定义头",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Policy",
        metadata: { name: "security-headers" },
        spec: {
          headerModifier: {
            response: {
              set: { "x-frame-options": "DENY", "x-content-type-options": "nosniff" },
            },
          },
        },
      },
    },
    {
      id: "jwt",
      label: "JWT 令牌鉴权",
      description: "通过 JWKS 校验请求携带的 JWT",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Policy",
        metadata: { name: "jwt-auth" },
        spec: {
          jwt: {
            issuer: "https://auth.example.com",
            audiences: ["api.example.com"],
            jwks: { uri: "https://auth.example.com/.well-known/jwks.json" },
            forwardPayloadHeader: "x-jwt-payload",
          },
        },
      },
    },
    {
      id: "ip-access",
      label: "IP 黑白名单",
      description: "基于 CIDR 控制来源访问",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Policy",
        metadata: { name: "internal-only" },
        spec: {
          ipAccess: { allow: ["10.0.0.0/8", "127.0.0.1/32"] },
        },
      },
    },
  ],
  Gateway: [
    {
      id: "default-gateway",
      label: "默认全局配置",
      description: "Access Log 与 HTTP 全局默认参数",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Gateway",
        metadata: { name: "default" },
        spec: {
          accessLog: { enabled: true, format: "json" },
          http: { idleTimeout: "60s", maxRequestHeadersKb: 60, serverHeader: "esgw" },
          policies: [],
        },
      },
    },
  ],
  EnvoyResources: [
    {
      id: "envoy-cluster",
      label: "原生 Envoy 资源片段",
      description: "Escape Hatch 直接嵌入原生 Envoy 配置",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "EnvoyResources",
        metadata: { name: "custom-envoy" },
        spec: {
          allowOverride: false,
          resources: [],
        },
      },
    },
  ],
};

export function createDefaultObjectYaml(kind: ConfigKind, templateId?: string): string {
  const templates = OBJECT_TEMPLATES[kind];
  const found = templateId ? templates.find((item) => item.id === templateId) : templates[0];
  return objectToYaml((found ?? templates[0]).object);
}

export function getPolicyType(spec: Record<string, unknown> | undefined): string {
  if (!spec) return "unknown";
  const keys = ["headerModifier", "cors", "rateLimit", "jwt", "extAuth", "ipAccess", "basicAuth"];
  return keys.find((k) => spec[k] !== undefined) ?? "unknown";
}

export const POLICY_TYPE_LABELS: Record<string, string> = {
  headerModifier: "请求/响应头改写",
  cors: "CORS 跨域",
  rateLimit: "本地限流",
  jwt: "JWT 鉴权",
  extAuth: "外部鉴权 (ExtAuth)",
  ipAccess: "IP 访问控制",
  basicAuth: "Basic 认证",
  unknown: "未配置策略",
};

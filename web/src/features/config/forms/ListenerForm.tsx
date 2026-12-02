import { Plus, Trash2 } from "lucide-react";
import { useCertificates, useConfigObjects } from "@/api/queries";
import type { ConfigObject } from "@/api/types";
import { Button, FieldHint, Input, Label, Select } from "@/components/ui/primitives";
import { patchObjectSpecInYaml } from "@/lib/yaml-sync";

interface CertEntry {
  ref?: string;
  certFile?: string;
  keyFile?: string;
}

export function ListenerForm({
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
  const certsQuery = useCertificates();
  const policiesQuery = useConfigObjects("Policy");

  const spec = (object.spec ?? {}) as Record<string, unknown>;
  const address = String(spec.address ?? "0.0.0.0");
  const port = Number(spec.port ?? 80);
  const protocol = String(spec.protocol ?? "HTTP");
  const tls = (spec.tls as Record<string, unknown> | undefined) ?? undefined;
  const http = (spec.http as Record<string, unknown> | undefined) ?? undefined;
  const policies = Array.isArray(spec.policies) ? spec.policies : [];
  const certs: CertEntry[] = Array.isArray(tls?.certificates)
    ? (tls.certificates as CertEntry[])
    : [];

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

  const setProtocol = (nextProto: string) => {
    update((s) => {
      s.protocol = nextProto;
      if (nextProto === "HTTPS") {
        if (!s.tls) {
          s.tls = {
            certificates: [{ ref: certsQuery.data?.items[0]?.name ?? "" }],
            minVersion: "1.2",
            alpn: ["h2", "http/1.1"],
          };
        }
      } else {
        delete s.tls;
      }
      if (nextProto !== "HTTP" && nextProto !== "HTTPS") {
        delete s.http;
        delete s.policies;
      }
    });
  };

  const updateCert = (index: number, nextEntry: CertEntry) => {
    update((s) => {
      const currentTls = (s.tls as Record<string, unknown>) ?? {};
      const list = Array.isArray(currentTls.certificates)
        ? [...(currentTls.certificates as CertEntry[])]
        : [];
      list[index] = nextEntry;
      s.tls = { ...currentTls, certificates: list };
    });
  };

  const addCert = () => {
    update((s) => {
      const currentTls = (s.tls as Record<string, unknown>) ?? {};
      const list = Array.isArray(currentTls.certificates)
        ? [...(currentTls.certificates as CertEntry[])]
        : [];
      list.push({ ref: certsQuery.data?.items[0]?.name ?? "" });
      s.tls = { ...currentTls, certificates: list };
    });
  };

  const removeCert = (index: number) => {
    update((s) => {
      const currentTls = (s.tls as Record<string, unknown>) ?? {};
      const list = Array.isArray(currentTls.certificates)
        ? (currentTls.certificates as CertEntry[]).filter((_, i) => i !== index)
        : [];
      s.tls = { ...currentTls, certificates: list };
    });
  };

  const namedPolicies = policies.filter((p): p is string => typeof p === "string");
  const inlinePolicies = policies.filter((p) => typeof p !== "string");

  const togglePolicy = (policyName: string) => {
    update((s) => {
      const nextNamed = namedPolicies.includes(policyName)
        ? namedPolicies.filter((p) => p !== policyName)
        : [...namedPolicies, policyName];
      const merged = [...nextNamed, ...inlinePolicies];
      if (merged.length > 0) {
        s.policies = merged;
      } else {
        delete s.policies;
      }
    });
  };

  const managedCerts = certsQuery.data?.items ?? [];
  const availablePolicies = policiesQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">基本信息与监听地址</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="listener-name">Listener 名称</Label>
            <Input
              id="listener-name"
              value={object.metadata.name}
              disabled={!isNew}
              onChange={(e) => update(() => {}, e.target.value)}
              placeholder="例如：web-https"
            />
            {!isNew && <FieldHint>已创建对象名称不可更改。</FieldHint>}
          </div>
          <div>
            <Label htmlFor="listener-protocol">协议类型</Label>
            <Select
              id="listener-protocol"
              value={protocol}
              onChange={(e) => setProtocol(e.target.value)}
            >
              <option value="HTTP">HTTP（明文 HTTP/1.1 或 h2c）</option>
              <option value="HTTPS">HTTPS（TLS 终止 + SNI 多证书）</option>
              <option value="TCP">TCP（L4 透明转发）</option>
              <option value="TLS">TLS（L4 SNI 透传不解密）</option>
              <option value="UDP">UDP（L4 UDP 转发）</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="listener-address">绑定地址</Label>
            <Input
              id="listener-address"
              value={address}
              onChange={(e) =>
                update((s) => {
                  s.address = e.target.value.trim() || undefined;
                })
              }
              placeholder="0.0.0.0 或 ::"
            />
          </div>
          <div>
            <Label htmlFor="listener-port">监听端口</Label>
            <Input
              id="listener-port"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) =>
                update((s) => {
                  s.port = Number(e.target.value) || 80;
                })
              }
            />
          </div>
        </div>
      </section>

      {protocol === "HTTPS" && (
        <section className="space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">TLS 终止与 SNI 证书</h3>
              <p className="text-xs text-muted">支持配置多张证书，编译器自动根据 SAN/CN 分派 SNI。</p>
            </div>
            <Button size="sm" variant="secondary" onClick={addCert}>
              <Plus className="h-3.5 w-3.5" />
              <span>添加证书</span>
            </Button>
          </div>

          <div className="space-y-3">
            {certs.map((cert, idx) => {
              const isRef = cert.ref !== undefined && cert.certFile === undefined && cert.keyFile === undefined;
              return (
                <div key={idx} className="p-3.5 rounded-[7px] border border-line bg-surface-subtle space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex rounded-[6px] border border-line bg-surface p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => updateCert(idx, { ref: managedCerts[0]?.name ?? "" })}
                        className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                          isRef ? "bg-primary text-white" : "text-muted hover:text-ink"
                        }`}
                      >
                        引用证书库 (ref)
                      </button>
                      <button
                        type="button"
                        onClick={() => updateCert(idx, { certFile: "", keyFile: "" })}
                        className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                          !isRef ? "bg-primary text-white" : "text-muted hover:text-ink"
                        }`}
                      >
                        本地文件路径
                      </button>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      onClick={() => removeCert(idx)}
                      disabled={certs.length <= 1}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  {isRef ? (
                    <div>
                      <Label>选择托管证书</Label>
                      {managedCerts.length > 0 ? (
                        <Select
                          value={cert.ref ?? ""}
                          onChange={(e) => updateCert(idx, { ref: e.target.value })}
                        >
                          <option value="">-- 请选择证书 --</option>
                          {managedCerts.map((mc) => (
                            <option key={mc.name} value={mc.name}>
                              {mc.name} ({mc.sans.slice(0, 2).join(", ") || mc.subject || "cert"})
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          value={cert.ref ?? ""}
                          onChange={(e) => updateCert(idx, { ref: e.target.value })}
                          placeholder="证书库名称（可先前往证书库上传）"
                        />
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <Label>证书文件路径 (certFile)</Label>
                        <Input
                          value={cert.certFile ?? ""}
                          onChange={(e) => updateCert(idx, { ...cert, certFile: e.target.value })}
                          placeholder="/etc/esgw/certs/site.crt"
                        />
                      </div>
                      <div>
                        <Label>私钥文件路径 (keyFile)</Label>
                        <Input
                          value={cert.keyFile ?? ""}
                          onChange={(e) => updateCert(idx, { ...cert, keyFile: e.target.value })}
                          placeholder="/etc/esgw/certs/site.key"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="tls-min-version">最低 TLS 版本</Label>
              <Select
                id="tls-min-version"
                value={String(tls?.minVersion ?? "1.2")}
                onChange={(e) =>
                  update((s) => {
                    s.tls = { ...(s.tls as Record<string, unknown>), minVersion: e.target.value };
                  })
                }
              >
                <option value="1.2">TLS 1.2（推荐默认）</option>
                <option value="1.3">TLS 1.3</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="tls-client-ca">客户端验证 CA 路径（mTLS，可选）</Label>
              <Input
                id="tls-client-ca"
                value={String(tls?.clientCA ?? "")}
                onChange={(e) =>
                  update((s) => {
                    const nextTls = { ...(s.tls as Record<string, unknown>) };
                    if (e.target.value.trim()) {
                      nextTls.clientCA = e.target.value.trim();
                    } else {
                      delete nextTls.clientCA;
                    }
                    s.tls = nextTls;
                  })
                }
                placeholder="留空则不校验客户端证书"
              />
            </div>
          </div>
        </section>
      )}

      {(protocol === "HTTP" || protocol === "HTTPS") && (
        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-ink border-b border-line pb-2">HTTP 与策略附加</h3>

          <label className="flex items-center gap-2.5 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(http?.http2 ?? protocol === "HTTPS")}
              onChange={(e) =>
                update((s) => {
                  s.http = { ...(s.http as Record<string, unknown>), http2: e.target.checked };
                })
              }
              className="h-4 w-4 rounded border-line text-primary"
            />
            <span>启用 HTTP/2（HTTPS 默认开启，明文 HTTP 开启即支持 h2c）</span>
          </label>

          {availablePolicies.length > 0 && (
            <div>
              <Label>挂接 Listener 级策略（作用于此入口的全部路由）</Label>
              <div className="flex flex-wrap gap-2 mt-1.5">
                {availablePolicies.map((pol) => {
                  const active = namedPolicies.includes(pol.metadata.name);
                  return (
                    <button
                      key={pol.metadata.name}
                      type="button"
                      onClick={() => togglePolicy(pol.metadata.name)}
                      className={`px-3 py-1.5 rounded-[6px] text-xs font-mono border cursor-pointer transition-colors ${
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
            </div>
          )}
        </section>
      )}
    </div>
  );
}

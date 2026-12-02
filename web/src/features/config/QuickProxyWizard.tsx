import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useConfigDraft, useConfigObjects } from "@/api/queries";
import type { ObjectBatchMutation } from "@/api/types";
import {
  Button,
  FieldError,
  FieldHint,
  Input,
  Label,
  ModalDialog,
  Select,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";

const NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function QuickProxyWizard({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const draftQuery = useConfigDraft();
  const listenersQuery = useConfigObjects("Listener", open && draftQuery.data?.sourceType !== "native");

  const existingHttpListeners = (listenersQuery.data?.items ?? []).filter((item) => {
    const proto = String((item.spec as Record<string, unknown>).protocol ?? "");
    return proto === "HTTP" || proto === "HTTPS";
  });

  const [serviceName, setServiceName] = useState("my-app");
  const [listenerMode, setListenerMode] = useState<"existing" | "new">("new");
  const [existingListener, setExistingListener] = useState("");
  const [listenPort, setListenPort] = useState("8080");
  const [hostname, setHostname] = useState("");
  const [pathPrefix, setPathPrefix] = useState("/");
  const [backendHost, setBackendHost] = useState("127.0.0.1");
  const [backendPort, setBackendPort] = useState("3000");
  const [backendType, setBackendType] = useState<"ip" | "dns">("ip");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (existingHttpListeners.length > 0) {
      setListenerMode("existing");
      setExistingListener(existingHttpListeners[0].metadata.name);
    } else {
      setListenerMode("new");
    }
  }, [open, existingHttpListeners.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const slug = serviceName.trim().toLowerCase();
    if (!NAME_PATTERN.test(slug)) {
      setError("服务名称仅支持小写字母、数字和连字符，且以字母或数字开头结尾");
      return;
    }

    const upstreamPortNum = Number(backendPort);
    if (!Number.isInteger(upstreamPortNum) || upstreamPortNum < 1 || upstreamPortNum > 65535) {
      setError("后端端口必须在 1 ~ 65535 之间");
      return;
    }

    if (!backendHost.trim()) {
      setError("请输入后端地址或域名");
      return;
    }

    const draftVersion = draftQuery.data?.resourceVersion;
    if (!draftVersion) {
      setError("正在加载草稿版本，请稍后再试");
      return;
    }

    const mutations: ObjectBatchMutation[] = [];
    let targetListenerName = existingListener;

    if (listenerMode === "new") {
      const portNum = Number(listenPort);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        setError("监听端口必须在 1 ~ 65535 之间");
        return;
      }
      targetListenerName = `http-${portNum}`;
      mutations.push({
        op: "upsert",
        object: {
          apiVersion: "esgw/v1alpha1",
          kind: "Listener",
          metadata: { name: targetListenerName },
          spec: { address: "0.0.0.0", port: portNum, protocol: "HTTP" },
        },
      });
    } else if (!targetListenerName) {
      setError("请选择一个入口 Listener");
      return;
    }

    const upstreamName = `${slug}-backend`;
    mutations.push({
      op: "upsert",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Upstream",
        metadata: { name: upstreamName },
        spec:
          backendType === "ip"
            ? {
                endpoints: [{ address: backendHost.trim(), port: upstreamPortNum, weight: 1 }],
                loadBalancer: { policy: "roundRobin" },
                connection: { connectTimeout: "5s" },
              }
            : {
                dns: { hostname: backendHost.trim(), port: upstreamPortNum, resolution: "logical" },
                loadBalancer: { policy: "roundRobin" },
                connection: { connectTimeout: "5s" },
              },
      },
    });

    const routeSpec: Record<string, unknown> = {
      listeners: [targetListenerName],
      rules: [
        {
          name: "default",
          match: { path: { prefix: pathPrefix.trim() || "/" } },
          backends: [{ upstream: upstreamName }],
          timeout: "15s",
        },
      ],
    };
    if (hostname.trim()) {
      routeSpec.hostnames = [hostname.trim()];
    }

    mutations.push({
      op: "upsert",
      object: {
        apiVersion: "esgw/v1alpha1",
        kind: "Route",
        metadata: { name: `${slug}-route` },
        spec: routeSpec,
      },
    });

    setSubmitting(true);
    try {
      await api.batchConfigObjects({
        expectedResourceVersion: draftVersion,
        mutations,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
      toast.success("反向代理草稿已生成", `已原子创建 ${mutations.length} 个配置对象，可前往发布中心生效`);
      onClose();
      navigate("/config/routes");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "创建失败，请检查配置");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="快速创建反向代理"
      description="一次原子提交自动生成 Listener、Upstream 与 Route，快速完成反向代理配置。"
      maxWidth="max-w-xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={submitting} onClick={handleSubmit}>
            <Sparkles className="h-4 w-4" />
            <span>生成反向代理配置</span>
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="wiz-name">服务标识名称</Label>
          <Input
            id="wiz-name"
            value={serviceName}
            onChange={(e) => setServiceName(e.target.value)}
            placeholder="例如：web、api、shop"
            required
          />
          <FieldHint>将自动生成 Route ({serviceName || "name"}-route) 与 Upstream ({serviceName || "name"}-backend)。</FieldHint>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="wiz-listener-mode">入口 Listener</Label>
            <Select
              id="wiz-listener-mode"
              value={listenerMode}
              onChange={(e) => setListenerMode(e.target.value as "existing" | "new")}
            >
              {existingHttpListeners.length > 0 && <option value="existing">复用已有 HTTP/HTTPS 入口</option>}
              <option value="new">新建 HTTP 监听端口</option>
            </Select>
          </div>

          {listenerMode === "existing" ? (
            <div>
              <Label htmlFor="wiz-existing-listener">选择已有 Listener</Label>
              <Select
                id="wiz-existing-listener"
                value={existingListener}
                onChange={(e) => setExistingListener(e.target.value)}
              >
                {existingHttpListeners.map((l) => {
                  const spec = l.spec as Record<string, unknown>;
                  return (
                    <option key={l.metadata.name} value={l.metadata.name}>
                      {l.metadata.name} ({String(spec.protocol)}:{String(spec.port)})
                    </option>
                  );
                })}
              </Select>
            </div>
          ) : (
            <div>
              <Label htmlFor="wiz-port">新建监听端口</Label>
              <Input
                id="wiz-port"
                type="number"
                min={1}
                max={65535}
                value={listenPort}
                onChange={(e) => setListenPort(e.target.value)}
                required
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="wiz-host">访问域名（可选）</Label>
            <Input
              id="wiz-host"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="留空则匹配所有域名 (*)"
            />
          </div>
          <div>
            <Label htmlFor="wiz-path">路径前缀</Label>
            <Input
              id="wiz-path"
              value={pathPrefix}
              onChange={(e) => setPathPrefix(e.target.value)}
              placeholder="/"
              required
            />
          </div>
        </div>

        <div className="pt-2 border-t border-line">
          <div className="text-xs font-semibold text-ink mb-3">后端服务目标</div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3">
              <Label htmlFor="wiz-backend-type">地址类型</Label>
              <Select
                id="wiz-backend-type"
                value={backendType}
                onChange={(e) => setBackendType(e.target.value as "ip" | "dns")}
              >
                <option value="ip">静态 IP</option>
                <option value="dns">DNS 域名</option>
              </Select>
            </div>
            <div className="sm:col-span-6">
              <Label htmlFor="wiz-backend-host">{backendType === "ip" ? "后端 IP 地址" : "后端域名"}</Label>
              <Input
                id="wiz-backend-host"
                value={backendHost}
                onChange={(e) => setBackendHost(e.target.value)}
                placeholder={backendType === "ip" ? "127.0.0.1" : "backend.internal"}
                required
              />
            </div>
            <div className="sm:col-span-3">
              <Label htmlFor="wiz-backend-port">后端端口</Label>
              <Input
                id="wiz-backend-port"
                type="number"
                min={1}
                max={65535}
                value={backendPort}
                onChange={(e) => setBackendPort(e.target.value)}
                required
              />
            </div>
          </div>
        </div>

        {error && <FieldError message={error} />}
      </form>
    </ModalDialog>
  );
}

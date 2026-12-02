import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Code2, FormInput, Save } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useConfigDraft, useConfigObjects } from "@/api/queries";
import { YamlEditor } from "@/components/editor/YamlEditor";
import {
  AlertBanner,
  Button,
  Card,
  CardContent,
  CardHeader,
  PageHeader,
  PageLoading,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { createDefaultObjectYaml, objectToYaml, parseConfigObjectYaml } from "@/lib/yaml-sync";
import { GatewayForm } from "./forms/GatewayForm";

export function GatewayPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();

  const draftQuery = useConfigDraft();
  const isNative = draftQuery.data?.sourceType === "native";
  const gatewaysQuery = useConfigObjects("Gateway", !isNative);
  const existing = gatewaysQuery.data?.items[0] ?? null;

  const [mode, setMode] = useState<"form" | "yaml">("form");
  const [yamlText, setYamlText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isNative || gatewaysQuery.isLoading) return;
    if (existing) {
      api
        .getConfigObjectYaml("Gateway", existing.metadata.name)
        .then(setYamlText)
        .catch(() => setYamlText(objectToYaml(existing)));
    } else {
      setYamlText(createDefaultObjectYaml("Gateway"));
    }
  }, [existing, isNative, gatewaysQuery.isLoading]);

  const parsed = parseConfigObjectYaml(yamlText);

  const handleSave = async () => {
    if (!parsed.ok || !parsed.object) {
      toast.error("YAML 语法无效", parsed.error);
      return;
    }
    setSaving(true);
    try {
      await api.putConfigObjectYaml(
        "Gateway",
        parsed.object.metadata.name || "default",
        yamlText,
        draftQuery.data?.resourceVersion,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
      toast.success("已保存 Gateway 全局设置");
    } catch (err) {
      toast.error("保存失败", err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (draftQuery.isLoading || gatewaysQuery.isLoading) return <PageLoading />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="全局设置 (Gateway)"
        description="配置网关实例级的访问日志、HTTP 默认参数与全局策略（metadata.name 固定为 default）。"
        actions={
          !isNative && (
            <Button variant="primary" loading={saving} onClick={() => void handleSave()}>
              <Save className="h-4 w-4" />
              <span>保存全局设置</span>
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
          <CardHeader>
            <div>
              <h2 className="text-base font-semibold text-ink">Gateway / default</h2>
              <p className="text-xs text-muted mt-0.5">
                {existing ? "已显式声明 Gateway 对象" : "当前使用隐式默认配置，点击保存将写入草稿"}
              </p>
            </div>
            <div className="inline-flex rounded-[7px] border border-line bg-surface-subtle p-0.5">
              <button
                type="button"
                onClick={() => {
                  if (!parsed.ok) {
                    toast.error("请先修复 YAML 语法错误");
                    return;
                  }
                  setMode("form");
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-[5px] inline-flex items-center gap-1.5 cursor-pointer ${
                  mode === "form" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
                }`}
              >
                <FormInput className="h-3.5 w-3.5" />
                <span>表单</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("yaml")}
                className={`px-2.5 py-1 text-xs font-medium rounded-[5px] inline-flex items-center gap-1.5 cursor-pointer ${
                  mode === "yaml" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>YAML</span>
              </button>
            </div>
          </CardHeader>
          <CardContent>
            {mode === "form" && parsed.ok && parsed.object ? (
              <GatewayForm
                object={parsed.object}
                yamlText={yamlText}
                onYamlChange={setYamlText}
              />
            ) : (
              <YamlEditor
                label="gateway.yaml"
                value={yamlText}
                onChange={setYamlText}
                minHeightClass="min-h-[380px]"
              />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

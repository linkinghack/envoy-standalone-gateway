import React, { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Code2, FormInput, Save, ShieldAlert, Trash2 } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useConfigDraft } from "@/api/queries";
import type { ConfigKind, ConfigObject, Diagnostic } from "@/api/types";
import { YamlEditor } from "@/components/editor/YamlEditor";
import { AlertBanner, Badge, Button, Drawer } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import {
  createDefaultObjectYaml,
  OBJECT_TEMPLATES,
  objectToYaml,
  parseConfigObjectYaml,
} from "@/lib/yaml-sync";

interface ConfigObjectDrawerProps {
  open: boolean;
  kind: ConfigKind;
  initialObject?: ConfigObject | null;
  onClose: () => void;
  renderForm?: (props: {
    object: ConfigObject;
    yamlText: string;
    onYamlChange: (nextYaml: string) => void;
    isNew: boolean;
  }) => React.ReactNode;
}

export function ConfigObjectDrawer({
  open,
  kind,
  initialObject,
  onClose,
  renderForm,
}: ConfigObjectDrawerProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const draftQuery = useConfigDraft();

  const isNew = !initialObject;
  const [mode, setMode] = useState<"form" | "yaml">(renderForm ? "form" : "yaml");
  const [yamlText, setYamlText] = useState("");
  const [loadingYaml, setLoadingYaml] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [conflictDetected, setConflictDetected] = useState(false);

  const hasForm = Boolean(renderForm);
  const initialObjectKey = initialObject ? `${initialObject.kind}:${initialObject.metadata.name}` : "";

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSaveError(null);
    setDiagnostics([]);
    setConflictDetected(false);
    setConfirmDelete(false);
    setMode(hasForm ? "form" : "yaml");

    if (initialObject) {
      setYamlText(objectToYaml(initialObject));
      setLoadingYaml(true);
      api
        .getConfigObjectYaml(kind, initialObject.metadata.name)
        .then((raw) => {
          if (!cancelled) setYamlText(raw);
        })
        .catch(() => {
          if (!cancelled) setYamlText(objectToYaml(initialObject));
        })
        .finally(() => {
          if (!cancelled) setLoadingYaml(false);
        });
    } else {
      setLoadingYaml(false);
      setYamlText(createDefaultObjectYaml(kind));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, initialObjectKey, hasForm]);

  const parsed = useMemo(() => parseConfigObjectYaml(yamlText), [yamlText]);

  const switchMode = (target: "form" | "yaml") => {
    if (target === "form" && !parsed.ok) {
      toast.error("无法切换到可视化表单", parsed.error ?? "请先修正 YAML 语法错误");
      return;
    }
    setMode(target);
  };

  const handleSave = async () => {
    setSaveError(null);
    setDiagnostics([]);
    setConflictDetected(false);

    const check = parseConfigObjectYaml(yamlText);
    if (!check.ok || !check.object) {
      setSaveError(check.error ?? "配置 YAML 格式无效");
      setMode("yaml");
      return;
    }
    const targetName = check.object.metadata.name.trim();
    if (!targetName) {
      setSaveError("请填写对象名称 (metadata.name)");
      return;
    }
    if (check.object.kind !== kind) {
      setSaveError(`当前编辑器的对象类型必须为 ${kind}`);
      return;
    }

    setSaving(true);
    try {
      await api.putConfigObjectYaml(
        kind,
        targetName,
        yamlText,
        draftQuery.data?.resourceVersion,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
      toast.success(isNew ? `已创建 ${kind} "${targetName}"` : `已保存 ${kind} "${targetName}"`);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "CONFLICT") {
          setConflictDetected(true);
        }
        setSaveError(err.message);
        setDiagnostics(err.details);
      } else {
        setSaveError("保存失败，请重试");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialObject) return;
    setDeleting(true);
    setSaveError(null);
    try {
      await api.deleteConfigObject(
        kind,
        initialObject.metadata.name,
        draftQuery.data?.resourceVersion,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
      toast.success(`已删除 ${kind} "${initialObject.metadata.name}"`);
      onClose();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "删除失败");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleReloadLatest = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.configDraft });
    await queryClient.invalidateQueries({ queryKey: ["config", "objects"] });
    if (initialObject) {
      const raw = await api.getConfigObjectYaml(kind, initialObject.metadata.name);
      setYamlText(raw);
    }
    setConflictDetected(false);
    setSaveError(null);
    toast.info("已重新加载最新草稿版本");
  };

  const templates = OBJECT_TEMPLATES[kind] ?? [];

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={isNew ? `新建 ${kind}` : `编辑 ${kind} · ${initialObject.metadata.name}`}
      subtitle={`apiVersion: esgw/v1alpha1 · ${mode === "form" ? "可视化表单（与 YAML AST 实时同步）" : "YAML 源码视图"}`}
      headerExtra={
        renderForm && (
          <div className="inline-flex rounded-[7px] border border-line bg-surface-subtle p-0.5">
            <button
              type="button"
              onClick={() => switchMode("form")}
              className={`px-2.5 py-1 text-xs font-medium rounded-[5px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === "form" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
              }`}
            >
              <FormInput className="h-3.5 w-3.5" />
              <span>表单</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode("yaml")}
              className={`px-2.5 py-1 text-xs font-medium rounded-[5px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                mode === "yaml" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>YAML</span>
            </button>
          </div>
        )
      }
      footer={
        <>
          <div>
            {!isNew && !confirmDelete && (
              <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4" />
                <span>删除对象</span>
              </Button>
            )}
            {!isNew && confirmDelete && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-danger font-medium">确认删除此对象？</span>
                <Button size="sm" variant="danger" loading={deleting} onClick={() => void handleDelete()}>
                  确认删除
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  取消
                </Button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <Button variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" loading={saving} onClick={() => void handleSave()}>
              <Save className="h-4 w-4" />
              <span>{isNew ? "创建并写入草稿" : "保存至草稿"}</span>
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {/* Starter templates when creating */}
        {isNew && templates.length > 1 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">快速套用场景模板</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setYamlText(createDefaultObjectYaml(kind, tpl.id))}
                  className="text-left p-3 rounded-[7px] border border-line hover:border-primary/50 hover:bg-primary-soft/50 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-ink">{tpl.label}</div>
                  <div className="text-[11px] text-muted mt-0.5 line-clamp-2">{tpl.description}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {saveError && (
          <AlertBanner
            tone="danger"
            title={conflictDetected ? "草稿版本冲突 (409)" : "保存失败"}
            action={
              conflictDetected ? (
                <Button size="sm" variant="secondary" onClick={() => void handleReloadLatest()}>
                  重新加载最新草稿
                </Button>
              ) : undefined
            }
          >
            <div>{saveError}</div>
            {diagnostics.length > 0 && (
              <ul className="mt-1.5 list-disc pl-4 space-y-0.5 text-xs">
                {diagnostics.map((d, i) => (
                  <li key={i}>
                    <span className="font-mono">[{d.stage}]</span> {d.message}
                  </li>
                ))}
              </ul>
            )}
          </AlertBanner>
        )}

        {parsed.hasEscapeHatch && mode === "form" && (
          <AlertBanner tone="warning" title="包含高级原生扩展 (envoyPatch)">
            <p className="text-xs">
              此对象包含原生 Envoy Patch，在表单视图保存时将无损保留；如需修改 Patch 内容，请切换至 YAML 视图。
            </p>
            {parsed.escapeHatchYaml && (
              <pre className="mt-2 p-2.5 rounded bg-rail text-slate-200 text-xs font-mono overflow-x-auto">
                {parsed.escapeHatchYaml}
              </pre>
            )}
          </AlertBanner>
        )}

        {loadingYaml ? (
          <div className="py-12 text-center text-sm text-muted">正在加载 YAML 源码...</div>
        ) : mode === "form" && renderForm && parsed.ok && parsed.object ? (
          renderForm({
            object: parsed.object,
            yamlText,
            onYamlChange: setYamlText,
            isNew,
          })
        ) : (
          <div className="space-y-3">
            {!parsed.ok && renderForm && (
              <div className="flex items-center gap-2 text-xs text-warning">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>YAML 解析修复后即可切换回可视化表单视图。</span>
                <Badge tone="warning" mono>
                  S3 YAML-only
                </Badge>
              </div>
            )}
            <YamlEditor
              label={`${kind.toLowerCase()}.yaml`}
              value={yamlText}
              onChange={setYamlText}
              diagnostics={diagnostics}
              minHeightClass="min-h-[460px]"
            />
          </div>
        )}
      </div>
    </Drawer>
  );
}

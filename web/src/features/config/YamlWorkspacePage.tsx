import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileCode2, FilePlus2, Save, Trash2, CheckCircle2 } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useConfigDraft } from "@/api/queries";
import type { DeliveryMode, Diagnostic, DraftFile } from "@/api/types";
import { YamlEditor } from "@/components/editor/YamlEditor";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  PageHeader,
  PageLoading,
  Select,
  Tabs,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { downloadTextFile } from "@/lib/utils";

const DEFAULT_NATIVE_YAML = `static_resources:
  listeners: []
  clusters: []
`;

export function YamlWorkspacePage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const draftQuery = useConfigDraft();

  const [activeTab, setActiveTab] = useState<"files" | "compiled">("files");
  const [sourceType, setSourceType] = useState<"protocol" | "native">("protocol");
  const [files, setFiles] = useState<DraftFile[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [newFileName, setNewFileName] = useState("");
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [compiledMode, setCompiledMode] = useState<DeliveryMode>("xds");

  useEffect(() => {
    if (!draftQuery.data) return;
    setSourceType(draftQuery.data.sourceType);
    const loadedFiles = draftQuery.data.files.length > 0
      ? draftQuery.data.files
      : [
          {
            path: draftQuery.data.sourceType === "native" ? "native.yaml" : "config.d/10-main.yaml",
            content: draftQuery.data.sourceType === "native" ? DEFAULT_NATIVE_YAML : "",
          },
        ];
    setFiles(loadedFiles);
    setSelectedPath((prev) =>
      loadedFiles.some((f) => f.path === prev) ? prev : loadedFiles[0].path,
    );
  }, [draftQuery.data]);

  const compiledQuery = useQuery({
    queryKey: queryKeys.compiledConfig(compiledMode),
    queryFn: () => api.getCompiledConfig(compiledMode),
    enabled: activeTab === "compiled",
    retry: false,
  });

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const handleFileContentChange = (nextContent: string) => {
    if (!activeFile) return;
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, content: nextContent } : f)),
    );
  };

  const handleAddFile = () => {
    const clean = newFileName.trim().replace(/^\/+/, "");
    if (!clean) return;
    const path = clean.startsWith("config.d/") ? clean : `config.d/${clean}`;
    const finalPath = path.endsWith(".yaml") || path.endsWith(".yml") ? path : `${path}.yaml`;
    if (files.some((f) => f.path === finalPath)) {
      toast.error("文件已存在");
      return;
    }
    const nextFile: DraftFile = { path: finalPath, content: "" };
    setFiles((prev) => [...prev, nextFile]);
    setSelectedPath(finalPath);
    setNewFileName("");
  };

  const handleDeleteFile = (path: string) => {
    if (files.length <= 1) {
      toast.error("至少保留一个配置文件");
      return;
    }
    const next = files.filter((f) => f.path !== path);
    setFiles(next);
    if (selectedPath === path) {
      setSelectedPath(next[0].path);
    }
  };

  const handleSwitchSourceType = (nextType: "protocol" | "native") => {
    setSourceType(nextType);
    if (nextType === "native") {
      const existingNative = files.find((f) => f.path === "native.yaml");
      const nextFiles = [existingNative ?? { path: "native.yaml", content: DEFAULT_NATIVE_YAML }];
      setFiles(nextFiles);
      setSelectedPath("native.yaml");
    } else if (files.every((f) => f.path === "native.yaml")) {
      const nextFiles = [{ path: "config.d/10-main.yaml", content: "" }];
      setFiles(nextFiles);
      setSelectedPath("config.d/10-main.yaml");
    }
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    setDiagnostics([]);
    try {
      await api.replaceConfigDraft({
        sourceType,
        expectedResourceVersion: draftQuery.data?.resourceVersion,
        files,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
        queryClient.invalidateQueries({ queryKey: ["config", "compiled"] }),
      ]);
      toast.success("草稿文件已保存");
    } catch (err) {
      if (err instanceof ApiError) {
        toast.error("保存草稿失败", err.message);
        setDiagnostics(err.details);
      } else {
        toast.error("保存草稿失败");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleValidate = async () => {
    setValidating(true);
    setDiagnostics([]);
    try {
      const res = await api.validateConfig({ mode: compiledMode });
      setDiagnostics(res.results);
      if (res.ok) {
        toast.success("编译校验通过", `IR 版本：${res.irVersion ?? "—"}`);
      } else {
        toast.error("校验存在错误", res.results[0]?.message);
      }
    } catch (err) {
      toast.error("校验失败", err instanceof ApiError ? err.message : undefined);
    } finally {
      setValidating(false);
    }
  };

  if (draftQuery.isLoading) return <PageLoading />;

  const compiledJson = compiledQuery.data ? JSON.stringify(compiledQuery.data, null, 2) : "";

  return (
    <div className="space-y-5">
      <PageHeader
        title="YAML 与专家工作区"
        description="直接编辑多文件抽象协议草稿、编写原生 Envoy Static 配置（专家模式），或查看与导出确定性编译产物。"
        meta={
          <Badge tone={sourceType === "native" ? "warning" : "primary"} mono>
            sourceType: {sourceType}
          </Badge>
        }
        actions={
          activeTab === "files" ? (
            <>
              <Button variant="secondary" loading={validating} onClick={() => void handleValidate()}>
                <CheckCircle2 className="h-4 w-4" />
                <span>编译校验</span>
              </Button>
              <Button variant="primary" loading={saving} onClick={() => void handleSaveDraft()}>
                <Save className="h-4 w-4" />
                <span>保存全部文件</span>
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              disabled={!compiledJson}
              onClick={() => downloadTextFile(`esgw-compiled-${compiledMode}.json`, compiledJson, "application/json")}
            >
              <Download className="h-4 w-4" />
              <span>导出 IR JSON</span>
            </Button>
          )
        }
      />

      <Tabs
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: "files", label: "草稿源码与专家模式", count: files.length },
          { id: "compiled", label: "编译产物 (Envoy IR / SourceMap)" },
        ]}
      />

      {activeTab === "files" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* File tree & source mode */}
          <Card raised className="lg:col-span-4">
            <CardHeader>
              <span className="text-sm font-semibold text-ink">草稿工作模式</span>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSwitchSourceType("protocol")}
                  className={`p-2.5 rounded-[7px] border text-left text-xs cursor-pointer ${
                    sourceType === "protocol"
                      ? "border-primary bg-primary-soft text-ink font-semibold"
                      : "border-line text-muted hover:text-ink"
                  }`}
                >
                  <div>抽象协议 (protocol)</div>
                  <div className="text-[11px] font-normal text-muted mt-0.5">支持表单与多文件</div>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSourceType("native")}
                  className={`p-2.5 rounded-[7px] border text-left text-xs cursor-pointer ${
                    sourceType === "native"
                      ? "border-warning bg-warning-soft text-ink font-semibold"
                      : "border-line text-muted hover:text-ink"
                  }`}
                >
                  <div>原生 Static (native)</div>
                  <div className="text-[11px] font-normal text-muted mt-0.5">专家直接编写 Envoy 配置</div>
                </button>
              </div>

              <div className="border-t border-line pt-3 space-y-2">
                <div className="text-xs font-medium text-muted">配置文件列表</div>
                <div className="space-y-1">
                  {files.map((file) => (
                    <div
                      key={file.path}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] text-xs font-mono cursor-pointer ${
                        activeFile?.path === file.path
                          ? "bg-primary-soft text-primary-strong font-medium"
                          : "hover:bg-surface-subtle text-ink"
                      }`}
                      onClick={() => setSelectedPath(file.path)}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 truncate">
                        <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{file.path}</span>
                      </span>
                      {sourceType === "protocol" && files.length > 1 && (
                        <button
                          type="button"
                          aria-label={`删除 ${file.path}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteFile(file.path);
                          }}
                          className="text-muted hover:text-danger p-0.5 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {sourceType === "protocol" && (
                  <div className="flex items-center gap-2 pt-2">
                    <Input
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="20-routes.yaml"
                      className="h-8 text-xs font-mono"
                    />
                    <Button size="sm" variant="secondary" onClick={handleAddFile}>
                      <FilePlus2 className="h-3.5 w-3.5" />
                      <span>新建</span>
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Code Editor */}
          <div className="lg:col-span-8 space-y-3">
            {activeFile && (
              <YamlEditor
                label={activeFile.path}
                value={activeFile.content}
                onChange={handleFileContentChange}
                diagnostics={diagnostics}
                minHeightClass="min-h-[500px]"
              />
            )}
          </div>
        </div>
      )}

      {activeTab === "compiled" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted">编译目标模式：</span>
              <Select
                aria-label="编译目标模式"
                value={compiledMode}
                onChange={(e) => setCompiledMode(e.target.value as DeliveryMode)}
                className="w-40 h-9 text-xs font-mono"
              >
                <option value="xds">xds (ADS 快照)</option>
                <option value="static">static (静态配置)</option>
              </Select>
            </div>
            {compiledQuery.data?.version && (
              <Badge tone="healthy" mono>
                IR Version: {String(compiledQuery.data.version)}
              </Badge>
            )}
          </div>

          {compiledQuery.isLoading ? (
            <PageLoading label="正在编译当前草稿..." />
          ) : compiledQuery.isError ? (
            <AlertBanner tone="danger" title="当前草稿编译失败，无法生成产物">
              {compiledQuery.error instanceof ApiError
                ? compiledQuery.error.message
                : "请先修复草稿配置错误后再查看编译产物。"}
            </AlertBanner>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {compiledQuery.data?.sourceMap && compiledQuery.data.sourceMap.length > 0 && (
                <Card raised className="lg:col-span-4">
                  <CardHeader>
                    <span className="text-sm font-semibold text-ink">
                      资源映射 (SourceMap · {compiledQuery.data.sourceMap.length})
                    </span>
                  </CardHeader>
                  <CardContent className="p-0 max-h-[520px] overflow-y-auto divide-y divide-line text-xs">
                    {compiledQuery.data.sourceMap.map((entry, idx) => (
                      <div key={idx} className="px-4 py-2.5 space-y-0.5">
                        <div className="font-mono font-medium text-ink break-all">{entry.resource}</div>
                        <div className="text-muted font-mono">
                          {entry.kind}/{entry.name}
                          {entry.file ? ` · ${entry.file}` : ""}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              <div
                className={
                  compiledQuery.data?.sourceMap?.length ? "lg:col-span-8" : "lg:col-span-12"
                }
              >
                <YamlEditor
                  label={`compiled-${compiledMode}.json`}
                  value={compiledJson}
                  readOnly
                  validateYamlSyntax={false}
                  minHeightClass="min-h-[520px]"
                  ariaLabel="编译产物 JSON 查看器"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

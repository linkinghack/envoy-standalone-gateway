import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  GitCompare,
  History,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useConfigDraft, useConfigStatus } from "@/api/queries";
import type { PreviewResult, PublishRun, Version } from "@/api/types";
import { ResourceDiffList, SourceDiffList } from "@/components/editor/DiffViewer";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Input,
  Label,
  ModalDialog,
  PageHeader,
  PageLoading,
  Select,
  Tabs,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { downloadTextFile, shortHash } from "@/lib/utils";

function runTone(state: string): "healthy" | "warning" | "danger" | "primary" | "neutral" {
  switch (state) {
    case "EFFECTIVE":
    case "VALIDATED":
      return "healthy";
    case "CONFIRMING":
    case "PUBLISHING":
    case "VALIDATING":
      return "primary";
    case "TIMEOUT":
      return "warning";
    case "VALIDATE_FAILED":
    case "PUBLISH_FAILED":
      return "danger";
    default:
      return "neutral";
  }
}

export function ReleasesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<"publish" | "versions" | "runs">("publish");
  const [diffView, setDiffView] = useState<"source" | "resources">("source");
  const [envoyValidate, setEnvoyValidate] = useState(false);
  const [publishMessage, setPublishMessage] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [activeRunId, setActiveRunId] = useState<number | null>(null);

  // Version diff & rollback state
  const [compareFrom, setCompareFrom] = useState<number | "">("");
  const [compareTo, setCompareTo] = useState<number | "">("");
  const [compareView, setCompareView] = useState<"source" | "resources">("source");
  const [rollbackTarget, setRollbackTarget] = useState<Version | null>(null);
  const [rollbackPublishNow, setRollbackPublishNow] = useState(false);
  const [rollbackForce, setRollbackForce] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);

  const draftQuery = useConfigDraft();
  const statusQuery = useConfigStatus(activeRunId ? 1500 : 10000);
  const versionsQuery = useQuery({
    queryKey: queryKeys.configVersions,
    queryFn: () => api.listConfigVersions({ limit: 100, offset: 0 }),
  });
  const runsQuery = useQuery({
    queryKey: queryKeys.publishRuns,
    queryFn: () => api.listPublishRuns({ limit: 50, offset: 0 }),
    refetchInterval: activeRunId ? 1500 : 15000,
  });

  const activeRunQuery = useQuery({
    queryKey: ["config", "publish-run", activeRunId],
    queryFn: () => api.getPublishRun(activeRunId!),
    enabled: activeRunId !== null,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      if (state === "EFFECTIVE" || state === "TIMEOUT" || state === "PUBLISH_FAILED" || state === "VALIDATE_FAILED") {
        return false;
      }
      return 1200;
    },
  });

  // Refresh versions & status when active run reaches terminal state
  useEffect(() => {
    const state = activeRunQuery.data?.state;
    if (state === "EFFECTIVE" || state === "TIMEOUT" || state === "PUBLISH_FAILED") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.configStatus });
      void queryClient.invalidateQueries({ queryKey: queryKeys.configVersions });
      void queryClient.invalidateQueries({ queryKey: queryKeys.publishRuns });
      void queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary });
      void queryClient.invalidateQueries({ queryKey: queryKeys.statusSummary });
    }
  }, [activeRunQuery.data?.state, queryClient]);

  const runPreview = async (useEnvoyValidate = envoyValidate) => {
    const rv = draftQuery.data?.resourceVersion;
    if (!rv) return;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const res = await api.previewConfig({
        expectedResourceVersion: rv,
        envoyValidate: useEnvoyValidate,
      });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof ApiError ? err.message : "预览生成失败");
    } finally {
      setPreviewing(false);
    }
  };

  // Automatically preview when draft resourceVersion changes on the publish tab
  useEffect(() => {
    if (activeTab === "publish" && draftQuery.data?.resourceVersion) {
      void runPreview(envoyValidate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftQuery.data?.resourceVersion, activeTab]);

  const handlePublish = async () => {
    if (!preview || !preview.ok) {
      toast.error("请先确保草稿校验通过");
      return;
    }
    const msg = publishMessage.trim() || "通过控制台发布配置";
    setPublishing(true);
    try {
      const result = await api.publishConfig({
        message: msg,
        expectedResourceVersion: preview.draftResourceVersion,
        previewToken: preview.previewToken,
        envoyValidate,
      });
      setActiveRunId(result.run.id);
      setPublishMessage("");
      toast.success(`版本 v${result.version.id} 已提交发布`, "正在等待 Envoy 数据面生效确认...");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configVersions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.publishRuns }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
    } catch (err) {
      if (err instanceof ApiError) {
        toast.error(err.code === "NO_CHANGES" ? "无有效配置变更" : "发布失败", err.message);
      } else {
        toast.error("发布失败");
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleRecheck = async (run: PublishRun) => {
    try {
      const updated = await api.recheckPublishRun(run.id);
      setActiveRunId(updated.id);
      toast.info(`已重新触发发布单 #${run.id} 的数据面确认`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.publishRuns });
    } catch (err) {
      toast.error("重新确认失败", err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleExportStaticYaml = async (versionId: number) => {
    try {
      const yaml = await api.getConfigVersionCompiledStaticYaml(versionId);
      downloadTextFile(`esgw-v${versionId}-static.yaml`, yaml, "application/yaml;charset=utf-8");
      toast.success(`已导出 v${versionId} 的 Envoy Static YAML`);
    } catch (err) {
      toast.error("导出失败", err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setRollingBack(true);
    try {
      const res = await api.rollbackConfigVersion(rollbackTarget.id, {
        publish: rollbackPublishNow,
        force: rollbackForce,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.configDraft }),
        queryClient.invalidateQueries({ queryKey: ["config", "objects"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configStatus }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configVersions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.publishRuns }),
        queryClient.invalidateQueries({ queryKey: queryKeys.configDiffSummary }),
      ]);
      if ("run" in res && res.run) {
        setActiveRunId(res.run.id);
        toast.success(`已直接回滚至 v${rollbackTarget.id} 并触发发布 v${res.version.id}`);
        setActiveTab("publish");
      } else {
        toast.success(`已将 v${rollbackTarget.id} 载入当前草稿`, "请检查变更后手动发布");
        setActiveTab("publish");
      }
      setRollbackTarget(null);
      setRollbackForce(false);
    } catch (err) {
      toast.error("回滚失败", err instanceof ApiError ? err.message : undefined);
    } finally {
      setRollingBack(false);
    }
  };

  const versionDiffSourceQuery = useQuery({
    queryKey: ["version-diff-source", compareTo, compareFrom],
    queryFn: () => api.getConfigVersionDiffSource(Number(compareTo), Number(compareFrom)),
    enabled: compareFrom !== "" && compareTo !== "" && compareFrom !== compareTo && compareView === "source",
  });

  const versionDiffResQuery = useQuery({
    queryKey: ["version-diff-resources", compareTo, compareFrom],
    queryFn: () => api.getConfigVersionDiffResources(Number(compareTo), Number(compareFrom)),
    enabled: compareFrom !== "" && compareTo !== "" && compareFrom !== compareTo && compareView === "resources",
  });

  const versions = versionsQuery.data?.items ?? [];
  const runs = runsQuery.data?.items ?? [];
  const configStatus = statusQuery.data;
  const activeRun = activeRunQuery.data;

  const hasChanges =
    (preview?.sourceDiff?.files ?? []).some((f) => f.status !== "unchanged") ||
    (preview?.resourceDiff?.changes?.length ?? 0) > 0 ||
    !configStatus?.effective;

  return (
    <div className="space-y-5">
      <PageHeader
        title="发布中心"
        description="所有配置修改均在草稿中累积；发布前执行全量编译校验与差异预览，原子下发后自动跟踪 Envoy 生效确认。"
        actions={
          <Button
            variant="secondary"
            loading={previewing}
            onClick={() => void runPreview(envoyValidate)}
          >
            <RefreshCw className="h-4 w-4" />
            <span>重新校验与预览</span>
          </Button>
        }
      />

      {/* Current published vs effective strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] font-mono uppercase text-muted">最新发布版本</div>
            <div className="mt-1 flex items-center justify-between">
              <span className="text-xl font-mono font-semibold text-ink">
                {configStatus?.published ? `v${configStatus.published.id}` : "尚未发布"}
              </span>
              {configStatus?.published && (
                <Badge tone="neutral" mono>{configStatus.published.state}</Badge>
              )}
            </div>
            <div className="text-xs text-muted truncate mt-1">
              {configStatus?.published?.message || "—"}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] font-mono uppercase text-muted">数据面确认生效版本</div>
            <div className="mt-1 flex items-center justify-between">
              <span className="text-xl font-mono font-semibold text-ink">
                {configStatus?.effective ? `v${configStatus.effective.id}` : "未确认"}
              </span>
              {configStatus?.effective && (
                <Badge tone="healthy" mono>EFFECTIVE</Badge>
              )}
            </div>
            <div className="text-xs font-mono text-muted mt-1">
              IR {shortHash(configStatus?.effective?.irVersion, 12)}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-[11px] font-mono uppercase text-muted">下发引擎状态</div>
            <div className="mt-1 flex items-center justify-between">
              <span className="text-xl font-mono font-semibold uppercase text-ink">
                {configStatus?.delivery?.mode ?? "xds"}
              </span>
              <Badge tone={configStatus?.delivery?.state === "confirmed" ? "healthy" : "primary"} mono>
                {configStatus?.delivery?.state ?? "idle"}
              </Badge>
            </div>
            <div className="text-xs text-muted mt-1">
              草稿哈希 <span className="font-mono">{shortHash(draftQuery.data?.resourceVersion, 10)}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Live publish confirmation banner */}
      {activeRun && (
        <AlertBanner
          tone={
            activeRun.state === "EFFECTIVE"
              ? "healthy"
              : activeRun.state === "TIMEOUT"
                ? "warning"
                : activeRun.state === "PUBLISH_FAILED" || activeRun.state === "VALIDATE_FAILED"
                  ? "danger"
                  : "info"
          }
          title={`发布单 #${activeRun.id}（版本 v${activeRun.versionId ?? "?"}）状态：${activeRun.state}`}
          action={
            activeRun.state === "TIMEOUT" ? (
              <Button size="sm" variant="primary" onClick={() => void handleRecheck(activeRun)}>
                重新确认生效
              </Button>
            ) : undefined
          }
        >
          {activeRun.state === "EFFECTIVE"
            ? "Envoy 已确认加载并生效新配置。"
            : activeRun.state === "CONFIRMING" || activeRun.state === "PUBLISHING"
              ? "已原子下发，正在等待 Envoy ACK / config_dump 生效确认..."
              : activeRun.state === "TIMEOUT"
                ? "等待数据面确认超时（不会自动回滚）。可排查 Envoy 连通性后点击重新确认。"
                : "发布执行异常，请查看下方诊断信息。"}
        </AlertBanner>
      )}

      <Tabs
        active={activeTab}
        onChange={setActiveTab}
        items={[
          { id: "publish", label: "变更预览与发布" },
          { id: "versions", label: "版本历史与回滚", count: versions.length },
          { id: "runs", label: "发布执行记录", count: runs.length },
        ]}
      />

      {/* Tab 1: Preview & Publish */}
      {activeTab === "publish" && (
        <div className="space-y-5">
          {previewError && (
            <AlertBanner tone="danger" title="无法生成发布预览">
              {previewError}
            </AlertBanner>
          )}

          {previewing && !preview ? (
            <PageLoading label="正在编译校验草稿并计算差异..." />
          ) : preview ? (
            <>
              {/* Validation & Publish Action Card */}
              <Card raised>
                <CardHeader>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    {preview.ok ? (
                      <Badge tone="healthy">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        校验通过
                      </Badge>
                    ) : (
                      <Badge tone="danger">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        校验存在阻塞错误
                      </Badge>
                    )}
                    <span className="text-xs font-mono text-muted">
                      目标 IR: {shortHash(preview.target.irVersion, 12)} · 模式 {preview.mode}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono text-muted tabular-nums">
                    <span>L:{preview.target.counts.listeners}</span>
                    <span>R:{preview.target.counts.routes}</span>
                    <span>C:{preview.target.counts.clusters}</span>
                    <span>E:{preview.target.counts.endpoints}</span>
                    <span>S:{preview.target.counts.secrets}</span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Diagnostics */}
                  {preview.diagnostics.length > 0 && (
                    <div className="space-y-1.5">
                      {preview.diagnostics.map((d, idx) => (
                        <div
                          key={idx}
                          className={`p-3 rounded-[7px] border text-xs flex items-start gap-2 ${
                            d.severity === "warning"
                              ? "bg-warning-soft border-warning/30 text-ink"
                              : "bg-danger-soft border-danger/30 text-danger"
                          }`}
                        >
                          <span className="font-mono font-semibold shrink-0">[{d.stage}]</span>
                          <div className="min-w-0">
                            {d.source && typeof d.source.kind === "string" && (
                              <span className="font-mono mr-1.5 text-ink">
                                {String(d.source.kind)}/{String(d.source.name ?? "")}
                                {typeof d.source.path === "string" ? ` (${d.source.path})` : ""}
                              </span>
                            )}
                            <span>{d.message}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Publish form */}
                  <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-2 border-t border-line">
                    <div className="flex-1">
                      <Label htmlFor="publish-message">发布说明 (Change Message)</Label>
                      <Input
                        id="publish-message"
                        value={publishMessage}
                        onChange={(e) => setPublishMessage(e.target.value)}
                        placeholder="描述本次配置变更内容，例如：新增 api.example.com 路由与限流策略"
                        maxLength={500}
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-muted h-10 px-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={envoyValidate}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setEnvoyValidate(next);
                          void runPreview(next);
                        }}
                      />
                      <span>附带 Envoy 终检 (F7)</span>
                    </label>
                    <Button
                      variant="primary"
                      size="md"
                      loading={publishing}
                      disabled={!preview.ok || !hasChanges}
                      onClick={() => void handlePublish()}
                    >
                      <Rocket className="h-4 w-4" />
                      <span>确认发布至 Envoy</span>
                    </Button>
                  </div>

                  {!hasChanges && preview.ok && (
                    <p className="text-xs text-muted flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-healthy" />
                      当前草稿与已生效版本完全一致，无需重复发布。
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Diff Viewer Card */}
              <Card raised>
                <CardHeader>
                  <div className="text-sm font-semibold text-ink">
                    变更差异对比（相对当前生效版本 {preview.effectiveVersionId ? `v${preview.effectiveVersionId}` : "初始基线"}）
                  </div>
                  <div className="inline-flex rounded-[7px] border border-line bg-surface-subtle p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setDiffView("source")}
                      className={`px-3 py-1 rounded-[5px] cursor-pointer font-medium ${
                        diffView === "source" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      配置文件 Diff
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiffView("resources")}
                      className={`px-3 py-1 rounded-[5px] cursor-pointer font-medium ${
                        diffView === "resources" ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Envoy 资源 Diff ({preview.resourceDiff.changes.length})
                    </button>
                  </div>
                </CardHeader>
                <CardContent>
                  {diffView === "source" ? (
                    <SourceDiffList files={preview.sourceDiff.files} />
                  ) : (
                    <ResourceDiffList changes={preview.resourceDiff.changes} />
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* Tab 2: Versions & Rollback */}
      {activeTab === "versions" && (
        <div className="space-y-5">
          {/* Version compare toolbar */}
          {versions.length >= 2 && (
            <Card>
              <CardContent className="p-4 flex flex-wrap items-end gap-3">
                <div>
                  <Label>基线版本 (From)</Label>
                  <Select
                    value={compareFrom}
                    onChange={(e) => setCompareFrom(e.target.value ? Number(e.target.value) : "")}
                    className="w-36 h-9 text-xs font-mono"
                  >
                    <option value="">选择版本</option>
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        v{v.id} ({shortHash(v.irVersion, 6)})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>目标版本 (To)</Label>
                  <Select
                    value={compareTo}
                    onChange={(e) => setCompareTo(e.target.value ? Number(e.target.value) : "")}
                    className="w-36 h-9 text-xs font-mono"
                  >
                    <option value="">选择版本</option>
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        v{v.id} ({shortHash(v.irVersion, 6)})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>对比维度</Label>
                  <Select
                    value={compareView}
                    onChange={(e) => setCompareView(e.target.value as "source" | "resources")}
                    className="w-40 h-9 text-xs"
                  >
                    <option value="source">配置文件源码</option>
                    <option value="resources">编译 Envoy 资源</option>
                  </Select>
                </div>
                <div className="text-xs text-muted pb-2 flex items-center gap-1.5">
                  <GitCompare className="h-3.5 w-3.5" />
                  <span>选择任意两个不可变版本进行历史对比</span>
                </div>
              </CardContent>
            </Card>
          )}

          {compareFrom !== "" && compareTo !== "" && compareFrom !== compareTo && (
            <Card raised>
              <CardHeader>
                <span className="text-sm font-semibold font-mono text-ink">
                  版本对比：v{compareFrom} → v{compareTo}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setCompareFrom("");
                    setCompareTo("");
                  }}
                >
                  关闭对比
                </Button>
              </CardHeader>
              <CardContent>
                {compareView === "source" ? (
                  versionDiffSourceQuery.isLoading ? (
                    <PageLoading label="正在对比版本源码..." />
                  ) : (
                    <SourceDiffList files={versionDiffSourceQuery.data?.files ?? []} />
                  )
                ) : versionDiffResQuery.isLoading ? (
                  <PageLoading label="正在对比编译资源..." />
                ) : (
                  <ResourceDiffList changes={versionDiffResQuery.data?.changes ?? []} />
                )}
              </CardContent>
            </Card>
          )}

          <Card raised>
            {versionsQuery.isLoading ? (
              <PageLoading label="正在加载版本历史..." />
            ) : versions.length === 0 ? (
              <EmptyState
                icon={<History className="h-5 w-5" />}
                title="暂无已发布版本"
                description="完成首次草稿发布后，所有历史不可变版本都将保留在此，随时可对比或一键回滚。"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                      <th className="py-3 px-4">版本</th>
                      <th className="py-3 px-4">状态</th>
                      <th className="py-3 px-4">发布说明</th>
                      <th className="py-3 px-4">IR / 模式</th>
                      <th className="py-3 px-4">发布者与时间</th>
                      <th className="py-3 px-4 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-sm">
                    {versions.map((ver) => (
                      <tr key={ver.id} className="hover:bg-primary-soft/25">
                        <td className="py-3.5 px-4 font-mono font-semibold text-ink">
                          v{ver.id}
                          {ver.rollbackOf && (
                            <span className="ml-1.5 text-[11px] text-muted font-normal">
                              (回滚自 v{ver.rollbackOf})
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge
                            tone={ver.state === "effective" ? "healthy" : "neutral"}
                            mono
                          >
                            {ver.state}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-ink max-w-md truncate" title={ver.message}>
                          {ver.message || "—"}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-muted">
                          {shortHash(ver.irVersion, 10)} · {ver.mode}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-muted tabular-nums">
                          <div>{ver.author}</div>
                          <div>{formatDateTime(ver.createdAt)}</div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void handleExportStaticYaml(ver.id)}
                              title="导出 Envoy Static YAML"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>YAML</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setRollbackTarget(ver);
                                setRollbackPublishNow(false);
                                setRollbackForce(false);
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>回滚</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Tab 3: Publish Runs */}
      {activeTab === "runs" && (
        <Card raised>
          {runsQuery.isLoading ? (
            <PageLoading label="正在加载发布执行记录..." />
          ) : runs.length === 0 ? (
            <EmptyState
              icon={<Rocket className="h-5 w-5" />}
              title="暂无发布执行记录"
              description="每次发布操作都会生成持久化状态机记录，追踪校验、下发与 Envoy 生效确认全过程。"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                    <th className="py-3 px-4">执行单 ID</th>
                    <th className="py-3 px-4">版本</th>
                    <th className="py-3 px-4">状态</th>
                    <th className="py-3 px-4">触发人</th>
                    <th className="py-3 px-4">更新时间</th>
                    <th className="py-3 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {runs.map((run) => (
                    <tr key={run.id} className="hover:bg-primary-soft/25">
                      <td className="py-3.5 px-4 font-mono text-ink">#{run.id}</td>
                      <td className="py-3.5 px-4 font-mono text-ink">
                        {run.versionId ? `v${run.versionId}` : "—"}
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge tone={runTone(run.state)} mono>
                          {run.state}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-muted">{run.triggerBy}</td>
                      <td className="py-3.5 px-4 text-xs text-muted tabular-nums">
                        {formatRelativeTime(run.updatedAt)} ({formatDateTime(run.updatedAt)})
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {run.state === "TIMEOUT" && (
                          <Button size="sm" variant="primary" onClick={() => void handleRecheck(run)}>
                            重新确认
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Rollback Confirmation Modal */}
      <ModalDialog
        open={rollbackTarget !== null}
        onClose={() => setRollbackTarget(null)}
        title={rollbackTarget ? `回滚至历史版本 v${rollbackTarget.id}` : "回滚版本"}
        description={rollbackTarget?.message || "请选择回滚执行方式"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRollbackTarget(null)}>
              取消
            </Button>
            <Button variant="primary" loading={rollingBack} onClick={() => void handleConfirmRollback()}>
              <RotateCcw className="h-4 w-4" />
              <span>{rollbackPublishNow ? "立即回滚并发布" : "载入至当前草稿"}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-2">
            <label className="flex items-start gap-2.5 p-3 rounded-[7px] border border-line cursor-pointer hover:bg-surface-subtle">
              <input
                type="radio"
                name="rollback-mode"
                checked={!rollbackPublishNow}
                onChange={() => setRollbackPublishNow(false)}
                className="mt-1"
              />
              <div>
                <div className="font-medium text-ink">仅载入到草稿（推荐）</div>
                <div className="text-xs text-muted mt-0.5">
                  用 v{rollbackTarget?.id} 的源文件覆盖草稿，供您预览差异后再手动发布。
                </div>
              </div>
            </label>
            <label className="flex items-start gap-2.5 p-3 rounded-[7px] border border-line cursor-pointer hover:bg-surface-subtle">
              <input
                type="radio"
                name="rollback-mode"
                checked={rollbackPublishNow}
                onChange={() => setRollbackPublishNow(true)}
                className="mt-1"
              />
              <div>
                <div className="font-medium text-ink">立即回滚并直接发布至 Envoy</div>
                <div className="text-xs text-muted mt-0.5">
                  立即生成新版本快照并原子下发，快速恢复数据面状态。
                </div>
              </div>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-warning cursor-pointer">
            <input
              type="checkbox"
              checked={rollbackForce}
              onChange={(e) => setRollbackForce(e.target.checked)}
            />
            <span>如果草稿有未发布修改，强制覆盖丢弃 (force: true)</span>
          </label>
        </div>
      </ModalDialog>
    </div>
  );
}

import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Archive, ChevronLeft, ChevronRight, Clock3, GitCompare, RefreshCw, RotateCcw, Send, TriangleAlert} from "lucide-react";
import {useEffect, useMemo, useState} from "react";
import type {components} from "../api/generated";
import {api, csrfHeader, ManagementAPIError, unwrap} from "../api/client";
import {PageHeading} from "../components/page-heading";
import {ErrorBlock, LoadingBlock} from "../components/query-state";
import {Badge} from "../components/ui/badge";
import {Button} from "../components/ui/button";
import {Dialog, DialogClose, DialogContent, DialogTrigger} from "../components/ui/dialog";
import {Field, Input} from "../components/ui/field";
import {Panel, PanelHeader} from "../components/ui/panel";

type Version = components["schemas"]["Version"];
type PublishRun = components["schemas"]["PublishRun"];
type PreviewResult = components["schemas"]["PreviewResult"];
type PublishResult = components["schemas"]["PublishResult"];
type DraftMutation = components["schemas"]["DraftMutation"];
type Draft = components["schemas"]["Draft"];
type SourceDiff = components["schemas"]["SourceDiff"];
type ResourceDiff = components["schemas"]["ResourceDiff"];

const terminalRunStates = new Set(["EFFECTIVE", "VALIDATE_FAILED", "PUBLISH_FAILED", "TIMEOUT"]);
const pageSize = 10;

export function ReleasesPage() {
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<number>();
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const versions = useQuery({queryKey: ["config", "versions", pageSize, offset], queryFn: async () => unwrap<{items: Version[]; total: number}>(await api.GET("/config/versions", {params: {query: {limit: pageSize, offset}}}))});
  const draft = useQuery({queryKey: ["config", "draft"], queryFn: async () => unwrap<Draft>(await api.GET("/config/draft"))});
  const runs = useQuery({queryKey: ["config", "publish-runs"], queryFn: async () => unwrap<{items: PublishRun[]; total: number}>(await api.GET("/config/publish-runs", {params: {query: {limit: 12, offset: 0}}})), refetchInterval: (query) => query.state.data?.items.some((run) => !terminalRunStates.has(run.state)) ? 5000 : false});
  const activeId = selectedId ?? versions.data?.items[0]?.id;
  const selected = useMemo(() => versions.data?.items.find((version) => version.id === activeId), [activeId, versions.data?.items]);
  const detail = useQuery({queryKey: ["config", "version", activeId], enabled: activeId !== undefined, queryFn: async () => unwrap<Version>(await api.GET("/config/versions/{id}", {params: {path: {id: activeId as number}}}))});
  const source = useQuery({queryKey: ["config", "version", activeId, "source"], enabled: activeId !== undefined, queryFn: async () => unwrap<Draft>(await api.GET("/config/versions/{id}/config", {params: {path: {id: activeId as number}}}))});
  const compiled = useQuery({queryKey: ["config", "version", activeId, "compiled"], enabled: activeId !== undefined, queryFn: async () => { const value = unwrap<unknown>(await api.GET("/config/versions/{id}/compiled", {params: {path: {id: activeId as number}, query: {format: "json"}}})); return isRecord(value) ? value : {}; }});
  const previousId = selected?.parentId;
  const sourceDiff = useQuery({queryKey: ["config", "version", activeId, "diff", "source", previousId], enabled: activeId !== undefined && previousId !== undefined, queryFn: async () => unwrap<SourceDiff>(await api.GET("/config/versions/{id}/diff", {params: {path: {id: activeId as number}, query: {against: previousId as number, view: "source"}}}) as never)});
  const resourceDiff = useQuery({queryKey: ["config", "version", activeId, "diff", "resources", previousId], enabled: activeId !== undefined && previousId !== undefined, queryFn: async () => unwrap<ResourceDiff>(await api.GET("/config/versions/{id}/diff", {params: {path: {id: activeId as number}, query: {against: previousId as number, view: "resources"}}}) as never)});

  const previewMutation = useMutation({
    mutationFn: async () => {
      if (!draft.data) throw new Error("The current draft is not available.");
      return unwrap<PreviewResult>(await api.POST("/config/preview", {params: {header: csrfHeader}, body: {expectedResourceVersion: draft.data.resourceVersion, envoyValidate: false}}));
    },
    onSuccess: (result) => { setPreview(result); setNotice(result.ok ? "Preview is ready for operator review." : "Preview found blocking diagnostics."); },
  });
  const publishMutation = useMutation({
    mutationFn: async () => {
      if (!draft.data || !preview) throw new Error("Run a preview before publishing.");
      return unwrap<PublishResult>(await api.POST("/config/publish", {params: {header: csrfHeader}, body: {message: message.trim(), expectedResourceVersion: draft.data.resourceVersion, previewToken: preview.previewToken, envoyValidate: false}}));
    },
    onSuccess: async (result) => { setMessage(""); setPreview(null); setOffset(0); setSelectedId(result.version.id); setNotice("Publish accepted. The delivery run is now confirming with Envoy."); await queryClient.invalidateQueries({queryKey: ["config"]}); },
  });
  const rollbackMutation = useMutation({
    mutationFn: async ({id, publish}: {id: number; publish: boolean}) => unwrap<PublishResult | DraftMutation>(await api.POST("/config/versions/{id}/rollback", {params: {path: {id}, header: csrfHeader}, body: {publish, force: true}})),
    onSuccess: async (result, variables) => { if (variables.publish && "version" in result) { setOffset(0); setSelectedId(result.version.id); } setNotice(variables.publish ? "Rollback publish accepted; confirmation is in progress." : "Historical source restored to the filesystem draft."); await queryClient.invalidateQueries({queryKey: ["config"]}); },
  });

  useEffect(() => {
    if (activeId !== undefined && selectedId === undefined) setSelectedId(activeId);
  }, [activeId, selectedId]);

  if (versions.isPending || draft.isPending || runs.isPending) return <LoadingBlock label="Reading release history and delivery state" />;
  if (versions.isError || draft.isError || runs.isError) return <ErrorBlock message={(versions.error ?? draft.error ?? runs.error)?.message ?? "Release history could not be loaded."} retry={() => { void versions.refetch(); void draft.refetch(); void runs.refetch(); }} />;

  const error = previewMutation.error ?? publishMutation.error ?? rollbackMutation.error;
  const activeRun = runs.data.items.find((run) => run.versionId === activeId) ?? selected?.publishRun;
  return <div>
    <PageHeading eyebrow="Releases / controlled delivery" title="Ship with evidence." description="Preview the filesystem draft, inspect the immutable result, then follow delivery until Envoy confirms the same compiled version." action={<Button onClick={() => previewMutation.mutate()} disabled={previewMutation.isPending || !draft.data}><RefreshCw size={16} /> {previewMutation.isPending ? "Previewing…" : "Preview current draft"}</Button>} />
    <StageRail preview={preview} run={activeRun} />
    {notice ? <Notice message={notice} onDismiss={() => setNotice("")} /> : null}
    {error ? <Notice message={errorMessage(error)} danger /> : null}
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="grid gap-6">
        <PreviewPanel preview={preview} onPreview={() => previewMutation.mutate()} pending={previewMutation.isPending} />
        <VersionEvidence version={detail.data ?? selected} source={source.data} compiled={compiled.data} sourceDiff={sourceDiff.data} resourceDiff={resourceDiff.data} loading={detail.isPending || source.isPending || compiled.isPending} />
      </div>
      <aside className="grid content-start gap-6">
        <PublishPanel draft={draft.data} preview={preview} message={message} setMessage={setMessage} publish={() => publishMutation.mutate()} pending={publishMutation.isPending} />
        <RollbackPanel version={selected} rollback={(publish) => selected && rollbackMutation.mutate({id: selected.id, publish})} pending={rollbackMutation.isPending} />
        <RunsPanel run={activeRun} runs={runs.data.items} onRecheck={(id) => { void recheckRun(id, queryClient, setNotice); }} />
      </aside>
    </div>
    <VersionTimeline versions={versions.data.items} total={versions.data.total} offset={offset} selectedId={activeId} onSelect={setSelectedId} onPage={(next) => { setOffset(next); setSelectedId(undefined); }} />
  </div>;
}

function StageRail({preview, run}: {preview: PreviewResult | null; run?: PublishRun}) {
  const stages = [
    {label: "Draft", state: "Filesystem source"},
    {label: "Preview", state: preview ? preview.ok ? "Ready to review" : "Blocked" : "Not run"},
    {label: "Delivery", state: run ? run.state : "Waiting"},
    {label: "Confirmation", state: run?.state === "EFFECTIVE" ? "Envoy confirmed" : run ? "Watching" : "After publish"},
  ];
  return <ol className="mb-6 grid border border-ink bg-paper sm:grid-cols-4">{stages.map((stage, index) => <li key={stage.label} className="relative flex items-center gap-3 border-b border-line px-4 py-4 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0"><span className={stageActive(index, preview, run) ? "grid h-8 w-8 shrink-0 place-items-center bg-signal text-white" : "grid h-8 w-8 shrink-0 place-items-center border border-line text-muted"}>{index + 1}</span><span className="min-w-0"><span className="eyebrow block text-muted">{stage.label}</span><span className="mt-1 block truncate text-sm font-semibold">{stage.state}</span></span>{index < stages.length - 1 ? <ChevronRight className="absolute right-3 hidden text-line sm:block" size={16} /> : null}</li>)}</ol>;
}

function stageActive(index: number, preview: PreviewResult | null, run?: PublishRun) {
  if (index === 0) return true;
  if (index === 1) return Boolean(preview);
  if (index === 2) return Boolean(run);
  return run?.state === "EFFECTIVE";
}

function PreviewPanel({preview, onPreview, pending}: {preview: PreviewResult | null; onPreview: () => void; pending: boolean}) {
  return <Panel><PanelHeader><div><p className="eyebrow text-signal">Stage 02 / preview</p><h2 className="mt-2 font-display text-3xl">See the change before it ships.</h2></div><GitCompare className="text-signal" /></PanelHeader><div className="p-5">{preview ? <div className="grid gap-5"><div className="flex flex-wrap items-center gap-3"><Badge tone={preview.ok ? "healthy" : "danger"}>{preview.ok ? "Preview valid" : "Blocked"}</Badge><Badge>{preview.mode}</Badge><span className="text-xs text-muted">draft rv {preview.draftResourceVersion.slice(0, 12)}</span></div><div className="grid gap-3 sm:grid-cols-3"><Metric label="Source files" value={`${preview.sourceDiff.files.filter((file) => file.status !== "unchanged").length}`} detail="changed" /><Metric label="Resource changes" value={`${preview.resourceDiff.changes.length}`} detail="compiled" /><Metric label="Target IR" value={preview.target.irVersion ?? "—"} detail="version" /></div>{preview.diagnostics.length ? <DiagnosticList diagnostics={preview.diagnostics} /> : <p className="text-sm text-healthy">No blocking diagnostics. The preview token is bound to this draft and baseline.</p>}</div> : <div className="flex flex-wrap items-center justify-between gap-4"><p className="max-w-xl text-sm leading-6 text-muted">A preview creates the signed hand-off between the filesystem draft and a publish request. It includes source and compiled-resource changes.</p><Button variant="secondary" onClick={onPreview} disabled={pending}><GitCompare size={15} /> {pending ? "Building preview…" : "Build preview"}</Button></div>}</div></Panel>;
}

function PublishPanel({draft, preview, message, setMessage, publish, pending}: {draft: Draft; preview: PreviewResult | null; message: string; setMessage: (value: string) => void; publish: () => void; pending: boolean}) {
  return <Panel className="border-t-2 border-t-signal"><PanelHeader><div><p className="eyebrow text-signal">Stage 03 / delivery</p><h2 className="mt-2 font-display text-3xl">Make it deliberate.</h2></div><Send className="text-signal" /></PanelHeader><div className="grid gap-4 p-5"><div className="border border-line bg-white/45 p-4 text-xs leading-5 text-muted">Publishing uses draft resource version <span className="font-mono text-ink">{draft.resourceVersion.slice(0, 12)}</span>. A stale draft or mismatched preview is rejected.</div><Field label="Change message" hint="Stored with the immutable version."><Input value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} placeholder="Route checkout traffic to v2" /></Field><Button size="lg" onClick={publish} disabled={pending || !message.trim() || preview?.ok !== true}>{pending ? "Starting delivery…" : "Publish reviewed draft"}</Button></div></Panel>;
}

function VersionEvidence({version, source, compiled, sourceDiff, resourceDiff, loading}: {version?: Version; source?: Draft; compiled?: Record<string, unknown>; sourceDiff?: SourceDiff; resourceDiff?: ResourceDiff; loading: boolean}) {
  const [tab, setTab] = useState<"source" | "compiled" | "diff">("source");
  if (!version) return <Panel><div className="grid min-h-64 place-items-center p-6 text-center"><Archive className="text-muted" /><p className="mt-3 font-display text-2xl">No immutable releases yet</p><p className="mt-2 max-w-sm text-sm leading-6 text-muted">Preview and publish the filesystem draft to create the first release record.</p></div></Panel>;
  return <Panel><PanelHeader><div><p className="eyebrow text-muted">Immutable version / #{version.id}</p><h2 className="mt-2 font-display text-3xl">{version.message || "Untitled release"}</h2><p className="mt-2 text-sm text-muted">{version.author} · {formatDate(version.createdAt)} · IR {version.irVersion}</p></div><Badge tone={version.state === "effective" ? "healthy" : version.state === "failed" ? "danger" : "warning"}>{version.state}</Badge></PanelHeader><div className="border-b border-line px-5 pt-3"><div className="flex gap-1" role="tablist" aria-label="Release evidence"><EvidenceTab active={tab === "source"} onClick={() => setTab("source")}>Source</EvidenceTab><EvidenceTab active={tab === "compiled"} onClick={() => setTab("compiled")}>Compiled artifact</EvidenceTab><EvidenceTab active={tab === "diff"} onClick={() => setTab("diff")}>Diff</EvidenceTab></div></div><div className="min-h-64 p-5">{loading ? <LoadingBlock label="Reading immutable release evidence" /> : tab === "source" ? <SourceView source={source} /> : tab === "compiled" ? <CodeView value={compiled} /> : <DiffView source={sourceDiff} resources={resourceDiff} />}</div></Panel>;
}

function VersionTimeline({versions, total, offset, selectedId, onSelect, onPage}: {versions: Version[]; total: number; offset: number; selectedId?: number; onSelect: (id: number) => void; onPage: (offset: number) => void}) {
  const page = Math.floor(offset / pageSize) + 1;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <section className="mt-8"><div className="mb-3 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow text-signal">Release history</p><h2 className="mt-2 font-display text-3xl">The paper trail.</h2></div><div className="flex items-center gap-3"><span className="font-mono text-xs text-muted">page {page} / {pages} · {total} total</span><div className="flex"><Button variant="secondary" size="icon" aria-label="Previous release page" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - pageSize))}><ChevronLeft size={16} /></Button><Button variant="secondary" size="icon" aria-label="Next release page" disabled={offset + pageSize >= total} onClick={() => onPage(offset + pageSize)}><ChevronRight size={16} /></Button></div></div></div><div className="grid gap-2">{versions.map((version) => <button key={version.id} type="button" onClick={() => onSelect(version.id)} className={`grid gap-3 border p-4 text-left transition sm:grid-cols-[80px_minmax(0,1fr)_150px_auto] sm:items-center ${version.id === selectedId ? "border-ink bg-paper shadow-panel" : "border-line bg-paper/45 hover:border-ink"}`}><span className="font-mono text-sm text-signal">v{version.id}</span><span className="min-w-0"><span className="block truncate font-semibold">{version.message || "Untitled release"}</span><span className="mt-1 block text-xs text-muted">{version.author} · {formatDate(version.createdAt)}</span></span><span className="font-mono text-xs text-muted">IR {version.irVersion}</span><Badge tone={version.state === "effective" ? "healthy" : version.state === "failed" ? "danger" : "warning"}>{version.state}</Badge></button>)}{versions.length === 0 ? <div className="border border-dashed border-line p-6 text-sm text-muted">No version history.</div> : null}</div></section>;
}

function RollbackPanel({version, rollback, pending}: {version?: Version; rollback: (publish: boolean) => void; pending: boolean}) {
  return <Panel><PanelHeader><div><p className="eyebrow text-muted">Recovery</p><h2 className="mt-2 font-display text-2xl">Return to a known shape.</h2></div><RotateCcw className="text-muted" /></PanelHeader><div className="grid gap-3 p-5"><p className="text-sm leading-6 text-muted">Restore the selected immutable source to the draft first. Publishing adds a new version and follows the same confirmation path.</p><Dialog><DialogTrigger asChild><Button variant="secondary" disabled={!version || pending}><RotateCcw size={15} /> Roll back selected</Button></DialogTrigger><DialogContent title={`Roll back version ${version?.id ?? "—"}`} description="This never mutates history. It replaces the current draft with the selected snapshot, then optionally creates a new publish run."><div className="border border-amber-800/30 bg-amber-50 p-3 text-sm leading-6 text-amber-950">Unsaved draft content is overwritten. Immutable release history is preserved.</div><div className="grid gap-3"><DialogClose asChild><Button variant="secondary" onClick={() => rollback(false)}>Replace draft only</Button></DialogClose><DialogClose asChild><Button onClick={() => rollback(true)}>Replace draft and publish</Button></DialogClose></div></DialogContent></Dialog></div></Panel>;
}

function RunsPanel({run, runs, onRecheck}: {run?: PublishRun; runs: PublishRun[]; onRecheck: (id: number) => void}) {
  return <Panel><PanelHeader><div><p className="eyebrow text-muted">Delivery ledger</p><h2 className="mt-2 font-display text-2xl">Confirmation state.</h2></div><Clock3 className="text-muted" /></PanelHeader><div className="grid gap-3 p-5">{run ? <><div className="flex items-center justify-between gap-3"><Badge tone={runTone(run.state)}>{run.state}</Badge><span className="font-mono text-xs text-muted">run {run.id}</span></div><p className="text-sm leading-6 text-muted">{run.state === "EFFECTIVE" ? "Envoy observed the exact IR version for this release." : "The management plane keeps this run visible until confirmation or an explicit timeout."}</p>{run.state === "TIMEOUT" ? <Button variant="secondary" size="sm" onClick={() => onRecheck(run.id)}><RefreshCw size={14} /> Recheck confirmation</Button> : null}{run.diagnostics.length ? <DiagnosticList diagnostics={run.diagnostics} /> : null}</> : <p className="text-sm leading-6 text-muted">{runs.length ? "Select a release to inspect its publish run." : "No delivery runs recorded yet."}</p>}</div></Panel>;
}

function SourceView({source}: {source?: Draft}) {
  if (!source) return <p className="text-sm text-muted">Source snapshot unavailable.</p>;
  return <div className="grid gap-2">{source.files.map((file) => <details key={file.path} className="border border-line bg-white/35"><summary className="cursor-pointer px-4 py-3 font-mono text-xs text-muted">{file.path}</summary><pre className="max-h-80 overflow-auto border-t border-line bg-ink p-4 text-xs leading-5 text-white/80">{file.content}</pre></details>)}</div>;
}

function CodeView({value}: {value?: Record<string, unknown>}) {
  return <pre className="max-h-[460px] overflow-auto border border-line bg-ink p-4 text-xs leading-5 text-white/80">{value ? JSON.stringify(value, null, 2) : "Compiled artifact unavailable."}</pre>;
}

function DiffView({source, resources}: {source?: SourceDiff; resources?: ResourceDiff}) {
  return <div className="grid gap-5"><div><p className="eyebrow text-muted">Source changes</p>{source ? <div className="mt-2 grid gap-2">{source.files.filter((file) => file.status !== "unchanged").map((file) => <div key={file.path} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-2 text-sm"><span className="font-mono text-xs">{file.path}</span><Badge tone={file.status === "changed" ? "warning" : "neutral"}>{file.status}</Badge></div>)}</div> : <p className="mt-2 text-sm text-muted">This version has no parent diff.</p>}</div><div><p className="eyebrow text-muted">Compiled resources</p>{resources ? <div className="mt-2 grid gap-2">{resources.changes.map((change, index) => <div key={`${change.kind}-${change.name}-${index}`} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-2 text-sm"><span><span className="font-mono text-xs">{change.kind}</span> <span className="text-muted">{change.name}</span></span><Badge tone={change.status === "changed" ? "warning" : "neutral"}>{change.status}</Badge></div>)}</div> : <p className="mt-2 text-sm text-muted">Compiled resource diff unavailable.</p>}</div></div>;
}

function DiagnosticList({diagnostics}: {diagnostics: components["schemas"]["Diagnostic"][]}) {
  return <div className="grid gap-2 border border-red-800/20 bg-red-50 p-4 text-sm text-red-950">{diagnostics.map((diagnostic, index) => <div key={`${diagnostic.stage}-${index}`} className="flex gap-2"><TriangleAlert size={15} className="mt-0.5 shrink-0" /><span><strong>{diagnostic.stage}:</strong> {diagnostic.message}</span></div>)}</div>;
}

function Metric({label, value, detail}: {label: string; value: string; detail: string}) {
  return <div className="border border-line bg-white/40 p-3"><p className="eyebrow text-muted">{label}</p><p className="mt-2 truncate font-mono text-lg text-ink" title={value}>{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></div>;
}

function EvidenceTab({active, onClick, children}: {active: boolean; onClick: () => void; children: string}) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`border-b-2 px-3 py-3 text-sm font-semibold ${active ? "border-signal text-ink" : "border-transparent text-muted hover:text-ink"}`}>{children}</button>;
}

function Notice({message, onDismiss, danger = false}: {message: string; onDismiss?: () => void; danger?: boolean}) {
  return <div className={`mb-5 flex items-start gap-3 border p-4 text-sm ${danger ? "border-red-800/30 bg-red-50 text-red-950" : "border-signal/40 bg-signal/10 text-[#7f2b18]"}`} role={danger ? "alert" : "status"}><TriangleAlert size={17} className="mt-0.5 shrink-0" /><p className="min-w-0 flex-1">{message}</p>{onDismiss ? <button className="font-mono text-xs underline" onClick={onDismiss}>Dismiss</button> : null}</div>;
}

async function recheckRun(id: number, queryClient: ReturnType<typeof useQueryClient>, setNotice: (message: string) => void) {
  try {
    await unwrap(await api.POST("/config/publish-runs/{id}/recheck", {params: {path: {id}, header: csrfHeader}}));
    setNotice("Confirmation recheck requested.");
    await queryClient.invalidateQueries({queryKey: ["config", "publish-runs"]});
  } catch (error) {
    setNotice(errorMessage(error instanceof Error ? error : new Error(String(error))));
  }
}

function runTone(state: PublishRun["state"]): "healthy" | "warning" | "danger" {
  return state === "EFFECTIVE" ? "healthy" : state.includes("FAILED") || state === "TIMEOUT" ? "danger" : "warning";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {dateStyle: "medium", timeStyle: "short"}).format(new Date(value));
}

function errorMessage(error: Error | null) {
  return error instanceof ManagementAPIError ? `${error.code}: ${error.message}` : error?.message ?? "Request failed";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

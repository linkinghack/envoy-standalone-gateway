import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Braces, Check, FileCode2, Network, Plus, RefreshCw, Rocket, Save, Trash2, TriangleAlert} from "lucide-react";
import {lazy, Suspense, useEffect, useMemo, useState} from "react";
import {useSearchParams} from "react-router-dom";
import type {components} from "../api/generated";
import {api, csrfHeader, ManagementAPIError, unwrap} from "../api/client";
import {PageHeading} from "../components/page-heading";
import {ErrorBlock, LoadingBlock} from "../components/query-state";
import {Button} from "../components/ui/button";
import {Badge} from "../components/ui/badge";
import {Dialog, DialogContent, DialogTrigger} from "../components/ui/dialog";
import {Field, Input} from "../components/ui/field";
import {Panel, PanelHeader} from "../components/ui/panel";
import {newObject, objectName, ObjectForm, schemaForKind, type SchemaBundle} from "../features/config/schema-form";
import {KubernetesSnapshot} from "../features/config/kubernetes-snapshot";
import {cn} from "../lib/utils";

const CodeEditor = lazy(() => import("../components/code-editor"));
const ConfigGraphWorkspace = lazy(() => import("../features/config-graph/config-graph-workspace"));
type Draft = components["schemas"]["Draft"];
type ValidationResult = components["schemas"]["ValidationResult"];
type ObjectList = components["schemas"]["ObjectList"];
type ConfigObject = components["schemas"]["ConfigObject"];
type ConfigKind = components["schemas"]["ConfigKind"];
type FormObject = Record<string, unknown>;

const kinds: ConfigKind[] = ["Gateway", "Listener", "Route", "Upstream", "Policy", "EnvoyResources"];

export function ConfigurationPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const draft = useQuery({queryKey: ["config", "draft"], queryFn: async () => unwrap<Draft>(await api.GET("/config/draft"))});
  const objects = useQuery({queryKey: ["config", "objects"], queryFn: async () => unwrap<ObjectList>(await api.GET("/config/objects"))});
  const schemas = useQuery({queryKey: ["config", "schemas"], queryFn: async () => unwrap<SchemaBundle>(await api.GET("/config/schemas"))});
  const [view, setView] = useState<"objects" | "graph" | "yaml">("objects");
  const [kindFilter, setKindFilter] = useState<ConfigKind | "all">("all");
  const [selectedKey, setSelectedKey] = useState("");
  const [formValue, setFormValue] = useState<FormObject | null>(null);
  const [activePath, setActivePath] = useState("");
  const [content, setContent] = useState("");
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [newKind, setNewKind] = useState<ConfigKind>("Listener");
  const [newName, setNewName] = useState("");
  const [graphDirty, setGraphDirty] = useState(false);

  const activeFile = useMemo(() => draft.data?.files.find((file) => file.path === activePath) ?? draft.data?.files[0], [draft.data, activePath]);
  const filteredObjects = useMemo(() => {
    const items = objects.data?.items ?? [];
    return kindFilter === "all" ? items : items.filter((item) => item.kind === kindFilter);
  }, [kindFilter, objects.data?.items]);
  const activeObject = useMemo(() => objects.data?.items.find((item) => objectKey(item) === selectedKey), [objects.data?.items, selectedKey]);
  const selectedKind = formValue && typeof formValue.kind === "string" ? formValue.kind as ConfigKind : activeObject?.kind;
  const selectedSchema = selectedKind && schemas.data ? schemaForKind(schemas.data, selectedKind) : null;
  const objectDirty = Boolean(formValue && (!activeObject || JSON.stringify(formValue) !== JSON.stringify(activeObject)));
  const yamlDirty = Boolean(activeFile && content !== activeFile.content);
  const dirty = objectDirty || yamlDirty || graphDirty;

  useEffect(() => {
    if (activeFile) {
      setActivePath(activeFile.path);
      setContent(activeFile.content);
    }
  }, [activeFile?.path, activeFile?.content]);

  useEffect(() => {
    if (activeObject) setFormValue({...activeObject});
  }, [activeObject?.kind, activeObject?.metadata.name, objects.data?.resourceVersion]);

  useEffect(() => {
    const kind = searchParams.get("kind") as ConfigKind | null;
    const name = searchParams.get("name");
    if (!kind || !name || !kinds.includes(kind) || !objects.data?.items.some((item) => item.kind === kind && item.metadata.name === name)) return;
    setKindFilter(kind);
    setSelectedKey(`${kind}:${name}`);
    setView("objects");
  }, [objects.data?.resourceVersion, searchParams]);

  const refreshConfig = async () => {
    await queryClient.invalidateQueries({queryKey: ["config"]});
    setValidation(null);
    preview.reset();
  };

  const saveYAML = useMutation({
    mutationFn: async () => {
      if (!draft.data || !activeFile) throw new Error("No source file is selected.");
      const files = draft.data.files.map((file) => file.path === activeFile.path ? {...file, content} : file);
      return unwrap(await api.PUT("/config/draft", {params: {header: csrfHeader}, body: {sourceType: draft.data.sourceType, expectedResourceVersion: draft.data.resourceVersion, files}}));
    },
    onSuccess: async () => { setNotice("Draft saved from YAML source."); await refreshConfig(); },
  });

  const saveObject = useMutation({
    mutationFn: async () => {
      if (!formValue || !selectedKind || !objects.data) throw new Error("Select an object before saving.");
      const name = objectName(formValue);
      if (!name) throw new Error("Metadata name is required.");
      return unwrap(await api.PUT("/config/objects/{kind}/{name}", {params: {path: {kind: selectedKind, name}, query: {expectedResourceVersion: objects.data.resourceVersion}, header: csrfHeader}, body: formValue as ConfigObject}));
    },
    onSuccess: async (result) => { setSelectedKey(formValue ? objectKey(formValue as ConfigObject) : ""); setNotice("Object saved to the filesystem draft."); await refreshConfig(); if (result) setValidation(null); },
  });

  const deleteObject = useMutation({
    mutationFn: async () => {
      if (!activeObject || !objects.data) throw new Error("Select an object before deleting.");
      return unwrap(await api.DELETE("/config/objects/{kind}/{name}", {params: {path: {kind: activeObject.kind, name: activeObject.metadata.name}, query: {expectedResourceVersion: objects.data.resourceVersion}, header: csrfHeader}}));
    },
    onSuccess: async () => { setFormValue(null); setSelectedKey(""); setNotice("Object removed from the filesystem draft."); await refreshConfig(); },
  });

  const saveGraph = useMutation({
    mutationFn: async (mutations: components["schemas"]["ObjectBatchMutation"][]) => {
      if (!objects.data) throw new Error("No object resource version is available.");
      return unwrap<components["schemas"]["ObjectBatchResult"]>(await api.POST("/config/objects/batch", {
        params: {header: csrfHeader},
        body: {expectedResourceVersion: objects.data.resourceVersion, mutations},
      }));
    },
    onSuccess: async (result) => {
      setGraphDirty(false);
      setNotice(`${result.applied.length} graph mutation${result.applied.length === 1 ? "" : "s"} saved atomically.`);
      await refreshConfig();
    },
  });

  const validate = useMutation({
    mutationFn: async () => unwrap<ValidationResult>(await api.POST("/config/validate", {params: {header: csrfHeader}, body: {envoyValidate: false}})),
    onSuccess: setValidation,
  });

  const publish = useMutation({
    mutationFn: async ({previewToken}: {previewToken?: string}) => unwrap(await api.POST("/config/publish", {params: {header: csrfHeader}, body: {message, expectedResourceVersion: draft.data?.resourceVersion ?? "", previewToken}})),
    onSuccess: async () => { setMessage(""); setNotice("Publish accepted. Waiting for data-plane confirmation."); await refreshConfig(); },
  });
  const preview = useMutation({
    mutationFn: async () => {
      if (!draft.data) throw new Error("No filesystem draft is available.");
      return unwrap<components["schemas"]["PreviewResult"]>(await api.POST("/config/preview", {params: {header: csrfHeader}, body: {expectedResourceVersion: draft.data.resourceVersion, envoyValidate: false}}));
    },
  });

  if (draft.isPending || objects.isPending || schemas.isPending) return <LoadingBlock label="Loading filesystem draft and object schema" />;
  if (draft.isError || objects.isError || schemas.isError) return <ErrorBlock message={(draft.error ?? objects.error ?? schemas.error)?.message ?? "Configuration could not be loaded."} retry={() => { void draft.refetch(); void objects.refetch(); void schemas.refetch(); }} />;

  const selectObject = (item: ConfigObject) => {
    if (dirty) { setNotice("Save or discard the current edit before switching objects."); return; }
    setSelectedKey(objectKey(item));
    setView("objects");
  };
  const switchView = (next: "objects" | "graph" | "yaml") => {
    if (dirty) { setNotice("Save or discard the current edit before switching views."); return; }
    setView(next);
  };
  const startNew = () => {
    const name = newName.trim();
    if (!name) { setNotice("Give the new object a DNS-style name first."); return; }
    if (dirty) { setNotice("Save or discard the current edit before creating an object."); return; }
    const value = newObject(newKind, name);
    setSelectedKey(`new:${newKind}:${name}`);
    setFormValue(value);
    setKindFilter(newKind);
    setNewName("");
    setView("objects");
  };
  const discardEdits = () => {
    if (activeObject) {
      setFormValue({...activeObject});
    } else {
      setFormValue(null);
      setSelectedKey("");
    }
    if (activeFile) setContent(activeFile.content);
    setNotice("Unsaved edits discarded.");
  };
  const error = saveYAML.error ?? saveObject.error ?? deleteObject.error ?? saveGraph.error ?? validate.error;

  return <div>
    <PageHeading eyebrow="Route configuration / draft" title="Edit gateway routes" description="Use the guided object editor for common changes. Switch to YAML when you need the complete protocol document, then validate before publishing." action={<div className="flex flex-wrap gap-3"><Button variant="secondary" onClick={() => validate.mutate()} disabled={validate.isPending || dirty}><Check size={16} /> Validate draft</Button><PublishDialog message={message} setMessage={setMessage} preview={preview.data} previewing={preview.isPending} previewError={preview.error} requestPreview={() => preview.mutate()} publish={() => publish.mutate({previewToken: preview.data?.previewToken})} pending={publish.isPending} disabled={dirty || validation?.ok !== true} error={publish.error} /></div>} />
    <div className="mb-3 flex flex-wrap items-center gap-2"><Badge>{draft.data.sourceType}</Badge><Badge>{draft.data.files.length} files</Badge><Badge>{objects.data.total} objects</Badge><span className="ml-auto max-w-full truncate font-mono text-[.64rem] text-muted" title={draft.data.resourceVersion}>rv {draft.data.resourceVersion.slice(0, 12)}</span></div>
    {notice ? <div className="mb-4 flex items-start gap-3 border border-signal/40 bg-signal/10 p-3 text-sm text-[#7f2b18]" role="status"><TriangleAlert size={17} className="mt-0.5 shrink-0" /><p className="min-w-0 flex-1">{notice}</p><button className="font-mono text-xs underline" onClick={() => setNotice("")}>Dismiss</button></div> : null}
    {error ? <div role="alert" className="mb-4 flex items-start gap-3 border border-red-800/30 bg-red-50 p-3 text-sm text-red-900"><TriangleAlert size={17} className="mt-0.5 shrink-0" /><span>{errorMessage(error)}</span></div> : null}
    {validation ? <ValidationStrip result={validation} /> : null}
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-ink/20 pb-2"><div className="flex items-center gap-1" role="tablist" aria-label="Configuration editing views"><ViewTab active={view === "objects"} onClick={() => switchView("objects")} icon={<Braces size={15} />}>Objects</ViewTab><ViewTab active={view === "graph"} onClick={() => switchView("graph")} icon={<Network size={15} />}>Graph</ViewTab><ViewTab active={view === "yaml"} onClick={() => switchView("yaml")} icon={<FileCode2 size={15} />}>YAML source</ViewTab></div>{dirty ? <div className="flex items-center gap-3"><Badge tone="warning">Unsaved edits</Badge>{view === "graph" ? <span className="text-xs text-muted">Use the Graph toolbar to save or discard.</span> : <Button variant="ghost" size="sm" onClick={discardEdits}>Discard</Button>}</div> : <span className="font-mono text-[.64rem] uppercase tracking-wider text-muted">Saved filesystem state</span>}</div>
    {view === "objects" ? <ObjectWorkspace objects={filteredObjects} allObjects={objects.data.items} kindFilter={kindFilter} setKindFilter={setKindFilter} selectedKey={selectedKey} selectObject={selectObject} formValue={formValue} schema={selectedSchema} schemas={schemas.data} onChange={setFormValue} onSave={() => saveObject.mutate()} saving={saveObject.isPending} onDelete={() => { if (activeObject && window.confirm(`Delete ${activeObject.kind}/${activeObject.metadata.name}?`)) deleteObject.mutate(); }} canDelete={Boolean(activeObject)} newKind={newKind} newName={newName} setNewKind={setNewKind} setNewName={setNewName} startNew={startNew} /> : view === "graph" ? <Suspense fallback={<LoadingBlock label="Loading graph editor" />}><ConfigGraphWorkspace objects={objects.data.items} resourceVersion={objects.data.resourceVersion} schemas={schemas.data} saving={saveGraph.isPending} onSave={(mutations) => saveGraph.mutateAsync(mutations as components["schemas"]["ObjectBatchMutation"][]).then(() => undefined)} onNotice={setNotice} onDirtyChange={setGraphDirty} /></Suspense> : <YamlWorkspace draft={draft.data} activeFile={activeFile} activePath={activePath} setActivePath={setActivePath} content={content} setContent={setContent} save={() => saveYAML.mutate()} saving={saveYAML.isPending} />}
  </div>;
}

function ObjectWorkspace({objects, allObjects, kindFilter, setKindFilter, selectedKey, selectObject, formValue, schema, schemas, onChange, onSave, saving, onDelete, canDelete, newKind, newName, setNewKind, setNewName, startNew}: {objects: ConfigObject[]; allObjects: ConfigObject[]; kindFilter: ConfigKind | "all"; setKindFilter: (value: ConfigKind | "all") => void; selectedKey: string; selectObject: (item: ConfigObject) => void; formValue: FormObject | null; schema: ReturnType<typeof schemaForKind> | null; schemas: SchemaBundle; onChange: (value: FormObject) => void; onSave: () => void; saving: boolean; onDelete: () => void; canDelete: boolean; newKind: ConfigKind; newName: string; setNewKind: (value: ConfigKind) => void; setNewName: (value: string) => void; startNew: () => void}) {
  const counts = new Map<ConfigKind, number>();
  allObjects.forEach((item) => counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1));
  return <div className="grid min-h-[720px] overflow-hidden rounded-lg border border-line bg-paper shadow-panel lg:grid-cols-[300px_minmax(0,1fr)]">
    <aside className="flex min-h-0 flex-col border-b border-ink/15 bg-ink text-paper lg:border-b-0 lg:border-r">
      <div className="border-b border-white/10 p-5">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-[.12em] text-white/50">Object navigator</p><h2 className="mt-2 text-lg font-semibold">Protocol resources</h2><p className="mt-1 text-sm leading-5 text-white/55">Filter by resource type, then choose the object to edit.</p></div>
          <span className="rounded-md bg-white/[.08] px-2.5 py-1.5 font-mono text-sm font-medium text-white">{allObjects.length}</span>
        </div>
        <div className="mt-5" role="group" aria-label="Protocol resource type">
          <div className="mb-2 flex items-center justify-between"><span className="text-xs font-semibold text-white/70">Resource type</span><span className="text-xs text-white/40">{kindFilter === "all" ? "All types" : kindFilter}</span></div>
          <div className="grid grid-cols-2 gap-2">
            <FilterButton active={kindFilter === "all"} onClick={() => setKindFilter("all")} count={allObjects.length}>All types</FilterButton>
            {kinds.map((kind) => <FilterButton key={kind} active={kindFilter === kind} onClick={() => setKindFilter(kind)} count={counts.get(kind) ?? 0}>{kind}</FilterButton>)}
          </div>
        </div>
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-auto py-2">{objects.map((item) => <button key={objectKey(item)} className={cn("flex w-full items-start gap-3 border-s-2 border-transparent px-5 py-3.5 text-left transition hover:bg-white/[.07]", objectKey(item) === selectedKey && "border-signal bg-signal/[.16]")} onClick={() => selectObject(item)}><span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", objectKey(item) === selectedKey ? "bg-signal" : "bg-white/35")} /><span className="min-w-0"><span className="block truncate font-mono text-sm font-medium text-white">{item.metadata.name}</span><span className="mt-1 block text-xs text-white/50">{item.kind}</span></span></button>)}{objects.length === 0 ? <p className="px-5 py-8 text-sm leading-6 text-white/50">No objects match this filter. Create one below or switch to YAML source.</p> : null}</div>
      <div className="border-t border-white/10 bg-white/[.03] p-5">
        <p className="text-xs font-semibold uppercase tracking-[.12em] text-white/50">Create object</p>
        <p className="mt-1 text-sm leading-5 text-white/55">Start a new protocol resource.</p>
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1.5 text-xs font-semibold text-white/80"><span>Resource type</span><select className="min-h-11 w-full rounded-md border border-white/25 bg-white/[.09] px-3 text-sm font-medium text-white focus:border-signal focus:outline-none focus:ring-4 focus:ring-signal/20" value={newKind} onChange={(event) => setNewKind(event.target.value as ConfigKind)} aria-label="New object kind">{kinds.map((kind) => <option key={kind} value={kind} className="bg-ink text-white">{kind}</option>)}</select></label>
          <label className="grid gap-1.5 text-xs font-semibold text-white/80"><span>Object name</span><Input className="!min-h-11 !border-white/25 !bg-white/[.09] !text-white caret-white placeholder:!text-white/45 focus:!border-signal focus:!bg-white/[.14]" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="e.g. public-api" aria-label="New object name" /></label>
          <Button type="button" size="md" variant="primary" className="mt-1 w-full" onClick={startNew}><Plus size={16} /> Start object</Button>
        </div>
      </div>
    </aside>
    <section className="min-w-0 bg-paper"><div className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3"><div className="min-w-0">{formValue ? <><p className="eyebrow text-muted">{String(formValue.kind)} / draft editor</p><h2 className="mt-1 truncate font-display text-2xl">{objectName(formValue) || "Unnamed object"}</h2></> : <><p className="eyebrow text-muted">Guided configuration</p><h2 className="mt-1 font-display text-2xl">Choose an object</h2></>}</div>{formValue ? <div className="flex flex-wrap gap-2"><Button variant="danger" size="sm" onClick={onDelete} disabled={!canDelete || saving}><Trash2 size={14} /> Delete</Button></div> : null}</div><div className="p-5 md:p-6">{formValue && schema ? <>{formValue.kind === "Upstream" ? <KubernetesSnapshot value={formValue} onChange={onChange} /> : null}<ObjectForm bundle={schemas} schema={schema} value={formValue} onChange={onChange} onSave={onSave} saving={saving} /></> : <EmptyObjectState />}</div></section>
  </div>;
}

function YamlWorkspace({draft, activeFile, activePath, setActivePath, content, setContent, save, saving}: {draft: Draft; activeFile?: Draft["files"][number]; activePath: string; setActivePath: (value: string) => void; content: string; setContent: (value: string) => void; save: () => void; saving: boolean}) {
  return <div className="grid min-h-[720px] overflow-hidden border border-ink bg-ink lg:grid-cols-[230px_1fr]"><aside className="border-b border-white/15 bg-ink text-paper lg:border-b-0 lg:border-r"><div className="border-b border-white/15 p-4"><p className="eyebrow text-white/40">Source files</p><p className="mt-2 text-xs leading-5 text-white/50">The YAML view is the escape hatch. Every field remains available here.</p></div><div className="scrollbar-thin max-h-52 overflow-auto py-2 lg:max-h-[690px]">{draft.files.map((file) => <button key={file.path} className={cn("flex w-full items-center gap-3 border-s border-transparent px-4 py-3 text-left text-xs text-white/60 hover:bg-white/[.06] hover:text-white", file.path === activeFile?.path && "border-s-2 border-signal bg-white/[.08] text-white")} onClick={() => setActivePath(file.path)}><FileCode2 size={15} className="shrink-0" /><span className="truncate font-mono">{file.path.replace("config.d/", "")}</span></button>)}</div></aside><section className="min-w-0 bg-[#171d1c]"><div className="flex min-h-16 items-center justify-between gap-4 border-b border-white/15 px-4 text-paper"><div className="min-w-0"><p className="eyebrow text-white/40">Expert source</p><p className="truncate font-mono text-xs">{activeFile?.path ?? "No source file"}</p></div><Button size="sm" disabled={!activeFile || content === activeFile.content || saving} onClick={save}><Save size={14} /> {saving ? "Saving…" : "Save source"}</Button></div>{activeFile ? <Suspense fallback={<div className="grid min-h-[560px] place-items-center text-white/50">Loading Monaco…</div>}><CodeEditor value={content} onChange={setContent} language="yaml" /></Suspense> : <div className="grid min-h-[560px] place-items-center text-white/45"><div className="text-center"><Braces className="mx-auto" /><p className="mt-3">No source files yet.</p></div></div>}</section></div>;
}

function ViewTab({active, onClick, icon, children}: {active: boolean; onClick: () => void; icon: React.ReactNode; children: string}) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={cn("inline-flex min-h-10 items-center gap-2 border-b-2 px-3 text-sm font-semibold text-muted transition hover:text-ink", active ? "border-signal text-ink" : "border-transparent")}>{icon}{children}</button>;
}

function FilterButton({active, onClick, children, count}: {active: boolean; onClick: () => void; children: string; count?: number}) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={cn("flex min-h-11 items-center justify-between gap-2 rounded-md border border-white/20 bg-white/[.04] px-3 text-left text-sm font-medium text-white/70 transition hover:border-white/40 hover:bg-white/[.09] hover:text-white", active && "border-signal bg-signal text-white shadow-sm hover:border-signal hover:bg-signal")}><span>{children}</span>{count !== undefined ? <span className={cn("font-mono text-xs", active ? "text-white/80" : "text-white/40")}>{count}</span> : null}</button>;
}

function EmptyObjectState() {
  return <div className="grid min-h-[420px] place-items-center border border-dashed border-line px-6 text-center"><div><RefreshCw className="mx-auto text-signal" size={24} /><h3 className="mt-4 font-display text-2xl">Select a resource to begin</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">The form reads the saved filesystem draft. Create a resource from the navigator or use YAML source for a full-document edit.</p></div></div>;
}

function ValidationStrip({result}: {result: ValidationResult}) {
  return <Panel className={`mb-5 border-t-2 ${result.ok ? "border-t-healthy" : "border-t-red-700"}`}><div className="flex flex-wrap items-start gap-4 p-4"><div className={`grid h-9 w-9 place-items-center ${result.ok ? "bg-healthy text-white" : "bg-red-700 text-white"}`}>{result.ok ? <Check size={18} /> : <TriangleAlert size={18} />}</div><div className="min-w-0 flex-1"><p className="font-semibold">{result.ok ? "Draft compiles cleanly" : "Validation found blocking diagnostics"}</p><p className="mt-1 text-xs text-muted">{result.results.length ? result.results.map((item) => `${item.stage}: ${item.message}`).join(" · ") : `IR ${result.irVersion ?? "ready"}`}</p></div><Badge tone={result.ok ? "healthy" : "danger"}>{result.mode}</Badge></div></Panel>;
}

function PublishDialog({message, setMessage, preview, previewing, previewError, requestPreview, publish, pending, disabled, error}: {message: string; setMessage: (value: string) => void; preview?: components["schemas"]["PreviewResult"]; previewing: boolean; previewError: Error | null; requestPreview: () => void; publish: () => void; pending: boolean; disabled: boolean; error: Error | null}) {
  return <Dialog><DialogTrigger asChild><Button disabled={disabled}><Rocket size={16} /> Review & publish</Button></DialogTrigger><DialogContent title="Publish this draft" description="The compiled IR will be applied to xDS, then held until Envoy confirms the observed version."><div className="grid gap-5"><div className="border border-line bg-white/50 p-4 text-sm"><p className="font-semibold">Preflight</p><ul className="mt-3 grid gap-2 text-muted"><li>✓ Draft saved at current resource version</li><li>{preview?.ok ? "✓ Preview token bound to this draft" : "• Preview this draft before publishing"}</li><li>• Envoy confirmation follows delivery</li></ul></div>{preview?.ok ? <p className="text-sm text-healthy">Preview is valid: {preview.resourceDiff.changes.length} compiled resource changes.</p> : <Button variant="secondary" onClick={requestPreview} disabled={previewing}>{previewing ? "Building preview…" : "Build publish preview"}</Button>}{previewError ? <p role="alert" className="text-sm text-red-800">{errorMessage(previewError)}</p> : null}<Field label="Change message" hint="Describe operator intent; this is stored with the immutable version."><Input value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} placeholder="Route checkout traffic to v2" /></Field>{error ? <p role="alert" className="text-sm text-red-800">{errorMessage(error)}</p> : null}<Button size="lg" onClick={publish} disabled={pending || !message.trim() || !preview?.ok}>{pending ? "Publishing…" : "Publish to Envoy"}</Button></div></DialogContent></Dialog>;
}

function objectKey(item: Pick<ConfigObject, "kind" | "metadata"> | FormObject) {
  const kind = typeof item.kind === "string" ? item.kind : "";
  return `${kind}:${objectName(item as FormObject)}`;
}

function errorMessage(error: Error | null) {
  return error instanceof ManagementAPIError ? `${error.code}: ${error.message}` : error?.message ?? "Request failed";
}

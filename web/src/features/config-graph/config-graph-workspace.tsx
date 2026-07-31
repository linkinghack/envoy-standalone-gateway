import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  getBezierPath,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {ArrowDown, ArrowUp, Braces, Cable, Check, ChevronRight, CircleDot, Network, Plus, Redo2, Save, Search, Trash2, Undo2, WandSparkles, X} from "lucide-react";
import {memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent} from "react";
import {Badge} from "../../components/ui/badge";
import {Button} from "../../components/ui/button";
import {Field, Input} from "../../components/ui/field";
import {useReducedMotion} from "../../hooks/use-reduced-motion";
import {SchemaForm, schemaForKind, type SchemaBundle} from "../config/schema-form";
import {asRecord, records, stringValue} from "./labels";
import {
  connectObjects,
  createObject,
  deleteObject,
  disconnectEdge,
  renameObject,
  reorderRule,
  setNodePosition,
  updateObject,
} from "./commands";
import {diffObjects, projectConfig, relayoutConfig} from "./projection";
import {commitJournal, createJournal, redoJournal, undoJournal, type GraphJournal} from "./history";
import type {ConfigEdge, ConfigKind, ConfigNode, ConfigObject, ConnectionIntent, EditorGraphModel, ObjectMutation} from "./types";

type WorkspaceProps = {
  objects: ConfigObject[];
  resourceVersion: string;
  schemas: SchemaBundle;
  saving: boolean;
  onSave: (mutations: ObjectMutation[]) => Promise<void>;
  onNotice: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
};

type CanvasNodeData = {
  config: ConfigNode;
  rules: {id: string; name: string; summary: string}[];
};
type CanvasNode = Node<CanvasNodeData, "config">;
type CanvasEdgeData = {config: ConfigEdge; onSelect: (id: string) => void};
type CanvasEdge = Edge<CanvasEdgeData, "condition">;

const editorKinds: ConfigKind[] = ["Listener", "Route", "Upstream", "Policy", "Gateway", "EnvoyResources"];
const graphAriaLabels = {
  "node.a11yDescription.default": "Press Enter or Space to select this gateway object. Use the arrow keys to move it, Delete to review deletion impact, or Escape to clear selection.",
  "node.a11yDescription.keyboardDisabled": "Press Enter or Space to select this gateway object.",
  "node.a11yDescription.ariaLiveMessage": ({direction, x, y}: {direction: string; x: number; y: number}) => `Moved selected gateway object ${direction}. New canvas position ${x}, ${y}.`,
  "edge.a11yDescription.default": "Press Enter or Space to inspect this gateway relationship. Use the inspector to disconnect it, or Escape to clear selection.",
  "controls.ariaLabel": "Graph viewport controls",
  "controls.zoomIn.ariaLabel": "Zoom into gateway graph",
  "controls.zoomOut.ariaLabel": "Zoom out of gateway graph",
  "controls.fitView.ariaLabel": "Fit all gateway objects",
  "controls.interactive.ariaLabel": "Toggle graph interaction",
  "minimap.ariaLabel": "Gateway graph overview",
  "handle.ariaLabel": "Relationship connector",
} as const;

export default function ConfigGraphWorkspace({objects, resourceVersion, schemas, saving, onSave, onNotice, onDirtyChange}: WorkspaceProps) {
  const [journal, setJournal] = useState<GraphJournal>(() => createJournal(projectConfig(objects, resourceVersion)));
  const [selectedNodeID, setSelectedNodeID] = useState("");
  const [selectedEdgeID, setSelectedEdgeID] = useState("");
  const [deleteRequestedID, setDeleteRequestedID] = useState("");
  const [search, setSearch] = useState("");
  const [showDependencies, setShowDependencies] = useState(false);
  const [newKind, setNewKind] = useState<ConfigKind>("Listener");
  const [newName, setNewName] = useState("");
  const [localError, setLocalError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [formValid, setFormValid] = useState(true);
  const flowRef = useRef<ReactFlowInstance<CanvasNode, CanvasEdge> | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    setJournal(createJournal(projectConfig(objects, resourceVersion)));
    setSelectedNodeID("");
    setSelectedEdgeID("");
    setDeleteRequestedID("");
    setConflict(false);
  }, [objects, resourceVersion]);

  const model = journal.present;
  const mutations = useMemo(() => diffObjects(model), [model]);
  const selectedNode = model.nodes.find((node) => node.id === selectedNodeID);
  const selectedEdge = model.edges.find((edge) => edge.id === selectedEdgeID);
  const selectEdge = useCallback((id: string) => { setSelectedEdgeID(id); setSelectedNodeID(""); }, []);
  const visible = useMemo(() => graphElements(model, search, showDependencies, selectEdge), [model, search, showDependencies, selectEdge]);
  const [canvasNodes, setCanvasNodes, onCanvasNodesChange] = useNodesState<CanvasNode>(visible.nodes);

  useEffect(() => {
    setCanvasNodes(visible.nodes);
  }, [setCanvasNodes, visible.nodes]);

  useEffect(() => {
    const dirty = mutations.length > 0;
    onDirtyChange(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [mutations.length, onDirtyChange]);

  const commit = useCallback((next: EditorGraphModel, mergeKey?: string) => {
    setJournal((current) => commitJournal(current, next, mergeKey));
    setLocalError("");
  }, []);

  const run = useCallback((operation: (current: EditorGraphModel) => EditorGraphModel, mergeKey?: string) => {
    try {
      commit(operation(model), mergeKey);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "The graph command could not be applied.");
    }
  }, [commit, model]);

  const undo = () => setJournal(undoJournal);
  const redo = () => setJournal(redoJournal);
  const discard = () => {
    setJournal(createJournal(projectConfig(objects, resourceVersion)));
    setSelectedNodeID("");
    setSelectedEdgeID("");
    setLocalError("");
    setConflict(false);
  };
  const clearSelection = useCallback(() => {
    setSelectedNodeID("");
    setSelectedEdgeID("");
    setDeleteRequestedID("");
  }, []);
  const selectNode = useCallback((id: string) => {
    setSelectedNodeID(id);
    setSelectedEdgeID("");
    setDeleteRequestedID("");
  }, []);
  useEffect(() => {
    if (!selectedNodeID || !flowRef.current) return;
    void flowRef.current.fitView({nodes: [{id: selectedNodeID}], padding: .35, duration: reducedMotion ? 0 : 180});
  }, [selectedNodeID, reducedMotion]);
  const handleWorkspaceKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.matches("input, textarea, select, [contenteditable=true]")) return;
    if (event.key === "Escape") {
      clearSelection();
      return;
    }
    if (event.key === "Delete" && selectedNode?.canonical && !selectedNode.readOnly) {
      event.preventDefault();
      setDeleteRequestedID(selectedNode.id);
      return;
    }
    if (!selectedNode || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 12;
    const delta = {
      x: event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0,
      y: event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0,
    };
    run((current) => setNodePosition(current, selectedNode.id, {x: selectedNode.position.x + delta.x, y: selectedNode.position.y + delta.y}), `move:${selectedNode.id}`);
  };
  const save = async () => {
    if (!formValid) {
      setLocalError("Fix the invalid inspector field before saving.");
      return;
    }
    try {
      await onSave(mutations);
    } catch (error) {
      setConflict((error as {status?: number})?.status === 409);
      setLocalError(error instanceof Error ? error.message : "The graph batch could not be saved.");
    }
  };
  const create = () => {
    const name = newName.trim();
    run((current) => createObject(current, newKind, name));
    if (name) {
      setSelectedNodeID(`config:${newKind}:${name}`);
      setNewName("");
    }
  };
  const onConnect = (connection: Connection) => {
    const intent = connectionIntent(model, connection);
    if (!intent) {
      setLocalError("That visual connection does not represent a supported gateway relationship.");
      return;
    }
    run((current) => connectObjects(current, intent));
  };
  const downloadChangeSummary = () => {
    const blob = new Blob([JSON.stringify({expectedResourceVersion: resourceVersion, mutations}, null, 2)], {type: "application/json"});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `gateway-graph-changes-${resourceVersion.slice(0, 12)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return <section className="overflow-hidden rounded-lg border border-line bg-paper shadow-panel" aria-label="Configuration graph editor" onKeyDown={handleWorkspaceKeyDown}>
    <div className="sr-only" aria-live="polite">{selectedNode ? `${selectedNode.role} ${selectedNode.label} selected` : selectedEdge ? `${selectedEdge.label.ariaLabel} selected` : "Graph selection cleared"}</div>
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-3 py-3">
      <div className="relative min-w-[210px] flex-1 md:max-w-xs">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find object or relationship" aria-label="Find graph object or relationship" />
      </div>
      <Button variant="ghost" size="sm" onClick={undo} disabled={!journal.past.length}><Undo2 size={14} /> Undo</Button>
      <Button variant="ghost" size="sm" onClick={redo} disabled={!journal.future.length}><Redo2 size={14} /> Redo</Button>
      <Button variant="secondary" size="sm" onClick={() => commit(relayoutConfig(model))}><WandSparkles size={14} /> Auto layout</Button>
      <Button variant={showDependencies ? "primary" : "secondary"} size="sm" onClick={() => setShowDependencies((value) => !value)}><Cable size={14} /> Dependencies</Button>
      <span className="mx-1 hidden h-6 w-px bg-line md:block" />
      {mutations.length ? <><Badge tone="warning">{mutations.length} pending</Badge><Button variant="ghost" size="sm" onClick={discard}>Discard</Button></> : <Badge tone="healthy">Saved</Badge>}
      <Button size="sm" onClick={() => void save()} disabled={!mutations.length || saving || !formValid}><Save size={14} /> {saving ? "Saving…" : "Save graph"}</Button>
    </div>

    {localError ? <div className="flex flex-wrap items-start gap-2 border-b border-red-800/20 bg-red-50 px-4 py-3 text-sm text-red-900" role="alert"><CircleDot size={15} className="mt-0.5 shrink-0" /><span className="min-w-0 flex-1">{conflict ? "The saved draft changed elsewhere. Your local graph is preserved and has not overwritten it. " : null}{localError}</span>{conflict ? <><button className="text-xs underline" onClick={downloadChangeSummary}>Download changes</button><button className="text-xs underline" onClick={() => window.location.reload()}>Reload saved draft</button></> : null}<button className="text-xs underline" onClick={() => setLocalError("")}>Dismiss</button></div> : null}
    {model.warnings.length ? <div className="border-b border-warning/30 bg-amber-50 px-4 py-2 text-xs text-amber-950" role="status">{model.warnings.length} unresolved reference{model.warnings.length === 1 ? "" : "s"} in the working draft. Select affected objects for details.</div> : null}

    <div className="relative min-h-[800px]">
      <div className="min-w-0 border-b border-line lg:border-b-0">
        <div className="flex flex-wrap items-end gap-2 border-b border-line bg-canvas/55 p-3">
          <label className="grid gap-1 text-xs font-semibold text-muted"><span>Object type</span><select className="min-h-9 rounded-md border border-line bg-white px-2 text-sm text-ink" value={newKind} onChange={(event) => setNewKind(event.target.value as ConfigKind)}>{editorKinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
          <Field label="Object name"><Input className="!min-h-9" value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") create(); }} placeholder="orders-api" /></Field>
          <Button variant="secondary" size="sm" onClick={create} disabled={!newName.trim()}><Plus size={14} /> Add to draft</Button>
          <p className="ml-auto max-w-sm text-xs leading-5 text-muted">Drag traffic handles to connect. Moving a node changes only this canvas layout.</p>
        </div>

        <div className="hidden h-[720px] bg-canvas lg:block">
          {model.nodes.length ? <ReactFlow<CanvasNode, CanvasEdge>
            nodes={canvasNodes}
            edges={visible.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onConnect={onConnect}
            onInit={(instance) => { flowRef.current = instance; }}
            onNodeClick={(_, node) => selectNode(node.id)}
            onEdgeClick={(_, edge) => { setSelectedEdgeID(edge.id); setSelectedNodeID(""); }}
            onPaneClick={clearSelection}
            onNodesChange={onCanvasNodesChange}
            onNodeDragStop={(_, node) => commit(setNodePosition(model, node.id, node.position), `move:${node.id}`)}
            autoPanOnNodeFocus
            deleteKeyCode={null}
            nodesDraggable
            nodesConnectable
            edgesFocusable
            elementsSelectable
            onlyRenderVisibleElements
            fitView
            minZoom={0.2}
            maxZoom={1.8}
            proOptions={{hideAttribution: true}}
            aria-label="Editable gateway traffic graph"
            ariaLabelConfig={graphAriaLabels}
          >
            <Background color="rgb(var(--line))" gap={28} size={1} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(node) => nodeColor((node.data as CanvasNodeData).config.role)} maskColor="rgb(244 247 251 / .78)" />
          </ReactFlow> : <GraphEmptyState />}
        </div>

        <div className="grid gap-2 bg-canvas p-3 lg:hidden" aria-label="Configuration graph list fallback">
          <p className="mb-1 text-sm font-semibold">Traffic objects</p>
          {visible.nodes.filter((node) => !node.hidden).map((node) => <button key={node.id} className="flex items-center gap-3 rounded-md border border-line bg-white p-3 text-left" onClick={() => selectNode(node.id)}>
            <span className="h-3 w-3 rounded-full" style={{background: nodeColor(node.data.config.role)}} />
            <span className="min-w-0 flex-1"><span className="block truncate font-mono text-sm font-medium">{node.data.config.label}</span><span className="block truncate text-xs text-muted">{node.data.config.role} · {node.data.config.summary}</span></span><ChevronRight size={16} className="text-muted" />
          </button>)}
          {!model.nodes.length ? <GraphEmptyState /> : null}
          <p className="mt-3 text-xs leading-5 text-muted">On narrow screens, choose relationships in the inspector. The desktop canvas adds pointer drag-and-connect controls.</p>
        </div>
      </div>

      {selectedNode || selectedEdge ? <div className="relative lg:absolute lg:bottom-4 lg:right-4 lg:top-20 lg:z-20 lg:w-[340px] lg:overflow-auto lg:rounded-lg lg:border lg:border-line lg:shadow-xl">
        <Button className="absolute right-2 top-2 z-20 bg-white" variant="ghost" size="icon" aria-label="Close graph inspector" onClick={clearSelection}><X size={16} /></Button>
        <GraphInspector
          model={model}
          node={selectedNode}
          edge={selectedEdge}
          deleteRequested={deleteRequestedID === selectedNode?.id}
          schemas={schemas}
          saving={saving}
          setFormValid={setFormValid}
          run={run}
          selectNode={selectNode}
          onNotice={onNotice}
        />
      </div> : null}
    </div>
  </section>;
}

function graphElements(model: EditorGraphModel, search: string, showDependencies: boolean, onSelectEdge: (id: string) => void): {nodes: CanvasNode[]; edges: CanvasEdge[]} {
  const needle = search.trim().toLowerCase();
  const dependencyRoles = new Set(["gateway", "policy", "certificate", "expert"]);
  const nodes: CanvasNode[] = model.nodes.map((node) => {
    const object = node.canonical ? model.objects[`${node.canonical.kind}:${node.canonical.name}`]?.working : undefined;
    const rules = node.role === "route" ? records(object?.spec.rules).map((rule, index) => ({
      id: `rule:${node.canonical?.name}:${stringValue(rule.name) || index}`,
      name: stringValue(rule.name) || `Rule ${index + 1}`,
      summary: ruleSummary(rule, index),
    })) : [];
    const hidden = (!showDependencies && dependencyRoles.has(node.role))
      || Boolean(needle && !`${node.label} ${node.role} ${node.summary}`.toLowerCase().includes(needle));
    return {id: node.id, type: "config", position: node.position, data: {config: node, rules}, hidden, selected: false, draggable: true};
  });
  const visibleIDs = new Set(nodes.filter((node) => !node.hidden).map((node) => node.id));
  const edges: CanvasEdge[] = model.edges.map((edge) => ({
    id: edge.id,
    type: "condition",
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
    data: {config: edge, onSelect: onSelectEdge},
    hidden: !visibleIDs.has(edge.source) || !visibleIDs.has(edge.target) || (!showDependencies && !edge.participatesInLayout)
      || Boolean(needle && !`${edge.label.primary} ${edge.label.secondary ?? ""}`.toLowerCase().includes(needle) && (!visibleIDs.has(edge.source) || !visibleIDs.has(edge.target))),
    label: edge.label.primary,
    ariaLabel: edge.label.ariaLabel,
    focusable: true,
    markerEnd: {type: MarkerType.ArrowClosed, width: 12, height: 12, color: edgeColor(edge.kind)},
    style: {stroke: edgeColor(edge.kind), strokeWidth: edge.kind === "policy-attachment" ? 1 : 1.4, strokeDasharray: edge.participatesInLayout ? undefined : "5 4"},
  }));
  return {nodes, edges};
}

const ConfigCanvasNode = memo(function ConfigCanvasNode({data, selected}: NodeProps<CanvasNode>) {
  const {config, rules} = data;
  const trafficTarget = ["route", "upstream", "terminal"].includes(config.role);
  const trafficSource = config.role === "listener" || (config.role === "route" && !rules.length);
  const policyTarget = ["gateway", "listener", "route"].includes(config.role);
  const dependencySource = config.role === "policy" || config.role === "certificate";
  return <article className={`w-[224px] rounded-md bg-white ${selected ? "ring-2 ring-signal" : "border border-line"} shadow-[0_2px_8px_rgb(15_23_42_/_0.08)]`} aria-label={`${config.role} ${config.label}. ${config.summary}`}>
    {trafficTarget ? <Handle type="target" position={Position.Left} id="traffic-in" className="!h-3 !w-3 !border-2 !border-white !bg-signal" /> : null}
    {policyTarget ? <Handle type="target" position={Position.Top} id="policy" className="!h-2.5 !w-2.5 !border-2 !border-white !bg-violet-600" /> : null}
    <header className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
      <span className="h-2 w-2 rounded-full" style={{background: nodeColor(config.role)}} />
      <span className="text-[.64rem] font-semibold uppercase tracking-[.06em] text-muted">{config.role}</span>
      {config.inlinePolicyCount ? <span className="ml-auto rounded-full bg-violet-50 px-2 py-0.5 text-[.64rem] font-medium text-violet-800">{config.inlinePolicyCount} inline</span> : null}
    </header>
    <div className="px-2.5 py-2">
      <h3 className="truncate font-mono text-[.8rem] font-medium text-ink">{config.label}</h3>
      <p className="mt-0.5 truncate text-[.68rem] leading-4 text-muted">{config.summary}</p>
    </div>
    {rules.length ? <div className="border-t border-line">
      {rules.map((rule) => <div key={rule.id} className="relative border-b border-line/70 px-2.5 py-1.5 last:border-b-0">
        <p className="truncate text-[.7rem] font-medium">{rule.name}</p><p className="mt-0.5 truncate font-mono text-[.6rem] text-muted">{rule.summary}</p>
        <Handle type="source" position={Position.Right} id={rule.id} className="!h-3 !w-3 !border-2 !border-white !bg-signal" />
        <Handle type="target" position={Position.Left} id={`${rule.id}:policy`} className="!h-2.5 !w-2.5 !border-2 !border-white !bg-violet-600" />
      </div>)}
    </div> : null}
    {trafficSource ? <Handle type="source" position={Position.Right} id={config.role === "route" ? "forward" : "traffic-out"} className="!h-3 !w-3 !border-2 !border-white !bg-signal" /> : null}
    {dependencySource ? <Handle type="source" position={Position.Right} id={config.role === "policy" ? "policy-out" : "certificate-out"} className="!h-3 !w-3 !border-2 !border-white !bg-violet-600" /> : null}
  </article>;
});

const ConditionEdge = memo(function ConditionEdge(props: EdgeProps<CanvasEdge>) {
  const [path, labelX, labelY] = getBezierPath(props);
  const config = props.data?.config;
  return <><BaseEdge path={path} markerEnd={props.markerEnd} style={props.style} /><EdgeLabelRenderer>{config ? <button
    type="button"
    className="nodrag nopan max-w-[160px] -translate-x-1/2 -translate-y-1/2 rounded-md border border-line bg-white/95 px-1.5 py-0.5 text-left shadow-[0_1px_4px_rgb(15_23_42_/_0.12)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-signal"
    style={{position: "absolute", transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, pointerEvents: "all"}}
    aria-label={config.label.ariaLabel}
    title={config.label.ariaLabel}
    onClick={() => props.data?.onSelect(config.id)}
    onFocus={() => props.data?.onSelect(config.id)}
  ><span className="block truncate font-mono text-[.62rem] font-medium text-ink">{config.label.primary}</span>{config.label.secondary ? <span className="block truncate text-[.58rem] text-muted">{config.label.secondary}</span> : null}</button> : null}</EdgeLabelRenderer></>;
});

const nodeTypes = {config: ConfigCanvasNode};
const edgeTypes = {condition: ConditionEdge};

function GraphInspector({model, node, edge, deleteRequested, schemas, saving, setFormValid, run, selectNode, onNotice}: {
  model: EditorGraphModel;
  node?: ConfigNode;
  edge?: ConfigEdge;
  deleteRequested: boolean;
  schemas: SchemaBundle;
  saving: boolean;
  setFormValid: (valid: boolean) => void;
  run: (operation: (current: EditorGraphModel) => EditorGraphModel, mergeKey?: string) => void;
  selectNode: (id: string) => void;
  onNotice: (message: string) => void;
}) {
  useEffect(() => { setFormValid(true); }, [node?.id, edge?.id, setFormValid]);
  if (edge) return <EdgeInspector model={model} edge={edge} run={run} />;
  if (!node) return <aside className="bg-white p-5"><p className="eyebrow text-muted">Inspector</p><h2 className="mt-2 text-xl font-semibold">Select a graph object</h2><p className="mt-3 max-w-sm text-sm leading-6 text-muted">Choose a node to edit every protocol field, or choose an edge to inspect the exact attachment path and route match. Pointer connections and the relationship controls here produce the same draft mutation.</p><div className="mt-6 border-t border-line pt-5"><p className="text-sm font-semibold">Graph semantics</p><ul className="mt-3 grid gap-2 text-xs leading-5 text-muted"><li>Blue solid edges carry traffic.</li><li>Violet dashed edges attach shared Policy or Certificate objects.</li><li>Dragging nodes changes layout only.</li></ul></div></aside>;
  if (!node.canonical || node.role === "certificate" || node.role === "terminal" || node.role === "expert") {
    return <aside className="bg-white p-5"><p className="eyebrow text-muted">{node.role}</p><h2 className="mt-2 break-words font-mono text-lg font-medium">{node.label}</h2><p className="mt-3 text-sm leading-6 text-muted">{node.summary}</p>{node.role === "certificate" ? <p className="mt-5 text-xs leading-5 text-muted">Certificate material is managed in Certificates. This canonical node shows every Listener reference without duplicating the certificate object.</p> : null}{node.role === "expert" ? <div className="mt-5 rounded-md border border-line bg-canvas p-4"><p className="text-xs leading-5 text-muted">Native Envoy resources remain visible but are not structurally rewritten by Graph. Use the expert resource editor or YAML source so every native field stays intact.</p><a className="mt-3 inline-flex min-h-9 items-center rounded-md bg-ink px-3 text-xs font-semibold text-white" href="/expert">Open Envoy resources</a></div> : null}</aside>;
  }
  const key = `${node.canonical.kind}:${node.canonical.name}`;
  const object = model.objects[key]?.working;
  if (!object) return null;
  const schema = schemaForKind(schemas, object.kind);
  return <ObjectInspector
    model={model}
    object={object}
    node={node}
    deleteRequested={deleteRequested}
    schema={schema}
    schemas={schemas}
    saving={saving}
    setFormValid={setFormValid}
    run={run}
    selectNode={selectNode}
    onNotice={onNotice}
  />;
}

function ObjectInspector({model, object, node, deleteRequested, schema, schemas, saving, setFormValid, run, selectNode, onNotice}: {
  model: EditorGraphModel;
  object: ConfigObject;
  node: ConfigNode;
  deleteRequested: boolean;
  schema: ReturnType<typeof schemaForKind>;
  schemas: SchemaBundle;
  saving: boolean;
  setFormValid: (valid: boolean) => void;
  run: (operation: (current: EditorGraphModel) => EditorGraphModel, mergeKey?: string) => void;
  selectNode: (id: string) => void;
  onNotice: (message: string) => void;
}) {
  const [rename, setRename] = useState(object.metadata.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { setRename(object.metadata.name); setConfirmDelete(false); }, [object.kind, object.metadata.name]);
  useEffect(() => { if (deleteRequested) setConfirmDelete(true); }, [deleteRequested]);
  const references = model.edges.filter((edge) => edge.source === node.id || edge.target === node.id);
  const routeRules = object.kind === "Route" ? records(object.spec.rules) : [];
  return <aside className="scrollbar-thin max-h-[720px] overflow-auto bg-white">
    <div className="sticky top-0 z-10 border-b border-line bg-white px-5 py-4">
      <p className="eyebrow text-muted">{object.kind} / working draft</p>
      <h2 className="mt-1 break-words font-mono text-lg font-medium">{object.metadata.name}</h2>
      <div className="mt-3 flex flex-wrap gap-2"><Badge>{references.length} relationships</Badge>{node.inlinePolicyCount ? <Badge>{node.inlinePolicyCount} inline policies</Badge> : null}</div>
    </div>

    <div className="grid gap-6 p-5">
      <section>
        <p className="text-sm font-semibold">Identity & impact</p>
        <p className="mt-1 text-xs leading-5 text-muted">Rename rewrites every supported reference in one atomic batch.</p>
        <div className="mt-3 flex gap-2"><Input value={rename} onChange={(event) => setRename(event.target.value)} aria-label="New object name" disabled={object.kind === "Gateway"} /><Button variant="secondary" size="sm" disabled={rename === object.metadata.name || saving || object.kind === "Gateway"} onClick={() => {
          const oldName = object.metadata.name;
          run((current) => renameObject(current, object.kind, oldName, rename));
          selectNode(`config:${object.kind}:${rename}`);
        }}>Rename</Button></div>
        <div className="mt-3 grid gap-1">{references.slice(0, 6).map((reference) => <p key={reference.id} className="truncate font-mono text-[.65rem] text-muted" title={reference.attachment.path}>{reference.kind} · {reference.attachment.path}</p>)}{references.length > 6 ? <p className="text-xs text-muted">+{references.length - 6} more relationships</p> : null}</div>
      </section>

      <RelationshipEditor model={model} object={object} run={run} />

      {routeRules.length ? <section className="border-t border-line pt-5"><p className="text-sm font-semibold">Ordered route rules</p><p className="mt-1 text-xs leading-5 text-muted">Priority is protocol behavior. Move a rule here to update every edge label.</p><div className="mt-3 grid gap-2">{routeRules.map((rule, index) => <div key={stringValue(rule.name) || index} className="flex items-center gap-2 rounded-md border border-line p-2"><span className="w-7 font-mono text-xs text-muted">#{index + 1}</span><span className="min-w-0 flex-1 truncate text-xs font-medium">{stringValue(rule.name) || `Rule ${index + 1}`}</span><Button variant="ghost" size="icon" aria-label={`Move rule ${index + 1} up`} disabled={index === 0} onClick={() => run((current) => reorderRule(current, object.metadata.name, index, index - 1))}><ArrowUp size={14} /></Button><Button variant="ghost" size="icon" aria-label={`Move rule ${index + 1} down`} disabled={index === routeRules.length - 1} onClick={() => run((current) => reorderRule(current, object.metadata.name, index, index + 1))}><ArrowDown size={14} /></Button></div>)}</div></section> : null}

      <section className="border-t border-line pt-5">
        <div className="mb-4 flex items-start gap-3"><Braces size={17} className="mt-0.5 text-signal" /><div><p className="text-sm font-semibold">All protocol fields</p><p className="mt-1 text-xs leading-5 text-muted">Fields that are not graph relationships remain editable and preserved here.</p></div></div>
        <SchemaForm
          bundle={schemas}
          schema={schema}
          value={object}
          onChange={(value) => run((current) => updateObject(current, value as ConfigObject), `field:${object.kind}:${object.metadata.name}`)}
          readOnlyPaths={["apiVersion", "kind", "metadata.name"]}
          onValidityChange={setFormValid}
        />
      </section>

      <section className="border-t border-line pt-5">
        {!confirmDelete ? <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Delete and detach</Button> : <div className="rounded-md border border-red-800/25 bg-red-50 p-3"><p className="text-sm font-semibold text-red-950">Delete {object.kind}/{object.metadata.name}?</p><p className="mt-1 text-xs leading-5 text-red-900">The graph will remove supported inbound references in the same batch. Validation still verifies the complete result.</p><div className="mt-3 flex gap-2"><Button variant="danger" size="sm" onClick={() => { run((current) => deleteObject(current, object.kind, object.metadata.name)); selectNode(""); onNotice(`${object.kind}/${object.metadata.name} marked for deletion with its graph references detached.`); }}>Confirm delete</Button><Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button></div></div>}
      </section>
    </div>
  </aside>;
}

function RelationshipEditor({model, object, run}: {model: EditorGraphModel; object: ConfigObject; run: (operation: (current: EditorGraphModel) => EditorGraphModel) => void}) {
  const [candidate, setCandidate] = useState("");
  const targets = relationshipTargets(model, object);
  if (!targets.length || !["Listener", "Route", "Policy"].includes(object.kind)) return null;
  const add = () => {
    if (!candidate) return;
    const [kind, name, handle = ""] = candidate.split("|");
    let intent: ConnectionIntent | undefined;
    if (object.kind === "Listener" && kind === "Route") intent = {kind: "listener-route", source: `config:Listener:${object.metadata.name}`, target: `config:Route:${name}`};
    if (object.kind === "Route" && kind === "Upstream") intent = {kind: handle === "forward" ? "l4-forward" : "rule-backend", source: `config:Route:${object.metadata.name}`, target: `config:Upstream:${name}`, sourceHandle: handle};
    if (object.kind === "Policy") intent = {kind: "policy-attachment", source: `config:Policy:${object.metadata.name}`, target: `config:${kind}:${name}` as ConnectionIntent["target"], targetHandle: handle || "policy"};
    if (intent) run((current) => connectObjects(current, intent));
    setCandidate("");
  };
  return <section className="border-t border-line pt-5"><p className="text-sm font-semibold">Add relationship</p><p className="mt-1 text-xs leading-5 text-muted">Keyboard equivalent to dragging a connection handle.</p><div className="mt-3 grid gap-2"><select className="min-h-10 w-full rounded-md border border-line bg-white px-3 text-sm" value={candidate} onChange={(event) => setCandidate(event.target.value)} aria-label="Relationship target"><option value="">Choose target…</option>{targets.map((target) => <option key={target.value} value={target.value}>{target.label}</option>)}</select><Button variant="secondary" size="sm" onClick={add} disabled={!candidate}><Network size={14} /> Connect</Button></div></section>;
}

function EdgeInspector({model, edge, run}: {model: EditorGraphModel; edge: ConfigEdge; run: (operation: (current: EditorGraphModel) => EditorGraphModel) => void}) {
  const source = model.nodes.find((node) => node.id === edge.source);
  const target = model.nodes.find((node) => node.id === edge.target);
  return <aside className="bg-white p-5"><p className="eyebrow text-muted">Relationship / {edge.kind}</p><h2 className="mt-2 text-lg font-semibold">{source?.label ?? edge.source} <ChevronRight className="inline" size={16} /> {target?.label ?? edge.target}</h2><div className="mt-5 rounded-md bg-canvas p-4"><p className="font-mono text-xs font-medium">{edge.label.primary}</p>{edge.label.secondary ? <p className="mt-1 text-xs text-muted">{edge.label.secondary}</p> : null}<ul className="mt-3 grid gap-1 text-xs leading-5 text-muted">{edge.label.details.map((detail) => <li key={detail}>• {detail}</li>)}</ul></div><div className="mt-5"><p className="text-xs font-semibold text-muted">Mutation path</p><code className="mt-2 block break-all rounded-md bg-ink p-3 text-[.68rem] leading-5 text-white">{edge.attachment.owner.kind}/{edge.attachment.owner.name}<br />{edge.attachment.path}</code></div><Button className="mt-5" variant="danger" size="sm" onClick={() => run((current) => disconnectEdge(current, edge))}><Trash2 size={14} /> Disconnect relationship</Button></aside>;
}

function relationshipTargets(model: EditorGraphModel, object: ConfigObject): {value: string; label: string}[] {
  if (object.kind === "Listener") return model.nodes.filter((node) => node.role === "route").map((node) => ({value: `Route|${node.canonical?.name}`, label: `Route / ${node.label}`}));
  if (object.kind === "Route") {
    const rules = records(object.spec.rules);
    if (!rules.length) return model.nodes.filter((node) => node.role === "upstream").map((node) => ({value: `Upstream|${node.canonical?.name}|forward`, label: `Forward → Upstream / ${node.label}`}));
    return rules.flatMap((rule, index) => model.nodes.filter((node) => node.role === "upstream").map((node) => {
      const handle = `rule:${object.metadata.name}:${stringValue(rule.name) || index}`;
      return {value: `Upstream|${node.canonical?.name}|${handle}`, label: `#${index + 1} → Upstream / ${node.label}`};
    }));
  }
  if (object.kind === "Policy") return model.nodes.filter((node) => ["gateway", "listener", "route"].includes(node.role)).flatMap((node) => {
    const target = [{value: `${node.canonical?.kind}|${node.canonical?.name}|policy`, label: `${node.canonical?.kind} / ${node.label}`}];
    if (node.canonical?.kind !== "Route") return target;
    const route = model.objects[`Route:${node.canonical.name}`]?.working;
    const rules = records(route?.spec.rules);
    return target.concat(rules.map((rule, index) => ({
      value: `Route|${node.canonical?.name}|rule:${node.canonical?.name}:${stringValue(rule.name) || index}:policy`,
      label: `Route / ${node.label} · #${index + 1} ${stringValue(rule.name) || "rule"}`,
    })));
  });
  return [];
}

function GraphEmptyState() {
  return <div className="grid min-h-[420px] place-items-center p-6 text-center"><div><Network className="mx-auto text-signal" /><h3 className="mt-4 text-lg font-semibold">Build the first traffic path</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted">Create a Listener, Route and Upstream above, then connect them in traffic order. YAML source remains available for full-document editing.</p></div></div>;
}

function connectionIntent(model: EditorGraphModel, connection: Connection): ConnectionIntent | undefined {
  const source = model.nodes.find((node) => node.id === connection.source);
  const target = model.nodes.find((node) => node.id === connection.target);
  if (!source || !target) return undefined;
  if (source.role === "listener" && target.role === "route") return {kind: "listener-route", source: source.id, target: target.id, sourceHandle: connection.sourceHandle ?? undefined, targetHandle: connection.targetHandle ?? undefined};
  if (source.role === "route" && target.role === "upstream") return {kind: connection.sourceHandle?.startsWith("rule:") ? "rule-backend" : "l4-forward", source: source.id, target: target.id, sourceHandle: connection.sourceHandle ?? undefined};
  if (source.role === "policy" && ["gateway", "listener", "route"].includes(target.role)) return {kind: "policy-attachment", source: source.id, target: target.id, targetHandle: connection.targetHandle ?? undefined};
  return undefined;
}

function ruleSummary(rule: Record<string, unknown>, index: number): string {
  const match = asRecord(rule.match);
  const methods = Array.isArray(match.methods) && match.methods.length ? match.methods.join(",") : "ANY";
  const path = asRecord(match.path);
  const pathValue = stringValue(path.exact) || stringValue(path.prefix) || stringValue(path.regex) || "/*";
  return `#${index + 1} ${methods} · ${pathValue}`;
}

function nodeColor(role: ConfigNode["role"]): string {
  return {gateway: "#475569", listener: "#2563eb", route: "#7c3aed", upstream: "#0f766e", policy: "#9333ea", certificate: "#d97706", expert: "#64748b", terminal: "#be123c"}[role];
}

function edgeColor(kind: ConfigEdge["kind"]): string {
  return kind === "policy-attachment" || kind === "certificate-attachment" ? "#7c3aed" : kind === "terminal" ? "#be123c" : "#2563eb";
}

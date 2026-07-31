import type {ConfigEdge, ConfigNode, ConfigObjectState, EditorGraphModel} from "./types";

type CollectionChange<T> = {
  id: string;
  before?: T;
  after?: T;
  beforeIndex: number;
  afterIndex: number;
};

export type ModelPatch = {
  nodes: CollectionChange<ConfigNode>[];
  edges: CollectionChange<ConfigEdge>[];
  objects: {key: string; before?: ConfigObjectState; after?: ConfigObjectState}[];
  warnings?: {before: string[]; after: string[]};
  resourceVersion?: {before: string; after: string};
};

export type HistoryEntry = {
  patch: ModelPatch;
  mergeKey?: string;
  timestamp: number;
};

export type GraphJournal = {
  past: HistoryEntry[];
  present: EditorGraphModel;
  future: HistoryEntry[];
};

export function createJournal(present: EditorGraphModel): GraphJournal {
  return {past: [], present, future: []};
}

export function commitJournal(journal: GraphJournal, next: EditorGraphModel, mergeKey?: string, now = Date.now()): GraphJournal {
  if (sameValue(journal.present, next)) return journal;
  const latest = journal.past.at(-1);
  const shouldMerge = Boolean(mergeKey && latest?.mergeKey === mergeKey && now - latest.timestamp < 500);
  if (shouldMerge && latest) {
    const original = applyModelPatch(journal.present, latest.patch, "reverse");
    const merged = {patch: createModelPatch(original, next), mergeKey, timestamp: now};
    return {past: [...journal.past.slice(0, -1), merged], present: next, future: []};
  }
  return {
    past: [...journal.past, {patch: createModelPatch(journal.present, next), mergeKey, timestamp: now}].slice(-100),
    present: next,
    future: [],
  };
}

export function undoJournal(journal: GraphJournal): GraphJournal {
  const entry = journal.past.at(-1);
  if (!entry) return journal;
  return {
    past: journal.past.slice(0, -1),
    present: applyModelPatch(journal.present, entry.patch, "reverse"),
    future: [entry, ...journal.future].slice(0, 100),
  };
}

export function redoJournal(journal: GraphJournal): GraphJournal {
  const entry = journal.future[0];
  if (!entry) return journal;
  return {
    past: [...journal.past, entry].slice(-100),
    present: applyModelPatch(journal.present, entry.patch, "forward"),
    future: journal.future.slice(1),
  };
}

export function createModelPatch(before: EditorGraphModel, after: EditorGraphModel): ModelPatch {
  const warningsChanged = !sameValue(before.warnings, after.warnings);
  return {
    nodes: collectionChanges(before.nodes, after.nodes, (node) => node.id),
    edges: collectionChanges(before.edges, after.edges, (edge) => edge.id),
    objects: recordChanges(before.objects, after.objects),
    warnings: warningsChanged ? {before: before.warnings, after: after.warnings} : undefined,
    resourceVersion: before.resourceVersion === after.resourceVersion ? undefined : {before: before.resourceVersion, after: after.resourceVersion},
  };
}

export function applyModelPatch(model: EditorGraphModel, patch: ModelPatch, direction: "forward" | "reverse"): EditorGraphModel {
  const side = direction === "forward" ? "after" : "before";
  const objects = {...model.objects};
  for (const change of patch.objects) {
    const value = change[side];
    if (value) objects[change.key] = value;
    else delete objects[change.key];
  }
  return {
    resourceVersion: patch.resourceVersion?.[side] ?? model.resourceVersion,
    nodes: applyCollection(model.nodes, patch.nodes, side, (node) => node.id),
    edges: applyCollection(model.edges, patch.edges, side, (edge) => edge.id),
    objects,
    warnings: patch.warnings?.[side] ?? model.warnings,
  };
}

function collectionChanges<T>(before: readonly T[], after: readonly T[], id: (value: T) => string): CollectionChange<T>[] {
  const beforeByID = new Map(before.map((value, index) => [id(value), {value, index}]));
  const afterByID = new Map(after.map((value, index) => [id(value), {value, index}]));
  return [...new Set([...beforeByID.keys(), ...afterByID.keys()])].flatMap((key) => {
    const oldValue = beforeByID.get(key);
    const newValue = afterByID.get(key);
    if (oldValue && newValue && oldValue.index === newValue.index && sameValue(oldValue.value, newValue.value)) return [];
    return [{
      id: key,
      before: oldValue?.value,
      after: newValue?.value,
      beforeIndex: oldValue?.index ?? -1,
      afterIndex: newValue?.index ?? -1,
    }];
  });
}

function recordChanges(before: Record<string, ConfigObjectState>, after: Record<string, ConfigObjectState>): ModelPatch["objects"] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((key) => {
    if (sameValue(before[key], after[key])) return [];
    return [{key, before: before[key], after: after[key]}];
  });
}

function applyCollection<T>(
  current: readonly T[],
  changes: readonly CollectionChange<T>[],
  side: "before" | "after",
  id: (value: T) => string,
): T[] {
  const changed = new Set(changes.map((change) => change.id));
  const result = current.filter((value) => !changed.has(id(value)));
  const additions = changes
    .filter((change) => change[side] !== undefined)
    .sort((left, right) => left[`${side}Index`] - right[`${side}Index`]);
  for (const change of additions) {
    result.splice(Math.max(0, Math.min(change[`${side}Index`], result.length)), 0, change[side] as T);
  }
  return result;
}

function sameValue(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

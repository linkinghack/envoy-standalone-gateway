import {asRecord, records, strings, stringValue} from "./labels";
import {canConnect} from "./connections";
import {objectKey, projectConfig} from "./projection";
import type {ConfigEdge, ConfigKind, ConfigObject, ConnectionIntent, EditorGraphModel} from "./types";

export function createObject(model: EditorGraphModel, kind: ConfigKind, name: string): EditorGraphModel {
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw new Error("Object name must be a lowercase DNS-style name.");
  if (model.objects[`${kind}:${name}`]?.working) throw new Error(`${kind}/${name} already exists.`);
  if (kind === "Gateway" && name !== "default") throw new Error("Gateway metadata.name must be default.");
  return mutateWorking(model, (working) => {
    working.push(defaultObject(kind, name));
  });
}

export function updateObject(model: EditorGraphModel, object: ConfigObject): EditorGraphModel {
  const key = objectKey(object);
  if (!model.objects[key]?.working) throw new Error(`${object.kind}/${object.metadata.name} is not in the working graph.`);
  return mutateWorking(model, (working) => {
    const index = working.findIndex((candidate) => objectKey(candidate) === key);
    working[index] = structuredClone(object);
  });
}

export function connectObjects(model: EditorGraphModel, intent: ConnectionIntent): EditorGraphModel {
  const decision = canConnect(intent, model);
  if (!decision.allowed) throw new Error(decision.reason);
  const source = model.nodes.find((node) => node.id === intent.source);
  const target = model.nodes.find((node) => node.id === intent.target);
  if (!source?.canonical || !target?.canonical) throw new Error("Choose two configuration objects before connecting them.");
  const sourceRef = source.canonical;
  const targetRef = target.canonical;

  return mutateWorking(model, (working) => {
    const sourceObject = findWorking(working, sourceRef.kind, sourceRef.name);
    const targetObject = findWorking(working, targetRef.kind, targetRef.name);
    switch (intent.kind) {
      case "listener-route":
        targetObject.spec.listeners = unique([...strings(targetObject.spec.listeners), sourceRef.name]);
        break;
      case "rule-backend": {
        const rule = ruleForHandle(targetObjectOr(sourceObject, "Route"), intent.sourceHandle);
        rule.backends = [...records(rule.backends), {upstream: targetRef.name}];
        break;
      }
      case "l4-forward":
        sourceObject.spec.forward = {...asRecord(sourceObject.spec.forward), upstream: targetRef.name};
        delete sourceObject.spec.rules;
        break;
      case "policy-attachment": {
        const route = targetObject;
        if (intent.targetHandle?.startsWith("rule:")) {
          const rule = ruleForHandle(route, intent.targetHandle.replace(/:policy$/, ""));
          rule.policies = unique([...policyRefs(rule.policies), sourceRef.name]);
        } else {
          targetObject.spec.policies = unique([...policyRefs(targetObject.spec.policies), sourceRef.name]);
        }
        break;
      }
      case "certificate-attachment": {
        const tls = asRecord(targetObject.spec.tls);
        tls.certificates = [...records(tls.certificates), {ref: sourceRef.name}];
        targetObject.spec.tls = tls;
        break;
      }
      case "terminal":
        throw new Error("Choose redirect or direct response from the Route inspector.");
    }
  });
}

export function disconnectEdge(model: EditorGraphModel, edge: ConfigEdge): EditorGraphModel {
  return mutateWorking(model, (working) => {
    const owner = findWorking(working, edge.attachment.owner.kind, edge.attachment.owner.name);
    switch (edge.kind) {
      case "listener-route":
        owner.spec.listeners = strings(owner.spec.listeners).filter((name) => name !== edge.attachment.target.name);
        break;
      case "rule-backend": {
        const {ruleIndex, itemIndex} = pathIndices(edge.attachment.path, /spec\.rules\[(\d+)]\.backends\[(\d+)]/);
        const rules = records(owner.spec.rules);
        const rule = rules[ruleIndex];
        rule.backends = records(rule.backends).filter((_, index) => index !== itemIndex);
        owner.spec.rules = rules;
        break;
      }
      case "l4-forward": {
        const forward = asRecord(owner.spec.forward);
        delete forward.upstream;
        owner.spec.forward = forward;
        break;
      }
      case "policy-attachment": {
        const ruleMatch = edge.attachment.path.match(/spec\.rules\[(\d+)]\.policies\[(\d+)]/);
        if (ruleMatch) {
          const rules = records(owner.spec.rules);
          const rule = rules[Number(ruleMatch[1])];
          rule.policies = removeAt(Array.isArray(rule.policies) ? rule.policies : [], Number(ruleMatch[2]));
          owner.spec.rules = rules;
        } else {
          const match = edge.attachment.path.match(/spec\.policies\[(\d+)]/);
          if (match) owner.spec.policies = removeAt(Array.isArray(owner.spec.policies) ? owner.spec.policies : [], Number(match[1]));
        }
        break;
      }
      case "certificate-attachment": {
        const match = edge.attachment.path.match(/spec\.tls\.certificates\[(\d+)]/);
        const tls = asRecord(owner.spec.tls);
        if (match) tls.certificates = removeAt(records(tls.certificates), Number(match[1]));
        owner.spec.tls = tls;
        break;
      }
      case "terminal": {
        const ruleMatch = edge.attachment.path.match(/spec\.rules\[(\d+)]\.(redirect|directResponse)/);
        if (!ruleMatch) break;
        const rules = records(owner.spec.rules);
        delete rules[Number(ruleMatch[1])][ruleMatch[2]];
        owner.spec.rules = rules;
        break;
      }
    }
  });
}

export function deleteObject(model: EditorGraphModel, kind: ConfigKind, name: string): EditorGraphModel {
  return mutateWorking(model, (working) => {
    removeReferences(working, kind, name);
    const index = working.findIndex((object) => object.kind === kind && object.metadata.name === name);
    if (index < 0) throw new Error(`${kind}/${name} is not in the working graph.`);
    working.splice(index, 1);
  });
}

export function renameObject(model: EditorGraphModel, kind: ConfigKind, oldName: string, newName: string): EditorGraphModel {
  if (kind === "Gateway") throw new Error("The singleton Gateway/default object cannot be renamed.");
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(newName)) throw new Error("Object name must be a lowercase DNS-style name.");
  if (model.objects[`${kind}:${newName}`]?.working) throw new Error(`${kind}/${newName} already exists.`);
  return mutateWorking(model, (working) => {
    replaceReferences(working, kind, oldName, newName);
    const object = findWorking(working, kind, oldName);
    object.metadata = {...object.metadata, name: newName};
  });
}

export function reorderRule(model: EditorGraphModel, routeName: string, from: number, to: number): EditorGraphModel {
  return mutateWorking(model, (working) => {
    const route = findWorking(working, "Route", routeName);
    const rules = records(route.spec.rules);
    if (from < 0 || from >= rules.length || to < 0 || to >= rules.length) throw new Error("Rule order is outside the Route.");
    const [rule] = rules.splice(from, 1);
    rules.splice(to, 0, rule);
    route.spec.rules = rules;
  });
}

export function setNodePosition(model: EditorGraphModel, nodeID: string, position: {x: number; y: number}): EditorGraphModel {
  return {...model, nodes: model.nodes.map((node) => node.id === nodeID ? {...node, position, positionMode: "manual"} : node)};
}

function mutateWorking(model: EditorGraphModel, mutate: (working: ConfigObject[]) => void): EditorGraphModel {
  const working = Object.values(model.objects).flatMap((state) => state.working ? [structuredClone(state.working)] : []);
  mutate(working);
  const projected = projectConfig(working, model.resourceVersion);
  const previousPositions = new Map(model.nodes.map((node) => [node.id, node]));
  projected.nodes = projected.nodes.map((node) => {
    const previous = previousPositions.get(node.id);
    return previous ? {...node, position: previous.position, positionMode: previous.positionMode} : node;
  });

  const merged = {...model.objects};
  for (const [key, state] of Object.entries(projected.objects)) {
    merged[key] = {base: model.objects[key]?.base, working: state.working};
  }
  for (const [key, state] of Object.entries(model.objects)) {
    if (state.working && !projected.objects[key]) merged[key] = {base: state.base, working: undefined};
  }
  projected.objects = merged;
  return projected;
}

function defaultObject(kind: ConfigKind, name: string): ConfigObject {
  const spec: Record<string, unknown> = {};
  if (kind === "Listener") Object.assign(spec, {port: 8080, protocol: "HTTP"});
  if (kind === "Route") Object.assign(spec, {listeners: [], rules: [{match: {path: {prefix: "/"}}, backends: []}]});
  if (kind === "Upstream") Object.assign(spec, {endpoints: [{address: "127.0.0.1", port: 8080}]});
  if (kind === "Policy") Object.assign(spec, {headerModifier: {request: {}}});
  if (kind === "EnvoyResources") Object.assign(spec, {resources: []});
  return {apiVersion: "esgw/v1alpha1", kind, metadata: {name}, spec};
}

function findWorking(working: ConfigObject[], kind: string, name: string): ConfigObject {
  const object = working.find((candidate) => candidate.kind === kind && candidate.metadata.name === name);
  if (!object) throw new Error(`${kind}/${name} is not in the working graph.`);
  return object;
}

function targetObjectOr(object: ConfigObject, kind: ConfigKind): ConfigObject {
  if (object.kind !== kind) throw new Error(`Expected ${kind}, got ${object.kind}.`);
  return object;
}

function ruleForHandle(route: ConfigObject, handle?: string): Record<string, unknown> {
  if (!handle) throw new Error("Choose an ordered Route rule.");
  const prefix = `rule:${route.metadata.name}:`;
  if (!handle.startsWith(prefix)) throw new Error("The selected rule does not belong to this Route.");
  const key = handle.slice(prefix.length).replace(/:policy$/, "");
  const rules = records(route.spec.rules);
  const rule = rules.find((candidate, index) => (stringValue(candidate.name) || String(index)) === key);
  if (!rule) throw new Error("The selected Route rule no longer exists.");
  return rule;
}

function removeReferences(working: ConfigObject[], kind: ConfigKind, name: string) {
  if (kind === "Listener") {
    working.filter((object) => object.kind === "Route").forEach((route) => { route.spec.listeners = strings(route.spec.listeners).filter((value) => value !== name); });
  }
  if (kind === "Upstream") {
    working.filter((object) => object.kind === "Route").forEach((route) => {
      const rules = records(route.spec.rules);
      rules.forEach((rule) => { rule.backends = records(rule.backends).filter((backend) => backend.upstream !== name); });
      route.spec.rules = rules;
      const forward = asRecord(route.spec.forward);
      if (forward.upstream === name) delete forward.upstream;
      if (route.spec.forward) route.spec.forward = forward;
    });
  }
  if (kind === "Policy") {
    working.forEach((object) => {
      object.spec.policies = policyValues(object.spec.policies).filter((policy) => policy !== name);
      if (object.kind === "Route") {
        const rules = records(object.spec.rules);
        rules.forEach((rule) => { rule.policies = policyValues(rule.policies).filter((policy) => policy !== name); });
        object.spec.rules = rules;
      }
    });
  }
}

function replaceReferences(working: ConfigObject[], kind: ConfigKind, oldName: string, newName: string) {
  if (kind === "Listener") {
    working.filter((object) => object.kind === "Route").forEach((route) => { route.spec.listeners = strings(route.spec.listeners).map((value) => value === oldName ? newName : value); });
  }
  if (kind === "Upstream") {
    working.filter((object) => object.kind === "Route").forEach((route) => {
      const rules = records(route.spec.rules);
      rules.forEach((rule) => { rule.backends = records(rule.backends).map((backend) => backend.upstream === oldName ? {...backend, upstream: newName} : backend); });
      route.spec.rules = rules;
      const forward = asRecord(route.spec.forward);
      if (forward.upstream === oldName) forward.upstream = newName;
      if (route.spec.forward) route.spec.forward = forward;
    });
  }
  if (kind === "Policy") {
    working.forEach((object) => {
      object.spec.policies = policyValues(object.spec.policies).map((policy) => policy === oldName ? newName : policy);
      if (object.kind === "Route") {
        const rules = records(object.spec.rules);
        rules.forEach((rule) => { rule.policies = policyValues(rule.policies).map((policy) => policy === oldName ? newName : policy); });
        object.spec.rules = rules;
      }
    });
  }
}

function policyRefs(value: unknown): string[] {
  return policyValues(value).filter((policy): policy is string => typeof policy === "string");
}

function policyValues(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function removeAt<T>(values: T[], index: number): T[] {
  return values.filter((_, itemIndex) => itemIndex !== index);
}

function pathIndices(path: string, pattern: RegExp): {ruleIndex: number; itemIndex: number} {
  const match = path.match(pattern);
  if (!match) throw new Error(`Unsupported attachment path ${path}.`);
  return {ruleIndex: Number(match[1]), itemIndex: Number(match[2])};
}

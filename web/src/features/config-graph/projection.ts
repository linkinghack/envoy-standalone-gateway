import {DagreLayoutEngine} from "../graph";
import {asRecord, controlLabel, formatL4ForwardLabel, formatListenerRouteLabel, formatRuleConditionLabel, records, strings, stringValue} from "./labels";
import type {AttachmentRef, ConfigEdge, ConfigNode, ConfigNodeId, ConfigObject, EditorGraphModel, ObjectMutation} from "./types";

const layoutEngine = new DagreLayoutEngine();

export function configNodeId(kind: string, name: string): ConfigNodeId {
  return `config:${kind}:${name}` as ConfigNodeId;
}

export function objectKey(object: Pick<ConfigObject, "kind" | "metadata">): string {
  return `${object.kind}:${object.metadata.name}`;
}

export function projectConfig(input: readonly ConfigObject[], resourceVersion: string): EditorGraphModel {
  const source = [...input].map(cloneObject).sort(compareObjects);
  const byKey = new Map(source.map((object) => [objectKey(object), object]));
  const nodes: ConfigNode[] = source.map(projectObjectNode);
  const edges: ConfigEdge[] = [];
  const warnings: string[] = [];

  for (const route of source.filter((object) => object.kind === "Route")) {
    projectRoute(route, byKey, nodes, edges, warnings);
  }
  for (const object of source) {
    projectPolicies(object, byKey, edges, warnings);
    if (object.kind === "Listener") projectCertificates(object, nodes, edges);
  }

  nodes.sort((left, right) => left.id.localeCompare(right.id));
  edges.sort((left, right) => left.id.localeCompare(right.id));
  const layout = layoutEngine.layout({
    nodes: nodes.map((node) => ({
      id: node.id,
      position: node.position,
      size: configNodeSize(node, node.canonical ? byKey.get(`${node.canonical.kind}:${node.canonical.name}`) : undefined),
      lane: configNodeLane(node),
    })),
    edges: edges.map((edge) => ({id: edge.id, source: edge.source, target: edge.target, participatesInLayout: edge.participatesInLayout})),
  });
  for (const node of nodes) node.position = layout.positions[node.id] ?? node.position;

  return {
    resourceVersion,
    nodes,
    edges,
    objects: Object.fromEntries(source.map((object) => [objectKey(object), {base: cloneObject(object), working: cloneObject(object)}])),
    warnings: [...new Set(warnings)].sort(),
  };
}

export function diffObjects(model: EditorGraphModel): ObjectMutation[] {
  return Object.entries(model.objects)
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([, state]): ObjectMutation[] => {
      if (state.base && !state.working) return [{op: "delete", kind: state.base.kind, name: state.base.metadata.name}];
      if (state.working && (!state.base || stableJSON(state.base) !== stableJSON(state.working))) {
        return [{op: "upsert", object: cloneObject(state.working)}];
      }
      return [];
    });
}

export function relayoutConfig(model: EditorGraphModel): EditorGraphModel {
  const result = layoutEngine.layout({
    nodes: model.nodes.map((node) => ({
      id: node.id,
      position: node.position,
      size: configNodeSize(node, node.canonical ? model.objects[`${node.canonical.kind}:${node.canonical.name}`]?.working : undefined),
      lane: configNodeLane(node),
    })),
    edges: model.edges.map((edge) => ({id: edge.id, source: edge.source, target: edge.target, participatesInLayout: edge.participatesInLayout})),
  });
  return {
    ...model,
    nodes: model.nodes.map((node) => ({...node, position: result.positions[node.id] ?? node.position, positionMode: "auto"})),
  };
}

function configNodeLane(node: ConfigNode): number {
  if (["gateway", "policy", "certificate", "expert"].includes(node.role)) return 0;
  if (node.role === "listener") return 1;
  if (node.role === "route") return 2;
  return 3;
}

function configNodeSize(node: ConfigNode, object?: ConfigObject): {width: number; height: number} {
  const ruleCount = node.role === "route" ? records(object?.spec.rules).length : 0;
  return {width: 248, height: 100 + ruleCount * 52};
}

function projectRoute(route: ConfigObject, byKey: Map<string, ConfigObject>, nodes: ConfigNode[], edges: ConfigEdge[], warnings: string[]) {
  const routeName = route.metadata.name;
  const routeID = configNodeId("Route", routeName);
  const spec = asRecord(route.spec);
  const listenerNames = strings(spec.listeners);
  const rules = records(spec.rules);
  const forward = asRecord(spec.forward);

  for (const listenerName of listenerNames) {
    const listener = byKey.get(`Listener:${listenerName}`);
    if (!listener) warnings.push(`Route/${routeName} references missing Listener/${listenerName}.`);
    edges.push({
      id: `attachment:listener-route:${listenerName}:${routeName}`,
      kind: "listener-route",
      source: configNodeId("Listener", listenerName),
      target: routeID,
      attachment: attachment("Route", routeName, "spec.listeners", "Listener", listenerName),
      label: formatListenerRouteLabel(route, listener),
      participatesInLayout: true,
    });
  }

  rules.forEach((rule, ruleIndex) => {
    const ruleKey = stringValue(rule.name) || String(ruleIndex);
    const sourceHandle = `rule:${routeName}:${ruleKey}`;
    records(rule.backends).forEach((backend, backendIndex) => {
      const upstream = stringValue(backend.upstream);
      if (!upstream) return;
      if (!byKey.has(`Upstream:${upstream}`)) warnings.push(`Route/${routeName} rule #${ruleIndex + 1} references missing Upstream/${upstream}.`);
      const weight = typeof backend.weight === "number" ? backend.weight : undefined;
      edges.push({
        id: `attachment:rule-backend:${routeName}:${ruleKey}:${backendIndex}:${upstream}`,
        kind: "rule-backend",
        source: routeID,
        target: configNodeId("Upstream", upstream),
        sourceHandle,
        attachment: attachment("Route", routeName, `spec.rules[${ruleIndex}].backends[${backendIndex}]`, "Upstream", upstream),
        label: formatRuleConditionLabel(rule, ruleIndex + 1, {kind: "backend", weight}),
        participatesInLayout: true,
      });
    });
    if (rule.redirect) projectTerminal(route, rule, ruleIndex, ruleKey, "redirect", nodes, edges);
    if (rule.directResponse) projectTerminal(route, rule, ruleIndex, ruleKey, "directResponse", nodes, edges);
    projectRulePolicies(route, rule, ruleIndex, ruleKey, byKey, edges, warnings);
  });

  const upstream = stringValue(forward.upstream);
  if (upstream) {
    if (!byKey.has(`Upstream:${upstream}`)) warnings.push(`Route/${routeName} references missing Upstream/${upstream}.`);
    for (const listenerName of listenerNames.length ? listenerNames : ["unknown"]) {
      const listener = byKey.get(`Listener:${listenerName}`);
      edges.push({
        id: `attachment:l4-forward:${routeName}:${listenerName}:${upstream}`,
        kind: "l4-forward",
        source: routeID,
        target: configNodeId("Upstream", upstream),
        attachment: attachment("Route", routeName, "spec.forward.upstream", "Upstream", upstream),
        label: formatL4ForwardLabel(route, listener),
        participatesInLayout: true,
      });
    }
  }
}

function projectTerminal(route: ConfigObject, rule: Record<string, unknown>, ruleIndex: number, ruleKey: string, kind: "redirect" | "directResponse", nodes: ConfigNode[], edges: ConfigEdge[]) {
  const action = asRecord(rule[kind]);
  const status = typeof action.status === "number" ? action.status : typeof action.code === "number" ? action.code : kind === "redirect" ? 301 : 200;
  const terminalID = `synthetic:terminal:${route.metadata.name}:${ruleKey}:${kind}` as ConfigNodeId;
  nodes.push({
    id: terminalID,
    role: "terminal",
    label: kind === "redirect" ? `Redirect ${status}` : `Response ${status}`,
    summary: kind === "redirect" ? "Traffic leaves the forwarding graph" : "Response generated by the gateway",
    position: {x: 0, y: 0},
    positionMode: "auto",
    inlinePolicyCount: 0,
    terminal: {kind, status},
  });
  edges.push({
    id: `attachment:terminal:${route.metadata.name}:${ruleKey}:${kind}`,
    kind: "terminal",
    source: configNodeId("Route", route.metadata.name),
    target: terminalID,
    sourceHandle: `rule:${route.metadata.name}:${ruleKey}`,
    attachment: attachment("Route", route.metadata.name, `spec.rules[${ruleIndex}].${kind}`, "Route", route.metadata.name),
    label: formatRuleConditionLabel(rule, ruleIndex + 1, {kind, status}),
    participatesInLayout: true,
  });
}

function projectPolicies(object: ConfigObject, byKey: Map<string, ConfigObject>, edges: ConfigEdge[], warnings: string[]) {
  const policies = Array.isArray(object.spec.policies) ? object.spec.policies : [];
  policies.forEach((policy, index) => {
    if (typeof policy !== "string") return;
    if (!byKey.has(`Policy:${policy}`)) warnings.push(`${object.kind}/${object.metadata.name} references missing Policy/${policy}.`);
    edges.push(policyEdge(object, policy, `spec.policies[${index}]`, `attachment:policy:${object.kind}:${object.metadata.name}:${index}:${policy}`));
  });
}

function projectRulePolicies(route: ConfigObject, rule: Record<string, unknown>, ruleIndex: number, ruleKey: string, byKey: Map<string, ConfigObject>, edges: ConfigEdge[], warnings: string[]) {
  const policies = Array.isArray(rule.policies) ? rule.policies : [];
  policies.forEach((policy, index) => {
    if (typeof policy !== "string") return;
    if (!byKey.has(`Policy:${policy}`)) warnings.push(`Route/${route.metadata.name} rule #${ruleIndex + 1} references missing Policy/${policy}.`);
    const path = `spec.rules[${ruleIndex}].policies[${index}]`;
    edges.push({
      ...policyEdge(route, policy, path, `attachment:policy:Route:${route.metadata.name}:${ruleKey}:${index}:${policy}`),
      targetHandle: `rule:${route.metadata.name}:${ruleKey}:policy`,
    });
  });
}

function policyEdge(owner: ConfigObject, policy: string, path: string, id: string): ConfigEdge {
  return {
    id,
    kind: "policy-attachment",
    source: configNodeId("Policy", policy),
    target: configNodeId(owner.kind, owner.metadata.name),
    attachment: attachment(owner.kind, owner.metadata.name, path, "Policy", policy),
    label: controlLabel(`Policy · ${path.includes(".rules[") ? "rule" : owner.kind}`, path),
    participatesInLayout: false,
  };
}

function projectCertificates(listener: ConfigObject, nodes: ConfigNode[], edges: ConfigEdge[]) {
  const certificates = records(asRecord(listener.spec.tls).certificates);
  certificates.forEach((certificate, index) => {
    const ref = stringValue(certificate.ref);
    if (!ref) return;
    const id = configNodeId("Certificate", ref);
    if (!nodes.some((node) => node.id === id)) {
      nodes.push({
        id,
        role: "certificate",
        canonical: {kind: "Certificate", name: ref},
        label: ref,
        summary: "Managed TLS certificate",
        position: {x: 0, y: 0},
        positionMode: "auto",
        inlinePolicyCount: 0,
        readOnly: true,
      });
    }
    const path = `spec.tls.certificates[${index}].ref`;
    edges.push({
      id: `attachment:certificate:${listener.metadata.name}:${index}:${ref}`,
      kind: "certificate-attachment",
      source: id,
      target: configNodeId("Listener", listener.metadata.name),
      attachment: attachment("Listener", listener.metadata.name, path, "Certificate", ref),
      label: controlLabel("TLS certificate", path),
      participatesInLayout: false,
    });
  });
}

function projectObjectNode(object: ConfigObject): ConfigNode {
  const spec = asRecord(object.spec);
  const inlinePolicyCount = countInlinePolicies(spec);
  switch (object.kind) {
    case "Gateway":
      return node(object, "gateway", "Global defaults", inlinePolicyCount);
    case "Listener":
      return node(object, "listener", `${stringValue(spec.protocol) || "Protocol"} · ${stringValue(spec.address) || "0.0.0.0"}:${typeof spec.port === "number" ? spec.port : "—"}`, inlinePolicyCount);
    case "Route": {
      const rules = records(spec.rules);
      return node(object, "route", spec.forward ? "L4 forwarding route" : `${rules.length} ordered ${rules.length === 1 ? "rule" : "rules"}`, inlinePolicyCount + rules.reduce((sum, rule) => sum + countInlinePolicies(rule), 0));
    }
    case "Upstream": {
      const source = records(spec.endpoints).length
        ? `${records(spec.endpoints).length} static endpoints`
        : spec.dns ? `DNS · ${stringValue(asRecord(spec.dns).hostname)}` : spec.kubernetesService ? `Kubernetes · ${stringValue(asRecord(spec.kubernetesService).name)}` : "Endpoint source missing";
      return node(object, "upstream", source, inlinePolicyCount);
    }
    case "Policy":
      return node(object, "policy", Object.keys(spec)[0] || "Policy type missing", inlinePolicyCount);
    default:
      return {...node(object, "expert", "Native Envoy resources", inlinePolicyCount), readOnly: true};
  }
}

function node(object: ConfigObject, role: ConfigNode["role"], summary: string, inlinePolicyCount: number): ConfigNode {
  return {
    id: configNodeId(object.kind, object.metadata.name),
    role,
    canonical: {kind: object.kind, name: object.metadata.name},
    label: object.metadata.name,
    summary,
    position: {x: 0, y: 0},
    positionMode: "auto",
    inlinePolicyCount,
  };
}

function countInlinePolicies(value: Record<string, unknown>): number {
  return Array.isArray(value.policies) ? value.policies.filter((policy) => policy !== null && typeof policy === "object").length : 0;
}

function attachment(ownerKind: AttachmentRef["owner"]["kind"], ownerName: string, path: string, targetKind: AttachmentRef["target"]["kind"], targetName: string): AttachmentRef {
  return {owner: {kind: ownerKind, name: ownerName}, path, target: {kind: targetKind, name: targetName}};
}

function compareObjects(left: ConfigObject, right: ConfigObject): number {
  return left.kind.localeCompare(right.kind) || left.metadata.name.localeCompare(right.metadata.name);
}

function cloneObject<T>(value: T): T {
  return structuredClone(value);
}

function stableJSON(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, sortValue(item)]));
  }
  return value;
}

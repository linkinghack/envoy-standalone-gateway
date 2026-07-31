import {asRecord, records, stringValue} from "./labels";
import {configNodeId} from "./projection";
import type {ConnectionDecision, ConnectionIntent, EditorGraphModel} from "./types";

export function canConnect(intent: ConnectionIntent, graph: EditorGraphModel): ConnectionDecision {
  if (graph.edges.some((edge) => edge.kind === intent.kind && edge.source === intent.source && edge.target === intent.target && edge.sourceHandle === intent.sourceHandle && edge.targetHandle === intent.targetHandle)) {
    return denied("This relationship already exists.");
  }
  const source = graph.nodes.find((node) => node.id === intent.source);
  const target = graph.nodes.find((node) => node.id === intent.target);
  if (!source || !target) return denied("Both endpoints must exist in the current graph.");

  switch (intent.kind) {
    case "listener-route": {
      if (source.role !== "listener" || target.role !== "route") return denied("Listener attachments must connect a Listener to a Route.");
      const listener = graph.objects[`Listener:${source.canonical?.name}`]?.working;
      const route = graph.objects[`Route:${target.canonical?.name}`]?.working;
      const protocol = stringValue(asRecord(listener?.spec).protocol).toUpperCase();
      const routeSpec = asRecord(route?.spec);
      const isHTTP = records(routeSpec.rules).length > 0;
      const isL4 = Boolean(routeSpec.forward);
      if ((protocol === "HTTP" || protocol === "HTTPS") && !isHTTP) return denied(`${protocol} listeners require a Route with ordered HTTP rules.`);
      if ((protocol === "TCP" || protocol === "TLS" || protocol === "UDP") && !isL4) return denied(`${protocol} listeners require an L4 forward Route.`);
      if (protocol === "TCP" || protocol === "UDP") {
        const existing = graph.edges.filter((edge) => edge.kind === "listener-route" && edge.source === source.id);
        if (existing.length > 0) return denied(`${protocol} listeners can forward to exactly one Route.`);
      }
      return allowed;
    }
    case "rule-backend":
      if (source.role !== "route" || target.role !== "upstream") return denied("HTTP backends connect a Route rule to an Upstream.");
      if (!intent.sourceHandle?.startsWith(`rule:${source.canonical?.name}:`)) return denied("Choose a specific ordered rule before connecting an Upstream.");
      return allowed;
    case "l4-forward":
      if (source.role !== "route" || target.role !== "upstream") return denied("L4 forwarding connects a Route to one Upstream.");
      if (graph.edges.some((edge) => edge.kind === "l4-forward" && edge.source === source.id)) return denied("An L4 Route can forward to only one Upstream.");
      return allowed;
    case "policy-attachment":
      if (source.role !== "policy" || !["gateway", "listener", "route"].includes(target.role)) return denied("Policies attach to a Gateway, Listener, Route, or an ordered Route rule.");
      if (target.role === "route" && intent.targetHandle && intent.targetHandle !== "policy" && !intent.targetHandle.startsWith(`rule:${target.canonical?.name}:`)) return denied("The selected rule handle does not belong to this Route.");
      return allowed;
    case "certificate-attachment":
      return source.role === "certificate" && target.role === "listener" ? allowed : denied("Certificates attach only to Listener TLS configuration.");
    case "terminal":
      return source.role === "route" && target.role === "terminal" ? allowed : denied("Terminal actions start at an ordered Route rule.");
  }
}

export function listenerRouteIntent(listenerName: string, routeName: string): ConnectionIntent {
  return {kind: "listener-route", source: configNodeId("Listener", listenerName), target: configNodeId("Route", routeName)};
}

const allowed: ConnectionDecision = {allowed: true};

function denied(reason: string): ConnectionDecision {
  return {allowed: false, reason};
}

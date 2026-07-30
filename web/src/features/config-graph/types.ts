import type {GraphPosition} from "../graph";

export const configKinds = ["Gateway", "Listener", "Route", "Upstream", "Policy", "EnvoyResources"] as const;
export type ConfigKind = typeof configKinds[number];
export type CanonicalKind = ConfigKind | "Certificate";

export type ConfigObject = {
  apiVersion: string;
  kind: ConfigKind;
  metadata: {name: string; [key: string]: unknown};
  spec: Record<string, unknown>;
  [key: string]: unknown;
};

export type CanonicalRef = {
  kind: CanonicalKind;
  name: string;
};

export type AttachmentRef = {
  owner: CanonicalRef;
  path: string;
  target: CanonicalRef;
};

export type RuntimeInstanceRef = {
  nodeId: string;
  resourcePath: string;
  owner?: CanonicalRef;
};

export type ConfigNodeId =
  | `config:${CanonicalKind}:${string}`
  | `synthetic:terminal:${string}`;

export type RuleId = `rule:${string}:${string}`;

export type ConfigNodeRole =
  | "gateway"
  | "listener"
  | "route"
  | "upstream"
  | "policy"
  | "certificate"
  | "expert"
  | "terminal";

export type ConfigNode = {
  id: ConfigNodeId;
  role: ConfigNodeRole;
  canonical?: CanonicalRef;
  label: string;
  summary: string;
  position: GraphPosition;
  positionMode: "auto" | "manual";
  inlinePolicyCount: number;
  readOnly?: boolean;
  terminal?: {kind: "redirect" | "directResponse"; status: number};
};

export type ConfigEdgeKind =
  | "listener-route"
  | "rule-backend"
  | "l4-forward"
  | "policy-attachment"
  | "certificate-attachment"
  | "terminal";

export type RouteConditionLabel = {
  primary: string;
  secondary?: string;
  ariaLabel: string;
  details: string[];
};

export type ConfigEdge = {
  id: string;
  kind: ConfigEdgeKind;
  source: ConfigNodeId;
  target: ConfigNodeId;
  sourceHandle?: string;
  targetHandle?: string;
  attachment: AttachmentRef;
  label: RouteConditionLabel;
  participatesInLayout: boolean;
};

export type ConfigObjectState = {
  base?: ConfigObject;
  working?: ConfigObject;
};

export type EditorGraphModel = {
  resourceVersion: string;
  nodes: ConfigNode[];
  edges: ConfigEdge[];
  objects: Record<string, ConfigObjectState>;
  warnings: string[];
};

export type ObjectMutation =
  | {op: "upsert"; object: ConfigObject}
  | {op: "delete"; kind: ConfigKind; name: string};

export type ConnectionIntent = {
  kind: ConfigEdgeKind;
  source: ConfigNodeId;
  target: ConfigNodeId;
  sourceHandle?: string;
  targetHandle?: string;
};

export type ConnectionDecision = {allowed: true} | {allowed: false; reason: string};

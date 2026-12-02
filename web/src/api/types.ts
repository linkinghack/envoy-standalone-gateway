import type { components } from "./generated";

export type ApiErrorPayload = components["schemas"]["Error"];
export type Diagnostic = components["schemas"]["Diagnostic"];
export type BootstrapState = components["schemas"]["BootstrapState"];
export type Session = components["schemas"]["Session"];
export type DraftFile = components["schemas"]["DraftFile"];
export type Draft = components["schemas"]["Draft"];
export type DraftMutation = components["schemas"]["DraftMutation"];
export type ConfigKind = components["schemas"]["ConfigKind"];
export type ConfigObject = components["schemas"]["ConfigObject"];
export type ObjectList = components["schemas"]["ObjectList"];
export type ObjectBatchMutation = components["schemas"]["ObjectBatchMutation"];
export type ObjectBatchRequest = components["schemas"]["ObjectBatchRequest"];
export type ObjectBatchResult = components["schemas"]["ObjectBatchResult"];
export type ValidationResult = components["schemas"]["ValidationResult"];
export type PreviewRequest = components["schemas"]["PreviewRequest"];
export type PreviewResult = components["schemas"]["PreviewResult"];
export type FileDiff = components["schemas"]["FileDiff"];
export type SourceDiff = components["schemas"]["SourceDiff"];
export type ResourceChange = components["schemas"]["ResourceChange"];
export type ResourceDiff = components["schemas"]["ResourceDiff"];
export type PublishResult = components["schemas"]["PublishResult"];
export type Version = components["schemas"]["Version"];
export type PublishRun = components["schemas"]["PublishRun"];
export type TopologyNode = components["schemas"]["TopologyNode"];
export type TopologyEdge = components["schemas"]["TopologyEdge"];
export type TopologyWarning = components["schemas"]["TopologyWarning"];
export type TrafficTopologyResponse = components["schemas"]["TrafficTopologyResponse"];
export type SeriesView = components["schemas"]["SeriesView"];
export type StatsOverview = components["schemas"]["StatsOverview"];
export type Certificate = components["schemas"]["Certificate"];
export type CreateCertificateRequest = components["schemas"]["CreateCertificateRequest"];
export type DiscoveryEnvironment = components["schemas"]["DiscoveryEnvironment"];
export type KubernetesServiceCandidate = components["schemas"]["KubernetesServiceCandidate"];
export type KubernetesServiceList = components["schemas"]["KubernetesServiceList"];
export type KubernetesServiceDetail = components["schemas"]["KubernetesServiceDetail"];
export type KubernetesServicePort = components["schemas"]["KubernetesServicePort"];

export type DeliveryMode = "xds" | "static";
export type StatsWindow = "5m" | "15m" | "1h" | "6h";

export interface DeliveryStatus {
  mode: DeliveryMode;
  state: string;
  version?: string;
  lastError?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface ConfigStatusResponse {
  published?: Version;
  effective?: Version;
  delivery: DeliveryStatus;
}

export interface DraftDiffUnified {
  base: number;
  format: "unified";
  diff: string;
}

export interface DraftDiffSummary {
  base: number;
  format: "summary";
  changes: Array<{ op: string; path: string }>;
}

export interface ObjectRef {
  kind: string;
  name: string;
}

export interface ServerInfo {
  version: string;
  state: string;
  uptime: number;
  hot_restart_epoch: number;
}

export interface VersionStatus {
  expected: string;
  observed: string;
  status: "IDLE" | "CONFIRMED" | "TIMEOUT" | string;
  at: string;
  elapsed: number;
  details?: Array<{ type: string; version: string }>;
}

export interface StatusSummaryResponse {
  nodeId: string;
  ready: boolean;
  readyStatus?: string;
  stale: boolean;
  collectedAt: string;
  lastSuccessAt: string;
  envoy: ServerInfo;
  version: VersionStatus;
  counts: {
    listeners: number;
    clusters: number;
    endpoints: number;
    routes: number;
    certs: number;
  };
}

export interface RuntimeListener {
  name: string;
  address?: string;
  owner?: ObjectRef;
}

export interface RuntimeEndpoint {
  address: string;
  port: number;
  health: string;
  weight?: number;
  fail_flags?: string[];
}

export interface RuntimeCluster {
  name: string;
  owner?: ObjectRef;
  endpoints?: RuntimeEndpoint[];
}

export interface RuntimeVHost {
  name: string;
  domains?: string[];
  owner?: ObjectRef;
}

export interface RuntimeRoute {
  name: string;
  owner?: ObjectRef;
  virtual_hosts?: RuntimeVHost[];
}

export interface RuntimeCert {
  name: string;
  owner?: ObjectRef;
  subject?: string;
  sans?: string[];
  not_after?: string;
  days_left?: number;
  serial?: string;
}

export interface StateItemsResponse<T> {
  items: T[] | null;
  stale: boolean;
  collectedAt: string;
}

export interface SystemInfoResponse {
  version: string;
  goVersion: string;
  mode: DeliveryMode | string;
  topology: string;
  envoy: {
    version: string;
    supportedMinorMin: number;
    supportedMinorMax: number;
    validationMatrix: string[];
  };
}

export interface CompiledSourceMapEntry {
  resource: string;
  file?: string;
  kind?: string;
  name?: string;
  path?: string;
}

export interface CompiledConfigResponse {
  version?: string;
  sourceMap?: CompiledSourceMapEntry[];
  [key: string]: unknown;
}

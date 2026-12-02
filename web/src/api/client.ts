import type {
  ApiErrorPayload,
  BootstrapState,
  Certificate,
  CompiledConfigResponse,
  ConfigKind,
  ConfigObject,
  ConfigStatusResponse,
  CreateCertificateRequest,
  DeliveryMode,
  Diagnostic,
  DiscoveryEnvironment,
  Draft,
  DraftDiffSummary,
  DraftDiffUnified,
  DraftFile,
  DraftMutation,
  KubernetesServiceDetail,
  KubernetesServiceList,
  ObjectBatchRequest,
  ObjectBatchResult,
  ObjectList,
  PreviewRequest,
  PreviewResult,
  PublishResult,
  PublishRun,
  ResourceDiff,
  RuntimeCert,
  RuntimeCluster,
  RuntimeEndpoint,
  RuntimeListener,
  RuntimeRoute,
  SeriesView,
  Session,
  SourceDiff,
  StateItemsResponse,
  StatsOverview,
  StatsWindow,
  StatusSummaryResponse,
  SystemInfoResponse,
  TrafficTopologyResponse,
  ValidationResult,
  Version,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Diagnostic[];

  constructor(status: number, code: string, message: string, details: Diagnostic[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE = "/api/v1";

interface RequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  accept?: string;
  responseType?: "json" | "text" | "void";
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {};
  if (method !== "GET" && method !== "HEAD") {
    headers["X-ESGW-Request"] = "1";
  }
  if (options.accept) {
    headers["Accept"] = options.accept;
  }
  let body: BodyInit | undefined;
  if (options.rawBody !== undefined) {
    headers["Content-Type"] = options.contentType ?? "application/yaml; charset=utf-8";
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = options.contentType ?? "application/json";
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body,
    credentials: "same-origin",
  });

  if (!response.ok) {
    let code = "HTTP_ERROR";
    let message = `请求失败 (${response.status})`;
    let details: Diagnostic[] = [];
    const text = await response.text().catch(() => "");
    if (text) {
      try {
        const parsed = JSON.parse(text) as Partial<ApiErrorPayload>;
        if (parsed.error) {
          code = parsed.error.code ?? code;
          message = parsed.error.message ?? message;
          details = parsed.error.details ?? [];
        } else {
          message = text;
        }
      } catch {
        message = text;
      }
    }
    throw new ApiError(response.status, code, message, details);
  }

  if (options.responseType === "void" || response.status === 204) {
    return undefined as T;
  }
  if (options.responseType === "text") {
    return (await response.text()) as T;
  }
  return (await response.json()) as T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

export const api = {
  // Auth
  getAuthBootstrap: () => request<BootstrapState>("/auth/bootstrap"),
  createAuthBootstrap: (username: string, password: string) =>
    request<Session>("/auth/bootstrap", { method: "POST", body: { username, password } }),
  login: (username: string, password: string) =>
    request<Session>("/auth/login", { method: "POST", body: { username, password } }),
  logout: () => request<void>("/auth/logout", { method: "POST", responseType: "void" }),
  getAuthSession: () => request<Session>("/auth/session"),
  changePassword: (oldPassword: string, newPassword: string) =>
    request<void>("/auth/password", {
      method: "POST",
      body: { oldPassword, newPassword },
      responseType: "void",
    }),
  listAuthMethods: () => request<{ items: Array<{ type: string }> }>("/auth/methods"),

  // Config Draft & Objects
  getConfigDraft: () => request<Draft>("/config/draft"),
  replaceConfigDraft: (payload: {
    sourceType: "protocol" | "native";
    expectedResourceVersion?: string;
    files: DraftFile[];
  }) => request<DraftMutation>("/config/draft", { method: "PUT", body: payload }),

  listConfigObjects: (params?: { kind?: ConfigKind; limit?: number; offset?: number }) =>
    request<ObjectList>(`/config/objects${buildQuery(params ?? {})}`),

  getConfigObject: (kind: ConfigKind, name: string) =>
    request<ConfigObject>(`/config/objects/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`),

  getConfigObjectYaml: (kind: ConfigKind, name: string) =>
    request<string>(`/config/objects/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`, {
      accept: "application/yaml",
      responseType: "text",
    }),

  putConfigObject: (kind: ConfigKind, name: string, object: ConfigObject, expectedResourceVersion?: string) =>
    request<DraftMutation>(
      `/config/objects/${encodeURIComponent(kind)}/${encodeURIComponent(name)}${buildQuery({
        expectedResourceVersion,
      })}`,
      { method: "PUT", body: object },
    ),

  putConfigObjectYaml: (kind: ConfigKind, name: string, yamlText: string, expectedResourceVersion?: string) =>
    request<DraftMutation>(
      `/config/objects/${encodeURIComponent(kind)}/${encodeURIComponent(name)}${buildQuery({
        expectedResourceVersion,
      })}`,
      { method: "PUT", rawBody: yamlText, contentType: "application/yaml; charset=utf-8" },
    ),

  deleteConfigObject: (kind: ConfigKind, name: string, expectedResourceVersion?: string) =>
    request<DraftMutation>(
      `/config/objects/${encodeURIComponent(kind)}/${encodeURIComponent(name)}${buildQuery({
        expectedResourceVersion,
      })}`,
      { method: "DELETE" },
    ),

  batchConfigObjects: (payload: ObjectBatchRequest) =>
    request<ObjectBatchResult>("/config/objects/batch", { method: "POST", body: payload }),

  getConfigSchemas: () => request<Record<string, unknown>>("/config/schemas"),

  // Validate, Preview, Compiled, Diff, Publish, Versions
  validateConfig: (params?: { mode?: DeliveryMode; envoyValidate?: boolean }) =>
    request<ValidationResult>(`/config/validate${buildQuery({ mode: params?.mode })}`, {
      method: "POST",
      body: { envoyValidate: Boolean(params?.envoyValidate) },
    }),

  previewConfig: (payload: PreviewRequest) =>
    request<PreviewResult>("/config/preview", { method: "POST", body: payload }),

  getCompiledConfig: (mode?: DeliveryMode) =>
    request<CompiledConfigResponse>(`/config/compiled${buildQuery({ mode })}`),

  getDraftDiffUnified: (against = "current") =>
    request<DraftDiffUnified>(`/config/draft/diff${buildQuery({ against, format: "unified" })}`),

  getDraftDiffSummary: (against = "current") =>
    request<DraftDiffSummary>(`/config/draft/diff${buildQuery({ against, format: "summary" })}`),

  publishConfig: (payload: {
    message: string;
    expectedResourceVersion?: string;
    previewToken?: string;
    envoyValidate?: boolean;
  }) => request<PublishResult>("/config/publish", { method: "POST", body: payload }),

  listPublishRuns: (params?: { limit?: number; offset?: number }) =>
    request<{ items: PublishRun[]; total: number }>(`/config/publish-runs${buildQuery(params ?? {})}`),

  getPublishRun: (id: number) => request<PublishRun>(`/config/publish-runs/${id}`),

  recheckPublishRun: (id: number) =>
    request<PublishRun>(`/config/publish-runs/${id}/recheck`, { method: "POST" }),

  getConfigStatus: () => request<ConfigStatusResponse>("/config/status"),

  listConfigVersions: (params?: { limit?: number; offset?: number }) =>
    request<{ items: Version[]; total: number }>(`/config/versions${buildQuery(params ?? {})}`),

  getConfigVersion: (id: number) => request<Version>(`/config/versions/${id}`),

  getConfigVersionSource: (id: number) => request<Draft>(`/config/versions/${id}/config`),

  getConfigVersionCompiledJson: (id: number, mode?: DeliveryMode) =>
    request<CompiledConfigResponse>(`/config/versions/${id}/compiled${buildQuery({ mode, format: "json" })}`),

  getConfigVersionCompiledStaticYaml: (id: number, mode?: DeliveryMode) =>
    request<string>(`/config/versions/${id}/compiled${buildQuery({ mode, format: "static-yaml" })}`, {
      accept: "application/yaml",
      responseType: "text",
    }),

  getConfigVersionDiffSource: (id: number, against: number) =>
    request<SourceDiff>(`/config/versions/${id}/diff${buildQuery({ against, view: "source" })}`),

  getConfigVersionDiffResources: (id: number, against: number, mode?: DeliveryMode) =>
    request<ResourceDiff>(`/config/versions/${id}/diff${buildQuery({ against, view: "resources", mode })}`),

  rollbackConfigVersion: (id: number, options: { publish?: boolean; force?: boolean }) =>
    request<DraftMutation | PublishResult>(`/config/versions/${id}/rollback`, {
      method: "POST",
      body: options,
    }),

  // Runtime Status & Topology
  getStatusSummary: () => request<StatusSummaryResponse>("/status/summary"),
  listStatusListeners: () => request<StateItemsResponse<RuntimeListener>>("/status/listeners"),
  listStatusClusters: () => request<StateItemsResponse<RuntimeCluster>>("/status/clusters"),
  listStatusClusterEndpoints: (name: string) =>
    request<StateItemsResponse<RuntimeEndpoint>>(`/status/clusters/${encodeURIComponent(name)}/endpoints`),
  listStatusRoutes: () => request<StateItemsResponse<RuntimeRoute>>("/status/routes"),
  listStatusCerts: () => request<StateItemsResponse<RuntimeCert>>("/status/certs"),
  getStatusTopology: () => request<TrafficTopologyResponse>("/status/topology"),

  // Stats
  getStatsOverview: (window: StatsWindow = "15m") =>
    request<StatsOverview>(`/stats/overview${buildQuery({ window })}`),
  listStatsSeries: (params?: {
    dimension?: "route" | "cluster" | "listener";
    name?: string;
    metric?: string;
    window?: StatsWindow;
    limit?: number;
  }) =>
    request<{ items: SeriesView[]; total: number; window: string }>(`/stats/series${buildQuery(params ?? {})}`),

  // Certificates
  listCertificates: () => request<{ items: Certificate[]; total: number }>("/certs"),
  createCertificate: (payload: CreateCertificateRequest) =>
    request<Certificate>("/certs", { method: "POST", body: payload }),
  getCertificate: (name: string) => request<Certificate>(`/certs/${encodeURIComponent(name)}`),
  deleteCertificate: (name: string) =>
    request<void>(`/certs/${encodeURIComponent(name)}`, { method: "DELETE", responseType: "void" }),

  // Discovery
  getDiscoveryEnvironment: () => request<DiscoveryEnvironment>("/disco/environment"),
  listKubernetesServices: (params?: { namespace?: string; q?: string; limit?: number }) =>
    request<KubernetesServiceList>(`/disco/k8s/services${buildQuery(params ?? {})}`),
  getKubernetesService: (namespace: string, name: string) =>
    request<KubernetesServiceDetail>(
      `/disco/k8s/services/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
    ),

  // System
  getSystemInfo: () => request<SystemInfoResponse>("/system/info"),
};

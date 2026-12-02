import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { ConfigKind, DeliveryMode, StatsWindow } from "./types";

export const queryKeys = {
  authBootstrap: ["auth", "bootstrap"] as const,
  authSession: ["auth", "session"] as const,
  configDraft: ["config", "draft"] as const,
  configObjects: (kind?: ConfigKind) => ["config", "objects", kind ?? "ALL"] as const,
  configStatus: ["config", "status"] as const,
  configDiffSummary: ["config", "diff", "summary"] as const,
  configVersions: ["config", "versions"] as const,
  publishRuns: ["config", "publish-runs"] as const,
  compiledConfig: (mode?: DeliveryMode) => ["config", "compiled", mode ?? "default"] as const,
  statusSummary: ["status", "summary"] as const,
  statusListeners: ["status", "listeners"] as const,
  statusClusters: ["status", "clusters"] as const,
  statusRoutes: ["status", "routes"] as const,
  statusCerts: ["status", "certs"] as const,
  statusTopology: ["status", "topology"] as const,
  statsOverview: (window: StatsWindow) => ["stats", "overview", window] as const,
  statsSeries: (window: StatsWindow, dimension?: "route" | "cluster" | "listener", name?: string, metric?: string) =>
    ["stats", "series", window, dimension ?? "all", name ?? "", metric ?? ""] as const,
  certs: ["certs"] as const,
  discoEnv: ["disco", "environment"] as const,
  k8sServices: (namespace: string, q: string) => ["disco", "k8s", "services", namespace, q] as const,
  k8sServiceDetail: (namespace: string, name: string) => ["disco", "k8s", "service", namespace, name] as const,
  systemInfo: ["system", "info"] as const,
};

export function useConfigDraft() {
  return useQuery({
    queryKey: queryKeys.configDraft,
    queryFn: api.getConfigDraft,
  });
}

export function useConfigObjects(kind?: ConfigKind, enabled = true) {
  return useQuery({
    queryKey: queryKeys.configObjects(kind),
    queryFn: () => api.listConfigObjects(kind ? { kind, limit: 1000 } : { limit: 1000 }),
    enabled,
    retry: false,
  });
}

export function useConfigStatus(refetchInterval?: number | false) {
  return useQuery({
    queryKey: queryKeys.configStatus,
    queryFn: api.getConfigStatus,
    refetchInterval: refetchInterval ?? 15000,
  });
}

export function useDraftDiffSummary(enabled = true) {
  return useQuery({
    queryKey: queryKeys.configDiffSummary,
    queryFn: () => api.getDraftDiffSummary("current"),
    enabled,
    retry: false,
  });
}

export function useStatusSummary() {
  return useQuery({
    queryKey: queryKeys.statusSummary,
    queryFn: api.getStatusSummary,
    refetchInterval: 10000,
  });
}

export function useStatusTopology() {
  return useQuery({
    queryKey: queryKeys.statusTopology,
    queryFn: api.getStatusTopology,
    refetchInterval: 10000,
  });
}

export function useStatsOverview(window: StatsWindow) {
  return useQuery({
    queryKey: queryKeys.statsOverview(window),
    queryFn: () => api.getStatsOverview(window),
    refetchInterval: 10000,
  });
}

export function useCertificates() {
  return useQuery({
    queryKey: queryKeys.certs,
    queryFn: api.listCertificates,
  });
}

export function useDiscoveryEnvironment() {
  return useQuery({
    queryKey: queryKeys.discoEnv,
    queryFn: api.getDiscoveryEnvironment,
    staleTime: 30000,
  });
}

export function useSystemInfo() {
  return useQuery({
    queryKey: queryKeys.systemInfo,
    queryFn: api.getSystemInfo,
    staleTime: 60000,
  });
}

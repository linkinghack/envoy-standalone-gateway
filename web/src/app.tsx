import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/features/auth/AuthContext";
import { LoginPage, SetupPage } from "@/features/auth/AuthPages";
import { AppShell } from "@/components/layout/AppShell";
import { ToastProvider } from "@/components/ui/toast";
import { PageLoading } from "@/components/ui/primitives";
import { OverviewPage } from "@/features/overview/OverviewPage";
import { TopologyPage } from "@/features/topology/TopologyPage";
import { RoutesPage } from "@/features/config/RoutesPage";
import { ListenersPage } from "@/features/config/ListenersPage";
import { UpstreamsPage } from "@/features/config/UpstreamsPage";
import { PoliciesPage } from "@/features/config/PoliciesPage";
import { GatewayPage } from "@/features/config/GatewayPage";
import { YamlWorkspacePage } from "@/features/config/YamlWorkspacePage";
import { ReleasesPage } from "@/features/releases/ReleasesPage";
import { RuntimePage } from "@/features/runtime/RuntimePage";
import { StatsPage } from "@/features/stats/StatsPage";
import { CertificatesPage } from "@/features/certificates/CertificatesPage";
import { SystemPage } from "@/features/system/SystemPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 5000,
    },
  },
});

function ProtectedRoutes() {
  const { loading, needsBootstrap, session } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas">
        <PageLoading label="正在连接 Envoy Standalone Gateway..." />
      </div>
    );
  }
  if (needsBootstrap) {
    return <Navigate to="/setup" replace />;
  }
  if (!session) {
    return <Navigate to="/login" replace />;
  }
  return <AppShell />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/setup" element={<SetupPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route element={<ProtectedRoutes />}>
                <Route path="/" element={<OverviewPage />} />
                <Route path="/topology" element={<TopologyPage />} />
                <Route path="/config/routes" element={<RoutesPage />} />
                <Route path="/config/listeners" element={<ListenersPage />} />
                <Route path="/config/upstreams" element={<UpstreamsPage />} />
                <Route path="/config/policies" element={<PoliciesPage />} />
                <Route path="/config/gateway" element={<GatewayPage />} />
                <Route path="/config/yaml" element={<YamlWorkspacePage />} />
                <Route path="/releases" element={<ReleasesPage />} />
                <Route path="/runtime" element={<RuntimePage />} />
                <Route path="/stats" element={<StatsPage />} />
                <Route path="/certificates" element={<CertificatesPage />} />
                <Route path="/system" element={<SystemPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

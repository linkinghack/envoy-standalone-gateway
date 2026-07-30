import {Navigate, Route, Routes} from "react-router-dom";
import {lazy, Suspense} from "react";
import {AppShell} from "./components/app-shell";
import {LoadingBlock} from "./components/query-state";
import {AuthBoundary} from "./features/auth/auth-boundary";
import {CertificatesPage} from "./pages/certificates-page";
import {ConfigurationPage} from "./pages/configuration-page";
import {ExpertPage} from "./pages/expert-page";
import {OverviewPage} from "./pages/overview-page";
import {RuntimePage} from "./pages/runtime-page";
import {ReleasesPage} from "./pages/releases-page";
import {SystemPage} from "./pages/system-page";
import {StatsPage} from "./pages/stats-page";

const TopologyPage = lazy(() => import("./pages/topology-page"));

export function App() {
  return <AuthBoundary><AppShell><Routes>
    <Route path="/" element={<OverviewPage />} />
    <Route path="/configuration" element={<ConfigurationPage />} />
    <Route path="/releases" element={<ReleasesPage />} />
    <Route path="/stats" element={<StatsPage />} />
    <Route path="/topology" element={<Suspense fallback={<LoadingBlock label="Loading traffic topology" />}><TopologyPage /></Suspense>} />
    <Route path="/runtime" element={<RuntimePage />} />
    <Route path="/certificates" element={<CertificatesPage />} />
    <Route path="/expert" element={<ExpertPage />} />
    <Route path="/system" element={<SystemPage />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes></AppShell></AuthBoundary>;
}

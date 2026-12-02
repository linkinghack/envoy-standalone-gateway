import React, { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BarChart3,
  FileCode2,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Radio,
  Rocket,
  Route,
  Search,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  X,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/features/auth/AuthContext";
import {
  useConfigDraft,
  useConfigObjects,
  useConfigStatus,
  useDraftDiffSummary,
  useStatusSummary,
} from "@/api/queries";
import { api } from "@/api/client";
import { Badge, Button, ModalDialog } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { cn, shortHash } from "@/lib/utils";
import { QuickProxyWizard } from "@/features/config/QuickProxyWizard";

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "工作台",
    items: [
      { to: "/", label: "概览", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
      { to: "/topology", label: "流量拓扑", icon: <GitBranch className="h-4 w-4" /> },
    ],
  },
  {
    label: "网关配置",
    items: [
      { to: "/config/routes", label: "路由 Routes", icon: <Route className="h-4 w-4" /> },
      { to: "/config/listeners", label: "入口 Listeners", icon: <Radio className="h-4 w-4" /> },
      { to: "/config/upstreams", label: "后端 Upstreams", icon: <Network className="h-4 w-4" /> },
      { to: "/config/policies", label: "策略 Policies", icon: <Shield className="h-4 w-4" /> },
      { to: "/config/gateway", label: "全局 Gateway", icon: <SlidersHorizontal className="h-4 w-4" /> },
      { to: "/config/yaml", label: "YAML 与专家", icon: <FileCode2 className="h-4 w-4" /> },
    ],
  },
  {
    label: "变更与发布",
    items: [{ to: "/releases", label: "发布中心", icon: <Rocket className="h-4 w-4" /> }],
  },
  {
    label: "运行观测",
    items: [
      { to: "/runtime", label: "运行状态", icon: <Activity className="h-4 w-4" /> },
      { to: "/stats", label: "流量统计", icon: <BarChart3 className="h-4 w-4" /> },
    ],
  },
  {
    label: "系统管理",
    items: [
      { to: "/certificates", label: "证书库", icon: <KeyRound className="h-4 w-4" /> },
      { to: "/system", label: "系统与账号", icon: <Settings className="h-4 w-4" /> },
    ],
  },
];

export function AppShell() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [validating, setValidating] = useState(false);

  const draftQuery = useConfigDraft();
  const configStatusQuery = useConfigStatus();
  const statusSummaryQuery = useStatusSummary();
  const diffSummaryQuery = useDraftDiffSummary(true);
  const objectsQuery = useConfigObjects(undefined, commandOpen);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const pendingChangesCount = diffSummaryQuery.data?.changes?.length ?? 0;
  const statusSummary = statusSummaryQuery.data;
  const configStatus = configStatusQuery.data;

  const dataPlaneTone: "healthy" | "warning" | "danger" = !statusSummary
    ? "warning"
    : statusSummary.stale
      ? "warning"
      : statusSummary.ready
        ? "healthy"
        : "danger";

  const dataPlaneLabel = !statusSummary
    ? "连接中"
    : statusSummary.stale
      ? "数据陈旧"
      : statusSummary.ready
        ? "数据面就绪"
        : statusSummary.readyStatus || "未就绪";

  const handleQuickValidate = async () => {
    setValidating(true);
    try {
      const res = await api.validateConfig();
      if (res.ok) {
        toast.success("草稿校验通过", `IR 版本 ${shortHash(res.irVersion)} · 模式 ${res.mode}`);
      } else {
        const errCount = res.results.filter((r) => r.severity === "error").length;
        toast.error(`草稿校验未通过（${errCount} 项错误）`, res.results[0]?.message);
        navigate("/releases");
      }
    } catch (err) {
      toast.error("校验请求失败", err instanceof Error ? err.message : undefined);
    } finally {
      setValidating(false);
    }
  };

  const commandItems = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    const pages = NAV_GROUPS.flatMap((g) =>
      g.items.map((item) => ({
        id: `nav:${item.to}`,
        title: item.label,
        subtitle: g.label,
        path: item.to,
      })),
    );
    const kindPathMap: Record<string, string> = {
      Route: "/config/routes",
      Listener: "/config/listeners",
      Upstream: "/config/upstreams",
      Policy: "/config/policies",
      Gateway: "/config/gateway",
      EnvoyResources: "/config/yaml",
    };
    const objects = (objectsQuery.data?.items ?? []).map((obj) => ({
      id: `obj:${obj.kind}:${obj.metadata.name}`,
      title: obj.metadata.name,
      subtitle: `${obj.kind}`,
      path: `${kindPathMap[obj.kind] ?? "/config/yaml"}?edit=${encodeURIComponent(obj.metadata.name)}`,
    }));

    const all = [...pages, ...objects];
    if (!q) return all.slice(0, 12);
    return all
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q),
      )
      .slice(0, 15);
  }, [commandQuery, objectsQuery.data]);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-rail text-slate-200 select-none">
      <div className="px-4 py-4 border-b border-rail-line flex items-center justify-between gap-2">
        <NavLink to="/" className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-[7px] bg-primary flex items-center justify-center shrink-0">
            <Server className="h-4 w-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate leading-tight">Envoy Gateway</div>
            <div className="text-[11px] font-mono text-slate-400 truncate">Standalone Console</div>
          </div>
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="关闭导航菜单"
          className="lg:hidden p-1.5 rounded-[6px] text-slate-400 hover:text-white hover:bg-rail-subtle cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="w-full h-9 px-3 rounded-[7px] bg-rail-subtle border border-rail-line text-slate-400 hover:text-slate-200 hover:border-slate-600 text-xs flex items-center justify-between cursor-pointer transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>快速跳转 / 搜索...</span>
          </span>
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rail border border-rail-line text-slate-400">
            ⌘K
          </kbd>
        </button>
      </div>

      <nav aria-label="主导航" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2.5 mb-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
              {group.label}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        "relative flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-sm font-medium transition-colors",
                        isActive
                          ? "bg-primary/20 text-white"
                          : "text-slate-300 hover:text-white hover:bg-rail-subtle",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-primary"
                          />
                        )}
                        <span className={cn(isActive ? "text-blue-400" : "text-slate-400")}>
                          {item.icon}
                        </span>
                        <span className="truncate">{item.label}</span>
                        {item.to === "/releases" && pendingChangesCount > 0 && (
                          <span className="ml-auto px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 tabular-nums">
                            {pendingChangesCount}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-rail-line space-y-2.5">
        <div className="p-2.5 rounded-[7px] bg-rail-subtle border border-rail-line text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-100">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  dataPlaneTone === "healthy" && "bg-emerald-400",
                  dataPlaneTone === "warning" && "bg-amber-400",
                  dataPlaneTone === "danger" && "bg-red-400",
                )}
              />
              {dataPlaneLabel}
            </span>
            <span className="font-mono text-[11px] uppercase text-slate-400">
              {configStatus?.delivery?.mode ?? "xds"}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
            <span>生效版本</span>
            <span className="text-slate-200">
              {configStatus?.effective ? `v${configStatus.effective.id}` : "未发布"}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between px-1.5 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-slate-200 truncate">{session?.user.name ?? "admin"}</div>
            <div className="text-[11px] text-slate-400 font-mono">admin</div>
          </div>
          <button
            type="button"
            onClick={() => void logout().then(() => navigate("/login", { replace: true }))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] text-slate-300 hover:text-white hover:bg-rail-subtle cursor-pointer"
            title="退出登录"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>退出</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Desktop persistent 240px rail */}
      <aside className="hidden lg:block w-[240px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over nav */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-ink/50"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
        >
          <aside className="w-[260px] h-full shadow-[var(--shadow-overlay)]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top contextual workbench bar */}
        <header className="sticky top-0 z-30 bg-surface/95 backdrop-blur border-b border-line px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="打开导航菜单"
              className="lg:hidden p-2 -ml-1 rounded-[6px] text-muted hover:text-ink hover:bg-surface-subtle cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {draftQuery.data?.sourceType === "native" ? (
                <Badge tone="warning" mono>
                  Native 专家模式
                </Badge>
              ) : (
                <Badge tone="neutral" mono>
                  草稿 {shortHash(draftQuery.data?.resourceVersion, 8)}
                </Badge>
              )}

              {pendingChangesCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{pendingChangesCount} 个文件有未发布变更</span>
                </span>
              ) : (
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-muted">
                  <CheckCircle2 className="h-3.5 w-3.5 text-healthy shrink-0" />
                  <span>草稿与当前生效版本一致</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setWizardOpen(true)}
              className="hidden md:inline-flex text-primary hover:text-primary-strong hover:bg-primary-soft"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>快速反代</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={validating}
              onClick={() => void handleQuickValidate()}
            >
              <span>校验草稿</span>
            </Button>
            <Button
              variant={pendingChangesCount > 0 ? "primary" : "secondary"}
              size="sm"
              onClick={() => navigate("/releases")}
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>{pendingChangesCount > 0 ? "预览并发布" : "发布中心"}</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet context={{ openQuickProxyWizard: () => setWizardOpen(true) }} />
        </main>
      </div>

      {/* Command Palette */}
      <ModalDialog
        open={commandOpen}
        onClose={() => {
          setCommandOpen(false);
          setCommandQuery("");
        }}
        title="快速跳转"
        description="搜索控制台页面或当前草稿中的配置对象"
      >
        <div className="space-y-3">
          <input
            autoFocus
            value={commandQuery}
            onChange={(e) => setCommandQuery(e.target.value)}
            placeholder="输入页面名称或 Route / Listener / Upstream / Policy 名称..."
            className="w-full h-10 px-3 text-sm bg-surface text-ink border border-line rounded-[7px] focus:border-primary focus:ring-3 focus:ring-primary/15 focus:outline-none"
          />
          <div className="max-h-72 overflow-y-auto divide-y divide-line border border-line rounded-[8px]">
            {commandItems.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted">没有匹配的页面或对象</div>
            ) : (
              commandItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setCommandOpen(false);
                    setCommandQuery("");
                    navigate(item.path);
                  }}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-primary-soft/60 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-sm font-medium text-ink">{item.title}</span>
                  <span className="text-xs font-mono text-muted">{item.subtitle}</span>
                </button>
              ))
            )}
          </div>
        </div>
      </ModalDialog>

      {/* Quick Reverse Proxy Wizard */}
      <QuickProxyWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </div>
  );
}

export interface ShellOutletContext {
  openQuickProxyWizard: () => void;
}

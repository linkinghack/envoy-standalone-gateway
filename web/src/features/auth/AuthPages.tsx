import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ShieldCheck, Lock, Server, ArrowRight } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { useAuth } from "./AuthContext";
import { AlertBanner, Button, Card, CardContent, FieldError, Input, Label, PageLoading } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/format";

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-canvas flex flex-col lg:flex-row">
      <div className="bg-rail text-white lg:w-[420px] xl:w-[460px] p-8 lg:p-12 flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-[8px] bg-primary flex items-center justify-center">
              <Server className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="font-semibold text-base tracking-tight">Envoy Standalone Gateway</div>
              <div className="text-xs font-mono text-slate-400">Management Console</div>
            </div>
          </div>

          <div className="mt-12 space-y-4">
            <h1 className="text-2xl font-semibold tracking-tight leading-snug">
              面向运维与开发者的独立 Envoy 网关控制台
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              用清晰的声明式配置管理入口、路由、后端与策略，原子校验后通过 xDS 或 Static 下发至官方 Envoy，实时观测真实生效状态与流量健康。
            </p>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-rail-line grid grid-cols-2 gap-4 text-xs text-slate-400">
          <div>
            <div className="font-mono text-slate-200">原子校验发布</div>
            <div className="mt-0.5">校验通过再下发，保留最后有效数据面</div>
          </div>
          <div>
            <div className="font-mono text-slate-200">真实运行观测</div>
            <div className="mt-0.5">直连 Envoy Admin 状态与流量拓扑</div>
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <Card raised className="w-full max-w-md">
          <CardContent className="p-7">
            <div className="mb-6">
              <h2 className="text-xl font-semibold text-ink">{title}</h2>
              <p className="text-sm text-muted mt-1">{subtitle}</p>
            </div>
            {children}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function SetupPage() {
  const { loading, needsBootstrap, session, setSession, bootstrap } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas">
        <PageLoading label="正在检查初始化状态..." />
      </div>
    );
  }
  if (session) return <Navigate to="/" replace />;
  if (!needsBootstrap) return <Navigate to="/login" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim()) {
      setError("请输入管理员用户名");
      return;
    }
    if (password.length < 12) {
      setError("密码长度至少需要 12 个字符");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createAuthBootstrap(username.trim(), password);
      setSession(created);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "初始化失败，请重试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="初始化管理员账号"
      subtitle="首次启动需要创建控制台管理员账号，创建后将自动登录。"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {bootstrap?.expiresAt && (
          <AlertBanner tone="warning" title="限时引导窗口">
            请在 <span className="font-mono">{formatDateTime(bootstrap.expiresAt)}</span> 前完成初始化，超时后需重启 esgw。
          </AlertBanner>
        )}

        <div>
          <Label htmlFor="setup-username">管理员用户名</Label>
          <Input
            id="setup-username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
            required
          />
        </div>

        <div>
          <Label htmlFor="setup-password">管理员密码（至少 12 位）</Label>
          <Input
            id="setup-password"
            name="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入至少 12 个字符的强密码"
            minLength={12}
            required
          />
        </div>

        <div>
          <Label htmlFor="setup-confirm">确认密码</Label>
          <Input
            id="setup-confirm"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="再次输入管理员密码"
            minLength={12}
            required
          />
        </div>

        {error && <FieldError message={error} />}

        <Button type="submit" variant="primary" size="lg" className="w-full" loading={submitting}>
          <ShieldCheck className="h-4 w-4" />
          <span>创建管理员并进入控制台</span>
        </Button>
      </form>
    </AuthShell>
  );
}

export function LoginPage() {
  const { loading, needsBootstrap, session, setSession } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas">
        <PageLoading label="正在检查登录状态..." />
      </div>
    );
  }
  if (needsBootstrap) return <Navigate to="/setup" replace />;
  if (session) return <Navigate to="/" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const nextSession = await api.login(username.trim(), password);
      setSession(nextSession);
      navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError("登录尝试过于频繁，请稍后再试。");
      } else {
        setError(err instanceof ApiError ? err.message : "用户名或密码错误");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="登录管理控制台" subtitle="使用本地管理员账号登录 Envoy Standalone Gateway。">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="login-username">用户名</Label>
          <Input
            id="login-username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
            required
          />
        </div>

        <div>
          <Label htmlFor="login-password">密码</Label>
          <Input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            required
          />
        </div>

        {error && <FieldError message={error} />}

        <Button type="submit" variant="primary" size="lg" className="w-full" loading={submitting}>
          <Lock className="h-4 w-4" />
          <span>登录控制台</span>
          <ArrowRight className="h-4 w-4" />
        </Button>
      </form>
    </AuthShell>
  );
}

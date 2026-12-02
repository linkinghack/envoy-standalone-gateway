import React, { useState } from "react";
import { Cloud, Lock, Server, ShieldCheck } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { useDiscoveryEnvironment, useSystemInfo } from "@/api/queries";
import { useAuth } from "@/features/auth/AuthContext";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  FieldError,
  Input,
  Label,
  PageHeader,
  PageLoading,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";

export function SystemPage() {
  const { session } = useAuth();
  const toast = useToast();
  const systemQuery = useSystemInfo();
  const discoQuery = useDiscoveryEnvironment();

  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [changingPw, setChangingPw] = useState(false);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (newPassword.length < 12) {
      setPwError("新密码至少需要 12 个字符");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("两次输入的新密码不一致");
      return;
    }
    setChangingPw(true);
    try {
      await api.changePassword(oldPassword, newPassword);
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("密码已修改", "该账号在其他设备上的登录会话已全部吊销");
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : "密码修改失败");
    } finally {
      setChangingPw(false);
    }
  };

  if (systemQuery.isLoading) return <PageLoading />;

  const info = systemQuery.data;
  const disco = discoQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="系统与账号"
        description="查看管理面与 Envoy 运行环境信息、Kubernetes 环境发现状态、运维指标端点，并管理当前管理员凭据。"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Runtime & Environment Info */}
        <div className="lg:col-span-7 space-y-6">
          <Card raised>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-primary" />
                <h2 className="text-base font-semibold text-ink">系统与数据面信息</h2>
              </div>
              <Badge tone="primary" mono>{info?.mode || "—"}</Badge>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-xs text-muted">esgw 版本</dt>
                  <dd className="font-mono font-medium text-ink mt-1">{info?.version || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Go 运行时</dt>
                  <dd className="font-mono font-medium text-ink mt-1">{info?.goVersion || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">部署拓扑</dt>
                  <dd className="font-mono font-medium text-ink mt-1">{info?.topology || "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">下发模式</dt>
                  <dd className="font-mono font-medium text-ink mt-1 uppercase">{info?.mode || "—"}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs text-muted">当前 Envoy 版本</dt>
                  <dd className="font-mono text-xs text-ink mt-1 break-all">
                    {info?.envoy?.version || "尚未采集到 Envoy 版本"}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-xs text-muted">支持的 Envoy 版本区间与校验矩阵</dt>
                  <dd className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                    {info?.envoy?.supportedMinorMin && (
                      <Badge tone="neutral" mono>
                        1.{info.envoy.supportedMinorMin} ~ 1.{info.envoy.supportedMinorMax}
                      </Badge>
                    )}
                    {(info?.envoy?.validationMatrix ?? []).map((v) => (
                      <Badge key={v} tone="healthy" mono>
                        {v}
                      </Badge>
                    ))}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card raised>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-primary" />
                <h2 className="text-base font-semibold text-ink">Kubernetes 环境发现（可选增强）</h2>
              </div>
              {disco && (
                <Badge
                  tone={disco.state === "active" ? "healthy" : disco.state === "degraded" ? "warning" : "neutral"}
                  mono
                >
                  {disco.state}
                </Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-muted">集群内运行</div>
                  <div className="font-mono text-ink mt-0.5">{disco?.kubernetes ? "是" : "否（独立部署）"}</div>
                </div>
                <div>
                  <div className="text-muted">原因代码</div>
                  <div className="font-mono text-ink mt-0.5">{disco?.reasonCode || "—"}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-muted">说明</div>
                  <div className="text-ink mt-0.5">{disco?.message || "未在 Kubernetes 集群中运行时，网关所有核心能力均完整可用。"}</div>
                </div>
                {disco?.namespaces && disco.namespaces.length > 0 && (
                  <div className="col-span-2">
                    <div className="text-muted mb-1">监控 Namespaces</div>
                    <div className="flex flex-wrap gap-1">
                      {disco.namespaces.map((ns) => (
                        <Badge key={ns} tone="neutral" mono>{ns}</Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold text-ink">运维探针与 Prometheus 抓取端点</h2>
            </CardHeader>
            <CardContent className="space-y-2 text-xs font-mono">
              <div className="flex justify-between gap-2 py-1.5 border-b border-line">
                <span className="text-ink">/healthz · /readyz</span>
                <span className="text-muted">存活 / 就绪探针（无需鉴权）</span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-line">
                <span className="text-ink">/metrics</span>
                <span className="text-muted">管理面自身指标 (esgw_*)</span>
              </div>
              <div className="flex justify-between gap-2 py-1.5">
                <span className="text-ink">/api/v1/envoy/stats/prometheus</span>
                <span className="text-muted">Envoy 原样透传指标 (envoy_*，需鉴权)</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right: Account & Change Password */}
        <div className="lg:col-span-5 space-y-6">
          <Card raised>
            <CardHeader>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-healthy" />
                <h2 className="text-base font-semibold text-ink">当前会话</h2>
              </div>
              <Badge tone="primary" mono>admin</Badge>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">登录账号</span>
                <span className="font-mono font-medium text-ink">{session?.user.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">角色</span>
                <span className="font-mono text-ink">{session?.user.roles.join(", ")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">会话有效期至</span>
                <span className="font-mono text-ink">{formatDateTime(session?.expiresAt)}</span>
              </div>
            </CardContent>
          </Card>

          <Card raised>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-primary" />
                <h2 className="text-base font-semibold text-ink">修改管理员密码</h2>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="pw-old">当前密码</Label>
                  <Input
                    id="pw-old"
                    type="password"
                    autoComplete="current-password"
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="pw-new">新密码（至少 12 位）</Label>
                  <Input
                    id="pw-new"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    minLength={12}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="pw-confirm">确认新密码</Label>
                  <Input
                    id="pw-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    minLength={12}
                    required
                  />
                </div>
                {pwError && <FieldError message={pwError} />}
                <Button type="submit" variant="primary" loading={changingPw} className="w-full">
                  更新密码并吊销其他会话
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

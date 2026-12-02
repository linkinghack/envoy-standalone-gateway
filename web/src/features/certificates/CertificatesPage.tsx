import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, KeyRound, Plus, Trash2, Upload } from "lucide-react";
import { api, ApiError } from "@/api/client";
import { queryKeys, useCertificates } from "@/api/queries";
import type { Certificate } from "@/api/types";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  FieldError,
  Input,
  Label,
  ModalDialog,
  PageHeader,
  PageLoading,
  Textarea,
} from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { daysUntil, formatDateTime } from "@/lib/format";

export function CertificatesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const certsQuery = useCertificates();

  const [uploadOpen, setUploadOpen] = useState(false);
  const [name, setName] = useState("");
  const [certPem, setCertPem] = useState("");
  const [keyPem, setKeyPem] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [viewing, setViewing] = useState<Certificate | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);

  const readFileInto = (file: File | undefined, setter: (v: string) => void) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(String(reader.result ?? ""));
    reader.readAsText(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    if (!name.trim() || !certPem.trim() || !keyPem.trim()) {
      setUploadError("请填写证书名称、PEM 公钥证书链和私钥内容");
      return;
    }
    setUploading(true);
    try {
      await api.createCertificate({
        name: name.trim(),
        certificatePem: certPem.trim(),
        privateKeyPem: keyPem.trim(),
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.certs });
      toast.success(`证书 "${name.trim()}" 已上传`, "私钥已安全落盘且永不回传接口");
      setUploadOpen(false);
      setName("");
      setCertPem("");
      setKeyPem("");
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : "上传失败，请检查证书与私钥是否匹配");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (certName: string) => {
    setDeletingName(certName);
    try {
      await api.deleteCertificate(certName);
      await queryClient.invalidateQueries({ queryKey: queryKeys.certs });
      toast.success(`已删除证书 "${certName}"`);
    } catch (err) {
      toast.error("删除失败", err instanceof ApiError ? err.message : "证书可能仍被 Listener 引用");
    } finally {
      setDeletingName(null);
    }
  };

  const certs = certsQuery.data?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="托管证书库"
        description="上传并管理 HTTPS TLS 证书，在 Listener 中通过 ref 引用即可实现 SNI 多证书自动分派。私钥仅写入保存，永不通过 API 回显。"
        meta={<Badge tone="neutral" mono>{certs.length} 张证书</Badge>}
        actions={
          <Button variant="primary" onClick={() => setUploadOpen(true)}>
            <Plus className="h-4 w-4" />
            <span>上传证书</span>
          </Button>
        }
      />

      <Card raised>
        {certsQuery.isLoading ? (
          <PageLoading label="正在加载托管证书..." />
        ) : certs.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title="证书库为空"
            description="上传您的 PEM 证书链与私钥，之后可在 HTTPS Listener 表单中直接下拉选择。"
            action={
              <Button variant="primary" onClick={() => setUploadOpen(true)}>
                <Upload className="h-4 w-4" />
                <span>上传第一张证书</span>
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-subtle text-[11px] font-mono uppercase text-muted">
                  <th className="py-3 px-4">证书名称 (ref)</th>
                  <th className="py-3 px-4">SAN 域名</th>
                  <th className="py-3 px-4">有效期</th>
                  <th className="py-3 px-4">被引用 Listener</th>
                  <th className="py-3 px-4 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {certs.map((cert) => {
                  const left = daysUntil(cert.notAfter);
                  const expiryTone =
                    left === null ? "neutral" : left < 7 ? "danger" : left < 30 ? "warning" : "healthy";
                  return (
                    <tr key={cert.name} className="hover:bg-primary-soft/25">
                      <td className="py-3.5 px-4 font-mono font-medium text-ink">{cert.name}</td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {cert.sans.length > 0 ? (
                            cert.sans.map((san) => (
                              <Badge key={san} tone="primary" mono>
                                {san}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-xs text-muted font-mono">{cert.subject || "—"}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs tabular-nums">
                        {left !== null && (
                          <Badge tone={expiryTone} mono>
                            {left < 0 ? "已过期" : `剩余 ${left} 天`}
                          </Badge>
                        )}
                        <div className="text-muted mt-1">{formatDateTime(cert.notAfter)}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        {cert.references.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {cert.references.map((ref) => (
                              <Badge key={ref} tone="neutral" mono>
                                {ref}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-muted">未被引用</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setViewing(cert)}>
                            <Eye className="h-3.5 w-3.5" />
                            <span>详情</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-danger hover:bg-danger-soft"
                            loading={deletingName === cert.name}
                            onClick={() => void handleDelete(cert.name)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Upload Modal */}
      <ModalDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="上传托管 TLS 证书"
        description="服务端会校验 PEM 格式与证书/私钥配对关系；私钥保存后不可再读取。"
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={uploading} onClick={handleUpload}>
              <Upload className="h-4 w-4" />
              <span>校验并保存证书</span>
            </Button>
          </>
        }
      >
        <form onSubmit={handleUpload} className="space-y-4">
          <div>
            <Label htmlFor="cert-name">证书名称（供 Listener tls.certificates[].ref 引用）</Label>
            <Input
              id="cert-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：example-com"
              className="font-mono"
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor="cert-pem" className="mb-0">公钥证书链 (PEM)</Label>
              <label className="text-xs text-primary hover:underline cursor-pointer">
                从文件读取
                <input
                  type="file"
                  accept=".pem,.crt,.cer"
                  className="hidden"
                  onChange={(e) => readFileInto(e.target.files?.[0], setCertPem)}
                />
              </label>
            </div>
            <Textarea
              id="cert-pem"
              rows={5}
              value={certPem}
              onChange={(e) => setCertPem(e.target.value)}
              placeholder="-----BEGIN CERTIFICATE-----"
              className="font-mono text-xs"
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor="key-pem" className="mb-0">私钥 (PEM，只进不出)</Label>
              <label className="text-xs text-primary hover:underline cursor-pointer">
                从文件读取
                <input
                  type="file"
                  accept=".key,.pem"
                  className="hidden"
                  onChange={(e) => readFileInto(e.target.files?.[0], setKeyPem)}
                />
              </label>
            </div>
            <Textarea
              id="key-pem"
              rows={5}
              value={keyPem}
              onChange={(e) => setKeyPem(e.target.value)}
              placeholder="-----BEGIN PRIVATE KEY-----"
              className="font-mono text-xs"
              required
            />
          </div>

          {uploadError && <FieldError message={uploadError} />}
        </form>
      </ModalDialog>

      {/* Public Chain Detail Drawer */}
      <Drawer
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing ? `证书详情 · ${viewing.name}` : "证书详情"}
        subtitle={viewing?.subject || ""}
        widthClass="max-w-xl"
      >
        {viewing && (
          <div className="space-y-4 text-sm">
            <AlertBanner tone="info" title="安全边界提示">
              出于安全保护（NFR-5），接口与控制台仅展示公钥证书链与元数据，绝不返回私钥内容。
            </AlertBanner>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-muted">过期时间</dt>
                <dd className="font-mono text-ink mt-1">{formatDateTime(viewing.notAfter)}</dd>
              </div>
              <div>
                <dt className="text-muted">更新时间</dt>
                <dd className="font-mono text-ink mt-1">{formatDateTime(viewing.updatedAt)}</dd>
              </div>
            </dl>
            <div>
              <div className="text-xs font-medium text-ink mb-1.5">公钥证书链 (PEM)</div>
              <pre className="p-3.5 rounded-[7px] bg-rail text-slate-200 font-mono text-xs overflow-x-auto leading-5">
                {viewing.certificatePem}
              </pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

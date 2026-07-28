# 安全功能增强与 1.0 发布边界

> **发布结果（2026-07-29）**：D1 xDS 可选 mTLS 已在 S14 完成；D2
> 控制台强制鉴权已由 S5 达成；D3 按终审决定作为 1.0.0 已知限制接受并
> 完成缓解措施披露。`v1.0.0`、双架构 GHCR 镜像与 GitHub Release 已
> 正式发布。下文“尚未发布”等表述记录的是 2026-07-27 决策时的历史状态。

## 2. 决定 1.0 发布前的安全边界

  M1、M2 开发已经收口，但正式 1.0.0 尚未发布，而且 design_docs/dev_manage/engineering_plan/260723-1-m2-completion-plan.md:39 明确保留了 NFR-5 偏差：

  - xDS 尚不支持 mTLS。
  - 托管私钥仍明文落盘，没有 KMS/静态加密。
  - 没有外部 Secret 生命周期与轮换契约。

  至少把“xDS mTLS”和“外部 Secret/私钥加密方案”做出明确决策。然后二选一：

  - 完成 NFR-5 后发布 1.0；这是更稳妥的路线。
  - 明确接受为 1.0 已知限制，再执行正式发布。

  → 已于 2026-07-27 终审，见文末 [决策记录](#决策记录2026-07-27)：xDS mTLS 在 1.0.0 前实现（S14）；控制台强制鉴权判定已达成；私钥加密接受为 1.0.0 已知限制并文档化缓解，完整方案排 M3。

  当时正式发布仍需要显式授权执行 registry push、Git tag 与 GitHub
  Release；该授权发布流程已于 2026-07-29 完成。仓库未冻结签名身份/
  keyless provenance 契约，因此 v1.0.0 按已记录决策不生成签名。

  3. 规划 M3 / 后续产品任务

  当前已记录的候选包括：

  - 实时请求拓扑与高级指标可视化，即 design_docs/dev_manage/sprints/260731/plan_todos_trace.md:10。
  - Kubernetes Service → EDS 动态跟踪。
  - 多 Envoy 实例及管理面高可用。
  - xDS 证书自动轮换与多节点身份管理（可选 mTLS 已在 S14 完成）。
  - 抽象协议与原生 Envoy 配置混用。
  - OIDC、用户权限和审计日志。
  - HTTP/3 等后续协议能力。

---

## 决策记录（2026-07-27）

针对第 2 节的三项 NFR-5 偏差，经代码现状核查后决策如下。

### D1 xDS mTLS：纳入 1.0.0 发布前开发计划（S14，已完成）

**决策**：1.0.0 发布前实现 xDS 通道可选 mTLS。

**结果**：S14 已完成管理面 ADS 与接入 bootstrap 两侧的 TLS/mTLS、
非 loopback TLS 放行、真实 Envoy 正向流量及无证书/错误 CA 负向 e2e，
并随 v1.0.0 正式发布。

**可行性依据**（改动面中等偏小，设计上已预留位置）：

- ADS server 当前 `grpc.NewServer()` 零 option 明文（`internal/deliver/xds/server.go:189`）；esgw.yaml 的 `XDSConfig` 已注释声明 "TLS 字段为 P2 预留"（`internal/config/config.go:124-134`），strict decode 会拒绝未知 `tls` 字段——加上即生效。
- `validateListen` 当前硬拒绝非 loopback xDS 监听，错误信息已写 "requires tls (reserved for P2)"（`config.go:408-433`）——配置 tls 后放行即可。
- 接入 bootstrap 的 ADS transport 在 `internal/deliver/xds/bootstrap.go` 写死为明文 h2，加 `UpstreamTlsContext` 即可；调用点仅两处（`cmd/esgw/bootstrap.go`、`internal/core/app.go`）。
- 无新依赖（stdlib `crypto/tls` + grpc credentials）；e2e 证书材料可复用 `testdata/certs` 的 CA/server/client 三套。
- 估计实现 300–500 行 + 等量测试（config 校验、server、bootstrap、golden、e2e、文档）。

### D2 控制台强制鉴权：判定已达成，增强项列入 1.0.0 后规划

**决策**：NFR-5 "控制台强制鉴权" 子项已由 S5 满足，不阻塞 1.0.0；OIDC、多用户/RBAC、审计日志列入 1.0.0 之后（M3）规划。

**依据**：鉴权不可关闭（`internal/api/server.go:86-88` 强制 auth service；42 个 operation 中仅 7 个匿名端点）；Argon2id(64MiB/t=3/p=2) + 防枚举 dummy hash；服务端可撤销会话（token 仅存 SHA-256、24h idle / 7d absolute、自动轮换）；自定义头 CSRF + SameSite=Lax HttpOnly cookie；IP/账号双维登录限流；首启引导闭环（`ESGW_INITIAL_ADMIN_PASSWORD` 或 30 分钟窗口）；默认绑定 loopback。已知边界（单用户、无 RBAC/OIDC/审计日志、管理面自身不终止 TLS）与需求文档 FR-4.6/FR-4.7 的 P0/P2 分级一致，均属 P2。

### D3 证书私钥加密存储：简化版静态加密可行，完整方案与 D1 耦合

**现状硬约束**：托管私钥以 0600 明文 PEM 落盘（`internal/certstore/certstore.go`），且**下发给 Envoy 的形态是文件路径而非内容**（`internal/compile/link.go:483-484` 解析路径，static/xDS 均引用磁盘文件，SDS 只传路径引用）——真正读私钥的是 Envoy 进程自己。这决定了加密方案的三条路线：

1. **简化版静态加密**（AES-GCM 加密落盘 + 主密钥来自环境变量/密钥文件，发布时解密到受权限保护的明文副本供 Envoy 读）：改动集中在 certstore 加解密封装、`compile/cert.go` 校验路径、主密钥配置与存量明文迁移，约 1–2 天；威胁模型为"防备份/冷盘泄露，不防运行态读取"，需在 `docs/security.md` 如实描述。
2. **完整方案**（xds 模式改 SDS 内联私钥字节，Envoy 不再读盘）：只在 xds 模式成立，私钥开始经过 xDS 通道、反过来使 D1 的 mTLS 成为刚需；static 模式无诚实解（静态产物必然引用或内联明文）。工作量明显更大。
3. **接受为 1.0.0 已知限制**：文档化缓解（0600 权限、磁盘加密、外部挂载 secret），完整方案排 M3。

**决策（2026-07-27 终审）：路线 3**——1.0.0 接受为已知限制，完整加密方案（路线 1 或 2）排入 M3。

**执行要求**：

- S14 范围内必须同步更新 `docs/security.md` 与 `docs/release.md`：如实声明"托管私钥明文落盘"为 1.0.0 已知限制，并文档化缓解措施（tls.key 0600/目录 0700 权限、dataDir 置于加密磁盘或 tmpfs、备份排除或加密、Kubernetes 环境可改用外部挂载 secret 的逃生通道）。
- M3 规划时重新评估路线 1 / 2；若选路线 2，须以 S14 已交付的 xDS mTLS 为前提。

# Sprint 260801：NFR-5 闭环 —— xDS 可选 mTLS 与私钥已知限制文档化

> 编号说明：冲刺实际开工日为 2026-07-27，但 `260727` 已被 S9 目录占用（现有编号为历史递增约定），故顺延取 `260801`。

## 背景与决策依据

NFR-5（[01-initial-requirements-analysis.md §NFR-5](../../requirements/01-initial-requirements-analysis.md)）是 1.0.0 正式发布前唯一的未达成需求，含三个子项。2026-07-27 已终审并记录于 [02-security-functional-enhance.md 决策记录](../../requirements/02-security-functional-enhance.md#决策记录2026-07-27)：

- **D1 xDS mTLS**：纳入 1.0.0 发布前开发计划 → 本冲刺实现。
- **D2 控制台强制鉴权**：判定已由 S5 达成，不阻塞 1.0.0；OIDC/RBAC/审计日志列 M3 → 本冲刺无代码工作。
- **D3 私钥加密存储**：终审为路线 3——1.0.0 接受为已知限制，完整方案排 M3；本冲刺负责文档化已知限制与缓解措施（执行要求见决策记录）。

## 目标

1. 实现 xDS 通道（管理面 ADS gRPC 与接入 bootstrap 两侧）的**可选** TLS/mTLS 配置能力：默认明文 loopback 行为零变化；配置 `deliver.xds.tls` 后 ADS 仅接受 TLS 连接，配置 `clientCAFile` 后升级为 mTLS（强制校验客户端证书）。
2. 解除「非 loopback 监听必须配置 tls」硬校验的 P2 预留状态：配置 tls 的非 loopback listen 放行，未配置者维持拒绝。
3. 在 `docs/security.md`、`docs/release.md` 如实声明私钥明文落盘为 1.0.0 已知限制并文档化缓解措施；`docs/configuration.md` 补充 `deliver.xds.tls` schema。

## 范围

- **做**：esgw.yaml `deliver.xds.tls` schema 与校验；ADS server TLS credentials；接入 bootstrap `UpstreamTlsContext`；测试证书材料扩充；xDS mTLS e2e；三份用户文档与下发层设计 §2.7 文档同步；闭环全仓测试暴露的 macOS `/proc` 平台耦合。
- **不做**：控制台鉴权增强（OIDC/RBAC/审计，M3）；私钥静态加密或 SDS 内联（M3 重评路线 1/2）；多节点 node id 管理（DL3 其余部分仍属 FR-3.6 专项）；xDS 证书自动轮换（运维手工替换 + 重启，文档说明）。

## 验收标准

- A1：esgw.yaml 支持 `deliver.xds.tls.{certFile,keyFile,clientCAFile,caFile,clientCertFile,clientKeyFile}`，strict decode 通过；schema 错误（缺对、文件不可读、PEM 不可解析）在配置加载期报错。
- A2：未配置 tls 时非 loopback `deliver.xds.listen` 仍启动报错；配置 tls 后放行。loopback + tls 同样合法（同机加固）。
- A3：配置 tls 后 ADS server 仅接受 TLS 连接；配置 `clientCAFile` 后无证书/非法证书的客户端握手失败；明文 loopback 默认路径行为与产物零变化。
- A4：接入 bootstrap 在配置 tls 时渲染 `UpstreamTlsContext`（含客户端证书与 trusted CA），`esgw bootstrap` 导出与托管落盘两路径产物一致；新增 golden 字节级稳定，PGV validate 通过。
- A5：xDS mTLS e2e 通过——真实 Envoy 以 mTLS bootstrap 接入非 loopback ADS，流量断言通过；无客户端证书的接入被可见地拒绝。
- A6：既有测试套件与 e2e 全部通过，远端 CI 绿。
- A7：`docs/security.md`（已知限制 + 缓解 + mTLS 配置指引）、`docs/release.md`（首发检查单含已知限制声明）、`docs/configuration.md`（`deliver.xds.tls` schema）、下发层设计 §2.7 文档同步完成。

## 当前状态

T1~T10 与 A1~A7 已全部完成并核验。main CI run `30378748794` 的
16/16 job 全绿；annotated tag `v1.0.0` 精确指向
`71c004e0bc77eae52fd40831f7a96ced513f7cf7`，正式发布 workflow run
`30379483875` 成功完成双 clean 构建复现、双架构 GHCR 与 11 资产
GitHub Release 发布。D3 按终审决定保留为已披露的 1.0.0 已知限制：
托管私钥与 xDS 客户端私钥仍为权限受限的明文文件，完整静态加密/KMS
方案继续列入 M3。

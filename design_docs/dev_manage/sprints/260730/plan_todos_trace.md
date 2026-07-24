# Sprint 260730 任务拆分与进展追踪

| ID | 任务 | 状态 | 验收 |
|---|---|---|---|
| T1 | P1 需求、兼容面与发行差距审计 | 已完成 | 完整矩阵 + 阻断项清单 |
| T2 | 配置/存储/部署升级与回滚硬化 | 已完成 | migration fixtures + 三部署路径 |
| T3 | 安全、资源与并发边界复核 | 已完成 | security/resource matrix + bounded tests |
| T4 | 1.0 发行物与双架构镜像收口 | 已完成 | archives/images/SBOM/licenses/checksums |
| T5 | 最终 Envoy/Web/Kubernetes 真实矩阵 | 已完成 | 支持版本与拓扑全通过 |
| T6 | M2 证据矩阵、文档与 1.0 收口 | 已完成 | A1–A8 + roadmap/status sync |

## 冲刺日志

| 日期 | 事项 |
|---|---|
| 2026-07-24 | S11 A1–A8 关闭后启动 S12。冻结“产品 1.0 与配置 API 版本解耦”的默认策略：不把现有 `esgw/v1alpha1` 无语义改名为 v1；先完成兼容审计，未来升版必须有多版本 reader、转换器、双 schema 和 migration fixture。建立 T1–T6 与四层证据口径，T1 开始。 |
| 2026-07-24 | T1 完成：逐条核对 13 条 P1 FR 与 NFR-1～7，建立契约/自动化/真实运行/发行运维四层矩阵。P1 FR 均有直接运行证据；NFR-1 仍缺 ≤10 分钟计时，NFR-5 因 xDS 无 mTLS 且托管 key 明文落盘明确判定未达成。识别 SQLite 真实旧库迁移、三部署回滚和双架构 OCI 为主要阻断项，T2 开始。 |
| 2026-07-24 | T4 纠偏：项目尚未发布，删除把当前树与虚构 `1.0` 基线比较的 compatibility checker/baseline，不再声称首发前已证明向后兼容；保留 OpenAPI/protocol 生成 clean-diff、Helm schema、CLI/config 测试和 release manifest。实际 `1.0.0` 发布后再建立 `1.x` 历史基线。 |
| 2026-07-24 | T2 主体完成：M-STORE 改为逐版本事务 migration，并用真实 v1/v2 schema、完整 dataDir、future/gap/drift/失败回滚证明兼容与原子性；systemd 和 Docker 均从历史 `df0953b` binary/image 完成 v1 数据升级及 binary/image+snapshot 成对回滚；Kubernetes 1.34.8 完成 Helm revision 1→2、PVC 恢复、rollback 1、登录/历史/代理和再次 Pod 重建。待 1.33.12 复验与最终门禁后关闭 T2。 |
| 2026-07-24 | T2 关闭：Kubernetes 1.33.12 同样完成 discovery/UI/xDS/proxy/metrics、revision 1→2、PVC 快照恢复、Helm rollback 1 与旧镜像重启恢复；至此 SQLite 历史迁移和 systemd、Docker、双 minor Kubernetes 三部署升级/成对回滚均有直接证据。A2/A3 核验完成，T3 开始。 |
| 2026-07-24 | T3 主体完成：修复 series 查询全量复制、admin 16MiB 截断接受、HTTP 慢连接、认证限流 key、discovery cache/query 无界集合、state/publisher/informer 只 cancel 不 join、坏 YAML 解码不推进和 all-in-one 示例不可读；quickstart fresh-cache 82s，steady RSS 47756KiB，最大 series heap 93447704 bytes，race/fuzz/Helm/image 门禁通过。NFR-5 仍明确未达成，待最终全仓/文档/packaging 门禁后关闭 A4。 |
| 2026-07-24 | T3 关闭：最终当前树受限 Go 全仓 30.22s 通过（maximum RSS 937996KiB、无 swap），Web typecheck/15 tests/build 与 packaging/install/image/Kubernetes/docs 门禁全通过；安全、输入容量、集合上限和 worker join 均有直接证据，A4 核验完成。NFR-5 仍作为 1.0 已知偏差保留，T4 启动。 |
| 2026-07-24 | T4/A5 关闭：最终发行集合为 9 payload + manifest/SHA256，无 compatibility 文件；两次固定 version/revision/source epoch 构建逐文件摘要一致，双归档、四 OCI、许可证、SPDX 与离线 verifier 全通过。构建 maximum RSS 939120/925320KiB、无 swap。 |
| 2026-07-24 | T5/A6/A7 关闭：三 Envoy minor × 10 golden validate、P1 static/ADS、四拓扑、static-managed desktop/mobile，以及 Kubernetes 1.33.12/1.34.8 discovery/UI/xDS/proxy/metrics/upgrade/PVC rollback 当前树全部通过。 |
| 2026-07-24 | T6/A8 关闭：最终受限 Go 全仓 24.96s（maximum RSS 946788KiB、无 swap），Web、protocol、packaging、image、Kubernetes、docs、portability、release 与 diff 门禁通过。S12/M2 开发收口完成；NFR-5 仍未达成，未 push/tag/sign，也未声称正式 1.0.0 已发布。 |

## 验收核验

| ID | 状态 | 证据 |
|---|---|---|
| A1 P1 需求矩阵 | 已核验 | `extra_docs/m2-requirements-matrix.md` 逐条映射 13 条 P1 FR 与 NFR-1～7；NFR-1 部分、NFR-5 未达成均如实保留 |
| A2 兼容与迁移 | 已核验 | `esgw/v1alpha1` 冻结策略、SQLite v1/v2 fixtures、完整 dataDir migration 与 future/gap/drift 拒绝 |
| A3 升级与回滚 | 已核验 | systemd 历史 binary、Docker 历史 image、Kubernetes 1.33.12/1.34.8 image+PVC 成对恢复路径 |
| A4 安全与资源 | 已核验 | attack surface、权限、RSS/容量/泄漏边界与最终 bounded Go/Web/packaging 门禁；NFR-5 偏差未掩盖 |
| A5 发行物 | 已核验 | 四平台交叉构建、双架构归档/镜像、SBOM/licenses/SHA256、两次逐文件复现与离线 verifier |
| A6 Envoy/Web | 已核验 | 三 Envoy minor、P1 traffic、四拓扑、static-managed、desktop/mobile 当前树全通过 |
| A7 Kubernetes | 已核验 | 1.33.12/1.34.8 Helm/discovery/UI/xDS/proxy/metrics/image upgrade/PVC rollback 全通过 |
| A8 M2 收口 | 已核验 | 全门禁、首发 checklist、已知限制、roadmap/status 已同步；NFR-5 未达成与未正式发布均明确保留 |

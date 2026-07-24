# T1：P1 需求、兼容面与发行差距审计

## 目标

在改代码前建立 1.0 可验证候选面，逐条映射 P1 FR/NFR，审计配置/API/存储/部署契约和发行流水线，产出按严重度排序的阻断项。不得用已有 Sprint 的“已完成”状态代替直接证据核对。

## 步骤

1. 从初始需求和 M2 完成计划提取全部 P1/NFR；
2. 对照 S9–S11 代码、测试、e2e 与用户文档，建立四层证据矩阵；
3. 审计 protocol/OpenAPI/SQLite/files/CLI/env/Helm values 兼容面；
4. 审计 release、portability、images、SBOM/licenses/checksum、upgrade/rollback；
5. 将缺口分为 blocker/high/medium/documentation，拆到 T2–T5；
6. 更新 trace，T1 全部结论可由文件或命令复核后关闭。

## 审计结论

- 已建立 [`../extra_docs/m2-requirements-matrix.md`](../extra_docs/m2-requirements-matrix.md)，逐条覆盖 13 条 P1 FR 与 NFR-1～NFR-7，并分开契约、自动化、真实运行和发行/运维证据；
- 13 条 P1 FR 均有匹配范围的实现和运行时证据；NFR-1 只有间接可执行证据，尚未证明 ≤10 分钟；NFR-5 明确未达成原始文字要求，不能再以“M1 边界接受”表示达成；
- protocol 1.0 继续读写 `esgw/v1alpha1`，未来升版必须提供旧 reader、确定性 converter、双 schema 和 migration fixture；
- SQLite 当前 migration 不是逐版本事务，没有真实 v1/v2 fixture、未来版本拒绝和失败原子性证明，是 T2 blocker；
- systemd、Docker volume、Kubernetes PVC 缺统一的真实升级失败/数据快照回滚 fixture，是 T2 blocker；
- release archive 只面向 Linux 双架构，四平台 portability 独立成立；CI 两类镜像仍仅构建 runner 架构，缺双架构 OCI artifact/smoke，是 T4 blocker；
- OpenAPI、公开 CLI/env 与 Helm values 已有生成/strict 门禁；项目尚未发布，不能把当前树与自身比较冒充历史兼容证明，T4 只保留首发内部一致性和发行清单；
- S9 三 Envoy minor、S10 desktop/mobile 和 managed publish/rollback、S11 双 Kubernetes minor 均有直接 runner；S12 最终候选仍需重跑，不能只聚合历史状态。

## 阻断排序

1. **Blocker / T2**：真实历史 SQLite schema 的事务迁移和数据保留；三部署路径升级/回滚；
2. **Blocker / T4**：esgw/all-in-one × linux/amd64/arm64 OCI artifact 与 smoke；
3. **High / T3/T6**：NFR-5 requirement deviation、安全/资源边界和已知限制；
4. **High / T4**：OpenAPI、CLI/env、Helm values 首发契约的内部一致性；
5. **Medium / T3/T5**：quickstart 计时与最终真实矩阵重跑。

## 验收

- [x] 从原始需求提取全部 P1 FR/NFR；
- [x] 逐条建立四层证据矩阵，未用模板证据冒充运行时；
- [x] 审计 protocol/OpenAPI/SQLite/files/CLI/env/Helm values；
- [x] 审计 release/portability/images/SBOM/licenses/checksum/upgrade/rollback；
- [x] 缺口按 blocker/high/medium 分派到 T2～T5；
- [x] T1 结论均可由仓库文件、测试或明确 runner 复核。

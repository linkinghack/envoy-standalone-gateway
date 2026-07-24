# M2 / 1.0 需求—实现—证据矩阵

## 1. 证据口径

本矩阵直接以 [`../../../../requirements/01-initial-requirements-analysis.md`](../../../../requirements/01-initial-requirements-analysis.md) 的 P1 功能需求和 NFR-1～NFR-7 为上游，不以某个历史 Sprint 的“已完成”状态替代验收。证据分为四层：

1. **契约**：协议类型、schema、OpenAPI、部署 schema 或明确设计约束；
2. **自动化**：单元、集成、生成 clean-diff 或结构化交付检查；
3. **运行时**：真实 Envoy、浏览器、容器或 Kubernetes API server 上的行为；
4. **发行/运维**：用户可重复执行的安装、升级、回滚或发行物门禁。

“达成”要求当前实现没有与需求矛盾的已知事实，且证据层级覆盖该需求实际声称的范围；“部分”表示已有实现但验收强度不足；“未达成”表示当前实现明确缺少需求中的能力。历史运行时结果只引用保存了命令、版本和断言的 runner/task，不把模板或单测写成运行时证据。

## 2. P1 功能需求

| ID | 结论 | 契约与实现 | 自动化证据 | 真实运行证据 | 发行/运维证据 |
|---|---|---|---|---|---|
| FR-1.3 API 网关策略 | 达成 | `internal/protocol/policy.go` 定义 CORS、动态 key 本地限流、JWT、HTTP/gRPC extAuth、IPAccess 和 header modifier；`internal/compile/build_policy_envoy.go` 共用 IR 编译 | `internal/compile/build_policy_envoy_test.go`、`testdata/extauth`、`testdata/ipaccess` static/xDS golden | `e2e/extauth/run.sh` 验证 allow/deny/fail-open/fail-closed；`e2e/policy/run.sh` 在三个 Envoy minor 验证 IP/XFF 边界和独立限流桶；`e2e/p1-xds/run.sh` 验证组合 ADS 流量 | 协议 schema/spec/examples 随 Linux 双架构归档发布 |
| FR-1.4 escape hatch | 达成 | Listener/Route/Upstream 的 `envoyPatch` 与 `EnvoyResources` 原生资源合并统一进入 F4/F6 | `internal/compile/patch_test.go`、`testdata/patch-jsonpatch`、`testdata/patch-merge`、`testdata/envoy-resources*` 双模式 golden | `e2e/run.sh` 的 S1 场景验证 patch 后真实 header；三版本 validate 覆盖全部 golden | `protocol/SPEC.md` 和独立 schema 固定支持的 patch/resource 类型与覆盖规则 |
| FR-1.6 L4 TCP/UDP | 达成 | `Listener.protocol` 支持 TCP/TLS passthrough/UDP；L4 route、SNI cluster 和 UDP proxy 共用 IR | `internal/compile/build_l4_test.go`、`internal/compile/validate_l4_test.go`、`testdata/l4` static/xDS golden | `e2e/l4/run.sh` 验证 TCP、双 SNI TLS passthrough、未知 SNI 拒绝和 UDP echo；`e2e/p1-xds/run.sh` 在三个 minor 复验 | 协议发行物包含 L4 schema/spec/example |
| FR-1.7 独立协议规范 | 达成 | `protocol/SPEC.md`、`protocol/schema/v1alpha1.json`、`protocol/examples`、稳定诊断 conformance CLI | `make protocol-check` 在仓库外重生成 schema、执行 examples/conformance 并检查 clean-diff | 三版本 Envoy static/ADS runner 消费同一协议样例编译产物 | `packaging/release/build.sh` 将 spec/schema/examples/conformance binary 纳入归档、SBOM 和 SHA256 |
| FR-3.4 版本/diff/回滚 | 达成 | SQLite 版本索引 + `versions/%06d` 不可变 source/artifact；回滚创建新版本而不改历史 | `internal/store/store_test.go`、`internal/conf/rollback_test.go`、`internal/api/config_handlers_test.go` 覆盖分页、双 diff、parent/rollbackOf 和异步状态 | `e2e/s10-local/run.sh` 与 `e2e/static-managed/run.sh` 验证历史选择、五版线性 parent 链和真实回滚后流量 | `docs/operations.md`、`docs/backup-restore.md` 提供 last-good 与恢复路径；S12 已补 v1/v2 migration 和三部署升级/回滚 fixture |
| FR-3.5 可选进程托管 | 达成 | `internal/proc` 实现发现、启动、接管、hot restart、崩溃退避；`proc.enabled=false` 保持仅下发 | `internal/proc/*_test.go`、`internal/core/app_test.go` 验证两模式装配与退出 | `e2e/topology-matrix/run.sh` 覆盖 T1/T2 × xDS/static；`e2e/static-managed/run.sh` 验证管理面重启接管同一 Envoy PID | systemd、separated/all-in-one Docker 交付物分别覆盖托管与仅下发拓扑 |
| FR-4.2 YAML/表单双向编辑 | 达成 | `web/src/pages/configuration-page.tsx` 的 Objects/YAML 双视图；`web/src/features/config` 由发布 schema 驱动表单并保留未知 JSON 值 | Vitest 覆盖 variant、数组、RawJSON validity、Kubernetes snapshot；OpenAPI/TS generate clean-diff | `e2e/s10-local` desktop/mobile 验证 Policy create→YAML→form→delete 与 Upstream 修改真实 API round-trip | 嵌入式 SPA 随 binary/image/archive 交付；schema 提示来自同一发布协议 schema |
| FR-4.4 统计视图 | 达成 | M-STATE 白名单采集 Envoy stats，按 route/cluster 保留有界 ring；API 提供 overview/series；Traffic UI 展示 rate、成功率、延迟、连接与健康/熔断 | `internal/state/client_test.go`、`internal/state/series_test.go`、`internal/api/state_handlers_test.go` 和 `stats-page` Web tests | `e2e/stats/run.sh` 验证两个 route/cluster 原始计数与 query-layer rate 独立；`e2e/static-managed` 验证嵌入控制台 | `docs/operations.md` 说明 Envoy admin 与 stale/reset 诊断边界 |
| FR-4.5 发布流 | 达成 | preview token 绑定 draft hash；双视角 diff、全链校验、发布状态机、ACK/config-version 正面确认 | `internal/conf/publish_test.go`、`internal/conf/draft_test.go`、`internal/api/config_handlers_test.go` 覆盖并发过期、确认、超时复检与 supersede | `e2e/s10-local` 和 `e2e/static-managed` 验证 preview→publish→EFFECTIVE；双 kind 验证完整 required xDS ACK 集 | 运维文档区分受理、确认、last-good 和恢复语义 |
| FR-5.3 Kubernetes/Helm、无 CRD | 达成 | `packaging/helm/esgw` 和 deterministic raw manifests；Deployment/PVC/Service/RBAC/NetworkPolicy/PDB 均为原生资源 | `make kubernetes-test` 执行 lint、values schema 负例、policycheck、kubeconform、Envoy validate 和 raw clean-diff | `e2e/kind/run.sh` 在 Kubernetes 1.33.12/1.34.8 完成 Helm install、rollout、代理、metrics 与 PVC Pod 重建 | `docs/kubernetes.md`、Chart README 提供 emptyDir/PVC、Secret、RBAC scope 与生产边界 |
| FR-5.5 管理面可观测 | 达成 | `/healthz`、`/readyz`；结构化日志；私有 Prometheus registry 暴露 build/process/Go/API/publish/admin/discovery 指标 | `internal/api/server_test.go`、`internal/metrics/metrics_test.go` 验证 exposition、HELP/TYPE、更新值、并发、敏感 label 拒绝和 default registry 零污染 | 双 kind runner 采集真实 management metrics；四拓扑与容器 smoke 使用 health/readiness | systemd、Docker、Helm 均配置对应 probe/日志入口；metrics label 集合固定有界 |
| FR-6.1 自动检测 Kubernetes | 达成 | `internal/disco` 只以 ServiceAccount token/CA 和 Kubernetes service 环境信号启用 in-cluster client；auto/on/off 三态 | `internal/config/config_test.go`、`internal/disco/service_test.go` 覆盖非 k8s disabled、权限失败 degraded、恢复和显式模式 | 双 kind runner 在真实 Pod 内断言 environment=active；非 k8s 全仓和本地 e2e 保持零行为 | Helm 配置 cluster/namespace/off 三种最小 RBAC，off 关闭 token automount |
| FR-6.2 Namespace/Service/Endpoint 候选 | 达成 | client-go Service/EndpointSlice informer cache；平台中立 Query/Service/EndpointSnapshot；OpenAPI 列表/详情；UI 只保存静态 endpoint 快照；32 namespace、5000 Service、10000 EndpointSlice、100000 endpoint address 硬上限 | fake client 覆盖 named port、targetPort、ready/unknown、dual-stack、headless、去重、watch update、初始 LIST/增量 watch 超限和缓存对象瘦身；API/UI tests 覆盖错误态与静态化 | 双 kind runner 使用真实 controller EndpointSlice，验证 namespace、候选、详情、targetPort=8080 和 embedded console 保存 | Helm RBAC 仅对 Service/EndpointSlice 使用 get/list/watch；values schema 限制 namespace 数；文档明确不冒充 FR-6.3 动态 EDS |

## 3. 非功能需求

| ID | 结论 | 直接证据 | 缺口或边界 |
|---|---|---|---|
| NFR-1 易上手 | 达成 | `make quickstart-test` 使用 fresh Go cache、no-cache 应用 OCI 层、fresh volume，从开始构建计时到 ready 与真实代理响应；当前树 82 秒，通过 600 秒硬门禁 | 固定 Envoy/backend 基础镜像作为已下载安装介质，不把 registry 网络下载计入产品安装时间；人工可用性仍只作补充 |
| NFR-2 轻量 | 达成 | `scripts/measure-resources.sh` 在 Argon2 回收后读取 `/proc/<pid>/status` 并硬门禁常驻 RSS <150MiB；S12 当前树 steady 47756 KiB、Argon2 启动峰值 176448 KiB、binary 71471266 bytes；最大 5000×2160 series heap 实测 93447704 bytes | Go 全仓最终 24.96s、maximum RSS 946788KiB、无 swap；最终 archive/OCI 尺寸已记录在 T4，不用测试进程峰值替代产品 RSS |
| NFR-3 可靠 | 达成 | strict load/link/build/Envoy validate、preview token 和原子发布单测；四拓扑管理面退出连续流量；static/xDS last-good 与双 kind PVC 恢复 | 真实 v1/v2 SQLite 事务迁移、失败原子性，以及 systemd/Docker/Kubernetes binary/image+数据快照回滚均已通过 |
| NFR-4 性能 | 达成 | 架构上管理面仅经 admin/xDS 控制链与 Envoy 通信，不代理请求；四拓扑和 P1 traffic 的客户端始终直连 Envoy listener | 当前不声称“零开销”或具体数据面吞吐数字；性能等同受支持 Envoy 配置能力，不是自研数据路径 benchmark |
| NFR-5 安全 | **未达成** | 控制台 Argon2id/会话/CSRF/限流已实现；管理私钥 API 永不返回 key，目录 0700/key 0600；协议允许运维方以 `certFile/keyFile` 挂载外部材料；非 loopback ADS 被硬拒绝 | xDS server/bootstrap 没有 mTLS 能力；托管私钥仍明文落盘且没有 KMS/静态加密；文件路径不是具备生命周期/轮换契约的 external-secret integration。S12 必须作为 1.0 requirement deviation/known limitation 明示，不能写“达成”；完整能力随 FR-3.6/secret-provider 专项实现 |
| NFR-6 Envoy 兼容 | 达成 | `internal/version.EnvoyMatrixVersions` 单一事实来源固定 1.37.5/1.38.3/1.39.0；三版本 × golden validate，P1 combined static/ADS、策略/mTLS/熔断真实 runner | 1.0 release manifest 必须记录精确版本而非只写 1.37–1.39；升级策略需说明新增/移除 minor 的矩阵门禁 |
| NFR-7 可移植 | 达成 | `scripts/portability-test.sh` 交叉构建 linux/darwin × amd64/arm64；release 生成 Linux amd64/arm64 静态归档和 esgw/all-in-one 双架构 OCI | macOS 定位为开发用途，不承诺 systemd/容器交付；四个 OCI archive 已由离线 verifier 检查平台、ELF 与 filesystem metadata |

## 4. 兼容面审计

| 兼容面 | 当前结论 | 已有守护 | S12 缺口 |
|---|---|---|---|
| 配置协议 | 1.0 继续读写 `esgw/v1alpha1`；产品版本与配置 API 版本解耦 | strict envelope/schema、examples/conformance、schema clean-diff；协议规范禁止静默忽略字段 | 发布说明必须披露 alpha；未来升版必须有旧 reader、确定性 converter、双 schema 和 migration fixture |
| OpenAPI | 现有 `/api/v1` path、operation、状态码和字段是候选首发契约 | spec-first 生成、operation 完整性测试、Go/Web generated clean-diff | 项目尚未发布，不建立虚构历史 baseline；实际 `1.0.0` 发布后再以 artifact/tag 建立后续 `1.x` 门禁 |
| SQLite | 当前 schema 标记到 version 3 | reopen/idempotence 和坏表失败测试 | 迁移语句不是逐版本事务；没有真实 v1/v2 fixture、未来版本拒绝和失败原子性证据；列重复通过错误字符串推断。列为 T2 blocker |
| 数据目录 | `config.d`/`native.yaml`、`versions`、`certs`、SQLite、`envoy`/`run` 和 `${dataDir}/tmp` 边界冻结 | 配置域测试、备份恢复文档、PVC 重建运行时、临时目录修复 | T2 建立旧布局 fixture，验证升级不覆盖草稿、版本、账户、证书和 last-good |
| CLI/env/esgw.yaml | 已文档化命令、flag、`ESGW_INITIAL_ADMIN_PASSWORD` 和 strict process config 构成候选首发面 | CLI usage tests、config strict decode、`serve -f` 单一真源断言 | 实际 `1.0.0` 发布后再记录历史快照，后续删除或改义需版本评审 |
| Helm values | values schema 严格拒绝未知字段/类型；PVC 单 writer 与 Secret 注入语义明确 | lint/schema 负例、五类 render、policycheck、双 kind runtime | 当前只验证 schema/default/render 内部一致；首发后再建立历史 values baseline |
| 编译产物 | 明确不是持久兼容 API，可由 source 重建 | source snapshot + deterministic compile + artifacts hash | 升级 fixture 必须以 source/DB/证书为真源，不能把旧 Envoy artifact 可复用当作通过 |

## 5. 阻断项排序

| 级别 | 缺口 | 归属 | 关闭证据 |
|---|---|---|---|
| Blocker | 真实 v1/v2 SQLite 升级、逐版本事务、未来版本拒绝、失败不留半迁移状态尚未证明 | T2 | 历史 schema fixture + migration/data-preservation/failure-atomicity tests |
| Blocker | systemd、Docker volume、Kubernetes PVC 没有统一的升级失败/二进制或镜像回滚 fixture | T2 | 三部署路径都验证 source/DB/certs/history 和 last-good 不变量 |
| Blocker | CI/发行没有 linux/amd64 + linux/arm64 两类 OCI image 的显式 build/load/smoke artifact | T4 | 双 image × 双 arch OCI archive、inspect、load/smoke 与 manifest digest |
| High | NFR-5 与当前 loopback-only xDS、明文托管 key 存在明确 requirement deviation | T3/T6 | security matrix、威胁模型、1.0 known limitations；不得伪记达成 |
| 已关闭 | 首发前曾错误规划 OpenAPI、CLI/env 与 Helm values compatibility baseline | T4 | 删除自比较 checker；保留生成 clean-diff、schema、CLI/config 与 manifest 一致性，正式 `1.0.0` 后再建基线 |
| 已关闭 | 安全/资源容量原先分散且 discovery/auth key、series 查询和坏 YAML 解码存在无界路径 | T3 | bounded constants/tests、同步关机、race/fuzz、空载 RSS、quickstart 与临时文件审计 |
| Medium | 最终矩阵需要重跑而非只聚合旧结果 | T5 | 三 Envoy minor、四拓扑、Web、双 kind 和非 k8s 的当前树运行记录 |

## 6. 当前总判定

13 条 P1 功能需求均已有与声称范围匹配的实现和真实运行证据。NFR-1/2/3/4/6/7 已完成最终当前树复测；NFR-5 明确未达成原始文字要求，并已在用户安全/发行文档披露。S12 工程与证据收口完成，但这不等于 NFR-5 达成、正式 `1.0.0` 已发布或首发前存在历史向后兼容证明。

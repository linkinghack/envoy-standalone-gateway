# Sprint 260729 任务拆分与进展追踪

| ID | 任务 | 状态 | 验收 |
|---|---|---|---|
| T1 | Discovery 配置、状态与平台中立领域契约 | 已完成 | config/domain unit + 非 k8s 零行为 |
| T2 | client-go Service/EndpointSlice 缓存与探测 | 已完成 | fake client/informer + race |
| T3 | Discovery API 与 OpenAPI 契约 | 已完成 | contract/generation/API integration |
| T4 | Upstream Kubernetes 静态快照 UI | 已完成 | unit + desktop/mobile Playwright |
| T5 | 管理面 Prometheus metrics | 已完成 | gather/parse + bounded labels |
| T6 | T3a raw manifests 与 Helm chart | 已完成 | lint/template/schema/RBAC/security |
| T7 | kind 双版本 e2e、全门禁与 S11 收口 | 已完成 | A1–A8 + clean diff |

## 冲刺日志

| 日期 | 事项 |
|---|---|
| 2026-07-24 | 插入 T0 处理 `go test` OOM：定位到 `protocol.loadFile` 在 YAML 语法错误后 `continue`，而 `yaml.v3` decoder 不推进输入，导致同一错误被无限追加。改为记录一次后 `break`，新增坏 YAML 返回且继续加载其他文件的回归测试；底层、原 API 触发入口和受限全仓测试均通过，并扫描确认其他生产解码循环无同类路径。详见 `tasks/T0-go-test-oom.md`。 |
| 2026-07-24 | S10 A1–A8 关闭后启动 S11；审计确认 M-DISCO 仅有冻结设计和编译边界，无实现/API/UI/Helm，且 `/metrics` 仍为占位。冻结 P1 不降级边界：FR-6.2 交付候选与用户触发的静态 endpoint 快照，FR-6.3 动态 `kubernetesService`/EDS 保持 P2。 |
| 2026-07-24 | T1 完成：`esgw.yaml` 增加严格的 disco auto/on/off、namespace 与同步周期配置；建立不依赖 client-go 的 Query/Status/Service/EndpointSnapshot 值对象、typed errors、disabled 行为及稳定排序。512MiB 定向测试通过，compile/conf/deliver 依赖树确认无 `k8s.io/*`。T2 开始。 |
| 2026-07-24 | T2 完成：锁定 client-go v0.34.1；实现 in-cluster 信号/token/client、Service/EndpointSlice 最小权限自检、全集群/per-namespace informer、active/degraded/stale/recovery 与查询缓存。fake client 覆盖 named/unnamed port、端口失配不回退、ready/unknown、去重、dual-stack、headless、namespace 作用域和 watch update；普通/race/vet 受限门禁通过，k8s 类型仍未进入 compile/conf/deliver。T3 开始。 |
| 2026-07-24 | T3 完成：OpenAPI 增加 environment、Service 列表/详情和稳定 discovery schemas/errors；M-API 显式区分 disabled 409、degraded 503、not found 404，M-CORE 组装并启动唯一 discovery service。Go/Web 生成稳定，contract/API/core/disco/config 聚焦测试与 vet 通过；系统设计同步为显式状态契约。T4 开始。 |
| 2026-07-24 | T4 完成：按 `$impeccable` Operate 模式在 Upstream 表单增加按需展开的 Kubernetes Service 快照助手；active 可按 namespace/search/port 预览 ready endpoints，degraded 可解释并重试，disabled 零 UI 负担。应用动作只写静态 `endpoints` 并清除 dns/kubernetesService，明确不跟踪未来变化。Web typecheck、15 Vitest、production build、Impeccable detector `[]` 与 browser matrix 11 passed/1 expected skip，新增旅程 desktop/mobile 均通过。T5 开始。 |
| 2026-07-24 | T5 完成：M-CORE 组装私有 Prometheus registry，交付 build/process/Go、OpenAPI operation HTTP、publish 终态/确认、Envoy admin 与 discovery 三态/cache/sync 指标；领域包仅声明窄 recorder interface，Prometheus import 仅存在于 `internal/metrics`。exposition parse、HELP/TYPE、更新值、敏感 label 拒绝、并发、registry 隔离/default 零污染、真实 `/metrics` 均有测试；相关 race/vet 与全仓受限测试通过，峰值 998588 KiB、无 swap/OOM。T6 开始。 |
| 2026-07-24 | T6 完成：交付无 CRD 的 T3a Helm/chart 与 deterministic raw manifest；双容器 ADS/admin 均限 Pod loopback，management/gateway Service 分离，初始化不覆盖持久化草稿，PVC 单副本用 Recreate 防双 writer。cluster/namespace/off 三种 RBAC 仅 Service/EndpointSlice get/list/watch；non-root/seccomp/只读根/drop ALL/resources/probes/PDB/NetworkPolicy/Secret 均有结构化策略断言。固定 Helm/kubeconform/Envoy 门禁覆盖 5 类 render、6 类负例、strict schema、官方 Envoy validate 与 raw clean-diff，文档测试通过。T7 开始。 |
| 2026-07-24 | T7 完成：新增 checksum-pinned kind/Helm 双版本 fixture 与 CI matrix；Kubernetes 1.33.12、1.34.8 均通过真实 Helm install、controller EndpointSlice、active discovery、embedded console 静态快照、xDS publish、proxy、management metrics 与 PVC Pod 重建恢复。实测修复全集群 namespace 候选、Envoy 1.39 HTTP/1.1 探针、read-only root 临时目录，以及“资源体未变时 config dump 保留旧 version_info”造成的发布 TIMEOUT；xDS 正面确认改为当前快照全部非空类型 ACK 聚合，单测与双版本运行时均证明 CONFIRMING→EFFECTIVE。受限全仓 Go、Kubernetes packaging、docs、Web unit/build/browser 与 clean diff 全通过，S11 关闭。详见 `tasks/T7-kind-close.md`。 |

## 验收核验

| ID | 状态 | 证据 |
|---|---|---|
| A1 环境探测/非 k8s | 已核验 | auto/on/off、权限 fail-fast/degraded、非 k8s disabled 与受限全仓回归 |
| A2 Service/EndpointSlice | 已核验 | fake informer 覆盖端口/ready/dual-stack/headless；双 kind 真实 controller EndpointSlice 与 targetPort=8080 |
| A3 Discovery API | 已核验 | OpenAPI/生成/contract，双 kind active environment、namespace、候选与详情 |
| A4 Upstream 快照 UI | 已核验 | desktop/mobile fixture + 双 kind embedded console，保存后仅含平台中立静态 endpoints |
| A5 管理面 metrics | 已核验 | 私有 registry、Prometheus exposition、终态/状态 recorder、严格有界 labels、并发/隔离/default 零污染 |
| A6 Helm/manifests | 已核验 | 双容器、无 CRD、最小 RBAC、values/schema、security/probes/resources、PVC/PDB/NetworkPolicy、raw deterministic render |
| A7 kind 真实链路 | 已核验 | Kubernetes 1.33.12/1.34.8：Helm/PVC、发现、UI、全类型 xDS ACK、EFFECTIVE、代理、metrics、Pod 重建恢复 |
| A8 全量门禁 | 已核验 | `GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./...`、kubernetes-test、docs-test、Web generate/typecheck/15 unit/build/11 browser、双 kind、diff check |

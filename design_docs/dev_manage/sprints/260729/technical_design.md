# Sprint 260729 技术设计

## 1. 范围分层与不变量

S11 只关闭 FR-6.1/FR-6.2。协议中的 `Upstream.spec.kubernetesService` 与编译层 `EndpointSource` 是 FR-6.3/P2 的动态跟踪入口，本 Sprint不注入实现、不生成 EDS、不把它暴露为可保存的 P1 UI 路径。P1 用户选择 Service 后，M-DISCO 返回当前 ready endpoints，Configuration 将它们写入现有 `endpoints` 列表；保存后的文件脱离 Kubernetes 仍可编译，语义是明确的一次性静态快照。

`internal/disco` 是 client-go 唯一允许出现的位置。`internal/protocol`、`internal/compile`、`internal/conf`、`internal/deliver` 不导入 Kubernetes 类型；M-API 与 M-CORE 只依赖 M-DISCO 自己的值对象和接口。CI 用 import 扫描守住边界。

## 2. 配置与状态机

`esgw.yaml` 增加：

```yaml
disco:
  enabled: auto       # auto | on | off
  namespaces: []      # 空为全集群；非空逐 namespace watch
  resyncInterval: 10m
  cacheSyncTimeout: 30s
```

namespace 必须符合 DNS label，去重后字典序保存；interval 必须为正。`off` 不读取环境、不构造 client；`auto` 缺 in-cluster 信号时进入 `disabled`，不记 WARN；检测到 Pod 信号但 API/RBAC 失败时进入 `degraded` 并记录一次结构化 WARN；`on` 的任何探测、权限或 cache sync 失败都使启动失败。

对外状态固定为 `disabled|degraded|active`，附 `kubernetes`、`reasonCode`、人类可读 `message`、作用域和 `observedAt`。`reasonCode` 是稳定机器契约，message 不用于程序分支。缓存同步前为 degraded；运行期 watch 短暂重连保留 informer last-known cache，但 API 显示 stale/degraded，不伪装 active。

## 3. Discovery 缓存

client-go 使用 SharedIndexInformer，仅 watch core/v1 Service 与 discovery.k8s.io/v1 EndpointSlice。全集群使用一个 factory；namespace 白名单使用 per-namespace factory，避免拿到越权数据。权限自检直接对两类资源做 `limit=1` list，不申请 SelfSubjectAccessReview。

M-DISCO 导出平台中立值对象：

```go
type Query interface {
    Status() Status
    ListNamespaces() []string
    SearchServices(namespace, keyword string, limit int) []ServiceCandidate
    GetService(namespace, name string) (ServiceDetail, error)
    SnapshotEndpoints(ServiceRef) ([]protocol.Endpoint, error)
}
```

候选、端口、地址均稳定排序。Service 端口按 `port` 匹配；命名端口在 EndpointSlice 按 name 匹配，无名端口要求唯一；Slice 无端口时依次回退数字 `targetPort`、Service port。只展开 `conditions.ready == true` 的 endpoint；`ready=nil` 按 Kubernetes “unknown” 处理为不可用，避免向未确认后端发流。每个地址独立生成权重 1 的协议 Endpoint，去重后稳定排序；支持 IPv4/IPv6、headless 和零 ready endpoints。

搜索在已索引的 Service 缓存上完成，namespace 可空，keyword 匹配 `namespace/name` 与 name，limit 默认 50、最大 200。API 请求不触发 Kubernetes API 调用，避免浏览器搜索放大 apiserver 压力。

## 4. API 与 UI

OpenAPI 新增：

- `GET /api/v1/disco/environment`：所有环境均返回 200 和显式状态；
- `GET /api/v1/disco/k8s/services?namespace=&q=&limit=`：仅 active 返回候选；disabled 返回 409 `DISCOVERY_DISABLED`，degraded 返回 503 `DISCOVERY_DEGRADED`；
- `GET /api/v1/disco/k8s/services/{namespace}/{name}`：返回 ports、ready endpoint 数和按端口组织的快照地址。

不使用旧设计中的“非 k8s 返回 404”，因为 404 无法区分未启用与 Service 不存在；本 Sprint将系统设计更新为显式状态契约。

Upstream 表单保留三种协议真源编辑能力。在 endpoint source 区域增加“Kubernetes 快照”辅助动作：先读 environment，active 时打开 Service/port 搜索；确认后用详情响应生成 `spec.endpoints` 并清空 `dns`/`kubernetesService`。UI 明示“这是当前端点快照，不会自动跟踪变化”，显示来源、ready 数和快照时间，但这些辅助元数据不写入协议文件。disabled 不显示入口，degraded 显示不可用原因和重试，不阻塞普通表单。

## 5. 管理面指标

采用 Prometheus client_golang 注册表，不使用全局默认注册表，避免依赖包隐式注册与测试污染。M-CORE 持有唯一 Registry，API middleware、Publisher、M-STATE 与 M-DISCO 通过窄接口记录。

首批稳定指标：

- `esgw_build_info{version}` gauge；
- `esgw_process_start_time_seconds`、Go/process collector；
- `esgw_http_requests_total{operation,method,status_class}` 与 `esgw_http_request_duration_seconds{operation,method}`；
- `esgw_publish_runs_total{mode,state}`、`esgw_publish_confirm_duration_seconds{mode}`；
- `esgw_envoy_admin_requests_total{endpoint,result}`、`esgw_envoy_admin_request_duration_seconds{endpoint}`；
- `esgw_discovery_status{state}`、`esgw_discovery_cached_services`、`esgw_discovery_cached_ready_endpoints`、`esgw_discovery_sync_total{result}`。

label 只用封闭枚举或 OpenAPI operation ID。禁止原始 URL、配置对象名、namespace/Service、用户名、错误文本、request ID。`/metrics` 保持匿名，部署层默认只在 Pod 内/受 NetworkPolicy 保护；Envoy 原始 metrics 仍走鉴权端点，二者不混合。

## 6. T3a Helm 与 manifests

默认 Pod 双容器：esgw 使用 xDS，Envoy 以 localhost ADS 连接；admin 只绑定 `127.0.0.1:9901`。ConfigMap 提供 `esgw.yaml`、Envoy bootstrap 与初始抽象协议文件；持久化数据目录可选 PVC，默认 emptyDir 用于 smoke，生产 values 明确要求 PVC。Service 分离 management 与 gateway ports；metrics 端口复用 management HTTP，但 NetworkPolicy 只允许显式 namespace/Pod selector 抓取。

chart 只生成原生 Deployment、ServiceAccount、RBAC、ConfigMap、Service、可选 PVC/PDB/NetworkPolicy，不含 CRD。全集群发现渲染 ClusterRole/Binding；namespace 白名单为每个目标 namespace 渲染 Role/Binding。权限严格为 Service 与 EndpointSlice 的 `get/list/watch`。容器固定 non-root、drop capabilities、seccomp RuntimeDefault、readOnlyRootFilesystem；写路径只挂 data/run tmpfs/volume。两个容器均声明 requests/limits 与探针。

## 7. 验证策略

- config/domain：strict decode、默认值、枚举/namespace/interval、状态与稳定排序；
- fake client：权限、Service/EndpointSlice 映射、端口、ready、dual-stack/headless、namespace、watch update；
- API/OpenAPI：状态码、分页上限、稳定响应、生成 clean diff；
- Web：Service 搜索、端口选择、静态快照、警示文案、disabled/degraded 和 mobile；
- metrics：Prometheus gather/parse、指标更新、label cardinality 与并发；
- packaging：helm lint/template、values schema、RBAC/安全上下文断言、kubeconform；
- real kind：两个受支持 minor，Helm 安装、active discovery、候选详情、快照发布、真实 Envoy 代理、Pod rollout 后恢复；
- non-k8s：`auto` disabled、无 Kubernetes API 请求、既有 bounded Go/Web/Envoy 门禁不回归。

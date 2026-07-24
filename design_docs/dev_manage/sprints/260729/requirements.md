# Sprint 260729 需求：Kubernetes 与可观测交付

## 目标

关闭 FR-5.3、FR-5.5、FR-6.1、FR-6.2：在不引入 CRD、不破坏裸机/容器路径、也不提前承诺 P2 动态 EDS 的前提下，交付可自动探测的 in-cluster Service/EndpointSlice 候选、Upstream 静态端点快照工作流、真实管理面 Prometheus metrics，以及可重复安装的 T3a Kubernetes manifests/Helm chart。

## 开工审计

- 协议已有 `kubernetesService` 形态和编译层 `EndpointSource` 边界，但该能力属于 FR-6.3/P2；仓库没有 `internal/disco`、client-go、环境 API 或候选 UI，不能把未实现的动态引用包装成 P1 已完成。
- `/healthz`、`/readyz` 和结构化日志已存在；`/metrics` 仍只输出占位文本，没有注册表、进程/HTTP/发布/采集指标，FR-5.5 未完成。
- Docker/systemd 交付已完成，但没有 Kubernetes manifests、Helm chart、最小 RBAC、chart lint/template 或 kind 运行证据，FR-5.3 未完成。
- M-DISCO 详细设计已经冻结可选模块边界、Service/EndpointSlice、状态机和 T3a 拓扑；其中动态 EDS、Service 删除后的运行期跟踪仍是 P2，本 Sprint 只实现 P1 候选与一次性快照。

## 范围

- `disco.enabled=auto|on|off`、namespace 作用域、探测/权限/缓存状态与非 k8s 零行为；
- client-go Service + EndpointSlice informer、本地只读索引、ready endpoint/端口解析、关键字候选和详情/快照查询；
- OpenAPI 环境、Service 列表/详情 API，明确 disabled/degraded/active 和错误语义；
- Configuration 的 Upstream 表单内 Kubernetes 候选工作流，将当前 ready endpoints 写为协议 `endpoints` 静态快照，不写 `kubernetesService`；
- 管理面 Prometheus exposition：进程、HTTP、发布、Envoy 采集与 discovery 指标，受控 label、无敏感信息；
- T3a 双容器 Deployment、ServiceAccount、最小 RBAC、ConfigMap、Service、PDB、NetworkPolicy 和 Helm chart；
- Helm lint/template、RBAC 静态审计、kind 两个 Kubernetes minor 的安装/探测/候选/代理 smoke，以及裸机回归。

## 非范围

- FR-6.3 动态 Service 引用与 EDS 跟踪、`EndpointSource` 注入、运行期端点变更自动推送（P2）；
- 多 Envoy 节点 T3b、跨 Pod xDS/admin、xDS mTLS（P2）；
- CRD、Ingress/Gateway API controller、Pod/Node/Secret watch；
- 集群外 kubeconfig、多集群、拓扑感知路由、长期指标存储与内置 Prometheus；
- 自动修改现有 Upstream：快照写入必须由用户明确选择并保存。

## 验收标准

1. `auto` 在非 k8s 环境安静 disabled，`off` 不访问 API，`on` 缺环境/token/权限时 fail-fast；disabled 时既有 compile/API/Envoy 行为不变；
2. Service 与 EndpointSlice 缓存只申请 `get/list/watch`，支持 namespace 限定、named/unnamed port、dual-stack、headless、ready 过滤和稳定排序；
3. 环境/候选/详情 API 契约稳定，disabled/degraded 不伪装空数据；控制台可搜索 Service/端口并把当前 ready endpoints 无损写入 Upstream `endpoints`；
4. `/metrics` 输出有效 Prometheus 文本，核心指标有 HELP/TYPE，label 集合有界且不包含用户名、路径参数、Service 名、错误文本或配置内容；
5. raw manifests 与 Helm 默认生成 T3a 双容器且无 CRD，Envoy admin 仅 Pod loopback，RBAC 最小，探针、资源约束、只读根文件系统/权限与 PDB/NetworkPolicy 合理；
6. `helm lint/template`、schema、Go/Web、OpenAPI、非 k8s 回归及 kind 双版本真实安装/Service 候选/代理流量全部通过并可由 CI 重放。

# Sprint 260802：图形化网关配置编辑与真实生效流量拓扑

> 编号说明：本冲刺实际开工日为 2026-07-30，但 `260730`、`260731` 与
> `260801` 已被历史 Sprint 编号占用；延续现有“编号冲突时顺延”的约定，
> 取下一个可用编号 `260802`。

## 背景

现有控制台提供对象表单与 YAML 双向编辑，并分别以列表展示 Envoy 的
Listener、Route、Cluster、Endpoint 和统计数据。它们可以完成配置与排障，
但用户仍需在脑中拼接“入口如何经过匹配规则流向后端”的完整路径。

本冲刺将 S13 预留的 `/topology` 一级入口正式落地，并把现有配置页扩展为
Graph 编辑视图。

## 目标

1. 以网络流量从入口到上游的方向，将 Listener、Route/rule、Upstream 与
   Policy 等抽象协议对象投影成可拖拽、可连线、可检查属性的配置图。
2. 保留现有配置协议、文件真源、版本、校验、预览、发布与回滚语义；Graph
   只是同一草稿的第三种编辑投影。
3. 从 Envoy admin 的真实 `config_dump`、clusters 与 server state 构建只读
   的生效流量拓扑，而不是用草稿或编译结果冒充运行状态。
4. 复用当前 M-STATE 指标序列，在拓扑节点上预留并首批叠加 QPS、连接数、
   2xx/5xx、P99 与 Endpoint 健康；未来可替换为流式更新而不改图模型。

## 用户与核心任务

- 主要用户：在变更窗口中配置、发布和排障的运维工程师/SRE。
- 配置图的核心任务：看清并修改“Listener → Route/rule → Upstream”的引用
  与转发关系，然后安全保存、校验和发布。
- 运行图的核心任务：确认 Envoy 此刻真正接收了哪些入口、实际匹配到哪些
  Route Action、流向哪些 Cluster/Endpoint，以及状态数据是否新鲜。

## 范围

### 做

- 配置页新增 `Graph` 视图，现有 `Objects` 与 `YAML source` 保留。
- 节点创建、选择、拖动、连线/断线、删除、重命名引用更新、undo/redo、
  自动布局、保存、校验与发布。
- 通用、乐观并发保护的配置对象批量事务 API。
- `/api/v1/status/topology` 真实生效拓扑 API。
- `/topology` 只读运行拓扑页面；集群 Endpoint 按需展开。
- 已有 route/cluster/listener 指标按稳定 metric ref 叠加。
- 键盘等价操作、屏幕阅读器语义、reduced motion、桌面与窄屏降级。
- 单元、契约、组件、Playwright、真实 Envoy e2e 与规模基准。

### 不做

- 不修改网关配置协议、`apiVersion` 或协议 JSON Schema。
- 不把 Graph 坐标写进配置文件或发布版本。
- 不将原生 Envoy filter 的所有字段反向翻译为抽象协议。
- 不实现多人实时协同编辑、CRDT 或服务端共享画布布局。
- 不实现多 Envoy 节点拓扑聚合（仍遵循 v1 单 NodeID 状态模型）。
- 不以动画粒子模拟“实时请求”；没有数据的边不显示虚构流量。

## 关键产品约束

1. 编辑态与运行态使用不同页面、不同标题与不同状态标识。
2. 拖动节点只改变布局，不改变配置语义；只有连线、断线、字段修改、创建、
   删除和重命名会产生配置 mutation。
3. 所有 pointer-only 交互必须在检查器中提供键盘等价操作。
4. 状态过期时必须保留最后快照并明确标记 stale，不得继续表现为 live。
5. 不支持安全结构化编辑的字段必须保留，绝不能被 Graph 保存吞掉。
6. Route 相关流量边必须显示筛选条件摘要：hostname/SNI、rule 顺序、URL
   path、HTTP method；header/query/regex 条件可聚焦展开，不得只藏在节点
   表单中。
7. Policy、Route、Upstream、Certificate 等共享实体遵循 canonical entity /
   attachment / materialized instance 三层身份，禁止用多个可编辑副本表达
   同一个配置对象。

## 验收标准

- **A1 协议不变**：`internal/protocol`、协议 schema 和现有 YAML fixture 无
  Graph 专用字段；现有配置无需迁移，Graph/Objects/YAML 可互相切换。
- **A2 配置闭环**：可以在 Graph 中创建 Listener、Route、Upstream，连成
  可用 HTTP 与 L4 流量路径，编辑 Policy 挂接，保存后通过现有 validate、
  preview、publish 并由真实 Envoy 确认生效。
- **A3 无损与并发**：未修改对象及未知字段保持不变；批量保存全有或全无；
  过期 `resourceVersion` 返回 409，UI 不静默覆盖外部修改。
- **A4 真实拓扑**：运行图中的 Listener、VHost/route action、Cluster、
  Endpoint 及边均可回溯到同一次 Envoy admin 快照；原生未归属资源也显示。
- **A5 动静/L4 矩阵**：xDS/static 下 HTTP/HTTPS 与 TCP/TLS/UDP 的关键
  拓扑 fixture 均通过；redirect/direct response 显示为终止节点。
- **A6 指标插槽**：route/cluster/listener 节点可显示已有 QPS、连接、
  2xx/5xx、P99 和健康数据；无可归属指标时显示 `—`，不估算、不伪造。
- **A7 可用性**：键盘可选择节点、移动节点、创建/删除关系并打开检查器；
  Route 边标签可聚焦并读出完整 match；状态不只靠颜色；reduced motion
  生效；窄屏提供列表/检查器降级。
- **A8 规模与质量**：默认折叠 Endpoint 时，20 Listener、100 Upstream、
  200 rule 的设计上界可交互；图功能懒加载且指标刷新不触发布局重算；Go、
  Web、OpenAPI、e2e 与嵌入产物门禁全绿。

## 当前状态

已于 2026-07-31 完成。T1~T7 与 A1~A8 均通过；配置协议保持
`esgw/v1alpha1` 不变，Graph、Objects、YAML 共享同一配置真源，运行拓扑以
真实 Envoy admin 证据为准。详细验证记录见
[`plan_todos_trace.md`](plan_todos_trace.md)。

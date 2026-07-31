# Sprint 260802 技术设计：Graph 配置编辑与真实生效流量拓扑

## 0. 结论与设计评估

用户提出的方向可行，并且与本项目“让 Envoy 易用但不隐藏能力”“展示真实
生效状态而不只展示期望配置”的产品原则一致。现有协议天然是一个有向关系
模型：

```text
Gateway defaults/policies
            ├─────────────── control attachment ─────────────┐
traffic → Listener → Route → ordered rule/action → Upstream → Endpoint
                         ├──────────────────────→ Redirect
                         └──────────────────────→ Direct response
```

但需要四项约束，否则实现会失控：

1. **Graph 不能成为第二套配置协议。** 配置真源仍是现有对象与 YAML。
2. **不是每个字段都应成为节点。** 节点/边表达拓扑关系，标量字段在检查器
   中编辑，所有字段仍可访问。
3. **编辑图与真实状态图必须分开。** 前者允许脏数据和未保存操作，后者只读
   且必须来自 Envoy admin。
4. **“流量动画”必须有真实指标才出现。** 首版用现有 10s 指标快照叠加
   数值与线宽，不用装饰性粒子暗示并不存在的实时请求。

### 0.1 协议结论

**无需修改网关配置协议。** Graph 的所有编辑语义都能映射到现有字段：

- Listener → Route：`Route.spec.listeners[]`
- Rule → Upstream：`Rule.backends[]`
- L4 Route → Upstream：`Route.spec.forward.upstream`
- Policy → Gateway/Listener/Route/rule：对应层级的 `policies[]`
- 分流权重：`BackendRef.weight`

本冲刺会增加通用批量配置管理 API 与只读状态拓扑 API；它们不是配置协议
变更。持久架构决策见
[260730-1-graph-projection-topology-architecture.md](../../dev_design/260730-1-graph-projection-topology-architecture.md)。

## 1. 现状与缺口

### 1.1 可复用能力

- `/config/objects` 已返回六类配置对象和 `resourceVersion`。
- `/config/schemas`、schema form、YAML editor、validate/preview/publish 已
  形成完整配置闭环。
- M-STATE 已采集 `/config_dump?include_eds`、`/clusters?format=json`、
  `/server_info` 与 stats，保存 Listener、Route/VHost、Cluster/Endpoint、
  version/stale/ready 状态。
- route、cluster、listener stats key 均有命名规约，可反解协议 owner。
- AppShell 已预留 `/topology` 导航入口。

### 1.2 必须补齐

- 当前单对象 CRUD 不支持一次 Graph 操作同时更新多个对象，rename/delete
  引用重写会出现部分成功。
- 当前 `RouteState` 只保留 RouteConfiguration 与 VirtualHost 名称/domain，
  没有解析实际 route match/action 到 cluster 的边。
- 当前 `/status/*` 为松散 `Record<string, unknown>`；拓扑需要显式 OpenAPI
  类型和稳定 ID。
- `/stats/series` 内部已有 listener series，但 HTTP 参数只接受
  `route|cluster`。

## 2. 总体架构

```text
                          CONFIGURATION / INTENT

 GET /config/objects ──> ConfigGraphProjection (pure)
                               │
                         EditorGraphModel
                               │ commands
          React Flow canvas + Inspector + Command Journal
                               │
                      object mutation batch
                               ▼
 POST /config/objects/batch ──> M-CONF staged draft replacement
                               │
                  validate → preview → publish（现有链路）


                         RUNTIME / OBSERVED

 Envoy /config_dump + /clusters + /server_info
                               │
                  M-STATE typed topology parser
                               ▼
                     TrafficTopologySnapshot
                               │
                GET /status/topology（只读、带 freshness）
                               ▼
            RuntimeTopology React Flow canvas（不可编辑）
                               ▲
     /stats/series route|cluster|listener → MetricIndex overlay
```

前端共享的只有画布基础设施、节点外壳、视口控制、布局和可访问性组件；
`EditorGraphModel` 与 `TrafficTopologySnapshot` 不共用领域类型。

## 3. 技术选型

### 3.1 图引擎

采用 `@xyflow/react` 12.11.2：

- 当前 npm peer dependency 为 React/ReactDOM `>=17`，与项目 React 19
  兼容；
- MIT；
- 内建 pan/zoom、节点拖拽、handle 连线、selection、minimap、keyboard/
  ARIA 与自定义 React 节点；
- 支持 `onlyRenderVisibleElements`，适合现有规模上界。

不选 D3 raw SVG：它是绘制原语，不提供编辑器级交互、选择和可访问性；
不选 Cytoscape：更适合图分析/网络探索，自定义表单节点与 React 编辑工作流
成本更高；不自研 SVG/canvas 命中系统。

### 3.2 布局

采用 `@dagrejs/dagre` 3.0.0，从左到右分层：

- 主流量边参与布局；
- Policy/Gateway 控制边不参与 rank，只在节点定位后绘制；
- Endpoint 默认折叠，不进入首屏布局；
- 用户手工移动后标记 `positionMode=manual`，新增关系不自动打乱全图；
- “Auto layout” 是显式命令，可撤销。

`GraphLayoutEngine` 接口隔离 Dagre。若后续确需 compound graph、端口约束和
正交避障，可替换 ELK；首版不引入 ELK 约 8 MB unpacked 包与额外复杂度。

### 3.3 加载与状态

- `/configuration` 页面仍首屏加载现有编辑器；Graph 代码使用 `lazy()`。
- `/topology` 整页懒加载。
- TanStack Query 管理服务端 snapshot；React `useReducer` 管理本地编辑
  command journal；不新增 Redux/Zustand。
- React Flow 的 viewport/selection 不进入 TanStack cache。

## 4. 配置图领域模型

### 4.1 稳定 ID

```ts
type ConfigNodeId =
  | `config:Gateway:${string}`
  | `config:Listener:${string}`
  | `config:Route:${string}`
  | `config:Upstream:${string}`
  | `config:Policy:${string}`
  | `config:EnvoyResources:${string}`
  | `synthetic:terminal:${string}`;

type RuleId = `rule:${routeName}:${ruleNameOrIndex}`;
```

对象 ID 只依赖 `(kind,name)`；rule 优先使用显式 name，缺省使用当前 index。
rename 是一个领域命令，不是修改 React Flow node id 的副作用。

### 4.2 节点表示

| 配置内容 | Graph 表示 | 编辑位置 |
|---|---|---|
| Gateway | 顶部全局上下文节点，不在主流量 rank | 全局 HTTP/default policy 检查器 |
| Listener | 主流量节点 | address/port/protocol/TLS/certs/HTTP/patch |
| Route | 主流量节点；内部显示有序 rule 行与 handle | hostname、match、rewrite、timeout、retry |
| Upstream | 主流量节点 | endpoint source、LB、health、TLS、connection |
| Policy（引用型） | Policy lane 节点，以控制边挂接 | 策略类型与字段 |
| inline policy | 目标节点/rule 内 chip，不伪造共享对象 | 目标检查器 |
| EnvoyResources | expert 节点，默认只读连接 | 跳转现有 expert/YAML |
| redirect/direct response | synthetic terminal 节点 | 对应 rule action 检查器 |
| endpoint/dns/k8s source | Upstream 节点内摘要，可展开 | Upstream 检查器 |

“所有可配置项可编辑”不等于“所有字段都是节点”。此分层能保持图表达流量
关系，同时让 schema form 继续覆盖完整字段。

### 4.2.1 canonical / attachment / materialized instance

多重引用不通过复制节点解决，而是显式区分三层身份：

```ts
type CanonicalRef = {
  kind: "Gateway" | "Listener" | "Route" | "Upstream" | "Policy" | "Certificate";
  name: string;
};

type AttachmentRef = {
  owner: CanonicalRef;
  path: string;       // e.g. spec.rules[1].backends[0]
  target: CanonicalRef;
};

type RuntimeInstanceRef = {
  nodeId: string;
  resourcePath: string; // e.g. rc/public-https/vh/public-api/route/1
  owner?: CanonicalRef;
};
```

适用规则：

- Policy、Route、Certificate 在配置图中只有一个 canonical entity，多处使用
  通过 attachment 表达；
- Upstream/Cluster 通常保持一个共享汇聚节点，多条 rule backend 边指向它；
- 一个 Route 挂多个 Listener 时，配置图仍是一个 Route；运行图则按各自
  RouteConfiguration 展开 materialized instance，避免掩盖单 Listener 生效
  差异；
- 托管 Certificate 是一个 canonical entity，但 Envoy 中的
  `crt/<listener>/<n>` 是不同 materialized Secret instance；
- inline Policy 即使内容相同也不是共享对象，不做 canonical 去重；
- Endpoint 不按相同 `address:port` 跨 Cluster 合并。

三层模型不新增持久化：

| 层 | 数据来源/真源 | 生命周期 |
|---|---|---|
| canonical entity | 现有 YAML 对象或证书库 | 按现有草稿/版本/证书语义持久化 |
| attachment | `listeners/backends/forward/policies/certificate ref` 等现有字段 | 随 canonical 配置持久化 |
| materialized instance | Envoy admin snapshot | 仅 M-STATE 当前内存快照，刷新即替换 |
| canvas position | browser layout store | 展示偏好，可清除、可自动重算 |

因此不建立 Graph node/edge 数据库表，也不把 materialized instance 写入
SQLite、YAML 或版本快照。未来共享 layout 只能作为独立用户偏好实现。

### 4.3 边与配置字段

| 边 | 方向 | 配置 mutation | 约束 |
|---|---|---|---|
| `listener-route` | Listener → Route | add/remove `spec.listeners[]` | HTTP/L4 形态必须兼容 |
| `rule-backend` | rule handle → Upstream | add/remove `backends[]` | 仅 HTTP rule；多后端编辑 weight |
| `l4-forward` | Route → Upstream | set/clear `forward.upstream` | TCP/TLS/UDP；单目标 |
| `policy-attachment` | Policy → target handle | add/remove policy ref | 仅允许协议支持的四个层级 |
| `terminal` | rule → redirect/direct response | 切换 action union | 与 backends 三选一 |

边 label 显示 match 摘要、weight 或 policy scope；删除边前在右侧检查器显示
将被修改的 JSON path。

#### 4.3.1 Route 条件标签规范

Route 的选择语义分两级展示，保持协议“先挑域名，再从上往下”的真实顺序：

| 边 | 主标签 | 次要标签 |
|---|---|---|
| Listener → Route | `host api.example.com` / `host *` | TLS passthrough 使用 `SNI *.example.com` |
| rule → backend | `#2 GET,POST · /users/*` | `+2 headers · +1 query · weight 90` |
| rule → redirect | `#3 GET · /legacy/*` | `redirect 301` |
| rule → direct response | `#4 * · /healthz` | `direct 200` |
| L4 forward | `TCP forward` / `TLS · SNI ...` / `UDP forward` | target Upstream |

格式化规则：

- exact/prefix/regex 明确显示类型，prefix 可用人读的 `/*` 摘要但完整值进入
  `aria-label`；
- methods 为空显示 `ANY`，不得误写成 `GET`；
- headers/query 条件默认显示数量，边获得 focus、hover 或在检查器中选择后
  展开完整 name/operator/value；
- rule priority `#N` 必须出现，因为顺序就是协议语义；
- 多后端不能把同 Route→Upstream 的不同 rule/backend edge 错误合并，edge
  ID 至少包含 route、rule name/index、backend index；
- 标签文字使用 11~12px 的可读下限；边可 Tab 聚焦，完整条件通过
  `aria-label` 和检查器文本提供；
- 配置图从 working object 生成标签；运行图只从实际 Envoy match/action
  生成，不用草稿补齐。

### 4.4 Connection matrix

`canConnect(intent, graph)` 在拖线时立即返回 reason：

- Listener.protocol HTTP/HTTPS 只能连 `rules` Route；
- TCP/UDP 必须恰好一条 forward Route；TLS 可多 Route 但要求 SNI；
- HTTP rule backend 可多 Upstream，L4 forward 只可一个；
- Policy 不可挂 L4 不支持的 HTTP-only scope；
- duplicate edge 拒绝；
- 不把任意视觉环路当作配置关系。

这些是快速反馈，服务端 F1~F6 校验仍是唯一权威。

### 4.5 可逆投影与字段保留

```ts
projectConfig(objects, resourceVersion) -> EditorGraphModel
applyCommand(model, command) -> EditorGraphModel
diffObjects(baseObjects, model) -> ObjectMutation[]
```

- projection 是纯函数；相同对象顺序无关、输出 ID/edge 稳定。
- 每个节点持有原始 `ConfigObject` 的不可变 base 和 working copy。
- 命令只修改明确 JSON path；未知字段和 Graph 不理解的 `envoyPatch` 原样
  保留。
- 无操作时 `diffObjects` 必须返回空数组。
- Graph、Objects、YAML 切换前若本地有未保存命令，沿用当前 dirty guard。

### 4.6 命令、undo/redo

命令集合：

```ts
CreateObject
UpdateField
Connect
Disconnect
ReorderRule
RenameObject
DeleteObject
ChangeLayout       // presentation only
```

每个命令保存最小 inverse。连续输入字段在 500ms 内合并为一次历史记录；
保存成功后清空领域命令历史但保留 layout history。最多 100 条，超出丢弃
最旧记录。浏览器刷新前使用 `beforeunload` 提示，不持久化未保存配置内容。

### 4.7 删除与重命名

- 选择节点后，检查器先列出所有 inbound/outbound 引用。
- 默认操作为“删除并解除引用”，在一次 batch 内提交。
- 专家可选“仅删除对象并保留悬空引用”，但明确标记 draft invalid。
- rename 生成“新对象 + 更新全部引用 + 删除旧对象”的单一 batch。
- 删除/rename 不使用中心 modal；确认与影响列表在检查器内逐步展开。

## 5. 配置批量事务 API

### 5.1 契约

新增：

```http
POST /api/v1/config/objects/batch
X-ESGW-Request: 1
Content-Type: application/json
```

```json
{
  "expectedResourceVersion": "sha256...",
  "mutations": [
    {"op": "upsert", "object": {"apiVersion": "esgw/v1alpha1", "kind": "Route", "...": "..."}},
    {"op": "delete", "kind": "Upstream", "name": "old-api"}
  ]
}
```

响应：

```json
{
  "draftResourceVersion": "sha256...",
  "applied": [
    {"op": "upsert", "kind": "Route", "name": "public"},
    {"op": "delete", "kind": "Upstream", "name": "old-api"}
  ]
}
```

约束：

- 1~500 mutations；同 `(kind,name)` 在一个 batch 中最多一个最终操作；
- path kind/name 与 object envelope 必须一致；
- 仅 abstract mode 支持；native mode 返回 409 并引导 YAML；
- `expectedResourceVersion` 必填；不匹配返回 `409 CONFLICT`；
- batch 只保证结构合法，允许跨对象暂时悬空，与现有草稿保存语义一致；
- 返回后前端重新读取 `/config/objects`，不把本地 working copy当服务端事实。

### 5.2 服务端实现

新增 `conf.ApplyObjectBatch`：

1. `ConfigAPI.mu` 内复核 current draft hash；
2. 加载完整 abstract draft 与 YAML document origins；
3. 在内存/临时 stage 中按顺序应用 delete/upsert；同一文件只编码一次；
4. strict load stage，保证信封与结构字段合法；
5. 将 stage 文件集交给现有 `conf.ReplaceDraft` 做完整 staged replacement 和
   失败回滚；
6. 返回新 hash。

这复用现有 `ReplaceDraft` 的 stage/backup/rollback 语义，避免多次单对象
PUT 的部分提交。未修改 YAML document 的 node/comment 保留；被修改对象与
现有 Objects editor 一样会按 yaml.v3 重新编码，Graph 不承诺保留该对象
内部的手工排版，但保证未知字段不丢。

## 6. 真实运行拓扑模型

### 6.1 数据源原则

`TrafficTopologySnapshot` 只能由同一次 M-STATE refresh 获得的以下证据构建：

- `/server_info`：Envoy/ready/epoch；
- `/config_dump?include_eds`：Listener、HCM/RDS、VirtualHost、Route
  match/action、TCP/UDP proxy cluster、动态/静态 resource version；
- `/clusters?format=json`：Cluster endpoint 与健康；
- 编译命名规约：只用于 owner 与 metric key 反解。

草稿、历史版本和当前编译 IR 不能补全缺失的运行边；缺失就显示 unknown。

### 6.2 内部结构

```go
type TrafficTopology struct {
    Nodes []TopologyNode `json:"nodes"`
    Edges []TopologyEdge `json:"edges"`
}

type TopologyNode struct {
    ID         string      `json:"id"`
    Kind       string      `json:"kind"` // listener|virtual_host|route|cluster|endpoint|terminal
    Name       string      `json:"name"`
    Resource   string      `json:"resource,omitempty"`
    Owner      *ObjectRef  `json:"owner,omitempty"`
    Summary    NodeSummary `json:"summary,omitempty"`
    Health     string      `json:"health,omitempty"`
    MetricRefs []MetricRef `json:"metricRefs,omitempty"`
}

type TopologyEdge struct {
    ID        string       `json:"id"`
    Source    string       `json:"source"`
    Target    string       `json:"target"`
    Kind      string       `json:"kind"` // traffic|backend|endpoint|terminal
    Match     *RouteMatch  `json:"match,omitempty"`
    Weight    *uint32      `json:"weight,omitempty"`
}
```

`owner` 指向 canonical entity；每个 `TopologyNode.ID/resourcePath` 指向
materialized instance。同一 Route owner 可以同时出现在多个 Listener 的
RouteConfiguration 下，这是运行事实，不做跨 Listener 折叠。

稳定 ID：

- `listener:<envoy-resource-name>`
- `vhost:<route-config-name>:<vhost-name>`
- `route:<route-config-name>:<vhost-index>:<route-index>`
- `cluster:<cluster-name>`
- `endpoint:<cluster-name>:<address>:<port>`
- `terminal:<route-id>:redirect|direct-response`

index 只在单次快照内标识匿名 Envoy route；owner/route stat prefix 存在时另行
提供稳定语义名。

### 6.3 typed config dump 解析

新增 `internal/state/topology.go`，优先将 admin JSON 解为 Envoy admin v3
`ConfigDump`/对应 typed dump message，而不是继续递归搜索任意 `"name"`：

- LDS：提取 Listener address、filter chain match、HCM route config name、
  TCP proxy/UDP proxy cluster；
- RDS/static inline route：提取 VirtualHost domains、每条 route match、
  cluster/weighted_clusters/redirect/direct_response；
- Cluster/Endpoint：复用当前健康状态 parser；
- 未符合 `lis/rc/vh/us` 规约的原生资源照常生成 node，`owner=nil`；
- 无法解析的 Any 记录 warning 并产生 `unknown` 摘要，不让整个 snapshot
  失败。

M-STATE 在持有 `collectMu` 的同一次 refresh 中生成 resources 与 topology，
再一次性替换 `current`；API 不跨两个采样拼图。

### 6.4 HTTP 契约

新增：

```http
GET /api/v1/status/topology
```

```json
{
  "nodeId": "default",
  "ready": true,
  "stale": false,
  "collectedAt": "2026-07-30T10:00:00Z",
  "lastSuccessAt": "2026-07-30T10:00:00Z",
  "version": {"expected": "...", "observed": "...", "status": "CONFIRMED"},
  "nodes": [],
  "edges": []
}
```

OpenAPI 使用显式 schema，不沿用 `StatePayload.additionalProperties`。旧的
`/status/listeners|routes|clusters|certs` 保持兼容。

## 7. 指标叠加与未来实时扩展

### 7.1 当前实现

将 `/stats/series?dimension=` 枚举扩展为
`route|cluster|listener`。运行拓扑页并行获取三维度、选定 window 的 series，
转换为：

```ts
type MetricIndex = Map<`${dimension}:${name}`, {
  requestsPerSecond?: number;
  activeConnections?: number;
  responses2xx?: number;
  responses5xx?: number;
  successRate?: number;
  p99Ms?: number;
  healthyEndpoints?: {healthy: number; total: number};
  sampledAt?: string;
}>;
```

TopologyNode 的 `metricRefs` 与此 index join：

- Listener：QPS、downstream connections、2xx/5xx；
- route action：rule QPS、2xx/5xx、P99；
- Cluster：QPS、upstream connections、2xx/5xx、P99、membership health；
- Endpoint：当前只显示 health，不虚构 endpoint QPS。

weighted backend 边显示**配置 weight**；现有 Envoy stats 无法精确归属单条
weighted edge 时，不显示 edge QPS。

### 7.2 更新策略

- topology 15s 轮询；metrics 10s 轮询；
- metric update 只更新 memoized node data，不重新运行 Dagre；
- stale 时停止语义上的 live 指示，保留最后值并显示采样时间；
- `prefers-reduced-motion` 下数值直接替换；默认也不画持续粒子。

### 7.3 扩展接口

前端通过 `TopologyMetricProvider` 消费 snapshot：

```ts
interface TopologyMetricProvider {
  useMetrics(refs: MetricRef[], window: WindowValue): MetricSnapshot;
}
```

首版实现为 React Query polling。未来可增加：

- `/stats/topology/stream` SSE；
- WebSocket；
- Prometheus/外部时序聚合；
- 多 NodeID 分区。

画布与 topology DTO 不变。

## 8. 页面与交互设计

### 8.1 配置 Graph workspace

桌面布局：

```text
┌ page heading / Validate / Preview / Publish ┐
├ Objects | Graph | YAML ─ saved/dirty status ┤
├ palette/filter ┬──────── canvas ────────┬ inspector ┤
│ object kinds   │ toolbar + minimap      │ node/edge │
│ search         │ traffic left → right   │ full form │
└────────────────┴─────────────────────────┴───────────┘
```

- palette 可点击创建，也可拖入 canvas；
- 单击节点/边打开右侧检查器，双击不承担唯一动作；
- rule 在 Route 节点中保序显示，“先挑域名，再从上往下”文案常驻；
- Route 相关边常驻显示 hostname/SNI、priority、path、method 摘要；完整
  header/query/regex 可在边 focus 或检查器展开；
- toolbar：undo、redo、auto layout、fit、zoom、折叠 Endpoint/Policy；
- canvas 不用弹窗编辑字段；
- 保存 Graph 后仍需现有 validate/preview/publish 安全链路。

### 8.2 运行拓扑

- `/topology` 标题明确为 “Effective traffic topology / observed from Envoy”；
- 顶部固定 freshness、NodeID、Envoy version、expected/observed version；
- 默认图：Listener → VHost/route → Cluster，Endpoint 折叠；
- 点击 Cluster 展开/收起 Endpoint；
- 过滤：protocol、owner、health、unowned、search；
- 选中节点后检查器展示 admin evidence、owner、match/action、metrics 与采样
  时间；可跳转到对应配置对象，但运行页本身不编辑。

### 8.3 视觉语法

- 继承 DESIGN.md 的浅色操作台、graphite、cobalt 与 IBM Plex；
- node kind 用 icon + 标题 + `aria-roledescription`，不只靠颜色；
- traffic edge 实线带箭头；policy edge 虚线；selected 用 cobalt；
- Route edge label 使用可读 11~12px mono/sans 文本与纯色底，不允许因缩放
  变成无法阅读的装饰文字；低 zoom 时折叠为 match count，聚焦自动展开；
- green/amber/red 仅表达健康、stale、error；
- 不使用发光、渐变文字、玻璃卡片或持续动画；
- 画布网格是实际定位工具，可保留轻量点阵/网格。

### 8.4 响应式与无障碍

- ≥1280px：三栏完整编辑；
- 1024~1279px：palette 收起为 drawer，inspector 可覆盖；
- <1024px：Graph 只读浏览 + 可编辑检查器/关系列表，不提供精细拖线；
- React Flow node/edge focus 保持开启并本地化 ARIA 文案；
- 检查器提供 “Connect to…/Detach/Delete” 键盘等价操作；
- arrow 移动节点，Shift 加速；Escape 清选择；Delete 进入影响确认；
- focus 自动 pan 到可视区域；所有指标有文本，不以边宽/颜色单独表达；
- reduced motion 禁用 viewport/layout 动画。

## 9. 冲突、错误与状态

| 状态 | 行为 |
|---|---|
| empty config | 引导创建 Listener → Route → Upstream，并保留 YAML 入口 |
| local dirty | 显示未保存命令数；切换视图/离开前提示 |
| batch 409 | 保留本地 working copy，禁止覆盖；提供下载变更摘要与 reload |
| structural error | 在节点/边与检查器对应 path 标记；允许继续编辑 |
| server validation error | SourceRef 映射到对象/rule；无法映射的放全局 diagnostics |
| topology pending | skeleton，不在画布中央放孤立 spinner |
| no Envoy resources | 空状态说明 admin 已连接但未报告资源 |
| stale | amber banner + snapshot timestamp；图保留但不表现 live |
| partial parse | 显示可解析子图与 warning；未知节点不隐藏 |
| metrics absent/reset | 显示 `—`/reset gap，不用 0 冒充 |

## 10. 性能与容量

沿用状态设计上界：20 Listener、100 Upstream、200 rule。默认不展开 Endpoint：

- custom node/edge 全部 `React.memo`；
- nodeTypes/edgeTypes/handlers 在模块外或 `useMemo`；
- `onlyRenderVisibleElements=true`；
- 查询结果先归一为 Map，禁止每节点扫描全量 series；
- layout 只在首次、显式 auto-layout 或结构变化后执行；
- metrics/style 更新不改变 node dimensions；
- Endpoint/Policy/inline detail 折叠；
- Graph route 独立 chunk，非图页面不下载图引擎。

基准 fixture：

- small：5 Listener / 20 rule / 10 Upstream；
- design max：20 / 200 / 100，≤1000 主/控制边；
- endpoint expansion：单 Cluster 500 Endpoint，只展开选中 Cluster。

验收记录至少包含 layout 时间、首个可交互时间、pan/zoom 长任务、chunk gzip
体积和 heap snapshot；不在设计阶段写虚假绝对性能结论。

## 11. 测试策略

### 11.1 Go/M-STATE

- typed config dump fixtures：HTTP/HTTPS、weighted cluster、redirect、direct
  response、TCP、TLS SNI、UDP、static inline、xDS dynamic、unowned native；
- malformed/unknown Any 为 partial topology，不 panic；
- edge endpoint 必须存在、ID 唯一、输出排序确定；
- refresh snapshot 一致性与 stale 保留；
- batch upsert/delete/rename、同文件多文档、跨文件、rollback、409、500
  mutation 上限；
- OpenAPI response contract 与 generated code drift。

### 11.2 Web pure functions

- `projectConfig` snapshot 与稳定 ID；
- canonical/attachment/runtime instance 身份不混淆，Route 多 Listener 与
  Certificate 多 Listener fixture 不被错误去重；
- no-op projection 产生 zero mutation；
- connection matrix 全组合；
- listener/route/upstream/policy connect/disconnect；
- rename/delete 引用更新；
- unknown fields/envoyPatch 保留；
- command inverse 与 100 步 undo/redo；
- MetricIndex reset/stale/missing。

### 11.3 Components/a11y

- pointer drag connect 与 inspector keyboard connect 结果相同；
- Route edge label 可聚焦，屏幕阅读器读出 hostname/path/method/header/query
  与 rule priority；
- focus、selection、delete confirmation、ARIA label/live message；
- reduced-motion 与窄屏降级；
- dirty/conflict/error/empty/loading/stale。

### 11.4 E2E

1. Graph 创建 HTTP 链路 → save → validate → preview → publish → Envoy 200；
2. weighted backend 与 Policy attachment；
3. TCP/TLS/UDP fixture；
4. 外部修改导致 batch 409，无覆盖；
5. `/topology` 显示真实 Listener→route→cluster→endpoint；
6. stale 与未归属 EnvoyResources；
7. QPS/连接/2xx/5xx 指标在真实流量后出现；
8. xDS/static 双模式嵌入式控制台 smoke。

## 12. 实施顺序与提交边界

| Task | 内容 | 依赖 | 建议 commit |
|---|---|---|---|
| T1 | Graph foundation、projection、layout、fixtures | — | `feat(web): add graph projection foundation` |
| T2 | 原子对象 batch API + OpenAPI | T1 mutation contract | `feat(config): add atomic object batch mutations` |
| T3 | 配置 Graph workspace 与完整编辑命令 | T1、T2 | `feat(web): add graph configuration editor` |
| T4 | typed runtime topology parser + status API | — | `feat(state): expose effective traffic topology` |
| T5 | `/topology` 页面与 metric overlay | T1、T4 | `feat(web): visualize effective traffic topology` |
| T6 | a11y、responsive、performance、conflict hardening | T3、T5 | `fix(web): harden graph workspaces` |
| T7 | real Envoy e2e、嵌入产物、文档与 Sprint 收口 | T2~T6 | `test(topology): close graph visualization sprint` |

T2 与 T4 可在 T1 接口冻结后并行；每个 Task 至少一个独立 commit，不积攒
单个巨型提交。

## 13. 风险与处置

| 风险 | 处置 |
|---|---|
| Graph 保存吞掉未知配置 | working copy 保留完整对象；只改已知 path；round-trip fixture |
| 多对象写部分成功 | 新 batch API + `ReplaceDraft` staged replacement |
| 编辑图被误认为运行事实 | 页面、模型、copy、状态色完全分离 |
| config dump 版本/形态差异 | typed known messages + unknown partial node + 多 Envoy 版本 fixture |
| 大图不可读 | 左到右层级、折叠 Endpoint/Policy、搜索/过滤/fit、检查器 |
| 指标刷新造成抖动 | metric 与 layout state 分离，节点尺寸稳定 |
| pointer-only | inspector relation controls + React Flow keyboard/ARIA |
| Dagre 不足 | `GraphLayoutEngine` 隔离，后续可替换 ELK，不污染领域模型 |
| 用户要求协议字段承载布局 | 触发协议审批门，未批准前停工 |

## 14. 明确不需要审批的接口加法

以下在本设计中已定为实现所需，不属于网关配置协议变化：

1. `POST /api/v1/config/objects/batch`
2. `GET /api/v1/status/topology`
3. `/stats/series` 增加 `dimension=listener`
4. OpenAPI 增加 batch/topology typed schemas
5. `DataPlaneState` 增加 `Topology` 快照

若实现需要超出以上范围，先更新本文档和 task 记录；只有触及配置协议时才
必须请求项目所有者审批。

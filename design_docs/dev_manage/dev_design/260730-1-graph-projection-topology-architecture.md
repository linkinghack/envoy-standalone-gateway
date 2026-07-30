# 图形化配置投影与真实流量拓扑架构决策

- 日期：2026-07-30
- 状态：Accepted
- 关联 Sprint：[260802](../sprints/260802/)

## 决策

1. **网关配置协议保持不变。** Graph 不是新的配置真源，而是现有
   `Gateway`、`Listener`、`Route`、`Upstream`、`Policy`、
   `EnvoyResources` 对象的可逆交互投影。最终仍保存为 `config.d/*.yaml`
   中的同一套协议对象。
2. **编辑图与运行图是两个模型。** 编辑图表达用户期望的草稿和可修改引用；
   运行图表达 Envoy admin API 报告的真实 Listener → Route Action →
   Cluster → Endpoint 流量路径。二者不得在一个画布中混合或用相同状态色
   冒充同一种事实。
3. **节点表达拓扑实体，检查器表达标量配置。** Listener、Route、
   Upstream、Policy 等成为节点；引用、转发与策略挂接成为边；端口、TLS、
   match、rewrite、timeout、retry、health check 等字段在节点检查器中编辑。
   不采用“每个字段一个节点”的模型。
4. **运行拓扑只取 Envoy 真实状态。** 不从草稿或编译 IR 推断“已生效”；
   主数据源仍是 `/config_dump?include_eds`、`/clusters?format=json`、
   `/server_info`。编译命名规约只用于 owner/metric 反解。
5. **指标与拓扑解耦。** 拓扑节点携带稳定 `metricRefs`，当前由已有
   `/stats/series` 轮询叠加 QPS、连接、2xx/5xx、延迟与端点健康；未来切换
   SSE/WebSocket 或外部时序库时，不改变拓扑 DTO 与画布组件。
6. **展示布局不是领域数据。** 首版手工位置存浏览器布局存储，按对象稳定
   ID 保存；不会写入网关协议、版本快照或 Envoy 资源。自动布局引擎通过
   `GraphLayoutEngine` 接口隔离。
7. **共享对象使用三层身份模型。**
   - canonical entity：唯一配置对象，如 `Policy/auth-required`、
     `Route/public-api`、`Upstream/user-service` 或证书库对象；
   - attachment：对象在某个 JSON path 上的引用，如 Route 挂 Listener、
     rule 挂 Upstream、Policy 挂 Listener/Route/rule；
   - materialized instance：canonical entity 经编译后在特定 Listener、
     RouteConfiguration、VirtualHost 或 Secret 中形成的 Envoy 运行实例。
   三层都是现有数据的身份解释，不增加独立领域存储。

## 持久化边界

| 层 | 真源 | 是否增加存储 |
|---|---|---|
| canonical entity | 现有 `config.d/*.yaml`；托管证书继续使用证书库 | 否 |
| attachment | 现有 `spec.listeners`、`backends`、`forward`、`policies`、certificate `ref` 等字段 | 否 |
| materialized instance | Envoy admin 当前快照，M-STATE 内存缓存 | 否 |
| canvas layout | 浏览器本地 layout store，可丢、可重算 | 不进入领域/协议存储 |

禁止建立 Graph 专用的“节点表/边表”来复制这些关系。未来若需要跨浏览器共享
布局，可增加独立用户偏好 API，但它仍不属于配置协议和发布版本。

## Route 条件边标签

流量关系边必须携带可读的路由筛选摘要：

- Listener → Route：HTTP 显示 hostname，TLS passthrough 显示 SNI；
- rule → backend/terminal：显示 rule priority、path、method，并以计数提示
  header/query 条件；weighted backend 同时显示配置 weight；
- 完整 header/query/regex 条件在聚焦边或检查器中展开；
- edge label 可聚焦且具有完整 `aria-label`，正文不小于 11px，不用不可读
  的装饰性微型文字。

运行图标签从实际 Envoy route match 生成；配置图标签从 working draft 生成，
两者不能互相补全。

## 技术选型

- 图交互：`@xyflow/react` 12.11.2，MIT，兼容当前 React 19。
- 自动布局：`@dagrejs/dagre` 3.0.0，MIT。主流量边参与从左到右分层布局，
  策略控制边与装饰边不参与拓扑层级计算。
- 状态管理：React Flow 负责视口与选择；领域编辑命令使用项目内
  `useReducer`/command journal，不额外引入全局状态库。
- 数据请求：继续使用 TanStack Query；图页面按路由懒加载。

React Flow 官方文档确认其内建节点/边拖拽连线、键盘与屏幕阅读器支持，并
建议对复杂图使用 memo、可见元素渲染与折叠：

- https://reactflow.dev/learn/concepts/terms-and-definitions
- https://reactflow.dev/learn/advanced-use/accessibility
- https://reactflow.dev/learn/advanced-use/performance
- https://reactflow.dev/learn/layouting/layouting

## 协议审批门

本决策不修改 `internal/protocol` Go 类型、协议 JSON Schema 或
`apiVersion`。允许的加法是：

- 管理 API 增加通用对象批量事务端点；
- M-STATE 增加真实流量拓扑状态；
- OpenAPI 增加 topology/status DTO 与 listener 指标维度。

如果实现中发现必须为布局、节点 ID、可视化分组或指标写入协议字段，必须
立即停工并提交单独 ADR/协议 diff，由项目所有者审批后才能继续。

## 结果

- YAML、表单与 Graph 是同一草稿的三种投影，不产生第二份配置模型。
- 原生 Envoy/`EnvoyResources` 可以在运行图中完整显示；编辑图对无法安全
  结构化修改的内容采用只读节点并引导到现有 YAML/专家视图。
- 真源、版本、发布和回滚语义不变。

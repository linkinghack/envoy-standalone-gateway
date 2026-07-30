# Sprint 260802 进度追踪

目标与验收见 [requirements.md](requirements.md)，完整方案见
[technical_design.md](technical_design.md)，持久架构决策见
[Graph projection/topology ADR](../../dev_design/260730-1-graph-projection-topology-architecture.md)。

| Task | 内容 | 状态 | 依赖 |
|---|---|---|---|
| T1 | Graph foundation、配置投影、自动布局与规模 fixture | 已完成 | — |
| T2 | 通用原子对象 batch API、OpenAPI 与冲突测试 | 已完成 | T1 mutation contract |
| T3 | 配置 Graph workspace、检查器、命令与保存/发布闭环 | 已完成 | T1、T2 |
| T4 | Envoy typed runtime topology parser 与 `/status/topology` | 已完成 | — |
| T5 | `/topology` 运行图与 route/cluster/listener 指标叠加 | 已完成 | T1、T4 |
| T6 | 无障碍、响应式、性能、stale/conflict/error hardening | 已完成 | T3、T5 |
| T7 | 真实 Envoy e2e、嵌入产物、用户文档与 Sprint 收口 | 待开始 | T2~T6 |

## 开工基线

- 分支：`feature/graph-topology-visualization`
- 基线：`main` / `619922d`
- 开工日期：2026-07-30
- 配置协议决策：不变；触及协议即暂停并请求审批。
- 新依赖候选：
  - `@xyflow/react` 12.11.2 / MIT
  - `@dagrejs/dagre` 3.0.0 / MIT

## 验证记录

- 2026-07-30：完成仓库架构、配置协议、M-STATE、OpenAPI、现有控制台与
  stats 能力审计；确认配置图无需改协议，真实运行图需要补 route action →
  cluster 关系。
- 2026-07-30：完成 Sprint requirements、technical design、ADR 与 T1~T7
  拆分；尚未开始功能代码。
- 2026-07-30：设计复核确认 canonical entity / attachment / materialized
  instance 三层身份；不新增领域持久化。补充 Route 流量边 hostname/SNI、
  rule priority、path、method 与复杂 match 摘要/ARIA 要求。
- 2026-07-31：T1 完成。精确引入 React Flow/Dagre，落地纯配置投影、
  三层身份、稳定 node/attachment ID、连接矩阵、Route 条件/ARIA formatter、
  可隔离替换的 LR layout engine 以及 small/design-max fixtures。
  `npm run typecheck` 与 T1 6 项单测通过；设计上界投影为 320 nodes/400
  traffic edges，未知字段与 no-op diff 均保持不变。
- 2026-07-31：T2 完成。新增 typed `/config/objects/batch`，以强制
  resourceVersion、1~500 mutation、内存 source-set mutation 和单次
  `ReplaceDraft` 实现原子提交；覆盖多文档/跨文件 upsert/delete、字段保留、
  rollback、stale 409、duplicate/limit/native。全量 Go 测试与 Web 21/21
  单测通过，OpenAPI registry/Go/TypeScript 产物同步。
- 2026-07-31：T3 完成。Graph 作为第三编辑视图懒加载，具备 palette、
  search/dependency focus、canvas/minimap/inspector、pointer 与 keyboard
  relation control、完整 schema 编辑、rename/delete 引用重写、rule reorder、
  undo/redo、atomic save/409 保留及窄屏 fallback。Web 25/25 单测与生产构建
  通过；Graph JS 263.12 kB（gzip 85.89 kB）独立 chunk。
- 2026-07-31：T4 完成。新增 Envoy admin v3 typed topology parser，
  以同一次 config dump/clusters 采集生成 Listener → VHost → materialized
  Route → Cluster → Endpoint/terminal 图；覆盖 RDS、static inline、
  TCP/TLS SNI、UDP、weighted backend、redirect/direct response、unowned
  native resource 与 unknown nested Any 局部降级。Route traffic edge 输出
  host/SNI、priority、path、method、header、query 的短标签与完整 ARIA；
  L4 stat prefix 改为 `rt/<route>/forward` 以保留 owner/metric join 身份，
  未改变配置协议。`GET /status/topology`、显式 OpenAPI Go/TypeScript 契约
  与 listener metrics dimension 已接入；state/api/contract/compile 定向测试
  和 Web typecheck 通过。
- 2026-07-31：T5 完成。点亮 lazy `/topology` 与导航，新增只读
  Listener → VHost → Route → Cluster → Endpoint/terminal 画布、默认折叠
  Endpoint、search/protocol/health/ownership filters、低 zoom/focus Route
  条件标签、evidence inspector、canonical owner 深链和窄屏列表。
  `TopologyMetricProvider` 以 metricRefs join listener/route/cluster 的 QPS、
  connections、2xx/5xx、success、P99、membership health；10s metric 更新与
  15s topology 更新分离，不触发布局，weighted edge 只显示配置 weight。
  stale/partial/missing/reset/metrics-error 状态均保留最后证据且不以 0 冒充
  缺值。Web 30/30 单测、6/6 mocked Playwright、全量 Go 测试及生产构建
  通过；页面与 workspace 均为独立 lazy chunks。
- 2026-07-31：T6 完成。配置命令历史改为实体级最小正反补丁，保留 500ms
  合并与 100 步上限；Graph 补齐产品语义 ARIA、live region、focus pan、
  Escape 清选、Delete 影响确认、方向键/Shift 移动，以及 1024~1279px
  overlay inspector、<1024px 语义列表和 reduced-motion。409 保留本地
  working graph，并提供变更摘要下载与显式 reload；empty/error/partial/
  dirty/reset 状态补齐。设计上限纯布局 158.6ms（320 node/400 edge），
  单 Cluster 展开 500 Endpoint 为 184.7ms；单 worker Chromium 首次可交互
  2717.7ms，load+fit/zoom 最大 long task 801.0ms，used heap 60.3MB，
  CDP heap snapshot 119.82MB。Graph workspace gzip 15.16kB、runtime
  workspace 6.69kB、Dagre 14.24kB、共享 React Flow chunk 58.80kB；
  主 chunk 141.21kB。Web 36/36 单测、窄屏/reduced-motion 和 design-max
  Playwright 定向验证、typecheck 与生产构建通过。

## 验收矩阵

| 验收项 | 状态 | 证据 |
|---|---|---|
| A1 协议不变 | 待验证 | 最终 diff + protocol/schema regression |
| A2 配置 Graph 闭环 | 待验证 | Web + real Envoy e2e |
| A3 无损与并发 | 待验证 | batch/round-trip/conflict tests |
| A4 真实拓扑 | 待验证 | typed config dump fixtures + runtime e2e |
| A5 动静/L4 矩阵 | 待验证 | xDS/static HTTP/L4 fixtures |
| A6 指标插槽 | 待验证 | real traffic stats e2e |
| A7 可用性 | 待验证 | component/a11y/Playwright |
| A8 规模与质量 | 待验证 | benchmark + full CI |

# Sprint 260802 进度追踪

目标与验收见 [requirements.md](requirements.md)，完整方案见
[technical_design.md](technical_design.md)，持久架构决策见
[Graph projection/topology ADR](../../dev_design/260730-1-graph-projection-topology-architecture.md)。

| Task | 内容 | 状态 | 依赖 |
|---|---|---|---|
| T1 | Graph foundation、配置投影、自动布局与规模 fixture | 待开始 | — |
| T2 | 通用原子对象 batch API、OpenAPI 与冲突测试 | 待开始 | T1 mutation contract |
| T3 | 配置 Graph workspace、检查器、命令与保存/发布闭环 | 待开始 | T1、T2 |
| T4 | Envoy typed runtime topology parser 与 `/status/topology` | 待开始 | — |
| T5 | `/topology` 运行图与 route/cluster/listener 指标叠加 | 待开始 | T1、T4 |
| T6 | 无障碍、响应式、性能、stale/conflict/error hardening | 待开始 | T3、T5 |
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

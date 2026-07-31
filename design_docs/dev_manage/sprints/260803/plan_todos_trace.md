# Sprint 260803 进度追踪

| Task | 内容 | 状态 |
|---|---|---|
| T1 | 配置图语义分层布局、实时拖拽与回归验证 | 已完成 |

## 开工基线

- 分支：`feature/graph-topology-visualization`
- 开工日期：2026-07-31
- 协议决策：不变；仅调整 Web 内部布局和交互状态。

## 完成记录

- 2026-07-31：通过 CodeGraph 追踪 `projectConfig → DagreLayoutEngine` 与
  `ConfigGraphWorkspace → ReactFlow`，确认无关系 rank、统一尺寸估算和缺失
  `onNodesChange` 是两个根因。
- 2026-07-31：内部 layout node 增加可选 semantic lane，配置投影与自动布局
  按依赖、Listener、Route、Upstream/terminal 分层；Route 按 rule 数估算
  高度，节点宽度与实际卡片统一为 252px。
- 2026-07-31：引入本地 canvas node state，拖拽帧实时消费 NodeChange，
  `onNodeDragStop` 才提交一次 history；配置 diff 和协议保持不变。
- 2026-07-31：新增 projection 与 Playwright 回归。浏览器用例在鼠标松开前
  验证节点已移动，并验证无连线对象的 Listener → Route → Upstream 次序。
  定向 typecheck、13 项单测及 Playwright 已通过；design-maximum 性能测试
  修改前 535ms、修改后 543ms，差异处于运行噪声且远低于 2s 门禁。
- 2026-07-31：完整 Web 38/38 单测、OpenAPI 生成、typecheck 与 production
  build 通过；Graph workspace gzip 15.31kB。320 node / 400 edge 浏览器
  回归首次可交互 3135.8ms、heap 53.5MB、最大 long task 1150ms，均通过
  既有宽松回归门禁；语义分层后的 `Fit all` 可到最小缩放，控制测试改为
  先放大再缩小以覆盖两个可执行动作。

## 验收

- [x] 三列语义布局
- [x] Route 高度预留
- [x] 拖拽实时跟随
- [x] 松手后单次 history commit
- [x] 配置协议和 mutation 语义不变
- [x] 完整 Web unit/build 门禁

# Sprint 260804 进度追踪

| Task | 内容 | 状态 |
|---|---|---|
| T1 | 控制台内容空间、图形比例与运行时拓扑拖拽优化 | 已完成 |

## 开工基线

- 开工日期：2026-07-31
- 代码基线：工作区无未提交改动
- 协议决策：不修改网关配置协议、OpenAPI 或服务端状态结构

## 过程记录

- 2026-07-31：通过 CodeGraph 追踪 `AppShell → PageHeading`、
  `ConfigurationPage → ConfigGraphWorkspace` 与
  `TopologyPage → RuntimeTopologyWorkspace`。
- 2026-07-31：确认主要空间根因是共享页头/外层 padding、图工作区固定检查器
  列；确认拓扑标签反向放大和 `nodesDraggable={false}` 是比例与拖拽根因。
- 2026-07-31：`impeccable layout` 机械扫描未发现任意 Tailwind spacing 或
  z-index 值违规；主问题属于结构和密度，而非离散 token 污染。
- 2026-07-31：共享页头和 AppShell 页面留白收紧；配置对象/YAML 工作区提高
  到 720px，配置图和拓扑画布默认使用完整内容宽度，检查器改为选择后浮出。
- 2026-07-31：配置节点收紧到 224px，运行时节点收紧到 204px（endpoint
  176px）；Dagre margin/nodesep/ranksep 调整为 24/32/96px，边箭头、stroke
  和标签同步缩小。运行时标签缩放补偿由最大 2.25 降到 1.25。
- 2026-07-31：运行时拓扑引入页面内受控节点状态；pointer move 实时跟随，
  pointer up 记录本地坐标，“Auto layout” 清空坐标并恢复初始位置。
- 2026-07-31：完整 Web 38/38 单测、OpenAPI 生成、typecheck、production
  build 通过。Playwright `console.spec.ts` 单 worker 9/9 通过；design-maximum
  首次可交互 2898ms、heap 91.7MB、最大 long task 886ms。并行首次运行的
  最大 long task 2019ms 超出宽松门禁 19ms，隔离复跑为 900ms，确认属于
  多浏览器争用噪声。
- 2026-07-31：在 1280px 桌面截图核验配置图和拓扑页；最终 layout detector
  复扫为零发现，任意 spacing/z-index 类补查也为零。

## 验收

- [x] 紧凑共享页头与页面外层
- [x] 配置工作区有效区域扩大
- [x] 两类图节点/边/标签比例收紧
- [x] 检查器按需浮出
- [x] 运行时拓扑拖拽与自动布局恢复
- [x] Web unit/build/e2e 门禁

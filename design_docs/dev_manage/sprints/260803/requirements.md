# Sprint 260803：配置图默认布局与拖拽交互修复

> 编号说明：本冲刺实际开工日为 2026-07-31，但已有 Sprint 编号已顺延使用到
> `260802`，因此取下一个可用编号 `260803`。

## 背景

配置 Graph 首次打开时，未连线或部分连线的 Listener、Route、Upstream
只依赖 Dagre 的关系 rank，可能落入同一列；Route 的实际高度还会随 rule
数量增长，统一尺寸估算会造成节点拥挤。

React Flow 使用受控 `nodes`，但 workspace 未处理 `onNodesChange`。拖拽过程
中的坐标因此不断被旧投影覆盖，节点只在松开鼠标后显示最终位置。

## 目标

1. 默认按流量方向稳定显示 Listener → Route → Upstream 三列，即使对象尚未
   连线也不挤在一起。
2. Route 布局尺寸随 rule 数量增长，避免同列节点视觉重叠。
3. 节点在按住鼠标拖动期间实时跟随指针；松手时才写入画布 history。
4. 不修改配置协议，不持久化 Graph 坐标，不改变配置 mutation 语义。

## 验收标准

- 完全未连线的 Listener、Route、Upstream 的横坐标严格从左到右。
- 带多条 rule 的 Route 按实际卡片结构预留高度。
- 浏览器测试在 `pointerup` 前即可观察到节点位置变化。
- 拖动节点不产生配置对象 mutation，最终位置仍可 undo/redo。
- Web typecheck、单测、Playwright 定向用例与 production build 通过。

## 当前状态

已于 2026-07-31 完成。配置协议与服务端数据结构均未改变。

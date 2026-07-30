# T6：Graph 可用性与性能 hardening

## 目标

完成无障碍、窄屏降级、复杂状态、规模性能与视觉一致性收口。

## 步骤

1. 本地化 React Flow ARIA，补 keyboard relation controls。
2. 完成 focus/pan/delete confirmation/live region。
3. 实现 <1024px 列表/检查器降级与 reduced motion。
4. memo/visible-only/collapse/indexing 优化，保证 metrics 不触发布局。
5. 覆盖 empty/loading/error/stale/partial/conflict/dirty/reset。
6. 记录 small/design-max/endpoint expansion 基准与 chunk/heap 结果。

## 验收

- 状态不只靠颜色；键盘完成核心编辑。
- 20 Listener/100 Upstream/200 rule 上界可交互。
- 无持续装饰动画；reduced motion 下无 viewport/layout 动画。
- 既有 DESIGN.md token 与组件语法保持一致。

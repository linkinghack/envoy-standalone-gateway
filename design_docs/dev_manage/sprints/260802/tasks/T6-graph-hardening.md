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

## 完成记录（2026-07-31）

- React Flow 使用网关领域 ARIA 文案；node/edge focus、选择 live region、
  focus pan、Escape 清选、Delete 展开影响确认、方向键移动与 Shift 加速均
  已接入。检查器的关系选择、断开和删除继续提供完整键盘等价路径。
- 配置 undo/redo 不再保存整张 `EditorGraphModel`：历史项只保留变化的
  object/node/edge/warning 正反补丁，连续操作 500ms 合并、最多 100 条，
  并覆盖 inverse、redo 与容量测试。
- 1024~1279px 使用画布加 overlay inspector；<1024px 配置图和运行图均
  降级为语义列表加完整检查器。全局 reduced-motion 与 viewport duration=0
  共同阻止过渡/定位动画。
- 409 不覆盖也不丢弃本地 working graph；错误区明确提示冲突，并提供 JSON
  变更摘要下载和 reload。empty、dirty、reset、validation、partial、
  stale、metrics missing/reset/error 均有文本状态，不依赖颜色。
- custom node/edge 使用 `React.memo`，handlers/types 稳定，
  `onlyRenderVisibleElements` 保持开启；metric provider 更新不进入 topology
  projection 依赖，Endpoint 仍按 Cluster 显式展开。

### 规模基准

2026-07-31，Apple Silicon 本地开发环境，Chromium 单 worker；数值是验收
证据而非跨机器 SLA。自动测试使用更宽松的 contention-tolerant regression
guard。

| 场景 | 结果 |
|---|---|
| config design max：20 Listener / 200 rule / 100 Upstream | 158.6ms layout；320 nodes / 400 edges |
| 单 Cluster 展开 500 Endpoint | 184.7ms layout；501 nodes / 500 edges |
| design-max 首次可交互 | 2717.7ms |
| load + fit + zoom 最大 long task | 801.0ms；7 tasks |
| JS used heap | 60.3MB |
| CDP heap snapshot | 119.82MB |

生产构建 gzip：配置 workspace 15.16kB、运行 workspace 6.69kB、Dagre
14.24kB、共享 React Flow 58.80kB；主 chunk 141.21kB，图路由保持懒加载。

验证：Web 36/36 单测、配置 keyboard/conflict、design-max browser、
窄屏/reduced-motion Playwright、TypeScript typecheck 与生产构建通过。

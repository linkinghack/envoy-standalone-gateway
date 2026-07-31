# Sprint 260804 技术设计

## 布局策略

共享 `PageHeading` 改为紧凑的任务页头：上下文、标题和一句说明组成紧密信息
组，桌面端操作区与其同一行对齐。`AppShell` 的桌面纵向和超宽屏横向 padding
收回到设计系统的 24/32px 节奏。

配置页的元数据、提示和视图标签使用 12/16px 的组内间距；对象表单与 YAML
工作区提高最小高度。图工作区默认使用完整内容宽度，检查器只在选中节点或
边后以 overlay 出现。

## 图形比例

配置图节点由 252px 收紧为 224px，并同步修改投影布局尺寸估算；Route 的
rule 高度仍按实际行数增长。运行时拓扑节点统一收紧为 204px，按节点类型和
endpoint 操作区估算高度。

两类图的箭头、stroke 和标签一并缩小。运行时边标签不再以 `1 / zoom` 反向
放大到 2.25 倍；低缩放时使用紧凑条件摘要，补偿缩放上限控制在 1.25 倍，
完整条件保留在 `aria-label`、`title` 和边检查器中。

## 运行时拓扑拖拽

运行时拓扑采用与配置图一致的受控交互分层：

1. API 拓扑继续投影出自动布局坐标；
2. `useNodesState` 消费 React Flow 的拖拽中间帧；
3. `onNodeDragStop` 只把最终位置写入页面内 `manualPositions`；
4. 过滤、指标刷新或拓扑刷新时，同 ID 节点继续使用本地位置；
5. “恢复自动布局”清空 `manualPositions`。

本地坐标不进入 API DTO、不产生配置 mutation，也不持久化到服务端。

## 响应式与可访问性

- `< lg` 保留既有语义列表 fallback。
- 检查器在移动端位于列表下方，在桌面端浮于画布右侧，并提供显式关闭按钮。
- React Flow 的节点键盘焦点、边可访问名称和 viewport controls 保持启用。
- 拖拽说明明确告知用户“只改变当前视图”。

## 测试

- projection 单测覆盖更紧凑的布局仍保持有效节点分离。
- workspace 单测覆盖检查器按需出现/关闭。
- Playwright 覆盖运行时节点在 `pointerup` 前实时移动和自动布局恢复。
- 执行 Web typecheck、完整 unit、production build 和图相关定向 e2e。


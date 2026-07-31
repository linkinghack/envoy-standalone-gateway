# Sprint 260803 技术设计

## 根因

### 默认布局

现有布局只将 `participatesInLayout` 的真实关系交给 Dagre。没有关系的对象
缺少 rank 约束，无法保证资源类型对应固定流量层级；同时所有配置节点使用
统一的 `228 × 104` 估算，低估了含 rule 列表的 Route 高度。

### 拖拽

workspace 将投影生成的节点直接作为 React Flow 的受控 `nodes`，却没有消费
其 `NodeChange`。React Flow 发出的拖拽中间坐标无法进入 React state，后续
渲染继续提供旧坐标；只有 `onNodeDragStop` 的 history commit 会改变模型。

## 方案

### 语义 lane

在内部 `GraphLayoutNode` 增加可选 `lane`，它只是 UI 布局输入，不属于网关
协议：

- lane 0：Gateway、Policy、Certificate、EnvoyResources 等依赖对象；
- lane 1：Listener；
- lane 2：Route；
- lane 3：Upstream 与 redirect/direct-response terminal。

Dagre 仍负责依据边关系生成稳定的纵向相对顺序。布局结束后，layout engine
对声明 lane 的节点进行确定性列约束：

1. lane 按编号从左到右；
2. 同 lane 节点按 Dagre 纵坐标和稳定 ID 排序；
3. 按节点实际估算高度及固定 `nodesep` 重新堆叠；
4. 未声明 lane 的运行时拓扑继续使用原 Dagre 结果。

配置节点固定为 252px 宽；Route 高度为基础 112px 加每条 rule 45px，与卡片
中的 header、summary、rule row 结构对应。自动布局和首次投影复用同一函数。

### 拖拽状态分层

workspace 使用 React Flow `useNodesState` 保存画布交互态，并接入
`onNodesChange`。配置模型、搜索或依赖过滤变化时才把新的投影节点同步到
画布；普通拖拽帧只更新 React Flow 节点 state。

`onNodeDragStop` 保持为唯一 history 提交点，将最终坐标写入
`EditorGraphModel.position`，并继续标记 `positionMode: manual`。坐标不进入
`diffObjects`，所以不会产生保存 API mutation 或协议字段。

## 测试

- projection 单测覆盖完全未连线对象的三列顺序。
- 现有 design-maximum 测试继续覆盖 320 node / 400 edge 布局上限。
- Playwright 用真实 pointer down/move，在 pointer up 前断言 bounding box
  已变化，并同时断言三列初始顺序。
- 完整 Web typecheck、unit、build 作为收口门禁。

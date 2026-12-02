# T2: 控制台壳层、认证流、概览工作台与实时流量拓扑

- 状态: 已完成

## 执行步骤
- [x] 实现 `AuthGuard`、`SetupPage`（`/setup` 首次引导）与 `LoginPage`（`/login`）
- [x] 实现 `AppShell`（240px 深石墨侧栏、移动端抽屉、实时 Envoy 状态卡片、全局未发布草稿条、`⌘K` 快速跳转面板）
- [x] 实现 `OverviewPage`（健康总览、发布/生效版本对照、对象概览卡片、流量脉冲卡、待办/校验提示、快捷创建反向代理入口）
- [x] 实现 `TopologyCanvas`（纯 SVG 缩放/平移/高亮连线/节点状态标记）与 `TopologyPage`（过滤搜索、节点详情检查器、关联指标与警告提示）

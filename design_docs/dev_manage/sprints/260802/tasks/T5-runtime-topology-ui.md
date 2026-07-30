# T5：运行拓扑页面与指标叠加

## 目标

点亮 `/topology`，以只读 Graph 展示 Envoy 真实流量路径，并叠加现有
route/cluster/listener 指标。

## 步骤

1. App route 与导航去除 future 状态，页面按路由 lazy load。
2. 实现 topology projection、filter、search、fit、Endpoint expand。
3. 实现 Route 条件边标签、focus 展开、完整 ARIA 文案。
4. 实现 evidence inspector、materialized instance → canonical owner 跳转。
5. `/stats/series` 放行 listener dimension。
6. 建立 MetricIndex/TopologyMetricProvider，叠加 QPS、连接、2xx/5xx、
   P99 和 endpoint health。
7. 实现 freshness/stale/reset/missing states。

## 验收

- 页面明确标识 observed/effective，不可编辑。
- Route 边可直接读出实际 hostname/path/method 等筛选条件。
- metric refresh 不重排节点。
- 无指标不显示假值；weighted edge 不推算实际 QPS。
- 原生未归属资源可搜索、可检查。

## 完成记录（2026-07-31）

- `/topology` 已成为可访问的 lazy route，主导航移除 future 状态；运行页明确
  标识 effective/observed/read-only。
- Graph 支持 search、protocol、health、owned/unowned 过滤、fit/zoom、
  Endpoint 按 Cluster 展开和小屏语义列表；metric refresh 不参与 topology
  projection/Dagre 依赖，因此不会重排节点。
- Route traffic edge 常驻短标签并提供完整 ARIA/title；低 zoom 折叠为条件
  数，focus 恢复完整摘要，并用逆缩放保持屏幕文字可读。
- evidence inspector 展示 materialized ID/resource path、owner、match、
  configured weight、health、metrics 和 sample/reset；owner 链接会在对象编辑器
  中定位对应 canonical object。
- `TopologyMetricProvider` 为轮询实现与画布之间的稳定扩展面；当前并行读取
  listener/route/cluster series，叠加 QPS、连接、2xx、5xx、success、P99
  与 endpoint/membership health。缺失值显示 `—`，backend edge 不推算 QPS。
- stale、partial parse、empty、filter-empty、metric error 均有独立状态。
- 验证：`npm run typecheck`、30/30 Vitest、6/6 mocked Playwright、
  `go test ./...` 通过；生产构建将 topology page/workspace 保持为独立 chunks。

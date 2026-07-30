# T5：运行拓扑页面与指标叠加

## 目标

点亮 `/topology`，以只读 Graph 展示 Envoy 真实流量路径，并叠加现有
route/cluster/listener 指标。

## 步骤

1. App route 与导航去除 future 状态，页面按路由 lazy load。
2. 实现 topology projection、filter、search、fit、Endpoint expand。
3. 实现 evidence inspector 与配置对象跳转。
4. `/stats/series` 放行 listener dimension。
5. 建立 MetricIndex/TopologyMetricProvider，叠加 QPS、连接、2xx/5xx、
   P99 和 endpoint health。
6. 实现 freshness/stale/reset/missing states。

## 验收

- 页面明确标识 observed/effective，不可编辑。
- metric refresh 不重排节点。
- 无指标不显示假值；weighted edge 不推算实际 QPS。
- 原生未归属资源可搜索、可检查。

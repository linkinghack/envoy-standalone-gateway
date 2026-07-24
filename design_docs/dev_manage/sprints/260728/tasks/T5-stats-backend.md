# T5：Route/Cluster 统计后端

## 目标

生成逐 route Envoy stats，修正维度契约并提供可直接消费的速率、成功率、状态、延迟和连接查询。

## 步骤

1. Route.stat_prefix；2. stats 白名单/完整名称解析；3. ring 点协议与 reset rate；4. typed OpenAPI overview/series；5. 真实 Envoy 两 route/cluster 流量。

## 进展

- 已完成实现：Route Builder 为每条 rule 生成稳定的 `Route.stat_prefix`（命名 rule 使用 rule name，匿名 rule 使用 index），golden static/xDS 已同步并人工审阅只包含预期前缀与派生版本变化。
- 已完成实现：M-STATE 以白名单解析 Envoy stats，保留完整 `us/<name>`、`rt/<route>/<rule>` 和点号名称；覆盖 route/cluster/listener 的请求、响应段、连接、重试、连接失败、健康成员与熔断余量。
- 已完成实现：兼容 Envoy 1.37–1.39 `/stats?format=json` 的 `computed_quantiles` 结构，输出 P50/P90/P99；counter 在查询层按相邻点计算 rate，首点/reset 返回 null，不产生负速率。
- 已完成实现：ring 不再为每个槽位存 `time.Time`，满环后推进 `Base`，保持固定内存上界；metric kind 变更拒绝写入，避免同一序列语义漂移。
- 已完成实现：`StatsOverview` 增加 latency、health、circuit typed 字段；route 流量聚合与 cluster 容量聚合分离，避免有 route 序列时错误丢失上游指标。
- 已完成真实 Envoy v1.39.0 fixture：`e2e/stats/run.sh` 启动两个本地后端与官方 Envoy，分别向 `rt/demo/alpha → us/blue`、`rt/demo/beta → us/green` 发流，四条 `upstream_rq_total` 均独立且为正；随后 `e2e/stats/probe` 使用产品 M-STATE collector 连接同一 admin，四条 query-layer rate 同样独立且为正。

## 验证证据

- `env GOMAXPROCS=2 GOMEMLIMIT=512MiB go test -p 1 ./internal/state ./internal/api ./internal/compile ./internal/golden -count=1`
- `go generate ./api` 与 `cd web && npm run generate`：OpenAPI Go/Web 类型同步。
- `ESGW_ENVOY_PATH=/tmp/esgw-envoy-1.39.0 e2e/stats/run.sh`：`state probe: route and cluster rates are independently queryable`、`stats e2e: route and cluster counters are independent`。

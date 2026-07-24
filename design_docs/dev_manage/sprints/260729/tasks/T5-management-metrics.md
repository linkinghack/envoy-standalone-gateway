# T5：管理面 Prometheus metrics

## 目标

把 `/metrics` 从占位响应升级为可监控的管理面机器契约，同时守住 label 基数和敏感信息边界。

## 步骤

1. 建私有 registry；2. process/build collectors；3. HTTP operation middleware；4. publish/state/discovery 指标；5. HELP/TYPE 与 gather tests；6. 运维文档/示例告警。

## 验收重点

- Prometheus parser 可解析，重复注册/并发测试通过；
- label 仅使用封闭枚举/operation ID；
- 不导出配置内容、用户名、资源名、错误文本或原始 URL；
- `/metrics` 与 Envoy raw metrics 保持职责分离。

## 进展

- 已完成：新增 `internal/metrics` 私有 registry，显式注册 build/process/Go collectors 与 HTTP、publish、Envoy admin、discovery 指标；未读取或修改 Prometheus 全局 default registry。M-CORE 持有唯一实例，并通过各领域包声明的窄 recorder interface 注入，`internal/conf`、`internal/state`、`internal/disco` 的依赖树均不含 `github.com/prometheus/*`。
- 已完成：HTTP middleware 以 `internal/api/contract.Operations` 的 OpenAPI operation ID 记录 method/status class/duration，鉴权拒绝与 panic 均在 operation 维度计数；不使用原始 URL。Publisher 仅在持久化终态后计数，并以 run 创建时间记录正面确认耗时；实现时修复了 Publisher 本地 run 未回填 `CreatedAt`、会导致确认直方图从零时间计算的隐患。
- 已完成：M-STATE `HTTPClient` 按固定只读 endpoint/result 记录请求与流式 copy 耗时；M-DISCO 输出严格三态 one-hot gauge、cache 聚合与 sync result。所有业务 label 均经封闭白名单归一化，不包含用户、namespace/Service、资源名、错误文本、配置内容或 request ID。
- 已完成运行契约与告警示例：`extra_docs/management-metrics.md`；系统设计同步补充私有 registry、依赖方向与 cardinality 边界。

## 验证证据

- `GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./internal/metrics ./internal/api ./internal/conf ./internal/state ./internal/disco ./internal/core -count=1` 全通过。
- `CC=clang CGO_ENABLED=1 GOMAXPROCS=2 GOMEMLIMIT=1024MiB go test -race -p 1 ./internal/metrics ./internal/api ./internal/conf ./internal/state ./internal/disco -count=1` 全通过。
- `GOMAXPROCS=2 GOMEMLIMIT=768MiB go vet ./internal/metrics ./internal/api ./internal/conf ./internal/state ./internal/disco ./internal/core` 通过。
- `GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1` 27.09s 全通过，maximum RSS 998588 KiB，无 swap/OOM。
- exposition 经 Prometheus `expfmt` parser 解析；测试覆盖 HELP/TYPE、更新值、label inventory、敏感内容不泄漏、并发更新、重复私有 registry 隔离及 default registry 零污染；M-CORE 组合测试确认 `/metrics` 不再返回占位响应。

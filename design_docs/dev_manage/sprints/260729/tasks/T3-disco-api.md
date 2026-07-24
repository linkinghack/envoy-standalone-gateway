# T3：Discovery API 与 OpenAPI

## 目标

把环境状态、Service 搜索和详情/快照作为稳定、可脚本消费的 REST 契约交付。

## 步骤

1. 冻结 OpenAPI schema/error；2. 实现 DiscoAPI adapter；3. M-CORE 注入 Query；4. 生成 Go/Web 类型；5. contract/API integration；6. 更新系统设计。

## 验收重点

- environment 永远 200 且显式状态；disabled/degraded 不是空成功；
- limit 默认 50/最大 200，输入严格验证；
- 响应稳定排序，不泄漏 Kubernetes resourceVersion、UID 或 client-go 类型；
- 所有新增 operation 都由唯一 composition root 实现。

## 进展

- 已完成：OpenAPI 增加 environment、Service search/detail、端口/endpoint 快照和 discovery 稳定错误枚举，Go/Web 类型均由 spec 重新生成。
- 已完成：DiscoAPI 对 environment 恒 200；disabled 409、degraded 503、Service not found 404、非法参数 400，不用空结果或 404 混淆能力状态。
- 已完成：M-CORE 组装唯一 disco.Service 并在应用 Run 生命周期启动；auto cache sync 不阻塞管理 HTTP，on 保持 fail-fast。
- 已完成：更新 M-DISCO/Console API 系统设计，明确 P1 静态快照与 P2 动态 EDS 边界。

## 验证

- OpenAPI Go/Web generation 重跑 stable diff
- `env GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./internal/api/contract ./internal/api ./internal/core ./internal/disco ./internal/config -count=1`
- `env GOMAXPROCS=2 GOMEMLIMIT=768MiB go vet ./internal/api ./internal/core ./internal/disco ./internal/config`
- `git diff --check`

以上验证均通过。

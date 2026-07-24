# T2：双视角 preview 与发布证据 API

## 目标

以 OpenAPI-first 契约交付 validation + source/resource diff，并让 publish run 可查询和重查。

## 步骤

1. IR resource diff；2. preview service；3. publish run store 查询；4. OpenAPI/handlers；5. contract/API tests 与生成 clean diff。

## 进展

- 已完成：新增 `POST /config/preview`，在当前 draft `resourceVersion` 与 effective 版本基线下生成 validation diagnostics、规范化 source diff、按 `(kind,name)` 归组的 compiled resource diff 和 preview token。
- 已完成：publish token 绑定 draft hash、effective sequence、compile mode、F7 选择和 IR version；`Publisher.PublishWithPreview` 在发布锁内再次核对 effective 基线，避免预览旧世界发布到新基线。
- 已完成：publish run 提供分页列表、详情、版本关联和 timeout recheck；公开证据统一为 `Diagnostic[]`，兼容历史字符串错误和结构化编译诊断。
- 已完成：immutable snapshot 在入库前校验源文件 hash，并从快照复编译核对 IR version，阻止 live 文件竞态造成源码与数据面不一致。
- 已完成：OpenAPI、oapi-codegen Go 类型、openapi-typescript Web 类型和 API 集成测试同步。

## 设计决策与边界

- preview 不改变 Store、版本或发布状态；invalid draft 返回 `200 ok=false` 并携带 diagnostics，便于 UI 展示完整预览证据。
- resource diff 在目标 IR 无法生成时保持空变更集，不把 effective 资源误报为 removed；source diff 仍保留解析失败前可读取的文件差异。
- 未携带 preview token 的旧发布调用保持兼容，但携带 token 的发布必须经过完整 token 与 effective 基线校验。

## 验证证据

- `go test ./internal/conf ./internal/store ./internal/api ./internal/api/contract -count=1`
- `go generate ./api`、`npm run generate`、`npm run typecheck`、Web integration tests
- `internal/conf/resource_diff_test.go`、`internal/api/config_handlers_test.go`、`internal/conf/publish_test.go` 覆盖双 diff、F7 token、publish run、timeout recheck、effective drift 与 snapshot hash。

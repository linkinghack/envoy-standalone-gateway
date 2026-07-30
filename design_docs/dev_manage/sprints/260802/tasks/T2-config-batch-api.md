# T2：原子对象 batch API

## 目标

为 Graph rename/delete/connect 等多对象变更提供一次提交、乐观并发、失败
回滚的通用配置 API。

## 步骤

1. 在 OpenAPI 增加 `/config/objects/batch` 与 typed request/response。
2. 实现 `conf.ApplyObjectBatch`，在 stage 中按 origin 应用 mutation。
3. 复用 `ReplaceDraft` 完整替换与 rollback。
4. 接入 ConfigAPI handler、CSRF、limit、错误映射。
5. 添加同文件多文档、跨文件、upsert/delete/rename、409 与故障注入测试。
6. 重新生成 Go/TypeScript API 并通过 drift 门禁。

## 验收

- batch 全有或全无；500 mutation 上限可控。
- expected resource version 不匹配不写盘。
- 未修改文档与未知对象字段保持不变。
- 单对象现有 API 行为零变化。

## 完成记录（2026-07-31）

- [x] OpenAPI 增加 typed `POST /config/objects/batch`、upsert/delete union、
  1~500 mutation 限制、typed result，并重新生成 Go/TypeScript API。
- [x] `conf.ApplyObjectBatch` 读取原有多文件/多文档 source，按现有 origin
  更新、删除或以确定文件名新增对象；未触及 source 直接复用原字节。
- [x] 所有变更只在内存 source set 中完成，最后复用一次 `ReplaceDraft`
  staging/strict load/rollback；不逐 mutation 写入 live draft。
- [x] `expectedResourceVersion` 强制必填并在 stage 前及最终 replace 时检查；
  stale 返回 409。native draft 返回带 YAML 引导语义的 409。
- [x] 重复 target、无效 envelope、缺失 delete target、空/超限 batch 均在
  commit 前拒绝；现有单对象 CRUD 未改变。
- [x] `internal/conf/object_batch_test.go` 覆盖同文件多文档、跨文件新增、
  upsert/delete、字段保留、invalid batch 回滚、stale、duplicate/limit/
  native；HTTP 测试覆盖 typed response 与 409。
- [x] `go test ./...` 与 Web 21/21 单测通过；OpenAPI contract registry 与
  两端生成产物同步。

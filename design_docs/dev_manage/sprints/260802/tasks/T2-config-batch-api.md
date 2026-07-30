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

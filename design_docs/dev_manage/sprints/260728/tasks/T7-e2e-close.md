# T7：S10 跨模块 e2e 与收口

## 目标

用真实发布确认、回滚和 stats 流量证明 FR-3.4/FR-4.2/FR-4.4/FR-4.5，并关闭 S10。

## 步骤

1. 无 bind-mount 全链路 fixture；2. publish/confirm/history/rollback；3. route/cluster stats；4. Web desktop/mobile；5. 全门禁；6. A1–A8、roadmap/index 收口。

## 进展

- 已完成：扩展 `e2e/static-managed/run.sh`，在原无 bind-mount static 托管 fixture 上加入运行模式 preview token、publish run 终态、route/cluster stats API、第二版本双 diff/compiled、线性 rollback 元数据和真实 embedded console desktop/mobile；新增 CI `e2e-s10-static` job。fixture 已移除宿主 `jq` 依赖，仅用 Python 标准库处理 JSON，提升 CI/WSL 可重复性。
- 已完成可重复的无 Docker 真实运行 fixture `e2e/s10-local/run.sh`：临时数据目录、本地 backend、实际 `esgw serve`、官方 Envoy v1.39.0 和 embedded console；同一运行先断言 `rt/echo/0` 与 `us/echo` query-layer rate 为正，再由 desktop/mobile 4 tests 完成 UI 主路径；最终五个版本保持 `parentId=0→1→2→3→4`，回滚版为 `rollbackOf=1`，真实代理流量持续可用。
- 真实联调发现并修复 static 发布确认根因：M-STATE 原先只收集 xDS `version_info`，未读取设计已冻结的 bootstrap `node.metadata["esgw.config_version"]`，导致 static publish run 永远停在 CONFIRMING；现仅识别精确 metadata key，并有 config dump 形态回归测试。
- 真实联调发现并修复运行模式根因：M-CORE 原先把 `ConfigAPI.Mode` 固定为 xDS；Configuration/Releases 也硬编码 xDS。现在 composition root 传入实际 mode，客户端省略 mode，历史证据默认使用版本记录 mode，四组合组成测试与 API 测试覆盖。
- 真实联调发现并修复回滚 UI 根因：确认文案声明覆盖草稿但请求固定 `force=false`，真实非空草稿必然 409；现明确风险文案并发送 `force=true`，成功后跟随新版本。

## 已取得证据

- 受限全仓 Go：`GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1` 全通过，22.34s，maximum RSS 433020 KiB，无 swap/OOM。
- Web：typecheck、11 Vitest、production build、默认 Playwright 9 passed/1 expected skip；Impeccable detector `[]`。
- 真实 runtime：`e2e/s10-local/run.sh` desktop/mobile 4 passed，证明 form↔YAML、preview/publish/confirm/history/rollback 与真实 Envoy；独立 `e2e/stats` 已证明两 route/cluster 独立序列。
- 无 bind-mount OCI runtime：`e2e/static-managed/run.sh` 全通过；真实 Envoy epoch 0→1、发布窗口零失败探针、管理面重启接管同一 Envoy PID、坏草稿不改 live artifact、route/cluster stats 为正、两版双 diff/compiled、异步 rollback 和 desktop/mobile 4 tests 均取得本机运行证据。
- `go vet ./...`、临时安装的 golangci-lint v2 `0 issues`、`make protocol-check`、Go/Web OpenAPI regeneration stable diff、`git diff --check` 通过。

## 收口

- T7 完成；A1–A8 全部核验，S10 可关闭。
- CI 继续由 `e2e-s10-static` 重放同一无挂载验收；golangci-lint 虽未预装，但已临时安装与 CI 同系列 v2 并运行通过。

# T0：`go test` OOM 事故排查

## 现象

全仓 `go test ./...` 执行到配置 API 的坏草稿预览用例后持续占用内存，最终导致 WSL 内核 OOM。该现象不是 Kubernetes 依赖编译带来的正常峰值，而是测试触发了业务代码中的无界错误累积。

## 根因

`internal/protocol/load.go` 的多文档 YAML 解码循环在 `yaml.v3 Decoder.Decode` 返回语法错误后记录错误并 `continue`。解码器在该错误上不再推进输入，下一轮会返回同一错误；循环因此不断向 `[]LoadError` 追加内容，直到进程或 WSL OOM。

真实触发入口是 `TestConfigPreviewReturnsDiagnosticsForInvalidFilesystemDraft`：测试写入 `kind: [broken`，配置预览经 `conf.LoadDraft` 调用 `protocol.LoadDir`，进入上述循环。

## 修复

- YAML 语法错误已足以判定当前文件剩余内容不可继续可靠解码；记录一次错误后立即退出当前文件的文档循环。
- `LoadDir` 仍继续处理目录中的其他 YAML 文件，保留“跨文件收集错误”的原有语义。
- 新增 `TestLoadDirMalformedYAMLReturns`，验证坏文件只返回一个解析错误，且同目录中的正常文件仍会加载。
- 扫描生产代码中的其他 `Decoder.Decode` 循环；`internal/conf/crud.go` 的两个循环均在非 EOF 错误时立即返回，未发现同类无界累积路径。

## 验证证据

- 底层回归：`GOMAXPROCS=2 GOMEMLIMIT=256MiB go test -p 1 ./internal/protocol -run TestLoadDirMalformedYAMLReturns -count=1`，通过，maximum RSS 109844 KiB。
- 原始触发入口：`GOMAXPROCS=2 GOMEMLIMIT=512MiB go test -p 1 ./internal/api -run '^TestConfigPreviewReturnsDiagnosticsForInvalidFilesystemDraft$' -count=1`，通过，maximum RSS 814920 KiB。
- 全仓回归：`GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./... -count=1`，30.22s 全通过，maximum RSS 937996 KiB，无 swap、无持续增长。

全仓与 API 定向测试的较高瞬时 RSS 主要来自冷缓存下编译 Envoy/Kubernetes 依赖。`GOMEMLIMIT` 是 Go runtime 的软堆目标，不是整个 `go test` 进程树的 RSS 硬上限；因此 WSL 中仍应使用 `-p 1` 和较低 `GOMAXPROCS`，并避免无约束的 `go test -race ./...`。

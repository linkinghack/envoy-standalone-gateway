# T7：修复 macOS `/proc` 单测平台耦合

## 目标

闭环 S14 全仓测试中唯一保留的 macOS 例外，同时保留 M-PROC 防 PID 复用的
进程身份检查和接管安全语义。

## 上游设计

- [../technical_design.md](../technical_design.md) §9
- [下发层设计 §5.2](../../../../system_design/260717-1-deliver-layer-design.md)

## 执行步骤

1. 将真实进程身份检查从 `supervisor.go` 拆为平台实现：Linux 保留
   `/proc/<pid>/exe` 强校验，非 Linux 返回明确不支持错误。
2. 给 `Supervisor` 增加内部身份检查函数依赖，由构造器装配真实实现，
   测试夹具注入确定结果；不改变公开构造签名。
3. 修正接管与 keep-policy 单测：
   - 已验证身份 + epoch ready 时接管且不启动新进程；
   - 已验证身份 + readiness 未确认时按 keep 策略降级且不启动新进程；
   - 身份不匹配时不接管，改走 epoch 0 新启动。
4. 增加平台测试：Linux 覆盖匹配、不匹配、已退出 PID；非 Linux 覆盖
   明确不支持错误。
5. 执行 macOS 目标包、race、全仓测试、四目标交叉构建，并在 Linux 容器
   实际运行 `/proc` 平台用例。

## 验收

- macOS 不再访问 `/proc`，原失败用例通过；
- keep-policy 用例的 detail 明确来自 readiness 未确认，消除误通过；
- Linux 仍执行真实可执行文件身份校验；
- 全仓与跨平台构建无回归。

## 进展记录

- 2026-07-28：步骤 1~4 已完成。macOS `go test -count=1 -v
  ./internal/proc`、`go test -race -count=1 ./internal/proc`、全仓
  `go test -count=1 -p 1 ./...`、`make portability-test` 均通过。
- Linux/amd64 容器执行 `docker run --rm -v "$PWD":/src -w /src
  golang:1.26 go test -count=1 -v ./internal/proc` 通过，
  `TestProcessIdentityLinux` 实际命中 `/proc` 并通过。T7 验收完成。

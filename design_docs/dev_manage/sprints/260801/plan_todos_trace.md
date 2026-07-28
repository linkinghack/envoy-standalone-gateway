# Sprint 260801 进度追踪

目标与验收见 [requirements.md](requirements.md)；技术方案见 [technical_design.md](technical_design.md)。

| Task | 内容 | 状态 | 依赖 |
|---|---|---|---|
| T1 | 配置 schema：`deliver.xds.tls` + 校验 + 非 loopback 放行 | 已完成 | — |
| T2 | ADS server TLS credentials 与握手测试 | 已完成 | T1 |
| T3 | 接入 bootstrap `UpstreamTlsContext` + 两处调用点 + golden | 已完成 | T1 |
| T4 | 测试证书材料扩充（xds-server / xds-client） | 已完成 | — |
| T5 | xDS mTLS e2e（正向 + 双向负向） | 已完成 | T2、T3、T4 |
| T6 | 文档同步（security/release/configuration + 下发层 §2.7） | 已完成 | T1~T5 接口冻结后 |
| T7 | 修复 macOS `/proc` 单测平台耦合并保留身份安全语义 | 已完成 | — |
| T8 | 修复远端 CI gRPC deprecated API lint 阻断 | 已完成 | T5 |
| T9 | 修复 macOS Bash 3.2 正式发行构建兼容性 | 已完成 | T8 |
| T10 | 1.0.0 版本面与 tag 发布流水线 | 进行中 | T9、A6 |

## 验证记录

- 2026-07-27 / T1：`go test -count=1 ./internal/config/` 通过；沙箱外全仓复核仅剩既有 macOS `/proc` 假设导致的 `internal/proc.TestSupervisorAdoptsVerifiedProcessWithoutSpawn` 失败，其余包通过；`git diff --check` 通过。配置 schema、证书/CA 前置校验及 TLS 条件化非 loopback 放行已落地，对应 A1、A2。
- 2026-07-27 / T2：沙箱外 `go test -count=1 ./internal/deliver/xds ./internal/core` 通过，`go build ./...` 与 `git diff --check` 通过。ADS 可选 TLS credentials、mTLS 客户端证书强校验、明文拒绝及 core 启动装配已落地，对应 A3 管理面侧。
- 2026-07-27 / T3：沙箱外 `go test -count=1 ./internal/deliver/xds ./internal/golden ./cmd/esgw ./internal/core` 通过，`go build ./...` 与 `git diff --check` 通过。接入 bootstrap 的 TLS transport socket、客户端身份、trusted CA、CLI/托管双路径与稳定 golden 已落地，对应 A4。
- 2026-07-28 / T4：全套测试证书重生成，新增同一 `ca.crt` 签发的 xDS
  ServerAuth/ClientAuth 身份；OpenSSL 链、EKU、DNS/IP SAN 复核通过。
  `make validate-matrix` 在 Envoy 1.37.5/1.38.3/1.39.0 的 30 个组合全部通过；
  同时修复矩阵对生成后 0600 私钥的容器读取路径。
- 2026-07-28 / T5：`make e2e-xds-mtls` 通过——真实 Envoy 经 mTLS 接入
  `0.0.0.0:18000` ADS、LDS ACK 与 S1 www/blog 200 流量成立；无证书与
  错误 CA 身份分别以 `certificate required`、`unknown certificate authority`
  被拒，esgw 均记录握手拒绝。`make e2e`、`make e2e-xds` 回归通过；新增
  Makefile target 与独立 CI job，对应 A5 与 A6 本地部分。
- 2026-07-28 / T6：security/release/configuration 与下发层设计文档同步；
  私钥明文已知限制、缓解、Kubernetes 非内建外部 Secret 逃生通道、xDS
  mTLS/换证重启与 DL3 剩余边界均如实记录。`make docs-test`、`go build ./...`
  及目标包测试通过，对应 A7。
- 2026-07-28 / 收尾：全仓 `make test` 除既有 macOS `/proc` 假设导致的
  `internal/proc.TestSupervisorAdoptsVerifiedProcessWithoutSpawn` 外通过；
  一次 `internal/conf.TestDraftWatcherPollingDetectsChangeAndStops` 时序抖动在
  `go test -count=3 ./internal/conf` 复跑三轮通过。T1~T6 本地开发与验收
  完成，远端 CI 待提交后确认。
- 2026-07-28 / T7：Supervisor 进程身份检查改为内部可注入依赖，策略单测
  不再直接依赖宿主 `/proc`；Linux 真实身份检查按 build tag 隔离并新增
  匹配/不匹配/退出 PID 平台测试，非 Linux 返回明确不支持错误。macOS
  `go test -count=1 -v ./internal/proc`、`go test -race -count=1
  ./internal/proc`、全仓 `go test -count=1 -p 1 ./...` 与
  `make portability-test` 均通过；Linux 容器实测记录见 T7 task。
- 2026-07-29 / T8：远端 run `30376081531` 的 15 个既有/新增 job 中，
  mTLS e2e、双 kind、Web、升级回滚等均通过，但 `build-test-lint` 发现
  mTLS 负向探针仍使用 gRPC 已弃用的 `DialContext`/`WithBlock`/
  `WithReturnConnectionError`。探针改用 `NewClient` 加 wait-for-ready 的
  未注册 RPC：握手成功以 `Unimplemented` 作为已连通证据，握手拒绝保留
  底层 TLS 错误。`golangci-lint run ./...` 零问题、受限全仓 Go 及
  `make e2e-xds-mtls` 全通过，待提交后的新一轮远端 CI 关闭 A6。
- 2026-07-29 / T9：在 clean `9a92bd0` 上启动 `VERSION=1.0.0` 正式构建，
  发现 macOS Bash 3.2 + `set -u` 会把无 all-in-one build arg 的空数组
  展开判为 unbound variable；Linux 新版 Bash 的 CI release job 未覆盖该
  差异。将两个始终存在的 Buildx reproducibility 参数并入数组，使其在
  两个平台均非空；`bash -n` 与 macOS 正式双构建作为发布前验收。
- 2026-07-29 / T10：发布审计发现 Helm chart 仍为 `0.1.0/dev`、raw
  manifest 仍引用 `:dev`、README 仍标记 M1。统一首发版本面为 1.0.0，
  增加含已知限制的 Release Notes 与 tag-only 发布 workflow：两次 clean
  构建逐文件复现、双架构 GHCR、草稿 Release 资产闭包通过后才转正式。
  待最终 main CI 全绿后创建 `v1.0.0` tag 并监督发布完成。

## 备注

- T2 与 T3 在 T1 schema 冻结后可并行。
- 每个 task 至少一个独立 commit；提交信息遵循仓库既有约定。

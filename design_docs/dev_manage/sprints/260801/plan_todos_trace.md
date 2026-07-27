# Sprint 260801 进度追踪

目标与验收见 [requirements.md](requirements.md)；技术方案见 [technical_design.md](technical_design.md)。

| Task | 内容 | 状态 | 依赖 |
|---|---|---|---|
| T1 | 配置 schema：`deliver.xds.tls` + 校验 + 非 loopback 放行 | 已完成 | — |
| T2 | ADS server TLS credentials 与握手测试 | 已完成 | T1 |
| T3 | 接入 bootstrap `UpstreamTlsContext` + 两处调用点 + golden | 已完成 | T1 |
| T4 | 测试证书材料扩充（xds-server / xds-client） | 已完成 | — |
| T5 | xDS mTLS e2e（正向 + 双向负向） | 已完成 | T2、T3、T4 |
| T6 | 文档同步（security/release/configuration + 下发层 §2.7） | 未开始 | T1~T5 接口冻结后 |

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

## 备注

- T2 与 T3 在 T1 schema 冻结后可并行。
- 每个 task 至少一个独立 commit；提交信息遵循仓库既有约定。

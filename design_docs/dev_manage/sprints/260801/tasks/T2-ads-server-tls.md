# T2：ADS server TLS credentials

## 目标

配置 `deliver.xds.tls` 后 ADS gRPC server 仅接受 TLS 连接；配置 `clientCAFile` 后强制校验客户端证书（mTLS）。未配置时行为逐字节不变。

## 上游设计

- [../technical_design.md](../technical_design.md) §3（单档语义、签名演进、无热加载）

## 涉及代码

- 新增 `internal/deliver/xds/tls.go`：`LoadServerTLS(certFile, keyFile, clientCAFile string) (*tls.Config, error)`（MinVersion TLS1.2；clientCAFile 非空 → `ClientAuth = RequireAndVerifyClientCert` + ClientCAs pool）。
- `internal/deliver/xds/server.go`：`NewServer(nodeID string, tlsCfg *tls.Config, log *slog.Logger)`（现状 :56 双参数 + log）；`Serve`（:184-203）按 `tlsCfg != nil` 追加 `grpc.Creds(credentials.NewTLS(tlsCfg))`。
- `internal/core/app.go:110`：`cfg.Deliver.XDS.TLS != nil` 时先 `LoadServerTLS`（失败即启动失败）再传 `NewServer`。

## 执行步骤

1. 写 `tls.go` 与 `tls_test.go`（路径错/配对错/CA 不可解析负向；正向断言 MinVersion、ClientAuth、ClientCAs 非空）。
2. 演进 `NewServer` 签名并更新 `Serve`；检索全部 `xds.NewServer` 调用点（core/app.go:110 与既有测试）同步适配。
3. core/app.go 装配 TLS（错误包装前缀 `core:` 风格与现状一致）。
4. `server_test.go` 增补握手矩阵：TLS server × {正确客户端证书，无证书，错误 CA 签名证书}；明文 server 回归。
5. 全仓 `go build ./... && go test ./internal/deliver/... ./internal/core/...`。

## 验收

- 单测全绿；明文路径既有测试零改动通过。
- 对应 requirements A3 管理面侧。

## 进展记录

- 2026-07-27：新增 `LoadServerTLS`，固定最低 TLS 1.2；配置 `clientCAFile` 时装配 client CA pool 并启用 `RequireAndVerifyClientCert`。
- 2026-07-27：`xds.Server` 接收可选 `*tls.Config`，`Serve` 仅在非 nil 时向 gRPC 注入 transport credentials，明文默认路径保持原状。
- 2026-07-27：`core.NewApp` 从 `deliver.xds.tls` 装配服务端 TLS，加载失败以 `core: load xds server TLS` 前缀终止启动并关闭已打开存储。
- 2026-07-27：覆盖 TLS 配置加载负向、TLS/mTLS 参数、可信/缺失/错误 CA 客户端握手矩阵、TLS server 拒绝明文 ADS、core 启动失败路径。
- 2026-07-27：沙箱外 `go test -count=1 ./internal/deliver/xds ./internal/core` 通过；`go build ./...` 与 `git diff --check` 通过。

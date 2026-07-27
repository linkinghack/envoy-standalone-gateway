# T3：接入 bootstrap `UpstreamTlsContext`

## 目标

配置 tls 时，接入 bootstrap 的 `esgw_xds` cluster 渲染 `transport_socket: UpstreamTlsContext`（含客户端证书与 trusted CA）；`esgw bootstrap` 导出与托管落盘两路径产物一致；明文 golden 不变、新增 tls golden。

## 上游设计

- [../technical_design.md](../technical_design.md) §4（BootstrapTLSOpts、字段取值表：bootstrap 的客户端身份来自 `tls.clientCertFile/clientKeyFile`，信任锚 = `caFile ?? clientCAFile`）

## 涉及代码

- `internal/deliver/xds/bootstrap.go`：`BootstrapOpts` 增加 `TLS *BootstrapTLSOpts`；`buildBootstrap` 在 `TLS != nil` 时为 cluster 设置 `TransportSocket`（`UpstreamTlsContext`：`TlsCertificates`（客户端证书非空时）+ `ValidationContext.TrustedCa.Filename`）。保持纯函数、PGV `Validate()` 自检、确定性 YAML 管线不动。
- 调用点装配：`cmd/esgw/bootstrap.go`（runBootstrap 中 `xds.BootstrapOpts{...}`）与 `internal/core/app.go:386`（buildSupervisor）——按 technical_design §4 取值表从 `cfg.Deliver.XDS.TLS` 装配。

## 执行步骤

1. 改 `BootstrapOpts` + `buildBootstrap`；`bootstrap_test.go` 增补 tls 渲染断言（transport_socket 存在、文件名正确、明文时无 transport_socket）。
2. 更新两处调用点。
3. 新增 golden `testdata/bootstrap-xds-tls/`（esgw.yaml + want-bootstrap.yaml），接入既有 golden 测试机制（参照 `testdata/bootstrap-xds/` 的接线）；确认明文 golden 逐字节不变。

## 验收

- `go test ./internal/deliver/xds/` 全绿（含新 golden）；`esgw bootstrap` 手工导出与 golden 一致。
- 对应 requirements A4。

## 进展记录

- 2026-07-27：`BootstrapOpts` 增加可选 `BootstrapTLSOpts`；TLS 启用时为 `esgw_xds` cluster 渲染 `envoy.transport_sockets.tls` 与 `UpstreamTlsContext`。
- 2026-07-27：server-auth-only TLS 仅渲染 trusted CA；mTLS 额外渲染独立的客户端证书/私钥文件，且库入口校验 CA 必填和客户端身份成对约束。
- 2026-07-27：`esgw bootstrap` 与 `core.buildSupervisor` 均按 `caFile ?? clientCAFile` 和 `clientCertFile/clientKeyFile` 装配；CLI 与托管路径测试均断言 TLS 材料进入产物。
- 2026-07-27：新增 `testdata/bootstrap-xds-tls` golden；既有 `bootstrap-xds` 明文 golden 字节不变，PGV/确定性渲染管线保持原状。
- 2026-07-27：沙箱外 `go test -count=1 ./internal/deliver/xds ./internal/golden ./cmd/esgw ./internal/core` 通过；`go build ./...` 与 `git diff --check` 通过。

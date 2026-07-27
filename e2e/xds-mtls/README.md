# e2e/xds-mtls — 非 loopback ADS mTLS

该场景启动 esgw、真实 Envoy 与 S1 的两个 HTTP 后端。esgw ADS 监听
`0.0.0.0:18000`，Envoy 使用 `esgw bootstrap` 导出的
`UpstreamTlsContext`，携带 `xds-client` 身份并校验 `xds-server`。

断言包括：

- Envoy 经 mTLS 建立 ADS 长连接，LDS ACK 可见且 S1 的 www/blog 真实流量为
  200；
- 不携带客户端证书的 gRPC/TLS 连接被拒；
- 携带独立 `client-ca.crt` 签发身份的连接被拒；
- 两类握手失败均能在 esgw 日志中观测。

运行：

```sh
make e2e-xds-mtls
```

依赖 Docker、Go 与 curl。脚本按 Docker server 架构交叉编译容器内 esgw，
默认使用 `internal/version.EnvoyMatrixVersions` 的最新版本。宿主端口可通过
`E2E_HTTP_PORT`、`E2E_HTTPS_PORT`、`E2E_ADMIN_PORT`、`E2E_XDS_PORT`
覆盖；所有服务退出时由脚本清理。

# T5：xDS mTLS e2e

## 目标

真实 Envoy 以 mTLS 接入非 loopback ADS 的端到端验证：正向流量断言 + 两类负向接入拒绝。

## 上游设计

- [../technical_design.md](../technical_design.md) §6
- 参照：`e2e/xds/`（目录结构、run.sh 断言风格、Makefile 接线）

## 执行步骤

1. 新建 `e2e/xds-mtls/`（Dockerfile、docker-compose.yaml、esgw.yaml、run.sh、README.md，结构对齐 `e2e/xds/`）：
   - esgw.yaml：`deliver.xds.listen: 0.0.0.0:18000` + `tls: {certFile, keyFile, clientCAFile, caFile}`（挂载 `testdata/certs` 的 xds-server/xds-client/ca）；
   - Envoy 侧使用 T3 导出的 mTLS bootstrap。
2. run.sh 断言：
   - 正向：ADS 建立连接 → 发布 S1 级场景 → 真实流量 200；
   - 负向 1：无客户端证书的 bootstrap/探测连接被拒，esgw 日志可见握手失败；
   - 负向 2：错误 CA 签名的客户端证书被拒。
3. `Makefile` 增加 `e2e-xds-mtls` target 并接入 e2e 聚合目标与 CI job（对齐 `e2e-xds` 的既有接线）。
4. 本地 `make e2e-xds-mtls` 通过后，跑全量 `make e2e` 确认零回归。

## 验收

- 本地 e2e 全断言通过；远端 CI 绿（requirements A5、A6）。
- macOS 宿主注意 S13/T9 的架构教训：容器内二进制须按 Docker server 架构交叉编译（复用既有 e2e 的构建方式，不从宿主机复制 `bin/esgw`）。

## 进展记录

- 2026-07-28：新增 `e2e/xds-mtls/`，复用 S1 输入与共享网络命名空间，
  ADS 实际监听 `0.0.0.0:18000`；真实 Envoy 使用导出的
  `UpstreamTlsContext`、`xds-client` 身份及 `ca.crt` 信任锚完成接入。
- 新增宿主 gRPC/TLS 探针：无客户端证书明确返回 `certificate required`；
  强制发送由错误 CA 签发的身份明确返回 `unknown certificate authority`。
  xDS transport credentials 增加服务端握手拒绝日志，两个负向结果均可在
  esgw 日志观测。
- `Makefile` 已增加 `e2e-xds-mtls`，CI 增加独立 job。macOS 本地
  `make e2e-xds-mtls`、`make e2e`、`make e2e-xds` 全部通过；远端 CI
  由提交后的 job 复核。T5 完成。

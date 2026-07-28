# T8：远端 CI gRPC lint 阻断

## 背景

S14 首次远端 CI run `30376081531` 在当前 mTLS 功能、真实 Envoy、Web、
Kubernetes、升级回滚等 job 通过后，`build-test-lint` 被 staticcheck
`SA1019` 阻断。唯一产品代码问题位于 `e2e/xds-mtls/probe/main.go`：
负向握手探针使用了 gRPC 1.x 保留但已弃用的阻塞拨号 API。

## 修复

- 使用 `grpc.NewClient` 创建通道；
- 发起 wait-for-ready 的未注册 unary RPC，强制真实建连和 TLS 握手；
- RPC 成功或返回 `codes.Unimplemented` 均证明 TLS 通道已建立；
- 客户端证书缺失或由错误 CA 签发时，连接持续重试至探针 deadline，
  并保留 gRPC `latest balancer error` 中的底层 TLS 拒绝原因；
- 不添加 staticcheck 忽略，不降低 mTLS 负向断言。

## 验收

- `golangci-lint run ./...`：`0 issues`；
- `GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -count=1 -p 1 ./...`：通过；
- `make e2e-xds-mtls`：真实 Envoy mTLS/流量通过，无证书与错误 CA
  分别以 `certificate required`、`unknown certificate authority` 拒绝；
- `git diff --check`：通过；
- 提交后复跑远端 CI，全部 job 绿色后关闭 S14 A6。

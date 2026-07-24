# T2：client-go 探测与 Service/EndpointSlice 缓存

## 目标

实现 in-cluster 探测、最小权限自检和只读 discovery cache，为 API 提供稳定候选与端点快照。

## 步骤

1. 引入锁定版本 client-go；2. 实现 auto/on/off detector；3. 组装 cluster/per-namespace informer；4. 映射 Service/EndpointSlice；5. 状态/stale/reconnect；6. fake client、race 与规模基线。

## 验收重点

- 只 watch Services 与 EndpointSlices；API 搜索不直连 apiserver；
- named/unnamed port、ready、dual-stack、headless、零端点和删除/重建均覆盖；
- `on` fail-fast，`auto` 在真实 Pod 信号下失败为 degraded，非 k8s 静默 disabled；
- client-go import 仅存在于 `internal/disco`。

## 进展

- 已完成：锁定与 Kubernetes 1.34 对齐的 client-go v0.34.1，仅 `internal/disco` 导入 k8s 类型。
- 已完成：auto/on/off detector、ServiceAccount/in-cluster client、Service/EndpointSlice `limit=1` 权限自检；auto 非 k8s disabled、auto 集群故障 degraded、on fail-fast。
- 已完成：全集群或 per-namespace informer、cache sync、watch stale/recovery、稳定候选/详情/快照查询；浏览器查询不直连 apiserver。
- 已完成：named/unnamed port、错误端口不危险回退、ready/unknown、dual-stack、headless、去重排序、namespace 过滤和 watch update 测试。

## 验证

- `env GOMAXPROCS=2 GOMEMLIMIT=768MiB go test -p 1 ./internal/disco ./internal/config -count=1`
- `CC=clang CGO_ENABLED=1 GOMAXPROCS=2 GOMEMLIMIT=1024MiB go test -race -p 1 ./internal/disco -count=1`
- `env GOMAXPROCS=2 GOMEMLIMIT=768MiB go vet ./internal/disco ./internal/config`
- compile/conf/deliver `go list -deps` 不含 `k8s.io/*`

以上验证均通过。

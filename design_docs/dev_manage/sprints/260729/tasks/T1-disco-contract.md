# T1：Discovery 配置、状态与领域契约

## 目标

建立不依赖 client-go 的 M-DISCO 配置和领域边界，使后续探测、缓存、API 与 UI 能在不向编译/协议层泄漏 Kubernetes 类型的前提下并行演进。

## 步骤

1. 扩展 `esgw.yaml` strict config/default/validation；2. 新建 `internal/disco` 值对象、状态与 Query 接口；3. 实现 disabled query；4. 冻结稳定排序、错误码和 limit；5. 加非 k8s 零行为与 import 边界测试。

## 关键约束

- `enabled=auto|on|off`，默认 auto；namespace 去重排序且严格校验；
- 本任务不引入 client-go、不访问网络、不注入 `compile.EndpointSource`；
- disabled query 必须显式返回状态/typed error，不能用空列表伪装成功；
- 值对象只引用标准库和 `internal/protocol.Endpoint`。

## 进展

- 已完成：`esgw.yaml` 增加 `disco.enabled/namespaces/resyncInterval/cacheSyncTimeout`，默认值、枚举、DNS label、去重排序和正时长均由 strict config 覆盖。
- 已完成：新增平台中立 Query/Status/ServiceCandidate/ServiceDetail/EndpointSnapshot、稳定 reason/error code、search limit 和排序助手；disabled query 明确失败，不用空数据伪装成功。
- 已完成：本任务未引入 client-go、网络调用或 `compile.EndpointSource`；compile/conf/deliver 依赖树无 `k8s.io/*`。

## 验证

- `env GOMAXPROCS=2 GOMEMLIMIT=512MiB go test -p 1 ./internal/config ./internal/disco -count=1`
- `go list -deps ./internal/compile ./internal/conf ./internal/deliver/...` 不含 `k8s.io/`
- `git diff --check`

以上验证均通过。

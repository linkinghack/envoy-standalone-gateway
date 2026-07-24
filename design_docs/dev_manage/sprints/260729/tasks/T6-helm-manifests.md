# T6：T3a manifests 与 Helm chart

## 目标

交付无 CRD、最小权限、安全默认的 Kubernetes 双容器安装物。

## 步骤

1. raw manifests；2. chart/values/schema；3. ConfigMap/bootstrap；4. RBAC cluster/namespace 两形态；5. probes/resources/security/PDB/NetworkPolicy；6. lint/template/static policy tests；7. 用户文档。

## 验收重点

- 默认 T3a 同 Pod esgw+Envoy，admin 仅 loopback；
- RBAC 仅 Service/EndpointSlice `get/list/watch`；
- 无 CRD、无 Secret/Pod/Node 权限；
- helm lint/template、values schema、kubeconform 与 deterministic render 通过。

## 进展

- 已完成 Helm chart：`packaging/helm/esgw` 默认渲染 T3a 同 Pod `esgw` + 官方 Envoy v1.39.0 双容器；ADS 与 admin 固定 Pod loopback，management/gateway 使用独立 Service。ConfigMap 同时提供 strict `esgw.yaml`、经官方 Envoy `--mode validate` 的 bootstrap 与可选初始协议。
- 已完成数据真源初始化与持久化语义：non-root initContainer 只在数据卷没有 `native.yaml` 和 `config.d/*.yaml|*.yml` 时复制初始协议，不覆盖控制台修改；默认 `emptyDir` 明示仅供 smoke。PVC 模式强制单副本并使用 `Recreate`，避免升级时短暂双 writer 访问 SQLite/文件真源；支持 existingClaim。
- 已完成最小 RBAC：cluster-wide 仅生成 Service/EndpointSlice `get/list/watch` ClusterRole/Binding；namespace 白名单逐 namespace 生成 Role/Binding 且无 cluster RBAC；`disco.enabled=off` 不生成 RBAC并关闭 ServiceAccount token automount。无 Pod/Node/Secret/ConfigMap 权限，无 CRD。
- 已完成安全/运维默认：Pod non-root UID/GID 65532、RuntimeDefault seccomp；init/esgw/Envoy 均 `allowPrivilegeEscalation=false`、只读根文件系统、drop ALL、requests/limits；写路径仅 data/run/tmp volume；双容器 startup/readiness/liveness probes；可选 PDB、PVC、bootstrap Secret 与仅 ingress NetworkPolicy。官方 Envoy 镜像缺 curl 的真实差异已通过 Bash `/dev/tcp` probe 适配。
- 已完成 raw manifest：`packaging/kubernetes/raw/esgw.yaml` 是 namespace `esgw` 的默认确定性 render；文档要求替换 `:dev` 镜像占位。新增用户文档 `docs/kubernetes.md` 与 chart README，说明密码 Secret、PVC、RBAC、NetworkPolicy、静态快照和 raw 边界。
- 已完成 CI/工程门禁：`make kubernetes-test` 固定 Helm 3.19.0、kubeconform 0.7.0、Envoy 1.39.0，覆盖默认/scoped/off/PVC+PDB+NetworkPolicy+Secret/全拒绝 NetworkPolicy 分支，以及非法 namespace、弱密码、密码来源冲突、PVC 多副本、缺 ServiceAccount、未知 values 等负例。

## 验证证据

- Helm lint 与 values schema 通过；默认 render 两次字节级一致，raw clean-diff 通过。
- 结构化 policy checker 验证只含原生资源、双容器、安全上下文、requests/limits/probes、无 hostPath/host namespace、admin loopback、独立 Service、最小 RBAC、off 零 token、PVC `Recreate` 和 NetworkPolicy ingress 边界。
- kubeconform strict Kubernetes 1.34：默认 7、namespace scoped 9、off 5、features 11、locked NetworkPolicy 8 个资源全部 Valid，0 Invalid/Errors/Skipped。
- Chart 内 Envoy bootstrap 使用官方 `envoyproxy/envoy:v1.39.0` non-root 执行 `--mode validate`，configuration OK。
- `make docs-test` 与 `git diff --check` 通过。

## 收口

- T6 完成。这里的 manifest/template/schema 证据不替代真实 apiserver/EndpointSlice/Envoy 运行证据；双版本 kind 安装、发现、快照发布与代理流量继续由 T7 完成。

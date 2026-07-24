# Kubernetes 部署

Kubernetes 默认采用 T3a 同 Pod 双容器：`esgw` 负责管理 API、控制台、配置与 ADS，官方 Envoy sidecar 承载代理流量。ADS `127.0.0.1:18000` 与 Envoy admin `127.0.0.1:9901` 不离开 Pod；Service 只暴露 management `8080` 和 gateway `10080`。

## Helm 安装

先构建并推送 `packaging/docker/Dockerfile.esgw` 对应镜像，或使用已有发行镜像。源码环境示例：

```sh
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.repository=ghcr.io/linkinghack/envoy-standalone-gateway \
  --set image.tag=dev
kubectl -n esgw rollout status deployment/esgw-esgw
kubectl -n esgw port-forward service/esgw-esgw 8080:8080
```

浏览 <http://127.0.0.1:8080/> 完成首个管理员初始化。management Service 同时包含匿名 `/metrics`，默认保持 ClusterIP；不要将它直接暴露到不可信网络。

## 生产最小配置

默认 `emptyDir` 只适合 smoke，Pod 替换会丢失配置、账户、证书与历史。生产至少启用 PVC，并用预创建 Secret 注入首次管理员密码：

```sh
kubectl create namespace esgw
kubectl -n esgw create secret generic esgw-bootstrap \
  --from-literal=initial-admin-password='replace-with-a-strong-password'
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw \
  --set image.tag=dev \
  --set persistence.enabled=true \
  --set persistence.size=10Gi \
  --set bootstrap.existingSecret=esgw-bootstrap \
  --set podDisruptionBudget.enabled=true
```

持久化管理面固定单副本，并使用 `Recreate` 升级策略：当前文件真源与 SQLite 不是多写共享控制面，升级时不能短暂出现两个 PVC writer。可用性依赖 Envoy 数据面与 Pod 调度；多副本管理 T3b 属 P2。

## Service 发现权限

默认 `disco.enabled=auto`、`disco.namespaces=[]` 使用 cluster-wide Service/EndpointSlice `get/list/watch`。限制到指定 namespace 时，Chart 只在这些 namespace 创建 Role/RoleBinding：

```sh
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.tag=dev \
  --set-json 'disco.namespaces=["application-a","application-b"]'
```

Chart 不申请 Pod、Node、Secret、ConfigMap 或写权限。`disco.enabled=off` 不生成 RBAC，并关闭 ServiceAccount token automount。

发现只用于控制台的一次性静态端点快照：选择 Service/port 后，当前 ready endpoints 写入 Upstream `spec.endpoints`；后续 Kubernetes 变化不会自动修改配置。

## Raw manifests

不使用 Helm 时可应用默认确定性渲染：

```sh
kubectl create namespace esgw
# 将开发镜像占位替换为已发布或已加载到集群节点的镜像。
sed -i 's#ghcr.io/linkinghack/envoy-standalone-gateway:dev#your-registry/esgw:your-tag#' packaging/kubernetes/raw/esgw.yaml
kubectl apply -f packaging/kubernetes/raw/esgw.yaml
```

raw 默认使用 `emptyDir`、`:dev` 镜像占位且不包含密码 Secret，适合替换镜像后的验证安装。生产安装推荐 Helm，以便显式配置 PVC、已有 Secret、namespace RBAC、PDB 与 NetworkPolicy。

完整 values 和安全边界见 [`packaging/helm/esgw/README.md`](../packaging/helm/esgw/README.md)。

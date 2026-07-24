# Envoy Standalone Gateway Helm chart

This chart installs the supported T3a topology: one Pod contains an `esgw` management container and an official Envoy sidecar. ADS and Envoy admin traffic stay on Pod loopback. The chart creates only native Kubernetes resources and never installs CRDs.

## Install

```sh
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.tag=dev
kubectl -n esgw rollout status deployment/esgw-esgw
kubectl -n esgw port-forward service/esgw-esgw 8080:8080
```

If no initial password is configured, complete bootstrap at <http://127.0.0.1:8080/> within 30 minutes. For unattended installation, prefer an existing Secret:

```sh
kubectl -n esgw create secret generic esgw-bootstrap \
  --from-literal=initial-admin-password='replace-with-a-strong-password'
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.tag=dev \
  --set bootstrap.existingSecret=esgw-bootstrap
```

`bootstrap.initialAdminPassword` is a convenience value that renders a Secret into Helm release state; do not use it where release metadata is visible to untrusted users.

## Persistence

The default `emptyDir` is for smoke tests and loses configuration, accounts, certificates and release history when the Pod is replaced. Production installations should enable a PVC:

```sh
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.tag=dev \
  --set persistence.enabled=true \
  --set persistence.size=10Gi
```

Persistent mode is intentionally single-replica because SQLite and the file source are not a shared multi-writer control plane. It uses the `Recreate` strategy so an upgrade cannot briefly run two writers against the same PVC. T3b/multi-replica management is P2. The initial protocol ConfigMap is copied only when the data volume has neither `native.yaml` nor `config.d/*.yaml|*.yml`; Pod replacement therefore never overwrites console changes.

## Discovery and RBAC

- `disco.enabled=auto` and `disco.namespaces=[]` render one ClusterRole/Binding for Service and EndpointSlice `get/list/watch`.
- A non-empty namespace list renders one Role/Binding in each listed namespace and no cluster-scoped RBAC.
- `disco.enabled=off` renders no discovery RBAC and disables ServiceAccount token automount.

```sh
helm upgrade --install esgw ./packaging/helm/esgw \
  --namespace esgw --create-namespace \
  --set image.tag=dev \
  --set-json 'disco.namespaces=["application-a","application-b"]'
```

The release identity that runs Helm must be allowed to create Role/RoleBinding objects in every selected namespace.

## Exposure and NetworkPolicy

Management and gateway listeners use separate Services. `/metrics` shares the management Service and is anonymous by design, so do not expose that Service publicly. The optional NetworkPolicy controls ingress only; workload egress remains available for Kubernetes API, DNS and user-configured upstreams.

```yaml
networkPolicy:
  enabled: true
  ingress:
    managementFrom:
      - namespaceSelector:
          matchLabels: {kubernetes.io/metadata.name: monitoring}
    gatewayFrom:
      - namespaceSelector:
          matchLabels: {kubernetes.io/metadata.name: ingress}
```

Empty `managementFrom` or `gatewayFrom` denies that ingress class when the NetworkPolicy is enabled.

## Raw manifests and validation

`packaging/kubernetes/raw/esgw.yaml` is the deterministic default chart render for namespace `esgw`:

```sh
kubectl create namespace esgw
# Replace the development image with a published tag or locally loaded image.
sed -i 's#ghcr.io/linkinghack/envoy-standalone-gateway:dev#your-registry/esgw:your-tag#' packaging/kubernetes/raw/esgw.yaml
kubectl apply -f packaging/kubernetes/raw/esgw.yaml
```

Run `make kubernetes-test` to execute pinned Helm lint/template, values schema negative cases, deterministic render comparison, structured RBAC/security policy checks, kubeconform, Envoy bootstrap validation and raw manifest clean-diff.

# kind Kubernetes runtime e2e

`run.sh` provides S11's runtime evidence against pinned Kubernetes 1.33.12 and 1.34.8 kind nodes. It builds the embedded console and local non-root images, installs the Helm chart with a dynamically provisioned `standard` PVC, and proves the following chain against a real apiserver, controller-created EndpointSlice, sidecar Envoy, and embedded console:

1. cluster-wide Service/EndpointSlice discovery reaches `active` and exposes the `shop/backend` candidate and resolved target port;
2. Playwright selects that Service in the Upstream snapshot helper and saves only static `endpoints`;
3. API preview and publish reach `EFFECTIVE` through Envoy `config_dump`, then real gateway traffic reaches the backend;
4. management Prometheus metrics expose discovery, HTTP, publish, and Envoy-admin instrumentation without mixing raw `envoy_*` series;
5. a Helm image upgrade uses a consistent PVC snapshot, then a paired `helm rollback` + PVC restore returns to the old image while preserving authentication, draft/version evidence and traffic;
6. a Deployment restart creates a new Pod while the PVC preserves authentication, draft/version evidence, published xDS state, discovery, and proxy traffic.

## Run

Linux amd64, Docker, `kubectl`, Go, Node/npm, and Playwright Chromium are required. The script downloads checksum-pinned kind v0.32.0 and Helm v3.19.0 into `${XDG_CACHE_HOME:-$HOME/.cache}/esgw-kind-e2e`.

CI installs Chromium system dependencies with Playwright. A local extracted dependency root may be supplied through `ESGW_PLAYWRIGHT_LIBS`; the runner also recognizes the repository's `/tmp/esgw-playwright-libs-*` fixture convention.

```bash
make e2e-kind
```

Run one CI matrix entry with:

```bash
ESGW_KIND_VERSION=1.34.8 make e2e-kind
```

The runner always deletes its cluster. On failure it first prints Pods, Services, PVCs, EndpointSlices, Deployment/Pod descriptions, container logs, events, and port-forward logs.

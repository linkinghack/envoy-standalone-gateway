#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
kind_version=v0.32.0
kind_sha256=50030de23cf40a18505f20426f6a8506bedf13c6e509244bd1fa9463721b0f54
helm_version=v3.19.0
helm_sha256=a7f81ce08007091b86d8bd696eb4d86b8d0f2e1b9f6c714be62f82f96a594496
envoy_source_image=envoyproxy/envoy:v1.39.0
envoy_image=envoy-kind:e2e
gateway_image=esgw-kind:e2e
gateway_upgrade_image=esgw-kind:e2e-upgrade
backend_image=esgw-kind-backend:e2e
admin_password=kind-e2e-password
playwright_libs=${ESGW_PLAYWRIGHT_LIBS:-}
cache_dir=${XDG_CACHE_HOME:-$HOME/.cache}/esgw-kind-e2e
tmp=$(mktemp -d /tmp/esgw-kind-e2e.XXXXXX)
current_cluster=
current_dir=
forward_pids=()

matrix_versions=$(sed -n 's/.*KubernetesMatrixVersions = \[\]string{\(.*\)}/\1/p' "$root/internal/version/kubernetes.go" \
	| tr -d ' "' | tr ',' ' ')
[[ -n "$matrix_versions" ]] || { echo "kind e2e: no Kubernetes versions resolved from internal/version/kubernetes.go" >&2; exit 1; }
matrix=(
	"1.33.12|kindest/node:v1.33.12@sha256:3f5c8443c620245e4d355cfe09e96a91ead32ceaa569d3f1ca9edf0cb2fe2ff4"
	"1.34.8|kindest/node:v1.34.8@sha256:02722c2dedddcfc00febf5d27fbeb9b7b2c14294c82109ff4a85d89ac9ba3256"
)
for version in $matrix_versions; do
	match=false
	for entry in "${matrix[@]}"; do
		[[ ${entry%%|*} == "$version" ]] && match=true
	done
	[[ "$match" == true ]] || { echo "kind e2e: missing pinned node image for Kubernetes $version" >&2; exit 1; }
done
for entry in "${matrix[@]}"; do
	match=false
	for version in $matrix_versions; do
		[[ ${entry%%|*} == "$version" ]] && match=true
	done
	[[ "$match" == true ]] || { echo "kind e2e: pinned node image is outside KubernetesMatrixVersions: ${entry%%|*}" >&2; exit 1; }
done

for dependency in curl docker kubectl node npm python3 sha256sum tar; do
	command -v "$dependency" >/dev/null || { echo "kind e2e: missing dependency: $dependency" >&2; exit 2; }
done
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || {
	echo "kind e2e: the pinned tool checksums currently support Linux amd64 only" >&2
	exit 2
}

mkdir -p "$cache_dir"
if [[ -z "$playwright_libs" ]]; then
	for candidate in /tmp/esgw-playwright-libs-*/root/usr/lib/x86_64-linux-gnu; do
		if [[ -f "$candidate/libnspr4.so" ]]; then
			playwright_libs=$candidate
			break
		fi
	done
fi

install_tool() {
	local target=$1
	local url=$2
	local checksum=$3
	local archive_member=${4:-}
	local stamp="${target}.source-sha256"
	if [[ -x "$target" && -f "$stamp" && $(cat "$stamp") == "$checksum" ]]; then
		return
	fi
	local download="$tmp/$(basename "$url")"
	curl -fsSL --retry 3 -o "$download" "$url"
	printf '%s  %s\n' "$checksum" "$download" | sha256sum -c -
	if [[ -n "$archive_member" ]]; then
		tar -xzf "$download" -C "$tmp" "$archive_member"
		install -m 0755 "$tmp/$archive_member" "$target"
	else
		install -m 0755 "$download" "$target"
	fi
	printf '%s\n' "$checksum" >"$stamp"
}

kind_bin="$cache_dir/kind-${kind_version}"
helm_bin="$cache_dir/helm-${helm_version}"
install_tool "$kind_bin" "https://github.com/kubernetes-sigs/kind/releases/download/${kind_version}/kind-linux-amd64" "$kind_sha256"
install_tool "$helm_bin" "https://get.helm.sh/helm-${helm_version}-linux-amd64.tar.gz" "$helm_sha256" linux-amd64/helm

stop_forwards() {
	local pid
	for pid in "${forward_pids[@]:-}"; do
		kill "$pid" >/dev/null 2>&1 || true
	done
	for pid in "${forward_pids[@]:-}"; do
		wait "$pid" >/dev/null 2>&1 || true
	done
	forward_pids=()
}

diagnostics() {
	[[ -n "$current_cluster" ]] || return 0
	echo "=== kind diagnostics: ${current_cluster}" >&2
	if [[ -n ${cookie:-} && -n ${api_port:-} && -d ${current_dir:-} ]]; then
		api_get /status/summary "$current_dir/status-summary.json" || true
		if [[ -f "$current_dir/status-summary.json" ]]; then
			echo "=== data-plane version status" >&2
			cat "$current_dir/status-summary.json" >&2
		fi
	fi
	local envoy_pod
	envoy_pod=$(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}' 2>/dev/null || true)
	if [[ -n "$envoy_pod" ]]; then
		kubectl -n esgw exec "$envoy_pod" -c envoy -- /usr/bin/bash -ec \
			"exec 3<>/dev/tcp/127.0.0.1/9901; printf 'GET /config_dump?include_eds HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\nConnection: close\\r\\n\\r\\n' >&3; cat <&3" \
			>"$current_dir/config-dump.http" 2>&1 || true
		echo "=== Envoy config dump version_info values" >&2
		python3 - "$current_dir/config-dump.http" <<'PY' >&2 || true
import re
import sys

payload = open(sys.argv[1], encoding="utf-8", errors="replace").read()
for value in sorted(set(re.findall(r'"version_info"\s*:\s*"([^"]*)"', payload))):
    print(repr(value))
PY
	fi
	kubectl get pods,svc,pvc,endpointslice -A -o wide >&2 || true
	kubectl -n esgw describe deployment esgw-esgw >&2 || true
	kubectl -n esgw describe pod -l app.kubernetes.io/instance=esgw >&2 || true
	kubectl -n esgw logs deployment/esgw-esgw -c esgw --tail=180 >&2 || true
	kubectl -n esgw logs deployment/esgw-esgw -c envoy --tail=180 >&2 || true
	kubectl -n shop logs deployment/backend --tail=80 >&2 || true
	kubectl get events -A --sort-by=.lastTimestamp | tail -100 >&2 || true
	for log in "$current_dir"/port-forward-*.log; do
		[[ -f "$log" ]] || continue
		echo "=== $(basename "$log")" >&2
		cat "$log" >&2
	done
}

cleanup() {
	local status=$?
	if [[ $status -ne 0 ]]; then
		diagnostics
	fi
	stop_forwards
	if [[ -n "$current_cluster" ]]; then
		"$kind_bin" delete cluster --name "$current_cluster" >/dev/null 2>&1 || true
	fi
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

json_get() {
	local file=$1
	local path=$2
	python3 - "$file" "$path" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    value = json.load(source)
for segment in sys.argv[2].split("."):
    value = value[int(segment)] if isinstance(value, list) else value[segment]
print(value)
PY
}

free_port() {
	python3 - <<'PY'
import socket

with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    print(listener.getsockname()[1])
PY
}

echo "=== build embedded console and pinned e2e images"
if [[ ! -d "$root/web/node_modules" ]]; then
	make -C "$root" web-install
fi
make -C "$root" web-build
gateway_context="$tmp/gateway-image"
mkdir -p "$gateway_context/rootfs/var/lib/esgw/config.d" "$gateway_context/rootfs/var/lib/esgw/envoy" \
	"$gateway_context/rootfs/var/lib/esgw/run" "$gateway_context/rootfs/run/esgw" "$gateway_context/rootfs/etc/esgw"
env GOMAXPROCS=2 GOMEMLIMIT=768MiB CGO_ENABLED=0 go build -trimpath \
	-ldflags='-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=kind-e2e' \
	-o "$gateway_context/esgw" "$root/cmd/esgw"
cp "$root/packaging/docker/esgw.yaml" "$gateway_context/esgw.yaml"
cp "$root/packaging/docker/Dockerfile.esgw-prebuilt" "$gateway_context/Dockerfile"
docker build --progress=plain --platform linux/amd64 --provenance=false -t "$gateway_image" "$gateway_context"
env GOMAXPROCS=2 GOMEMLIMIT=768MiB CGO_ENABLED=0 go build -trimpath \
	-ldflags='-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=kind-e2e-upgrade' \
	-o "$gateway_context/esgw" "$root/cmd/esgw"
docker build --progress=plain --platform linux/amd64 --provenance=false -t "$gateway_upgrade_image" "$gateway_context"
env GOMAXPROCS=2 GOMEMLIMIT=512MiB CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o "$tmp/backend" "$root/e2e/kind/backend"
cp "$root/e2e/kind/backend/Dockerfile" "$tmp/Dockerfile.backend"
docker build --progress=plain --platform linux/amd64 --provenance=false -f "$tmp/Dockerfile.backend" -t "$backend_image" "$tmp"
docker image inspect "$envoy_source_image" >/dev/null 2>&1 || docker pull "$envoy_source_image"
printf 'FROM %s\n' "$envoy_source_image" >"$tmp/Dockerfile.envoy"
docker build --progress=plain --platform linux/amd64 --provenance=false -f "$tmp/Dockerfile.envoy" -t "$envoy_image" "$tmp"

selected_matrix=("${matrix[@]}")
if [[ -n ${ESGW_KIND_VERSION:-} ]]; then
	selected_matrix=()
	for entry in "${matrix[@]}"; do
		if [[ ${entry%%|*} == "$ESGW_KIND_VERSION" ]]; then
			selected_matrix+=("$entry")
		fi
	done
	[[ ${#selected_matrix[@]} -eq 1 ]] || { echo "kind e2e: unsupported ESGW_KIND_VERSION=$ESGW_KIND_VERSION" >&2; exit 2; }
fi

api_get() {
	local path=$1
	local output=$2
	curl --noproxy '*' --max-time 10 -fsS -b "$cookie" "http://127.0.0.1:${api_port}/api/v1${path}" >"$output"
}

api_post() {
	local path=$1
	local payload=$2
	local output=$3
	curl --noproxy '*' --max-time 15 -fsS -b "$cookie" \
		-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
		--data-binary "@$payload" "http://127.0.0.1:${api_port}/api/v1${path}" >"$output"
}

start_forwards() {
	stop_forwards
	api_port=$(free_port)
	gateway_port=$(free_port)
	kubectl -n esgw port-forward service/esgw-esgw "${api_port}:8080" >"$current_dir/port-forward-api.log" 2>&1 &
	forward_pids+=("$!")
	kubectl -n esgw port-forward service/esgw-esgw-gateway "${gateway_port}:10080" >"$current_dir/port-forward-gateway.log" 2>&1 &
	forward_pids+=("$!")
	for _ in $(seq 1 120); do
		if curl --noproxy '*' --max-time 1 -fsS "http://127.0.0.1:${api_port}/readyz" >/dev/null 2>&1; then
			return
		fi
		sleep 0.25
	done
	echo "kind e2e: management port-forward did not become ready" >&2
	return 1
}

login() {
	cookie="$current_dir/cookie.txt"
	local status
	status=$(curl --noproxy '*' --max-time 10 -sS -o "$current_dir/login.json" -w '%{http_code}' -c "$cookie" \
		-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
		-d "{\"username\":\"admin\",\"password\":\"${admin_password}\"}" \
		"http://127.0.0.1:${api_port}/api/v1/auth/login")
	[[ $status == 200 ]] || { cat "$current_dir/login.json" >&2; return 1; }
}

wait_discovery() {
	for _ in $(seq 1 120); do
		api_get /disco/environment "$current_dir/environment.json"
		if python3 - "$current_dir/environment.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    environment = json.load(source)
assert environment["state"] == "active"
assert environment["kubernetes"] is True
assert "shop" in environment["namespaces"]
assert environment["stale"] is False
PY
		then
			return
		fi
		sleep 0.5
	done
	echo "kind e2e: discovery did not become active" >&2
	return 1
}

assert_discovery() {
	api_get '/disco/k8s/services?namespace=shop&q=backend&limit=10' "$current_dir/services.json"
	api_get /disco/k8s/services/shop/backend "$current_dir/service-detail.json"
	python3 - "$current_dir/services.json" "$current_dir/service-detail.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    listing = json.load(source)
with open(sys.argv[2], encoding="utf-8") as source:
    detail = json.load(source)
candidate = next(item for item in listing["items"] if item["namespace"] == "shop" and item["name"] == "backend")
assert candidate["readyEndpoints"] == 1
assert candidate["ports"] == [{"name": "http", "port": 80, "targetPort": "8080", "protocol": "TCP"}]
snapshot = next(item for item in detail["snapshots"] if item["port"]["port"] == 80)
assert len(snapshot["endpoints"]) == 1
assert snapshot["endpoints"][0]["port"] == 8080
assert snapshot["endpoints"][0]["address"]
PY
}

wait_effective() {
	local run_id=$1
	for _ in $(seq 1 120); do
		api_get "/config/publish-runs/${run_id}" "$current_dir/publish-run.json"
		local state
		state=$(json_get "$current_dir/publish-run.json" state)
		if [[ $state == EFFECTIVE ]]; then
			return
		fi
		if [[ $state == VALIDATE_FAILED || $state == PUBLISH_FAILED || $state == TIMEOUT ]]; then
			cat "$current_dir/publish-run.json" >&2
			return 1
		fi
		sleep 0.25
	done
	echo "kind e2e: publish run $run_id did not become EFFECTIVE" >&2
	return 1
}

wait_proxy() {
	for _ in $(seq 1 120); do
		if [[ $(curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${gateway_port}/" 2>/dev/null || true) == *esgw-kind-backend* ]]; then
			return
		fi
		sleep 0.25
	done
	echo "kind e2e: proxy traffic did not reach the backend" >&2
	return 1
}

scale_gateway_to_zero() {
	stop_forwards
	kubectl -n esgw scale deployment/esgw-esgw --replicas=0
	for _ in $(seq 1 120); do
		if [[ $(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw --no-headers 2>/dev/null | wc -l) -eq 0 ]]; then
			return
		fi
		sleep 0.5
	done
	echo "kind e2e: gateway Pods did not stop for a consistent PVC snapshot" >&2
	return 1
}

start_data_helper() {
	local pvc=$1
	cat >"$current_dir/data-helper.yaml" <<YAML
apiVersion: v1
kind: Pod
metadata: {name: esgw-data-helper, namespace: esgw}
spec:
  restartPolicy: Never
  automountServiceAccountToken: false
  securityContext: {runAsNonRoot: true, runAsUser: 65532, runAsGroup: 65532, fsGroup: 65532, seccompProfile: {type: RuntimeDefault}}
  containers:
    - name: helper
      image: ${envoy_image}
      imagePullPolicy: Never
      command: ["/bin/sh", "-c", "sleep 600"]
      securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
      resources: {requests: {cpu: 5m, memory: 8Mi}, limits: {cpu: 100m, memory: 32Mi}}
      volumeMounts: [{name: data, mountPath: /data}]
  volumes: [{name: data, persistentVolumeClaim: {claimName: ${pvc}}}]
YAML
	kubectl apply -f "$current_dir/data-helper.yaml"
	kubectl -n esgw wait --for=condition=Ready pod/esgw-data-helper --timeout=120s
}

stop_data_helper() {
	kubectl -n esgw delete pod esgw-data-helper --wait --timeout=120s
}

for entry in "${selected_matrix[@]}"; do
	kubernetes_version=${entry%%|*}
	node_image=${entry#*|}
	current_cluster="esgw-${kubernetes_version//./-}"
	current_dir="$tmp/$current_cluster"
	mkdir -p "$current_dir"
	export KUBECONFIG="$current_dir/kubeconfig"

	echo "=== Kubernetes ${kubernetes_version}: create kind cluster"
	"$kind_bin" delete cluster --name "$current_cluster" >/dev/null 2>&1 || true
	"$kind_bin" create cluster --name "$current_cluster" --image "$node_image" --kubeconfig "$KUBECONFIG" --wait 180s
	for runtime_image in "$gateway_image" "$gateway_upgrade_image" "$backend_image" "$envoy_image"; do
		"$kind_bin" load docker-image --name "$current_cluster" "$runtime_image"
	done

	echo "=== Kubernetes ${kubernetes_version}: install backend and Helm release"
	kubectl create namespace shop
	cat >"$current_dir/backend.yaml" <<'YAML'
apiVersion: apps/v1
kind: Deployment
metadata: {name: backend, namespace: shop}
spec:
  replicas: 1
  selector: {matchLabels: {app: backend}}
  template:
    metadata: {labels: {app: backend}}
    spec:
      automountServiceAccountToken: false
      securityContext: {runAsNonRoot: true, runAsUser: 65532, runAsGroup: 65532, seccompProfile: {type: RuntimeDefault}}
      containers:
        - name: backend
          image: esgw-kind-backend:e2e
          imagePullPolicy: Never
          ports: [{name: http, containerPort: 8080}]
          readinessProbe: {httpGet: {path: /, port: http}, periodSeconds: 1}
          securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: [ALL]}}
          resources: {requests: {cpu: 5m, memory: 8Mi}, limits: {cpu: 100m, memory: 32Mi}}
---
apiVersion: v1
kind: Service
metadata: {name: backend, namespace: shop}
spec:
  selector: {app: backend}
  ports: [{name: http, port: 80, targetPort: 8080}]
YAML
	kubectl apply -f "$current_dir/backend.yaml"
	kubectl -n shop rollout status deployment/backend --timeout=120s
	cat >"$current_dir/values.yaml" <<YAML
image:
  repository: esgw-kind
  tag: e2e
  pullPolicy: Never
envoy:
  image:
    repository: envoy-kind
    tag: e2e
    pullPolicy: Never
disco:
  enabled: "on"
persistence:
  enabled: true
  storageClass: standard
  size: 128Mi
bootstrap:
  initialAdminPassword: ${admin_password}
YAML
	"$helm_bin" upgrade --install esgw "$root/packaging/helm/esgw" --namespace esgw --create-namespace \
		--values "$current_dir/values.yaml" --wait --timeout 5m
	kubectl -n esgw rollout status deployment/esgw-esgw --timeout=180s
	kubectl -n shop get endpointslice -l kubernetes.io/service-name=backend -o yaml >"$current_dir/endpointslice.yaml"
	grep -q 'ready: true' "$current_dir/endpointslice.yaml"

	echo "=== Kubernetes ${kubernetes_version}: discovery API and real console snapshot"
	start_forwards
	login
	wait_discovery
	assert_discovery
	(
		cd "$root/web"
		if [[ -n "$playwright_libs" ]]; then
			export LD_LIBRARY_PATH="$playwright_libs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
		fi
		ESGW_REAL_GATEWAY_URL="http://127.0.0.1:${api_port}" \
			ESGW_REAL_ADMIN_PASSWORD="$admin_password" ESGW_REAL_KUBERNETES=1 \
			npx playwright test e2e/kubernetes-real.spec.ts --project=real-desktop --workers=1
	)
	api_get /config/draft "$current_dir/draft.json"
	api_get /config/objects/Upstream/placeholder "$current_dir/upstream.json"
	python3 - "$current_dir/upstream.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    upstream = json.load(source)
assert len(upstream["spec"]["endpoints"]) == 1
assert upstream["spec"]["endpoints"][0]["port"] == 8080
assert "dns" not in upstream["spec"]
assert "kubernetesService" not in upstream["spec"]
PY

	echo "=== Kubernetes ${kubernetes_version}: preview, publish, Envoy confirmation and proxy traffic"
	resource_version=$(json_get "$current_dir/draft.json" resourceVersion)
	python3 - "$resource_version" >"$current_dir/preview-request.json" <<'PY'
import json
import sys
json.dump({"expectedResourceVersion": sys.argv[1], "mode": "xds", "envoyValidate": False}, sys.stdout)
PY
	api_post /config/preview "$current_dir/preview-request.json" "$current_dir/preview.json"
	python3 - "$current_dir/preview.json" <<'PY'
import json
import sys
with open(sys.argv[1], encoding="utf-8") as source:
    preview = json.load(source)
assert preview["ok"] is True
assert preview["mode"] == "xds"
assert preview["previewToken"]
assert preview["target"]["counts"]["endpoints"] >= 1
PY
	preview_token=$(json_get "$current_dir/preview.json" previewToken)
	python3 - "$resource_version" "$preview_token" "$kubernetes_version" >"$current_dir/publish-request.json" <<'PY'
import json
import sys
json.dump({"message": f"kind Kubernetes {sys.argv[3]} snapshot", "expectedResourceVersion": sys.argv[1], "previewToken": sys.argv[2]}, sys.stdout)
PY
	api_post /config/publish "$current_dir/publish-request.json" "$current_dir/published.json"
	run_id=$(json_get "$current_dir/published.json" run.id)
	wait_effective "$run_id"
	wait_proxy
	curl --noproxy '*' --max-time 10 -fsS "http://127.0.0.1:${api_port}/metrics" >"$current_dir/metrics-before-restart.txt"
	grep -q '^# HELP esgw_http_requests_total ' "$current_dir/metrics-before-restart.txt"
	grep -q '^esgw_discovery_status{state="active"} 1$' "$current_dir/metrics-before-restart.txt"
	grep -Eq '^esgw_discovery_cached_services [1-9][0-9]*$' "$current_dir/metrics-before-restart.txt"
	grep -q 'esgw_publish_runs_total{mode="xds",state="EFFECTIVE"}' "$current_dir/metrics-before-restart.txt"
	grep -q 'esgw_envoy_admin_requests_total' "$current_dir/metrics-before-restart.txt"
	if grep -q '^envoy_' "$current_dir/metrics-before-restart.txt"; then
		echo "kind e2e: management /metrics unexpectedly contains raw envoy_* metrics" >&2
		exit 1
	fi

	echo "=== Kubernetes ${kubernetes_version}: Helm image upgrade and PVC snapshot rollback"
	pvc=$(kubectl -n esgw get pvc -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}')
	[[ -n $pvc ]]
	scale_gateway_to_zero
	start_data_helper "$pvc"
	kubectl -n esgw exec esgw-data-helper -- tar -C /data -cpf - . >"$current_dir/pre-upgrade-data.tar"
	stop_data_helper
	"$helm_bin" upgrade esgw "$root/packaging/helm/esgw" --namespace esgw --reuse-values \
		--set image.tag=e2e-upgrade --wait --timeout 5m
	kubectl -n esgw rollout status deployment/esgw-esgw --timeout=180s
	upgraded_pod=$(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}')
	kubectl -n esgw exec "$upgraded_pod" -c esgw -- /usr/local/bin/esgw version | grep -q 'kind-e2e-upgrade'
	start_forwards
	login
	wait_discovery
	api_get /config/objects/Upstream/placeholder "$current_dir/upstream-after-upgrade.json"
	cmp "$current_dir/upstream.json" "$current_dir/upstream-after-upgrade.json"
	api_get "/config/publish-runs/${run_id}" "$current_dir/publish-run-after-upgrade.json"
	[[ $(json_get "$current_dir/publish-run-after-upgrade.json" state) == EFFECTIVE ]]
	wait_proxy

	scale_gateway_to_zero
	start_data_helper "$pvc"
	kubectl -n esgw exec esgw-data-helper -- /bin/sh -ec 'printf "post-upgrade mutation\n" > /data/post-upgrade-marker'
	kubectl -n esgw exec -i esgw-data-helper -- /bin/sh -ec \
		'find /data -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar --touch -C /data -xpf -' <"$current_dir/pre-upgrade-data.tar"
	kubectl -n esgw exec esgw-data-helper -- test ! -e /data/post-upgrade-marker
	stop_data_helper
	"$helm_bin" rollback esgw 1 --namespace esgw --wait --timeout 5m
	kubectl -n esgw rollout status deployment/esgw-esgw --timeout=180s
	rolled_back_pod=$(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}')
	kubectl -n esgw exec "$rolled_back_pod" -c esgw -- /usr/local/bin/esgw version | grep -q 'kind-e2e$'
	start_forwards
	login
	wait_discovery
	api_get /config/objects/Upstream/placeholder "$current_dir/upstream-after-rollback.json"
	cmp "$current_dir/upstream.json" "$current_dir/upstream-after-rollback.json"
	api_get "/config/publish-runs/${run_id}" "$current_dir/publish-run-after-rollback.json"
	[[ $(json_get "$current_dir/publish-run-after-rollback.json" state) == EFFECTIVE ]]
	wait_proxy

	echo "=== Kubernetes ${kubernetes_version}: recreate Pod and prove PVC-backed recovery"
	stop_forwards
	old_pod=$(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}')
	kubectl -n esgw rollout restart deployment/esgw-esgw
	kubectl -n esgw rollout status deployment/esgw-esgw --timeout=180s
	new_pod=$(kubectl -n esgw get pod -l app.kubernetes.io/instance=esgw -o jsonpath='{.items[0].metadata.name}')
	[[ $new_pod != "$old_pod" ]]
	start_forwards
	login
	wait_discovery
	assert_discovery
	api_get /config/objects/Upstream/placeholder "$current_dir/upstream-after-restart.json"
	api_get "/config/publish-runs/${run_id}" "$current_dir/publish-run-after-restart.json"
	[[ $(json_get "$current_dir/publish-run-after-restart.json" state) == EFFECTIVE ]]
	cmp "$current_dir/upstream.json" "$current_dir/upstream-after-restart.json"
	wait_proxy
	curl --noproxy '*' --max-time 10 -fsS "http://127.0.0.1:${api_port}/metrics" >"$current_dir/metrics-after-restart.txt"
	grep -q '^esgw_discovery_status{state="active"} 1$' "$current_dir/metrics-after-restart.txt"
	grep -q '^# HELP esgw_process_start_time_seconds ' "$current_dir/metrics-after-restart.txt"

	echo "=== Kubernetes ${kubernetes_version}: runtime chain passed"
	stop_forwards
	"$kind_bin" delete cluster --name "$current_cluster"
	current_cluster=
	current_dir=
done

echo "kind e2e: pinned Kubernetes discovery, UI snapshot, xDS publish, proxy, metrics and PVC recovery matrix passed"

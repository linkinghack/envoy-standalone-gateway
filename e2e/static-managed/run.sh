#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
ROOT="$(cd ../.. && pwd)"
IMAGE="esgw-static-managed:e2e"
GATEWAY="esgw-s7-gateway"
BACKEND="esgw-s7-backend"
NETWORK="esgw-s7-network"
API_PORT="${E2E_STATIC_API_PORT:-19080}"
PROXY_PORT="${E2E_STATIC_PROXY_PORT:-19081}"
ADMIN_PASSWORD="static-e2e-password"
tmp="$(mktemp -d)"

for dependency in curl docker node python3; do
	command -v "$dependency" >/dev/null || { echo "static-managed e2e: missing dependency: $dependency" >&2; exit 2; }
done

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

cleanup_runtime() {
	docker rm -f "$GATEWAY" "$BACKEND" >/dev/null 2>&1 || true
	docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
cleanup() {
	local status=$?
	if [[ $status -ne 0 ]]; then
		echo "=== runtime network/config diagnostics" >&2
		docker inspect "$BACKEND" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' >&2 || true
		docker exec "$GATEWAY" cat /var/lib/esgw/envoy/envoy.yaml >&2 || true
		if [[ -s "$tmp/login.json" ]]; then
			echo "=== login response" >&2
			cat "$tmp/login.json" >&2
		fi
		if [[ -s "$tmp/draft-response.json" ]]; then
			echo "=== draft response" >&2
			cat "$tmp/draft-response.json" >&2
		fi
		if [[ -s "$tmp/replace-response.json" ]]; then
			echo "=== replace response" >&2
			cat "$tmp/replace-response.json" >&2
		fi
		if [[ -s "$tmp/topology.json" ]]; then
			echo "=== topology response" >&2
			cat "$tmp/topology.json" >&2
		fi
		for response in bad-response.json bad-publish-response.json; do
			if [[ -s "$tmp/$response" ]]; then
				echo "=== $response" >&2
				cat "$tmp/$response" >&2
			fi
		done
		echo "=== gateway lifecycle logs (failure tail)" >&2
		docker logs "$GATEWAY" 2>&1 | grep -E 'time=|shutting down admin|terminating parent|closing and draining|error:|caught SIG|exiting' | tail -80 >&2 || true
		echo "=== backend logs (failure tail)" >&2
		docker logs "$BACKEND" 2>&1 | tail -40 >&2 || true
	fi
	cleanup_runtime
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT
cleanup_runtime

echo "=== build esgw and no-bind-mount e2e image"
make -C "$ROOT" web-build
docker_arch=$(docker version --format '{{.Server.Arch}}')
case "$docker_arch" in
	x86_64) docker_arch=amd64 ;;
	aarch64) docker_arch=arm64 ;;
	amd64 | arm64) ;;
	*) echo "static-managed e2e: unsupported Docker server architecture: $docker_arch" >&2; exit 2 ;;
esac
CGO_ENABLED=0 GOOS=linux GOARCH="$docker_arch" make -C "$ROOT" BIN="$tmp/esgw" build
cp Dockerfile entrypoint.sh esgw.yaml gateway.yaml "$tmp/"
tar -C "$tmp" -cf - . | docker build --progress=plain -t "$IMAGE" -
docker run --rm --entrypoint /usr/local/bin/esgw "$IMAGE" version >/dev/null

echo "=== start backend and static-managed gateway"
docker network create --subnet 172.31.25.0/24 "$NETWORK" >/dev/null
docker run -d --name "$BACKEND" --network "$NETWORK" --ip 172.31.25.11 \
	hashicorp/http-echo -listen=:8080 -text=managed-static-backend >/dev/null
docker run -d --name "$GATEWAY" --network "$NETWORK" --ip 172.31.25.10 \
	-e ESGW_INITIAL_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
	-p "${API_PORT}:8080" -p "${PROXY_PORT}:10080" "$IMAGE" >/dev/null

wait_ready() {
	local i
	for i in $(seq 1 100); do
		if curl --noproxy '*' --max-time 1 -fsS "http://127.0.0.1:${API_PORT}/readyz" >/dev/null 2>&1; then
			return 0
		fi
		sleep 0.1
	done
	docker logs "$GATEWAY" | tail -80 >&2
	return 1
}
wait_ready

probe_traffic() {
	local body
	body=$(curl --noproxy '*' --max-time 1 -fsS -H 'Host: gateway.test' \
		"http://127.0.0.1:${PROXY_PORT}/" 2>/dev/null) \
		&& [[ "$body" == *managed-static-backend* ]]
}

wait_traffic() {
	local i
	for i in $(seq 1 50); do
		probe_traffic && return 0
		sleep 0.1
	done
	return 1
}

echo "=== assert epoch 0 and initial traffic"
wait_traffic
docker exec "$GATEWAY" cat /var/lib/esgw/run/proc.json >"$tmp/proc.json"
[[ $(json_get "$tmp/proc.json" epoch) == 0 ]]
envoy_pid_0=$(json_get "$tmp/proc.json" pid)

echo "=== authenticate and change the draft"
cookie="$tmp/cookie.txt"
login_status=$(curl --noproxy '*' -sS -o "$tmp/login.json" -w '%{http_code}' -c "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
	-d "{\"username\":\"admin\",\"password\":\"${ADMIN_PASSWORD}\"}" \
	"http://127.0.0.1:${API_PORT}/api/v1/auth/login")
[[ "$login_status" == 200 ]]

api_get() {
	local path=$1
	local output=$2
	curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
		"http://127.0.0.1:${API_PORT}/api/v1${path}" >"$output"
}

api_post() {
	local path=$1
	local payload=$2
	local output=$3
	curl --noproxy '*' --max-time 10 -fsS -b "$cookie" \
		-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
		--data-binary "@$payload" "http://127.0.0.1:${API_PORT}/api/v1${path}" >"$output"
}

wait_effective() {
	local run_id=$1
	local output=$2
	local state
	for _ in $(seq 1 100); do
		api_get "/config/publish-runs/${run_id}" "$output"
		state=$(json_get "$output" state)
		if [[ "$state" == EFFECTIVE ]]; then
			return 0
		fi
		if [[ "$state" == VALIDATE_FAILED || "$state" == PUBLISH_FAILED || "$state" == TIMEOUT ]]; then
			echo "publish run ${run_id} reached ${state}" >&2
			cat "$output" >&2
			return 1
		fi
		sleep 0.2
	done
	echo "publish run ${run_id} did not become EFFECTIVE" >&2
	cat "$output" >&2
	return 1
}

draft_status=$(curl --noproxy '*' -sS -o "$tmp/draft-response.json" -w '%{http_code}' -b "$cookie" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/draft")
[[ "$draft_status" == 200 ]]
mv "$tmp/draft-response.json" "$tmp/draft.json"
python3 - "$tmp/draft.json" >"$tmp/replace.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    draft = json.load(source)
for file in draft["files"]:
    file["content"] = file["content"].replace("weight: 1", "weight: 2", 1)
json.dump({
    "sourceType": draft["sourceType"],
    "expectedResourceVersion": draft["resourceVersion"],
    "files": draft["files"],
}, sys.stdout)
PY
replace_status=$(curl --noproxy '*' -sS -o "$tmp/replace-response.json" -w '%{http_code}' -b "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
	-X PUT --data-binary "@$tmp/replace.json" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/draft")
[[ "$replace_status" == 200 ]]
mv "$tmp/replace-response.json" "$tmp/replaced.json"
resource_version=$(json_get "$tmp/replaced.json" draftResourceVersion)

echo "=== preview source and static resources"
python3 - "$resource_version" >"$tmp/preview-request.json" <<'PY'
import json
import sys

json.dump({"expectedResourceVersion": sys.argv[1], "envoyValidate": False}, sys.stdout)
PY
api_post "/config/preview" "$tmp/preview-request.json" "$tmp/preview.json"
python3 - "$tmp/preview.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    preview = json.load(source)
assert preview["ok"] is True
assert preview["mode"] == "static"
assert preview["previewToken"]
assert any(file["status"] != "unchanged" for file in preview["sourceDiff"]["files"])
assert preview["resourceDiff"]["changes"]
PY
preview_token=$(json_get "$tmp/preview.json" previewToken)

echo "=== publish while continuously probing traffic"
failures="$tmp/traffic-failures"
(
	for _ in $(seq 1 120); do
		probe_traffic || printf 'failure\n' >>"$failures"
		sleep 0.05
	done
) &
traffic_pid=$!
python3 - "$resource_version" "$preview_token" >"$tmp/publish.json" <<'PY'
import json
import sys

json.dump({
    "message": "static hot restart e2e",
    "expectedResourceVersion": sys.argv[1],
    "previewToken": sys.argv[2],
}, sys.stdout)
PY
curl --noproxy '*' -fsS -b "$cookie" -H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
	--data-binary "@$tmp/publish.json" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/publish" >"$tmp/published.json"
wait "$traffic_pid"
[[ ! -s "$failures" ]]
first_run=$(json_get "$tmp/published.json" run.id)
first_version=$(json_get "$tmp/published.json" version.id)
[[ "$first_version" == 1 ]]
wait_effective "$first_run" "$tmp/first-run.json"

docker exec "$GATEWAY" cat /var/lib/esgw/run/proc.json >"$tmp/proc.json"
[[ $(json_get "$tmp/proc.json" epoch) == 1 ]]
envoy_pid_1=$(json_get "$tmp/proc.json" pid)
[[ "$envoy_pid_1" != "$envoy_pid_0" ]]
probe_traffic

echo "=== restart only management plane and verify adoption"
management_pid_0=$(docker exec "$GATEWAY" cat /run/esgw-management.pid)
docker exec "$GATEWAY" sh -c "kill -0 ${envoy_pid_1} && readlink /proc/${envoy_pid_1}/exe" >"$tmp/adoption-before-kill.txt"
echo "Envoy before management stop: alive $(cat "$tmp/adoption-before-kill.txt")"
docker exec "$GATEWAY" kill -TERM "$management_pid_0"
sleep 0.2
if docker exec "$GATEWAY" sh -c "kill -0 ${envoy_pid_1} && readlink /proc/${envoy_pid_1}/exe" >"$tmp/adoption-preflight.txt" 2>&1; then
	echo "Envoy adoption preflight: alive $(cat "$tmp/adoption-preflight.txt")"
else
	echo "Envoy adoption preflight: process ${envoy_pid_1} already exited" >&2
fi
for _ in $(seq 1 100); do
	management_pid_1=$(docker exec "$GATEWAY" cat /run/esgw-management.pid 2>/dev/null || true)
	if [[ -n "$management_pid_1" && "$management_pid_1" != "$management_pid_0" ]]; then
		break
	fi
	sleep 0.1
done
[[ "$management_pid_1" != "$management_pid_0" ]]
wait_ready
docker exec "$GATEWAY" cat /var/lib/esgw/run/proc.json >"$tmp/proc.json"
echo "management PID ${management_pid_0} -> ${management_pid_1}; Envoy record: $(cat "$tmp/proc.json")"
[[ $(json_get "$tmp/proc.json" epoch) == 1 ]]
[[ $(json_get "$tmp/proc.json" pid) == "$envoy_pid_1" ]]
probe_traffic

echo "=== prove route and cluster stats through the management API"
(
	for _ in $(seq 1 100); do
		probe_traffic || true
		sleep 0.05
	done
) &
stats_traffic_pid=$!
stats_ready=false
for _ in $(seq 1 40); do
	api_get "/stats/series?dimension=route&metric=requests_total&window=5m" "$tmp/route-series.json"
	api_get "/stats/series?dimension=cluster&metric=requests_total&window=5m" "$tmp/cluster-series.json"
	if python3 - "$tmp/route-series.json" "$tmp/cluster-series.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    routes = json.load(source)["items"]
with open(sys.argv[2], encoding="utf-8") as source:
    clusters = json.load(source)["items"]

route_ready = any(
    item["key"]["name"].startswith("rt/echo/")
    and any((point.get("value") or 0) > 0 for point in item.get("points", []))
    for item in routes
)
cluster_ready = any(
    item["key"]["name"] == "us/echo"
    and any((point.get("value") or 0) > 0 for point in item.get("points", []))
    for item in clusters
)
raise SystemExit(0 if route_ready and cluster_ready else 1)
PY
	then
		stats_ready=true
		break
	fi
	sleep 0.25
done
wait "$stats_traffic_pid"
[[ "$stats_ready" == true ]]

echo "=== prove effective topology and endpoint health through the management API"
topology_ready=false
for _ in $(seq 1 40); do
	api_get "/status/topology" "$tmp/topology.json"
	if python3 - "$tmp/topology.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    topology = json.load(source)
nodes = topology["nodes"]
edges = topology["edges"]
ids = {node["id"] for node in nodes}
kinds = {node["kind"] for node in nodes}
assert {"listener", "virtual_host", "route", "cluster", "endpoint"} <= kinds
assert all(edge["source"] in ids and edge["target"] in ids for edge in edges)
assert any(edge["kind"] == "backend" for edge in edges)
assert any(edge["kind"] == "endpoint" for edge in edges)
assert any(node["kind"] == "endpoint" and node.get("health") for node in nodes)
assert any(edge.get("match", {}).get("hostnames") == ["gateway.test"] for edge in edges)
PY
	then
		topology_ready=true
		break
	fi
	sleep 0.25
done
[[ "$topology_ready" == true ]]

echo "=== reject a bad draft without touching the live artifact"
artifact_hash=$(docker exec "$GATEWAY" sha256sum /var/lib/esgw/envoy/envoy.yaml | awk '{print $1}')
curl --noproxy '*' -fsS -b "$cookie" "http://127.0.0.1:${API_PORT}/api/v1/config/draft" >"$tmp/good-draft.json"
python3 - "$tmp/good-draft.json" >"$tmp/bad-replace.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    draft = json.load(source)
for file in draft["files"]:
    file["content"] = file["content"].replace("port: 10080", "port: 70000", 1)
json.dump({
    "sourceType": draft["sourceType"],
    "expectedResourceVersion": draft["resourceVersion"],
    "files": draft["files"],
}, sys.stdout)
PY
bad_status=$(curl --noproxy '*' -sS -o "$tmp/bad-response.json" -w '%{http_code}' -b "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' -X PUT \
	--data-binary "@$tmp/bad-replace.json" "http://127.0.0.1:${API_PORT}/api/v1/config/draft")
[[ "$bad_status" == 422 ]]
[[ $(json_get "$tmp/bad-response.json" error.code) == VALIDATION_FAILED ]]
docker exec "$GATEWAY" cat /var/lib/esgw/run/proc.json >"$tmp/proc.json"
[[ $(json_get "$tmp/proc.json" epoch) == 1 ]]
[[ $(json_get "$tmp/proc.json" pid) == "$envoy_pid_1" ]]
[[ $(docker exec "$GATEWAY" sha256sum /var/lib/esgw/envoy/envoy.yaml | awk '{print $1}') == "$artifact_hash" ]]
probe_traffic

echo "=== publish a second version and inspect immutable evidence"
api_get "/config/draft" "$tmp/second-draft.json"
python3 - "$tmp/second-draft.json" >"$tmp/second-replace.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    draft = json.load(source)
for file in draft["files"]:
    file["content"] = file["content"].replace("weight: 2", "weight: 3", 1)
json.dump({
    "sourceType": draft["sourceType"],
    "expectedResourceVersion": draft["resourceVersion"],
    "files": draft["files"],
}, sys.stdout)
PY
curl --noproxy '*' -fsS -b "$cookie" -H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
	-X PUT --data-binary "@$tmp/second-replace.json" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/draft" >"$tmp/second-replaced.json"
second_resource_version=$(json_get "$tmp/second-replaced.json" draftResourceVersion)
python3 - "$second_resource_version" >"$tmp/second-preview-request.json" <<'PY'
import json
import sys

json.dump({"expectedResourceVersion": sys.argv[1], "envoyValidate": False}, sys.stdout)
PY
api_post "/config/preview" "$tmp/second-preview-request.json" "$tmp/second-preview.json"
python3 - "$tmp/second-preview.json" "$second_resource_version" >"$tmp/second-publish.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    preview = json.load(source)
assert preview["ok"] is True and preview["mode"] == "static"
assert any(file["status"] == "changed" for file in preview["sourceDiff"]["files"])
assert any(change["status"] == "changed" for change in preview["resourceDiff"]["changes"])
json.dump({
    "message": "second static release",
    "expectedResourceVersion": sys.argv[2],
    "previewToken": preview["previewToken"],
}, sys.stdout)
PY
api_post "/config/publish" "$tmp/second-publish.json" "$tmp/second-published.json"
second_run=$(json_get "$tmp/second-published.json" run.id)
second_version=$(json_get "$tmp/second-published.json" version.id)
[[ "$second_version" == 2 ]]
wait_effective "$second_run" "$tmp/second-run.json"

api_get "/config/versions?limit=10&offset=0" "$tmp/two-versions.json"
api_get "/config/versions/2/diff?against=1&view=source" "$tmp/source-diff.json"
api_get "/config/versions/2/diff?against=1&view=resources" "$tmp/resource-diff.json"
api_get "/config/versions/2/compiled?format=json" "$tmp/compiled.json"
python3 - "$tmp/two-versions.json" "$tmp/source-diff.json" "$tmp/resource-diff.json" "$tmp/compiled.json" <<'PY'
import json
import sys

def load(path):
    with open(path, encoding="utf-8") as source:
        return json.load(source)

versions, source_diff, resource_diff, compiled = map(load, sys.argv[1:])
assert versions["total"] == 2
assert any(item["id"] == 1 and item["state"] == "superseded" for item in versions["items"])
assert any(item["id"] == 2 and item["state"] == "effective" and item["parentId"] == 1 for item in versions["items"])
assert any(file["status"] == "changed" for file in source_diff["files"])
assert any(change["status"] == "changed" for change in resource_diff["changes"])
assert not compiled["routes"] and not compiled["endpoints"]
assert any(entry["resource"] == "bootstrap/bootstrap" for entry in compiled["sourceMap"])
PY

echo "=== rollback version 1 through the same confirmation chain"
printf '{"publish":true,"force":true}\n' >"$tmp/rollback.json"
api_post "/config/versions/1/rollback" "$tmp/rollback.json" "$tmp/rollback-published.json"
rollback_run=$(json_get "$tmp/rollback-published.json" run.id)
rollback_version=$(json_get "$tmp/rollback-published.json" version.id)
python3 - "$tmp/rollback-published.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    published = json.load(source)
assert published["version"]["id"] == 3
assert published["version"]["parentId"] == 2
assert published["version"]["rollbackOf"] == 1
assert published["run"]["state"] == "CONFIRMING"
PY
wait_effective "$rollback_run" "$tmp/rollback-run.json"
api_get "/config/versions?limit=10&offset=0" "$tmp/three-versions.json"
python3 - "$tmp/three-versions.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    versions = json.load(source)
assert versions["total"] == 3
assert any(
    item["id"] == 3
    and item["state"] == "effective"
    and item["parentId"] == 2
    and item["rollbackOf"] == 1
    for item in versions["items"]
)
assert any(item["id"] == 2 and item["state"] == "superseded" for item in versions["items"])
PY
[[ "$rollback_version" == 3 ]]
probe_traffic

echo "=== exercise the embedded console against the real API"
api_get "/config/versions?limit=10&offset=0" "$tmp/pre-browser-versions.json"
pre_browser_versions=$(json_get "$tmp/pre-browser-versions.json" total)
(
	cd "$ROOT/web"
	ESGW_REAL_GATEWAY_URL="http://127.0.0.1:${API_PORT}" \
		ESGW_REAL_PROXY_URL="http://127.0.0.1:${PROXY_PORT}/" \
		ESGW_REAL_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
		npx playwright test --project=real-desktop --workers=1
)

api_get "/config/versions?limit=20&offset=0" "$tmp/post-browser-versions.json"
python3 - "$tmp/post-browser-versions.json" "$pre_browser_versions" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    versions = json.load(source)
baseline = int(sys.argv[2])
assert versions["total"] == baseline + 3, versions
latest = max(versions["items"], key=lambda item: item["id"])
assert latest["state"] == "effective" and latest.get("rollbackOf") == 1, versions
assert sorted(item.get("parentId") or 0 for item in versions["items"]) == list(range(versions["total"])), versions
PY

echo "static-managed e2e: Graph save/publish/topology/metrics/conflict plus no-mount preview/history/rollback passed"

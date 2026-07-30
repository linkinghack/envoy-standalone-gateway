#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENVOY="${ESGW_ENVOY_PATH:-$(command -v envoy || true)}"
API_PORT="${ESGW_S10_API_PORT:-30080}"
PROXY_PORT="${ESGW_S10_PROXY_PORT:-30081}"
BACKEND_PORT="${ESGW_S10_BACKEND_PORT:-30082}"
ADMIN_PASSWORD="${ESGW_S10_ADMIN_PASSWORD:-s10-local-password}"
PLAYWRIGHT_LIBS="${ESGW_PLAYWRIGHT_LIBS:-}"

if [[ -z "$ENVOY" || ! -x "$ENVOY" ]]; then
	echo "s10 local e2e: set ESGW_ENVOY_PATH to an executable Envoy binary" >&2
	exit 2
fi
for dependency in curl python3 node setsid; do
	command -v "$dependency" >/dev/null || { echo "s10 local e2e: missing dependency: $dependency" >&2; exit 2; }
done

tmp="$(mktemp -d)"
base_id=$((200000 + $$ % 100000))
backend_pid=""
gateway_pid=""
cleanup() {
	local status=$?
	[[ -n "$gateway_pid" ]] && kill -TERM -- "-$gateway_pid" >/dev/null 2>&1 || true
	if [[ -s "$tmp/data/run/proc.json" ]]; then
		managed_pid=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["pid"])' "$tmp/data/run/proc.json" 2>/dev/null || true)
		[[ -n "$managed_pid" ]] && kill -TERM "$managed_pid" >/dev/null 2>&1 || true
	fi
	[[ -n "$backend_pid" ]] && kill -TERM "$backend_pid" >/dev/null 2>&1 || true
	wait "$gateway_pid" "$backend_pid" >/dev/null 2>&1 || true
	if [[ -n "${managed_pid:-}" ]]; then
		for _ in $(seq 1 30); do
			kill -0 "$managed_pid" >/dev/null 2>&1 || break
			sleep 0.1
		done
		kill -KILL "$managed_pid" >/dev/null 2>&1 || true
	fi
	if [[ $status -ne 0 ]]; then
		echo "=== esgw failure log" >&2
		tail -120 "$tmp/esgw.log" >&2 || true
	fi
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

mkdir -p "$tmp/data/config.d" "$tmp/data/envoy" "$tmp/data/run" "$tmp/backend"
printf 's10-local-backend\n' >"$tmp/backend/index.html"
sed -e "s/10080/${PROXY_PORT}/g" \
	-e "s/172\.31\.25\.11/127.0.0.1/g" \
	-e "s/port: 8080/port: ${BACKEND_PORT}/g" \
	"$ROOT/e2e/static-managed/gateway.yaml" >"$tmp/data/config.d/gateway.yaml"
cat >"$tmp/esgw.yaml" <<EOF
dataDir: $tmp/data
deliver:
  mode: static
  xds:
    adminAddress: unix://$tmp/envoy-admin.sock
  static:
    outputPath: $tmp/data/envoy/envoy.yaml
proc:
  enabled: true
  envoyPath: $ENVOY
  baseID: ${base_id}
  liveTimeout: 15s
  drainTime: 1s
  parentShutdownTime: 2m
  restartBackoff: {initial: 100ms, max: 1s, resetAfter: 10s, giveUpPer10m: 5}
api:
  listen: 127.0.0.1:${API_PORT}
  topology: standalone
state:
  readyInterval: 200ms
  statsInterval: 200ms
  clustersInterval: 1s
  configInterval: 1s
  certsInterval: 30s
EOF

echo "=== build embedded console and management binary"
if [[ "${ESGW_S10_SKIP_BUILD:-false}" != true ]]; then
	make -C "$ROOT" web-build
	env GOMAXPROCS=2 GOMEMLIMIT=768MiB make -C "$ROOT" build
fi

python3 -m http.server "$BACKEND_PORT" --bind 127.0.0.1 --directory "$tmp/backend" >"$tmp/backend.log" 2>&1 &
backend_pid=$!
ESGW_INITIAL_ADMIN_PASSWORD="$ADMIN_PASSWORD" setsid "$ROOT/bin/esgw" serve -c "$tmp/esgw.yaml" >"$tmp/esgw.log" 2>&1 &
gateway_pid=$!

for _ in $(seq 1 150); do
	if curl --noproxy '*' --max-time 1 -fsS "http://127.0.0.1:${API_PORT}/readyz" >/dev/null 2>&1; then
		break
	fi
	sleep 0.1
done
curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${API_PORT}/readyz" >/dev/null
curl --noproxy '*' --max-time 2 -fsS -H 'Host: gateway.test' "http://127.0.0.1:${PROXY_PORT}/" | grep -q s10-local-backend

cookie="$tmp/cookie.txt"
curl --noproxy '*' --max-time 5 -fsS -c "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' \
	-d "{\"username\":\"admin\",\"password\":\"${ADMIN_PASSWORD}\"}" \
	"http://127.0.0.1:${API_PORT}/api/v1/auth/login" >"$tmp/login.json"
curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/draft" >"$tmp/draft.json"
python3 - "$tmp/draft.json" >"$tmp/preview-request.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    draft = json.load(source)
json.dump({"expectedResourceVersion": draft["resourceVersion"], "envoyValidate": False}, sys.stdout)
PY
curl --noproxy '*' --max-time 10 -fsS -b "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' --data-binary "@$tmp/preview-request.json" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/preview" >"$tmp/preview.json"
python3 - "$tmp/preview.json" >"$tmp/publish.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    preview = json.load(source)
assert preview["ok"] is True and preview["mode"] == "static"
assert preview["sourceDiff"]["files"] and preview["resourceDiff"]["changes"]
json.dump({
    "message": "static hot restart e2e",
    "expectedResourceVersion": preview["draftResourceVersion"],
    "previewToken": preview["previewToken"],
}, sys.stdout)
PY
curl --noproxy '*' --max-time 10 -fsS -b "$cookie" \
	-H 'Content-Type: application/json' -H 'X-ESGW-Request: 1' --data-binary "@$tmp/publish.json" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/publish" >"$tmp/published.json"
run_id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["run"]["id"])' "$tmp/published.json")
for _ in $(seq 1 100); do
	curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
		"http://127.0.0.1:${API_PORT}/api/v1/config/publish-runs/${run_id}" >"$tmp/run.json"
	[[ $(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["state"])' "$tmp/run.json") == EFFECTIVE ]] && break
	sleep 0.2
done
python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["state"] == "EFFECTIVE"' "$tmp/run.json"

echo "=== prove route and cluster stats through the real management API"
(
	for _ in $(seq 1 120); do
		curl --noproxy '*' --max-time 2 -fsS -H 'Host: gateway.test' "http://127.0.0.1:${PROXY_PORT}/" >/dev/null
		sleep 0.05
	done
) &
traffic_pid=$!
stats_ready=false
for _ in $(seq 1 50); do
	curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
		"http://127.0.0.1:${API_PORT}/api/v1/stats/series?dimension=route&metric=requests_total&window=5m" >"$tmp/route-series.json"
	curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
		"http://127.0.0.1:${API_PORT}/api/v1/stats/series?dimension=cluster&metric=requests_total&window=5m" >"$tmp/cluster-series.json"
	if python3 - "$tmp/route-series.json" "$tmp/cluster-series.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    routes = json.load(source)["items"]
with open(sys.argv[2], encoding="utf-8") as source:
    clusters = json.load(source)["items"]
def positive(items, name):
    return any(item["key"]["name"] == name and any((point.get("value") or 0) > 0 for point in item["points"]) for item in items)
raise SystemExit(0 if positive(routes, "rt/echo/0") and positive(clusters, "us/echo") else 1)
PY
	then
		stats_ready=true
		break
	fi
	sleep 0.2
done
wait "$traffic_pid"
[[ "$stats_ready" == true ]]

echo "=== run real desktop console journeys"
(
	cd "$ROOT/web"
	if [[ -n "$PLAYWRIGHT_LIBS" ]]; then
		export LD_LIBRARY_PATH="$PLAYWRIGHT_LIBS${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
	fi
	ESGW_REAL_GATEWAY_URL="http://127.0.0.1:${API_PORT}" \
		ESGW_REAL_PROXY_URL="http://127.0.0.1:${PROXY_PORT}/" \
		ESGW_REAL_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
		npx playwright test --project=real-desktop --workers=1
)

curl --noproxy '*' --max-time 5 -fsS -b "$cookie" \
	"http://127.0.0.1:${API_PORT}/api/v1/config/versions?limit=10&offset=0" >"$tmp/versions.json"
python3 - "$tmp/versions.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    versions = json.load(source)
assert versions["total"] == 5, versions
assert any(item["id"] == 5 and item["state"] == "effective" and item.get("rollbackOf") == 1 for item in versions["items"]), versions
assert sorted(item.get("parentId") or 0 for item in versions["items"]) == [0, 1, 2, 3, 4], versions
PY
curl --noproxy '*' --max-time 2 -fsS -H 'Host: gateway.test' "http://127.0.0.1:${PROXY_PORT}/" | grep -q s10-local-backend

echo "s10 local e2e: real Envoy preview/publish/confirm/form/YAML/stats/history/rollback passed on desktop"

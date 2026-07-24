#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENVoy="${ESGW_ENVOY_PATH:-}"
if [[ -z "$ENVoy" ]]; then
	ENVoy="$(command -v envoy || true)"
fi
if [[ -z "$ENVoy" || ! -x "$ENVoy" ]]; then
	echo "stats e2e: Envoy binary not found; set ESGW_ENVOY_PATH or add envoy to PATH" >&2
	exit 2
fi
for dependency in curl python3; do
	command -v "$dependency" >/dev/null || { echo "stats e2e: missing dependency: $dependency" >&2; exit 2; }
done

tmp="$(mktemp -d)"
admin_port="${ESGW_STATS_ADMIN_PORT:-19990}"
proxy_port="${ESGW_STATS_PROXY_PORT:-18080}"
blue_port="${ESGW_STATS_BLUE_PORT:-19001}"
green_port="${ESGW_STATS_GREEN_PORT:-19002}"
blue_pid=""
green_pid=""
envoy_pid=""
cleanup() {
	local status=$?
	[[ -n "$envoy_pid" ]] && kill "$envoy_pid" >/dev/null 2>&1 || true
	[[ -n "$blue_pid" ]] && kill "$blue_pid" >/dev/null 2>&1 || true
	[[ -n "$green_pid" ]] && kill "$green_pid" >/dev/null 2>&1 || true
	wait "$envoy_pid" "$blue_pid" "$green_pid" >/dev/null 2>&1 || true
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

mkdir -p "$tmp/blue" "$tmp/green"
printf 'blue\n' >"$tmp/blue/alpha"
printf 'green\n' >"$tmp/green/beta"
python3 -m http.server "$blue_port" --bind 127.0.0.1 --directory "$tmp/blue" >"$tmp/blue.log" 2>&1 &
blue_pid=$!
python3 -m http.server "$green_port" --bind 127.0.0.1 --directory "$tmp/green" >"$tmp/green.log" 2>&1 &
green_pid=$!

cat >"$tmp/envoy.yaml" <<EOF
admin:
  address:
    socket_address: {address: 127.0.0.1, port_value: ${admin_port}}
static_resources:
  listeners:
  - name: lis/stats
    address:
      socket_address: {address: 127.0.0.1, port_value: ${proxy_port}}
    filter_chains:
    - filters:
      - name: envoy.filters.network.http_connection_manager
        typed_config:
          '@type': type.googleapis.com/envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager
          stat_prefix: lis/stats
          route_config:
            name: rc/stats
            virtual_hosts:
            - name: vh/demo
              domains: ['*']
              routes:
              - match: {prefix: /alpha}
                route: {cluster: us/blue}
                stat_prefix: rt/demo/alpha
              - match: {prefix: /beta}
                route: {cluster: us/green}
                stat_prefix: rt/demo/beta
          http_filters:
          - name: envoy.filters.http.router
            typed_config:
              '@type': type.googleapis.com/envoy.extensions.filters.http.router.v3.Router
  clusters:
  - name: us/blue
    connect_timeout: 1s
    type: STATIC
    load_assignment:
      cluster_name: us/blue
      endpoints: [{lb_endpoints: [{endpoint: {address: {socket_address: {address: 127.0.0.1, port_value: ${blue_port}}}}}]}]
  - name: us/green
    connect_timeout: 1s
    type: STATIC
    load_assignment:
      cluster_name: us/green
      endpoints: [{lb_endpoints: [{endpoint: {address: {socket_address: {address: 127.0.0.1, port_value: ${green_port}}}}}]}]
EOF

"$ENVoy" --mode validate -c "$tmp/envoy.yaml" >/dev/null
"$ENVoy" --log-level warning -c "$tmp/envoy.yaml" >"$tmp/envoy.log" 2>&1 &
envoy_pid=$!

wait_http() {
	local url=$1
	for _ in $(seq 1 100); do
		curl --noproxy '*' --max-time 1 -fsS "$url" >/dev/null 2>&1 && return 0
		sleep 0.1
	done
	return 1
}
wait_http "http://127.0.0.1:${admin_port}/ready"
for _ in $(seq 1 5); do
	curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${proxy_port}/alpha" >/dev/null
	curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${proxy_port}/beta" >/dev/null
done

curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${admin_port}/stats?format=json" >"$tmp/stats.json"
python3 - "$tmp/stats.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    document = json.load(source)

values = {
    item.get("name"): item.get("value", 0)
    for item in document.get("stats", [])
    if isinstance(item, dict) and "name" in item
}
required = [
    "vhost.vh/demo.route.rt/demo/alpha.upstream_rq_total",
    "vhost.vh/demo.route.rt/demo/beta.upstream_rq_total",
    "cluster.us/blue.upstream_rq_total",
    "cluster.us/green.upstream_rq_total",
]
missing = [name for name in required if not isinstance(values.get(name), (int, float)) or values[name] <= 0]
if missing:
    print("stats e2e: missing positive counters: " + ", ".join(missing), file=sys.stderr)
    for name, value in sorted(values.items()):
        if "rt/demo" in name or name.startswith("cluster.us/"):
            print(f"{name}: {value}", file=sys.stderr)
    raise SystemExit(1)
PY

(
	for _ in $(seq 1 30); do
		curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${proxy_port}/alpha" >/dev/null
		curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${proxy_port}/beta" >/dev/null
		sleep 0.05
	done
) &
traffic_pid=$!
go run ./e2e/stats/probe -admin "127.0.0.1:${admin_port}" -timeout 15s
wait "$traffic_pid"

echo "stats e2e: route and cluster counters are independent"

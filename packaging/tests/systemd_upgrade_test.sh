#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
stage=$tmp/root
old_commit=df0953b
pid=

cleanup() {
	local status=$?
	if [[ -n $pid ]]; then
		kill -TERM "$pid" >/dev/null 2>&1 || true
		wait "$pid" >/dev/null 2>&1 || true
	fi
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

for dependency in curl git go python3 tar; do
	command -v "$dependency" >/dev/null || { echo "systemd upgrade test: missing dependency: $dependency" >&2; exit 2; }
done

free_port() {
	python3 - <<'PY'
import socket
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    print(listener.getsockname()[1])
PY
}

build_historical_binary() {
	local source=$tmp/source-$old_commit
	mkdir -p "$source"
	git -C "$root" archive "$old_commit" | tar -C "$source" -xf -
	(cd "$source" && env GOMAXPROCS=2 GOMEMLIMIT=768MiB CGO_ENABLED=0 go build -trimpath \
		-ldflags "-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=$old_commit" \
		-o "$tmp/esgw-old" ./cmd/esgw)
}

run_gateway() {
	local binary=$1 expected_version=$2
	local api_port xds_port config
	api_port=$(free_port)
	xds_port=$(free_port)
	config=$tmp/esgw.yaml
	cat >"$config" <<YAML
dataDir: ${stage}/var/lib/esgw
deliver:
  mode: xds
  xds:
    listen: 127.0.0.1:${xds_port}
    adminAddress: 127.0.0.1:29901
api:
  listen: 127.0.0.1:${api_port}
  topology: sidecar
YAML
	ESGW_INITIAL_ADMIN_PASSWORD=upgrade-fixture-password \
		"$binary" serve -c "$config" -f "$stage/var/lib/esgw/config.d" >"$tmp/esgw-${expected_version}.log" 2>&1 &
	pid=$!
	for _ in $(seq 1 120); do
		if curl --noproxy '*' --max-time 1 -fsS "http://127.0.0.1:${api_port}/readyz" >/dev/null 2>&1; then
			break
		fi
		sleep 0.1
	done
	curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${api_port}/readyz" >/dev/null || {
		cat "$tmp/esgw-${expected_version}.log" >&2
		return 1
	}
	"$binary" version | grep -q "$expected_version"
	kill -TERM "$pid"
	wait "$pid"
	pid=
}

build_historical_binary
env GOMAXPROCS=2 GOMEMLIMIT=768MiB CGO_ENABLED=0 go build -trimpath \
	-ldflags '-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=upgrade-current' \
	-o "$tmp/esgw-current" "$root/cmd/esgw"

DESTDIR="$stage" "$root/packaging/scripts/install.sh" "$tmp/esgw-old" >/dev/null
(cd "$root" && go run ./packaging/tests/upgradefixture seed "$stage/var/lib/esgw")
upgrade_output=$(DESTDIR="$stage" "$root/packaging/scripts/upgrade.sh" "$tmp/esgw-current")
backup_dir=$(printf '%s\n' "$upgrade_output" | sed -n 's/^esgw upgraded; rollback snapshot: //p')
[[ -d $backup_dir ]]
run_gateway "$stage/usr/local/bin/esgw" upgrade-current
printf 'changed after upgrade\n' >"$stage/var/lib/esgw/post-upgrade-marker"
(cd "$root" && go run ./packaging/tests/upgradefixture verify-upgraded "$stage/var/lib/esgw")

DESTDIR="$stage" "$root/packaging/scripts/rollback.sh" "$backup_dir" >/dev/null
(cd "$root" && go run ./packaging/tests/upgradefixture verify-restored "$stage/var/lib/esgw")
run_gateway "$stage/usr/local/bin/esgw" "$old_commit"

echo "systemd upgrade: historical binary, v1 migration and paired binary+state rollback passed"

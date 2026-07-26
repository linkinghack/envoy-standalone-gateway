#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
compose="$root/packaging/compose/quickstart.yaml"
project="esgw-quickstart-test-$$"
image="esgw-all-in-one:quickstart-test-$$"
password="quickstart-test-password"
start_epoch=$(date +%s)
tmp=$(mktemp -d)

for dependency in docker curl; do
	command -v "$dependency" >/dev/null || { echo "quickstart test: missing dependency: $dependency" >&2; exit 2; }
done
docker compose version >/dev/null

export ESGW_INITIAL_ADMIN_PASSWORD="$password"
export ESGW_QUICKSTART_IMAGE="$image"
export ESGW_QUICKSTART_API_ADDRESS="127.0.0.1:"
export ESGW_QUICKSTART_GATEWAY_ADDRESS="127.0.0.1:"

cleanup() {
	local status=$?
	docker compose -p "$project" -f "$compose" down --volumes --remove-orphans >/dev/null 2>&1 || true
	docker image rm "$image" >/dev/null 2>&1 || true
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

for base_image in envoyproxy/envoy:v1.39.0 hashicorp/http-echo:latest; do
	docker image inspect "$base_image" >/dev/null 2>&1 || {
		echo "quickstart test: required installation image is absent: $base_image" >&2
		exit 2
	}
done

context="$tmp/image"
mkdir -p "$context" "$tmp/go-build-cache"
install -d -m 0750 "$context/rootfs/etc/esgw" "$context/rootfs/run/esgw"
install -d -m 0700 "$context/rootfs/var/lib/esgw" "$context/rootfs/var/lib/esgw/config.d" \
	"$context/rootfs/var/lib/esgw/envoy" "$context/rootfs/var/lib/esgw/run"
install -d -m 0755 "$context/rootfs/usr/share/esgw" "$context/rootfs/usr/share/esgw/examples"
docker_arch=$(docker version --format '{{.Server.Arch}}')
case "$docker_arch" in
	x86_64) docker_arch=amd64 ;;
	aarch64) docker_arch=arm64 ;;
	amd64 | arm64) ;;
	*) echo "quickstart test: unsupported Docker server architecture: $docker_arch" >&2; exit 2 ;;
esac
env GOMAXPROCS=2 GOMEMLIMIT=768MiB GOCACHE="$tmp/go-build-cache" CGO_ENABLED=0 GOOS=linux GOARCH="$docker_arch" \
	go build -trimpath -ldflags '-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=quickstart-test' \
	-o "$context/esgw" "$root/cmd/esgw"
cp "$root/packaging/docker/esgw-all-in-one.yaml" "$context/esgw.yaml"
cp "$root/packaging/examples/quickstart-gateway.yaml" "$context/quickstart-gateway.yaml"
cp "$root/packaging/docker/Dockerfile.all-in-one-prebuilt" "$context/Dockerfile"
docker build --progress plain --network=none --no-cache --provenance=false -t "$image" "$context"
docker run --rm --entrypoint /usr/local/bin/esgw "$image" version >/dev/null
if ! docker compose -p "$project" -f "$compose" up -d --no-build; then
	docker compose -p "$project" -f "$compose" ps -a >&2 || true
	docker compose -p "$project" -f "$compose" logs --no-color --tail=200 >&2 || true
	echo "quickstart test: fresh Compose environment failed to start" >&2
	exit 1
fi

api_port=$(docker compose -p "$project" -f "$compose" port gateway 8080 | sed -n 's/^127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p')
gateway_port=$(docker compose -p "$project" -f "$compose" port gateway 10080 | sed -n 's/^127\.0\.0\.1:\([0-9][0-9]*\)$/\1/p')
if [[ -z "$api_port" || -z "$gateway_port" ]]; then
	docker compose -p "$project" -f "$compose" ps >&2 || true
	echo "quickstart test: Docker did not publish loopback ports" >&2
	exit 1
fi

ready=false
for _ in $(seq 1 300); do
	if curl --noproxy '*' --max-time 2 -fsS "http://127.0.0.1:${api_port}/readyz" >/dev/null 2>&1 &&
		[[ $(curl --noproxy '*' --max-time 2 -fsS -H 'Host: quickstart.local' "http://127.0.0.1:${gateway_port}/") == hello-from-esgw ]]; then
		ready=true
		break
	fi
	sleep 1
done
if [[ "$ready" != true ]]; then
	docker compose -p "$project" -f "$compose" ps >&2 || true
	docker compose -p "$project" -f "$compose" logs --no-color --tail=200 >&2 || true
	echo "quickstart test: management readiness or proxy traffic did not converge" >&2
	exit 1
fi

elapsed=$(( $(date +%s) - start_epoch ))
target=600
printf 'quickstart_elapsed_seconds=%d\nquickstart_target_seconds=%d\n' "$elapsed" "$target"
if ((elapsed > target)); then
	echo "quickstart test: clean application build exceeded 10-minute target" >&2
	exit 1
fi
echo "quickstart test: fresh Go build cache, no-cache OCI layer, fresh volume, readiness and real proxy traffic passed"

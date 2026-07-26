#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
docker_bin=${DOCKER:-docker}
tmp=$(mktemp -d)
volume="esgw-upgrade-$RANDOM-$$"
old_container="esgw-upgrade-old-$$"
new_container="esgw-upgrade-new-$$"
restore_container="esgw-upgrade-restore-$$"
old_image="esgw-all-in-one:upgrade-old-$$"
new_image="esgw-all-in-one:upgrade-new-$$"
password=upgrade-fixture-password
old_commit=df0953b

cleanup() {
	local status=$?
	"$docker_bin" rm -f "$old_container" "$new_container" "$restore_container" >/dev/null 2>&1 || true
	"$docker_bin" volume rm -f "$volume" >/dev/null 2>&1 || true
	"$docker_bin" image rm -f "$old_image" "$new_image" >/dev/null 2>&1 || true
	rm -rf "$tmp"
	return "$status"
}
trap cleanup EXIT

for dependency in "$docker_bin" git go install tar; do
	command -v "$dependency" >/dev/null || { echo "image upgrade test: missing dependency: $dependency" >&2; exit 2; }
done

docker_arch=$("$docker_bin" version --format '{{.Server.Arch}}')
case "$docker_arch" in
	x86_64) docker_arch=amd64 ;;
	aarch64) docker_arch=arm64 ;;
	amd64 | arm64) ;;
	*) echo "image upgrade test: unsupported Docker architecture: $docker_arch" >&2; exit 2 ;;
esac

build_current_binary() {
	local version=$1 output=$2
	(cd "$root" && CGO_ENABLED=0 GOOS=linux GOARCH="$docker_arch" go build -trimpath \
		-ldflags "-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=$version" \
		-o "$output" ./cmd/esgw)
}

build_historical_binary() {
	local commit=$1 output=$2 source=$tmp/source-$1
	mkdir -p "$source"
	git -C "$root" archive "$commit" | tar -C "$source" -xf -
	(cd "$source" && CGO_ENABLED=0 GOOS=linux GOARCH="$docker_arch" go build -trimpath \
		-ldflags "-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=$commit" \
		-o "$output" ./cmd/esgw)
}

build_image() {
	local binary=$1 image=$2
	local context=$tmp/context
	rm -rf "$context"
	install -d -m 0750 "$context/rootfs/etc/esgw" "$context/rootfs/run/esgw"
	install -d -m 0700 "$context/rootfs/var/lib/esgw" "$context/rootfs/var/lib/esgw/config.d" \
		"$context/rootfs/var/lib/esgw/envoy" "$context/rootfs/var/lib/esgw/run"
	install -d -m 0755 "$context/rootfs/usr/share/esgw" "$context/rootfs/usr/share/esgw/examples"
	cp "$root/packaging/docker/Dockerfile.all-in-one-prebuilt" "$context/Dockerfile"
	cp "$root/packaging/examples/quickstart-gateway.yaml" "$context/quickstart-gateway.yaml"
	cat >"$context/esgw.yaml" <<'YAML'
dataDir: /var/lib/esgw
deliver:
  mode: xds
  xds:
    listen: 127.0.0.1:18000
    adminAddress: 127.0.0.1:29901
api:
  listen: 0.0.0.0:8080
  topology: sidecar
YAML
	cp "$binary" "$context/esgw"
	"$docker_bin" build --progress=plain -t "$image" "$context" >/dev/null
}

wait_ready() {
	local container=$1
	for _ in $(seq 1 120); do
		if "$docker_bin" exec "$container" /usr/bin/bash -ec \
			"exec 3<>/dev/tcp/127.0.0.1/8080; printf 'GET /readyz HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\nConnection: close\\r\\n\\r\\n' >&3; head -n 1 <&3 | grep -q ' 200 '" >/dev/null 2>&1; then
			return
		fi
		sleep 0.1
	done
	"$docker_bin" logs "$container" >&2 || true
	return 1
}

mkdir -p "$tmp/seed" "$tmp/verify"
(cd "$root" && go run ./packaging/tests/upgradefixture seed "$tmp/seed")
"$docker_bin" volume create "$volume" >/dev/null

build_historical_binary "$old_commit" "$tmp/esgw-old"
build_image "$tmp/esgw-old" "$old_image"
build_current_binary upgrade-new "$tmp/esgw-new"
build_image "$tmp/esgw-new" "$new_image"

"$docker_bin" create --name "$restore_container" --user 0:0 -v "$volume:/data" --entrypoint /bin/sh "$old_image" \
	-c 'tar -C /seed -cpf - . | tar -C /data -xpf -; chown -R 65532:65532 /data' >/dev/null
"$docker_bin" cp "$tmp/seed/." "$restore_container:/seed"
"$docker_bin" start -a "$restore_container" >/dev/null
"$docker_bin" rm "$restore_container" >/dev/null

"$docker_bin" run -d --name "$new_container" -e ESGW_INITIAL_ADMIN_PASSWORD="$password" -v "$volume:/var/lib/esgw" "$new_image" >/dev/null
wait_ready "$new_container"
"$docker_bin" exec "$new_container" /usr/local/bin/esgw version | grep -q 'upgrade-new'
"$docker_bin" exec "$new_container" /bin/sh -c 'printf "changed after upgrade\n" > /var/lib/esgw/post-upgrade-marker'
"$docker_bin" stop "$new_container" >/dev/null

"$docker_bin" create --name "$restore_container" --user 0:0 -v "$volume:/data" --entrypoint /bin/sh "$new_image" \
	-c 'tar -C /data -cpf /tmp/backup.tar .' >/dev/null
"$docker_bin" start -a "$restore_container" >/dev/null
"$docker_bin" cp "$restore_container:/tmp/backup.tar" "$tmp/post-upgrade.tar"
"$docker_bin" rm "$restore_container" >/dev/null
mkdir -p "$tmp/upgraded"
tar -C "$tmp/upgraded" -xpf "$tmp/post-upgrade.tar"
(cd "$root" && go run ./packaging/tests/upgradefixture verify-upgraded "$tmp/upgraded")

tar -C "$tmp/seed" -cpf "$tmp/pre-upgrade.tar" .
"$docker_bin" create --name "$restore_container" --user 0:0 -v "$volume:/data" --entrypoint /bin/sh "$old_image" \
	-c 'find /data -mindepth 1 -maxdepth 1 -exec rm -rf {} +; tar -C /data -xpf /tmp/pre-upgrade.tar; chown -R 65532:65532 /data' >/dev/null
"$docker_bin" cp "$tmp/pre-upgrade.tar" "$restore_container:/tmp/pre-upgrade.tar"
"$docker_bin" start -a "$restore_container" >/dev/null
"$docker_bin" rm "$restore_container" >/dev/null

"$docker_bin" create --name "$restore_container" --user 0:0 -v "$volume:/data" --entrypoint /bin/sh "$old_image" \
	-c 'tar -C /data -cpf /tmp/restored-before-old-start.tar .' >/dev/null
"$docker_bin" start -a "$restore_container" >/dev/null
"$docker_bin" cp "$restore_container:/tmp/restored-before-old-start.tar" "$tmp/restored-before-old-start.tar"
"$docker_bin" rm "$restore_container" >/dev/null
tar -C "$tmp/verify" -xpf "$tmp/restored-before-old-start.tar"
(cd "$root" && go run ./packaging/tests/upgradefixture verify-restored "$tmp/verify")

"$docker_bin" run -d --name "$old_container" -e ESGW_INITIAL_ADMIN_PASSWORD="$password" -v "$volume:/var/lib/esgw" "$old_image" >/dev/null
wait_ready "$old_container"
"$docker_bin" exec "$old_container" /usr/local/bin/esgw version | grep -q "$old_commit"
"$docker_bin" stop "$old_container" >/dev/null

echo "container upgrade: v1 schema migrated in named volume and binary+volume rollback restored"

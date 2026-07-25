#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
version=${VERSION:-$(git -C "$root" describe --tags --always)}
dist=${DIST_DIR:-"$root/dist/$version"}
allow_dirty=${ALLOW_DIRTY:-0}
source_url=${SOURCE_URL:-$(git -C "$root" remote get-url origin 2>/dev/null || true)}
source_url=${source_url%.git}
revision=$(git -C "$root" rev-parse HEAD)
source_date_epoch=${SOURCE_DATE_EPOCH:-$(git -C "$root" log -1 --format=%ct)}
docker_bin=${DOCKER:-docker}
buildx_builder=${BUILDX_BUILDER:-default}
buildx_builder_explicit=${BUILDX_BUILDER:+true}
created_buildx_builder=
stage=
envoy_amd64_digest=sha256:f6e2f57b1bef8235083a2553b523508cf97d8991c893fd2aae3a94a6b21096a2
envoy_arm64_digest=sha256:5edd669228659835ac243e3ffa5c08a65e92bb267d56da5c28317dbcf5a70292

cleanup() {
	if [[ -n "$stage" && -d "$stage" ]]; then
		rm -rf "$stage"
	fi
	if [[ -n "$created_buildx_builder" ]]; then
		"$docker_bin" buildx rm "$created_buildx_builder" >/dev/null 2>&1 || true
	fi
}
trap cleanup EXIT

case "$version" in
	"" | *[!A-Za-z0-9._-]*) echo "error: VERSION contains unsafe archive characters: $version" >&2; exit 2 ;;
esac
case "$source_date_epoch" in
	"" | *[!0-9]*) echo "error: SOURCE_DATE_EPOCH must be a positive integer" >&2; exit 2 ;;
esac
if [[ "$source_date_epoch" -le 0 ]]; then
	echo "error: SOURCE_DATE_EPOCH must be a positive integer" >&2
	exit 2
fi
if [[ "$source_url" != https://* ]]; then
	echo "error: SOURCE_URL must be an HTTPS repository URL" >&2
	exit 2
fi
if [[ -e "$dist" ]]; then
	echo "error: release output already exists: $dist" >&2
	exit 1
fi
if [[ "$allow_dirty" != 0 && "$allow_dirty" != 1 ]]; then
	echo "error: ALLOW_DIRTY must be 0 or 1" >&2
	exit 2
fi
dirty=false
if [[ -n $(git -C "$root" status --porcelain=v1 --untracked-files=normal) ]]; then
	dirty=true
	if [[ "$allow_dirty" != 1 ]]; then
		echo "error: refusing to build release artifacts from a dirty tree (set ALLOW_DIRTY=1 only for development evidence)" >&2
		exit 1
	fi
fi

for tool in go node go-licenses syft sha256sum tar gzip "$docker_bin"; do
	command -v "$tool" >/dev/null || { echo "error: required release tool is missing: $tool" >&2; exit 1; }
done
"$docker_bin" buildx version >/dev/null 2>&1 || { echo "error: docker buildx is required" >&2; exit 1; }
buildx_inspect=$("$docker_bin" buildx inspect "$buildx_builder" 2>/dev/null) || { echo "error: docker buildx builder is unavailable: $buildx_builder" >&2; exit 1; }
buildx_driver=$(printf '%s\n' "$buildx_inspect" | sed -n 's/^Driver:[[:space:]]*//p' | head -1)
if [[ "$buildx_driver" == docker ]]; then
	if [[ -n "$buildx_builder_explicit" ]]; then
		echo "error: Buildx builder $buildx_builder uses the docker driver, which cannot export OCI archives" >&2
		echo "error: set BUILDX_BUILDER to a docker-container builder" >&2
		exit 1
	fi
	buildx_builder="esgw-release-${revision:0:12}-$$"
	"$docker_bin" buildx create --name "$buildx_builder" --driver docker-container >/dev/null
	created_buildx_builder=$buildx_builder
fi
"$docker_bin" buildx inspect "$buildx_builder" --bootstrap >/dev/null

dist_parent=$(dirname "$dist")
mkdir -p "$dist_parent"
stage=$(mktemp -d "$dist_parent/.esgw-release.XXXXXX")
output="$stage/output"
work="$stage/work"
mkdir -p "$output" "$work/meta"

created=$(node -e 'process.stdout.write(new Date(Number(process.argv[1]) * 1000).toISOString().replace(".000Z", "Z"))' "$source_date_epoch")
envoy_versions=$(sed -n 's/.*EnvoyMatrixVersions = \[\]string{\(.*\)}/\1/p' "$root/internal/version/envoy.go" | tr -d ' "' | tr ',' ',')
kubernetes_versions=$(sed -n 's/.*KubernetesMatrixVersions = \[\]string{\(.*\)}/\1/p' "$root/internal/version/kubernetes.go" | tr -d ' "' | tr ',' ',')
if [[ -z "$envoy_versions" || -z "$kubernetes_versions" ]]; then
	echo "error: support matrices could not be resolved" >&2
	exit 1
fi

echo "=== validate dependency license policy"
(cd "$root" && go-licenses check --confidence_threshold=0.75 --disallowed_types=forbidden \
	--ignore github.com/linkinghack/envoy-standalone-gateway ./cmd/esgw)
(cd "$root" && node scripts/dependency-licenses.mjs) >"$work/meta/THIRD_PARTY_LICENSES.csv"

echo "=== generate reproducible SPDX metadata"
(cd "$root" && syft scan dir:. --quiet --exclude './.git/**' --exclude './web/node_modules/**' \
	--exclude './dist/**' --source-name "esgw-${version}" -o "spdx-json=$work/meta/esgw-${version}.spdx.json")
node "$root/packaging/release/normalize-spdx.mjs" "$work/meta/esgw-${version}.spdx.json" \
	"$source_date_epoch" "$version" "$revision" "$source_url"

cp "$root/LICENSE" "$output/LICENSE"
cp "$work/meta/THIRD_PARTY_LICENSES.csv" "$output/THIRD_PARTY_LICENSES.csv"
cp "$work/meta/esgw-${version}.spdx.json" "$output/"
build_image() {
	local dockerfile=$1 image=$2 config=$3 arch=$4 destination=$5 context=$6 envoy_image=${7:-}
	cp "$root/packaging/docker/$dockerfile" "$context/Dockerfile"
	cp "$root/packaging/docker/$config" "$context/esgw.yaml"
	local build_args=()
	if [[ -n "$envoy_image" ]]; then
		build_args+=(--build-arg "ENVOY_IMAGE=$envoy_image")
	fi
	"$docker_bin" buildx build --builder "$buildx_builder" --progress=plain --platform "linux/$arch" \
		--provenance=false --sbom=false \
		"${build_args[@]}" \
		--build-arg "VERSION=$version" \
		--build-arg "REVISION=$revision" \
		--build-arg "SOURCE_URL=$source_url" \
		--build-arg "CREATED=$created" \
		--build-arg "SOURCE_DATE_EPOCH=$source_date_epoch" \
		--output "type=oci,dest=$destination,rewrite-timestamp=true,name=$image:$version" \
		"$context"
}

for arch in amd64 arm64; do
	name="esgw-${version}-linux-${arch}"
	prefix="$work/$name"
	context="$work/image-${arch}"
	echo "=== build $name and release verifier"
	install -d "$prefix/bin" "$context/rootfs/etc/esgw" "$context/rootfs/run/esgw"
	install -d -m 0700 "$context/rootfs/var/lib/esgw" "$context/rootfs/var/lib/esgw/config.d" "$context/rootfs/var/lib/esgw/envoy" "$context/rootfs/var/lib/esgw/run"
	install -d -m 0755 "$context/rootfs/usr/share/esgw" "$context/rootfs/usr/share/esgw/examples"
	(cd "$root" && env GOMAXPROCS=2 GOMEMLIMIT=768MiB CGO_ENABLED=0 GOOS=linux GOARCH="$arch" \
		go build -trimpath -ldflags "-s -w -X github.com/linkinghack/envoy-standalone-gateway/internal/version.Version=${version}" \
		-o "$prefix/bin/esgw" ./cmd/esgw)
	(cd "$root" && env GOMAXPROCS=2 GOMEMLIMIT=512MiB CGO_ENABLED=0 GOOS=linux GOARCH="$arch" \
		go build -trimpath -ldflags "-s -w" -o "$prefix/bin/esgw-release-verify" ./packaging/release/verify)
	cp "$root/LICENSE" "$root/README.md" "$prefix/"
	cp -R "$root/docs" "$root/packaging" "$root/protocol" "$prefix/"
	cp "$work/meta/THIRD_PARTY_LICENSES.csv" "$work/meta/esgw-${version}.spdx.json" "$prefix/"
	tar --sort=name --mtime="@${source_date_epoch}" --owner=0 --group=0 --numeric-owner \
		-C "$work" -cf - "$name" | gzip -n >"$output/${name}.tar.gz"

	install -m 0755 "$prefix/bin/esgw" "$context/esgw"
	install -m 0644 "$root/packaging/examples/quickstart-gateway.yaml" "$context/quickstart-gateway.yaml"
	envoy_digest_var="envoy_${arch}_digest"
	envoy_image="envoyproxy/envoy@${!envoy_digest_var}"
	for attempt in 1 2 3; do
		if "$docker_bin" pull --platform "linux/$arch" "$envoy_image"; then
			break
		fi
		if [[ "$attempt" == 3 ]]; then
			echo "error: failed to pull pinned Envoy base for linux/$arch after 3 attempts" >&2
			exit 1
		fi
		sleep "$((attempt * 2))"
	done
	build_image Dockerfile.esgw-prebuilt esgw esgw.yaml "$arch" \
		"$output/esgw-${version}-linux-${arch}.oci.tar" "$context"
	build_image Dockerfile.all-in-one-prebuilt esgw-all-in-one esgw-all-in-one.yaml "$arch" \
		"$output/esgw-all-in-one-${version}-linux-${arch}.oci.tar" "$context" "$envoy_image"
done

echo "=== generate release manifest and checksum closure"
(cd "$root" && env GOMAXPROCS=2 GOMEMLIMIT=512MiB go run ./packaging/release/manifest \
	-dir "$output" -version "$version" -revision "$revision" -dirty="$dirty" \
	-source-url "$source_url" -source-date-epoch "$source_date_epoch" \
	-go-version "$(go version)" -node-version "$(node --version)" \
	-envoy "$envoy_versions" -kubernetes "$kubernetes_versions")
(
	cd "$output"
	while IFS= read -r -d '' path; do
		sha256sum "$path"
	done < <(find . -type f ! -name SHA256SUMS -printf '%P\0' | LC_ALL=C sort -z)
) >"$output/SHA256SUMS"
(cd "$root" && env GOMAXPROCS=2 GOMEMLIMIT=512MiB go run ./packaging/release/verify -dir "$output")

mv -T "$output" "$dist"
trap - EXIT
cleanup
echo "release artifacts: $dist"

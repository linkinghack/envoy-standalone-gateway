#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
chart="$root/packaging/helm/esgw"
raw="$root/packaging/kubernetes/raw/esgw.yaml"
helm_image=${ESGW_HELM_IMAGE:-alpine/helm:3.19.0}
kubeconform_image=${ESGW_KUBECONFORM_IMAGE:-ghcr.io/yannh/kubeconform:v0.7.0}
envoy_image=${ESGW_ENVOY_IMAGE:-envoyproxy/envoy:v1.39.0}
docker_bin=${DOCKER:-docker}
tmp=$(mktemp -d /tmp/esgw-kubernetes-verify.XXXXXX)
cleanup() {
	find "$tmp" -type f -delete
	rmdir "$tmp"
}
trap cleanup EXIT

helm_run() {
	"$docker_bin" run --rm -v "$root:/src" -w /src "$helm_image" "$@"
}

render() {
	local output=$1
	shift
	helm_run template esgw packaging/helm/esgw --namespace esgw "$@" >"$output"
}

helm_run lint packaging/helm/esgw
render "$tmp/default.yaml"
render "$tmp/default-second.yaml"
cmp "$tmp/default.yaml" "$tmp/default-second.yaml"
render "$tmp/scoped.yaml" --set-json 'disco.namespaces=["team-a","team-b"]'
render "$tmp/off.yaml" --set disco.enabled=off
render "$tmp/features.yaml" \
	--set persistence.enabled=true \
	--set bootstrap.initialAdminPassword=strong-password-123 \
	--set podDisruptionBudget.enabled=true \
	--set networkPolicy.enabled=true \
	--set-json 'networkPolicy.ingress.managementFrom=[{"namespaceSelector":{"matchLabels":{"kubernetes.io/metadata.name":"monitoring"}}}]' \
	--set-json 'networkPolicy.ingress.gatewayFrom=[{"namespaceSelector":{"matchLabels":{"kubernetes.io/metadata.name":"ingress"}}}]'
render "$tmp/locked.yaml" --set networkPolicy.enabled=true

expect_template_failure() {
	local name=$1
	shift
	if helm_run template esgw packaging/helm/esgw --namespace esgw "$@" >"$tmp/$name.stdout" 2>"$tmp/$name.stderr"; then
		echo "error: expected Helm template failure for $name" >&2
		exit 1
	fi
}

expect_template_failure invalid-namespace --set-json 'disco.namespaces=["INVALID_NAMESPACE"]'
expect_template_failure weak-password --set bootstrap.initialAdminPassword=short
expect_template_failure password-conflict --set bootstrap.initialAdminPassword=strong-password-123 --set bootstrap.existingSecret=existing
expect_template_failure persistent-replicas --set persistence.enabled=true --set replicaCount=2
expect_template_failure missing-service-account --set serviceAccount.create=false
expect_template_failure unknown-value --set unexpected=true

env GOMAXPROCS=2 GOMEMLIMIT=512MiB go run "$root/packaging/kubernetes/policycheck" \
	-default "$tmp/default.yaml" -scoped "$tmp/scoped.yaml" -off "$tmp/off.yaml" -features "$tmp/features.yaml"

for manifest in "$tmp/default.yaml" "$tmp/scoped.yaml" "$tmp/off.yaml" "$tmp/features.yaml" "$tmp/locked.yaml"; do
	"$docker_bin" run --rm -v "$manifest:/manifest.yaml:ro" "$kubeconform_image" \
		-strict -summary -kubernetes-version 1.34.0 /manifest.yaml
done

awk '/^  envoy.yaml: \|/{found=1; next} found && /^  [^ ]/{exit} found{sub(/^    /,""); print}' \
	"$tmp/default.yaml" >"$tmp/envoy.yaml"
"$docker_bin" run --rm --user 65532:65532 -v "$tmp/envoy.yaml:/tmp/envoy.yaml:ro" \
	"$envoy_image" envoy --mode validate -c /tmp/envoy.yaml

mkdir -p "$(dirname "$raw")"
if [[ ${UPDATE_RAW:-0} == 1 ]]; then
	cp "$tmp/default.yaml" "$raw"
else
	cmp "$tmp/default.yaml" "$raw"
fi

echo "Kubernetes packaging: lint, schema, policy, deterministic render and raw clean-diff passed"

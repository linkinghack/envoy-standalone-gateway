#!/usr/bin/env bash
# 真实 Envoy 经 mTLS 接入非 loopback ADS，并验证两类非法客户端均被拒绝。
set -euo pipefail

cd "$(dirname "$0")"
ROOT="$(cd ../.. && pwd)"
HTTP_PORT="${E2E_HTTP_PORT:-28080}"
HTTPS_PORT="${E2E_HTTPS_PORT:-28443}"
ADMIN_PORT="${E2E_ADMIN_PORT:-29901}"
XDS_PORT="${E2E_XDS_PORT:-28000}"

if [[ -z "${ENVOY_IMAGE:-}" ]]; then
	latest=$(sed -n 's/.*EnvoyMatrixVersions = \[\]string{\(.*\)}/\1/p' "$ROOT/internal/version/envoy.go" \
		| tr -d ' "' | tr ',' '\n' | tail -1)
	ENVOY_IMAGE="envoyproxy/envoy:v${latest}"
fi
export ENVOY_IMAGE E2E_HTTP_PORT="$HTTP_PORT" E2E_HTTPS_PORT="$HTTPS_PORT"
export E2E_ADMIN_PORT="$ADMIN_PORT" E2E_XDS_PORT="$XDS_PORT"

COMPOSE=(docker compose -f docker-compose.yaml)
cleanup() {
	"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "=== build linux esgw, host esgw and TLS probe"
mkdir -p generated
docker_arch=$(docker version --format '{{.Server.Arch}}')
case "$docker_arch" in
	x86_64) docker_arch=amd64 ;;
	aarch64) docker_arch=arm64 ;;
esac
(cd "$ROOT" && CGO_ENABLED=0 GOOS=linux GOARCH="$docker_arch" \
	go build -trimpath -o e2e/xds-mtls/generated/esgw ./cmd/esgw)
(cd "$ROOT" && go build -trimpath -o bin/esgw ./cmd/esgw)
(cd "$ROOT" && go build -trimpath -o e2e/xds-mtls/generated/tls-probe ./e2e/xds-mtls/probe)

echo "=== render mTLS bootstrap"
"$ROOT/bin/esgw" bootstrap -c esgw.yaml -o generated/bootstrap.yaml
grep -q "envoy.transport_sockets.tls" generated/bootstrap.yaml
grep -q "../../testdata/certs/xds-client.crt" generated/bootstrap.yaml
grep -q "../../testdata/certs/ca.crt" generated/bootstrap.yaml

echo "=== docker compose up (${ENVOY_IMAGE})"
compose_output=""
for attempt in 1 2; do
	if compose_output=$("${COMPOSE[@]}" up -d --build --force-recreate 2>&1); then
		printf '%s\n' "$compose_output"
		break
	fi
	printf '%s\n' "$compose_output" >&2
	if [[ "$attempt" == 2 || "$compose_output" != *"namespace path: lstat /proc/"* ]]; then
		exit 1
	fi
	echo "=== retry after transient container network-namespace loss"
	"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
done

fails=0
echo "=== assert positive: Envoy connected to ADS over mTLS"
ready=""
for i in $(seq 1 30); do
	if out=$(curl -fsS --noproxy '*' "http://127.0.0.1:${ADMIN_PORT}/ready" 2>/dev/null) \
		&& [[ "$out" == LIVE* ]]; then
		ready=1
		break
	fi
	sleep 1
done
if [[ -n "$ready" ]]; then
	echo "OK (Envoy LIVE)"
else
	echo "FAIL: Envoy did not become LIVE"
	fails=1
fi

acks=""
for i in $(seq 1 30); do
	logs=$("${COMPOSE[@]}" logs esgw 2>/dev/null || true)
	if grep "ACK received" <<<"$logs" | grep -q "envoy.config.listener.v3.Listener"; then
		acks=1
		break
	fi
	sleep 1
done
if [[ -n "$acks" ]]; then
	echo "OK (ADS ACK visible)"
else
	echo "FAIL: ADS ACK not visible"
	fails=1
fi

CA=(--cacert "$ROOT/testdata/certs/ca.crt")
retry_get() {
	local host="$1" out="" i
	for i in $(seq 1 30); do
		if out=$(curl -fsS --noproxy '*' "${CA[@]}" \
			--resolve "${host}:${HTTPS_PORT}:127.0.0.1" \
			"https://${host}:${HTTPS_PORT}/" 2>/dev/null); then
			printf '%s' "$out"
			return 0
		fi
		sleep 1
	done
	return 1
}

echo "=== assert positive: S1 real traffic"
www_body=$(retry_get www.example.com) || www_body=""
blog_body=$(retry_get blog.example.com) || blog_body=""
if [[ "$www_body" == *www-backend* && "$blog_body" == *blog-backend* ]]; then
	echo "OK (www/blog returned 200 from expected backends)"
else
	echo "FAIL: www=$www_body blog=$blog_body"
	fails=1
fi

probe=(generated/tls-probe -addr "127.0.0.1:${XDS_PORT}" -ca "$ROOT/testdata/certs/ca.crt")
echo "=== assert negative: client certificate is required"
if no_cert_output=$("${probe[@]}" 2>&1); then
	echo "FAIL: no-certificate client connected"
	fails=1
else
	echo "OK (no-certificate client rejected: $no_cert_output)"
fi

echo "=== assert negative: wrong-CA client certificate is rejected"
if wrong_ca_output=$("${probe[@]}" \
	-cert "$ROOT/testdata/certs/client.crt" \
	-key "$ROOT/testdata/certs/client.key" 2>&1); then
	echo "FAIL: wrong-CA client connected"
	fails=1
else
	echo "OK (wrong-CA client rejected: $wrong_ca_output)"
fi

handshake_log=""
for i in $(seq 1 10); do
	logs=$("${COMPOSE[@]}" logs esgw 2>/dev/null || true)
	if grep -Eqi "authentication handshake failed|client didn't provide a certificate|certificate signed by unknown authority|bad certificate" <<<"$logs"; then
		handshake_log=1
		break
	fi
	sleep 1
done
if [[ -n "$handshake_log" ]]; then
	echo "OK (rejected TLS handshakes visible in esgw logs)"
else
	echo "FAIL: rejected TLS handshakes not visible in esgw logs"
	fails=1
fi

if [[ $fails -ne 0 ]]; then
	echo "=== esgw logs (tail)"
	"${COMPOSE[@]}" logs esgw | tail -40
	echo "=== envoy logs (tail)"
	"${COMPOSE[@]}" logs envoy | tail -40
	echo "e2e-xds-mtls: FAILED" >&2
	exit 1
fi
echo "e2e-xds-mtls: all assertions passed"

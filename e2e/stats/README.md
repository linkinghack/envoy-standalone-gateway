# Stats — Route/Cluster telemetry evidence

This fixture proves the runtime half of S10 T5 independently of Docker. It
starts an official Envoy Linux binary with two routes and two clusters, sends
traffic to both routes, and asserts that Envoy emits independent `Route.stat_prefix`
and cluster counters through `/stats?format=json`.

After the raw Envoy assertions, `e2e/stats/probe` starts the product M-STATE
collector against the same admin endpoint and requires positive query-layer
rates for all four route/cluster series. This proves the admin JSON parser,
ring store, counter-rate conversion, and public query model together.

The fixture deliberately uses the same stable names as the compiler contract:

- routes: `rt/demo/alpha` and `rt/demo/beta`
- clusters: `us/blue` and `us/green`

It does not replace the Go compiler test. `internal/compile/build_route_test.go`
proves that protocol rule identity produces `stat_prefix`; this fixture proves
that a real Envoy process counts traffic under those prefixes.

## Run

```sh
ESGW_ENVOY_PATH=/path/to/envoy e2e/stats/run.sh
```

If `ESGW_ENVOY_PATH` is not set, the script searches `envoy` on `PATH`. The
supported binary range is the same as `internal/version.EnvoyMatrixVersions`;
the default evidence run uses v1.39.0.

The script requires `curl` and `python3`. It owns all temporary ports
and removes the Envoy/backend processes on exit.

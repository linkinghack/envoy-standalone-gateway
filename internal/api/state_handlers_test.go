package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/state"
)

func TestStateStatsSystemAndPrometheusHTTP(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 7, 22, 12, 0, 0, 0, time.UTC)
	reader := &fakeStateReader{current: &state.DataPlaneState{
		NodeID: "esgw", Ready: true, CollectedAt: now, Envoy: state.ServerInfo{Version: "1.39.0", State: "LIVE"},
		Listeners: []state.ListenerState{{Name: "web"}},
		Clusters:  []state.ClusterState{{Name: "backend", Endpoints: []state.EndpointState{{Address: "127.0.0.1", Port: 9000, Health: "HEALTHY"}}}},
		Routes:    []state.RouteState{{Name: "main"}}, Certs: []state.CertState{{Name: "api"}},
		Topology: state.TrafficTopology{
			Nodes: []state.TopologyNode{{ID: "listener:web", Kind: "listener", Name: "web"}},
			Edges: []state.TopologyEdge{},
		},
	}, series: []state.Series{{
		Key: state.SeriesKey{Dim: "cluster", Name: "backend", Metric: "requests"}, Interval: time.Minute, Base: now.Add(-3 * time.Minute),
		Values: []int64{4, 5, 2, 3}, Head: 2, Filled: 4,
	}}}
	stateAPI := &StateAPI{
		State: reader, Mode: "xds", Topology: "sidecar",
		Prometheus: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("envoy_requests_total 2\n")) }),
	}
	server := newTestServer(t, nil, nil, stateAPI.Handlers())
	cookie := bootstrapCookie(t, server)

	response := apiRequest(t, server, http.MethodGet, "/api/v1/status/summary", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"endpoints":1`) || !strings.Contains(response.Body.String(), `"ready":true`) {
		t.Fatalf("summary = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/status/clusters/backend/endpoints", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"HEALTHY"`) {
		t.Fatalf("endpoints = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/status/clusters/missing/endpoints", nil, cookie)
	assertAPIError(t, response, http.StatusNotFound, "NOT_FOUND")
	response = apiRequest(t, server, http.MethodGet, "/api/v1/stats/series?dimension=cluster&window=5m", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"points"`) || !strings.Contains(response.Body.String(), `"total":1`) {
		t.Fatalf("series = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/stats/series?dimension=listener", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"total":0`) {
		t.Fatalf("listener series = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/status/topology", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"listener:web"`) ||
		!strings.Contains(response.Body.String(), `"warnings":[]`) {
		t.Fatalf("topology = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/stats/series?window=1d", nil, cookie)
	assertAPIError(t, response, http.StatusBadRequest, "INVALID_ARGUMENT")
	response = apiRequest(t, server, http.MethodGet, "/api/v1/stats/series?limit=201", nil, cookie)
	assertAPIError(t, response, http.StatusBadRequest, "INVALID_ARGUMENT")
	response = apiRequest(t, server, http.MethodGet, "/api/v1/system/info", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"version":"1.39.0"`) || !strings.Contains(response.Body.String(), `"mode":"xds"`) {
		t.Fatalf("system = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/envoy/stats/prometheus", nil, cookie)
	if response.Code != http.StatusOK || response.Body.String() != "envoy_requests_total 2\n" {
		t.Fatalf("prometheus = %d %q", response.Code, response.Body.String())
	}
}

func TestAggregateStatsKeepsRouteTrafficAndClusterCapacity(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 7, 23, 12, 0, 0, 0, time.UTC)
	value := func(number float64) *float64 { return &number }
	view := func(dim, name, metric string, number float64) state.SeriesView {
		return state.SeriesView{Key: state.SeriesKey{Dim: dim, Name: name, Metric: metric}, Kind: state.MetricGauge, Points: []state.MetricPoint{{At: now, Value: value(number)}}}
	}
	series := []state.SeriesView{
		view("route", "rt/shop/checkout", "requests_total", 25),
		view("route", "rt/shop/checkout", "responses_2xx", 20),
		view("route", "rt/shop/checkout", "responses_4xx", 3),
		view("route", "rt/shop/checkout", "responses_5xx", 2),
		view("route", "rt/shop/checkout", "latency_ms.p50", 12),
		view("route", "rt/shop/checkout", "latency_ms.p90", 40),
		view("route", "rt/shop/checkout", "latency_ms.p99", 90),
		view("cluster", "us/payments", "requests_total", 100),
		view("cluster", "us/payments", "connections_active", 4),
		view("cluster", "us/payments", "members_total", 3),
		view("cluster", "us/payments", "members_healthy", 2),
		view("cluster", "us/payments", "members_degraded", 1),
		view("cluster", "us/payments", "circuit_remaining_requests", 97),
		view("cluster", "us/payments", "circuit_remaining_connections", 48),
	}
	overview := aggregateStats(series, 15*time.Minute, &state.DataPlaneState{CollectedAt: now})
	encoded, err := json.Marshal(overview)
	if err != nil {
		t.Fatal(err)
	}
	if overview.RequestsRate != 25 || overview.SuccessRate == nil || *overview.SuccessRate != 0.92 || overview.Connections != 4 {
		t.Fatalf("overview=%s", encoded)
	}
	if overview.Latency["p99"] != 90 || overview.Health.HealthyRate == nil || *overview.Health.HealthyRate != 2.0/3.0 || overview.Circuit.RemainingRequests != 97 {
		t.Fatalf("capacity overview=%s", encoded)
	}
}

func TestPrometheusFailureIsRedacted(t *testing.T) {
	t.Parallel()
	stateAPI := &StateAPI{
		State: &fakeStateReader{current: &state.DataPlaneState{}},
		Prometheus: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "secret admin address", http.StatusBadGateway)
		}),
	}
	server := newTestServer(t, nil, nil, stateAPI.Handlers())
	cookie := bootstrapCookie(t, server)
	response := apiRequest(t, server, http.MethodGet, "/api/v1/envoy/stats/prometheus", nil, cookie)
	assertAPIError(t, response, http.StatusBadGateway, "UPSTREAM_UNAVAILABLE")
	if strings.Contains(response.Body.String(), "secret") {
		t.Fatal("upstream detail leaked")
	}
}

type fakeStateReader struct {
	current *state.DataPlaneState
	series  []state.Series
	err     error
}

func (f *fakeStateReader) CurrentState(context.Context, bool) (*state.DataPlaneState, error) {
	return f.current, f.err
}

func (f *fakeStateReader) Series(_ context.Context, query state.SeriesQuery) ([]state.Series, error) {
	if f.err != nil {
		return nil, f.err
	}
	var out []state.Series
	for _, item := range f.series {
		if query.Dim != "" && item.Key.Dim != query.Dim || query.Name != "" && item.Key.Name != query.Name || query.Metric != "" && item.Key.Metric != query.Metric {
			continue
		}
		out = append(out, item)
	}
	if query.Limit > 0 && len(out) > query.Limit {
		out = out[:query.Limit]
	}
	return out, nil
}

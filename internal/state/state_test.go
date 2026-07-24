package state

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeAdmin struct {
	responses map[string][]byte
}

func (f fakeAdmin) Get(_ context.Context, path string) ([]byte, error) {
	return f.responses[path], nil
}

func (f fakeAdmin) Prometheus(_ context.Context, w io.Writer) error {
	_, err := io.WriteString(w, "envoy_requests_total 1\n")
	return err
}

func TestServiceSerializesAdminRequests(t *testing.T) {
	admin := &serialAdmin{}
	service := New("node-1", admin)
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = service.CurrentState(ctx, true)
		}()
	}
	wg.Wait()
	if admin.maxInFlight > 1 {
		t.Fatalf("admin requests overlapped: max=%d", admin.maxInFlight)
	}
}

func TestServiceSingleflightAllowsWaiterCancellation(t *testing.T) {
	admin := &blockingAdmin{started: make(chan struct{}), release: make(chan struct{})}
	service := New("node-1", admin)
	leaderResult := make(chan error, 1)
	go func() {
		_, err := service.get(context.Background(), "/ready")
		leaderResult <- err
	}()
	<-admin.started

	waiterCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.get(waiterCtx, "/ready"); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled waiter error = %v", err)
	}

	go func() {
		time.Sleep(10 * time.Millisecond)
		close(admin.release)
	}()
	body, err := service.get(context.Background(), "/ready")
	if err != nil || string(body) != "LIVE" {
		t.Fatalf("waiter body = %q, error = %v", body, err)
	}
	if err := <-leaderResult; err != nil {
		t.Fatalf("leader error = %v", err)
	}
	if got := admin.callCount(); got != 1 {
		t.Fatalf("admin calls = %d, want 1", got)
	}
}

func TestServiceStopWaitsForPollAndConfirmationLoops(t *testing.T) {
	admin := &blockingAdmin{started: make(chan struct{}), release: make(chan struct{})}
	service := New("node-1", admin)
	stop := service.Start(context.Background(), PollConfig{
		ReadyInterval: time.Hour, StatsInterval: time.Hour, ClustersInterval: time.Hour,
		ConfigInterval: time.Hour, CertsInterval: time.Hour,
	})
	service.ExpectVersion("pending", time.Hour)
	select {
	case <-admin.started:
	case <-time.After(time.Second):
		t.Fatal("confirmation loop did not start admin request")
	}
	stopped := make(chan struct{})
	go func() {
		stop()
		stop()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("service stop did not cancel and join background loops")
	}
}

func TestServiceFailureBackoff(t *testing.T) {
	admin := &countingFailAdmin{}
	service := New("node-1", admin)
	service.collectStats(context.Background())
	service.collectStats(context.Background())
	if got := admin.calls; got != 1 {
		t.Fatalf("backoff did not suppress retry: calls=%d", got)
	}
}

func TestServiceFailureBackoffProgressionCapAndReset(t *testing.T) {
	service := New("node-1", fakeAdmin{})
	const path = "/stats?format=json"
	for wantFailures := 1; wantFailures <= 8; wantFailures++ {
		before := time.Now()
		service.recordBackoff(path, io.ErrUnexpectedEOF)
		service.backoffMu.Lock()
		got := service.backoff[path]
		service.backoff[path] = backoffState{failures: got.failures, next: time.Now().Add(-time.Millisecond)}
		service.backoffMu.Unlock()
		wantDelay := time.Second << (wantFailures - 1)
		if wantDelay > time.Minute {
			wantDelay = time.Minute
		}
		actualDelay := got.next.Sub(before)
		if got.failures != wantFailures || actualDelay < wantDelay || actualDelay > wantDelay+100*time.Millisecond {
			t.Fatalf("failure %d: state=%+v delay=%v want about %v", wantFailures, got, actualDelay, wantDelay)
		}
		if !service.backoffAllowed(path) {
			t.Fatalf("failure %d: expired backoff should allow retry", wantFailures)
		}
	}
	service.recordBackoff(path, nil)
	service.backoffMu.Lock()
	_, exists := service.backoff[path]
	service.backoffMu.Unlock()
	if exists || !service.backoffAllowed(path) {
		t.Fatal("successful request did not reset backoff")
	}
}

type blockingAdmin struct {
	mu      sync.Mutex
	calls   int
	started chan struct{}
	release chan struct{}
	once    sync.Once
}

func (a *blockingAdmin) Get(ctx context.Context, _ string) ([]byte, error) {
	a.mu.Lock()
	a.calls++
	a.mu.Unlock()
	a.once.Do(func() { close(a.started) })
	select {
	case <-a.release:
		return []byte("LIVE"), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (a *blockingAdmin) Prometheus(context.Context, io.Writer) error { return nil }

func (a *blockingAdmin) callCount() int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.calls
}

type countingFailAdmin struct {
	mu    sync.Mutex
	calls int
}

func (a *countingFailAdmin) Get(context.Context, string) ([]byte, error) {
	a.mu.Lock()
	a.calls++
	a.mu.Unlock()
	return nil, io.ErrUnexpectedEOF
}

func (a *countingFailAdmin) Prometheus(context.Context, io.Writer) error { return nil }

type serialAdmin struct {
	mu          sync.Mutex
	inFlight    int
	maxInFlight int
}

func (a *serialAdmin) Get(context.Context, string) ([]byte, error) {
	a.mu.Lock()
	a.inFlight++
	if a.inFlight > a.maxInFlight {
		a.maxInFlight = a.inFlight
	}
	a.mu.Unlock()
	time.Sleep(time.Millisecond)
	a.mu.Lock()
	a.inFlight--
	a.mu.Unlock()
	return []byte(`{}`), nil
}

func (a *serialAdmin) Prometheus(context.Context, io.Writer) error { return nil }

func TestHTTPClientRejectsWritePaths(t *testing.T) {
	client := &HTTPClient{Address: "127.0.0.1:9901"}
	if _, err := client.Get(context.Background(), "/quitquitquit"); err == nil {
		t.Fatal("expected write path rejection")
	}
}

func TestServiceConfirmsConfigDumpVersion(t *testing.T) {
	service := New("node-1", fakeAdmin{responses: map[string][]byte{
		"/server_info":             []byte(`{"version":"1.30","state":"LIVE","command_line_options":{"restart_epoch":2}}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"version_info":"abc123"},{"version_info":"abc123"}]}`),
	}})
	events := make(chan VersionConfirmEvent, 1)
	cancel := service.SubscribeConfirm(events)
	defer cancel()
	service.ExpectVersion("abc123", time.Second)
	state, err := service.CurrentState(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	if state.Version.Status != "CONFIRMED" || state.Version.Observed != "abc123" {
		t.Fatalf("state=%+v", state.Version)
	}
	select {
	case event := <-events:
		if event.Status != "CONFIRMED" || event.Observed != "abc123" {
			t.Fatalf("event=%+v", event)
		}
	default:
		t.Fatal("missing confirmation event")
	}
}

func TestServiceAcceptsAuthoritativeVersionConfirmation(t *testing.T) {
	service := New("node-1", fakeAdmin{})
	events := make(chan VersionConfirmEvent, 1)
	cancel := service.SubscribeConfirm(events)
	defer cancel()
	service.ExpectVersion("next", time.Second)
	service.ConfirmVersion("stale")
	if status := service.VersionStatus(context.Background()); status.Status != "IDLE" {
		t.Fatalf("stale confirmation changed status: %+v", status)
	}
	service.ConfirmVersion("next")
	if status := service.VersionStatus(context.Background()); status.Status != "CONFIRMED" || status.Observed != "next" {
		t.Fatalf("status = %+v", status)
	}
	select {
	case event := <-events:
		if event.Status != "CONFIRMED" || event.Expected != "next" || event.Observed != "next" {
			t.Fatalf("event = %+v", event)
		}
	default:
		t.Fatal("missing confirmation event")
	}
}

func TestServiceTimesOutVersionConfirmation(t *testing.T) {
	service := New("node-1", fakeAdmin{responses: map[string][]byte{
		"/server_info":             []byte(`{"version":"1.30","state":"LIVE"}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"version_info":"old"}]}`),
	}})
	events := make(chan VersionConfirmEvent, 1)
	cancel := service.SubscribeConfirm(events)
	defer cancel()
	service.ExpectVersion("new", time.Millisecond)
	time.Sleep(2 * time.Millisecond)
	state, err := service.CurrentState(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	if state.Version.Status != "TIMEOUT" {
		t.Fatalf("state=%+v", state.Version)
	}
	select {
	case event := <-events:
		if event.Status != "TIMEOUT" || event.Expected != "new" {
			t.Fatalf("event=%+v", event)
		}
	default:
		t.Fatal("missing timeout event")
	}
}

func TestConfigDumpVersionMismatch(t *testing.T) {
	got, resources := configDumpVersions([]byte(`{"configs":[{"version_info":"a"},{"version_info":"b"}]}`))
	if !strings.Contains(got, "a") || !strings.Contains(got, "b") || len(resources) != 2 {
		t.Fatalf("got=%q resources=%+v", got, resources)
	}
}

func TestConfigDumpVersionsIgnoresEDSForConfirmation(t *testing.T) {
	got, resources := configDumpVersions([]byte(`{"configs":[
		{"@type":"type.googleapis.com/envoy.admin.v3.ClustersConfigDump","version_info":"v1"},
		{"@type":"type.googleapis.com/envoy.admin.v3.EndpointsConfigDump","version_info":"v1#eds-2"}
	]}`))
	if got != "v1" || len(resources) != 1 || resources[0].Version != "v1" {
		t.Fatalf("got=%q resources=%+v", got, resources)
	}
}

func TestConfigDumpVersionsReadsStaticBootstrapMetadata(t *testing.T) {
	got, resources := configDumpVersions([]byte(`{"configs":[{
		"@type":"type.googleapis.com/envoy.admin.v3.BootstrapConfigDump",
		"bootstrap":{"node":{"metadata":{"esgw.config_version":"static-v1","unrelated":"ignore"}}}
	}]}`))
	if got != "static-v1" || len(resources) != 1 || resources[0] != (ResourceVersion{Type: "static-bootstrap", Version: "static-v1"}) {
		t.Fatalf("got=%q resources=%+v", got, resources)
	}
}

func TestObserveProcessReadsCommandLineRestartEpoch(t *testing.T) {
	t.Parallel()
	service := New("node-1", fakeAdmin{responses: map[string][]byte{
		"/ready":       []byte("LIVE\n"),
		"/server_info": []byte(`{"state":"LIVE","command_line_options":{"restart_epoch":1}}`),
	}})
	ready, epoch, err := service.ObserveProcess(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !ready || epoch != 1 {
		t.Fatalf("ready=%v epoch=%d", ready, epoch)
	}
}

func TestServiceParsesListenersAndClusters(t *testing.T) {
	service := New("node-1", fakeAdmin{responses: map[string][]byte{
		"/server_info":             []byte(`{"version":"1.30","state":"LIVE","uptime_current_epoch":"12","command_line_options":{"restart_epoch":2}}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"name":"lis/web","address":{"socket_address":{"address":"0.0.0.0","port_value":443}}},{"name":"rc/web","virtual_hosts":[{"name":"vh/api","domains":["example.test"]}]}]}`),
		"/clusters?format=json":    []byte(`{"cluster_statuses":[{"name":"us/api","host_statuses":[{"address":{"socket_address":{"address":"10.0.0.7","port_value":8080}},"health_status":"healthy","weight":3},{"address":{"socket_address":{"address":"10.0.0.8","port_value":8080}},"health_status":"failed_active_health_check"}]}]}`),
	}})
	state, err := service.CurrentState(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Listeners) != 1 || state.Listeners[0].Address != "0.0.0.0:443" {
		t.Fatalf("listeners=%+v", state.Listeners)
	}
	if len(state.Routes) != 1 || len(state.Routes[0].VirtualHosts) != 1 {
		t.Fatalf("routes=%+v", state.Routes)
	}
	if got := state.Listeners[0].Owner; got == nil || got.Kind != "Listener" || got.Name != "web" {
		t.Fatalf("listener owner=%+v", got)
	}
	if len(state.Clusters) != 1 || len(state.Clusters[0].Endpoints) != 2 {
		t.Fatalf("clusters=%+v", state.Clusters)
	}
	if got := state.Clusters[0].Endpoints[0]; got.Address != "10.0.0.7" || got.Port != 8080 || got.Health != "HEALTHY" || got.Weight != 3 {
		t.Fatalf("endpoint=%+v", got)
	}
	if got := state.Clusters[0].Endpoints[1]; got.Health != "UNHEALTHY" {
		t.Fatalf("failed endpoint=%+v", got)
	}
}

func TestServiceCollectsReadyStatsAndCerts(t *testing.T) {
	service := New("node-1", fakeAdmin{responses: map[string][]byte{
		"/ready":                   []byte("LIVE\n"),
		"/stats?format=json":       []byte(`{"stats":[{"name":"cluster.us/api.upstream_rq_total","value":12},{"name":"http.lis/web.downstream_rq_2xx","value":"7"}]}`),
		"/certs":                   []byte(`{"certificates":[{"name":"crt/web/0","subject":"CN=example.test","serial_number":"42","subject_alt_names":["example.test"],"expiration_time":"2099-01-01T00:00:00Z"}]}`),
		"/server_info":             []byte(`{"version":"1.30","state":"LIVE"}`),
		"/config_dump?include_eds": []byte(`{"configs":[]}`),
		"/clusters?format=json":    []byte(`{"cluster_statuses":[]}`),
	}})
	stop := service.Start(context.Background(), PollConfig{
		ReadyInterval: 1 * time.Millisecond, StatsInterval: 1 * time.Millisecond,
		ClustersInterval: time.Hour, ConfigInterval: time.Hour, CertsInterval: 1 * time.Millisecond,
	})
	defer stop()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		state, _ := service.CurrentState(context.Background(), false)
		series, _ := service.Series(context.Background(), SeriesQuery{})
		if state.Ready && len(state.Certs) == 1 && len(series) == 2 {
			if state.Certs[0].Owner == nil || state.Certs[0].Owner.Name != "web" {
				t.Fatalf("cert owner=%+v", state.Certs[0].Owner)
			}
			return
		}
		time.Sleep(time.Millisecond)
	}
	state, _ := service.CurrentState(context.Background(), false)
	series, _ := service.Series(context.Background(), SeriesQuery{})
	t.Fatalf("collector did not converge: state=%+v series=%+v", state, series)
}

func TestParseStatsAndCerts(t *testing.T) {
	samples := parseStats([]byte(`{"stats":[
		{"name":"listener.0.0.0.0_443.downstream_cx_active","value":3},
		{"name":"foo","value":false},
		{"histograms":{"supported_quantiles":[0,50,90,99],"computed_quantiles":[
			{"name":"cluster.us/api.upstream_rq_time","values":[{"interval":0,"cumulative":0},{"interval":12.4,"cumulative":20},{"interval":42,"cumulative":50},{"interval":99,"cumulative":100}]}
		]}}
	]}`))
	if len(samples) != 4 || samples[0].Key.Dim != "listener" || samples[0].Value != 3 {
		t.Fatalf("samples=%+v", samples)
	}
	if samples[1].Key.Dim != "cluster" || samples[1].Key.Name != "us/api" || samples[1].Key.Metric != "latency_ms.p50" || samples[1].Value != 12 || samples[2].Key.Metric != "latency_ms.p90" || samples[3].Key.Metric != "latency_ms.p99" {
		t.Fatalf("histogram samples=%+v", samples)
	}
	certs := parseCerts([]byte(`{"certificates":[{"name":"crt/web/0","expiration_time":"2099-01-01T00:00:00Z","days_until_expiration":12}]}`))
	if len(certs) != 1 || certs[0].DaysLeft != 12 || certs[0].Owner.Name != "web" {
		t.Fatalf("certs=%+v", certs)
	}
}

func TestParseStatsPreservesRouteAndDottedClusterNames(t *testing.T) {
	samples := parseStats([]byte(`{"stats":[
		{"name":"vhost.api.vhost.route.rt/checkout.v2/canary.upstream_rq_total","value":10},
		{"name":"cluster.us/payments.v2.upstream_rq_5xx","value":2},
		{"name":"cluster.us/payments.v2.upstream_cx_active","value":4},
		{"name":"cluster.us/payments.v2.membership_healthy","value":3}
	]}`))
	if len(samples) != 4 {
		t.Fatalf("samples=%+v", samples)
	}
	if samples[0].Key.Dim != "route" || samples[0].Key.Name != "rt/checkout.v2/canary" || samples[0].Kind != MetricCounter {
		t.Fatalf("route sample=%+v", samples[0])
	}
	if samples[1].Key.Name != "us/payments.v2" || samples[1].Key.Metric != "responses_5xx" {
		t.Fatalf("dotted cluster sample=%+v", samples[1])
	}
}

func TestBuildSeriesViewsComputesRatesAndMarksResets(t *testing.T) {
	base := time.Date(2026, 7, 23, 12, 0, 0, 0, time.UTC)
	series := []Series{{
		Key: SeriesKey{Dim: "route", Name: "rt/api/0", Metric: "requests_total"}, Kind: string(MetricCounter), Interval: time.Minute,
		Base: base, Values: []int64{100, 120, 5, 15}, Head: 0, Filled: 4,
	}}
	views := BuildSeriesViews(series, 10*time.Minute)
	if len(views) != 1 || len(views[0].Points) != 4 || views[0].Points[0].Value != nil || views[0].Points[2].Value != nil || views[0].ResetAt == nil {
		t.Fatalf("views=%+v", views)
	}
	if got := *views[0].Points[1].Value; got != 20.0/60.0 {
		t.Fatalf("rate=%v", got)
	}
}

func TestBuildSeriesViewsIgnoresResetOutsideWindow(t *testing.T) {
	base := time.Date(2026, 7, 23, 12, 0, 0, 0, time.UTC)
	series := []Series{{
		Key: SeriesKey{Dim: "cluster", Name: "us/api", Metric: "requests_total"}, Kind: string(MetricCounter), Interval: time.Minute,
		Base: base, Values: []int64{100, 5, 15, 25}, Head: 0, Filled: 4,
	}}
	views := BuildSeriesViews(series, 90*time.Second)
	if len(views) != 1 || views[0].ResetAt != nil || len(views[0].Points) != 2 {
		t.Fatalf("views=%+v", views)
	}
}

func TestSeriesStoreRingAndCardinality(t *testing.T) {
	store := NewSeriesStore(2, 1, time.Second)
	key := SeriesKey{Dim: "listener", Name: "lis/web", Metric: "rq_total"}
	base := time.Unix(100, 0)
	for i := int64(1); i <= 3; i++ {
		if err := store.Add(key, i, base.Add(time.Duration(i)*time.Second)); err != nil {
			t.Fatal(err)
		}
	}
	series := store.Snapshot()
	if len(series) != 1 || series[0].Filled != 2 || !reflect.DeepEqual(series[0].Values, []int64{2, 3}) {
		t.Fatalf("series=%+v", series)
	}
	points := series[0].OrderedPoints()
	if len(points) != 2 || !points[0].At.Equal(base.Add(2*time.Second)) || !points[1].At.Equal(base.Add(3*time.Second)) {
		t.Fatalf("points=%+v", points)
	}
	if err := store.AddMetric(key, 4, base.Add(4*time.Second), string(MetricCounter)); err == nil {
		t.Fatal("expected metric kind mutation error")
	}
	if err := store.Add(SeriesKey{Name: "another"}, 1, base); err == nil {
		t.Fatal("expected cardinality limit error")
	}
}

func TestSeriesQueryFiltersBeforeCopyingLogicalSamples(t *testing.T) {
	const cardinality = 5000
	const maximumStoreHeap = 128 << 20
	runtime.GC()
	var before runtime.MemStats
	runtime.ReadMemStats(&before)
	service := New("node-1", fakeAdmin{})
	service.series = NewSeriesStore(2160, cardinality, 10*time.Second)
	base := time.Unix(100, 0)
	for index := range cardinality {
		key := SeriesKey{Dim: "cluster", Name: fmt.Sprintf("cluster-%04d", index), Metric: "requests_total"}
		if err := service.series.AddMetric(key, int64(index), base, string(MetricCounter)); err != nil {
			t.Fatal(err)
		}
	}
	runtime.GC()
	var after runtime.MemStats
	runtime.ReadMemStats(&after)
	storeHeap := after.HeapAlloc - before.HeapAlloc
	if storeHeap > maximumStoreHeap {
		t.Fatalf("maximum-cardinality series store heap = %d bytes, limit = %d", storeHeap, maximumStoreHeap)
	}
	t.Logf("maximum-cardinality series store heap=%d bytes", storeHeap)

	series, err := service.Series(context.Background(), SeriesQuery{Dim: "cluster", Name: "cluster-4999", Metric: "requests_total"})
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 1 || len(series[0].Values) != 1 || series[0].Values[0] != 4999 {
		t.Fatalf("narrow query copied unexpected series or capacity: %+v", series)
	}
	series[0].Values[0] = -1
	again, err := service.Series(context.Background(), SeriesQuery{Name: "cluster-4999"})
	if err != nil || len(again) != 1 || again[0].Values[0] != 4999 {
		t.Fatalf("snapshot was not defensive: series=%+v err=%v", again, err)
	}
}

func TestSeriesQueryLimitIsDeterministicBeforeBufferCopy(t *testing.T) {
	service := New("node-1", fakeAdmin{})
	service.series = NewSeriesStore(2160, 3, 10*time.Second)
	for _, name := range []string{"charlie", "alpha", "bravo"} {
		if err := service.series.Add(SeriesKey{Dim: "cluster", Name: name, Metric: "requests_total"}, 1, time.Unix(100, 0)); err != nil {
			t.Fatal(err)
		}
	}
	series, err := service.Series(context.Background(), SeriesQuery{Dim: "cluster", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(series) != 2 || series[0].Key.Name != "alpha" || series[1].Key.Name != "bravo" {
		t.Fatalf("limited series = %+v", series)
	}
}

func TestSeriesSummaryMatchesFullViewAggregationInputs(t *testing.T) {
	store := NewSeriesStore(4, 1, time.Minute)
	key := SeriesKey{Dim: "cluster", Name: "api", Metric: "requests_total"}
	base := time.Date(2026, 7, 24, 0, 0, 0, 0, time.UTC)
	for index, value := range []int64{100, 120, 5, 25} {
		if err := store.AddMetric(key, value, base.Add(time.Duration(index)*time.Minute), string(MetricCounter)); err != nil {
			t.Fatal(err)
		}
	}
	full := BuildSeriesViews(store.Snapshot(), 10*time.Minute)[0]
	summary := store.SummaryMatching(SeriesQuery{}, 10*time.Minute)[0]
	fullValue, fullOK := lastSeriesPoint(full)
	summaryValue, summaryOK := lastSeriesPoint(summary)
	if fullOK != summaryOK || fullValue != summaryValue || full.ResetAt == nil || summary.ResetAt == nil ||
		len(summary.Points) > 2 || summary.Points[0].At != full.Points[0].At {
		t.Fatalf("full=%+v summary=%+v", full, summary)
	}
}

func lastSeriesPoint(series SeriesView) (float64, bool) {
	for index := len(series.Points) - 1; index >= 0; index-- {
		if series.Points[index].Value != nil {
			return *series.Points[index].Value, true
		}
	}
	return 0, false
}

func TestHTTPClientReadOnlyEndpointsAndPrometheus(t *testing.T) {
	requests := make(chan string, 2)
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- r.URL.RequestURI()
		if r.URL.Path == "/stats/prometheus" {
			w.Header().Set("Content-Type", "text/plain")
			_, _ = io.WriteString(w, "envoy_requests_total 1\n")
			return
		}
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	server.Start()
	defer server.Close()
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", server.Listener.Addr().String())
	}}
	client := &HTTPClient{Address: server.Listener.Addr().String(), Client: &http.Client{Transport: transport}}
	body, err := client.Get(context.Background(), "/ready")
	if err != nil || string(body) != `{"ok":true}` {
		t.Fatalf("body=%s err=%v", body, err)
	}
	var out strings.Builder
	if err := client.Prometheus(context.Background(), &out); err != nil || out.String() != "envoy_requests_total 1\n" {
		t.Fatalf("prometheus=%q err=%v", out.String(), err)
	}
	close(requests)
	var got []string
	for path := range requests {
		got = append(got, path)
	}
	if !reflect.DeepEqual(got, []string{"/ready", "/stats/prometheus"}) {
		t.Fatalf("requests=%v", got)
	}
	if _, err := client.Get(context.Background(), "/quitquitquit"); err == nil {
		t.Fatal("expected write path rejection")
	}
}

func TestHTTPClientErrorsAndDecodeJSON(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusForbidden)
	}))
	server.Listener = ln
	server.Start()
	defer server.Close()
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", ln.Addr().String())
	}}
	client := &HTTPClient{Address: ln.Addr().String(), Client: &http.Client{Transport: transport}}
	if _, err := client.Get(context.Background(), "/ready"); err == nil || !strings.Contains(err.Error(), "status 403") {
		t.Fatalf("err=%v", err)
	}
	if _, err := DecodeJSON[map[string]string]([]byte("{")); err == nil {
		t.Fatal("expected JSON decode error")
	}
	if _, err := (&HTTPClient{}).Get(context.Background(), "/ready"); err == nil {
		t.Fatal("expected empty address error")
	}
	if _, err := (&HTTPClient{Address: "bad-address"}).Get(context.Background(), "/ready"); err == nil {
		t.Fatal("expected invalid address error")
	}
}

func TestServiceRetainsStaleSnapshot(t *testing.T) {
	service := New("node-1", failingAdmin{})
	service.mu.Lock()
	service.current = DataPlaneState{NodeID: "node-1", LastSuccessAt: time.Now()}
	service.mu.Unlock()
	state, err := service.CurrentState(context.Background(), true)
	if err == nil || !state.Stale || state.LastSuccessAt.IsZero() {
		t.Fatalf("state=%+v err=%v", state, err)
	}
}

type failingAdmin struct{}

func (failingAdmin) Get(context.Context, string) ([]byte, error) { return nil, io.ErrUnexpectedEOF }
func (failingAdmin) Prometheus(context.Context, io.Writer) error { return io.ErrUnexpectedEOF }

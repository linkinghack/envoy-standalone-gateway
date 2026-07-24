package state

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestHTTPClientAdminMetricsUseFixedEndpoints(t *testing.T) {
	metrics := &fakeAdminMetrics{}
	client := &HTTPClient{
		Address: "127.0.0.1:9901", Metrics: metrics,
		Client: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			switch request.URL.RequestURI() {
			case "/ready":
				return adminResponse(http.StatusOK, "LIVE"), nil
			case "/server_info":
				return adminResponse(http.StatusServiceUnavailable, "not live"), nil
			case "/stats/prometheus":
				return adminResponse(http.StatusOK, "envoy_server_live 1\n"), nil
			default:
				return nil, errors.New("unexpected request")
			}
		})},
	}
	if _, err := client.Get(context.Background(), "/ready"); err != nil {
		t.Fatal(err)
	}
	if _, err := client.Get(context.Background(), "/server_info"); err == nil {
		t.Fatal("non-2xx server_info should fail")
	}
	if _, err := client.Get(context.Background(), "/runtime_modify?secret=1"); err == nil {
		t.Fatal("unsafe admin path should fail")
	}
	var output bytes.Buffer
	if err := client.Prometheus(context.Background(), &output); err != nil {
		t.Fatal(err)
	}
	if output.String() != "envoy_server_live 1\n" {
		t.Fatalf("prometheus body = %q", output.String())
	}
	want := []adminMetricEvent{
		{endpoint: "ready", result: "success"},
		{endpoint: "server_info", result: "error"},
		{endpoint: "unknown", result: "error"},
		{endpoint: "stats_prometheus", result: "success"},
	}
	if len(metrics.events) != len(want) {
		t.Fatalf("admin metric events = %+v", metrics.events)
	}
	for index := range want {
		if metrics.events[index].endpoint != want[index].endpoint || metrics.events[index].result != want[index].result {
			t.Fatalf("admin metric event %d = %+v, want %+v", index, metrics.events[index], want[index])
		}
	}
}

func TestHTTPClientRejectsOversizedAdminResponses(t *testing.T) {
	client := &HTTPClient{
		Address: "127.0.0.1:9901",
		Client: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(io.LimitReader(zeroReader{}, maxAdminResponseBytes+1)),
				Header:     make(http.Header),
			}, nil
		})},
	}
	if _, err := client.Get(context.Background(), "/stats?format=json"); !errors.Is(err, ErrAdminResponseTooLarge) {
		t.Fatalf("oversized JSON response error = %v", err)
	}
	var output bytes.Buffer
	if err := client.Prometheus(context.Background(), &output); !errors.Is(err, ErrAdminResponseTooLarge) {
		t.Fatalf("oversized Prometheus response error = %v", err)
	}
	if int64(output.Len()) > maxAdminResponseBytes {
		t.Fatalf("oversized response wrote %d bytes", output.Len())
	}
}

type zeroReader struct{}

func (zeroReader) Read(content []byte) (int, error) {
	clear(content)
	return len(content), nil
}

type adminMetricEvent struct {
	endpoint string
	result   string
}

type fakeAdminMetrics struct {
	events []adminMetricEvent
}

func (m *fakeAdminMetrics) ObserveAdminRequest(endpoint, result string, _ time.Duration) {
	m.events = append(m.events, adminMetricEvent{endpoint: endpoint, result: result})
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) { return fn(request) }

func adminResponse(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Body:       io.NopCloser(strings.NewReader(body)),
		Header:     make(http.Header),
	}
}

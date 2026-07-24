package metrics

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"
	"github.com/prometheus/common/expfmt"
	"github.com/prometheus/common/model"
)

func TestRegistryExpositionAndBoundedLabels(t *testing.T) {
	registry := New(Options{
		Version: "1.2.3", StartTime: time.Unix(123, 0),
		OperationIDs: []string{"getHealth", "publishConfig"},
	})
	registry.ObserveHTTPRequest("getHealth", http.MethodGet, http.StatusNoContent, 25*time.Millisecond)
	registry.ObserveHTTPRequest("/api/private/alice", "TRACE", 799, time.Millisecond)
	registry.ObservePublishRun("xds", "EFFECTIVE")
	registry.ObservePublishRun("tenant-a", "database exploded: password=secret")
	registry.ObservePublishConfirm("static", 3*time.Second)
	registry.ObserveAdminRequest("stats", "success", 10*time.Millisecond)
	registry.ObserveAdminRequest("/runtime_modify", "token-secret", time.Millisecond)
	registry.SetDiscoveryStatus("active")
	registry.SetDiscoveryCache(7, 19)
	registry.ObserveDiscoverySync("success")

	response := httptest.NewRecorder()
	registry.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("metrics status = %d: %s", response.Code, response.Body.String())
	}
	parser := expfmt.NewTextParser(model.UTF8Validation)
	families, err := parser.TextToMetricFamilies(bytes.NewReader(response.Body.Bytes()))
	if err != nil {
		t.Fatalf("parse Prometheus exposition: %v", err)
	}
	for _, name := range []string{
		"esgw_build_info", "esgw_process_start_time_seconds", "go_goroutines", "process_resident_memory_bytes",
		"esgw_http_requests_total", "esgw_http_request_duration_seconds", "esgw_publish_runs_total",
		"esgw_publish_confirm_duration_seconds", "esgw_envoy_admin_requests_total",
		"esgw_envoy_admin_request_duration_seconds", "esgw_discovery_status",
		"esgw_discovery_cached_services", "esgw_discovery_cached_ready_endpoints", "esgw_discovery_sync_total",
	} {
		family := families[name]
		if family == nil || family.GetHelp() == "" || family.Type == nil {
			t.Errorf("metric %s is missing HELP/TYPE", name)
		}
	}
	assertMetricValue(t, families["esgw_build_info"], 1, map[string]string{"version": "1.2.3"})
	assertMetricValue(t, families["esgw_process_start_time_seconds"], 123, nil)
	assertMetricValue(t, families["esgw_http_requests_total"], 1, map[string]string{
		"operation": "getHealth", "method": http.MethodGet, "status_class": "2xx",
	})
	assertMetricValue(t, families["esgw_http_requests_total"], 1, map[string]string{
		"operation": unknownLabel, "method": unknownLabel, "status_class": unknownLabel,
	})
	assertMetricValue(t, families["esgw_discovery_status"], 1, map[string]string{"state": "active"})
	if metricWithLabels(families["esgw_discovery_status"], map[string]string{"state": unknownLabel}) != nil {
		t.Fatal("discovery status exposed a state outside disabled/degraded/active")
	}
	assertMetricValue(t, families["esgw_discovery_cached_services"], 7, nil)
	assertMetricValue(t, families["esgw_discovery_cached_ready_endpoints"], 19, nil)

	for _, forbidden := range []string{
		"/api/private/alice", "tenant-a", "database exploded", "password=secret", "/runtime_modify", "token-secret",
	} {
		if strings.Contains(response.Body.String(), forbidden) {
			t.Errorf("metrics leaked forbidden label content %q", forbidden)
		}
	}
	assertCustomLabelInventory(t, families)
}

func TestRegistriesAreIsolatedAndConcurrentSafe(t *testing.T) {
	first := New(Options{Version: "first", OperationIDs: []string{"getHealth"}})
	second := New(Options{Version: "second", OperationIDs: []string{"getHealth"}})
	const workers = 32
	const observations = 100
	var wait sync.WaitGroup
	for worker := 0; worker < workers; worker++ {
		wait.Add(1)
		go func() {
			defer wait.Done()
			for index := 0; index < observations; index++ {
				first.ObserveHTTPRequest("getHealth", http.MethodGet, http.StatusOK, time.Millisecond)
				first.SetDiscoveryStatus("active")
				first.SetDiscoveryCache(index, index*2)
			}
		}()
	}
	wait.Wait()

	firstFamilies, err := scrapeFamilies(first)
	if err != nil {
		t.Fatal(err)
	}
	secondFamilies, err := scrapeFamilies(second)
	if err != nil {
		t.Fatal(err)
	}
	assertMetricValue(t, firstFamilies["esgw_http_requests_total"], workers*observations, map[string]string{
		"operation": "getHealth", "method": http.MethodGet, "status_class": "2xx",
	})
	if secondFamilies["esgw_http_requests_total"] != nil {
		t.Fatal("second private registry received first registry observations")
	}
	assertMetricValue(t, firstFamilies["esgw_build_info"], 1, map[string]string{"version": "first"})
	assertMetricValue(t, secondFamilies["esgw_build_info"], 1, map[string]string{"version": "second"})
}

func TestRegistryDoesNotPollutePrometheusDefaults(t *testing.T) {
	_ = New(Options{Version: "private", OperationIDs: []string{"getHealth"}})
	families, err := prometheus.DefaultGatherer.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, family := range families {
		if strings.HasPrefix(family.GetName(), "esgw_") {
			t.Fatalf("private metric %s was registered globally", family.GetName())
		}
	}
}

func scrapeFamilies(registry *Registry) (map[string]*dto.MetricFamily, error) {
	response := httptest.NewRecorder()
	registry.Handler().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	parser := expfmt.NewTextParser(model.UTF8Validation)
	return parser.TextToMetricFamilies(bytes.NewReader(response.Body.Bytes()))
}

func assertCustomLabelInventory(t *testing.T, families map[string]*dto.MetricFamily) {
	t.Helper()
	allowedNames := map[string]bool{
		"version": true, "operation": true, "method": true, "status_class": true,
		"mode": true, "state": true, "endpoint": true, "result": true,
	}
	for name, family := range families {
		if !strings.HasPrefix(name, "esgw_") {
			continue
		}
		for _, metric := range family.Metric {
			for _, label := range metric.Label {
				if !allowedNames[label.GetName()] {
					t.Errorf("custom metric %s has unbounded label name %q", name, label.GetName())
				}
			}
		}
	}
}

func assertMetricValue(t *testing.T, family *dto.MetricFamily, want float64, labels map[string]string) {
	t.Helper()
	if family == nil {
		t.Fatalf("metric family is missing for labels %v", labels)
	}
	if metric := metricWithLabels(family, labels); metric != nil {
		value := metric.GetGauge().GetValue()
		if metric.Counter != nil {
			value = metric.GetCounter().GetValue()
		}
		if value != want {
			t.Fatalf("metric %s labels %v = %v, want %v", family.GetName(), labels, value, want)
		}
		return
	}
	t.Fatalf("metric %s has no sample with labels %v", family.GetName(), labels)
}

func metricWithLabels(family *dto.MetricFamily, labels map[string]string) *dto.Metric {
	if family == nil {
		return nil
	}
	for _, metric := range family.Metric {
		if labelsMatch(metric, labels) {
			return metric
		}
	}
	return nil
}

func labelsMatch(metric *dto.Metric, want map[string]string) bool {
	if len(metric.Label) != len(want) {
		return false
	}
	for _, label := range metric.Label {
		if want[label.GetName()] != label.GetValue() {
			return false
		}
	}
	return true
}

// Package metrics owns the management plane's private Prometheus registry.
package metrics

import (
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const unknownLabel = "unknown"

var processStartedAt = time.Now()

// Options identifies the process and bounds allowed HTTP operation labels.
type Options struct {
	Version      string
	StartTime    time.Time
	OperationIDs []string
}

// Registry contains only explicitly registered esgw, Go and process metrics.
// It intentionally never touches prometheus.DefaultRegisterer.
type Registry struct {
	registry        *prometheus.Registry
	operationLabels map[string]struct{}

	httpRequests       *prometheus.CounterVec
	httpDuration       *prometheus.HistogramVec
	publishRuns        *prometheus.CounterVec
	publishConfirm     *prometheus.HistogramVec
	adminRequests      *prometheus.CounterVec
	adminDuration      *prometheus.HistogramVec
	discoveryStatus    *prometheus.GaugeVec
	discoveryServices  prometheus.Gauge
	discoveryEndpoints prometheus.Gauge
	discoverySync      *prometheus.CounterVec
}

// New constructs an isolated management-plane Prometheus registry.
func New(options Options) *Registry {
	if options.Version == "" {
		options.Version = unknownLabel
	}
	if options.StartTime.IsZero() {
		options.StartTime = processStartedAt
	}
	registry := prometheus.NewRegistry()
	metrics := &Registry{
		registry: registry, operationLabels: labelSet(options.OperationIDs...),
		httpRequests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "esgw_http_requests_total", Help: "Total management HTTP requests by OpenAPI operation, method and status class.",
		}, []string{"operation", "method", "status_class"}),
		httpDuration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "esgw_http_request_duration_seconds", Help: "Management HTTP request duration by OpenAPI operation and method.",
			Buckets: prometheus.DefBuckets,
		}, []string{"operation", "method"}),
		publishRuns: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "esgw_publish_runs_total", Help: "Total publish runs reaching a terminal state.",
		}, []string{"mode", "state"}),
		publishConfirm: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "esgw_publish_confirm_duration_seconds", Help: "Time from publish run creation until data-plane confirmation.",
			Buckets: []float64{0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600},
		}, []string{"mode"}),
		adminRequests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "esgw_envoy_admin_requests_total", Help: "Total read-only Envoy admin requests by endpoint and result.",
		}, []string{"endpoint", "result"}),
		adminDuration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name: "esgw_envoy_admin_request_duration_seconds", Help: "Read-only Envoy admin request duration by endpoint.",
			Buckets: prometheus.DefBuckets,
		}, []string{"endpoint"}),
		discoveryStatus: prometheus.NewGaugeVec(prometheus.GaugeOpts{
			Name: "esgw_discovery_status", Help: "Current Kubernetes discovery state as a one-hot gauge.",
		}, []string{"state"}),
		discoveryServices: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "esgw_discovery_cached_services", Help: "Services currently held in the Kubernetes discovery cache.",
		}),
		discoveryEndpoints: prometheus.NewGauge(prometheus.GaugeOpts{
			Name: "esgw_discovery_cached_ready_endpoints", Help: "Ready endpoints currently held in the Kubernetes discovery cache.",
		}),
		discoverySync: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "esgw_discovery_sync_total", Help: "Total Kubernetes discovery cache sync attempts by result.",
		}, []string{"result"}),
	}
	buildInfo := prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "esgw_build_info", Help: "Build information for the running esgw management plane.",
	}, []string{"version"})
	buildInfo.WithLabelValues(options.Version).Set(1)
	processStart := prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "esgw_process_start_time_seconds", Help: "Start time of the esgw process since Unix epoch in seconds.",
	})
	processStart.Set(float64(options.StartTime.UnixNano()) / float64(time.Second))
	registry.MustRegister(
		buildInfo,
		processStart,
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		metrics.httpRequests,
		metrics.httpDuration,
		metrics.publishRuns,
		metrics.publishConfirm,
		metrics.adminRequests,
		metrics.adminDuration,
		metrics.discoveryStatus,
		metrics.discoveryServices,
		metrics.discoveryEndpoints,
		metrics.discoverySync,
	)
	metrics.SetDiscoveryStatus("disabled")
	return metrics
}

// Handler exposes the registry in Prometheus text format.
func (m *Registry) Handler() http.Handler {
	return promhttp.HandlerFor(m.registry, promhttp.HandlerOpts{})
}

// ObserveHTTPRequest records one bounded management API request observation.
func (m *Registry) ObserveHTTPRequest(operation, method string, status int, duration time.Duration) {
	operation = normalize(operation, m.operationLabels)
	method = normalize(method, methodLabels)
	statusClass := statusClass(status)
	m.httpRequests.WithLabelValues(operation, method, statusClass).Inc()
	m.httpDuration.WithLabelValues(operation, method).Observe(duration.Seconds())
}

// ObservePublishRun records a publish run reaching a terminal state.
func (m *Registry) ObservePublishRun(mode, state string) {
	m.publishRuns.WithLabelValues(normalize(mode, modeLabels), normalize(state, publishStateLabels)).Inc()
}

// ObservePublishConfirm records the time until Envoy confirms a publication.
func (m *Registry) ObservePublishConfirm(mode string, duration time.Duration) {
	m.publishConfirm.WithLabelValues(normalize(mode, modeLabels)).Observe(duration.Seconds())
}

// ObserveAdminRequest records one bounded Envoy admin request observation.
func (m *Registry) ObserveAdminRequest(endpoint, result string, duration time.Duration) {
	endpoint = normalize(endpoint, adminEndpointLabels)
	m.adminRequests.WithLabelValues(endpoint, normalize(result, resultLabels)).Inc()
	m.adminDuration.WithLabelValues(endpoint).Observe(duration.Seconds())
}

// SetDiscoveryStatus updates the one-hot Kubernetes discovery state gauges.
func (m *Registry) SetDiscoveryStatus(state string) {
	if _, ok := discoveryStateLabels[state]; !ok {
		state = "degraded"
	}
	for _, candidate := range []string{"disabled", "degraded", "active"} {
		value := 0.0
		if candidate == state {
			value = 1
		}
		m.discoveryStatus.WithLabelValues(candidate).Set(value)
	}
}

// SetDiscoveryCache updates aggregate bounded discovery cache sizes.
func (m *Registry) SetDiscoveryCache(services, readyEndpoints int) {
	m.discoveryServices.Set(float64(max(services, 0)))
	m.discoveryEndpoints.Set(float64(max(readyEndpoints, 0)))
}

// ObserveDiscoverySync records a discovery cache synchronization result.
func (m *Registry) ObserveDiscoverySync(result string) {
	m.discoverySync.WithLabelValues(normalize(result, resultLabels)).Inc()
}

func normalize(value string, allowed map[string]struct{}) string {
	if _, ok := allowed[value]; ok {
		return value
	}
	return unknownLabel
}

func statusClass(status int) string {
	switch status / 100 {
	case 1:
		return "1xx"
	case 2:
		return "2xx"
	case 3:
		return "3xx"
	case 4:
		return "4xx"
	case 5:
		return "5xx"
	default:
		return unknownLabel
	}
}

var (
	methodLabels         = labelSet("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE")
	modeLabels           = labelSet("xds", "static")
	publishStateLabels   = labelSet("VALIDATE_FAILED", "PUBLISH_FAILED", "EFFECTIVE", "TIMEOUT")
	adminEndpointLabels  = labelSet("ready", "server_info", "config_dump", "clusters", "stats", "stats_prometheus", "certs")
	resultLabels         = labelSet("success", "error")
	discoveryStateLabels = labelSet("disabled", "degraded", "active")
)

func labelSet(values ...string) map[string]struct{} {
	result := make(map[string]struct{}, len(values))
	for _, value := range values {
		result[value] = struct{}{}
	}
	return result
}

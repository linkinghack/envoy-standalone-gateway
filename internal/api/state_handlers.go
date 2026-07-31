package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"runtime"
	"sort"
	"strconv"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/state"
	buildversion "github.com/linkinghack/envoy-standalone-gateway/internal/version"
)

// StateReader is the bounded read surface exposed by M-STATE.
type StateReader interface {
	CurrentState(context.Context, bool) (*state.DataPlaneState, error)
	Series(context.Context, state.SeriesQuery) ([]state.Series, error)
}

type semanticStatsReader interface {
	QuerySeries(context.Context, state.SeriesQuery, time.Duration) ([]state.SeriesView, error)
}

type semanticStatsSummaryReader interface {
	QuerySeriesSummary(context.Context, state.SeriesQuery, time.Duration) ([]state.SeriesView, error)
}

// StateAPI adapts normalized data-plane state and metrics to HTTP.
type StateAPI struct {
	State      StateReader
	Prometheus http.Handler
	Mode       string
	Topology   string
}

// Handlers returns all state, stats and system operation adapters.
func (a *StateAPI) Handlers() map[string]OperationHandler {
	return map[string]OperationHandler{
		"getStatusSummary":           a.summary,
		"listStatusListeners":        a.listeners,
		"listStatusClusters":         a.clusters,
		"listStatusClusterEndpoints": a.endpoints,
		"listStatusRoutes":           a.routes,
		"listStatusCerts":            a.certs,
		"getStatusTopology":          a.topology,
		"getStatsOverview":           a.statsOverview,
		"listStatsSeries":            a.statsSeries,
		"getSystemInfo":              a.systemInfo,
		"getEnvoyPrometheusStats":    a.envoyPrometheus,
	}
}

func (a *StateAPI) summary(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if !ok {
		return
	}
	endpoints := 0
	for _, cluster := range current.Clusters {
		endpoints += len(cluster.Endpoints)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"nodeId": current.NodeID, "ready": current.Ready, "readyStatus": current.ReadyStatus,
		"stale": current.Stale, "collectedAt": current.CollectedAt, "lastSuccessAt": current.LastSuccessAt,
		"envoy": current.Envoy, "version": current.Version,
		"counts": map[string]int{"listeners": len(current.Listeners), "clusters": len(current.Clusters), "endpoints": endpoints, "routes": len(current.Routes), "certs": len(current.Certs)},
	})
}

func (a *StateAPI) listeners(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if ok {
		writeStateItems(w, current.Listeners, current)
	}
}

func (a *StateAPI) clusters(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if ok {
		writeStateItems(w, current.Clusters, current)
	}
}

func (a *StateAPI) endpoints(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if !ok {
		return
	}
	for _, cluster := range current.Clusters {
		if cluster.Name == r.PathValue("name") {
			writeStateItems(w, cluster.Endpoints, current)
			return
		}
	}
	writeError(w, http.StatusNotFound, "NOT_FOUND", "cluster not found")
}

func (a *StateAPI) routes(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if ok {
		writeStateItems(w, current.Routes, current)
	}
}

func (a *StateAPI) certs(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if ok {
		writeStateItems(w, current.Certs, current)
	}
}

func (a *StateAPI) topology(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if !ok {
		return
	}
	nodes := current.Topology.Nodes
	if nodes == nil {
		nodes = []state.TopologyNode{}
	}
	edges := current.Topology.Edges
	if edges == nil {
		edges = []state.TopologyEdge{}
	}
	warnings := current.Topology.Warnings
	if warnings == nil {
		warnings = []state.TopologyWarning{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"nodes": nodes, "edges": edges, "warnings": warnings, "stale": current.Stale,
		"collectedAt": current.CollectedAt, "lastSuccessAt": current.LastSuccessAt,
		"nodeId": current.NodeID, "ready": current.Ready, "readyStatus": current.ReadyStatus,
		"envoy": current.Envoy, "version": current.Version,
	})
}

func (a *StateAPI) statsOverview(w http.ResponseWriter, r *http.Request) {
	window, ok := parseWindow(w, r)
	if !ok {
		return
	}
	var series []state.SeriesView
	var err error
	if reader, ok := a.State.(semanticStatsSummaryReader); ok {
		series, err = reader.QuerySeriesSummary(r.Context(), state.SeriesQuery{}, window)
	} else {
		series, err = a.semanticSeries(r.Context(), state.SeriesQuery{}, window)
	}
	if err != nil {
		writeStateInternalError(w, err)
		return
	}
	current, err := a.State.CurrentState(r.Context(), false)
	if err != nil {
		writeStateInternalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, aggregateStats(series, window, current))
}

func (a *StateAPI) statsSeries(w http.ResponseWriter, r *http.Request) {
	window, ok := parseWindow(w, r)
	if !ok {
		return
	}
	dimension := r.URL.Query().Get("dimension")
	if dimension != "" && dimension != "route" && dimension != "cluster" && dimension != "listener" {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "dimension must be route, cluster or listener")
		return
	}
	limit, ok := parseSeriesLimit(w, r)
	if !ok {
		return
	}
	series, err := a.semanticSeries(r.Context(), state.SeriesQuery{
		Dim: dimension, Name: r.URL.Query().Get("name"), Metric: r.URL.Query().Get("metric"), Limit: limit,
	}, window)
	if err != nil {
		writeStateInternalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": series, "total": len(series), "window": window.String()})
}

func parseSeriesLimit(w http.ResponseWriter, r *http.Request) (int, bool) {
	raw := r.URL.Query().Get("limit")
	if raw == "" {
		return 200, true
	}
	limit, err := strconv.Atoi(raw)
	if err != nil || limit < 1 || limit > 200 {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "limit must be between 1 and 200")
		return 0, false
	}
	return limit, true
}

func (a *StateAPI) systemInfo(w http.ResponseWriter, r *http.Request) {
	current, ok := a.current(w, r)
	if !ok {
		return
	}
	matrix := append([]string(nil), buildversion.EnvoyMatrixVersions...)
	writeJSON(w, http.StatusOK, map[string]any{
		"version": buildversion.Version, "goVersion": runtime.Version(), "mode": a.Mode, "topology": a.Topology,
		"envoy": map[string]any{"version": current.Envoy.Version, "supportedMinorMin": buildversion.EnvoyMinMinor, "supportedMinorMax": buildversion.EnvoyMaxMinor, "validationMatrix": matrix},
	})
}

func (a *StateAPI) envoyPrometheus(w http.ResponseWriter, r *http.Request) {
	if a.Prometheus == nil {
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNAVAILABLE", "Envoy metrics are unavailable")
		return
	}
	buffer := &bufferedResponse{header: make(http.Header), status: http.StatusOK}
	a.Prometheus.ServeHTTP(buffer, r)
	if buffer.status >= http.StatusBadRequest {
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNAVAILABLE", "Envoy metrics are unavailable")
		return
	}
	for key, values := range buffer.header {
		for _, value := range values {
			w.Header().Add(key, value)
		}
	}
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buffer.body.Bytes())
}

func (a *StateAPI) current(w http.ResponseWriter, r *http.Request) (*state.DataPlaneState, bool) {
	if a.State == nil {
		writeError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "data-plane state is unavailable")
		return nil, false
	}
	current, err := a.State.CurrentState(r.Context(), false)
	if err != nil {
		writeStateInternalError(w, err)
		return nil, false
	}
	if current == nil {
		current = &state.DataPlaneState{Stale: true}
	}
	return current, true
}

func (a *StateAPI) series(ctx context.Context, query state.SeriesQuery, window time.Duration) ([]state.Series, error) {
	if a.State == nil {
		return nil, errors.New("data-plane state is unavailable")
	}
	series, err := a.State.Series(ctx, query)
	if err != nil {
		return nil, err
	}
	for index := range series {
		series[index] = trimSeries(series[index], window)
	}
	sort.Slice(series, func(i, j int) bool {
		return seriesKeyLess(series[i].Key, series[j].Key)
	})
	return series, nil
}

func (a *StateAPI) semanticSeries(ctx context.Context, query state.SeriesQuery, window time.Duration) ([]state.SeriesView, error) {
	if reader, ok := a.State.(semanticStatsReader); ok {
		views, err := reader.QuerySeries(ctx, query, window)
		if err != nil {
			return nil, err
		}
		sort.Slice(views, func(i, j int) bool { return seriesKeyLess(views[i].Key, views[j].Key) })
		return views, nil
	}
	series, err := a.series(ctx, query, window)
	if err != nil {
		return nil, err
	}
	views := state.BuildSeriesViews(series, window)
	sort.Slice(views, func(i, j int) bool { return seriesKeyLess(views[i].Key, views[j].Key) })
	return views, nil
}

func seriesKeyLess(left, right state.SeriesKey) bool {
	return fmt.Sprintf("%s\x00%s\x00%s", left.Dim, left.Name, left.Metric) < fmt.Sprintf("%s\x00%s\x00%s", right.Dim, right.Name, right.Metric)
}

func aggregateStats(series []state.SeriesView, window time.Duration, current *state.DataPlaneState) state.StatsOverview {
	byDimension := map[string]int{}
	trafficDimension := "cluster"
	for _, item := range series {
		byDimension[item.Key.Dim]++
		if item.Key.Dim == "route" && item.Key.Metric == "requests_total" {
			trafficDimension = "route"
		}
	}
	status := map[string]float64{"2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0}
	latency := map[string]float64{"p50": 0, "p90": 0, "p99": 0}
	var requests, connections, membersTotal, membersHealthy, membersDegraded float64
	var remainingRequests, remainingConnections float64
	reset := false
	var startedAt time.Time
	for _, item := range series {
		if item.ResetAt != nil {
			reset = true
		}
		if len(item.Points) > 0 && (startedAt.IsZero() || item.Points[0].At.Before(startedAt)) {
			startedAt = item.Points[0].At
		}
		value, ok := lastPoint(item)
		if !ok {
			continue
		}
		traffic := item.Key.Dim == trafficDimension
		switch item.Key.Metric {
		case "requests_total":
			if traffic {
				requests += value
			}
		case "responses_2xx":
			if traffic {
				status["2xx"] += value
			}
		case "responses_3xx":
			if traffic {
				status["3xx"] += value
			}
		case "responses_4xx":
			if traffic {
				status["4xx"] += value
			}
		case "responses_5xx":
			if traffic {
				status["5xx"] += value
			}
		case "latency_ms.p50":
			if traffic && value > latency["p50"] {
				latency["p50"] = value
			}
		case "latency_ms.p90":
			if traffic && value > latency["p90"] {
				latency["p90"] = value
			}
		case "latency_ms.p99":
			if traffic && value > latency["p99"] {
				latency["p99"] = value
			}
		case "connections_active":
			if item.Key.Dim == "cluster" {
				connections += value
			}
		case "members_total":
			membersTotal += value
		case "members_healthy":
			membersHealthy += value
		case "members_degraded":
			membersDegraded += value
		case "circuit_remaining_requests":
			remainingRequests += value
		case "circuit_remaining_connections":
			remainingConnections += value
		}
	}
	var successRate *float64
	totalResponses := status["2xx"] + status["3xx"] + status["4xx"] + status["5xx"]
	if totalResponses > 0 {
		value := 1 - status["5xx"]/totalResponses
		successRate = &value
	}
	var healthyRate *float64
	if membersTotal > 0 {
		value := membersHealthy / membersTotal
		healthyRate = &value
	}
	collectedAt, stale := time.Time{}, true
	if current != nil {
		collectedAt, stale = current.CollectedAt, current.Stale
	}
	return state.StatsOverview{
		Window: window.String(), CollectedAt: collectedAt, StartedAt: startedAt, Stale: stale,
		Series: len(series), ByDimension: byDimension, RequestsRate: requests, SuccessRate: successRate,
		Status: status, Latency: latency, Connections: int64(connections),
		Health:  state.StatsHealth{Total: int64(membersTotal), Healthy: int64(membersHealthy), Degraded: int64(membersDegraded), HealthyRate: healthyRate},
		Circuit: state.StatsCircuit{RemainingRequests: int64(remainingRequests), RemainingConnections: int64(remainingConnections)}, Reset: reset,
	}
}

func lastPoint(series state.SeriesView) (float64, bool) {
	for index := len(series.Points) - 1; index >= 0; index-- {
		if series.Points[index].Value != nil {
			return *series.Points[index].Value, true
		}
	}
	return 0, false
}

func trimSeries(item state.Series, window time.Duration) state.Series {
	filled := min(item.Filled, len(item.Values))
	if filled == 0 {
		item.Values = nil
		return item
	}
	start := item.Head - filled
	if start < 0 {
		start += len(item.Values)
	}
	ordered := make([]int64, filled)
	for index := range filled {
		ordered[index] = item.Values[(start+index)%len(item.Values)]
	}
	if item.Interval > 0 {
		limit := int(window / item.Interval)
		if limit > 0 && len(ordered) > limit {
			ordered = ordered[len(ordered)-limit:]
		}
	}
	item.Values, item.Head, item.Filled = ordered, 0, len(ordered)
	return item
}

func parseWindow(w http.ResponseWriter, r *http.Request) (time.Duration, bool) {
	raw := r.URL.Query().Get("window")
	if raw == "" {
		raw = "15m"
	}
	allowed := map[string]time.Duration{"5m": 5 * time.Minute, "15m": 15 * time.Minute, "1h": time.Hour, "6h": 6 * time.Hour}
	window, ok := allowed[raw]
	if !ok {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "window must be 5m, 15m, 1h or 6h")
	}
	return window, ok
}

func writeStateItems(w http.ResponseWriter, items any, current *state.DataPlaneState) {
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "stale": current.Stale, "collectedAt": current.CollectedAt})
}

func writeStateInternalError(w http.ResponseWriter, err error) {
	_ = err
	writeError(w, http.StatusInternalServerError, "INTERNAL", "internal server error")
}

type bufferedResponse struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func (r *bufferedResponse) Header() http.Header    { return r.header }
func (r *bufferedResponse) WriteHeader(status int) { r.status = status }
func (r *bufferedResponse) Write(content []byte) (int, error) {
	return r.body.Write(content)
}

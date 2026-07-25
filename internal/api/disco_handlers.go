package api

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/disco"
)

// DiscoAPI adapts the optional Kubernetes discovery query to HTTP operations.
type DiscoAPI struct {
	Discovery disco.Query
}

// Handlers returns all Kubernetes discovery operation adapters.
func (a *DiscoAPI) Handlers() map[string]OperationHandler {
	return map[string]OperationHandler{
		"getDiscoveryEnvironment": a.environment,
		"listKubernetesServices":  a.listServices,
		"getKubernetesService":    a.getService,
	}
}

func (a *DiscoAPI) environment(w http.ResponseWriter, _ *http.Request) {
	if a == nil || a.Discovery == nil {
		writeJSON(w, http.StatusOK, disco.NewDisabledQuery(
			disco.ReasonExplicitlyOff, "Kubernetes discovery is not configured", time.Time{},
		).Status())
		return
	}
	status := a.Discovery.Status()
	if status.State == disco.StateActive {
		namespaces, err := a.Discovery.ListNamespaces()
		if err == nil {
			status.Namespaces = namespaces
		}
	}
	writeJSON(w, http.StatusOK, status)
}

func (a *DiscoAPI) listServices(w http.ResponseWriter, r *http.Request) {
	if !a.configured(w) {
		return
	}
	namespace := r.URL.Query().Get("namespace")
	keyword := r.URL.Query().Get("q")
	if len(namespace) > 63 || len(keyword) > 253 {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "namespace or q exceeds the allowed length")
		return
	}
	limit := 0
	if rawLimit := r.URL.Query().Get("limit"); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "limit must be an integer")
			return
		}
		limit = parsed
	}
	normalizedLimit, err := disco.NormalizeSearchLimit(limit)
	if err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", err.Error())
		return
	}
	items, err := a.Discovery.SearchServices(namespace, keyword, normalizedLimit)
	if err != nil {
		writeDiscoveryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

func (a *DiscoAPI) getService(w http.ResponseWriter, r *http.Request) {
	if !a.configured(w) {
		return
	}
	namespace := strings.TrimSpace(r.PathValue("namespace"))
	name := strings.TrimSpace(r.PathValue("name"))
	if namespace == "" || name == "" {
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "namespace and name are required")
		return
	}
	detail, err := a.Discovery.GetService(namespace, name)
	if err != nil {
		writeDiscoveryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (a *DiscoAPI) configured(w http.ResponseWriter) bool {
	if a == nil || a.Discovery == nil {
		writeError(w, http.StatusConflict, string(disco.CodeDisabled), "Kubernetes discovery is not configured")
		return false
	}
	return true
}

func writeDiscoveryError(w http.ResponseWriter, err error) {
	var queryError *disco.QueryError
	if !errors.As(err, &queryError) {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "internal server error")
		return
	}
	switch queryError.Code {
	case disco.CodeDisabled:
		writeError(w, http.StatusConflict, string(queryError.Code), queryError.Message)
	case disco.CodeDegraded:
		writeError(w, http.StatusServiceUnavailable, string(queryError.Code), queryError.Message)
	case disco.CodeCapacity:
		writeError(w, http.StatusServiceUnavailable, string(queryError.Code), queryError.Message)
	case disco.CodeServiceNotFound:
		writeError(w, http.StatusNotFound, "NOT_FOUND", queryError.Message)
	case disco.CodePortNotFound:
		writeError(w, http.StatusBadRequest, "INVALID_ARGUMENT", queryError.Message)
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL", "internal server error")
	}
}

package api

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/disco"
	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

func TestDiscoEnvironmentAndDisabledHTTP(t *testing.T) {
	t.Parallel()
	observedAt := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	discoveryAPI := &DiscoAPI{Discovery: disco.NewDisabledQuery(disco.ReasonNotInCluster, "not in Kubernetes", observedAt)}
	server := newTestServer(t, nil, nil, discoveryAPI.Handlers())
	cookie := bootstrapCookie(t, server)

	response := apiRequest(t, server, http.MethodGet, "/api/v1/disco/environment", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"state":"disabled"`) || !strings.Contains(response.Body.String(), `"reasonCode":"NOT_IN_CLUSTER"`) {
		t.Fatalf("environment = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services", nil, cookie)
	assertAPIError(t, response, http.StatusConflict, "DISCOVERY_DISABLED")
}

func TestDiscoServicesHTTP(t *testing.T) {
	t.Parallel()
	query := &fakeDiscoQuery{
		status:     disco.Status{State: disco.StateActive, Kubernetes: true, ObservedAt: time.Now()},
		namespaces: []string{"team-a"},
		items: []disco.ServiceCandidate{{
			Namespace: "team-a", Name: "api", ReadyEndpoints: 2,
			Ports: []disco.ServicePort{{Name: "http", Port: 80, TargetPort: "8080", Protocol: "TCP"}},
		}},
		detail: disco.ServiceDetail{
			Namespace: "team-a", Name: "api", Headless: true,
			Snapshots: []disco.EndpointSnapshot{{
				Port:      disco.ServicePort{Name: "http", Port: 80, Protocol: "TCP"},
				Endpoints: []protocol.Endpoint{{Address: "10.0.0.1", Port: 8080}},
			}},
		},
	}
	server := newTestServer(t, nil, nil, (&DiscoAPI{Discovery: query}).Handlers())
	cookie := bootstrapCookie(t, server)

	response := apiRequest(t, server, http.MethodGet, "/api/v1/disco/environment", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"namespaces":["team-a"]`) {
		t.Fatalf("environment = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services?namespace=team-a&q=api&limit=10", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"readyEndpoints":2`) || query.namespace != "team-a" || query.keyword != "api" || query.limit != 10 {
		t.Fatalf("services = %d %s query=%+v", response.Code, response.Body.String(), query)
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services/team-a/api", nil, cookie)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"headless":true`) || !strings.Contains(response.Body.String(), `"10.0.0.1"`) {
		t.Fatalf("service detail = %d %s", response.Code, response.Body.String())
	}
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services?limit=201", nil, cookie)
	assertAPIError(t, response, http.StatusBadRequest, "INVALID_ARGUMENT")
}

func TestDiscoDegradedAndNotFoundHTTP(t *testing.T) {
	t.Parallel()
	query := &fakeDiscoQuery{searchErr: disco.ErrDegraded, detailErr: disco.ErrServiceNotFound}
	server := newTestServer(t, nil, nil, (&DiscoAPI{Discovery: query}).Handlers())
	cookie := bootstrapCookie(t, server)

	response := apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services", nil, cookie)
	assertAPIError(t, response, http.StatusServiceUnavailable, "DISCOVERY_DEGRADED")
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services/default/missing", nil, cookie)
	assertAPIError(t, response, http.StatusNotFound, "NOT_FOUND")
	query.searchErr = disco.ErrCapacity
	response = apiRequest(t, server, http.MethodGet, "/api/v1/disco/k8s/services", nil, cookie)
	assertAPIError(t, response, http.StatusServiceUnavailable, "DISCOVERY_CAPACITY_EXCEEDED")
}

type fakeDiscoQuery struct {
	status               disco.Status
	namespaces           []string
	items                []disco.ServiceCandidate
	detail               disco.ServiceDetail
	searchErr, detailErr error
	namespace, keyword   string
	limit                int
}

func (f *fakeDiscoQuery) Status() disco.Status { return f.status }

func (f *fakeDiscoQuery) ListNamespaces() ([]string, error) {
	return append([]string(nil), f.namespaces...), nil
}

func (f *fakeDiscoQuery) SearchServices(namespace, keyword string, limit int) ([]disco.ServiceCandidate, error) {
	f.namespace, f.keyword, f.limit = namespace, keyword, limit
	if f.searchErr != nil {
		return nil, f.searchErr
	}
	if _, err := disco.NormalizeSearchLimit(limit); err != nil {
		return nil, err
	}
	return append([]disco.ServiceCandidate(nil), f.items...), nil
}

func (f *fakeDiscoQuery) GetService(string, string) (disco.ServiceDetail, error) {
	return f.detail, f.detailErr
}

func (f *fakeDiscoQuery) SnapshotEndpoints(disco.ServiceRef) ([]protocol.Endpoint, error) {
	return nil, errors.New("not used")
}

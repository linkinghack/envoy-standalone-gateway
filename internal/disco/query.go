package disco

import (
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

const (
	DefaultSearchLimit      = 50
	MaxSearchLimit          = 200
	MaxNamespaces           = 32
	MaxCachedServices       = 5000
	MaxCachedEndpointSlices = 10000
	MaxCachedEndpoints      = 100000
	MaxServicePorts         = 64
	MaxServiceEndpoints     = 5000
)

type State string

const (
	StateDisabled State = "disabled"
	StateDegraded State = "degraded"
	StateActive   State = "active"
)

type ReasonCode string

const (
	ReasonNotInCluster     ReasonCode = "NOT_IN_CLUSTER"
	ReasonExplicitlyOff    ReasonCode = "EXPLICITLY_OFF"
	ReasonCacheNotReady    ReasonCode = "CACHE_NOT_READY"
	ReasonCacheCapacity    ReasonCode = "CACHE_CAPACITY_EXCEEDED"
	ReasonAPIUnavailable   ReasonCode = "API_UNAVAILABLE"
	ReasonPermissionDenied ReasonCode = "PERMISSION_DENIED"
)

type Status struct {
	State      State      `json:"state"`
	Kubernetes bool       `json:"kubernetes"`
	ReasonCode ReasonCode `json:"reasonCode,omitempty"`
	Message    string     `json:"message,omitempty"`
	Namespaces []string   `json:"namespaces"`
	ObservedAt time.Time  `json:"observedAt"`
	Stale      bool       `json:"stale"`
}

type ServiceRef struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Port      int32  `json:"port"`
}

type ServicePort struct {
	Name       string `json:"name,omitempty"`
	Port       int32  `json:"port"`
	TargetPort string `json:"targetPort,omitempty"`
	Protocol   string `json:"protocol"`
}

type ServiceCandidate struct {
	Namespace               string        `json:"namespace"`
	Name                    string        `json:"name"`
	Ports                   []ServicePort `json:"ports"`
	PortsTruncated          bool          `json:"portsTruncated,omitempty"`
	ReadyEndpoints          int           `json:"readyEndpoints"`
	ReadyEndpointsTruncated bool          `json:"readyEndpointsTruncated,omitempty"`
}

type EndpointSnapshot struct {
	Port      ServicePort         `json:"port"`
	Endpoints []protocol.Endpoint `json:"endpoints"`
}

type ServiceDetail struct {
	Namespace          string             `json:"namespace"`
	Name               string             `json:"name"`
	Headless           bool               `json:"headless"`
	Snapshots          []EndpointSnapshot `json:"snapshots"`
	PortsTruncated     bool               `json:"portsTruncated,omitempty"`
	EndpointsTruncated bool               `json:"endpointsTruncated,omitempty"`
}

type Query interface {
	Status() Status
	ListNamespaces() ([]string, error)
	SearchServices(namespace, keyword string, limit int) ([]ServiceCandidate, error)
	GetService(namespace, name string) (ServiceDetail, error)
	SnapshotEndpoints(ServiceRef) ([]protocol.Endpoint, error)
}

type ErrorCode string

const (
	CodeDisabled        ErrorCode = "DISCOVERY_DISABLED"
	CodeDegraded        ErrorCode = "DISCOVERY_DEGRADED"
	CodeServiceNotFound ErrorCode = "SERVICE_NOT_FOUND"
	CodePortNotFound    ErrorCode = "PORT_NOT_FOUND"
	CodeCapacity        ErrorCode = "DISCOVERY_CAPACITY_EXCEEDED"
)

type QueryError struct {
	Code    ErrorCode
	Message string
}

func (e *QueryError) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

func (e *QueryError) Is(target error) bool {
	var queryError *QueryError
	return errors.As(target, &queryError) && e != nil && e.Code == queryError.Code
}

var (
	ErrDisabled        = &QueryError{Code: CodeDisabled, Message: "Kubernetes discovery is disabled"}
	ErrDegraded        = &QueryError{Code: CodeDegraded, Message: "Kubernetes discovery is degraded"}
	ErrServiceNotFound = &QueryError{Code: CodeServiceNotFound, Message: "Kubernetes Service was not found"}
	ErrPortNotFound    = &QueryError{Code: CodePortNotFound, Message: "Kubernetes Service port was not found"}
	ErrCapacity        = &QueryError{Code: CodeCapacity, Message: "Kubernetes discovery result exceeds the configured capacity"}
)

type DisabledQuery struct {
	status Status
}

func NewDisabledQuery(reason ReasonCode, message string, observedAt time.Time) *DisabledQuery {
	if observedAt.IsZero() {
		observedAt = time.Now()
	}
	return &DisabledQuery{status: Status{
		State: StateDisabled, Kubernetes: false, ReasonCode: reason,
		Message: message, Namespaces: make([]string, 0), ObservedAt: observedAt,
	}}
}

func (q *DisabledQuery) Status() Status {
	status := q.status
	status.Namespaces = copyStrings(status.Namespaces)
	return status
}

func (q *DisabledQuery) ListNamespaces() ([]string, error) {
	return nil, disabledError(q.status)
}

func (q *DisabledQuery) SearchServices(string, string, int) ([]ServiceCandidate, error) {
	return nil, disabledError(q.status)
}

func (q *DisabledQuery) GetService(string, string) (ServiceDetail, error) {
	return ServiceDetail{}, disabledError(q.status)
}

func (q *DisabledQuery) SnapshotEndpoints(ServiceRef) ([]protocol.Endpoint, error) {
	return nil, disabledError(q.status)
}

func disabledError(status Status) error {
	message := ErrDisabled.Message
	if status.Message != "" {
		message = fmt.Sprintf("%s: %s", message, status.Message)
	}
	return &QueryError{Code: CodeDisabled, Message: message}
}

func NormalizeSearchLimit(limit int) (int, error) {
	if limit == 0 {
		return DefaultSearchLimit, nil
	}
	if limit < 1 || limit > MaxSearchLimit {
		return 0, fmt.Errorf("limit must be between 1 and %d", MaxSearchLimit)
	}
	return limit, nil
}

func SortCandidates(candidates []ServiceCandidate) {
	sort.SliceStable(candidates, func(left, right int) bool {
		if candidates[left].Namespace != candidates[right].Namespace {
			return candidates[left].Namespace < candidates[right].Namespace
		}
		return candidates[left].Name < candidates[right].Name
	})
	for index := range candidates {
		SortServicePorts(candidates[index].Ports)
	}
}

func SortServicePorts(ports []ServicePort) {
	sort.SliceStable(ports, func(left, right int) bool {
		if ports[left].Port != ports[right].Port {
			return ports[left].Port < ports[right].Port
		}
		return ports[left].Name < ports[right].Name
	})
}

func SortEndpoints(endpoints []protocol.Endpoint) {
	sort.SliceStable(endpoints, func(left, right int) bool {
		if endpoints[left].Address != endpoints[right].Address {
			return endpoints[left].Address < endpoints[right].Address
		}
		return endpoints[left].Port < endpoints[right].Port
	})
}

func copyStrings(values []string) []string {
	result := make([]string, len(values))
	copy(result, values)
	return result
}

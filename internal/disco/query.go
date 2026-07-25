package disco

import (
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

// DefaultSearchLimit and the remaining limits bound discovery query and cache cardinality.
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

// State describes the availability of Kubernetes discovery.
type State string

// StateDisabled and its peers are the externally visible discovery states.
const (
	StateDisabled State = "disabled"
	StateDegraded State = "degraded"
	StateActive   State = "active"
)

// ReasonCode explains why discovery is disabled or degraded.
type ReasonCode string

// ReasonNotInCluster and its peers are stable discovery status reason codes.
const (
	ReasonNotInCluster     ReasonCode = "NOT_IN_CLUSTER"
	ReasonExplicitlyOff    ReasonCode = "EXPLICITLY_OFF"
	ReasonCacheNotReady    ReasonCode = "CACHE_NOT_READY"
	ReasonCacheCapacity    ReasonCode = "CACHE_CAPACITY_EXCEEDED"
	ReasonAPIUnavailable   ReasonCode = "API_UNAVAILABLE"
	ReasonPermissionDenied ReasonCode = "PERMISSION_DENIED"
)

// Status is the current discovery availability and freshness snapshot.
type Status struct {
	State      State      `json:"state"`
	Kubernetes bool       `json:"kubernetes"`
	ReasonCode ReasonCode `json:"reasonCode,omitempty"`
	Message    string     `json:"message,omitempty"`
	Namespaces []string   `json:"namespaces"`
	ObservedAt time.Time  `json:"observedAt"`
	Stale      bool       `json:"stale"`
}

// ServiceRef selects a Kubernetes Service port for endpoint snapshotting.
type ServiceRef struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Port      int32  `json:"port"`
}

// ServicePort is the bounded, protocol-neutral view of a Kubernetes Service port.
type ServicePort struct {
	Name       string `json:"name,omitempty"`
	Port       int32  `json:"port"`
	TargetPort string `json:"targetPort,omitempty"`
	Protocol   string `json:"protocol"`
}

// ServiceCandidate is a summarized Service returned by discovery search.
type ServiceCandidate struct {
	Namespace               string        `json:"namespace"`
	Name                    string        `json:"name"`
	Ports                   []ServicePort `json:"ports"`
	PortsTruncated          bool          `json:"portsTruncated,omitempty"`
	ReadyEndpoints          int           `json:"readyEndpoints"`
	ReadyEndpointsTruncated bool          `json:"readyEndpointsTruncated,omitempty"`
}

// EndpointSnapshot pairs a Service port with its ready endpoints.
type EndpointSnapshot struct {
	Port      ServicePort         `json:"port"`
	Endpoints []protocol.Endpoint `json:"endpoints"`
}

// ServiceDetail contains every bounded port and endpoint snapshot for a Service.
type ServiceDetail struct {
	Namespace          string             `json:"namespace"`
	Name               string             `json:"name"`
	Headless           bool               `json:"headless"`
	Snapshots          []EndpointSnapshot `json:"snapshots"`
	PortsTruncated     bool               `json:"portsTruncated,omitempty"`
	EndpointsTruncated bool               `json:"endpointsTruncated,omitempty"`
}

// Query exposes read-only, bounded Kubernetes discovery operations.
type Query interface {
	Status() Status
	ListNamespaces() ([]string, error)
	SearchServices(namespace, keyword string, limit int) ([]ServiceCandidate, error)
	GetService(namespace, name string) (ServiceDetail, error)
	SnapshotEndpoints(ServiceRef) ([]protocol.Endpoint, error)
}

// ErrorCode identifies a stable discovery query failure class.
type ErrorCode string

// CodeDisabled and its peers are stable discovery API error codes.
const (
	CodeDisabled        ErrorCode = "DISCOVERY_DISABLED"
	CodeDegraded        ErrorCode = "DISCOVERY_DEGRADED"
	CodeServiceNotFound ErrorCode = "SERVICE_NOT_FOUND"
	CodePortNotFound    ErrorCode = "PORT_NOT_FOUND"
	CodeCapacity        ErrorCode = "DISCOVERY_CAPACITY_EXCEEDED"
)

// QueryError is a typed discovery failure suitable for HTTP error mapping.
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

// Is compares discovery failures by stable error code.
func (e *QueryError) Is(target error) bool {
	var queryError *QueryError
	return errors.As(target, &queryError) && e != nil && e.Code == queryError.Code
}

// ErrDisabled and its peers are reusable discovery query error sentinels.
var (
	ErrDisabled        = &QueryError{Code: CodeDisabled, Message: "Kubernetes discovery is disabled"}
	ErrDegraded        = &QueryError{Code: CodeDegraded, Message: "Kubernetes discovery is degraded"}
	ErrServiceNotFound = &QueryError{Code: CodeServiceNotFound, Message: "Kubernetes Service was not found"}
	ErrPortNotFound    = &QueryError{Code: CodePortNotFound, Message: "Kubernetes Service port was not found"}
	ErrCapacity        = &QueryError{Code: CodeCapacity, Message: "Kubernetes discovery result exceeds the configured capacity"}
)

// DisabledQuery implements Query when Kubernetes discovery is unavailable.
type DisabledQuery struct {
	status Status
}

// NewDisabledQuery returns a Query with a stable disabled status and error surface.
func NewDisabledQuery(reason ReasonCode, message string, observedAt time.Time) *DisabledQuery {
	if observedAt.IsZero() {
		observedAt = time.Now()
	}
	return &DisabledQuery{status: Status{
		State: StateDisabled, Kubernetes: false, ReasonCode: reason,
		Message: message, Namespaces: make([]string, 0), ObservedAt: observedAt,
	}}
}

// Status returns an isolated copy of the disabled discovery status.
func (q *DisabledQuery) Status() Status {
	status := q.status
	status.Namespaces = copyStrings(status.Namespaces)
	return status
}

// ListNamespaces reports that namespace discovery is disabled.
func (q *DisabledQuery) ListNamespaces() ([]string, error) {
	return nil, disabledError(q.status)
}

// SearchServices reports that Service search is disabled.
func (q *DisabledQuery) SearchServices(string, string, int) ([]ServiceCandidate, error) {
	return nil, disabledError(q.status)
}

// GetService reports that Service lookup is disabled.
func (q *DisabledQuery) GetService(string, string) (ServiceDetail, error) {
	return ServiceDetail{}, disabledError(q.status)
}

// SnapshotEndpoints reports that endpoint snapshotting is disabled.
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

// NormalizeSearchLimit applies the default and rejects unbounded search limits.
func NormalizeSearchLimit(limit int) (int, error) {
	if limit == 0 {
		return DefaultSearchLimit, nil
	}
	if limit < 1 || limit > MaxSearchLimit {
		return 0, fmt.Errorf("limit must be between 1 and %d", MaxSearchLimit)
	}
	return limit, nil
}

// SortCandidates orders Service candidates and their ports deterministically.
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

// SortServicePorts orders ports by number and then name.
func SortServicePorts(ports []ServicePort) {
	sort.SliceStable(ports, func(left, right int) bool {
		if ports[left].Port != ports[right].Port {
			return ports[left].Port < ports[right].Port
		}
		return ports[left].Name < ports[right].Name
	})
}

// SortEndpoints orders endpoints by address and then port.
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

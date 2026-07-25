package disco

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	corev1 "k8s.io/api/core/v1"
	discoveryv1 "k8s.io/api/discovery/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/cache"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

const (
	defaultServiceAccountTokenPath = "/var/run/secrets/kubernetes.io/serviceaccount/token"
	cacheCapacityMessage           = "Kubernetes discovery cache capacity exceeded"
	cachePortsTruncatedAnnotation  = "esgw.io/ports-truncated"
)

var errCacheCapacity = errors.New("kubernetes discovery cache capacity exceeded")

// Config controls Kubernetes discovery activation, scope and synchronization.
type Config struct {
	Enabled          string
	Namespaces       []string
	ResyncInterval   time.Duration
	CacheSyncTimeout time.Duration
}

// Options supplies Kubernetes discovery dependencies and observability hooks.
type Options struct {
	Client          kubernetes.Interface
	LookupEnv       func(string) (string, bool)
	Stat            func(string) (os.FileInfo, error)
	InClusterConfig func() (*rest.Config, error)
	NewClient       func(*rest.Config) (kubernetes.Interface, error)
	TokenPath       string
	Now             func() time.Time
	Logger          *slog.Logger
	Metrics         Metrics
}

// Metrics receives discovery lifecycle and aggregate cache observations only.
type Metrics interface {
	SetDiscoveryStatus(state string)
	SetDiscoveryCache(services, readyEndpoints int)
	ObserveDiscoverySync(result string)
}

// Service maintains the bounded Kubernetes Service and EndpointSlice cache.
type Service struct {
	config  Config
	options Options

	mu               sync.RWMutex
	status           Status
	started          bool
	cacheSynced      atomic.Bool
	capacityExceeded atomic.Bool
	serviceInformers []cache.SharedIndexInformer
	sliceInformers   []cache.SharedIndexInformer
	workers          sync.WaitGroup
}

// NewService constructs a discovery service without starting its informers.
func NewService(config Config, options Options) *Service {
	if config.Enabled == "" {
		config.Enabled = "auto"
	}
	if options.LookupEnv == nil {
		options.LookupEnv = os.LookupEnv
	}
	if options.Stat == nil {
		options.Stat = os.Stat
	}
	if options.InClusterConfig == nil {
		options.InClusterConfig = rest.InClusterConfig
	}
	if options.NewClient == nil {
		options.NewClient = func(config *rest.Config) (kubernetes.Interface, error) {
			return kubernetes.NewForConfig(config)
		}
	}
	if options.TokenPath == "" {
		options.TokenPath = defaultServiceAccountTokenPath
	}
	if options.Now == nil {
		options.Now = time.Now
	}
	if options.Logger == nil {
		options.Logger = slog.Default()
	}
	config.Namespaces = normalizeNamespaces(config.Namespaces)
	service := &Service{config: config, options: options}
	service.status = Status{
		State: StateDegraded, Kubernetes: options.Client != nil, ReasonCode: ReasonCacheNotReady,
		Message: "Kubernetes discovery has not started", Namespaces: copyStrings(config.Namespaces),
		ObservedAt: options.Now(),
	}
	if config.Enabled == "off" {
		service.status = Status{
			State: StateDisabled, ReasonCode: ReasonExplicitlyOff, Message: "Kubernetes discovery is explicitly disabled",
			Namespaces: copyStrings(config.Namespaces), ObservedAt: options.Now(),
		}
	}
	service.observeStatus(service.status.State)
	return service
}

// Start resolves the Kubernetes environment and starts the configured informers.
func (s *Service) Start(ctx context.Context) error {
	s.mu.Lock()
	if s.started {
		s.mu.Unlock()
		return errors.New("kubernetes discovery already started")
	}
	s.started = true
	s.mu.Unlock()

	if s.config.Enabled == "off" {
		return nil
	}
	client, kubernetesEnvironment, err := s.client()
	if err != nil {
		return s.handleStartupFailure(kubernetesEnvironment, reasonForError(err), err)
	}
	if client == nil {
		s.setStatus(Status{
			State: StateDisabled, Kubernetes: false, ReasonCode: ReasonNotInCluster,
			Message: "in-cluster environment signals are absent", Namespaces: s.config.Namespaces,
		})
		return nil
	}
	permissionTimeout := s.config.CacheSyncTimeout
	if permissionTimeout <= 0 || permissionTimeout > 30*time.Second {
		permissionTimeout = 30 * time.Second
	}
	permissionCtx, permissionCancel := context.WithTimeout(ctx, permissionTimeout)
	err = checkPermissions(permissionCtx, client, s.config.Namespaces)
	permissionCancel()
	if err != nil {
		return s.handleStartupFailure(true, reasonForError(err), err)
	}

	serviceInformers, sliceInformers, err := buildInformers(client, s.config.Namespaces, s.config.ResyncInterval)
	if err != nil {
		return s.handleStartupFailure(true, ReasonAPIUnavailable, err)
	}
	s.mu.Lock()
	s.serviceInformers = serviceInformers
	s.sliceInformers = sliceInformers
	s.mu.Unlock()
	for _, informer := range append(append([]cache.SharedIndexInformer(nil), serviceInformers...), sliceInformers...) {
		if _, err := informer.AddEventHandler(cache.ResourceEventHandlerFuncs{
			AddFunc: func(any) { s.markWatchHealthy() },
			UpdateFunc: func(any, any) {
				s.markWatchHealthy()
			},
			DeleteFunc: func(any) { s.markWatchHealthy() },
		}); err != nil {
			return s.handleStartupFailure(true, ReasonAPIUnavailable, fmt.Errorf("register Kubernetes discovery event handler: %w", err))
		}
		if err := informer.SetWatchErrorHandlerWithContext(func(_ context.Context, _ *cache.Reflector, watchErr error) {
			s.markWatchError(watchErr)
		}); err != nil {
			return s.handleStartupFailure(true, ReasonAPIUnavailable, fmt.Errorf("register Kubernetes discovery watch error handler: %w", err))
		}
		s.workers.Add(1)
		go func() {
			defer s.workers.Done()
			informer.Run(ctx.Done())
		}()
	}
	syncTimeout := s.config.CacheSyncTimeout
	if syncTimeout <= 0 {
		syncTimeout = 30 * time.Second
	}
	waitForSync := func() error {
		syncCtx, cancel := context.WithTimeout(ctx, syncTimeout)
		defer cancel()
		for _, informer := range append(append([]cache.SharedIndexInformer(nil), serviceInformers...), sliceInformers...) {
			if !cache.WaitForCacheSync(syncCtx.Done(), informer.HasSynced) {
				s.observeSync("error")
				if s.capacityExceeded.Load() {
					return errCacheCapacity
				}
				return errors.New("timed out waiting for Kubernetes discovery cache sync")
			}
		}
		s.cacheSynced.Store(true)
		s.setStatus(Status{State: StateActive, Kubernetes: true, Namespaces: s.config.Namespaces})
		s.observeSync("success")
		s.observeCache()
		return nil
	}
	if s.config.Enabled == "on" {
		if err := waitForSync(); err != nil {
			return s.handleStartupFailure(true, reasonForError(err), err)
		}
		return nil
	}
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		if err := waitForSync(); err != nil && ctx.Err() == nil {
			_ = s.handleStartupFailure(true, reasonForError(err), err)
		}
	}()
	return nil
}

// Wait blocks until every informer and asynchronous cache-sync worker exits.
// The caller must cancel the context passed to Start before calling Wait.
func (s *Service) Wait() {
	if s == nil {
		return
	}
	s.workers.Wait()
}

func (s *Service) client() (kubernetes.Interface, bool, error) {
	if s.options.Client != nil {
		return s.options.Client, true, nil
	}
	_, hasHost := s.options.LookupEnv("KUBERNETES_SERVICE_HOST")
	_, hasPort := s.options.LookupEnv("KUBERNETES_SERVICE_PORT")
	if !hasHost || !hasPort {
		if s.config.Enabled == "on" {
			return nil, false, errors.New("in-cluster environment variables are absent")
		}
		return nil, false, nil
	}
	if _, err := s.options.Stat(s.options.TokenPath); err != nil {
		return nil, true, fmt.Errorf("inspect ServiceAccount token: %w", err)
	}
	restConfig, err := s.options.InClusterConfig()
	if err != nil {
		return nil, true, fmt.Errorf("construct in-cluster Kubernetes client config: %w", err)
	}
	client, err := s.options.NewClient(restConfig)
	if err != nil {
		return nil, true, fmt.Errorf("construct Kubernetes client: %w", err)
	}
	return client, true, nil
}

func (s *Service) handleStartupFailure(kubernetesEnvironment bool, reason ReasonCode, cause error) error {
	message := cause.Error()
	s.setStatus(Status{
		State: StateDegraded, Kubernetes: kubernetesEnvironment, ReasonCode: reason,
		Message: message, Namespaces: s.config.Namespaces, Stale: s.hasCache(),
	})
	if s.config.Enabled == "on" {
		return fmt.Errorf("start Kubernetes discovery: %w", cause)
	}
	s.options.Logger.Warn("Kubernetes discovery is degraded", "reason", reason, "error", cause)
	return nil
}

func (s *Service) setStatus(status Status) {
	status.Namespaces = copyStrings(status.Namespaces)
	status.ObservedAt = s.options.Now()
	s.mu.Lock()
	s.status = status
	s.mu.Unlock()
	s.observeStatus(status.State)
}

// Status returns an isolated copy of the current discovery status.
func (s *Service) Status() Status {
	s.mu.RLock()
	status := s.status
	s.mu.RUnlock()
	status.Namespaces = copyStrings(status.Namespaces)
	return status
}

func (s *Service) markWatchError(cause error) {
	capacityExceeded := errors.Is(cause, errCacheCapacity) || strings.Contains(cause.Error(), cacheCapacityMessage)
	if !s.cacheSynced.Load() && !capacityExceeded {
		return
	}
	reason := ReasonAPIUnavailable
	message := "Kubernetes discovery watch is reconnecting: " + cause.Error()
	if capacityExceeded {
		s.capacityExceeded.Store(true)
		reason = ReasonCacheCapacity
		message = cacheCapacityMessage
	}
	s.setStatus(Status{
		State: StateDegraded, Kubernetes: true, ReasonCode: reason,
		Message:    message,
		Namespaces: s.config.Namespaces, Stale: true,
	})
	s.options.Logger.Warn("Kubernetes discovery watch is reconnecting", "error", cause)
}

func (s *Service) markWatchHealthy() {
	if !s.cacheSynced.Load() || s.capacityExceeded.Load() {
		return
	}
	if s.Status().State != StateActive {
		s.setStatus(Status{State: StateActive, Kubernetes: true, Namespaces: s.config.Namespaces})
	}
	s.observeCache()
}

func (s *Service) observeStatus(state State) {
	if s.options.Metrics != nil {
		s.options.Metrics.SetDiscoveryStatus(string(state))
	}
}

func (s *Service) observeSync(result string) {
	if s.options.Metrics != nil {
		s.options.Metrics.ObserveDiscoverySync(result)
	}
}

func (s *Service) observeCache() {
	if s.options.Metrics == nil {
		return
	}
	services := 0
	ready := make(map[string]struct{})
	for _, informer := range s.services() {
		services += len(informer.GetStore().List())
	}
	for _, informer := range s.slices() {
		for _, item := range informer.GetStore().List() {
			slice, ok := item.(*discoveryv1.EndpointSlice)
			if !ok {
				continue
			}
			for _, endpoint := range slice.Endpoints {
				if endpoint.Conditions.Ready == nil || !*endpoint.Conditions.Ready {
					continue
				}
				for _, address := range endpoint.Addresses {
					ready[slice.Namespace+"/"+slice.Labels[discoveryv1.LabelServiceName]+"/"+address] = struct{}{}
				}
			}
		}
	}
	s.options.Metrics.SetDiscoveryCache(services, len(ready))
}

// ListNamespaces returns the namespaces represented by the synchronized cache.
func (s *Service) ListNamespaces() ([]string, error) {
	if err := s.queryError(); err != nil {
		return nil, err
	}
	namespaces := make(map[string]struct{})
	for _, informer := range s.services() {
		for _, item := range informer.GetStore().List() {
			service, ok := item.(*corev1.Service)
			if ok {
				namespaces[service.Namespace] = struct{}{}
			}
		}
	}
	result := make([]string, 0, min(len(namespaces), MaxCachedServices))
	for namespace := range namespaces {
		result = append(result, namespace)
	}
	sort.Strings(result)
	return result, nil
}

// SearchServices returns a deterministic, bounded set of cached Services.
func (s *Service) SearchServices(namespace, keyword string, limit int) ([]ServiceCandidate, error) {
	if err := s.queryError(); err != nil {
		return nil, err
	}
	normalizedLimit, err := NormalizeSearchLimit(limit)
	if err != nil {
		return nil, err
	}
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	matches := make([]*corev1.Service, 0, normalizedLimit)
	for _, informer := range s.services() {
		var items []any
		if namespace == "" {
			items = informer.GetStore().List()
		} else {
			items, err = informer.GetIndexer().ByIndex(cache.NamespaceIndex, namespace)
			if err != nil {
				return nil, fmt.Errorf("query Service namespace index: %w", err)
			}
		}
		for _, item := range items {
			service, ok := item.(*corev1.Service)
			if !ok || (namespace != "" && service.Namespace != namespace) {
				continue
			}
			qualifiedName := strings.ToLower(service.Namespace + "/" + service.Name)
			if keyword != "" && !strings.Contains(strings.ToLower(service.Name), keyword) && !strings.Contains(qualifiedName, keyword) {
				continue
			}
			matches = insertBoundedService(matches, service, normalizedLimit)
		}
	}
	candidates := make([]ServiceCandidate, 0, len(matches))
	for _, service := range matches {
		ports, portsTruncated := servicePorts(service)
		readyEndpoints, readyEndpointsTruncated := s.readyEndpointCount(service.Namespace, service.Name)
		candidates = append(candidates, ServiceCandidate{
			Namespace: service.Namespace, Name: service.Name, Ports: ports, PortsTruncated: portsTruncated,
			ReadyEndpoints: readyEndpoints, ReadyEndpointsTruncated: readyEndpointsTruncated,
		})
	}
	SortCandidates(candidates)
	return candidates, nil
}

// GetService returns the bounded port and ready-endpoint view of one Service.
func (s *Service) GetService(namespace, name string) (ServiceDetail, error) {
	if err := s.queryError(); err != nil {
		return ServiceDetail{}, err
	}
	service := s.findService(namespace, name)
	if service == nil {
		return ServiceDetail{}, &QueryError{Code: CodeServiceNotFound, Message: fmt.Sprintf("Kubernetes Service %s/%s was not found", namespace, name)}
	}
	detail := ServiceDetail{
		Namespace: namespace, Name: name, Headless: service.Spec.ClusterIP == corev1.ClusterIPNone,
		PortsTruncated: service.Annotations[cachePortsTruncatedAnnotation] == "true",
	}
	ports := service.Spec.Ports
	if len(ports) > MaxServicePorts {
		ports = ports[:MaxServicePorts]
		detail.PortsTruncated = true
	}
	remainingEndpoints := MaxServiceEndpoints
	for _, port := range ports {
		servicePort := mapServicePort(port)
		endpoints, truncated := s.endpointsForPort(service, port, remainingEndpoints)
		remainingEndpoints -= len(endpoints)
		detail.EndpointsTruncated = detail.EndpointsTruncated || truncated
		detail.Snapshots = append(detail.Snapshots, EndpointSnapshot{Port: servicePort, Endpoints: endpoints})
	}
	sort.SliceStable(detail.Snapshots, func(left, right int) bool {
		if detail.Snapshots[left].Port.Port != detail.Snapshots[right].Port.Port {
			return detail.Snapshots[left].Port.Port < detail.Snapshots[right].Port.Port
		}
		return detail.Snapshots[left].Port.Name < detail.Snapshots[right].Port.Name
	})
	return detail, nil
}

// SnapshotEndpoints returns a platform-neutral copy of ready endpoints for a Service port.
func (s *Service) SnapshotEndpoints(ref ServiceRef) ([]protocol.Endpoint, error) {
	detail, err := s.GetService(ref.Namespace, ref.Name)
	if err != nil {
		return nil, err
	}
	for _, snapshot := range detail.Snapshots {
		if snapshot.Port.Port == ref.Port {
			if detail.EndpointsTruncated {
				return nil, ErrCapacity
			}
			return append([]protocol.Endpoint(nil), snapshot.Endpoints...), nil
		}
	}
	if detail.PortsTruncated {
		return nil, ErrCapacity
	}
	ports := make([]string, 0, len(detail.Snapshots))
	for _, snapshot := range detail.Snapshots {
		ports = append(ports, strconv.Itoa(int(snapshot.Port.Port)))
	}
	return nil, &QueryError{
		Code:    CodePortNotFound,
		Message: fmt.Sprintf("Kubernetes Service %s/%s has no port %d; available ports: %s", ref.Namespace, ref.Name, ref.Port, strings.Join(ports, ", ")),
	}
}

func (s *Service) queryError() error {
	status := s.Status()
	switch status.State {
	case StateActive:
		return nil
	case StateDisabled:
		return disabledError(status)
	default:
		if status.ReasonCode == ReasonCacheCapacity {
			return &QueryError{Code: CodeCapacity, Message: cacheCapacityMessage}
		}
		message := ErrDegraded.Message
		if status.Message != "" {
			message += ": " + status.Message
		}
		return &QueryError{Code: CodeDegraded, Message: message}
	}
}

func (s *Service) services() []cache.SharedIndexInformer {
	s.mu.RLock()
	informers := append([]cache.SharedIndexInformer(nil), s.serviceInformers...)
	s.mu.RUnlock()
	return informers
}

func (s *Service) slices() []cache.SharedIndexInformer {
	s.mu.RLock()
	informers := append([]cache.SharedIndexInformer(nil), s.sliceInformers...)
	s.mu.RUnlock()
	return informers
}

func (s *Service) findService(namespace, name string) *corev1.Service {
	key := namespace + "/" + name
	for _, informer := range s.services() {
		item, exists, err := informer.GetStore().GetByKey(key)
		if err == nil && exists {
			if service, ok := item.(*corev1.Service); ok {
				return service.DeepCopy()
			}
		}
	}
	return nil
}

func (s *Service) endpointSlices(namespace, name string) []*discoveryv1.EndpointSlice {
	key := namespace + "/" + name
	var result []*discoveryv1.EndpointSlice
	for _, informer := range s.slices() {
		items, err := informer.GetIndexer().ByIndex(endpointSliceServiceIndex, key)
		if err != nil {
			continue
		}
		for _, item := range items {
			if slice, ok := item.(*discoveryv1.EndpointSlice); ok {
				result = append(result, slice)
			}
		}
	}
	sort.SliceStable(result, func(left, right int) bool { return result[left].Name < result[right].Name })
	return result
}

func (s *Service) readyEndpointCount(namespace, name string) (int, bool) {
	addresses := make(map[string]struct{})
	for _, slice := range s.endpointSlices(namespace, name) {
		for _, endpoint := range slice.Endpoints {
			if endpoint.Conditions.Ready == nil || !*endpoint.Conditions.Ready {
				continue
			}
			for _, address := range endpoint.Addresses {
				addresses[address] = struct{}{}
				if len(addresses) > MaxServiceEndpoints {
					return MaxServiceEndpoints, true
				}
			}
		}
	}
	return len(addresses), false
}

func (s *Service) endpointsForPort(service *corev1.Service, servicePort corev1.ServicePort, limit int) ([]protocol.Endpoint, bool) {
	if limit <= 0 {
		return nil, true
	}
	seen := make(map[string]struct{})
	var endpoints []protocol.Endpoint
	for _, slice := range s.endpointSlices(service.Namespace, service.Name) {
		port, ok := resolveEndpointPort(servicePort, slice.Ports)
		if !ok || port < 1 || port > 65535 {
			continue
		}
		for _, endpoint := range slice.Endpoints {
			if endpoint.Conditions.Ready == nil || !*endpoint.Conditions.Ready {
				continue
			}
			for _, address := range endpoint.Addresses {
				key := address + ":" + strconv.Itoa(int(port))
				if _, exists := seen[key]; exists {
					continue
				}
				seen[key] = struct{}{}
				endpoints = append(endpoints, protocol.Endpoint{Address: address, Port: port})
				if len(endpoints) >= limit {
					SortEndpoints(endpoints)
					return endpoints, true
				}
			}
		}
	}
	SortEndpoints(endpoints)
	return endpoints, false
}

func servicePorts(service *corev1.Service) ([]ServicePort, bool) {
	servicePorts := service.Spec.Ports
	truncated := service.Annotations[cachePortsTruncatedAnnotation] == "true" || len(servicePorts) > MaxServicePorts
	if truncated {
		servicePorts = servicePorts[:MaxServicePorts]
	}
	ports := make([]ServicePort, 0, len(servicePorts))
	for _, port := range servicePorts {
		ports = append(ports, mapServicePort(port))
	}
	SortServicePorts(ports)
	return ports, truncated
}

func insertBoundedService(services []*corev1.Service, service *corev1.Service, limit int) []*corev1.Service {
	index := sort.Search(len(services), func(index int) bool {
		return services[index].Namespace > service.Namespace ||
			(services[index].Namespace == service.Namespace && services[index].Name >= service.Name)
	})
	if index < len(services) && services[index].Namespace == service.Namespace && services[index].Name == service.Name {
		services[index] = service
		return services
	}
	if len(services) >= limit && index == len(services) {
		return services
	}
	services = append(services, nil)
	copy(services[index+1:], services[index:])
	services[index] = service
	if len(services) > limit {
		services = services[:limit]
	}
	return services
}

func mapServicePort(port corev1.ServicePort) ServicePort {
	protocolName := port.Protocol
	if protocolName == "" {
		protocolName = corev1.ProtocolTCP
	}
	return ServicePort{
		Name: port.Name, Port: port.Port, TargetPort: port.TargetPort.String(), Protocol: string(protocolName),
	}
}

func resolveEndpointPort(servicePort corev1.ServicePort, ports []discoveryv1.EndpointPort) (int32, bool) {
	if servicePort.Name != "" {
		for _, port := range ports {
			if port.Name != nil && *port.Name == servicePort.Name && port.Port != nil {
				return *port.Port, true
			}
		}
	} else {
		var unnamed *int32
		ambiguous := false
		for _, port := range ports {
			if port.Port == nil || (port.Name != nil && *port.Name != "") {
				continue
			}
			if unnamed != nil {
				ambiguous = true
				break
			}
			value := *port.Port
			unnamed = &value
		}
		if unnamed != nil && !ambiguous {
			return *unnamed, true
		}
	}
	if len(ports) != 0 {
		return 0, false
	}
	if servicePort.TargetPort.Type == 0 && servicePort.TargetPort.IntVal > 0 {
		return servicePort.TargetPort.IntVal, true
	}
	return servicePort.Port, true
}

func buildInformers(client kubernetes.Interface, namespaces []string, resync time.Duration) ([]cache.SharedIndexInformer, []cache.SharedIndexInformer, error) {
	if len(namespaces) > MaxNamespaces {
		return nil, nil, fmt.Errorf("kubernetes discovery supports at most %d namespaces", MaxNamespaces)
	}
	scopes := namespaces
	if len(scopes) == 0 {
		scopes = []string{metav1.NamespaceAll}
	}
	services := make([]cache.SharedIndexInformer, 0, len(scopes))
	slices := make([]cache.SharedIndexInformer, 0, len(scopes))
	serviceBudget := newCacheCapacityBudget(MaxCachedServices, MaxCachedServices, func(any) int { return 1 }, nil)
	sliceBudget := newCacheCapacityBudget(MaxCachedEndpointSlices, MaxCachedEndpoints, endpointSliceWeight, validateEndpointSliceCapacity)
	for _, namespace := range scopes {
		serviceInformer := cache.NewSharedIndexInformer(
			serviceListWatch(client, namespace, serviceBudget), &corev1.Service{}, resync,
			cache.Indexers{cache.NamespaceIndex: cache.MetaNamespaceIndexFunc},
		)
		if err := serviceInformer.SetTransform(compactService); err != nil {
			return nil, nil, fmt.Errorf("compact Service cache object: %w", err)
		}
		sliceInformer := cache.NewSharedIndexInformer(
			endpointSliceListWatch(client, namespace, sliceBudget), &discoveryv1.EndpointSlice{}, resync,
			cache.Indexers{cache.NamespaceIndex: cache.MetaNamespaceIndexFunc, endpointSliceServiceIndex: endpointSliceServiceKey},
		)
		if err := sliceInformer.SetTransform(compactEndpointSlice); err != nil {
			return nil, nil, fmt.Errorf("compact EndpointSlice cache object: %w", err)
		}
		services = append(services, serviceInformer)
		slices = append(slices, sliceInformer)
	}
	return services, slices, nil
}

func serviceListWatch(client kubernetes.Interface, namespace string, budget *cacheCapacityBudget) *cache.ListWatch {
	return &cache.ListWatch{
		ListWithContextFunc: func(ctx context.Context, options metav1.ListOptions) (runtime.Object, error) {
			list, err := client.CoreV1().Services(namespace).List(ctx, options)
			if err != nil {
				return nil, err
			}
			items := make([]cacheCapacityItem, 0, len(list.Items))
			for index := range list.Items {
				items = append(items, cacheCapacityItem{key: list.Items[index].Namespace + "/" + list.Items[index].Name, weight: 1})
			}
			if err := budget.observeListPage(namespace, items, options.Continue == "", list.Continue == ""); err != nil {
				return nil, err
			}
			return list, nil
		},
		WatchFuncWithContext: func(ctx context.Context, options metav1.ListOptions) (watch.Interface, error) {
			stream, err := client.CoreV1().Services(namespace).Watch(ctx, options)
			if err != nil {
				return nil, err
			}
			return budget.filterWatch(namespace, stream), nil
		},
	}
}

func endpointSliceListWatch(client kubernetes.Interface, namespace string, budget *cacheCapacityBudget) *cache.ListWatch {
	return &cache.ListWatch{
		ListWithContextFunc: func(ctx context.Context, options metav1.ListOptions) (runtime.Object, error) {
			list, err := client.DiscoveryV1().EndpointSlices(namespace).List(ctx, options)
			if err != nil {
				return nil, err
			}
			items := make([]cacheCapacityItem, 0, len(list.Items))
			for index := range list.Items {
				if err := validateEndpointSliceCapacity(&list.Items[index]); err != nil {
					return nil, err
				}
				items = append(items, cacheCapacityItem{
					key: list.Items[index].Namespace + "/" + list.Items[index].Name, weight: endpointSliceWeight(&list.Items[index]),
				})
			}
			if err := budget.observeListPage(namespace, items, options.Continue == "", list.Continue == ""); err != nil {
				return nil, err
			}
			return list, nil
		},
		WatchFuncWithContext: func(ctx context.Context, options metav1.ListOptions) (watch.Interface, error) {
			stream, err := client.DiscoveryV1().EndpointSlices(namespace).Watch(ctx, options)
			if err != nil {
				return nil, err
			}
			return budget.filterWatch(namespace, stream), nil
		},
	}
}

type cacheCapacityBudget struct {
	mu         sync.Mutex
	maxObjects int
	maxWeight  int
	weight     func(any) int
	validate   func(any) error
	current    map[string]map[string]int
	pending    map[string]map[string]int
}

type cacheCapacityItem struct {
	key    string
	weight int
}

func newCacheCapacityBudget(maxObjects, maxWeight int, weight func(any) int, validate func(any) error) *cacheCapacityBudget {
	return &cacheCapacityBudget{
		maxObjects: maxObjects, maxWeight: maxWeight, weight: weight, validate: validate,
		current: make(map[string]map[string]int), pending: make(map[string]map[string]int),
	}
}

func (b *cacheCapacityBudget) observeListPage(scope string, items []cacheCapacityItem, first, last bool) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if first || b.pending[scope] == nil {
		b.pending[scope] = make(map[string]int, len(items))
	}
	for _, item := range items {
		b.pending[scope][item.key] = max(item.weight, 0)
	}
	objects, weight := b.totalsWithLocked(scope, b.pending[scope])
	if objects > b.maxObjects || weight > b.maxWeight {
		delete(b.pending, scope)
		return fmt.Errorf("%w: objects=%d/%d weight=%d/%d", errCacheCapacity, objects, b.maxObjects, weight, b.maxWeight)
	}
	if last {
		b.current[scope] = b.pending[scope]
		delete(b.pending, scope)
	}
	return nil
}

func (b *cacheCapacityBudget) filterWatch(scope string, stream watch.Interface) watch.Interface {
	return watch.Filter(stream, func(event watch.Event) (watch.Event, bool) {
		if event.Type == watch.Error || event.Type == watch.Bookmark {
			return event, true
		}
		if b.validate != nil && (event.Type == watch.Added || event.Type == watch.Modified) {
			if err := b.validate(event.Object); err != nil {
				return capacityWatchError(err), true
			}
		}
		key, err := cache.MetaNamespaceKeyFunc(event.Object)
		if err != nil {
			return capacityWatchError(err), true
		}
		b.mu.Lock()
		items := b.current[scope]
		if items == nil {
			items = make(map[string]int)
			b.current[scope] = items
		}
		switch event.Type {
		case watch.Deleted:
			delete(items, key)
		case watch.Added, watch.Modified:
			weight := 1
			if b.weight != nil {
				weight = max(b.weight(event.Object), 0)
			}
			previous, exists := items[key]
			items[key] = weight
			objects, totalWeight := b.totalsWithLocked(scope, items)
			if objects > b.maxObjects || totalWeight > b.maxWeight {
				if exists {
					items[key] = previous
				} else {
					delete(items, key)
				}
				err = fmt.Errorf("%w: objects=%d/%d weight=%d/%d", errCacheCapacity, objects, b.maxObjects, totalWeight, b.maxWeight)
			} else {
				items[key] = weight
			}
		}
		b.mu.Unlock()
		if err != nil {
			return capacityWatchError(err), true
		}
		return event, true
	})
}

func (b *cacheCapacityBudget) totalsWithLocked(scope string, scoped map[string]int) (int, int) {
	objects := len(scoped)
	weight := 0
	for _, itemWeight := range scoped {
		weight += itemWeight
	}
	for candidate, items := range b.current {
		if candidate != scope {
			objects += len(items)
			for _, itemWeight := range items {
				weight += itemWeight
			}
		}
	}
	return objects, weight
}

func endpointSliceWeight(object any) int {
	slice, ok := object.(*discoveryv1.EndpointSlice)
	if !ok {
		return 0
	}
	weight := 0
	for _, endpoint := range slice.Endpoints {
		weight += len(endpoint.Addresses)
	}
	return weight
}

func capacityWatchError(err error) watch.Event {
	return watch.Event{Type: watch.Error, Object: &metav1.Status{
		Status: metav1.StatusFailure, Reason: metav1.StatusReasonInternalError,
		Code: 500, Message: err.Error(),
	}}
}

func compactService(object any) (any, error) {
	service, ok := object.(*corev1.Service)
	if !ok {
		return object, nil
	}
	portsTruncated := len(service.Spec.Ports) > MaxServicePorts
	ports := service.Spec.Ports
	if portsTruncated {
		ports = ports[:MaxServicePorts]
	}
	annotations := map[string]string{}
	if portsTruncated {
		annotations[cachePortsTruncatedAnnotation] = "true"
	}
	compacted := &corev1.Service{
		ObjectMeta: metav1.ObjectMeta{
			Namespace: service.Namespace, Name: service.Name, ResourceVersion: service.ResourceVersion, Annotations: annotations,
		},
		Spec: corev1.ServiceSpec{
			ClusterIP: service.Spec.ClusterIP,
			Ports:     append([]corev1.ServicePort(nil), ports...),
		},
	}
	return compacted, nil
}

func compactEndpointSlice(object any) (any, error) {
	slice, ok := object.(*discoveryv1.EndpointSlice)
	if !ok {
		return object, nil
	}
	if err := validateEndpointSliceCapacity(slice); err != nil {
		return nil, err
	}
	labels := map[string]string{}
	if serviceName := slice.Labels[discoveryv1.LabelServiceName]; serviceName != "" {
		labels[discoveryv1.LabelServiceName] = serviceName
	}
	ports := make([]discoveryv1.EndpointPort, 0, len(slice.Ports))
	for _, port := range slice.Ports {
		ports = append(ports, discoveryv1.EndpointPort{
			Name: copyStringPointer(port.Name), Protocol: copyProtocolPointer(port.Protocol), Port: copyInt32Pointer(port.Port),
		})
	}
	endpoints := make([]discoveryv1.Endpoint, 0, len(slice.Endpoints))
	for _, endpoint := range slice.Endpoints {
		addresses := append([]string(nil), endpoint.Addresses...)
		endpoints = append(endpoints, discoveryv1.Endpoint{
			Addresses: addresses, Conditions: discoveryv1.EndpointConditions{Ready: copyBoolPointer(endpoint.Conditions.Ready)},
		})
	}
	compacted := &discoveryv1.EndpointSlice{
		ObjectMeta: metav1.ObjectMeta{
			Namespace: slice.Namespace, Name: slice.Name, ResourceVersion: slice.ResourceVersion, Labels: labels,
		},
		AddressType: slice.AddressType,
		Ports:       ports,
		Endpoints:   endpoints,
	}
	return compacted, nil
}

func validateEndpointSliceCapacity(object any) error {
	slice, ok := object.(*discoveryv1.EndpointSlice)
	if !ok {
		return nil
	}
	if len(slice.Ports) > MaxServicePorts {
		return fmt.Errorf("%w: EndpointSlice %s/%s ports=%d limit=%d", errCacheCapacity, slice.Namespace, slice.Name, len(slice.Ports), MaxServicePorts)
	}
	if endpoints := endpointSliceWeight(slice); endpoints > MaxServiceEndpoints {
		return fmt.Errorf("%w: EndpointSlice %s/%s endpoint addresses=%d limit=%d", errCacheCapacity, slice.Namespace, slice.Name, endpoints, MaxServiceEndpoints)
	}
	return nil
}

func copyStringPointer(value *string) *string {
	if value == nil {
		return nil
	}
	copyValue := *value
	return &copyValue
}

func copyProtocolPointer(value *corev1.Protocol) *corev1.Protocol {
	if value == nil {
		return nil
	}
	copyValue := *value
	return &copyValue
}

func copyInt32Pointer(value *int32) *int32 {
	if value == nil {
		return nil
	}
	copyValue := *value
	return &copyValue
}

func copyBoolPointer(value *bool) *bool {
	if value == nil {
		return nil
	}
	copyValue := *value
	return &copyValue
}

const endpointSliceServiceIndex = "esgwService"

func endpointSliceServiceKey(object any) ([]string, error) {
	slice, ok := object.(*discoveryv1.EndpointSlice)
	if !ok {
		return nil, nil
	}
	name := slice.Labels[discoveryv1.LabelServiceName]
	if name == "" {
		return nil, nil
	}
	return []string{slice.Namespace + "/" + name}, nil
}

func checkPermissions(ctx context.Context, client kubernetes.Interface, namespaces []string) error {
	scopes := namespaces
	if len(scopes) == 0 {
		scopes = []string{metav1.NamespaceAll}
	}
	for _, namespace := range scopes {
		if _, err := client.CoreV1().Services(namespace).List(ctx, metav1.ListOptions{Limit: 1}); err != nil {
			return fmt.Errorf("list services in namespace %q: %w", displayNamespace(namespace), err)
		}
		if _, err := client.DiscoveryV1().EndpointSlices(namespace).List(ctx, metav1.ListOptions{Limit: 1}); err != nil {
			return fmt.Errorf("list endpointslices in namespace %q: %w", displayNamespace(namespace), err)
		}
	}
	return nil
}

func displayNamespace(namespace string) string {
	if namespace == metav1.NamespaceAll {
		return "*"
	}
	return namespace
}

func reasonForError(err error) ReasonCode {
	if errors.Is(err, errCacheCapacity) || strings.Contains(err.Error(), cacheCapacityMessage) {
		return ReasonCacheCapacity
	}
	if apierrors.IsForbidden(err) || apierrors.IsUnauthorized(err) {
		return ReasonPermissionDenied
	}
	return ReasonAPIUnavailable
}

var _ Query = (*Service)(nil)

func (s *Service) hasCache() bool {
	for _, informer := range s.services() {
		if len(informer.GetStore().ListKeys()) != 0 {
			return true
		}
	}
	for _, informer := range s.slices() {
		if len(informer.GetStore().ListKeys()) != 0 {
			return true
		}
	}
	return false
}

func normalizeNamespaces(namespaces []string) []string {
	normalized := append([]string(nil), namespaces...)
	sort.Strings(normalized)
	result := normalized[:0]
	for _, namespace := range normalized {
		if len(result) == 0 || namespace != result[len(result)-1] {
			result = append(result, namespace)
		}
	}
	return result
}

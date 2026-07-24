package disco

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	discoveryv1 "k8s.io/api/discovery/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/intstr"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes/fake"
	ktesting "k8s.io/client-go/testing"
)

func TestServiceOffDoesNotInspectEnvironment(t *testing.T) {
	inspected := false
	metrics := &fakeDiscoveryMetrics{}
	service := NewService(Config{Enabled: "off"}, Options{
		LookupEnv: func(string) (string, bool) { inspected = true; return "", false },
		Stat:      func(string) (os.FileInfo, error) { inspected = true; return nil, errors.New("unexpected") },
		Metrics:   metrics,
	})
	if err := service.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if inspected || service.Status().ReasonCode != ReasonExplicitlyOff {
		t.Fatalf("inspected=%v status=%+v", inspected, service.Status())
	}
	states, _, _, _ := metrics.snapshot()
	if !reflect.DeepEqual(states, []string{"disabled"}) {
		t.Fatalf("discovery metric states=%v", states)
	}
}

func TestServiceAutoOutsideClusterIsDisabled(t *testing.T) {
	service := NewService(Config{Enabled: "auto"}, Options{
		LookupEnv: func(string) (string, bool) { return "", false },
	})
	if err := service.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := service.Status(); status.State != StateDisabled || status.ReasonCode != ReasonNotInCluster || status.Kubernetes {
		t.Fatalf("status=%+v", status)
	}
}

func TestServiceOnOutsideClusterFails(t *testing.T) {
	service := NewService(Config{Enabled: "on"}, Options{LookupEnv: func(string) (string, bool) { return "", false }})
	err := service.Start(context.Background())
	if err == nil || !strings.Contains(err.Error(), "environment variables") {
		t.Fatalf("error=%v", err)
	}
	if service.Status().State != StateDegraded {
		t.Fatalf("status=%+v", service.Status())
	}
}

func TestServiceAutoPermissionFailureIsDegraded(t *testing.T) {
	client := fake.NewSimpleClientset()
	client.PrependReactor("list", "services", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: "services"}, "default", errors.New("forbidden"))
	})
	service := NewService(Config{Enabled: "auto", Namespaces: []string{"default"}}, Options{Client: client, Logger: slog.New(slog.NewTextHandler(os.Stderr, nil))})
	if err := service.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := service.Status(); status.State != StateDegraded || status.ReasonCode != ReasonPermissionDenied || !status.Kubernetes {
		t.Fatalf("status=%+v", status)
	}
}

func TestServiceQueriesAndEndpointSnapshots(t *testing.T) {
	ready := true
	notReady := false
	httpName := "http"
	httpPort := int32(8080)
	client := fake.NewSimpleClientset(
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "team-b", Name: "worker"}, Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 9000, TargetPort: intstr.FromInt32(9001)}}}},
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "team-a", Name: "api"}, Spec: corev1.ServiceSpec{
			ClusterIP: corev1.ClusterIPNone,
			Ports:     []corev1.ServicePort{{Name: "http", Port: 80, TargetPort: intstr.FromString("web"), Protocol: corev1.ProtocolTCP}},
		}},
		&discoveryv1.EndpointSlice{ObjectMeta: metav1.ObjectMeta{
			Namespace: "team-a", Name: "api-a", Labels: map[string]string{discoveryv1.LabelServiceName: "api"},
		}, AddressType: discoveryv1.AddressTypeIPv4, Ports: []discoveryv1.EndpointPort{{Name: &httpName, Port: &httpPort}}, Endpoints: []discoveryv1.Endpoint{
			{Addresses: []string{"10.0.0.2"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}},
			{Addresses: []string{"10.0.0.3"}, Conditions: discoveryv1.EndpointConditions{Ready: &notReady}},
			{Addresses: []string{"10.0.0.1", "10.0.0.2"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}},
		}},
	)
	metrics := &fakeDiscoveryMetrics{}
	service := NewService(Config{Enabled: "on", CacheSyncTimeout: 3 * time.Second}, Options{Client: client, Metrics: metrics})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	waitForState(t, service, StateActive)

	namespaces, err := service.ListNamespaces()
	if err != nil || !reflect.DeepEqual(namespaces, []string{"team-a", "team-b"}) {
		t.Fatalf("namespaces=%v err=%v", namespaces, err)
	}
	candidates, err := service.SearchServices("", "api", 10)
	if err != nil || len(candidates) != 1 || candidates[0].Name != "api" || candidates[0].ReadyEndpoints != 2 {
		t.Fatalf("candidates=%+v err=%v", candidates, err)
	}
	detail, err := service.GetService("team-a", "api")
	if err != nil || !detail.Headless || len(detail.Snapshots) != 1 {
		t.Fatalf("detail=%+v err=%v", detail, err)
	}
	endpoints := detail.Snapshots[0].Endpoints
	if len(endpoints) != 2 || endpoints[0].Address != "10.0.0.1" || endpoints[0].Port != 8080 || endpoints[1].Address != "10.0.0.2" {
		t.Fatalf("endpoints=%+v", endpoints)
	}
	if _, err := service.SnapshotEndpoints(ServiceRef{Namespace: "team-a", Name: "api", Port: 81}); !errors.Is(err, ErrPortNotFound) {
		t.Fatalf("port error=%v", err)
	}
	states, syncResults, services, readyEndpoints := metrics.snapshot()
	if !containsString(states, "active") || !reflect.DeepEqual(syncResults, []string{"success"}) {
		t.Fatalf("discovery metrics states=%v sync=%v", states, syncResults)
	}
	if services != 2 || readyEndpoints != 2 {
		t.Fatalf("discovery cache metrics services=%d ready=%d", services, readyEndpoints)
	}
}

type fakeDiscoveryMetrics struct {
	mu             sync.Mutex
	states         []string
	syncResults    []string
	services       int
	readyEndpoints int
}

func (m *fakeDiscoveryMetrics) SetDiscoveryStatus(state string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.states = append(m.states, state)
}

func (m *fakeDiscoveryMetrics) SetDiscoveryCache(services, readyEndpoints int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.services, m.readyEndpoints = services, readyEndpoints
}

func (m *fakeDiscoveryMetrics) ObserveDiscoverySync(result string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncResults = append(m.syncResults, result)
}

func (m *fakeDiscoveryMetrics) snapshot() ([]string, []string, int, int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]string(nil), m.states...), append([]string(nil), m.syncResults...), m.services, m.readyEndpoints
}

func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func TestServiceInformerObservesEndpointSliceUpdate(t *testing.T) {
	ready := true
	port := int32(8080)
	client := fake.NewSimpleClientset(
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "api"}, Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 80, TargetPort: intstr.FromInt32(8080)}}}},
		&discoveryv1.EndpointSlice{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "api-a", UID: types.UID("one"), Labels: map[string]string{discoveryv1.LabelServiceName: "api"}}, Ports: []discoveryv1.EndpointPort{{Port: &port}}, Endpoints: []discoveryv1.Endpoint{{Addresses: []string{"10.0.0.1"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}}}},
	)
	service := NewService(Config{Enabled: "auto", CacheSyncTimeout: 3 * time.Second}, Options{Client: client})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	waitForState(t, service, StateActive)
	slice, err := client.DiscoveryV1().EndpointSlices("default").Get(ctx, "api-a", metav1.GetOptions{})
	if err != nil {
		t.Fatal(err)
	}
	slice.Endpoints = append(slice.Endpoints, discoveryv1.Endpoint{Addresses: []string{"10.0.0.2"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}})
	if _, err := client.DiscoveryV1().EndpointSlices("default").Update(ctx, slice, metav1.UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		endpoints, snapshotErr := service.SnapshotEndpoints(ServiceRef{Namespace: "default", Name: "api", Port: 80})
		if snapshotErr == nil && len(endpoints) == 2 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("updated EndpointSlice was not observed")
}

func TestServiceWaitJoinsInformerWorkersAfterCancellation(t *testing.T) {
	client := fake.NewSimpleClientset(
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "api"}},
	)
	service := NewService(Config{Enabled: "on", CacheSyncTimeout: 3 * time.Second}, Options{Client: client})
	ctx, cancel := context.WithCancel(context.Background())
	if err := service.Start(ctx); err != nil {
		cancel()
		service.Wait()
		t.Fatal(err)
	}
	if len(service.services()) == 0 || len(service.slices()) == 0 {
		cancel()
		service.Wait()
		t.Fatal("discovery workers were not started")
	}
	cancel()
	done := make(chan struct{})
	go func() {
		service.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("discovery workers did not stop after context cancellation")
	}
}

func TestCacheCapacityBudgetBoundsListAndWatchAcrossScopes(t *testing.T) {
	budget := newCacheCapacityBudget(3, 5, endpointSliceWeight, validateEndpointSliceCapacity)
	if err := budget.observeListPage("team-a", []cacheCapacityItem{{key: "team-a/a", weight: 2}, {key: "team-a/b", weight: 1}}, true, true); err != nil {
		t.Fatal(err)
	}
	if err := budget.observeListPage("team-b", []cacheCapacityItem{{key: "team-b/c", weight: 2}}, true, true); err != nil {
		t.Fatal(err)
	}
	if err := budget.observeListPage("team-c", []cacheCapacityItem{{key: "team-c/d", weight: 1}}, true, true); !errors.Is(err, errCacheCapacity) {
		t.Fatalf("fourth object error = %v", err)
	}

	port := int32(8080)
	stream := watch.NewRaceFreeFake()
	filtered := budget.filterWatch("team-b", stream)
	stream.Modify(&discoveryv1.EndpointSlice{
		ObjectMeta: metav1.ObjectMeta{Namespace: "team-b", Name: "c"},
		Ports:      []discoveryv1.EndpointPort{{Port: &port}},
		Endpoints: []discoveryv1.Endpoint{
			{Addresses: []string{"10.0.0.1", "10.0.0.2", "10.0.0.3"}},
		},
	})
	event := <-filtered.ResultChan()
	if event.Type != watch.Error {
		t.Fatalf("capacity watch event = %s, want ERROR", event.Type)
	}
	filtered.Stop()
}

func TestCompactDiscoveryObjectsDropUnusedFieldsAndBoundChildren(t *testing.T) {
	ports := make([]corev1.ServicePort, MaxServicePorts+1)
	service, err := compactService(&corev1.Service{
		ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "api", Labels: map[string]string{"secret": "value"}},
		Spec:       corev1.ServiceSpec{Ports: ports, Selector: map[string]string{"app": "api"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	compactedService := service.(*corev1.Service)
	if len(compactedService.Spec.Ports) != MaxServicePorts || compactedService.Annotations[cachePortsTruncatedAnnotation] != "true" || len(compactedService.Labels) != 0 || len(compactedService.Spec.Selector) != 0 {
		t.Fatalf("compacted Service = %+v", compactedService)
	}

	tooManyAddresses := make([]string, MaxServiceEndpoints+1)
	_, err = compactEndpointSlice(&discoveryv1.EndpointSlice{
		ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "api-a"},
		Endpoints:  []discoveryv1.Endpoint{{Addresses: tooManyAddresses}},
	})
	if !errors.Is(err, errCacheCapacity) {
		t.Fatalf("oversized EndpointSlice error = %v", err)
	}
}

func TestCacheCapacityStatusDoesNotRecoverOnWatchEvent(t *testing.T) {
	service := NewService(Config{Enabled: "auto"}, Options{})
	service.cacheSynced.Store(true)
	service.setStatus(Status{State: StateActive, Kubernetes: true})
	service.markWatchError(errCacheCapacity)
	service.markWatchHealthy()
	status := service.Status()
	if status.State != StateDegraded || status.ReasonCode != ReasonCacheCapacity {
		t.Fatalf("capacity status = %+v", status)
	}
	if _, err := service.SearchServices("", "", 1); !errors.Is(err, ErrCapacity) {
		t.Fatalf("capacity query error = %v", err)
	}
}

func TestServiceRejectsInitialCacheOverCapacity(t *testing.T) {
	client := fake.NewSimpleClientset()
	client.PrependReactor("list", "services", func(ktesting.Action) (bool, runtime.Object, error) {
		items := make([]corev1.Service, MaxCachedServices+1)
		for index := range items {
			items[index].Namespace = "default"
			items[index].Name = fmt.Sprintf("service-%05d", index)
		}
		return true, &corev1.ServiceList{Items: items}, nil
	})
	service := NewService(Config{Enabled: "on", CacheSyncTimeout: 200 * time.Millisecond}, Options{Client: client})
	ctx, cancel := context.WithCancel(context.Background())
	defer func() {
		cancel()
		service.Wait()
	}()
	err := service.Start(ctx)
	if err == nil || !strings.Contains(err.Error(), cacheCapacityMessage) {
		t.Fatalf("capacity startup error = %v", err)
	}
	status := service.Status()
	if status.State != StateDegraded || status.ReasonCode != ReasonCacheCapacity {
		t.Fatalf("capacity startup status = %+v", status)
	}
}

func TestReasonForForbidden(t *testing.T) {
	err := apiForbiddenForTest()
	if reasonForError(err) != ReasonPermissionDenied {
		t.Fatalf("reason=%s", reasonForError(err))
	}
}

func TestWatchErrorRetainsCacheAndRecoversOnEvent(t *testing.T) {
	service := NewService(Config{Enabled: "auto", Namespaces: []string{"default"}}, Options{})
	service.cacheSynced.Store(true)
	service.setStatus(Status{State: StateActive, Kubernetes: true, Namespaces: []string{"default"}})

	service.markWatchError(errors.New("connection reset"))
	status := service.Status()
	if status.State != StateDegraded || !status.Stale || status.ReasonCode != ReasonAPIUnavailable {
		t.Fatalf("degraded status=%+v", status)
	}
	service.markWatchHealthy()
	status = service.Status()
	if status.State != StateActive || status.Stale || status.ReasonCode != "" {
		t.Fatalf("recovered status=%+v", status)
	}
}

func TestResolveEndpointPortDoesNotFallbackOnMismatchedSlicePorts(t *testing.T) {
	wanted := corev1.ServicePort{Name: "http", Port: 80, TargetPort: intstr.FromInt32(8080)}
	otherName := "metrics"
	otherPort := int32(9090)
	if port, ok := resolveEndpointPort(wanted, []discoveryv1.EndpointPort{{Name: &otherName, Port: &otherPort}}); ok || port != 0 {
		t.Fatalf("resolved mismatched port=%d ok=%v", port, ok)
	}
	if port, ok := resolveEndpointPort(wanted, nil); !ok || port != 8080 {
		t.Fatalf("fallback port=%d ok=%v", port, ok)
	}
}

func TestUnnamedPortDualStackAndUnknownReadiness(t *testing.T) {
	ready := true
	port := int32(8443)
	client := fake.NewSimpleClientset(
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "edge"}, Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 443}}}},
		&discoveryv1.EndpointSlice{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "edge-v4", Labels: map[string]string{discoveryv1.LabelServiceName: "edge"}}, AddressType: discoveryv1.AddressTypeIPv4, Ports: []discoveryv1.EndpointPort{{Port: &port}}, Endpoints: []discoveryv1.Endpoint{
			{Addresses: []string{"10.0.0.8"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}},
			{Addresses: []string{"10.0.0.9"}},
		}},
		&discoveryv1.EndpointSlice{ObjectMeta: metav1.ObjectMeta{Namespace: "default", Name: "edge-v6", Labels: map[string]string{discoveryv1.LabelServiceName: "edge"}}, AddressType: discoveryv1.AddressTypeIPv6, Ports: []discoveryv1.EndpointPort{{Port: &port}}, Endpoints: []discoveryv1.Endpoint{
			{Addresses: []string{"2001:db8::8"}, Conditions: discoveryv1.EndpointConditions{Ready: &ready}},
		}},
	)
	service := NewService(Config{Enabled: "on", CacheSyncTimeout: 3 * time.Second}, Options{Client: client})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	endpoints, err := service.SnapshotEndpoints(ServiceRef{Namespace: "default", Name: "edge", Port: 443})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"10.0.0.8:8443", "2001:db8::8:8443"}
	got := make([]string, 0, len(endpoints))
	for _, endpoint := range endpoints {
		got = append(got, endpoint.Address+":"+strconv.Itoa(int(endpoint.Port)))
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("endpoints=%v want=%v", got, want)
	}
}

func TestNamespaceScopeExcludesOtherServices(t *testing.T) {
	client := fake.NewSimpleClientset(
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "allowed", Name: "api"}, Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 80}}}},
		&corev1.Service{ObjectMeta: metav1.ObjectMeta{Namespace: "private", Name: "api"}, Spec: corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 80}}}},
	)
	service := NewService(Config{Enabled: "on", Namespaces: []string{"allowed"}, CacheSyncTimeout: 3 * time.Second}, Options{Client: client})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := service.Start(ctx); err != nil {
		t.Fatal(err)
	}
	candidates, err := service.SearchServices("", "api", 10)
	if err != nil || len(candidates) != 1 || candidates[0].Namespace != "allowed" {
		t.Fatalf("candidates=%+v err=%v", candidates, err)
	}
}

func apiForbiddenForTest() error {
	return apierrors.NewForbidden(schema.GroupResource{Resource: "services"}, "default", errors.New("forbidden"))
}

func waitForState(t *testing.T, service *Service, state State) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if service.Status().State == state {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("discovery state = %+v, want %s", service.Status(), state)
}

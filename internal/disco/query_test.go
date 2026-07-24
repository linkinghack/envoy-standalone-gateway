package disco

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

func TestDisabledQueryReturnsExplicitStatusAndErrors(t *testing.T) {
	observedAt := time.Date(2026, 7, 24, 12, 0, 0, 0, time.UTC)
	query := NewDisabledQuery(ReasonNotInCluster, "in-cluster signals are absent", observedAt)

	status := query.Status()
	if status.State != StateDisabled || status.Kubernetes || status.ReasonCode != ReasonNotInCluster || !status.ObservedAt.Equal(observedAt) {
		t.Fatalf("status = %+v", status)
	}
	if _, err := query.SearchServices("", "api", 10); !errors.Is(err, ErrDisabled) {
		t.Fatalf("search error = %v", err)
	}
	if _, err := query.SnapshotEndpoints(ServiceRef{Namespace: "default", Name: "api", Port: 80}); !errors.Is(err, ErrDisabled) {
		t.Fatalf("snapshot error = %v", err)
	}
}

func TestNormalizeSearchLimit(t *testing.T) {
	for _, test := range []struct {
		input int
		want  int
		err   bool
	}{{0, DefaultSearchLimit, false}, {1, 1, false}, {MaxSearchLimit, MaxSearchLimit, false}, {-1, 0, true}, {MaxSearchLimit + 1, 0, true}} {
		got, err := NormalizeSearchLimit(test.input)
		if got != test.want || (err != nil) != test.err {
			t.Fatalf("NormalizeSearchLimit(%d) = %d, %v", test.input, got, err)
		}
	}
}

func TestStableValueSorting(t *testing.T) {
	candidates := []ServiceCandidate{
		{Namespace: "team-b", Name: "api", Ports: []ServicePort{{Name: "https", Port: 443}, {Name: "http", Port: 80}}},
		{Namespace: "team-a", Name: "worker"},
		{Namespace: "team-a", Name: "api"},
	}
	SortCandidates(candidates)
	got := []string{candidates[0].Namespace + "/" + candidates[0].Name, candidates[1].Namespace + "/" + candidates[1].Name, candidates[2].Namespace + "/" + candidates[2].Name}
	if !reflect.DeepEqual(got, []string{"team-a/api", "team-a/worker", "team-b/api"}) {
		t.Fatalf("candidate order = %v", got)
	}
	if candidates[2].Ports[0].Port != 80 || candidates[2].Ports[1].Port != 443 {
		t.Fatalf("port order = %+v", candidates[2].Ports)
	}

	endpoints := []protocol.Endpoint{{Address: "10.0.0.2", Port: 80}, {Address: "10.0.0.1", Port: 443}, {Address: "10.0.0.1", Port: 80}}
	SortEndpoints(endpoints)
	if endpoints[0].Address != "10.0.0.1" || endpoints[0].Port != 80 || endpoints[2].Address != "10.0.0.2" {
		t.Fatalf("endpoint order = %+v", endpoints)
	}
}

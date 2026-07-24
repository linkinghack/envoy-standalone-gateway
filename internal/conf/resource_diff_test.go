package conf

import (
	"testing"

	clusterv3 "github.com/envoyproxy/go-control-plane/envoy/config/cluster/v3"
	listenerv3 "github.com/envoyproxy/go-control-plane/envoy/config/listener/v3"
	"google.golang.org/protobuf/types/known/wrapperspb"

	"github.com/linkinghack/envoy-standalone-gateway/internal/ir"
)

func TestDiffResourcesIsSemanticAndDeterministic(t *testing.T) {
	before := &ir.IR{
		Version:   "old",
		Listeners: map[string]*listenerv3.Listener{"lis/web": {Name: "lis/web"}},
		Clusters:  map[string]*clusterv3.Cluster{"us/old": {Name: "us/old"}},
	}
	after := &ir.IR{
		Version: "new",
		Listeners: map[string]*listenerv3.Listener{
			"lis/web": {Name: "lis/web", PerConnectionBufferLimitBytes: wrapperspb.UInt32(4096)},
		},
		Clusters: map[string]*clusterv3.Cluster{"us/new": {Name: "us/new"}},
	}
	diff, err := DiffResources(before, after)
	if err != nil {
		t.Fatal(err)
	}
	if diff.FromVersion != "old" || diff.ToVersion != "new" || len(diff.Changes) != 3 {
		t.Fatalf("diff=%+v", diff)
	}
	want := []string{"cluster/us/new:added", "cluster/us/old:removed", "listener/lis/web:changed"}
	for index, change := range diff.Changes {
		got := string(change.Kind) + "/" + change.Name + ":" + change.Status
		if got != want[index] {
			t.Fatalf("change[%d]=%s, want %s", index, got, want[index])
		}
	}
	if len(diff.Changes[2].Before) == 0 || len(diff.Changes[2].After) == 0 {
		t.Fatalf("changed resource lacks canonical before/after: %+v", diff.Changes[2])
	}
}

func TestDiffResourcesTreatsNilAsEmpty(t *testing.T) {
	after := &ir.IR{Version: "first", Clusters: map[string]*clusterv3.Cluster{"us/app": {Name: "us/app"}}}
	diff, err := DiffResources(nil, after)
	if err != nil {
		t.Fatal(err)
	}
	if diff.FromVersion != "" || diff.ToVersion != "first" || len(diff.Changes) != 1 || diff.Changes[0].Status != "added" {
		t.Fatalf("diff=%+v", diff)
	}
}

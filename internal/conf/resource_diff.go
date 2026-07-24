package conf

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"

	"github.com/linkinghack/envoy-standalone-gateway/internal/ir"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

// ResourceChange is one semantic change between two compiled Envoy resource
// sets. Before and After are canonical protojson documents rather than source
// fragments, so consumers see the actual data-plane effect of a draft.
type ResourceChange struct {
	Kind   ir.ResourceKind `json:"kind"`
	Name   string          `json:"name"`
	Status string          `json:"status"` // added | removed | changed
	Before json.RawMessage `json:"before,omitempty"`
	After  json.RawMessage `json:"after,omitempty"`
}

// ResourceDiff is a deterministic compiled-resource diff.
type ResourceDiff struct {
	FromVersion string           `json:"fromVersion,omitempty"`
	ToVersion   string           `json:"toVersion,omitempty"`
	Changes     []ResourceChange `json:"changes"`
}

// DiffResources compares two compiled IRs by (kind, name). A nil side is an
// empty resource set, which is useful before the first effective version.
func DiffResources(before, after *ir.IR) (ResourceDiff, error) {
	left, err := canonicalResources(before)
	if err != nil {
		return ResourceDiff{}, err
	}
	right, err := canonicalResources(after)
	if err != nil {
		return ResourceDiff{}, err
	}
	keys := make(map[ir.ResourceKey]struct{}, len(left)+len(right))
	for key := range left {
		keys[key] = struct{}{}
	}
	for key := range right {
		keys[key] = struct{}{}
	}
	ordered := make([]ir.ResourceKey, 0, len(keys))
	for key := range keys {
		ordered = append(ordered, key)
	}
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].String() < ordered[j].String() })

	diff := ResourceDiff{Changes: make([]ResourceChange, 0)}
	if before != nil {
		diff.FromVersion = before.Version
	}
	if after != nil {
		diff.ToVersion = after.Version
	}
	for _, key := range ordered {
		a, aok := left[key]
		b, bok := right[key]
		change := ResourceChange{Kind: key.Kind, Name: key.Name}
		switch {
		case !aok:
			change.Status, change.After = "added", b
		case !bok:
			change.Status, change.Before = "removed", a
		case !bytes.Equal(a, b):
			change.Status, change.Before, change.After = "changed", a, b
		default:
			continue
		}
		diff.Changes = append(diff.Changes, change)
	}
	return diff, nil
}

func canonicalResources(input *ir.IR) (map[ir.ResourceKey]json.RawMessage, error) {
	out := map[ir.ResourceKey]json.RawMessage{}
	if input == nil {
		return out, nil
	}
	put := func(kind ir.ResourceKind, name string, message proto.Message) error {
		content, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(message)
		if err != nil {
			return fmt.Errorf("marshal resource %s/%s: %w", kind, name, err)
		}
		var document any
		if err := json.Unmarshal(content, &document); err != nil {
			return fmt.Errorf("normalize resource %s/%s: %w", kind, name, err)
		}
		content, err = json.Marshal(document)
		if err != nil {
			return fmt.Errorf("encode resource %s/%s: %w", kind, name, err)
		}
		out[ir.ResourceKey{Kind: kind, Name: name}] = content
		return nil
	}
	for name, resource := range input.Listeners {
		if err := put(ir.ResourceListener, name, resource); err != nil {
			return nil, err
		}
	}
	for name, resource := range input.Clusters {
		if err := put(ir.ResourceCluster, name, resource); err != nil {
			return nil, err
		}
	}
	for name, resource := range input.Routes {
		if err := put(ir.ResourceRoute, name, resource); err != nil {
			return nil, err
		}
	}
	for name, resource := range input.Endpoints {
		if err := put(ir.ResourceEndpoints, name, resource); err != nil {
			return nil, err
		}
	}
	for name, resource := range input.Secrets {
		if err := put(ir.ResourceSecret, name, resource); err != nil {
			return nil, err
		}
	}
	if input.Bootstrap != nil {
		if err := put(ir.ResourceBootstrap, "bootstrap", input.Bootstrap); err != nil {
			return nil, err
		}
	}
	return out, nil
}

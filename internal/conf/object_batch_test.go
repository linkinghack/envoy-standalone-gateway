package conf

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
)

const objectBatchDraft = `apiVersion: esgw/v1alpha1
kind: Listener
metadata:
  name: web
  labels: {preserved: "true"}
spec: {port: 8080, protocol: HTTP}
---
apiVersion: esgw/v1alpha1
kind: Upstream
metadata: {name: backend}
spec:
  endpoints: [{address: 127.0.0.1, port: 9000}]
`

func TestApplyObjectBatchAtomicCrossDocumentMutations(t *testing.T) {
	dataDir := t.TempDir()
	writeBatchDraft(t, dataDir, objectBatchDraft)
	before, err := DraftHash(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	result, err := ApplyObjectBatch(dataDir, []ObjectMutation{
		{Op: "upsert", Document: []byte(`{"apiVersion":"esgw/v1alpha1","kind":"Listener","metadata":{"name":"web","labels":{"preserved":"true"}},"spec":{"port":8081,"protocol":"HTTP"}}`)},
		{Op: "upsert", Document: []byte(`{"apiVersion":"esgw/v1alpha1","kind":"Policy","metadata":{"name":"cors"},"spec":{"cors":{"allowOrigins":["*"]}}}`)},
		{Op: "delete", Kind: protocol.KindUpstream, Name: "backend"},
	}, before)
	if err != nil {
		t.Fatal(err)
	}
	if result.DraftResourceVersion == before || len(result.Applied) != 3 {
		t.Fatalf("result = %+v", result)
	}
	draft, loadErrs, err := LoadDraft(dataDir)
	if err != nil || len(loadErrs) != 0 {
		t.Fatalf("load = draft:%+v errors:%+v err:%v", draft, loadErrs, err)
	}
	if len(draft.Config.Listeners) != 1 || draft.Config.Listeners[0].Spec.Port != 8081 {
		t.Fatalf("listeners = %+v", draft.Config.Listeners)
	}
	if len(draft.Config.Upstreams) != 0 || len(draft.Config.Policies) != 1 {
		t.Fatalf("upstreams=%d policies=%d", len(draft.Config.Upstreams), len(draft.Config.Policies))
	}
	if got := draft.Config.Listeners[0].Metadata.Labels["preserved"]; got != "true" {
		t.Fatalf("metadata label = %q, want true", got)
	}
}

func TestApplyObjectBatchRollsBackOnInvalidMutationAndConflict(t *testing.T) {
	dataDir := t.TempDir()
	path := writeBatchDraft(t, dataDir, objectBatchDraft)
	hash, err := DraftHash(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	original, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = ApplyObjectBatch(dataDir, []ObjectMutation{
		{Op: "delete", Kind: protocol.KindUpstream, Name: "backend"},
		{Op: "upsert", Document: []byte(`{"apiVersion":"esgw/v1alpha1","kind":"Listener","metadata":{"name":"broken"},"spec":{"port":0,"protocol":"HTTP"}}`)},
	}, hash)
	if err == nil {
		t.Fatal("invalid batch unexpectedly succeeded")
	}
	current, readErr := os.ReadFile(path)
	if readErr != nil {
		t.Fatal(readErr)
	}
	if string(current) != string(original) {
		t.Fatal("draft changed after failed batch")
	}
	_, err = ApplyObjectBatch(dataDir, []ObjectMutation{{Op: "delete", Kind: protocol.KindUpstream, Name: "backend"}}, "stale")
	if !errors.Is(err, ErrDraftChanged) {
		t.Fatalf("conflict err = %v", err)
	}
}

func TestApplyObjectBatchRejectsDuplicatesLimitsAndNative(t *testing.T) {
	dataDir := t.TempDir()
	writeBatchDraft(t, dataDir, objectBatchDraft)
	hash, _ := DraftHash(dataDir)
	_, err := ApplyObjectBatch(dataDir, []ObjectMutation{
		{Op: "delete", Kind: protocol.KindUpstream, Name: "backend"},
		{Op: "delete", Kind: protocol.KindUpstream, Name: "backend"},
	}, hash)
	if err == nil || !strings.Contains(err.Error(), "duplicate") {
		t.Fatalf("duplicate err = %v", err)
	}
	_, err = ApplyObjectBatch(dataDir, nil, hash)
	if err == nil || !strings.Contains(err.Error(), "batch size") {
		t.Fatalf("empty err = %v", err)
	}

	nativeDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(nativeDir, "native.yaml"), []byte("static_resources: {}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	nativeHash, _ := DraftHash(nativeDir)
	_, err = ApplyObjectBatch(nativeDir, []ObjectMutation{{Op: "delete", Kind: protocol.KindRoute, Name: "route"}}, nativeHash)
	if !errors.Is(err, ErrObjectBatchNative) {
		t.Fatalf("native err = %v", err)
	}
}

func writeBatchDraft(t *testing.T, dataDir, content string) string {
	t.Helper()
	configDir := filepath.Join(dataDir, "config.d")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(configDir, "objects.yaml")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

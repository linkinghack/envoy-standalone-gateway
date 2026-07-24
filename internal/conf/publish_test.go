package conf

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	endpointv3 "github.com/envoyproxy/go-control-plane/envoy/config/endpoint/v3"
	"github.com/linkinghack/envoy-standalone-gateway/internal/compile"
	"github.com/linkinghack/envoy-standalone-gateway/internal/deliver"
	"github.com/linkinghack/envoy-standalone-gateway/internal/ir"
	"github.com/linkinghack/envoy-standalone-gateway/internal/state"
	"github.com/linkinghack/envoy-standalone-gateway/internal/store"
)

type fakeDeliver struct {
	err   error
	apply int
}

func (f *fakeDeliver) Apply(context.Context, *ir.IR) error { f.apply++; return f.err }
func (f *fakeDeliver) UpdateEndpoints(context.Context, map[string]*endpointv3.ClusterLoadAssignment) error {
	return deliver.ErrEndpointsUnsupported
}
func (f *fakeDeliver) Status() deliver.Status { return deliver.Status{} }
func (f *fakeDeliver) Events() (<-chan deliver.Event, func()) {
	ch := make(chan deliver.Event)
	return ch, func() { close(ch) }
}

type confirmingDeliver struct {
	events chan deliver.Event
	status deliver.Status
	closed chan struct{}
}

func newConfirmingDeliver() *confirmingDeliver {
	return &confirmingDeliver{events: make(chan deliver.Event, 2), closed: make(chan struct{})}
}

func (d *confirmingDeliver) Apply(_ context.Context, input *ir.IR) error {
	d.status = deliver.Status{Version: input.Version, Phase: deliver.PhaseAwaitingConfirm}
	return nil
}

func (d *confirmingDeliver) UpdateEndpoints(context.Context, map[string]*endpointv3.ClusterLoadAssignment) error {
	return deliver.ErrEndpointsUnsupported
}

func (d *confirmingDeliver) Status() deliver.Status { return d.status }

func (d *confirmingDeliver) Events() (<-chan deliver.Event, func()) {
	var once sync.Once
	return d.events, func() { once.Do(func() { close(d.closed) }) }
}

func (d *confirmingDeliver) confirm(version string) {
	d.status = deliver.Status{Version: version, Phase: deliver.PhaseConfirmed}
	d.events <- deliver.Event{Kind: deliver.EventConfirmed, Version: version}
}

func TestPublisherPublishAndFailure(t *testing.T) {
	for _, wantErr := range []error{nil, errors.New("downstream unavailable")} {
		t.Run(func() string {
			if wantErr != nil {
				return "failure"
			}
			return "success"
		}(), func(t *testing.T) {
			data := t.TempDir()
			if err := writeMinimalDraft(data); err != nil {
				t.Fatal(err)
			}
			st, err := store.Open(filepath.Join(data, "esgw.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = st.Close() }()
			fd := &fakeDeliver{err: wantErr}
			metrics := &fakePublishMetrics{}
			res, err := (&Publisher{DataDir: data, Store: st, Deliver: fd, Mode: compile.ModeXDS, Metrics: metrics}).Publish(context.Background(), "test", "initial")
			if (err != nil) != (wantErr != nil) {
				t.Fatalf("Publish err=%v, wantErr=%v", err, wantErr)
			}
			if fd.apply != 1 || res.Seq != 1 {
				t.Fatalf("result=%+v apply=%d", res, fd.apply)
			}
			v, err := st.GetVersion(context.Background(), 1)
			if err != nil {
				t.Fatal(err)
			}
			wantState := "effective"
			if wantErr != nil {
				wantState = "failed"
			}
			if v.State != wantState {
				t.Fatalf("state=%s want %s", v.State, wantState)
			}
			wantMetricState := "EFFECTIVE"
			if wantErr != nil {
				wantMetricState = "PUBLISH_FAILED"
			}
			if len(metrics.states) != 1 || metrics.states[0] != "xds/"+wantMetricState {
				t.Fatalf("publish metric states = %v", metrics.states)
			}
			if (len(metrics.confirmDurations) == 1) != (wantErr == nil) {
				t.Fatalf("confirm metric durations = %v", metrics.confirmDurations)
			}
			if len(metrics.confirmDurations) == 1 && metrics.confirmDurations[0] > time.Minute {
				t.Fatalf("confirm duration used zero run timestamp: %v", metrics.confirmDurations[0])
			}
		})
	}
}

type fakePublishMetrics struct {
	states           []string
	confirmDurations []time.Duration
}

func (m *fakePublishMetrics) ObservePublishRun(mode, state string) {
	m.states = append(m.states, mode+"/"+state)
}

func (m *fakePublishMetrics) ObservePublishConfirm(_ string, duration time.Duration) {
	m.confirmDurations = append(m.confirmDurations, duration)
}

func TestPublisherPublishWithBaseAndConfirm(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	hash, err := DraftHash(data)
	if err != nil {
		t.Fatal(err)
	}
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	res, err := pub.PublishWithBase(context.Background(), "test", "confirm me", hash)
	if err != nil {
		t.Fatal(err)
	}
	if res.State != "confirming" || res.RunID == 0 {
		t.Fatalf("result=%+v", res)
	}
	if err := pub.Confirm(context.Background(), res.RunID, res.IRVersion); err != nil {
		t.Fatal(err)
	}
	run, err := st.GetPublishRun(context.Background(), res.RunID)
	if err != nil || run.State != "EFFECTIVE" {
		t.Fatalf("run=%+v err=%v", run, err)
	}
}

func TestPublisherConfirmationSupersedesPreviousEffective(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	first, err := pub.Publish(context.Background(), "alice", "first")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(data, "config.d", "listener.yaml")
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Replace(string(body), "8080", "8082", 2)), 0o600); err != nil {
		t.Fatal(err)
	}
	second, err := pub.PublishWithBase(context.Background(), "bob", "second", "")
	if err != nil {
		t.Fatal(err)
	}
	before, _ := st.GetVersion(context.Background(), first.Seq)
	if before.State != "effective" {
		t.Fatalf("previous version changed before confirmation: %s", before.State)
	}
	if err := pub.Confirm(context.Background(), second.RunID, second.IRVersion); err != nil {
		t.Fatal(err)
	}
	previous, _ := st.GetVersion(context.Background(), first.Seq)
	current, _ := st.GetVersion(context.Background(), second.Seq)
	if previous.State != "superseded" || current.State != "effective" {
		t.Fatalf("previous=%s current=%s", previous.State, current.State)
	}
}

func TestPublisherAutoConfirmsFromStateEvent(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	responses := map[string][]byte{
		"/server_info":             []byte(`{"version":"1.30","state":"LIVE"}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"version_info":"old"}]}`),
		"/clusters?format=json":    []byte(`{"cluster_statuses":[]}`),
		"/certs":                   []byte(`{"certificates":[]}`),
	}
	admin := &fakeStateAdmin{responses: responses}
	stateService := state.New("node-1", admin)
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	stop := pub.AttachState(stateService)
	defer stop()
	res, err := pub.PublishWithBase(context.Background(), "test", "auto-confirm", "")
	if err != nil {
		t.Fatal(err)
	}
	admin.set("/config_dump?include_eds", []byte(`{"configs":[{"version_info":"`+res.IRVersion+`"}]}`))
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		run, getErr := st.GetPublishRun(context.Background(), res.RunID)
		if getErr == nil && run.State == "EFFECTIVE" {
			return
		}
		time.Sleep(time.Millisecond)
	}
	run, _ := st.GetPublishRun(context.Background(), res.RunID)
	t.Fatalf("run did not auto-confirm: %+v", run)
}

func TestPublisherAutoConfirmsFromDeliveryACKEvent(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	admin := &fakeStateAdmin{responses: map[string][]byte{
		"/server_info":             []byte(`{"version":"1.39","state":"LIVE"}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"version_info":"old"}]}`),
		"/clusters?format=json":    []byte(`{"cluster_statuses":[]}`),
		"/certs":                   []byte(`{"certificates":[]}`),
	}}
	stateService := state.New("node-1", admin)
	delivery := newConfirmingDeliver()
	pub := &Publisher{DataDir: data, Store: st, Deliver: delivery, Mode: compile.ModeXDS}
	stop := pub.AttachState(stateService)
	t.Cleanup(stop)
	result, err := pub.PublishWithBase(context.Background(), "test", "confirm from ACKs", "")
	if err != nil {
		t.Fatal(err)
	}
	delivery.confirm(result.IRVersion)
	waitPublishRunState(t, st, result.RunID, "EFFECTIVE")
	if status := stateService.VersionStatus(context.Background()); status.Observed != result.IRVersion || status.Status != "CONFIRMED" {
		t.Fatalf("version status = %+v", status)
	}
}

func TestPublisherStopJoinsSubscriptions(t *testing.T) {
	stateService := state.New("node-1", &fakeStateAdmin{})
	delivery := newConfirmingDeliver()
	publisher := &Publisher{Deliver: delivery}
	stop := publisher.AttachState(stateService)

	stop()
	stop()

	select {
	case <-delivery.closed:
	default:
		t.Fatal("delivery subscription was not cancelled")
	}
}

func TestPublisherRechecksTimedOutConfirmation(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	admin := &fakeStateAdmin{responses: map[string][]byte{
		"/server_info":             []byte(`{"version":"1.39","state":"LIVE"}`),
		"/config_dump?include_eds": []byte(`{"configs":[{"version_info":"old"}]}`),
		"/clusters?format=json":    []byte(`{"cluster_statuses":[]}`),
		"/certs":                   []byte(`{"certificates":[]}`),
	}}
	stateService := state.New("node-1", admin)
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS, ConfirmTimeout: 10 * time.Millisecond}
	stop := pub.AttachState(stateService)
	t.Cleanup(stop)
	res, err := pub.PublishWithBase(context.Background(), "alice", "timeout then recheck", "")
	if err != nil {
		t.Fatal(err)
	}
	waitPublishRunState(t, st, res.RunID, "TIMEOUT")
	admin.set("/config_dump?include_eds", []byte(`{"configs":[{"version_info":"`+res.IRVersion+`"}]}`))
	if err := pub.Recheck(context.Background(), res.RunID); err != nil {
		t.Fatal(err)
	}
	waitPublishRunState(t, st, res.RunID, "EFFECTIVE")
}

func waitPublishRunState(t *testing.T, st *store.Store, runID int64, want string) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, err := st.GetPublishRun(context.Background(), runID)
		if err == nil && run.State == want {
			return
		}
		time.Sleep(time.Millisecond)
	}
	run, _ := st.GetPublishRun(context.Background(), runID)
	t.Fatalf("publish run state=%s, want %s", run.State, want)
}

type fakeStateAdmin struct {
	mu        sync.RWMutex
	responses map[string][]byte
}

func (f *fakeStateAdmin) Get(_ context.Context, path string) ([]byte, error) {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.responses[path], nil
}

func (f *fakeStateAdmin) Prometheus(_ context.Context, w io.Writer) error {
	_, err := io.WriteString(w, "")
	return err
}

func (f *fakeStateAdmin) set(path string, body []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.responses[path] = body
}

func TestPublisherBaseHashConflict(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	_, err = pub.PublishWithBase(context.Background(), "test", "conflict", "stale")
	if !errors.Is(err, ErrDraftChanged) {
		t.Fatalf("err=%v, want ErrDraftChanged", err)
	}
}

func TestPublisherPreviewRejectsEffectiveVersionDrift(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	if _, err := pub.Publish(context.Background(), "alice", "first"); err != nil {
		t.Fatal(err)
	}
	hash, err := DraftHash(data)
	if err != nil {
		t.Fatal(err)
	}
	_, err = pub.PublishWithPreview(context.Background(), "bob", "stale preview", hash, 0)
	if !errors.Is(err, ErrPreviewChanged) {
		t.Fatalf("err=%v, want ErrPreviewChanged", err)
	}
	runs, total, err := st.ListPublishRuns(context.Background(), 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(runs) != 1 || runs[0].State != "EFFECTIVE" {
		t.Fatalf("stale preview created durable state: runs=%+v total=%d", runs, total)
	}
}

func TestPublisherRollbackPublishRestoresAndRecordsVersion(t *testing.T) {
	data := t.TempDir()
	if err := writeMinimalDraft(data); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "esgw.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	pub := &Publisher{DataDir: data, Store: st, Deliver: &fakeDeliver{}, Mode: compile.ModeXDS}
	first, err := pub.Publish(context.Background(), "alice", "first")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(data, "config.d", "listener.yaml")
	secondBody := []byte(`apiVersion: esgw/v1alpha1
kind: Listener
metadata:
  name: web
spec:
  address: 127.0.0.1:8081
  port: 8081
  protocol: HTTP
`)
	if err := os.WriteFile(path, secondBody, 0o600); err != nil {
		t.Fatal(err)
	}
	second, err := pub.Publish(context.Background(), "bob", "second")
	if err != nil {
		t.Fatal(err)
	}
	rolled, err := pub.RollbackPublish(context.Background(), first.Seq, "carol", "restore first", true)
	if err != nil {
		t.Fatal(err)
	}
	if rolled.Seq != 3 || second.Seq != 2 || rolled.IRVersion != first.IRVersion {
		t.Fatalf("first=%+v second=%+v rolled=%+v", first, second, rolled)
	}
	version, err := st.GetVersion(context.Background(), rolled.Seq)
	if err != nil {
		t.Fatal(err)
	}
	if rolled.State != "confirming" || version.State != "confirming" || version.RollbackOf != first.Seq || version.ParentSeq != second.Seq {
		t.Fatalf("rollback version = %+v", version)
	}
	if err := pub.Confirm(context.Background(), rolled.RunID, rolled.IRVersion); err != nil {
		t.Fatal(err)
	}
	version, _ = st.GetVersion(context.Background(), rolled.Seq)
	previous, _ := st.GetVersion(context.Background(), second.Seq)
	if version.State != "effective" || previous.State != "superseded" {
		t.Fatalf("confirmed rollback=%s previous=%s", version.State, previous.State)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(got), "8081") || !strings.Contains(string(got), "8080") {
		t.Fatalf("rollback source = %q", got)
	}
}

func writeMinimalDraft(data string) error {
	if err := os.MkdirAll(filepath.Join(data, "config.d"), 0o700); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(data, "config.d", "listener.yaml"), []byte(`apiVersion: esgw/v1alpha1
kind: Listener
metadata:
  name: web
spec:
  address: 127.0.0.1:8080
  port: 8080
  protocol: HTTP
`), 0o600)
}

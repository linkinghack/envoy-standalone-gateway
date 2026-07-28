package proc

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeProbe struct {
	mu    sync.Mutex
	ready bool
	epoch int
	err   error
}

func (p *fakeProbe) ObserveProcess(context.Context) (bool, int, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.ready, p.epoch, p.err
}

type fakeProcess struct {
	pid    int
	done   chan Exit
	killed bool
}

func (p *fakeProcess) PID() int           { return p.pid }
func (p *fakeProcess) Done() <-chan Exit  { return p.done }
func (p *fakeProcess) Kill() error        { p.killed = true; return nil }
func (p *fakeProcess) StderrTail() string { return "fake stderr" }

type fakeRunner struct {
	mu        sync.Mutex
	specs     []StartSpec
	processes []*fakeProcess
}

func (r *fakeRunner) Start(spec StartSpec) (Process, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	process := &fakeProcess{pid: 1000 + len(r.specs), done: make(chan Exit, 1)}
	r.specs = append(r.specs, spec)
	r.processes = append(r.processes, process)
	return process, nil
}

func supervisorFixture(t *testing.T, runner *fakeRunner, probe *fakeProbe) *Supervisor {
	t.Helper()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	supervisor, err := NewSupervisor(SupervisorConfig{
		Binary: Binary{Path: binary, Version: "1.39.0"}, ConfigPath: "/tmp/envoy.yaml",
		RecordPath: filepath.Join(t.TempDir(), "run", "proc.json"), LiveTimeout: 200 * time.Millisecond,
		DrainTime: time.Minute, ParentShutdownTime: 2 * time.Minute, PollInterval: time.Millisecond,
		Backoff: &Backoff{Initial: time.Millisecond, Max: time.Millisecond, ResetAfter: time.Minute, GiveUp: 2},
	}, runner, probe, nil)
	if err != nil {
		t.Fatal(err)
	}
	supervisor.identity = func(int, string) (bool, bool, error) {
		return true, true, nil
	}
	t.Cleanup(supervisor.Close)
	return supervisor
}

func TestSupervisorFreshStartAndBoundedRestart(t *testing.T) {
	runner := &fakeRunner{}
	probe := &fakeProbe{ready: true, epoch: 0}
	supervisor := supervisorFixture(t, runner, probe)
	if err := supervisor.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := supervisor.Status(); status.State != "running" || status.Epoch != 0 {
		t.Fatalf("status = %+v", status)
	}
	runner.mu.Lock()
	first := runner.processes[0]
	runner.mu.Unlock()
	first.done <- Exit{Code: 1, Err: context.Canceled, At: time.Now()}
	close(first.done)
	waitFor(t, func() bool {
		runner.mu.Lock()
		defer runner.mu.Unlock()
		return len(runner.processes) == 2
	})
	runner.mu.Lock()
	second := runner.processes[1]
	runner.mu.Unlock()
	second.done <- Exit{Code: 1, Err: context.Canceled, At: time.Now()}
	close(second.done)
	waitFor(t, func() bool { return supervisor.Status().State == "degraded" })
}

func TestSupervisorAdoptsVerifiedProcessWithoutSpawn(t *testing.T) {
	const recordedPID = 4242
	runner := &fakeRunner{}
	probe := &fakeProbe{ready: true, epoch: 4}
	supervisor := supervisorFixture(t, runner, probe)
	if err := supervisor.store.Save(Record{
		PID: recordedPID, BaseID: 0, Epoch: 4, ConfigPath: "/tmp/envoy.yaml", BinaryPath: supervisor.config.Binary.Path,
		StartedAt: time.Now(), EnvoyVersion: "1.39.0", State: "running",
	}); err != nil {
		t.Fatal(err)
	}
	if err := supervisor.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := supervisor.Status(); status.State != "running" || status.PID != recordedPID || status.Epoch != 4 {
		t.Fatalf("status = %+v", status)
	}
	runner.mu.Lock()
	defer runner.mu.Unlock()
	if len(runner.specs) != 0 {
		t.Fatalf("adoption spawned %d process(es)", len(runner.specs))
	}
}

func TestSupervisorKeepDegradesOnUnconfirmedAdoption(t *testing.T) {
	const recordedPID = 4242
	runner := &fakeRunner{}
	probe := &fakeProbe{ready: false, epoch: 3}
	supervisor := supervisorFixture(t, runner, probe)
	supervisor.config.LiveTimeout = 5 * time.Millisecond
	if err := supervisor.store.Save(Record{
		PID: recordedPID, Epoch: 3, ConfigPath: "/tmp/envoy.yaml", BinaryPath: supervisor.config.Binary.Path,
		StartedAt: time.Now(), EnvoyVersion: "1.39.0", State: "running",
	}); err != nil {
		t.Fatal(err)
	}
	if err := supervisor.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := supervisor.Status(); status.State != "degraded" || !strings.Contains(status.Detail, "epoch readiness is unconfirmed") {
		t.Fatalf("status = %+v", status)
	}
	runner.mu.Lock()
	defer runner.mu.Unlock()
	if len(runner.specs) != 0 {
		t.Fatalf("keep policy spawned %d process(es)", len(runner.specs))
	}
}

func TestSupervisorDoesNotAdoptMismatchedProcessIdentity(t *testing.T) {
	runner := &fakeRunner{}
	probe := &fakeProbe{ready: true, epoch: 0}
	supervisor := supervisorFixture(t, runner, probe)
	supervisor.identity = func(int, string) (bool, bool, error) {
		return true, false, nil
	}
	if err := supervisor.store.Save(Record{
		PID: 4242, Epoch: 3, ConfigPath: "/tmp/envoy.yaml", BinaryPath: supervisor.config.Binary.Path,
		StartedAt: time.Now(), EnvoyVersion: "1.39.0", State: "running",
	}); err != nil {
		t.Fatal(err)
	}
	if err := supervisor.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	runner.mu.Lock()
	defer runner.mu.Unlock()
	if len(runner.specs) != 1 || runner.specs[0].Epoch != 0 {
		t.Fatalf("start specs = %+v", runner.specs)
	}
}

func TestSupervisorHotRestartSuccessAndFailedEpochIsNotReused(t *testing.T) {
	runner := &fakeRunner{}
	probe := &fakeProbe{ready: true, epoch: 0}
	supervisor := supervisorFixture(t, runner, probe)
	if err := supervisor.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	probe.mu.Lock()
	probe.ready, probe.epoch = true, 1
	probe.mu.Unlock()
	if err := supervisor.HotRestart(context.Background()); err != nil {
		t.Fatal(err)
	}
	if status := supervisor.Status(); status.State != "running" || status.Epoch != 1 {
		t.Fatalf("status = %+v", status)
	}

	probe.mu.Lock()
	probe.ready, probe.epoch = false, 1
	probe.mu.Unlock()
	supervisor.config.LiveTimeout = 5 * time.Millisecond
	if err := supervisor.HotRestart(context.Background()); err == nil {
		t.Fatal("want failed epoch 2")
	}
	record, err := supervisor.store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if record.Epoch != 1 || record.NextEpoch != 3 {
		t.Fatalf("record = %+v", record)
	}
	runner.mu.Lock()
	failed := runner.processes[2]
	runner.mu.Unlock()
	if !failed.killed {
		t.Fatal("failed child was not killed")
	}
}

func waitFor(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("condition not met")
}

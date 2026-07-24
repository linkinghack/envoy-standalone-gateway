package conf

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/compile"
	"github.com/linkinghack/envoy-standalone-gateway/internal/deliver"
	"github.com/linkinghack/envoy-standalone-gateway/internal/ir"
	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
	"github.com/linkinghack/envoy-standalone-gateway/internal/state"
	"github.com/linkinghack/envoy-standalone-gateway/internal/store"
)

// Publisher coordinates the minimum publish path across M-CONF, M-COMPILE,
// M-STORE and M-DELIVER.
type Publisher struct {
	DataDir        string
	Store          *store.Store
	Deliver        deliver.Deliverer
	Mode           compile.Mode
	ConfirmTimeout time.Duration
	Metrics        PublishMetrics
	mu             sync.Mutex
	state          *state.Service
	stateCancel    func()
}

// PublishMetrics receives terminal publish outcomes without configuration,
// identity, resource names or error details.
type PublishMetrics interface {
	ObservePublishRun(mode, state string)
	ObservePublishConfirm(mode string, duration time.Duration)
}

// AttachState wires M-STATE confirmation events into the publish state machine.
// The returned function stops the subscription goroutine.
func (p *Publisher) AttachState(service *state.Service) func() {
	if p == nil || service == nil || p.Deliver == nil {
		return func() {}
	}
	p.mu.Lock()
	if p.stateCancel != nil {
		cancel := p.stateCancel
		p.mu.Unlock()
		return cancel
	}
	events := make(chan state.VersionConfirmEvent, 8)
	cancelSub := service.SubscribeConfirm(events)
	deliveryEvents, cancelDelivery := p.Deliver.Events()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	var stopOnce sync.Once
	p.state = service
	p.stateCancel = func() {
		stopOnce.Do(func() {
			cancel()
			cancelSub()
			cancelDelivery()
			<-done
		})
	}
	p.mu.Unlock()
	go func() {
		defer close(done)
		for {
			select {
			case <-ctx.Done():
				return
			case event := <-events:
				_ = p.handleConfirmEvent(context.Background(), event)
			case event, ok := <-deliveryEvents:
				if !ok {
					deliveryEvents = nil
					continue
				}
				if event.Kind == deliver.EventConfirmed {
					service.ConfirmVersion(event.Version)
				}
			}
		}
	}()
	return p.stateCancel
}

func (p *Publisher) handleConfirmEvent(ctx context.Context, event state.VersionConfirmEvent) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	runs, err := p.Store.ActivePublishRuns(ctx)
	if err != nil || len(runs) == 0 {
		return err
	}
	for _, run := range runs {
		v, getErr := p.Store.GetVersion(ctx, run.VersionSeq)
		if getErr != nil || v.IRVersion != event.Expected {
			continue
		}
		if event.Status == "CONFIRMED" {
			return p.confirmLocked(ctx, run, v, event.Observed)
		}
		if err := p.Store.TransitionPublish(ctx, run.ID, v.Seq, "TIMEOUT", "timeout", false); err != nil {
			return err
		}
		p.observePublishRun("TIMEOUT")
		return nil
	}
	return nil
}

// PublishResult describes a successfully accepted or failed publish attempt.
type PublishResult struct {
	Seq       int64
	RunID     int64
	IRVersion string
	State     string
	IR        *ir.IR
}

var (
	// ErrPublishActive indicates another non-terminal publish is in progress.
	ErrPublishActive = errors.New("conf: another publish is already active")
	// ErrDraftChanged indicates an optimistic-concurrency base hash mismatch.
	ErrDraftChanged = errors.New("conf: draft changed since it was read")
	// ErrPreviewChanged indicates the effective version changed after preview.
	ErrPreviewChanged = errors.New("conf: effective version changed since preview")
	// ErrPublishNotTimedOut indicates recheck was requested for a run that is
	// not in the retryable TIMEOUT state.
	ErrPublishNotTimedOut = errors.New("conf: publish run is not timed out")
)

// Publish is the convenience form without an optimistic-concurrency token.
func (p *Publisher) Publish(ctx context.Context, author, message string) (PublishResult, error) {
	res, err := p.PublishWithBase(ctx, author, message, "")
	if err != nil || res.RunID == 0 {
		return res, err
	}
	if err := p.Confirm(ctx, res.RunID, res.IRVersion); err != nil {
		return res, err
	}
	res.State = "effective"
	return res, nil
}

// PublishWithBase validates the current filesystem draft, snapshots it, and
// applies the compiled IR while durably advancing the publish-run state machine.
// A successful delivery is CONFIRMING; M-STATE (or Confirm) moves it to EFFECTIVE.
func (p *Publisher) PublishWithBase(ctx context.Context, author, message, baseHash string) (PublishResult, error) {
	if p == nil || p.Store == nil || p.Deliver == nil {
		return PublishResult{}, errors.New("publisher requires store and deliverer")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.publishWithBaseLocked(ctx, author, message, baseHash, 0, -1)
}

// PublishWithPreview additionally verifies the effective version observed by
// preview while holding the same lock used by confirmation.
func (p *Publisher) PublishWithPreview(ctx context.Context, author, message, baseHash string, effectiveSeq int64) (PublishResult, error) {
	if p == nil || p.Store == nil || p.Deliver == nil {
		return PublishResult{}, errors.New("publisher requires store and deliverer")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.publishWithBaseLocked(ctx, author, message, baseHash, 0, effectiveSeq)
}

func (p *Publisher) publishWithBaseLocked(ctx context.Context, author, message, baseHash string, rollbackOf, expectedEffectiveSeq int64) (PublishResult, error) {
	draft, loadErrs, err := LoadDraft(p.DataDir)
	if err != nil {
		return PublishResult{}, err
	}
	if baseHash != "" && baseHash != draft.Hash {
		return PublishResult{}, fmt.Errorf("%w: want %s, current %s", ErrDraftChanged, baseHash, draft.Hash)
	}
	if expectedEffectiveSeq >= 0 {
		currentEffectiveSeq := int64(0)
		if effective, latestErr := p.Store.LatestVersion(ctx, "effective"); latestErr == nil {
			currentEffectiveSeq = effective.Seq
		} else if !errors.Is(latestErr, sql.ErrNoRows) {
			return PublishResult{}, fmt.Errorf("read effective version: %w", latestErr)
		}
		if currentEffectiveSeq != expectedEffectiveSeq {
			return PublishResult{}, fmt.Errorf("%w: previewed %d, current %d", ErrPreviewChanged, expectedEffectiveSeq, currentEffectiveSeq)
		}
	}
	run := store.PublishRun{
		TriggerBy: author, BaseHash: draft.Hash, State: "VALIDATING",
		CreatedAt: time.Now().UTC(),
	}
	run.ID, err = p.Store.CreatePublishRun(ctx, run)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") || strings.Contains(strings.ToLower(err.Error()), "constraint") {
			return PublishResult{}, ErrPublishActive
		}
		return PublishResult{}, fmt.Errorf("create publish run: %w", err)
	}
	failRun := func(state string, cause error) error {
		run.State = state
		if run.ErrorsJSON == "" || run.ErrorsJSON == "[]" {
			run.ErrorsJSON = marshalErrors([]string{cause.Error()})
		}
		run.UpdatedAt = time.Now().UTC()
		if updateErr := p.Store.UpdatePublishRun(ctx, run); updateErr == nil {
			p.observePublishRun(state)
		}
		return cause
	}
	if len(loadErrs) != 0 {
		return PublishResult{}, failRun("VALIDATE_FAILED", fmt.Errorf("draft validation failed: %d error(s)", len(loadErrs)))
	}
	var out *ir.IR
	var compileErrs []compile.CompileError
	if draft.Mode == ModeNative {
		out, err = LoadNative(filepath.Join(p.DataDir, "native.yaml"))
		if err != nil {
			return PublishResult{}, failRun("VALIDATE_FAILED", err)
		}
	} else {
		if draft.Config == nil {
			return PublishResult{}, failRun("VALIDATE_FAILED", errors.New("abstract draft has no config set"))
		}
		out, compileErrs = compile.Compile(draft.Config, compile.Options{
			Mode: p.Mode, ManagedCertificateDir: filepath.Join(p.DataDir, "certs"),
		})
	}
	if len(compileErrs) != 0 {
		run.ErrorsJSON = marshalCompileErrors(compileErrs)
	}
	for _, e := range compileErrs {
		if e.Severity == compile.SeverityError {
			return PublishResult{}, failRun("VALIDATE_FAILED", fmt.Errorf("compile failed: %s", e.Message))
		}
	}
	if out == nil {
		return PublishResult{}, failRun("VALIDATE_FAILED", errors.New("compile returned no IR"))
	}
	run.State = "VALIDATED"
	run.UpdatedAt = time.Now().UTC()
	if err := p.Store.UpdatePublishRun(ctx, run); err != nil {
		return PublishResult{}, err
	}
	parentSeq := int64(0)
	if latest, latestErr := p.Store.LatestVersion(ctx, ""); latestErr == nil {
		parentSeq = latest.Seq
	} else if !errors.Is(latestErr, sql.ErrNoRows) {
		return PublishResult{}, failRun("PUBLISH_FAILED", fmt.Errorf("read parent version: %w", latestErr))
	}
	seq, err := p.Store.NextVersionSeq(ctx)
	if err != nil {
		return PublishResult{}, failRun("PUBLISH_FAILED", fmt.Errorf("reserve version: %w", err))
	}
	run.VersionSeq, run.State = seq, "PUBLISHING"
	run.UpdatedAt = time.Now().UTC()
	if err := p.Store.UpdatePublishRun(ctx, run); err != nil {
		return PublishResult{}, err
	}
	now := time.Now().UTC()
	meta := SnapshotMeta{
		Seq: seq, CreatedAt: now.Format(time.RFC3339Nano), Author: author,
		Message: message, Mode: string(p.Mode), IRVersion: out.Version,
		ParentSeq: parentSeq, RollbackOf: rollbackOf,
		State: "publishing", Stats: map[string]int{
			"listeners": len(out.Listeners), "clusters": len(out.Clusters),
			"routes": len(out.Routes), "endpoints": len(out.Endpoints),
			"secrets": len(out.Secrets),
		},
	}
	snapshotDir, err := snapshotWithHash(p.DataDir, seq, meta, draft.Hash)
	if err != nil {
		return PublishResult{}, failRun("PUBLISH_FAILED", err)
	}
	immutable, immutableErr := compileSnapshotSource(snapshotDir, p.DataDir, draft.Mode, p.Mode)
	if immutableErr != nil {
		_ = os.RemoveAll(snapshotDir)
		return PublishResult{}, failRun("PUBLISH_FAILED", immutableErr)
	}
	if immutable.Version != out.Version {
		_ = os.RemoveAll(snapshotDir)
		return PublishResult{}, failRun("PUBLISH_FAILED", fmt.Errorf("%w: compiled %s, snapshot %s", ErrDraftChanged, out.Version, immutable.Version))
	}
	if parentSeq > 0 {
		if diff, diffErr := DiffSnapshots(p.DataDir, parentSeq, seq); diffErr == nil {
			if payload, marshalErr := json.Marshal(diff); marshalErr == nil {
				run.DiffJSON = string(payload)
				run.UpdatedAt = time.Now().UTC()
				if err := p.Store.UpdatePublishRun(ctx, run); err != nil {
					return PublishResult{}, failRun("PUBLISH_FAILED", err)
				}
			}
		}
	}
	stats, _ := json.Marshal(meta.Stats)
	v := store.Version{
		Seq: seq, CreatedAt: now, Author: author, Message: message,
		Mode: string(p.Mode), IRVersion: out.Version, State: "publishing",
		ParentSeq: parentSeq, RollbackOf: rollbackOf, StatsJSON: string(stats),
	}
	if err := p.Store.InsertVersion(ctx, v); err != nil {
		return PublishResult{}, failRun("PUBLISH_FAILED", fmt.Errorf("record version: %w", err))
	}
	if err := p.Deliver.Apply(ctx, out); err != nil {
		v.State = "failed"
		_ = p.Store.InsertVersion(ctx, v)
		_ = failRun("PUBLISH_FAILED", err)
		return PublishResult{Seq: seq, RunID: run.ID, IRVersion: out.Version, State: "failed", IR: out}, err
	}
	v.State = "confirming"
	if err := p.Store.InsertVersion(ctx, v); err != nil {
		return PublishResult{}, failRun("PUBLISH_FAILED", fmt.Errorf("record confirming version: %w", err))
	}
	run.State = "CONFIRMING"
	run.UpdatedAt = time.Now().UTC()
	if err := p.Store.UpdatePublishRun(ctx, run); err != nil {
		return PublishResult{}, err
	}
	if p.state != nil {
		timeout := p.ConfirmTimeout
		if timeout <= 0 {
			timeout = 30 * time.Second
		}
		p.state.ExpectVersion(out.Version, timeout)
		if p.Mode == compile.ModeXDS {
			status := p.Deliver.Status()
			if status.Version == out.Version && status.Phase == deliver.PhaseConfirmed {
				p.state.ConfirmVersion(out.Version)
			}
		}
	}
	return PublishResult{Seq: seq, RunID: run.ID, IRVersion: out.Version, State: "confirming", IR: out}, nil
}

// Confirm marks a delivered run effective after M-STATE observes its IR version.
func (p *Publisher) Confirm(ctx context.Context, runID int64, observedIRVersion string) error {
	if p == nil || p.Store == nil {
		return errors.New("publisher requires store")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	run, err := p.Store.GetPublishRun(ctx, runID)
	if err != nil {
		return err
	}
	if run.State != "CONFIRMING" {
		return fmt.Errorf("publish run %d is %s, want CONFIRMING", runID, run.State)
	}
	v, err := p.Store.GetVersion(ctx, run.VersionSeq)
	if err != nil {
		return err
	}
	if observedIRVersion != v.IRVersion {
		return fmt.Errorf("confirm version mismatch: observed %s, want %s", observedIRVersion, v.IRVersion)
	}
	return p.confirmLocked(ctx, run, v, observedIRVersion)
}

func (p *Publisher) confirmLocked(ctx context.Context, run store.PublishRun, v store.Version, observedIRVersion string) error {
	if observedIRVersion != v.IRVersion {
		return fmt.Errorf("confirm version mismatch: observed %s, want %s", observedIRVersion, v.IRVersion)
	}
	if err := p.Store.TransitionPublish(ctx, run.ID, v.Seq, "EFFECTIVE", "effective", true); err != nil {
		return err
	}
	p.observePublishRun("EFFECTIVE")
	if p.Metrics != nil {
		p.Metrics.ObservePublishConfirm(string(p.Mode), time.Since(run.CreatedAt))
	}
	return nil
}

func (p *Publisher) observePublishRun(state string) {
	if p.Metrics != nil {
		p.Metrics.ObservePublishRun(string(p.Mode), state)
	}
}

// Recheck moves a timed-out publish back to confirmation and asks M-STATE to
// observe the same immutable IR version again. It never applies the config a
// second time and cannot manufacture a positive confirmation.
func (p *Publisher) Recheck(ctx context.Context, runID int64) error {
	if p == nil || p.Store == nil {
		return errors.New("publisher recheck requires store and state service")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.state == nil {
		return errors.New("publisher recheck requires store and state service")
	}
	run, err := p.Store.GetPublishRun(ctx, runID)
	if err != nil {
		return err
	}
	if run.State != "TIMEOUT" {
		return fmt.Errorf("%w: run %d is %s", ErrPublishNotTimedOut, runID, run.State)
	}
	v, err := p.Store.GetVersion(ctx, run.VersionSeq)
	if err != nil {
		return err
	}
	if err := p.Store.TransitionPublish(ctx, run.ID, v.Seq, "CONFIRMING", "confirming", false); err != nil {
		return err
	}
	timeout := p.ConfirmTimeout
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	p.state.ExpectVersion(v.IRVersion, timeout)
	if p.Mode == compile.ModeXDS {
		status := p.Deliver.Status()
		if status.Version == v.IRVersion && status.Phase == deliver.PhaseConfirmed {
			p.state.ConfirmVersion(v.IRVersion)
		}
	}
	return nil
}

func marshalErrors(values []string) string {
	b, _ := json.Marshal(values)
	return string(b)
}

func compileSnapshotSource(snapshotDir, materialDataDir, mode string, compileMode compile.Mode) (*ir.IR, error) {
	sourceDir := filepath.Join(snapshotDir, "config")
	if mode == ModeNative {
		return LoadNative(filepath.Join(sourceDir, "native.yaml"))
	}
	config, loadErrs := protocol.LoadDir(filepath.Join(sourceDir, "config.d"))
	if len(loadErrs) != 0 {
		return nil, fmt.Errorf("snapshot draft validation failed: %s", loadErrs[0].Message)
	}
	output, compileErrs := compile.Compile(config, compile.Options{
		Mode: compileMode, ManagedCertificateDir: filepath.Join(materialDataDir, "certs"),
	})
	for _, compileErr := range compileErrs {
		if compileErr.Severity == compile.SeverityError {
			return nil, fmt.Errorf("snapshot compile failed: %s", compileErr.Message)
		}
	}
	if output == nil {
		return nil, errors.New("snapshot compile returned no IR")
	}
	return output, nil
}

func marshalCompileErrors(values []compile.CompileError) string {
	b, _ := json.Marshal(values)
	return string(b)
}

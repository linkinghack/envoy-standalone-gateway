//go:build linux

package proc

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

func processIdentity(pid int, binaryPath string) (alive bool, sameBinary bool, err error) {
	if pid <= 0 {
		return false, false, nil
	}
	if signalErr := syscall.Kill(pid, 0); signalErr != nil {
		if errors.Is(signalErr, syscall.ESRCH) {
			return false, false, nil
		}
		if !errors.Is(signalErr, syscall.EPERM) {
			return false, false, signalErr
		}
	}
	actual, err := filepath.EvalSymlinks(fmt.Sprintf("/proc/%d/exe", pid))
	if err != nil {
		return true, false, err
	}
	expected, err := filepath.EvalSymlinks(binaryPath)
	if err != nil {
		return true, false, err
	}
	actualInfo, err := os.Stat(actual)
	if err != nil {
		return true, false, err
	}
	expectedInfo, err := os.Stat(expected)
	if err != nil {
		return true, false, err
	}
	return true, os.SameFile(actualInfo, expectedInfo), nil
}

func stopVerifiedPID(ctx context.Context, pid int, timeout time.Duration) error {
	if err := syscall.Kill(pid, syscall.SIGTERM); err != nil && !errors.Is(err, syscall.ESRCH) {
		return err
	}
	deadline := time.NewTimer(timeout)
	defer deadline.Stop()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		alive, _, err := processIdentity(pid, fmt.Sprintf("/proc/%d/exe", pid))
		if err == nil && !alive {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-deadline.C:
			return syscall.Kill(pid, syscall.SIGKILL)
		case <-ticker.C:
		}
	}
}

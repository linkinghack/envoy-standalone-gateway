//go:build !linux

package proc

import (
	"context"
	"fmt"
	"runtime"
	"time"
)

func processIdentity(pid int, _ string) (alive bool, sameBinary bool, err error) {
	if pid <= 0 {
		return false, false, nil
	}
	return false, false, fmt.Errorf("proc: process identity verification is unsupported on %s: Linux /proc is required", runtime.GOOS)
}

func stopVerifiedPID(context.Context, int, time.Duration) error {
	return fmt.Errorf("proc: stopping a verified PID is unsupported on %s: Linux /proc is required", runtime.GOOS)
}

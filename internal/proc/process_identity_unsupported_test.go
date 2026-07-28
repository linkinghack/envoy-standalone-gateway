//go:build !linux

package proc

import (
	"os"
	"runtime"
	"strings"
	"testing"
)

func TestProcessIdentityReportsUnsupportedPlatform(t *testing.T) {
	alive, sameBinary, err := processIdentity(os.Getpid(), "/unused")
	if err == nil || !strings.Contains(err.Error(), runtime.GOOS) {
		t.Fatalf("error = %v", err)
	}
	if alive || sameBinary {
		t.Fatalf("unsupported process identity = alive:%t sameBinary:%t", alive, sameBinary)
	}
}

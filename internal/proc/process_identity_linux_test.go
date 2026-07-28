//go:build linux

package proc

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestProcessIdentityLinux(t *testing.T) {
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}

	alive, sameBinary, err := processIdentity(os.Getpid(), binary)
	if err != nil {
		t.Fatal(err)
	}
	if !alive || !sameBinary {
		t.Fatalf("current process identity = alive:%t sameBinary:%t", alive, sameBinary)
	}

	otherBinary := filepath.Join(t.TempDir(), "other")
	if err := os.WriteFile(otherBinary, []byte("not this test binary"), 0o600); err != nil {
		t.Fatal(err)
	}
	alive, sameBinary, err = processIdentity(os.Getpid(), otherBinary)
	if err != nil {
		t.Fatal(err)
	}
	if !alive || sameBinary {
		t.Fatalf("mismatched process identity = alive:%t sameBinary:%t", alive, sameBinary)
	}

	command := exec.Command("true")
	if err := command.Run(); err != nil {
		t.Fatal(err)
	}
	alive, sameBinary, err = processIdentity(command.Process.Pid, binary)
	if err != nil {
		t.Fatal(err)
	}
	if alive || sameBinary {
		t.Fatalf("exited process identity = alive:%t sameBinary:%t", alive, sameBinary)
	}
}

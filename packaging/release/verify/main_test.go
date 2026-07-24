package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadChecksumsRejectsUnsafeAndDuplicatePaths(t *testing.T) {
	digest := strings.Repeat("a", 64)
	for _, content := range []string{
		digest + "  ../payload\n",
		digest + "  payload\n" + digest + "  payload\n",
		"invalid  payload\n",
	} {
		path := filepath.Join(t.TempDir(), "SHA256SUMS")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := readChecksums(path); err == nil {
			t.Fatalf("unsafe checksum content accepted: %q", content)
		}
	}
}

func TestSafeRelativePath(t *testing.T) {
	for _, path := range []string{"payload", "metadata/release.json"} {
		if !safeRelativePath(path) {
			t.Fatalf("safe path rejected: %q", path)
		}
	}
	for _, path := range []string{"", ".", "..", "../payload", "a/../../payload", "/payload", `a\payload`} {
		if safeRelativePath(path) {
			t.Fatalf("unsafe path accepted: %q", path)
		}
	}
}

func TestReadELFMachine(t *testing.T) {
	for _, test := range []struct {
		arch    string
		machine uint16
	}{
		{arch: "amd64", machine: 62},
		{arch: "arm64", machine: 183},
	} {
		header := make([]byte, 20)
		copy(header, "\x7fELF")
		header[4], header[5] = 2, 1
		header[18], header[19] = byte(test.machine), byte(test.machine>>8)
		machine, err := readELFMachine(bytes.NewReader(header))
		if err != nil || machine != test.machine || machine != expectedELFMachine(test.arch) {
			t.Fatalf("%s: machine=%d err=%v", test.arch, machine, err)
		}
	}
	if _, err := readELFMachine(bytes.NewReader(make([]byte, 20))); err == nil {
		t.Fatal("non-ELF input accepted")
	}
}

func TestDescriptorContentValidatesDigestAndSize(t *testing.T) {
	content := []byte(`{"schemaVersion":2}`)
	digest, _, err := digestBytes(content)
	if err != nil {
		t.Fatal(err)
	}
	archive := &ociArchive{Blobs: map[string]ociBlob{digest: {Size: int64(len(content)), Content: content}}}
	if _, err := descriptorContent(archive, descriptor{Digest: "sha256:" + digest, Size: int64(len(content))}); err != nil {
		t.Fatalf("valid descriptor rejected: %v", err)
	}
	if _, err := descriptorContent(archive, descriptor{Digest: "sha256:" + digest, Size: int64(len(content) + 1)}); err == nil {
		t.Fatal("size mismatch accepted")
	}
}

func digestBytes(content []byte) (string, int64, error) {
	path := filepath.Join(os.TempDir(), "esgw-release-verify-test")
	if err := os.WriteFile(path, content, 0o600); err != nil {
		return "", 0, err
	}
	defer func() { _ = os.Remove(path) }()
	return digestFile(path)
}

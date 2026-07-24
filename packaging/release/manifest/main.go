package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type artifact struct {
	Path   string `json:"path"`
	Type   string `json:"type"`
	OS     string `json:"os,omitempty"`
	Arch   string `json:"arch,omitempty"`
	Image  string `json:"image,omitempty"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type manifest struct {
	SchemaVersion   int        `json:"schemaVersion"`
	Product         string     `json:"product"`
	Version         string     `json:"version"`
	Revision        string     `json:"revision"`
	Dirty           bool       `json:"dirty"`
	SourceURL       string     `json:"sourceUrl"`
	SourceDateEpoch int64      `json:"sourceDateEpoch"`
	Created         string     `json:"created"`
	Toolchain       toolchain  `json:"toolchain"`
	Support         support    `json:"support"`
	Artifacts       []artifact `json:"artifacts"`
}

type toolchain struct {
	Go   string `json:"go"`
	Node string `json:"node"`
}

type support struct {
	Platforms  []string `json:"platforms"`
	Images     []string `json:"images"`
	Envoy      []string `json:"envoy"`
	Kubernetes []string `json:"kubernetes"`
}

func main() {
	dir := flag.String("dir", "", "release payload directory")
	version := flag.String("version", "", "product version")
	revision := flag.String("revision", "", "source revision")
	dirty := flag.Bool("dirty", false, "source tree contained uncommitted changes")
	sourceURL := flag.String("source-url", "", "source repository URL")
	sourceDateEpoch := flag.Int64("source-date-epoch", 0, "reproducible source timestamp")
	goVersion := flag.String("go-version", "", "Go toolchain version")
	nodeVersion := flag.String("node-version", "", "Node.js toolchain version")
	envoy := flag.String("envoy", "", "comma-separated supported Envoy versions")
	kubernetes := flag.String("kubernetes", "", "comma-separated supported Kubernetes versions")
	flag.Parse()
	if *dir == "" || *version == "" || *revision == "" || *sourceURL == "" || *sourceDateEpoch <= 0 || *goVersion == "" || *nodeVersion == "" {
		fatalf("all manifest metadata flags are required")
	}

	artifacts, err := scanArtifacts(*dir)
	if err != nil {
		fatalf("scan artifacts: %v", err)
	}
	created := time.Unix(*sourceDateEpoch, 0).UTC().Format(time.RFC3339)
	value := manifest{
		SchemaVersion:   1,
		Product:         "envoy-standalone-gateway",
		Version:         *version,
		Revision:        *revision,
		Dirty:           *dirty,
		SourceURL:       *sourceURL,
		SourceDateEpoch: *sourceDateEpoch,
		Created:         created,
		Toolchain:       toolchain{Go: *goVersion, Node: *nodeVersion},
		Support: support{
			Platforms:  []string{"linux/amd64", "linux/arm64", "darwin/amd64", "darwin/arm64"},
			Images:     []string{"esgw", "esgw-all-in-one"},
			Envoy:      splitList(*envoy),
			Kubernetes: splitList(*kubernetes),
		},
		Artifacts: artifacts,
	}
	encoded, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		fatalf("encode manifest: %v", err)
	}
	encoded = append(encoded, '\n')
	if err := os.WriteFile(filepath.Join(*dir, "release-manifest.json"), encoded, 0o644); err != nil {
		fatalf("write manifest: %v", err)
	}
}

func scanArtifacts(dir string) ([]artifact, error) {
	var result []artifact
	err := filepath.WalkDir(dir, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		relative = filepath.ToSlash(relative)
		if relative == "release-manifest.json" || relative == "SHA256SUMS" {
			return fmt.Errorf("reserved output already exists: %s", relative)
		}
		kind, osName, arch, image, err := classify(relative)
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		digest, err := digestFile(path)
		if err != nil {
			return err
		}
		result = append(result, artifact{Path: relative, Type: kind, OS: osName, Arch: arch, Image: image, Size: info.Size(), SHA256: digest})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Path < result[j].Path })
	if len(result) != 9 {
		return nil, fmt.Errorf("want 9 payload artifacts, got %d", len(result))
	}
	return result, nil
}

func classify(path string) (kind, osName, arch, image string, err error) {
	switch {
	case path == "LICENSE":
		return "license", "", "", "", nil
	case path == "THIRD_PARTY_LICENSES.csv":
		return "third-party-licenses", "", "", "", nil
	case strings.HasSuffix(path, ".spdx.json") && !strings.Contains(path, "/"):
		return "spdx-sbom", "", "", "", nil
	case strings.HasSuffix(path, ".tar.gz") && !strings.Contains(path, "/"):
		parsedArch, ok := suffixArch(strings.TrimSuffix(path, ".tar.gz"))
		if !ok {
			return "", "", "", "", fmt.Errorf("cannot determine archive architecture: %s", path)
		}
		return "binary-archive", "linux", parsedArch, "", nil
	case strings.HasSuffix(path, ".oci.tar") && !strings.Contains(path, "/"):
		base := strings.TrimSuffix(path, ".oci.tar")
		parsedArch, ok := suffixArch(base)
		if !ok {
			return "", "", "", "", fmt.Errorf("cannot determine OCI architecture: %s", path)
		}
		if strings.HasPrefix(base, "esgw-all-in-one-") {
			return "oci-image", "linux", parsedArch, "esgw-all-in-one", nil
		}
		if strings.HasPrefix(base, "esgw-") {
			return "oci-image", "linux", parsedArch, "esgw", nil
		}
		return "", "", "", "", fmt.Errorf("unknown OCI image: %s", path)
	default:
		return "", "", "", "", fmt.Errorf("unknown release payload: %s", path)
	}
}

func suffixArch(base string) (string, bool) {
	for _, arch := range []string{"amd64", "arm64"} {
		if strings.HasSuffix(base, "-linux-"+arch) {
			return arch, true
		}
	}
	return "", false
}

func digestFile(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = file.Close() }()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func splitList(value string) []string {
	var result []string
	for _, item := range strings.Split(value, ",") {
		item = strings.TrimSpace(item)
		if item != "" {
			result = append(result, item)
		}
	}
	return result
}

func fatalf(format string, args ...any) {
	fmt.Fprintln(os.Stderr, "error:", fmt.Sprintf(format, args...))
	os.Exit(1)
}

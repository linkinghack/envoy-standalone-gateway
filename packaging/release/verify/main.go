package main

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const maxOCIMetadataSize = 8 << 20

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

type artifact struct {
	Path   string `json:"path"`
	Type   string `json:"type"`
	OS     string `json:"os,omitempty"`
	Arch   string `json:"arch,omitempty"`
	Image  string `json:"image,omitempty"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type descriptor struct {
	MediaType   string            `json:"mediaType"`
	Digest      string            `json:"digest"`
	Size        int64             `json:"size"`
	Platform    *platform         `json:"platform,omitempty"`
	Annotations map[string]string `json:"annotations,omitempty"`
}

type platform struct {
	Architecture string `json:"architecture"`
	OS           string `json:"os"`
}

type imageIndex struct {
	SchemaVersion int          `json:"schemaVersion"`
	Manifests     []descriptor `json:"manifests"`
}

type imageManifest struct {
	SchemaVersion int          `json:"schemaVersion"`
	Config        descriptor   `json:"config"`
	Layers        []descriptor `json:"layers"`
}

type imageConfig struct {
	Architecture string `json:"architecture"`
	OS           string `json:"os"`
	Config       struct {
		User        string            `json:"User"`
		Entrypoint  []string          `json:"Entrypoint"`
		Cmd         []string          `json:"Cmd"`
		Labels      map[string]string `json:"Labels"`
		Healthcheck *struct {
			Test []string `json:"Test"`
		} `json:"Healthcheck"`
	} `json:"config"`
}

type ociBlob struct {
	Size    int64
	Content []byte
}

type ociArchive struct {
	Files map[string][]byte
	Blobs map[string]ociBlob
}

type fileMetadata struct {
	Mode     int64
	UID      int
	GID      int
	Typeflag byte
	Machine  uint16
}

func main() {
	dir := flag.String("dir", ".", "release directory")
	requireClean := flag.Bool("require-clean", false, "reject artifacts built from a dirty tree")
	flag.Parse()
	if err := verify(*dir, *requireClean); err != nil {
		fmt.Fprintln(os.Stderr, "release verification failed:", err)
		os.Exit(1)
	}
	fmt.Println("release verification: checksums, manifest, binary archives and four OCI images ok")
}

func verify(dir string, requireClean bool) error {
	value, err := readManifest(filepath.Join(dir, "release-manifest.json"))
	if err != nil {
		return err
	}
	if value.SchemaVersion != 1 || value.Product != "envoy-standalone-gateway" || value.Version == "" || value.Revision == "" || value.SourceURL == "" || value.SourceDateEpoch <= 0 || value.Created == "" || value.Toolchain.Go == "" || value.Toolchain.Node == "" {
		return errors.New("manifest identity metadata is incomplete or unsupported")
	}
	if !sameStrings(value.Support.Platforms, []string{"darwin/amd64", "darwin/arm64", "linux/amd64", "linux/arm64"}) || !sameStrings(value.Support.Images, []string{"esgw", "esgw-all-in-one"}) || len(value.Support.Envoy) == 0 || len(value.Support.Kubernetes) == 0 {
		return errors.New("manifest support matrix is incomplete")
	}
	if requireClean && value.Dirty {
		return errors.New("manifest records a dirty source tree")
	}
	checksums, err := readChecksums(filepath.Join(dir, "SHA256SUMS"))
	if err != nil {
		return err
	}
	files, err := releaseFiles(dir)
	if err != nil {
		return err
	}
	for _, path := range files {
		if path == "SHA256SUMS" {
			continue
		}
		expected, found := checksums[path]
		if !found {
			return fmt.Errorf("SHA256SUMS does not cover %s", path)
		}
		actual, _, err := digestFile(filepath.Join(dir, filepath.FromSlash(path)))
		if err != nil {
			return err
		}
		if actual != expected {
			return fmt.Errorf("SHA256 mismatch for %s", path)
		}
	}
	if len(checksums) != len(files)-1 {
		return fmt.Errorf("SHA256SUMS contains %d entries, want %d", len(checksums), len(files)-1)
	}

	manifestPaths := map[string]bool{}
	counts := map[string]int{}
	for _, item := range value.Artifacts {
		if !safeRelativePath(item.Path) || item.Path == "SHA256SUMS" || item.Path == "release-manifest.json" || manifestPaths[item.Path] {
			return fmt.Errorf("invalid or duplicate manifest artifact %q", item.Path)
		}
		manifestPaths[item.Path] = true
		counts[item.Type]++
		actualDigest, actualSize, err := digestFile(filepath.Join(dir, filepath.FromSlash(item.Path)))
		if err != nil {
			return err
		}
		if item.SHA256 != actualDigest || item.Size != actualSize {
			return fmt.Errorf("manifest metadata mismatch for %s", item.Path)
		}
		switch item.Type {
		case "binary-archive":
			if err := verifyBinaryArchive(filepath.Join(dir, item.Path), value.Version, item.Arch); err != nil {
				return fmt.Errorf("%s: %w", item.Path, err)
			}
		case "oci-image":
			if err := verifyOCI(filepath.Join(dir, item.Path), value, item); err != nil {
				return fmt.Errorf("%s: %w", item.Path, err)
			}
		case "license", "third-party-licenses", "spdx-sbom":
		default:
			return fmt.Errorf("unknown artifact type %q", item.Type)
		}
	}
	if counts["binary-archive"] != 2 || counts["oci-image"] != 4 || len(value.Artifacts) != 9 {
		return fmt.Errorf("artifact matrix incomplete: %v", counts)
	}
	for _, path := range files {
		if path == "SHA256SUMS" || path == "release-manifest.json" {
			continue
		}
		if !manifestPaths[path] {
			return fmt.Errorf("release payload %s is absent from manifest", path)
		}
	}
	return nil
}

func readManifest(path string) (*manifest, error) {
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var value manifest
	decoder := json.NewDecoder(strings.NewReader(string(content)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return nil, fmt.Errorf("decode release manifest: %w", err)
	}
	if decoder.Decode(&struct{}{}) != io.EOF {
		return nil, errors.New("release manifest contains trailing JSON")
	}
	return &value, nil
}

func readChecksums(path string) (map[string]string, error) {
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	result := map[string]string{}
	for lineNumber, line := range strings.Split(strings.TrimSpace(string(content)), "\n") {
		parts := strings.SplitN(line, "  ", 2)
		if len(parts) != 2 || len(parts[0]) != sha256.Size*2 || !safeRelativePath(parts[1]) {
			return nil, fmt.Errorf("invalid SHA256SUMS line %d", lineNumber+1)
		}
		if _, err := hex.DecodeString(parts[0]); err != nil {
			return nil, fmt.Errorf("invalid digest on SHA256SUMS line %d", lineNumber+1)
		}
		if result[parts[1]] != "" {
			return nil, fmt.Errorf("duplicate SHA256SUMS path %s", parts[1])
		}
		result[parts[1]] = parts[0]
	}
	return result, nil
}

func releaseFiles(dir string) ([]string, error) {
	var result []string
	err := filepath.WalkDir(dir, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 || !entry.Type().IsRegular() {
			return fmt.Errorf("release payload must be a regular file: %s", path)
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		result = append(result, filepath.ToSlash(relative))
		return nil
	})
	sort.Strings(result)
	return result, err
}

func verifyBinaryArchive(path, version, arch string) error {
	if arch != "amd64" && arch != "arm64" {
		return fmt.Errorf("unsupported architecture %q", arch)
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()
	gzipReader, err := gzip.NewReader(file)
	if err != nil {
		return err
	}
	defer func() { _ = gzipReader.Close() }()
	top := fmt.Sprintf("esgw-%s-linux-%s/", version, arch)
	required := map[string]bool{
		top + "bin/esgw":                                         false,
		top + "bin/esgw-release-verify":                          false,
		top + "LICENSE":                                          false,
		top + "THIRD_PARTY_LICENSES.csv":                         false,
		top + "packaging/systemd/esgw.service":                   false,
		top + "packaging/helm/esgw/values.schema.json":           false,
		top + "protocol/schema/v1alpha1.json":                    false,
		top + "protocol/examples/valid/minimal-http/config.yaml": false,
	}
	reader := tar.NewReader(gzipReader)
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		clean := filepath.ToSlash(filepath.Clean(header.Name))
		if strings.HasPrefix(clean, "../") || filepath.IsAbs(clean) || !strings.HasPrefix(clean+"/", top) {
			return fmt.Errorf("unsafe archive path %q", header.Name)
		}
		if clean != strings.TrimSuffix(filepath.ToSlash(header.Name), "/") || header.Typeflag == tar.TypeSymlink || header.Typeflag == tar.TypeLink {
			return fmt.Errorf("non-canonical or linked archive path %q", header.Name)
		}
		if _, found := required[clean]; found {
			required[clean] = true
			if strings.Contains(clean, "/bin/") && header.Mode&0o111 == 0 {
				return fmt.Errorf("binary is not executable: %s", clean)
			}
			if strings.HasSuffix(clean, "/bin/esgw") || strings.HasSuffix(clean, "/bin/esgw-release-verify") {
				machine, err := readELFMachine(reader)
				if err != nil {
					return fmt.Errorf("inspect %s: %w", clean, err)
				}
				if machine != expectedELFMachine(arch) {
					return fmt.Errorf("%s has ELF machine %d, want %s", clean, machine, arch)
				}
			}
		}
	}
	for name, found := range required {
		if !found {
			return fmt.Errorf("required archive member missing: %s", name)
		}
	}
	return nil
}

func verifyOCI(path string, release *manifest, item artifact) error {
	archive, err := readOCIArchive(path)
	if err != nil {
		return err
	}
	layout := archive.Files["oci-layout"]
	if !strings.Contains(string(layout), `"imageLayoutVersion":"1.0.0"`) && !strings.Contains(string(layout), `"imageLayoutVersion": "1.0.0"`) {
		return errors.New("invalid OCI layout version")
	}
	var index imageIndex
	if err := json.Unmarshal(archive.Files["index.json"], &index); err != nil || index.SchemaVersion != 2 || len(index.Manifests) != 1 {
		return fmt.Errorf("invalid OCI index: %w", err)
	}
	if index.Manifests[0].Platform != nil && (index.Manifests[0].Platform.OS != item.OS || index.Manifests[0].Platform.Architecture != item.Arch) {
		return fmt.Errorf("OCI index platform is %s/%s, want %s/%s", index.Manifests[0].Platform.OS, index.Manifests[0].Platform.Architecture, item.OS, item.Arch)
	}
	manifestBytes, err := descriptorContent(archive, index.Manifests[0])
	if err != nil {
		return fmt.Errorf("manifest descriptor: %w", err)
	}
	var imageManifest imageManifest
	if err := json.Unmarshal(manifestBytes, &imageManifest); err != nil || imageManifest.SchemaVersion != 2 || len(imageManifest.Layers) == 0 {
		return fmt.Errorf("invalid image manifest: %w", err)
	}
	configBytes, err := descriptorContent(archive, imageManifest.Config)
	if err != nil {
		return fmt.Errorf("config descriptor: %w", err)
	}
	var config imageConfig
	if err := json.Unmarshal(configBytes, &config); err != nil {
		return err
	}
	if config.OS != item.OS || config.Architecture != item.Arch {
		return fmt.Errorf("platform is %s/%s, want %s/%s", config.OS, config.Architecture, item.OS, item.Arch)
	}
	if config.Config.User != "65532:65532" || len(config.Config.Entrypoint) != 1 || config.Config.Entrypoint[0] != "/usr/local/bin/esgw" {
		return errors.New("non-root user or entrypoint metadata mismatch")
	}
	if config.Config.Healthcheck == nil || !strings.Contains(strings.Join(config.Config.Healthcheck.Test, " "), "esgw healthcheck") {
		return errors.New("readiness healthcheck metadata missing")
	}
	labels := config.Config.Labels
	if labels["org.opencontainers.image.version"] != release.Version || labels["org.opencontainers.image.revision"] != release.Revision || labels["org.opencontainers.image.source"] != release.SourceURL || labels["org.opencontainers.image.licenses"] != "AGPL-3.0-only" {
		return errors.New("OCI identity labels do not match release manifest")
	}
	if item.Image == "esgw-all-in-one" && labels["org.opencontainers.image.base.name"] != "envoyproxy/envoy:v1.39.0" {
		return errors.New("all-in-one Envoy base label mismatch")
	}
	for _, layer := range imageManifest.Layers {
		if err := validateDescriptor(archive, layer); err != nil {
			return fmt.Errorf("layer descriptor: %w", err)
		}
	}
	if err := verifyImageFilesystem(path, imageManifest.Layers, item.Image, item.Arch); err != nil {
		return err
	}
	return nil
}

func verifyImageFilesystem(path string, layers []descriptor, image, arch string) error {
	wanted := map[string]fileMetadata{}
	targets := map[string]bool{
		"usr/local/bin/esgw":    true,
		"etc/esgw/esgw.yaml":    true,
		"var/lib/esgw":          true,
		"var/lib/esgw/config.d": true,
		"var/lib/esgw/envoy":    true,
		"var/lib/esgw/run":      true,
	}
	if image == "esgw-all-in-one" {
		targets["usr/share/esgw"] = true
		targets["usr/share/esgw/examples"] = true
		targets["usr/share/esgw/examples/quickstart-gateway.yaml"] = true
	}
	for _, layer := range layers {
		if err := scanLayer(path, layer, targets, wanted); err != nil {
			return err
		}
	}
	expected := map[string]fileMetadata{
		"usr/local/bin/esgw":    {Mode: 0o755, UID: 65532, GID: 65532, Typeflag: tar.TypeReg, Machine: expectedELFMachine(arch)},
		"etc/esgw/esgw.yaml":    {Mode: 0o440, UID: 65532, GID: 65532, Typeflag: tar.TypeReg},
		"var/lib/esgw":          {Mode: 0o700, UID: 65532, GID: 65532, Typeflag: tar.TypeDir},
		"var/lib/esgw/config.d": {Mode: 0o700, UID: 65532, GID: 65532, Typeflag: tar.TypeDir},
		"var/lib/esgw/envoy":    {Mode: 0o700, UID: 65532, GID: 65532, Typeflag: tar.TypeDir},
		"var/lib/esgw/run":      {Mode: 0o700, UID: 65532, GID: 65532, Typeflag: tar.TypeDir},
	}
	if image == "esgw-all-in-one" {
		expected["usr/share/esgw"] = fileMetadata{Mode: 0o755, UID: 65532, GID: 65532, Typeflag: tar.TypeDir}
		expected["usr/share/esgw/examples"] = fileMetadata{Mode: 0o755, UID: 65532, GID: 65532, Typeflag: tar.TypeDir}
		expected["usr/share/esgw/examples/quickstart-gateway.yaml"] = fileMetadata{Mode: 0o444, UID: 65532, GID: 65532, Typeflag: tar.TypeReg}
	}
	for name, expectation := range expected {
		actual, found := wanted[name]
		if !found {
			return fmt.Errorf("required image path missing: /%s", name)
		}
		if actual != expectation {
			return fmt.Errorf("image metadata mismatch for /%s: got mode=%04o uid=%d gid=%d type=%d", name, actual.Mode, actual.UID, actual.GID, actual.Typeflag)
		}
	}
	return nil
}

func scanLayer(path string, value descriptor, targets map[string]bool, found map[string]fileMetadata) error {
	_, digest, ok := strings.Cut(value.Digest, ":")
	if !ok {
		return fmt.Errorf("invalid layer digest %q", value.Digest)
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()
	outer := tar.NewReader(file)
	for {
		header, err := outer.Next()
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("layer blob %s missing", value.Digest)
		}
		if err != nil {
			return err
		}
		if filepath.ToSlash(filepath.Clean(header.Name)) != "blobs/sha256/"+digest {
			continue
		}
		var layerReader io.Reader = io.LimitReader(outer, header.Size)
		var closeLayer func() error = func() error { return nil }
		switch {
		case strings.Contains(value.MediaType, "gzip"):
			compressed, err := gzip.NewReader(layerReader)
			if err != nil {
				return err
			}
			layerReader = compressed
			closeLayer = compressed.Close
		case strings.Contains(value.MediaType, "tar"):
		default:
			return fmt.Errorf("unsupported layer media type %q", value.MediaType)
		}
		err = scanLayerTar(layerReader, targets, found)
		closeErr := closeLayer()
		if err != nil {
			return err
		}
		return closeErr
	}
}

func scanLayerTar(reader io.Reader, targets map[string]bool, found map[string]fileMetadata) error {
	layer := tar.NewReader(reader)
	for {
		header, err := layer.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		name := strings.TrimPrefix(filepath.ToSlash(filepath.Clean(header.Name)), "./")
		if name == "." || name == ".." || strings.HasPrefix(name, "../") || filepath.IsAbs(name) {
			return fmt.Errorf("unsafe image layer path %q", header.Name)
		}
		base := filepath.Base(name)
		if strings.HasPrefix(base, ".wh.") {
			if base == ".wh..wh..opq" {
				directory := filepath.ToSlash(filepath.Dir(name)) + "/"
				for existing := range found {
					if strings.HasPrefix(existing, directory) {
						delete(found, existing)
					}
				}
				continue
			}
			removed := filepath.ToSlash(filepath.Join(filepath.Dir(name), strings.TrimPrefix(base, ".wh.")))
			delete(found, removed)
			continue
		}
		if targets[name] {
			typeflag := header.Typeflag
			if typeflag == tar.TypeRegA {
				typeflag = tar.TypeReg
			}
			metadata := fileMetadata{Mode: header.Mode & 0o7777, UID: header.Uid, GID: header.Gid, Typeflag: typeflag}
			if name == "usr/local/bin/esgw" {
				machine, err := readELFMachine(layer)
				if err != nil {
					return fmt.Errorf("inspect /%s: %w", name, err)
				}
				metadata.Machine = machine
			}
			found[name] = metadata
		}
	}
}

func readELFMachine(reader io.Reader) (uint16, error) {
	header := make([]byte, 20)
	if _, err := io.ReadFull(reader, header); err != nil {
		return 0, err
	}
	if string(header[:4]) != "\x7fELF" || header[4] != 2 {
		return 0, errors.New("not a 64-bit ELF binary")
	}
	switch header[5] {
	case 1:
		return uint16(header[18]) | uint16(header[19])<<8, nil
	case 2:
		return uint16(header[18])<<8 | uint16(header[19]), nil
	default:
		return 0, fmt.Errorf("unsupported ELF byte order %d", header[5])
	}
}

func expectedELFMachine(arch string) uint16 {
	switch arch {
	case "amd64":
		return 62
	case "arm64":
		return 183
	default:
		return 0
	}
}

func readOCIArchive(path string) (*ociArchive, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	result := &ociArchive{Files: map[string][]byte{}, Blobs: map[string]ociBlob{}}
	seen := map[string]bool{}
	reader := tar.NewReader(file)
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		name := filepath.ToSlash(filepath.Clean(header.Name))
		if name != strings.TrimSuffix(filepath.ToSlash(header.Name), "/") || name == ".." || strings.HasPrefix(name, "../") || filepath.IsAbs(name) {
			return nil, fmt.Errorf("unsafe OCI archive path %q", header.Name)
		}
		if header.Typeflag == tar.TypeSymlink || header.Typeflag == tar.TypeLink {
			return nil, fmt.Errorf("linked OCI archive entry %q", header.Name)
		}
		if name != "oci-layout" && name != "index.json" && !strings.HasPrefix(name, "blobs/sha256/") {
			continue
		}
		if seen[name] {
			return nil, fmt.Errorf("duplicate OCI archive entry %q", name)
		}
		seen[name] = true
		if name == "oci-layout" || name == "index.json" {
			if header.Size > maxOCIMetadataSize {
				return nil, fmt.Errorf("OCI metadata entry too large: %s", name)
			}
			content, err := io.ReadAll(io.LimitReader(reader, maxOCIMetadataSize+1))
			if err != nil {
				return nil, err
			}
			result.Files[name] = content
			continue
		}
		digest := strings.TrimPrefix(name, "blobs/sha256/")
		if len(digest) != sha256.Size*2 {
			return nil, fmt.Errorf("invalid OCI blob path %s", name)
		}
		hash := sha256.New()
		var content []byte
		var target io.Writer = hash
		if header.Size <= maxOCIMetadataSize {
			buffer := &strings.Builder{}
			buffer.Grow(int(header.Size))
			target = io.MultiWriter(hash, buffer)
			if _, err := io.CopyN(target, reader, header.Size); err != nil {
				return nil, err
			}
			content = []byte(buffer.String())
		} else if _, err := io.CopyN(target, reader, header.Size); err != nil {
			return nil, err
		}
		if hex.EncodeToString(hash.Sum(nil)) != digest {
			return nil, fmt.Errorf("OCI blob digest mismatch: %s", name)
		}
		result.Blobs[digest] = ociBlob{Size: header.Size, Content: content}
	}
	if len(result.Files["oci-layout"]) == 0 || len(result.Files["index.json"]) == 0 {
		return nil, errors.New("OCI layout or index missing")
	}
	return result, nil
}

func descriptorContent(archive *ociArchive, value descriptor) ([]byte, error) {
	if err := validateDescriptor(archive, value); err != nil {
		return nil, err
	}
	_, digest, _ := strings.Cut(value.Digest, ":")
	content := archive.Blobs[digest].Content
	if content == nil {
		return nil, fmt.Errorf("blob %s exceeds metadata limit", value.Digest)
	}
	return content, nil
}

func validateDescriptor(archive *ociArchive, value descriptor) error {
	algorithm, digest, found := strings.Cut(value.Digest, ":")
	if !found || algorithm != "sha256" || len(digest) != sha256.Size*2 {
		return fmt.Errorf("unsupported digest %q", value.Digest)
	}
	blob, found := archive.Blobs[digest]
	if !found {
		return fmt.Errorf("blob %s missing", value.Digest)
	}
	if blob.Size != value.Size {
		return fmt.Errorf("blob %s size mismatch", value.Digest)
	}
	return nil
}

func digestFile(path string) (string, int64, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = file.Close() }()
	hash := sha256.New()
	size, err := io.Copy(hash, file)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(hash.Sum(nil)), size, nil
}

func sameStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	leftCopy, rightCopy := append([]string(nil), left...), append([]string(nil), right...)
	sort.Strings(leftCopy)
	sort.Strings(rightCopy)
	for index := range leftCopy {
		if leftCopy[index] != rightCopy[index] {
			return false
		}
	}
	return true
}

func safeRelativePath(path string) bool {
	return path != "" && !strings.Contains(path, "\\") && !filepath.IsAbs(path) && filepath.Clean(path) == path && path != "." && path != ".." && !strings.HasPrefix(path, "../")
}

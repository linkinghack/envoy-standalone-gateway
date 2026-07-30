package conf

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/linkinghack/envoy-standalone-gateway/internal/protocol"
	yamlv3 "gopkg.in/yaml.v3"
)

// MaxObjectBatchMutations bounds one atomic configuration object transaction.
const MaxObjectBatchMutations = 500

// ErrObjectBatchNative reports that object mutations cannot safely edit a native Envoy draft.
var ErrObjectBatchNative = errors.New("conflict: object batch editing is unavailable for a native Envoy draft")

// ObjectMutation describes one upsert or delete in an atomic object batch.
type ObjectMutation struct {
	Op       string
	Kind     protocol.Kind
	Name     string
	Document []byte
}

// AppliedObjectMutation identifies a mutation committed to the draft.
type AppliedObjectMutation struct {
	Op   string        `json:"op"`
	Kind protocol.Kind `json:"kind"`
	Name string        `json:"name"`
}

// ObjectBatchResult reports the new draft version and committed mutations.
type ObjectBatchResult struct {
	DraftResourceVersion string                  `json:"draftResourceVersion"`
	Applied              []AppliedObjectMutation `json:"applied"`
}

type batchSource struct {
	path    string
	content []byte
	docs    []*yamlv3.Node
	changed bool
}

type batchObjectLocation struct {
	sourceIndex int
	docIndex    int
}

// ApplyObjectBatch applies all object mutations to an isolated source set and
// commits it through ReplaceDraft. The live draft is unchanged when any
// mutation or strict source validation fails.
func ApplyObjectBatch(dataDir string, mutations []ObjectMutation, expectedHash string) (ObjectBatchResult, error) {
	if expectedHash == "" {
		return ObjectBatchResult{}, errors.New("expected resource version is required")
	}
	if len(mutations) == 0 || len(mutations) > MaxObjectBatchMutations {
		return ObjectBatchResult{}, fmt.Errorf("invalid object batch size %d (want 1-%d)", len(mutations), MaxObjectBatchMutations)
	}
	draft, loadErrs, err := LoadDraft(dataDir)
	if err != nil {
		return ObjectBatchResult{}, err
	}
	if draft.Hash != expectedHash {
		return ObjectBatchResult{}, fmt.Errorf("%w: want %s, current %s", ErrDraftChanged, expectedHash, draft.Hash)
	}
	if draft.Mode != ModeAbstract {
		return ObjectBatchResult{}, ErrObjectBatchNative
	}
	if len(loadErrs) != 0 {
		return ObjectBatchResult{}, fmt.Errorf("draft load failed: %s", loadErrs[0])
	}

	sources, locations, err := loadBatchSources(dataDir, draft.Files)
	if err != nil {
		return ObjectBatchResult{}, err
	}
	applied := make([]AppliedObjectMutation, 0, len(mutations))
	seen := make(map[string]struct{}, len(mutations))
	for index, mutation := range mutations {
		normalized, replacement, err := normalizeObjectMutation(mutation)
		if err != nil {
			return ObjectBatchResult{}, fmt.Errorf("mutation[%d]: %w", index, err)
		}
		key := objectMutationKey(normalized.Kind, normalized.Name)
		if _, duplicate := seen[key]; duplicate {
			return ObjectBatchResult{}, fmt.Errorf("mutation[%d]: duplicate final operation for %s", index, key)
		}
		seen[key] = struct{}{}

		location, exists := locations[key]
		switch normalized.Op {
		case "upsert":
			if exists {
				source := &sources[location.sourceIndex]
				source.docs[location.docIndex] = replacement
				source.changed = true
			} else {
				path := fmt.Sprintf("config.d/90-api-%s-%s.yaml", strings.ToLower(string(normalized.Kind)), normalized.Name)
				sources = append(sources, batchSource{path: path, docs: []*yamlv3.Node{replacement}, changed: true})
				locations[key] = batchObjectLocation{sourceIndex: len(sources) - 1, docIndex: 0}
			}
		case "delete":
			if !exists {
				return ObjectBatchResult{}, fmt.Errorf("%w: %s", os.ErrNotExist, key)
			}
			source := &sources[location.sourceIndex]
			source.docs = append(source.docs[:location.docIndex], source.docs[location.docIndex+1:]...)
			source.changed = true
			delete(locations, key)
			for objectKey, candidate := range locations {
				if candidate.sourceIndex == location.sourceIndex && candidate.docIndex > location.docIndex {
					candidate.docIndex--
					locations[objectKey] = candidate
				}
			}
		}
		applied = append(applied, AppliedObjectMutation{Op: normalized.Op, Kind: normalized.Kind, Name: normalized.Name})
	}

	files := make([]SourceFile, 0, len(sources))
	sort.SliceStable(sources, func(i, j int) bool { return sources[i].path < sources[j].path })
	for _, source := range sources {
		if len(source.docs) == 0 {
			continue
		}
		content := source.content
		if source.changed {
			content, err = encodeBatchDocuments(source.docs)
			if err != nil {
				return ObjectBatchResult{}, err
			}
		}
		files = append(files, SourceFile{Path: source.path, Content: content})
	}
	hash, err := ReplaceDraft(dataDir, ModeAbstract, files, expectedHash)
	if err != nil {
		return ObjectBatchResult{}, err
	}
	return ObjectBatchResult{DraftResourceVersion: hash, Applied: applied}, nil
}

func loadBatchSources(dataDir string, files []string) ([]batchSource, map[string]batchObjectLocation, error) {
	sources := make([]batchSource, 0, len(files))
	locations := make(map[string]batchObjectLocation)
	for _, file := range files {
		content, err := os.ReadFile(file)
		if err != nil {
			return nil, nil, err
		}
		relative, err := filepath.Rel(dataDir, file)
		if err != nil {
			return nil, nil, err
		}
		docs, err := decodeBatchDocuments(content)
		if err != nil {
			return nil, nil, fmt.Errorf("parse %s: %w", relative, err)
		}
		sourceIndex := len(sources)
		sources = append(sources, batchSource{path: filepath.ToSlash(relative), content: content, docs: docs})
		for docIndex, doc := range docs {
			envelope, err := batchDocumentEnvelope(doc)
			if err != nil {
				return nil, nil, fmt.Errorf("parse %s doc[%d]: %w", relative, docIndex, err)
			}
			locations[objectMutationKey(envelope.Kind, envelope.Metadata.Name)] = batchObjectLocation{sourceIndex: sourceIndex, docIndex: docIndex}
		}
	}
	return sources, locations, nil
}

func normalizeObjectMutation(mutation ObjectMutation) (ObjectMutation, *yamlv3.Node, error) {
	switch mutation.Op {
	case "upsert":
		replacement, err := parseSingleYAML(mutation.Document)
		if err != nil {
			return ObjectMutation{}, nil, fmt.Errorf("invalid upsert object: %w", err)
		}
		envelope, err := batchDocumentEnvelope(replacement)
		if err != nil {
			return ObjectMutation{}, nil, err
		}
		if mutation.Kind != "" && mutation.Kind != envelope.Kind || mutation.Name != "" && mutation.Name != envelope.Metadata.Name {
			return ObjectMutation{}, nil, errors.New("mutation kind/name must match object envelope")
		}
		mutation.Kind, mutation.Name = envelope.Kind, envelope.Metadata.Name
		return mutation, replacement, nil
	case "delete":
		if !mutation.Kind.Valid() || protocol.ValidateName(mutation.Name) != nil {
			return ObjectMutation{}, nil, errors.New("invalid delete object kind or name")
		}
		if len(mutation.Document) != 0 {
			return ObjectMutation{}, nil, errors.New("delete mutation must not include an object")
		}
		return mutation, nil, nil
	default:
		return ObjectMutation{}, nil, errors.New("invalid mutation op (want upsert or delete)")
	}
}

func batchDocumentEnvelope(document *yamlv3.Node) (protocol.Envelope, error) {
	content, err := yamlv3.Marshal(document)
	if err != nil {
		return protocol.Envelope{}, err
	}
	var plain any
	if err := yamlv3.Unmarshal(content, &plain); err != nil {
		return protocol.Envelope{}, err
	}
	jsonContent, err := json.Marshal(plain)
	if err != nil {
		return protocol.Envelope{}, err
	}
	var envelope protocol.Envelope
	if err := json.Unmarshal(jsonContent, &envelope); err != nil {
		return protocol.Envelope{}, errors.New("invalid protocol object envelope")
	}
	if envelope.APIVersion != protocol.APIVersionV1Alpha1 || !envelope.Kind.Valid() || protocol.ValidateName(envelope.Metadata.Name) != nil {
		return protocol.Envelope{}, errors.New("invalid protocol object envelope")
	}
	return envelope, nil
}

func decodeBatchDocuments(content []byte) ([]*yamlv3.Node, error) {
	decoder := yamlv3.NewDecoder(bytes.NewReader(content))
	var docs []*yamlv3.Node
	for {
		var node yamlv3.Node
		if err := decoder.Decode(&node); errors.Is(err, io.EOF) {
			return docs, nil
		} else if err != nil {
			return nil, err
		}
		if len(node.Content) != 0 {
			docs = append(docs, node.Content[0])
		}
	}
}

func encodeBatchDocuments(docs []*yamlv3.Node) ([]byte, error) {
	var output bytes.Buffer
	encoder := yamlv3.NewEncoder(&output)
	encoder.SetIndent(2)
	for _, document := range docs {
		if err := encoder.Encode(document); err != nil {
			_ = encoder.Close()
			return nil, err
		}
	}
	if err := encoder.Close(); err != nil {
		return nil, err
	}
	return output.Bytes(), nil
}

func objectMutationKey(kind protocol.Kind, name string) string {
	return string(kind) + "/" + name
}

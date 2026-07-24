package state

import (
	"errors"
	"sort"
	"sync"
	"time"
)

// SeriesKey identifies one numeric Envoy metric series.
type SeriesKey struct {
	Dim    string `json:"dim"`
	Name   string `json:"name"`
	Metric string `json:"metric"`
}

// Series is a fixed-size ring buffer of samples.
type Series struct {
	Key      SeriesKey     `json:"key"`
	Interval time.Duration `json:"interval"`
	Base     time.Time     `json:"base"`
	Values   []int64       `json:"values"`
	Kind     string        `json:"kind,omitempty"`
	Head     int           `json:"-"`
	Filled   int           `json:"-"`
}

// SamplePoint is an ordered raw sample from an Envoy metric series.
type SamplePoint struct {
	At    time.Time
	Value int64
}

// SeriesStore stores bounded in-memory time series.
type SeriesStore struct {
	mu       sync.Mutex
	capacity int
	max      int
	interval time.Duration
	series   map[SeriesKey]*Series
}

// Len returns the number of tracked metric series.
func (s *SeriesStore) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.series)
}

// NewSeriesStore creates a bounded ring-buffer store.
func NewSeriesStore(capacity, max int, interval time.Duration) *SeriesStore {
	if capacity <= 0 {
		capacity = 2160
	}
	if max <= 0 {
		max = 5000
	}
	if interval <= 0 {
		interval = 10 * time.Second
	}
	return &SeriesStore{capacity: capacity, max: max, interval: interval, series: map[SeriesKey]*Series{}}
}

// Add appends a sample, creating a series until the configured cardinality cap.
func (s *SeriesStore) Add(key SeriesKey, value int64, at time.Time) error {
	return s.AddMetric(key, value, at, "gauge")
}

// AddMetric appends a sample and records whether it is a counter or gauge.
// The first kind wins for a key; a metric name must not change semantic type
// during the lifetime of a collector.
func (s *SeriesStore) AddMetric(key SeriesKey, value int64, at time.Time, kind string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	item := s.series[key]
	if item == nil {
		if len(s.series) >= s.max {
			return errors.New("series cardinality limit reached")
		}
		item = &Series{Key: key, Interval: s.interval, Base: at, Values: make([]int64, s.capacity), Kind: kind}
		s.series[key] = item
	}
	if item.Kind == "" {
		item.Kind = kind
	} else if kind != "" && item.Kind != kind {
		return errors.New("metric kind changed for existing series")
	}
	if item.Filled == len(item.Values) {
		item.Base = item.Base.Add(item.Interval)
	}
	item.Values[item.Head] = value
	item.Head = (item.Head + 1) % len(item.Values)
	if item.Filled < len(item.Values) {
		item.Filled++
	}
	return nil
}

// Snapshot returns a defensive copy of all series.
func (s *SeriesStore) Snapshot() []Series {
	return s.SnapshotMatching(SeriesQuery{})
}

// SnapshotMatching filters keys before copying their bounded sample buffers.
func (s *SeriesStore) SnapshotMatching(query SeriesQuery) []Series {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.matchingLocked(query)
	out := make([]Series, 0, len(items))
	for _, item := range items {
		out = append(out, snapshotSeries(item))
	}
	return out
}

// SummaryMatching returns at most two points per matched series for overview
// aggregation, avoiding full sample-buffer copies.
func (s *SeriesStore) SummaryMatching(query SeriesQuery, window time.Duration) []SeriesView {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.matchingLocked(query)
	out := make([]SeriesView, 0, len(items))
	for _, item := range items {
		out = append(out, summarizeSeries(item, window))
	}
	return out
}

func (s *SeriesStore) matchingLocked(query SeriesQuery) []*Series {
	items := make([]*Series, 0, len(s.series))
	for _, item := range s.series {
		if query.Dim != "" && query.Dim != item.Key.Dim {
			continue
		}
		if query.Name != "" && query.Name != item.Key.Name {
			continue
		}
		if query.Metric != "" && query.Metric != item.Key.Metric {
			continue
		}
		items = append(items, item)
	}
	sort.Slice(items, func(left, right int) bool {
		return seriesKeyLess(items[left].Key, items[right].Key)
	})
	if query.Limit > 0 && len(items) > query.Limit {
		items = items[:query.Limit]
	}
	return items
}

func snapshotSeries(item *Series) Series {
	copyItem := *item
	filled := min(item.Filled, len(item.Values))
	copyItem.Values = make([]int64, filled)
	if filled > 0 {
		start := item.Head - filled
		if start < 0 {
			start += len(item.Values)
		}
		for index := range filled {
			copyItem.Values[index] = item.Values[(start+index)%len(item.Values)]
		}
	}
	copyItem.Head = 0
	copyItem.Filled = filled
	return copyItem
}

func summarizeSeries(item *Series, window time.Duration) SeriesView {
	view := SeriesView{Key: item.Key, Kind: metricKind(item.Kind)}
	filled := min(item.Filled, len(item.Values))
	if filled == 0 {
		return view
	}
	if window <= 0 {
		window = 15 * time.Minute
	}
	start := item.Head - filled
	if start < 0 {
		start += len(item.Values)
	}
	latestAt := item.Base.Add(time.Duration(filled-1) * item.Interval)
	cutoff := latestAt.Add(-window)
	var firstVisible time.Time
	var previous int64
	var previousAt time.Time
	var havePrevious bool
	var lastValue *float64
	var lastValueAt time.Time
	for index := range filled {
		at := item.Base.Add(time.Duration(index) * item.Interval)
		value := item.Values[(start+index)%len(item.Values)]
		visible := !at.Before(cutoff)
		if visible && firstVisible.IsZero() {
			firstVisible = at
		}
		if view.Kind == MetricCounter {
			if havePrevious && visible {
				if value < previous {
					resetAt := at
					view.ResetAt = &resetAt
				} else if seconds := at.Sub(previousAt).Seconds(); seconds > 0 {
					rate := float64(value-previous) / seconds
					lastValue = &rate
					lastValueAt = at
				}
			}
		} else if visible {
			gauge := float64(value)
			lastValue = &gauge
			lastValueAt = at
		}
		previous = value
		previousAt = at
		havePrevious = true
	}
	if firstVisible.IsZero() {
		return view
	}
	if lastValue == nil || firstVisible.Before(lastValueAt) {
		view.Points = append(view.Points, MetricPoint{At: firstVisible})
	}
	if lastValue != nil {
		view.Points = append(view.Points, MetricPoint{At: lastValueAt, Value: lastValue})
	}
	return view
}

func seriesKeyLess(left, right SeriesKey) bool {
	if left.Dim != right.Dim {
		return left.Dim < right.Dim
	}
	if left.Name != right.Name {
		return left.Name < right.Name
	}
	return left.Metric < right.Metric
}

// OrderedPoints returns samples oldest-to-newest, using the configured
// interval for legacy callers that constructed Series without timestamps.
func (s Series) OrderedPoints() []SamplePoint {
	filled := min(s.Filled, len(s.Values))
	if filled == 0 {
		return nil
	}
	start := s.Head - filled
	if start < 0 {
		start += len(s.Values)
	}
	out := make([]SamplePoint, filled)
	for index := range filled {
		position := (start + index) % len(s.Values)
		out[index] = SamplePoint{At: s.Base.Add(time.Duration(index) * s.Interval), Value: s.Values[position]}
	}
	return out
}

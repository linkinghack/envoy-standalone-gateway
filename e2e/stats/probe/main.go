package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/linkinghack/envoy-standalone-gateway/internal/state"
)

func main() {
	admin := flag.String("admin", "127.0.0.1:19990", "Envoy admin address")
	timeout := flag.Duration("timeout", 10*time.Second, "collector convergence timeout")
	flag.Parse()

	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	service := state.New("stats-e2e", &state.HTTPClient{Address: *admin})
	stop := service.Start(ctx, state.PollConfig{
		ReadyInterval: time.Second, StatsInterval: 100 * time.Millisecond,
		ClustersInterval: time.Hour, ConfigInterval: time.Hour, CertsInterval: time.Hour,
	})
	defer stop()

	required := map[state.SeriesKey]bool{
		{Dim: "route", Name: "rt/demo/alpha", Metric: "requests_total"}: false,
		{Dim: "route", Name: "rt/demo/beta", Metric: "requests_total"}:  false,
		{Dim: "cluster", Name: "us/blue", Metric: "requests_total"}:     false,
		{Dim: "cluster", Name: "us/green", Metric: "requests_total"}:    false,
	}
	for ctx.Err() == nil {
		views, err := service.QuerySeries(ctx, state.SeriesQuery{Metric: "requests_total"}, time.Minute)
		if err != nil {
			fatal(err)
		}
		for _, view := range views {
			if _, ok := required[view.Key]; !ok {
				continue
			}
			for _, point := range view.Points {
				if point.Value != nil && *point.Value > 0 {
					required[view.Key] = true
				}
			}
		}
		complete := true
		for _, observed := range required {
			complete = complete && observed
		}
		if complete {
			fmt.Println("state probe: route and cluster rates are independently queryable")
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	fatal(fmt.Errorf("collector did not observe positive rates before %s: %v", *timeout, required))
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "stats probe:", err)
	os.Exit(1)
}

package auth

import (
	"fmt"
	"testing"
	"time"
)

func TestLoginLimiterBoundsAttackerControlledKeys(t *testing.T) {
	limiter := newLoginLimiter()
	now := time.Date(2026, 7, 24, 0, 0, 0, 0, time.UTC)
	for index := range loginLimiterMaxIPs + 1000 {
		if err := limiter.allow(now, fmt.Sprintf("192.0.2.%d", index), fmt.Sprintf("user-%d", index)); err != nil && index < loginLimiterMaxIPs {
			t.Fatalf("allow key %d: %v", index, err)
		}
		limiter.failure(now, fmt.Sprintf("user-%d", index))
	}
	if len(limiter.byIP) > loginLimiterMaxIPs+1 || len(limiter.accounts) > loginLimiterMaxAccounts+1 {
		t.Fatalf("limiter maps grew beyond cap: ips=%d accounts=%d", len(limiter.byIP), len(limiter.accounts))
	}
	if _, ok := limiter.byIP[loginLimiterOverflowKey]; !ok {
		t.Fatal("IP overflow bucket was not used")
	}
	if _, ok := limiter.accounts[loginLimiterOverflowKey]; !ok {
		t.Fatal("account overflow bucket was not used")
	}
}

func TestLoginLimiterExpiresInactiveKeys(t *testing.T) {
	limiter := newLoginLimiter()
	now := time.Date(2026, 7, 24, 0, 0, 0, 0, time.UTC)
	if err := limiter.allow(now, "192.0.2.1", "admin"); err != nil {
		t.Fatal(err)
	}
	limiter.failure(now, "admin")
	later := now.Add(loginLimiterRetention + loginLimiterSweep)
	if err := limiter.allow(later, "192.0.2.2", "operator"); err != nil {
		t.Fatal(err)
	}
	if _, ok := limiter.byIP["192.0.2.1"]; ok {
		t.Fatal("expired IP entry remains")
	}
	if _, ok := limiter.accounts["admin"]; ok {
		t.Fatal("expired account entry remains")
	}
}

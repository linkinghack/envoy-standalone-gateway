package auth

import (
	"fmt"
	"strings"
	"sync"
	"time"
)

type accountFailures struct {
	count       int
	lockedUntil time.Time
	lastSeen    time.Time
}

type ipAttempts struct {
	attempts []time.Time
	lastSeen time.Time
}

type loginLimiter struct {
	mu        sync.Mutex
	byIP      map[string]ipAttempts
	accounts  map[string]accountFailures
	lastSweep time.Time
}

const (
	loginLimiterMaxIPs      = 4096
	loginLimiterMaxAccounts = 4096
	loginLimiterRetention   = 10 * time.Minute
	loginLimiterSweep       = time.Minute
	loginLimiterOverflowKey = "\x00overflow"
)

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{byIP: map[string]ipAttempts{}, accounts: map[string]accountFailures{}}
}

func (l *loginLimiter) allow(now time.Time, ip, username string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweepExpired(now)
	key := l.accountKey(strings.ToLower(username))
	failure := l.accounts[key]
	if now.Before(failure.lockedUntil) {
		return RateLimitError{RetryAfter: failure.lockedUntil.Sub(now)}
	}
	if !failure.lockedUntil.IsZero() {
		delete(l.accounts, key)
	}
	ip = l.ipKey(ip)
	entry := l.byIP[ip]
	cutoff := now.Add(-time.Minute)
	attempts := entry.attempts[:0]
	for _, attempt := range entry.attempts {
		if attempt.After(cutoff) {
			attempts = append(attempts, attempt)
		}
	}
	if len(attempts) >= 10 {
		return RateLimitError{RetryAfter: attempts[0].Add(time.Minute).Sub(now)}
	}
	entry.attempts = append(attempts, now)
	entry.lastSeen = now
	l.byIP[ip] = entry
	return nil
}

func (l *loginLimiter) failure(now time.Time, username string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sweepExpired(now)
	key := l.accountKey(strings.ToLower(username))
	failure := l.accounts[key]
	failure.count++
	failure.lastSeen = now
	if failure.count >= 5 {
		failure.count = 0
		failure.lockedUntil = now.Add(5 * time.Minute)
	}
	l.accounts[key] = failure
}

func (l *loginLimiter) success(username string) {
	l.mu.Lock()
	delete(l.accounts, strings.ToLower(username))
	l.mu.Unlock()
}

func (l *loginLimiter) ipKey(ip string) string {
	if _, exists := l.byIP[ip]; exists || len(l.byIP) < loginLimiterMaxIPs {
		return ip
	}
	return loginLimiterOverflowKey
}

func (l *loginLimiter) accountKey(username string) string {
	if _, exists := l.accounts[username]; exists || len(l.accounts) < loginLimiterMaxAccounts {
		return username
	}
	return loginLimiterOverflowKey
}

func (l *loginLimiter) sweepExpired(now time.Time) {
	if !l.lastSweep.IsZero() && now.Sub(l.lastSweep) < loginLimiterSweep {
		return
	}
	cutoff := now.Add(-loginLimiterRetention)
	for key, entry := range l.byIP {
		if entry.lastSeen.Before(cutoff) {
			delete(l.byIP, key)
		}
	}
	for key, failure := range l.accounts {
		if failure.lastSeen.Before(cutoff) && !now.Before(failure.lockedUntil) {
			delete(l.accounts, key)
		}
	}
	l.lastSweep = now
}

// RateLimitError carries the minimum retry delay for an HTTP Retry-After header.
type RateLimitError struct{ RetryAfter time.Duration }

func (e RateLimitError) Error() string {
	return fmt.Sprintf("authentication rate limited for %s", e.RetryAfter.Round(time.Second))
}

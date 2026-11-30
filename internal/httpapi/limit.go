package httpapi

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// limiter allows n events per key in each fixed window. It lives in memory:
// one process serves the app, and a restart forgetting the counts is fine.
type limiter struct {
	mu     sync.Mutex
	n      int
	window time.Duration
	hits   map[string]*bucket
}

// bucket counts one key's events since its window started.
type bucket struct {
	start time.Time
	count int
}

func newLimiter(n int, every time.Duration) *limiter {
	return &limiter{n: n, window: every, hits: map[string]*bucket{}}
}

// allow counts one event for key. When the budget is spent it reports how
// long until the window resets.
func (l *limiter) allow(key string) (bool, time.Duration) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.hits) > 10_000 {
		for k, w := range l.hits {
			if now.Sub(w.start) >= l.window {
				delete(l.hits, k)
			}
		}
	}
	w, ok := l.hits[key]
	if !ok || now.Sub(w.start) >= l.window {
		w = &bucket{start: now}
		l.hits[key] = w
	}
	if w.count >= l.n {
		return false, w.start.Add(l.window).Sub(now)
	}
	w.count++
	return true, 0
}

// clientIP is who sent the request. The API listens on loopback behind the
// Next server, which forwards the X-Forwarded-For that Caddy sets; the last
// entry is the one the nearest trusted proxy saw.
func clientIP(r *http.Request) string {
	if forwarded := r.Header.Get("X-Forwarded-For"); forwarded != "" {
		parts := strings.Split(forwarded, ",")
		return strings.TrimSpace(parts[len(parts)-1])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// writeRateLimited answers 429 with when to try again.
func writeRateLimited(w http.ResponseWriter, retry time.Duration, message string) {
	w.Header().Set("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
	writeJSON(w, http.StatusTooManyRequests, errorResponse{Error: message, Code: "rate_limited"})
}

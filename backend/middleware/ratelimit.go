package middleware

import (
	"io"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"
)

type rateWindow struct {
	count int
	reset time.Time
}

const maxRateLimitBuckets = 10000

// RateLimit returns a lightweight per-IP fixed-window limiter suitable for the
// single-process deployment. maxRequests <= 0 disables rate limiting.
func RateLimit(maxRequests int, window time.Duration) func(http.Handler) http.Handler {
	if maxRequests <= 0 {
		return func(next http.Handler) http.Handler { return next }
	}
	var mu sync.Mutex
	buckets := make(map[string]rateWindow)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			now := time.Now()
			key := clientIP(r)
			mu.Lock()
			bucket, exists := buckets[key]
			if !exists && len(buckets) >= maxRateLimitBuckets {
				for ip, candidate := range buckets {
					if !now.Before(candidate.reset) {
						delete(buckets, ip)
					}
				}
				if len(buckets) >= maxRateLimitBuckets {
					mu.Unlock()
					w.Header().Set("Retry-After", "1")
					http.Error(w, "rate limiter capacity exceeded", http.StatusServiceUnavailable)
					return
				}
			}
			if bucket.reset.IsZero() || !now.Before(bucket.reset) {
				bucket = rateWindow{reset: now.Add(window)}
			}
			bucket.count++
			buckets[key] = bucket
			allowed := bucket.count <= maxRequests
			retryAfter := int(time.Until(bucket.reset).Seconds()) + 1
			mu.Unlock()

			if !allowed {
				if r.Body != nil {
					_, _ = io.CopyN(io.Discard, r.Body, 1<<20)
				}
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":"RATE_LIMITED","message":"rate limit exceeded"}`))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}

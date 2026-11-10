package smtpengine

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

var (
	rateLimitedProviders = map[string]bool{
		"163": true, "126": true, "yeah": true, "qq": true, "tencent_exmail": true,
		"netease": true, "netease_163": true, "netease_126": true, "netease_yeah": true, "netease_qiye": true,
	}
)

type tokenBucket struct {
	mu     sync.Mutex
	limit  int
	period time.Duration
	tokens float64
	last   time.Time
}

func (b *tokenBucket) take(now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.last.IsZero() {
		b.last = now
	} else if elapsed := now.Sub(b.last); elapsed > 0 {
		b.tokens = min(float64(b.limit), b.tokens+elapsed.Seconds()*float64(b.limit)/b.period.Seconds())
		b.last = now
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (s *Sender) waitForToken(ctx context.Context, account *repository.Account) error {
	limit, wait := s.RateLimit, DefaultRateWait
	if s.RateWait > 0 {
		wait = s.RateWait
	}
	if limit <= 0 && rateLimitedProviders[strings.ToLower(strings.TrimSpace(account.ProviderCode))] {
		limit = DefaultRateLimit
	}
	if limit <= 0 {
		return nil
	}
	s.mu.Lock()
	if s.buckets == nil {
		s.buckets = make(map[string]*tokenBucket)
	}
	bucket, ok := s.buckets[account.ID]
	if !ok || bucket.limit != limit {
		bucket = &tokenBucket{limit: limit, period: time.Minute, tokens: float64(limit)}
		s.buckets[account.ID] = bucket
	}
	s.mu.Unlock()
	for deadline := s.now().Add(wait); !bucket.take(s.now()); {
		if s.now().After(deadline) {
			return fmt.Errorf("%w: account %s allows %d messages per minute", ErrRateLimited, account.ID, limit)
		}
		select {
		case <-time.After(50 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

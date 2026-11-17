package imapengine

import (
	"context"
	"time"
)

// Background body backfill policy (docs/BLUEPRINT.md §2.3).
const (
	BackfillBodyLimit = 2 << 20
)

// sleepContext waits for d and reports false when ctx was cancelled first.
func sleepContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

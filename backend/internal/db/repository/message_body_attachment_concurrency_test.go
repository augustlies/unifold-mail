package repository

import (
	"context"
	"sync"
	"testing"
)

// TestReviewConcurrentReadThenWriteTransactionsDoNotHitBusy reproduces
// REVIEW-P2-01: two pooled connections run a read-then-write transaction at the
// same time. With the default DEFERRED begin mode SQLite cannot upgrade the read
// lock of the second transaction and returns SQLITE_BUSY immediately, ignoring
// busy_timeout. SaveMessageBody and ReplaceMessageAttachments are the real paths
// that do this: both SELECT the message row and then write in one transaction.
//
// The race window is narrow, so the two transactions are started many times;
// one SQLITE_BUSY is enough to fail the test.
func TestReviewConcurrentReadThenWriteTransactionsDoNotHitBusy(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "busy")
	first, second := f.msgs[0].ID, f.msgs[1].ID

	const rounds = 200
	for round := 0; round < rounds; round++ {
		start := make(chan struct{})
		errs := make([]error, 2)
		var wg sync.WaitGroup
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			errs[0] = f.repo.SaveMessageBody(ctx, f.userID, first, "plain body", "<p>html body</p>")
		}()
		go func() {
			defer wg.Done()
			<-start
			errs[1] = f.repo.ReplaceMessageAttachments(ctx, f.userID, second, nil)
		}()
		close(start)
		wg.Wait()

		for i, err := range errs {
			if err != nil {
				t.Fatalf("round %d: concurrent read-then-write transaction #%d failed: %v", round, i, err)
			}
		}
	}
}

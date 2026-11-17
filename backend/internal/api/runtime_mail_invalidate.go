package api

// InvalidateAccount closes and forgets the cached IMAP connection manager of
// one mailbox after its credential or IMAP server changed, or after it was
// deleted (M5-S14). The next managerFor call rebuilds the manager from the
// latest database row, so a latched auth failure is cleared without a
// restart. Unknown accounts are a no-op.
func (r *runtimeMailServices) InvalidateAccount(accountID string) {
	r.mu.Lock()
	mgr, ok := r.managers[accountID]
	cancel := r.backfillCancels[accountID]
	delete(r.managers, accountID)
	delete(r.syncLocks, accountID)
	delete(r.backfillCancels, accountID)
	r.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if ok && mgr != nil {
		_ = mgr.Close()
	}
}

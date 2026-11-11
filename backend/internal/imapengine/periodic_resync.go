package imapengine

import "time"

// PeriodicResyncInterval is the safety-net sync period: even when IDLE stays
// silent (a missed EXISTS, a server that never pushes), the account is synced
// at least this often through the usual OnNewMail chain.
const PeriodicResyncInterval = 15 * time.Minute

// runPeriodicResync wakes the sync engine every ResyncInterval until the
// manager stops or the credential is rejected. A negative interval disables
// it. Waiting goes through m.sleep, so Close returns immediately.
func (m *AccountConnManager) runPeriodicResync() {
	interval := m.opts.ResyncInterval
	if interval <= 0 {
		return
	}
	for {
		if !m.sleep(interval) || m.stopping() || m.AuthFailed() {
			return
		}
		m.notifyNewMail()
	}
}

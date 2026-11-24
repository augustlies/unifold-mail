package api

type backgroundSyncState struct {
	running     bool
	pending     bool
	pendingFull bool
}

func (s *backgroundSyncState) request(full bool) bool {
	if !s.running {
		s.running = true
		return true
	}
	s.pending = true
	s.pendingFull = s.pendingFull || full
	return false
}

func (s *backgroundSyncState) complete() (bool, bool) {
	if !s.pending {
		s.running = false
		return false, false
	}
	full := s.pendingFull
	s.pending = false
	s.pendingFull = false
	return true, full
}

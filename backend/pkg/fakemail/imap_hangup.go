package fakemail

// Server-side hang-ups. Real mailboxes close connections on their own: an
// inactivity timeout drops an idle session, an overloaded frontend resets one
// mid-command. These hooks let the tests reproduce both on demand.

// DropIMAPConnections closes every open IMAP connection from the server side,
// like an inactivity timeout, and returns how many it closed. The listener
// keeps accepting, so clients can reconnect.
func (s *Server) DropIMAPConnections() int {
	s.statMu.Lock()
	live := make([]*imapConn, 0, len(s.live))
	for c := range s.live {
		live = append(live, c)
	}
	s.statMu.Unlock()
	for _, c := range live {
		_ = c.raw.Close()
	}
	return len(live)
}

// DropNextSelects makes the next n SELECT/EXAMINE commands, on any connection,
// close that connection instead of answering: the client learns the session is
// dead only when its command fails.
func (s *Server) DropNextSelects(n int) {
	s.mu.Lock()
	s.selectDrops = n
	s.mu.Unlock()
}

// takeSelectDrop consumes one pending DropNextSelects hang-up.
func (s *Server) takeSelectDrop() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.selectDrops <= 0 {
		return false
	}
	s.selectDrops--
	return true
}

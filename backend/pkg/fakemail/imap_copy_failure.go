package fakemail

// FailNextCopies makes the next n UID COPY / UID MOVE commands, on any
// connection, answer NO without touching any mailbox, like a server that
// rejects the write (quota, a busy backend). The remote state stays exactly as
// it was, so tests can check what the client does when a move never lands.
func (s *Server) FailNextCopies(n int) {
	s.mu.Lock()
	s.copyFailures = n
	s.mu.Unlock()
}

// takeCopyFailure consumes one pending FailNextCopies rejection.
func (s *Server) takeCopyFailure() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.copyFailures <= 0 {
		return false
	}
	s.copyFailures--
	return true
}

package fakemail

import (
	"fmt"
	"time"
)

// ActiveIMAPConns returns the number of currently open IMAP connections.
func (s *Server) ActiveIMAPConns() int {
	s.statMu.Lock()
	defer s.statMu.Unlock()
	return s.imapOpen
}

// MaxIMAPConns returns the peak number of simultaneously open IMAP connections.
func (s *Server) MaxIMAPConns() int {
	s.statMu.Lock()
	defer s.statMu.Unlock()
	return s.imapPeak
}

// IMAPStats returns the current connection accounting.
func (s *Server) IMAPStats() IMAPStats {
	s.statMu.Lock()
	defer s.statMu.Unlock()
	return IMAPStats{Open: s.imapOpen, Peak: s.imapPeak,
		Total: s.imapTotal, IDLEStarts: s.idleStarts}
}

// WaitIMAPIdle blocks until at least n IDLE commands have been received.
func (s *Server) WaitIMAPIdle(n int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for s.IMAPStats().IDLEStarts < n {
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(5 * time.Millisecond)
	}
	return true
}

// NotifyIMAP sends an unsolicited EXISTS to every connection in IDLE.
func (s *Server) NotifyIMAP() int {
	return s.notifyIdle(fmt.Sprintf("* %d EXISTS", s.mailboxCount()))
}

// NotifyIMAPFetch sends an unsolicited FETCH flag update to every connection in IDLE.
func (s *Server) NotifyIMAPFetch(seqNum uint32) int {
	return s.notifyIdle(fmt.Sprintf("* %d FETCH (FLAGS (\\Seen \\Flagged))", seqNum))
}

func (s *Server) notifyIdle(line string) int {
	s.statMu.Lock()
	idle := make([]*imapConn, 0, len(s.idles))
	for c := range s.idles {
		idle = append(idle, c)
	}
	s.statMu.Unlock()
	for _, c := range idle {
		c.reply(line)
	}
	return len(idle)
}

// trackIMAP counts a new IMAP connection; untrackIMAP drops it and its IDLE
// registration; markIdle records entering or leaving IDLE.
func (s *Server) trackIMAP(c *imapConn) {
	s.statMu.Lock()
	s.live[c] = struct{}{}
	s.imapOpen++
	s.imapTotal++
	if s.imapOpen > s.imapPeak {
		s.imapPeak = s.imapOpen
	}
	s.statMu.Unlock()
}

func (s *Server) untrackIMAP(c *imapConn) {
	s.statMu.Lock()
	s.imapOpen--
	delete(s.idles, c)
	delete(s.live, c)
	s.statMu.Unlock()
}

func (s *Server) markIdle(c *imapConn, idle bool) {
	s.statMu.Lock()
	defer s.statMu.Unlock()
	if !idle {
		delete(s.idles, c)
		return
	}
	s.idleStarts++
	s.idles[c] = struct{}{}
}

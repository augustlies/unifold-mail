// Package fakemail provides an in-memory IMAP and SMTP server for tests.
//
// The IMAP side speaks the subset Unifold needs: greeting, CAPABILITY, LOGIN,
// ID (RFC 2971), SELECT, NOOP, IDLE and LOGOUT. go-imap v2's imapserver does not
// implement ID, yet the probe must prove Unifold answers NetEase's "Unsafe
// Login" by sending ID, so this double parses those commands itself. It also
// counts the connections it accepts, which is how the dual-connection tests
// prove an account never opens more than two at a time.
// Both servers listen on 127.0.0.1 with an ephemeral port and keep all state
// in memory: no TLS, no mailboxes, no files.
package fakemail

import (
	"fmt"
	"net"
	"sync"
	"time"
)

// IMAPID is what Unifold sends in its RFC 2971 ID command; serverID is the
// answer, which go-imap v2 parses as an untagged key/value list.
const (
	IMAPID   = `("name" "Unifold" "version" "1.0.0" "vendor" "UnifoldProject")`
	serverID = `("name" "fakemail" "version" "1.0.0" "vendor" "UnifoldProject")`
)

// Config describes the accounts and failure modes of a fake server.
type Config struct {
	Username    string // accepted login name
	Password    string // accepted password
	RequireID   bool   // LOGIN answers "Unsafe Login" until ID was sent (NetEase)
	UnsafeLogin bool   // every LOGIN answers "Unsafe Login"
	RejectAuth  bool   // every LOGIN answers AUTHENTICATIONFAILED
	NoIDLE      bool   // CAPABILITY omits IDLE, forcing clients to poll
	NoCondStore bool   // CAPABILITY omits CONDSTORE and QRESYNC
	// NoMove omits the MOVE extension (RFC 6851), forcing the COPY fallback.
	NoMove bool
	// NoUIDPlus omits the UIDPLUS extension (RFC 4315), so UID EXPUNGE is
	// rejected and the client must fall back to a plain EXPUNGE.
	NoUIDPlus     bool
	QResync       bool   // CAPABILITY advertises QRESYNC alongside CONDSTORE
	RejectCharset bool   // UID SEARCH rejects CHARSET UTF-8, forcing SUBJECT fallback
	RejectText    bool   // UID SEARCH rejects TEXT criterion, forcing SUBJECT fallback
	Mailbox       uint32 // message count reported by SELECT; zero means 3
	// DropAfter closes the first n accepted IMAP connections right after the
	// greeting, which is how the reconnect tests inject a network failure.
	DropAfter int
	// DropOnIdle closes the first n IDLE sessions immediately after "+ idling".
	DropOnIdle int
	// SilentGreeting accepts TCP connections without sending a greeting.
	SilentGreeting bool
}

// IMAPStats is a snapshot of the IMAP connection accounting.
type IMAPStats struct {
	// Open is the number of IMAP connections currently accepted.
	Open int
	// Peak is the highest number of simultaneously open connections.
	Peak int
	// Total is the number of connections accepted since the server started.
	Total int
	// IDLEStarts counts the IDLE commands received.
	IDLEStarts int
}

// Server is a running fake IMAP + SMTP pair.
type Server struct {
	cfg    Config
	imapLn net.Listener
	smtpLn net.Listener

	mu     sync.Mutex
	ids    []string
	count  uint32 // message count reported by SELECT; SetMailboxCount moves it
	closed bool
	conns  map[net.Conn]struct{}
	wg     sync.WaitGroup

	// dropped counts the connections closed by DropAfter / DropOnIdle.
	dropped     int
	idleDropped int

	// boxes holds the mailboxes and messages the sync tests read.
	boxes *mailboxStore

	// smtpData records the messages accepted through SMTP DATA and the IMAP
	// APPEND uploads, which is how the sent-copy tests assert on both sides.
	smtpData smtpDataStore

	// Connection accounting for the dual-connection tests.
	statMu     sync.Mutex
	imapOpen   int
	imapPeak   int
	imapTotal  int
	idleStarts int
	idles      map[*imapConn]struct{}
}

// New starts both listeners. Call Close when the test finishes.
func New(cfg Config) (*Server, error) {
	imapLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("fakemail: listen imap: %w", err)
	}
	smtpLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = imapLn.Close()
		return nil, fmt.Errorf("fakemail: listen smtp: %w", err)
	}
	s := &Server{cfg: cfg, imapLn: imapLn, smtpLn: smtpLn,
		conns: make(map[net.Conn]struct{}), idles: make(map[*imapConn]struct{}),
		boxes: newMailboxStore()}
	s.wg.Add(2)
	go s.acceptLoop(imapLn, s.handleIMAP)
	go s.acceptLoop(smtpLn, s.handleSMTP)
	return s, nil
}

// IMAPAddr and SMTPAddr return the host:port of each listener.
func (s *Server) IMAPAddr() string { return s.imapLn.Addr().String() }
func (s *Server) SMTPAddr() string { return s.smtpLn.Addr().String() }

// IDPayloads returns a copy of the argument lists received in ID commands.
func (s *Server) IDPayloads() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.ids...)
}

// SetMailboxCount changes the count later SELECTs report, which is how a test
// simulates mail arriving on a server without IDLE.
func (s *Server) SetMailboxCount(n uint32) {
	s.mu.Lock()
	s.count = n
	s.mu.Unlock()
}

// mailboxCount returns the current message count, defaulting to 3.
func (s *Server) mailboxCount() uint32 {
	s.mu.Lock()
	n := s.count
	s.mu.Unlock()
	if n == 0 {
		n = s.cfg.Mailbox
	}
	if n == 0 {
		n = 3
	}
	return n
}

// Close stops both listeners and every open connection.
func (s *Server) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	conns := make([]net.Conn, 0, len(s.conns))
	for conn := range s.conns {
		conns = append(conns, conn)
	}
	s.mu.Unlock()

	err := s.imapLn.Close()
	if smtpErr := s.smtpLn.Close(); err == nil {
		err = smtpErr
	}
	for _, conn := range conns {
		_ = conn.Close()
	}
	s.wg.Wait()
	return err
}

// acceptLoop serves one listener until it is closed.
func (s *Server) acceptLoop(ln net.Listener, handle func(net.Conn)) {
	defer s.wg.Done()
	for {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		if !s.track(conn) {
			_ = conn.Close()
			return
		}
		s.wg.Add(1)
		go func() {
			defer s.wg.Done()
			defer s.untrack(conn)
			defer conn.Close()
			handle(conn)
		}()
	}
}

// dropConnection reports whether this IMAP connection must be closed at once.
func (s *Server) dropConnection() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dropped >= s.cfg.DropAfter {
		return false
	}
	s.dropped++
	return true
}

// dropIdleConnection reports whether this IDLE command must be closed at once.
func (s *Server) dropIdleConnection() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.idleDropped >= s.cfg.DropOnIdle {
		return false
	}
	s.idleDropped++
	return true
}

// track registers a new connection and reports false once the server closed.
func (s *Server) track(conn net.Conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return false
	}
	s.conns[conn] = struct{}{}
	return true
}

func (s *Server) untrack(conn net.Conn) {
	s.mu.Lock()
	delete(s.conns, conn)
	s.mu.Unlock()
}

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
func (s *Server) trackIMAP() {
	s.statMu.Lock()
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

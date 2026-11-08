// Package fakemail provides an in-memory IMAP and SMTP server for tests.
//
// The IMAP side speaks the subset Unifold needs: greeting, CAPABILITY, LOGIN,
// ID (RFC 2971), SELECT, NOOP, IDLE and LOGOUT. go-imap v2's imapserver does not
// implement ID, yet the probe must prove Unifold answers NetEase's
// "Unsafe Login" by sending ID, so this double parses those commands itself.
// It also counts the connections it accepts, which is how the dual-connection
// tests prove an account never opens more than two at a time.
// Both servers listen on 127.0.0.1 with an ephemeral port and keep all state
// in memory: no TLS, no mailboxes, no files.
package fakemail

import (
	"bufio"
	"encoding/base64"
	"fmt"
	"net"
	"strings"
	"sync"
	"time"
)

// IMAPID is what Unifold sends in its RFC 2971 ID command.
const IMAPID = `("name" "Unifold" "version" "1.0.0" "vendor" "UnifoldProject")`

// serverID is the ID payload the fake server answers with. It must be a valid
// key/value list: go-imap v2 parses the untagged ID response.
const serverID = `("name" "fakemail" "version" "1.0.0" "vendor" "UnifoldProject")`

// Config describes the accounts and failure modes of a fake server.
type Config struct {
	Username string // accepted login name
	Password string // accepted password
	// RequireID makes LOGIN answer "Unsafe Login" until the client has sent
	// ID, mirroring NetEase's behaviour.
	RequireID bool
	// UnsafeLogin makes every LOGIN answer "Unsafe Login".
	UnsafeLogin bool
	// RejectAuth makes every LOGIN answer AUTHENTICATIONFAILED.
	RejectAuth bool
	// NoIDLE drops the IDLE extension from CAPABILITY, which forces clients to
	// fall back to polling.
	NoIDLE bool
	// Mailbox is the initial message count reported by SELECT. Zero means 3.
	Mailbox uint32
}

// Server is a running fake IMAP + SMTP pair.
type Server struct {
	cfg    Config
	imapLn net.Listener
	smtpLn net.Listener

	mu  sync.Mutex
	ids []string
	// count is the message count reported by SELECT; SetMailboxCount moves it.
	count  uint32
	closed bool
	conns  map[net.Conn]struct{}
	wg     sync.WaitGroup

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
		conns: make(map[net.Conn]struct{}), idles: make(map[*imapConn]struct{})}
	s.wg.Add(2)
	go s.acceptLoop(imapLn, s.handleIMAP)
	go s.acceptLoop(smtpLn, s.handleSMTP)
	return s, nil
}

// IMAPAddr returns the host:port of the IMAP listener.
func (s *Server) IMAPAddr() string { return s.imapLn.Addr().String() }

// SMTPAddr returns the host:port of the SMTP listener.
func (s *Server) SMTPAddr() string { return s.smtpLn.Addr().String() }

// IDPayloads returns a copy of the argument lists received in ID commands.
func (s *Server) IDPayloads() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.ids...)
}

// SetMailboxCount changes the message count reported by later SELECTs, which is
// how a test simulates mail arriving on a server without IDLE.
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
	for {
		s.statMu.Lock()
		got := s.idleStarts
		s.statMu.Unlock()
		if got >= n {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// NotifyIMAP sends an unsolicited EXISTS to every connection currently in
// IDLE, which is what a real server does when new mail arrives.
func (s *Server) NotifyIMAP() int {
	s.statMu.Lock()
	idle := make([]*imapConn, 0, len(s.idles))
	for c := range s.idles {
		idle = append(idle, c)
	}
	s.statMu.Unlock()
	for _, c := range idle {
		c.notify()
	}
	return len(idle)
}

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
	if idle {
		s.idleStarts++
		s.idles[c] = struct{}{}
	} else {
		delete(s.idles, c)
	}
	s.statMu.Unlock()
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

// imapConn is the per-connection IMAP state machine.
type imapConn struct {
	srv    *Server
	r      *bufio.Reader
	w      *bufio.Writer
	idSeen bool

	// wmu serialises writes so an unsolicited EXISTS can be pushed while the
	// connection is blocked in IDLE.
	wmu    sync.Mutex
	closed bool
}

func (s *Server) handleIMAP(raw net.Conn) {
	c := &imapConn{srv: s, r: bufio.NewReader(raw), w: bufio.NewWriter(raw)}
	s.trackIMAP()
	defer s.untrackIMAP(c)
	defer c.markClosed()
	c.reply("* OK [CAPABILITY " + s.capabilities() + "] Unifold fake IMAP ready")
	for {
		line, err := c.readLine()
		if err != nil {
			return
		}
		tag, command, rest, ok := splitCommand(line)
		if !ok {
			continue
		}
		switch command {
		case "CAPABILITY":
			c.reply("* CAPABILITY " + s.capabilities())
			c.reply(tag + " OK CAPABILITY completed")
		case "ID":
			c.recordID(rest)
			c.reply("* ID " + serverID)
			c.reply(tag + " OK ID completed")
		case "NOOP":
			c.reply(tag + " OK NOOP completed")
		case "SELECT", "EXAMINE":
			c.selectMailbox(tag, rest)
		case "IDLE":
			if !c.idle(tag) {
				return
			}
		case "LOGIN":
			c.login(tag, rest)
		case "LOGOUT":
			c.reply("* BYE Unifold fake IMAP logging out")
			c.reply(tag + " OK LOGOUT completed")
			return
		default:
			c.reply(tag + " BAD Unsupported command")
		}
	}
}

// capabilities is the CAPABILITY list this server advertises.
func (s *Server) capabilities() string {
	if s.cfg.NoIDLE {
		return "IMAP4rev1 ID"
	}
	return "IMAP4rev1 ID IDLE"
}

// selectMailbox answers SELECT/EXAMINE with the current message count.
func (c *imapConn) selectMailbox(tag, rest string) {
	name := strings.TrimSpace(rest)
	if name == "" {
		c.reply(tag + " BAD SELECT expects a mailbox name")
		return
	}
	c.reply(fmt.Sprintf("* %d EXISTS", c.srv.mailboxCount()))
	c.reply("* 0 RECENT")
	c.reply(`* FLAGS (\Seen \Answered \Flagged \Deleted \Draft)`)
	c.reply(`* OK [PERMANENTFLAGS (\Seen \Answered \Flagged \Deleted \Draft \*)] Flags permitted`)
	c.reply("* OK [UIDVALIDITY 1] UIDs valid")
	c.reply("* OK [UIDNEXT 4] Predicted next UID")
	c.reply(tag + " OK [READ-WRITE] SELECT completed")
}

// idle enters IDLE, waits for the client's DONE and reports whether the
// connection may keep serving commands.
func (c *imapConn) idle(tag string) bool {
	c.reply("+ idling")
	c.srv.markIdle(c, true)
	defer c.srv.markIdle(c, false)
	for {
		line, err := c.readLine()
		if err != nil {
			return false
		}
		// go-imap v2 sends "DONE" as its own line; tolerate a tagged form too.
		if strings.HasSuffix(strings.ToUpper(strings.TrimSpace(line)), "DONE") {
			c.reply(tag + " OK IDLE terminated")
			return true
		}
	}
}

// notify pushes an unsolicited EXISTS to a connection blocked in IDLE.
func (c *imapConn) notify() {
	c.reply(fmt.Sprintf("* %d EXISTS", c.srv.mailboxCount()))
}

func (c *imapConn) markClosed() {
	c.wmu.Lock()
	c.closed = true
	c.wmu.Unlock()
}

func (c *imapConn) login(tag, rest string) {
	args, ok := parseArguments(rest)
	if !ok || len(args) != 2 {
		c.reply(tag + " BAD LOGIN expects a username and a password")
		return
	}
	switch {
	case c.srv.cfg.UnsafeLogin || (c.srv.cfg.RequireID && !c.idSeen):
		c.reply(tag + " NO [UNAVAILABLE] Unsafe Login. Please contact kefu@188.com for help")
	case c.srv.cfg.RejectAuth ||
		args[0] != c.srv.cfg.Username || args[1] != c.srv.cfg.Password:
		c.reply(tag + " NO [AUTHENTICATIONFAILED] Authentication failed")
	default:
		c.reply(tag + " OK LOGIN completed")
	}
}

func (c *imapConn) recordID(rest string) {
	c.idSeen = true
	c.srv.mu.Lock()
	c.srv.ids = append(c.srv.ids, rest)
	c.srv.mu.Unlock()
}

func (c *imapConn) readLine() (string, error) {
	line, err := c.r.ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimRight(line, "\r\n"), nil
}

func (c *imapConn) reply(line string) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if c.closed {
		return
	}
	_, _ = c.w.WriteString(line + "\r\n")
	_ = c.w.Flush()
}

// handleSMTP implements just enough of RFC 5321 for the probe: greeting,
// EHLO, AUTH PLAIN and QUIT.
func (s *Server) handleSMTP(raw net.Conn) {
	r := bufio.NewReader(raw)
	w := bufio.NewWriter(raw)
	reply := func(line string) {
		_, _ = w.WriteString(line + "\r\n")
		_ = w.Flush()
	}
	reply("220 unifold fake SMTP ready")
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		fields := strings.Fields(line)
		if len(fields) == 0 {
			reply("500 5.5.2 Empty command")
			continue
		}
		switch strings.ToUpper(fields[0]) {
		case "EHLO", "HELO":
			reply("250-unifold fake SMTP")
			reply("250-AUTH PLAIN")
			reply("250 SIZE 10485760")
		case "AUTH":
			s.smtpAuth(r, reply, fields)
		case "QUIT":
			reply("221 2.0.0 Bye")
			return
		default:
			reply("502 5.5.2 Command not implemented")
		}
	}
}

func (s *Server) smtpAuth(r *bufio.Reader, reply func(string), fields []string) {
	if len(fields) < 2 || !strings.EqualFold(fields[1], "PLAIN") {
		reply("504 5.5.4 Unsupported authentication mechanism")
		return
	}
	encoded := ""
	if len(fields) > 2 {
		encoded = fields[2]
	} else {
		reply("334 ")
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		encoded = strings.TrimSpace(line)
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		reply("501 5.5.2 Malformed base64")
		return
	}
	parts := strings.Split(string(raw), "\x00")
	if s.cfg.RejectAuth || len(parts) != 3 ||
		parts[1] != s.cfg.Username || parts[2] != s.cfg.Password {
		reply("535 5.7.8 Authentication failed")
		return
	}
	reply("235 2.7.0 Authentication successful")
}

// splitCommand splits "T1 LOGIN ..." into its tag, upper-case command and the
// untouched argument text.
func splitCommand(line string) (tag, command, rest string, ok bool) {
	fields := strings.SplitN(strings.TrimSpace(line), " ", 3)
	if len(fields) < 2 {
		return "", "", "", false
	}
	rest = ""
	if len(fields) == 3 {
		rest = fields[2]
	}
	return fields[0], strings.ToUpper(fields[1]), rest, true
}

// parseArguments reads space separated IMAP strings (quoted, atom or NIL).
func parseArguments(input string) ([]string, bool) {
	var args []string
	input = strings.TrimSpace(input)
	for input != "" {
		switch input[0] {
		case '"':
			value, rest, ok := parseQuoted(input)
			if !ok {
				return nil, false
			}
			args = append(args, value)
			input = strings.TrimSpace(rest)
		case '(':
			return nil, false
		default:
			end := strings.IndexByte(input, ' ')
			if end < 0 {
				args = append(args, input)
				input = ""
			} else {
				args = append(args, input[:end])
				input = strings.TrimSpace(input[end+1:])
			}
		}
	}
	return args, len(args) > 0
}

// parseQuoted decodes a leading quoted string and returns the remainder.
func parseQuoted(input string) (value, rest string, ok bool) {
	var b strings.Builder
	for i := 1; i < len(input); i++ {
		switch input[i] {
		case '\\':
			if i+1 >= len(input) {
				return "", "", false
			}
			i++
			b.WriteByte(input[i])
		case '"':
			return b.String(), input[i+1:], true
		default:
			b.WriteByte(input[i])
		}
	}
	return "", "", false
}

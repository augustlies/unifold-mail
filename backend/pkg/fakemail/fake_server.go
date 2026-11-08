// Package fakemail provides an in-memory IMAP and SMTP server for tests.
//
// The IMAP side speaks the subset the connectivity probe needs: greeting,
// CAPABILITY, LOGIN, ID (RFC 2971) and LOGOUT. go-imap v2's imapserver does not
// implement ID, yet the probe must prove Unifold answers NetEase's
// "Unsafe Login" by sending ID, so this double parses those commands itself.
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
)

// IMAPID is what Unifold sends in its RFC 2971 ID command.
const IMAPID = `("name" "Unifold" "version" "1.0.0" "vendor" "UnifoldProject")`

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
}

// Server is a running fake IMAP + SMTP pair.
type Server struct {
	cfg    Config
	imapLn net.Listener
	smtpLn net.Listener

	mu     sync.Mutex
	ids    []string
	closed bool
	conns  map[net.Conn]struct{}
	wg     sync.WaitGroup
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
		conns: make(map[net.Conn]struct{})}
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
}

func (s *Server) handleIMAP(raw net.Conn) {
	c := &imapConn{srv: s, r: bufio.NewReader(raw), w: bufio.NewWriter(raw)}
	c.reply("* OK [CAPABILITY IMAP4rev1 ID] Unifold fake IMAP ready")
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
			c.reply("* CAPABILITY IMAP4rev1 ID")
			c.reply(tag + " OK CAPABILITY completed")
		case "ID":
			c.recordID(rest)
			c.reply("* ID " + IMAPID)
			c.reply(tag + " OK ID completed")
		case "NOOP":
			c.reply(tag + " OK NOOP completed")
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

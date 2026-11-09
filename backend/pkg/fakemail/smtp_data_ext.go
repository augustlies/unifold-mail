package fakemail

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
)

// This file extends the fake SMTP server from the M1 probe (greeting, EHLO,
// AUTH PLAIN, QUIT) to a full submission transaction: MAIL FROM, RCPT TO and
// DATA. Every accepted message is recorded in memory, so the send engine tests
// can assert on the envelope and on the raw RFC 5322 bytes without a network
// capture. The IMAP side records APPEND commands in the same store, which is
// how the "sent copy" tests prove that a Gmail/QQ account skips the upload
// while a NetEase or custom account performs it (docs/DECISIONS.md D-13).

// SentMessage is one message the fake SMTP server accepted through DATA.
type SentMessage struct {
	// From is the reverse path of MAIL FROM, without the angle brackets.
	From string
	// To holds the forward paths of every accepted RCPT TO, in order.
	To []string
	// Data is the raw RFC 5322 message exactly as it arrived after DATA.
	Data []byte
}

// AppendedMessage is one IMAP APPEND the fake server accepted.
type AppendedMessage struct {
	// Mailbox is the target mailbox name, unquoted.
	Mailbox string
	// Flags are the flags announced in the APPEND command, e.g. \Seen.
	Flags []string
	// Data is the raw RFC 5322 message carried by the literal.
	Data []byte
}

// smtpSession is the per-connection SMTP transaction state.
type smtpSession struct {
	from string
	to   []string
}

// smtpDataStore keeps the messages and APPENDs the fake server received. It has
// its own mutex so a test can read it while a connection is being served.
type smtpDataStore struct {
	mu       sync.Mutex
	messages []SentMessage
	appends  []AppendedMessage
}

// SentMessages returns a copy of every message accepted through DATA.
func (s *Server) SentMessages() []SentMessage {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	out := make([]SentMessage, 0, len(s.smtpData.messages))
	for _, msg := range s.smtpData.messages {
		copied := msg
		copied.To = append([]string(nil), msg.To...)
		copied.Data = append([]byte(nil), msg.Data...)
		out = append(out, copied)
	}
	return out
}

// SentCount returns how many messages the fake SMTP server accepted.
func (s *Server) SentCount() int {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	return len(s.smtpData.messages)
}

// AppendedMessages returns a copy of every IMAP APPEND the server accepted.
func (s *Server) AppendedMessages() []AppendedMessage {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	out := make([]AppendedMessage, 0, len(s.smtpData.appends))
	for _, msg := range s.smtpData.appends {
		copied := msg
		copied.Flags = append([]string(nil), msg.Flags...)
		copied.Data = append([]byte(nil), msg.Data...)
		out = append(out, copied)
	}
	return out
}

// AppendCount returns how many IMAP APPEND commands the server accepted.
func (s *Server) AppendCount() int {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	return len(s.smtpData.appends)
}

// recordSent stores one accepted message.
func (s *Server) recordSent(msg SentMessage) {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	s.smtpData.messages = append(s.smtpData.messages, msg)
}

// recordAppend stores one accepted APPEND.
func (s *Server) recordAppend(msg AppendedMessage) {
	s.smtpData.mu.Lock()
	defer s.smtpData.mu.Unlock()
	s.smtpData.appends = append(s.smtpData.appends, msg)
}

// handleSMTPData serves the submission commands of one SMTP connection. It
// returns false when the connection must be closed.
func (s *Server) handleSMTPData(r *bufio.Reader, reply func(string), fields []string, session *smtpSession) bool {
	switch strings.ToUpper(fields[0]) {
	case "MAIL":
		session.from = reversePathOf(fields)
		session.to = nil
		reply("250 2.1.0 Sender accepted")
	case "RCPT":
		recipient := reversePathOf(fields)
		if recipient == "" {
			reply("501 5.1.3 Malformed recipient")
			return true
		}
		session.to = append(session.to, recipient)
		reply("250 2.1.5 Recipient accepted")
	case "DATA":
		if session.from == "" || len(session.to) == 0 {
			reply("503 5.5.1 Need MAIL FROM and RCPT TO first")
			return true
		}
		reply("354 End data with <CR><LF>.<CR><LF>")
		data, ok := readSMTPData(r)
		if !ok {
			return false
		}
		s.recordSent(SentMessage{
			From: session.from,
			To:   append([]string(nil), session.to...),
			Data: data,
		})
		session.from, session.to = "", nil
		reply("250 2.0.0 Message accepted for delivery")
	case "RSET":
		session.from, session.to = "", nil
		reply("250 2.0.0 Reset state")
	case "NOOP":
		reply("250 2.0.0 OK")
	default:
		reply("502 5.5.2 Command not implemented")
	}
	return true
}

// reversePathOf extracts the address of "MAIL FROM:<a@b>" or "RCPT TO:<a@b>".
func reversePathOf(fields []string) string {
	for _, field := range fields[1:] {
		upper := strings.ToUpper(field)
		if !strings.HasPrefix(upper, "FROM:") && !strings.HasPrefix(upper, "TO:") {
			continue
		}
		value := strings.TrimSpace(field[strings.IndexByte(field, ':')+1:])
		if open := strings.IndexByte(value, '<'); open >= 0 {
			if close := strings.IndexByte(value[open:], '>'); close > 0 {
				return strings.TrimSpace(value[open+1 : open+close])
			}
		}
		return strings.TrimSpace(value)
	}
	return ""
}

// readSMTPData reads the message body up to the terminating "." line and
// undoes the dot-stuffing of RFC 5321 §4.5.2.
func readSMTPData(r *bufio.Reader) ([]byte, bool) {
	var b strings.Builder
	for {
		line, err := r.ReadString('\n')
		if err != nil && line == "" {
			return nil, false
		}
		trimmed := strings.TrimRight(line, "\r\n")
		if trimmed == "." {
			return []byte(b.String()), true
		}
		if strings.HasPrefix(trimmed, ".") {
			trimmed = trimmed[1:]
		}
		b.WriteString(trimmed)
		b.WriteString("\r\n")
		if err != nil {
			return nil, false
		}
	}
}

// handleAppend answers an IMAP APPEND command: it reads the optional flag list
// and the message literal, records the upload and answers APPENDUID when the
// server advertises UIDPLUS (RFC 4315).
func (c *imapConn) handleAppend(tag, rest string) {
	mailbox, flags, size, ok := splitAppendArgs(rest)
	if !ok {
		c.reply(tag + " BAD APPEND expects a mailbox, optional flags and a literal")
		return
	}
	c.reply("+ Ready for literal data")
	data := make([]byte, size)
	if _, err := io.ReadFull(c.r, data); err != nil {
		return
	}
	// The literal is followed by the rest of the command line, which is empty
	// for a plain APPEND.
	if _, err := c.readLine(); err != nil {
		return
	}
	uid := c.srv.AddMessage(mailbox, Message{Raw: data, Flags: flags})
	c.srv.recordAppend(AppendedMessage{Mailbox: mailbox, Flags: flags, Data: data})
	if !c.srv.cfg.NoUIDPlus {
		c.reply("* OK [APPENDUID 1 " + strconv.FormatUint(uint64(uid), 10) + "] APPEND completed")
	}
	c.reply(tag + " OK APPEND completed")
}

// splitAppendArgs parses `"Sent" (\Seen) {123}` into the mailbox, the flags and
// the literal size.
func splitAppendArgs(rest string) (mailbox string, flags []string, size int, ok bool) {
	rest = strings.TrimSpace(rest)
	if rest == "" {
		return "", nil, 0, false
	}
	if rest[0] == '"' {
		value, tail, parsed := parseQuoted(rest)
		if !parsed {
			return "", nil, 0, false
		}
		mailbox, rest = value, strings.TrimSpace(tail)
	} else {
		space := strings.IndexByte(rest, ' ')
		if space < 0 {
			return "", nil, 0, false
		}
		mailbox, rest = rest[:space], strings.TrimSpace(rest[space+1:])
	}
	if strings.HasPrefix(rest, "(") {
		close := strings.IndexByte(rest, ')')
		if close < 0 {
			return "", nil, 0, false
		}
		flags = parseFlagList(rest[:close+1])
		rest = strings.TrimSpace(rest[close+1:])
	}
	n, _, _, hasLiteral := parseTrailingLiteral(rest)
	if !hasLiteral {
		return "", nil, 0, false
	}
	return mailbox, flags, n, true
}

// AppendToMailbox uploads one message into a mailbox over a fresh IMAP
// connection, exactly as the sent-copy handler does for the providers that do
// not file the copy themselves. It returns the APPENDUID the server assigned.
func (s *Server) AppendToMailbox(ctx context.Context, mailbox string, flags []string, raw []byte) (uint32, error) {
	conn, err := net.Dial("tcp", s.imapLn.Addr().String())
	if err != nil {
		return 0, fmt.Errorf("fakemail: dial imap: %w", err)
	}
	defer func() { _ = conn.Close() }()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	r := bufio.NewReader(conn)
	if _, err := r.ReadString('\n'); err != nil {
		return 0, fmt.Errorf("fakemail: read greeting: %w", err)
	}
	write := func(line string) error {
		_, err := conn.Write([]byte(line + "\r\n"))
		return err
	}
	if err := write(`a1 LOGIN "` + s.cfg.Username + `" "` + s.cfg.Password + `"`); err != nil {
		return 0, fmt.Errorf("fakemail: login: %w", err)
	}
	if _, err := r.ReadString('\n'); err != nil {
		return 0, fmt.Errorf("fakemail: read login: %w", err)
	}
	command := "a2 APPEND " + quoteMailbox(mailbox)
	if len(flags) > 0 {
		command += " (" + strings.Join(flags, " ") + ")"
	}
	command += " {" + strconv.Itoa(len(raw)) + "}"
	if err := write(command); err != nil {
		return 0, fmt.Errorf("fakemail: append: %w", err)
	}
	if _, err := r.ReadString('\n'); err != nil {
		return 0, fmt.Errorf("fakemail: read continuation: %w", err)
	}
	if _, err := conn.Write(raw); err != nil {
		return 0, fmt.Errorf("fakemail: write literal: %w", err)
	}
	if err := write(""); err != nil {
		return 0, fmt.Errorf("fakemail: end literal: %w", err)
	}
	uid := uint32(0)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return 0, fmt.Errorf("fakemail: read append reply: %w", err)
		}
		if strings.HasPrefix(line, "* OK [APPENDUID ") {
			fields := strings.Fields(strings.TrimSuffix(strings.TrimPrefix(line, "* OK [APPENDUID "), "]\r\n"))
			if len(fields) == 2 {
				if parsed, convErr := strconv.ParseUint(fields[1], 10, 32); convErr == nil {
					uid = uint32(parsed)
				}
			}
		}
		if strings.HasPrefix(line, "a2 ") {
			if !strings.Contains(line, " OK") {
				return 0, fmt.Errorf("fakemail: append rejected: %s", strings.TrimSpace(line))
			}
			return uid, nil
		}
	}
}

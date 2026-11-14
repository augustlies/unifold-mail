package fakemail

import (
	"bufio"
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

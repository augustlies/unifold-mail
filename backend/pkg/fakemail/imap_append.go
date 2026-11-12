package fakemail

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
)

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
	// RFC 4315: APPENDUID rides on the tagged OK, where IMAP clients read it.
	if !c.srv.cfg.NoUIDPlus {
		c.reply(tag + " OK [APPENDUID 1 " + strconv.FormatUint(uint64(uid), 10) + "] APPEND completed")
		return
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
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return 0, fmt.Errorf("fakemail: read append reply: %w", err)
		}
		if !strings.HasPrefix(line, "a2 ") {
			continue
		}
		if !strings.HasPrefix(line, "a2 OK") {
			return 0, fmt.Errorf("fakemail: append rejected: %s", strings.TrimSpace(line))
		}
		uid := uint32(0)
		if rest, ok := strings.CutPrefix(line, "a2 OK [APPENDUID "); ok {
			if end := strings.IndexByte(rest, ']'); end > 0 {
				if fields := strings.Fields(rest[:end]); len(fields) == 2 {
					if parsed, convErr := strconv.ParseUint(fields[1], 10, 32); convErr == nil {
						uid = uint32(parsed)
					}
				}
			}
		}
		return uid, nil
	}
}

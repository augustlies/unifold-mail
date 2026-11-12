package fakemail

import (
	"bufio"
	"fmt"
	"net"
	"strings"
	"sync"
)

// imapConn is the per-connection IMAP state machine; wmu serialises writes so
// an unsolicited EXISTS can be pushed while the connection sits in IDLE.
type imapConn struct {
	srv    *Server
	raw    net.Conn
	r      *bufio.Reader
	w      *bufio.Writer
	idSeen bool
	wmu    sync.Mutex
	closed bool
	// mu guards selected, the mailbox of the last SELECT.
	mu       sync.Mutex
	selected string
}

// capabilities is the CAPABILITY list this server advertises.
func (s *Server) capabilities() string {
	caps := []string{"IMAP4rev1", "ID"}
	if !s.cfg.NoIDLE {
		caps = append(caps, "IDLE")
	}
	if !s.cfg.NoCondStore {
		if s.cfg.QResync {
			caps = append(caps, "QRESYNC")
		} else {
			caps = append(caps, "CONDSTORE")
		}
	}
	caps = append(caps, s.writeCapabilities()...)
	return strings.Join(caps, " ")
}

// handleIMAP serves one IMAP connection until the client logs out or the
// connection dies.
func (s *Server) handleIMAP(raw net.Conn) {
	c := &imapConn{srv: s, raw: raw, r: bufio.NewReader(raw), w: bufio.NewWriter(raw)}
	s.trackIMAP(c)
	defer s.untrackIMAP(c)
	defer c.markClosed()
	if s.cfg.SilentGreeting {
		_, _ = c.readLine()
		return
	}
	c.reply("* OK [CAPABILITY " + s.capabilities() + "] Unifold fake IMAP ready")
	if s.dropConnection() {
		return
	}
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
			if s.takeSelectDrop() {
				return
			}
			c.handleSelect(tag, rest)
		case "LIST":
			c.handleList(tag, rest)
		case "UID":
			c.handleUID(tag, rest)
		case "EXPUNGE":
			c.handleExpunge(tag)
		case "COPY":
			c.handleCopy(tag, rest)
		case "MOVE":
			c.handleMove(tag, rest)
		case "APPEND":
			c.handleAppend(tag, rest)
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

// handleUID dispatches the UID subcommands the sync engine sends.
func (c *imapConn) handleUID(tag, rest string) {
	fields := strings.SplitN(strings.TrimSpace(rest), " ", 2)
	sub := strings.ToUpper(fields[0])
	args := ""
	if len(fields) == 2 {
		args = fields[1]
	}
	switch sub {
	case "SEARCH":
		c.handleUIDSearch(tag, args)
	case "FETCH":
		c.handleUIDFetch(tag, args)
	default:
		if !c.handleUIDWrite(tag, sub, args) {
			c.reply(tag + " BAD Unsupported UID command")
		}
	}
}

// selectMailbox answers SELECT/EXAMINE with the current message count.
func (c *imapConn) selectMailbox(tag, rest string) {
	if strings.TrimSpace(rest) == "" {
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
	if c.srv.dropIdleConnection() {
		return false
	}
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

// login answers LOGIN, reproducing NetEase's "Unsafe Login" and a rejected
// credential.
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

// replyLiterals sends one FETCH response whose BODY[...] items are IMAP
// literals. A body section carries CRLF, which a quoted string cannot hold, so
// each value is announced as {n} and written verbatim; a FETCH of several
// sections carries one name and literal per section.
func (c *imapConn) replyLiterals(prefix string, sections []bodySection) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if c.closed {
		return
	}
	_, _ = c.w.WriteString(prefix)
	for _, section := range sections {
		_, _ = fmt.Fprintf(c.w, " %s {%d}\r\n", section.name, len(section.body))
		_, _ = c.w.WriteString(section.body)
	}
	_, _ = c.w.WriteString(")\r\n")
	_ = c.w.Flush()
}

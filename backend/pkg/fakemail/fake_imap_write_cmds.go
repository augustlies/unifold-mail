package fakemail

import (
	"fmt"
	"strconv"
	"strings"
)

// This file implements the IMAP write commands the action executor needs:
// UID STORE, UID COPY, UID MOVE, UID EXPUNGE, UID SEARCH DELETED and EXPUNGE.
// The MOVE and UIDPLUS extensions are switchable through Config, so a test can
// reproduce a modern cloud mailbox, a UIDPLUS-only server and an old school
// server that supports neither (docs/DECISIONS.md D-15).

// writeCapabilities returns the extension capabilities this server advertises.
func (s *Server) writeCapabilities() []string {
	var caps []string
	if !s.cfg.NoMove {
		caps = append(caps, "MOVE")
	}
	if !s.cfg.NoUIDPlus {
		caps = append(caps, "UIDPLUS")
	}
	return caps
}

// handleUIDWrite dispatches the UID subcommands that change the mailbox. It
// reports false when sub is not a write command, so the read-only dispatcher
// can answer it.
func (c *imapConn) handleUIDWrite(tag, sub, args string) bool {
	switch sub {
	case "STORE":
		c.handleUIDStore(tag, args)
	case "COPY":
		c.handleUIDCopy(tag, args)
	case "MOVE":
		c.handleUIDMove(tag, args)
	case "EXPUNGE":
		c.handleUIDExpunge(tag, args)
	default:
		return false
	}
	return true
}

// handleUIDStore applies a flag change to the UIDs of the selected mailbox.
func (c *imapConn) handleUIDStore(tag, rest string) {
	uidSet, op, flags, ok := splitStoreArgs(rest)
	if !ok {
		c.reply(tag + " BAD UID STORE expects a uid set, an item and a flag list")
		return
	}
	uids, ok := parseUIDSet(uidSet)
	if !ok {
		c.reply(tag + " BAD UID STORE expects a valid uid set")
		return
	}
	c.srv.boxes.storeFlags(c.selectedMailbox(), uids, op, flags)
	c.srv.rec.recordStoreDeleted(flags)
	c.reply(tag + " OK STORE completed")
}

// handleUIDCopy copies the UIDs into another mailbox and answers COPYUID when
// the server advertises UIDPLUS (RFC 4315).
func (c *imapConn) handleUIDCopy(tag, rest string) {
	uidSet, mailbox, ok := splitTwoArgs(rest)
	if !ok {
		c.reply(tag + " BAD UID COPY expects a uid set and a mailbox")
		return
	}
	uids, ok := parseUIDSet(uidSet)
	if !ok {
		c.reply(tag + " BAD UID COPY expects a valid uid set")
		return
	}
	c.copyUIDs(tag, "COPY", uids, mailbox)
}

// handleCopy answers the sequence-number COPY go-imap sends when the caller
// passes a sequence set instead of a UID set.
func (c *imapConn) handleCopy(tag, rest string) {
	seqSet, mailbox, ok := splitTwoArgs(rest)
	if !ok {
		c.reply(tag + " BAD COPY expects a sequence set and a mailbox")
		return
	}
	uids, ok := c.srv.boxes.uidsOfSequences(c.selectedMailbox(), seqSet)
	if !ok {
		c.reply(tag + " BAD COPY expects a valid sequence set")
		return
	}
	c.copyUIDs(tag, "COPY", uids, mailbox)
}

// handleMove answers the sequence-number MOVE of a non-UID caller.
func (c *imapConn) handleMove(tag, rest string) {
	if c.srv.cfg.NoMove {
		c.reply(tag + " BAD MOVE is not supported by this server")
		return
	}
	seqSet, mailbox, ok := splitTwoArgs(rest)
	if !ok {
		c.reply(tag + " BAD MOVE expects a sequence set and a mailbox")
		return
	}
	uids, ok := c.srv.boxes.uidsOfSequences(c.selectedMailbox(), seqSet)
	if !ok {
		c.reply(tag + " BAD MOVE expects a valid sequence set")
		return
	}
	c.moveUIDs(tag, uids, mailbox)
}

// copyUIDs copies the given UIDs and answers COPYUID when UIDPLUS is on.
func (c *imapConn) copyUIDs(tag, command string, uids []uint32, mailbox string) {
	if c.srv.takeCopyFailure() {
		c.reply(tag + " NO [UNAVAILABLE] " + command + " failed, try again later")
		return
	}
	c.srv.rec.recordCopy()
	srcUIDs, dstUIDs, uidValidity, ok := c.srv.boxes.copyMessages(c.selectedMailbox(), mailbox, uids)
	if !ok {
		c.reply(tag + " NO [TRYCREATE] COPY failed: no such mailbox")
		return
	}
	if !c.srv.cfg.NoUIDPlus && len(dstUIDs) > 0 {
		c.reply(fmt.Sprintf("* OK [COPYUID %d %s %s] %s completed",
			uidValidity, formatUIDList(srcUIDs), formatUIDList(dstUIDs), command))
	}
	c.reply(tag + " OK " + command + " completed")
}

// handleUIDMove moves the UIDs when the server advertises MOVE (RFC 6851).
func (c *imapConn) handleUIDMove(tag, rest string) {
	if c.srv.cfg.NoMove {
		c.reply(tag + " BAD UID MOVE is not supported by this server")
		return
	}
	uidSet, mailbox, ok := splitTwoArgs(rest)
	if !ok {
		c.reply(tag + " BAD UID MOVE expects a uid set and a mailbox")
		return
	}
	uids, ok := parseUIDSet(uidSet)
	if !ok {
		c.reply(tag + " BAD UID MOVE expects a valid uid set")
		return
	}
	c.moveUIDs(tag, uids, mailbox)
}

// moveUIDs copies the UIDs into mailbox and expunges them from the source.
func (c *imapConn) moveUIDs(tag string, uids []uint32, mailbox string) {
	if c.srv.takeCopyFailure() {
		c.reply(tag + " NO [UNAVAILABLE] MOVE failed, try again later")
		return
	}
	srcUIDs, dstUIDs, uidValidity, ok := c.srv.boxes.copyMessages(c.selectedMailbox(), mailbox, uids)
	if !ok {
		c.reply(tag + " NO [TRYCREATE] MOVE failed: no such mailbox")
		return
	}
	c.srv.rec.recordMove()
	c.srv.boxes.removeUIDs(c.selectedMailbox(), uids)
	if !c.srv.cfg.NoUIDPlus && len(dstUIDs) > 0 {
		c.reply(fmt.Sprintf("* OK [COPYUID %d %s %s] MOVE completed",
			uidValidity, formatUIDList(srcUIDs), formatUIDList(dstUIDs)))
	}
	c.reply(tag + " OK MOVE completed")
}

// handleUIDExpunge removes the \Deleted messages of the given UIDs (RFC 4315).
func (c *imapConn) handleUIDExpunge(tag, rest string) {
	if c.srv.cfg.NoUIDPlus {
		c.reply(tag + " BAD UID EXPUNGE is not supported by this server")
		return
	}
	uids, ok := parseUIDSet(rest)
	if !ok {
		c.reply(tag + " BAD UID EXPUNGE expects a uid set")
		return
	}
	c.srv.boxes.expungeUIDs(c.selectedMailbox(), uids)
	c.srv.rec.recordUIDExpunge()
	c.reply(tag + " OK EXPUNGE completed")
}

// handleExpunge removes every \Deleted message of the selected mailbox.
func (c *imapConn) handleExpunge(tag string) {
	c.srv.boxes.expungeDeleted(c.selectedMailbox())
	c.srv.rec.recordExpunge()
	c.reply(tag + " OK EXPUNGE completed")
}

// handleUIDSearchDeleted answers the DELETED criterion of UID SEARCH, which the
// Level 3 fallback uses to detect \Deleted messages marked by another client.
func (c *imapConn) handleUIDSearchDeleted(tag string) {
	uids := c.srv.boxes.deletedUIDs(c.selectedMailbox())
	parts := make([]string, 0, len(uids))
	for _, uid := range uids {
		parts = append(parts, strconv.FormatUint(uint64(uid), 10))
	}
	c.reply("* SEARCH " + strings.Join(parts, " "))
	c.reply(tag + " OK SEARCH completed")
}

// isDeletedSearch reports whether a UID SEARCH criteria is the bare DELETED
// criterion the Level 3 fallback sends.
func isDeletedSearch(criteria string) bool {
	fields := strings.Fields(strings.ToUpper(criteria))
	return len(fields) == 1 && fields[0] == "DELETED"
}

// splitStoreArgs parses "1,2 +FLAGS.SILENT (\Seen)" into its three parts.
func splitStoreArgs(rest string) (uidSet, op string, flags []string, ok bool) {
	fields := strings.SplitN(strings.TrimSpace(rest), " ", 3)
	if len(fields) != 3 {
		return "", "", nil, false
	}
	op = strings.ToUpper(strings.TrimSpace(fields[1]))
	if !strings.HasPrefix(op, "+FLAGS") && !strings.HasPrefix(op, "-FLAGS") &&
		!strings.HasPrefix(op, "FLAGS") {
		return "", "", nil, false
	}
	flags = parseFlagList(fields[2])
	if len(flags) == 0 {
		return "", "", nil, false
	}
	return fields[0], op, flags, true
}

// parseFlagList reads "(\Seen \Flagged)" into its flag names.
func parseFlagList(raw string) []string {
	raw = strings.TrimSpace(raw)
	raw = strings.TrimSuffix(strings.TrimPrefix(raw, "("), ")")
	var flags []string
	for _, field := range strings.Fields(raw) {
		if field != "" {
			flags = append(flags, field)
		}
	}
	return flags
}

// splitTwoArgs parses "1:3 \"Archive\"" into the uid set and the mailbox name.
func splitTwoArgs(rest string) (uidSet, mailbox string, ok bool) {
	rest = strings.TrimSpace(rest)
	space := strings.IndexByte(rest, ' ')
	if space < 0 {
		return "", "", false
	}
	uidSet = strings.TrimSpace(rest[:space])
	mailbox = unquoteMailbox(strings.TrimSpace(rest[space+1:]))
	if uidSet == "" || mailbox == "" {
		return "", "", false
	}
	return uidSet, mailbox, true
}

// formatUIDList renders UIDs as the comma separated list COPYUID carries.
func formatUIDList(uids []uint32) string {
	parts := make([]string, 0, len(uids))
	for _, uid := range uids {
		parts = append(parts, strconv.FormatUint(uint64(uid), 10))
	}
	return strings.Join(parts, ",")
}

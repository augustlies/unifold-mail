package fakemail

import (
	"fmt"
	"strconv"
	"strings"

	"golang.org/x/text/encoding/simplifiedchinese"
)

// This file implements the read-only mailbox commands the sync engine needs:
// LIST, SELECT, UID SEARCH and UID FETCH. Everything is answered from the
// in-memory mailboxStore, so a test can seed a Gmail label layout or a GBK
// message and assert on what the engine stored.

// handleList answers LIST "" "*" with the registered mailboxes and their
// SPECIAL-USE attributes.
func (c *imapConn) handleList(tag, rest string) {
	if strings.Contains(strings.ToUpper(rest), "SPECIAL-USE") {
		c.reply(`* LIST (\Subscribed) "/" "INBOX"`)
	}
	for _, box := range c.srv.boxes.list() {
		attrs := box.Attrs
		if len(attrs) == 0 {
			attrs = []string{`\HasNoChildren`}
		}
		c.reply(fmt.Sprintf(`* LIST (%s) "/" %s`, strings.Join(attrs, " "), quoteMailbox(box.Name)))
	}
	c.reply(tag + " OK LIST completed")
}

// handleSelect answers SELECT/EXAMINE from the mailbox store, falling back to
// the legacy counters when the mailbox was never registered.
func (c *imapConn) handleSelect(tag, rest string) {
	raw := strings.TrimSpace(rest)
	if idx := strings.Index(raw, " ("); idx >= 0 {
		raw = strings.TrimSpace(raw[:idx])
	}
	name := unquoteMailbox(raw)
	box := c.srv.boxes.mailbox(name)
	if box == nil {
		c.selectMailbox(tag, rest)
		return
	}
	c.mu.Lock()
	c.selected = name
	c.mu.Unlock()
	c.reply(fmt.Sprintf("* %d EXISTS", len(box.Messages)))
	c.reply("* 0 RECENT")
	c.reply(`* FLAGS (\Seen \Answered \Flagged \Deleted \Draft)`)
	c.reply(`* OK [PERMANENTFLAGS (\Seen \Answered \Flagged \Deleted \Draft \*)] Flags permitted`)
	c.reply(fmt.Sprintf("* OK [UIDVALIDITY %d] UIDs valid", box.UIDValidity))
	c.reply(fmt.Sprintf("* OK [UIDNEXT %d] Predicted next UID", c.srv.boxes.uidNextOf(name)))
	if !c.srv.cfg.NoCondStore {
		c.reply(fmt.Sprintf("* OK [HIGHESTMODSEQ %d] Highest", c.srv.boxes.highestModSeqOf(name)))
	}
	c.reply(tag + " OK [READ-WRITE] SELECT completed")
}

// handleUIDSearch answers UID SEARCH with the matching UIDs.
func (c *imapConn) handleUIDSearch(tag, rest string) {
	criteria, ok := readCommandLiterals(c.r, rest, c.reply)
	if !ok {
		return
	}
	if c.srv.cfg.RejectCharset && strings.Contains(strings.ToUpper(criteria), "CHARSET") {
		c.reply(tag + " NO [BADCHARSET] UTF-8 search is not supported")
		return
	}
	if c.srv.cfg.RejectText && strings.Contains(strings.ToUpper(criteria), "TEXT") {
		c.reply(tag + " NO [BADCHARSET] TEXT search is not supported")
		return
	}
	name := c.selectedMailbox()
	uids := c.srv.boxes.search(name, criteria)
	parts := make([]string, 0, len(uids))
	for _, uid := range uids {
		parts = append(parts, strconv.FormatUint(uint64(uid), 10))
	}
	c.reply("* SEARCH " + strings.Join(parts, " "))
	c.reply(tag + " OK SEARCH completed")
}

// handleUIDFetch answers UID FETCH for the data items the engine requests:
// UID, FLAGS, INTERNALDATE, RFC822.SIZE, ENVELOPE, BODYSTRUCTURE and
// BODY.PEEK[...] sections (whole message, header fields or a part).
func (c *imapConn) handleUIDFetch(tag, rest string) {
	uidSet, items, changedSince, ok := splitFetchArgs(rest)
	if !ok {
		c.reply(tag + " BAD UID FETCH expects a uid set and items")
		return
	}
	name := c.selectedMailbox()
	includeModSeq := strings.Contains(items, "MODSEQ") || (changedSince > 0 && !c.srv.cfg.NoCondStore)
	for _, msg := range c.srv.boxes.messages(name, rest, uidSet, changedSince) {
		prefix, body, ok := fetchResponse(msg, items, includeModSeq)
		if ok {
			c.replyLiteral(prefix, body)
			continue
		}
		c.reply(prefix)
	}
	c.reply(tag + " OK FETCH completed")
}

// selectedMailbox returns the mailbox of the current SELECT, defaulting to INBOX.
func (c *imapConn) selectedMailbox() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.selected == "" {
		return "INBOX"
	}
	return c.selected
}

// splitFetchArgs parses "1:3 (UID FLAGS ...) (CHANGEDSINCE 5)" into the UID
// list, the upper-cased item list and the optional CHANGEDSINCE mod-sequence.
func splitFetchArgs(rest string) ([]uint32, string, uint64, bool) {
	rest = strings.TrimSpace(rest)
	open := strings.IndexByte(rest, '(')
	if open < 0 {
		return nil, "", 0, false
	}
	uids, ok := parseUIDSet(rest[:open])
	if !ok {
		return nil, "", 0, false
	}
	tail := strings.ToUpper(strings.TrimSpace(rest[open:]))
	var changedSince uint64
	if idx := strings.Index(tail, "(CHANGEDSINCE "); idx >= 0 {
		modPart := strings.TrimSpace(tail[idx+len("(CHANGEDSINCE "):])
		if end := strings.IndexByte(modPart, ')'); end >= 0 {
			changedSince, _ = strconv.ParseUint(strings.TrimSpace(modPart[:end]), 10, 64)
		}
		tail = strings.TrimSpace(tail[:idx])
	}
	items := strings.TrimSuffix(strings.TrimPrefix(tail, "("), ")")
	return uids, items, changedSince, true
}

// parseUIDSet expands "1,3:5" into the UID list it denotes. A trailing ":*"
// appends a zero sentinel so the caller matches every UID >= start.
func parseUIDSet(raw string) ([]uint32, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, false
	}
	var uids []uint32
	for _, chunk := range strings.Split(raw, ",") {
		chunk = strings.TrimSpace(chunk)
		if chunk == "" {
			continue
		}
		if colon := strings.IndexByte(chunk, ':'); colon >= 0 {
			left, right := strings.TrimSpace(chunk[:colon]), strings.TrimSpace(chunk[colon+1:])
			start, err1 := strconv.ParseUint(left, 10, 32)
			if err1 != nil {
				return nil, false
			}
			if right == "*" {
				uids = append(uids, uint32(start), 0)
				continue
			}
			stop, err2 := strconv.ParseUint(right, 10, 32)
			if err2 != nil || stop < start {
				return nil, false
			}
			for uid := start; uid <= stop; uid++ {
				uids = append(uids, uint32(uid))
			}
			continue
		}
		uid, err := strconv.ParseUint(chunk, 10, 32)
		if err != nil {
			return nil, false
		}
		uids = append(uids, uint32(uid))
	}
	return uids, len(uids) > 0
}

// fetchResponse renders one untagged FETCH response for the requested items. It
// returns the response prefix and, when a body section was requested, the bytes
// of that section, which the caller sends as an IMAP literal.
func fetchResponse(msg Message, items string, includeModSeq bool) (prefix, literal string, hasLiteral bool) {
	var b strings.Builder
	b.WriteString(fmt.Sprintf("* %d FETCH (UID %d", msg.UID, msg.UID))
	if strings.Contains(items, "FLAGS") {
		b.WriteString(" FLAGS (" + strings.Join(msg.Flags, " ") + ")")
	}
	if includeModSeq && msg.ModSeq > 0 {
		b.WriteString(fmt.Sprintf(" MODSEQ (%d)", msg.ModSeq))
	}
	if strings.Contains(items, "INTERNALDATE") {
		b.WriteString(` INTERNALDATE "` + msg.Date + `"`)
	}
	if strings.Contains(items, "RFC822.SIZE") {
		b.WriteString(fmt.Sprintf(" RFC822.SIZE %d", len(msg.Raw)))
	}
	if strings.Contains(items, "ENVELOPE") {
		b.WriteString(" ENVELOPE " + envelopeOf(msg))
	}
	if strings.Contains(items, "BODYSTRUCTURE") {
		b.WriteString(" BODYSTRUCTURE " + bodyStructureOf(msg))
	}
	for _, section := range bodySections(msg, items) {
		b.WriteString(" " + section.name)
		return b.String(), section.body, true
	}
	b.WriteString(")")
	return b.String(), "", false
}

func envelopeOf(msg Message) string {
	from := addressListOf(msg.From)
	to := addressListOf(msg.To)
	return fmt.Sprintf(`("%s" %s %s %s %s %s %s %s %s %s)`,
		msg.Date, quoteNString(msg.Subject), from, from, from, to, to, to,
		quoteNString("<parent@example.com>"), quoteNString(messageIDOf(msg)))
}

func messageIDOf(msg Message) string {
	for _, line := range strings.Split(string(msg.Raw), "\n") {
		line = strings.TrimRight(line, "\r")
		if len(line) >= 11 && strings.EqualFold(line[:11], "Message-ID:") {
			if v := strings.TrimSpace(line[11:]); v != "" {
				return v
			}
		}
	}
	return fmt.Sprintf("<msg-%d@example.com>", msg.UID)
}

// addressOf renders "Name <addr>" as an ENVELOPE address list.
func addressOf(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "NIL"
	}
	name, addr := "", raw
	if open := strings.IndexByte(raw, '<'); open >= 0 {
		name = strings.TrimSpace(raw[:open])
		addr = strings.Trim(strings.TrimSpace(raw[open:]), "<>")
	}
	at := strings.LastIndexByte(addr, '@')
	if at < 0 {
		return "NIL"
	}
	return fmt.Sprintf("((%s NIL %s %s))", quoteNString(name),
		quoteNString(addr[:at]), quoteNString(addr[at+1:]))
}

// addressListOf renders an ENVELOPE address list, which is a parenthesised list
// of address structures, or NIL when the header is absent.
func addressListOf(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return "NIL"
	}
	return addressOf(raw)
}

// bodyStructureOf renders a BODYSTRUCTURE for the message. A message whose raw
// bytes carry a Content-Type with a filename is reported as a multipart with a
// text part and one attachment, which is what the sync tests need.
func bodyStructureOf(msg Message) string {
	raw := strings.ToLower(string(msg.Raw))
	if !strings.Contains(raw, "multipart/mixed") {
		return `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" ` +
			strconv.Itoa(len(msg.Raw)) + ` 1 NIL NIL NIL NIL)`
	}
	return `(("TEXT" "PLAIN" ("CHARSET" "GBK") NIL NIL "BASE64" 4096 20 NIL NIL NIL NIL)` +
		`("APPLICATION" "PDF" ("NAME" "=?GBK?B?MjAyNMTqtsjAzc7xus/NrC5wZGY=?=") NIL NIL "BASE64" 51200 NIL ` +
		`("ATTACHMENT" ("FILENAME" "=?GBK?B?MjAyNMTqtsjAzc7xus/NrC5wZGY=?=")) NIL NIL) "MIXED")`
}

// bodySection is one requested BODY[...] item: the response name and the bytes
// the fake server answers with.
type bodySection struct {
	name string
	body string
}

func bodySections(msg Message, items string) []bodySection {
	var out []bodySection
	for _, item := range splitItems(items) {
		if !strings.HasPrefix(item, "BODY") {
			continue
		}
		open := strings.IndexByte(item, '[')
		closeIdx := strings.LastIndexByte(item, ']')
		if open < 0 || closeIdx < open {
			continue
		}
		section := item[open+1 : closeIdx]
		out = append(out, bodySection{
			name: "BODY[" + section + "]",
			body: sectionBody(msg, section),
		})
	}
	return out
}

// splitItems splits a FETCH item list on spaces that are outside brackets.
func splitItems(items string) []string {
	var out []string
	depth, start := 0, 0
	for i := 0; i < len(items); i++ {
		switch items[i] {
		case '[':
			depth++
		case ']':
			depth--
		case ' ':
			if depth == 0 {
				out = append(out, items[start:i])
				start = i + 1
			}
		}
	}
	if start < len(items) {
		out = append(out, items[start:])
	}
	return out
}

// sectionBody returns the bytes of one BODY[...] section.
func sectionBody(msg Message, section string) string {
	upper := strings.ToUpper(section)
	switch {
	case strings.HasPrefix(upper, "HEADER.FIELDS"):
		return "Message-ID: " + messageIDOf(msg) + "\r\n" +
			"In-Reply-To: <parent@example.com>\r\n" +
			"References: <parent@example.com>\r\n\r\n"
	case strings.HasPrefix(upper, "HEADER"):
		return "Subject: preview\r\n\r\n"
	default:
		return gbkText("增值税电子普通发票通知 价税合计 人民币壹佰元整")
	}
}

// gbkText encodes text as GBK, falling back to the UTF-8 bytes when the
// encoding fails so a test never sees an empty body.
func gbkText(text string) string {
	encoded, err := simplifiedchinese.GBK.NewEncoder().String(text)
	if err != nil {
		return text
	}
	return encoded
}

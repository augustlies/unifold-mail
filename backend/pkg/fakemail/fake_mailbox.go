package fakemail

import (
	"sort"
	"strings"
	"sync"
)

// Mailbox is one in-memory IMAP mailbox: its SPECIAL-USE attributes, its
// UIDVALIDITY and the messages it holds. The sync tests use it to reproduce a
// Gmail label layout (INBOX plus [Gmail]/All Mail and [Gmail]/Important) and a
// plain provider layout.
type Mailbox struct {
	Name        string
	Attrs       []string
	UIDValidity uint32
	Messages    []*Message
}

// Message is one stored message. Raw is the complete RFC 5322 message, which is
// what BODY[...] fetches return; the fake server parses nothing, so a test can
// put GBK bytes in it and prove the engine transcodes them.
type Message struct {
	UID     uint32
	Flags   []string
	Raw     []byte
	ModSeq  uint64
	Date    string // INTERNALDATE, e.g. "08-Nov-2026 10:00:00 +0800"
	Subject string // ENVELOPE subject, already decoded
	From    string // ENVELOPE from, "Name <addr>"
	To      string // ENVELOPE to, "Name <addr>"
}

// mailboxStore is the mailbox set of one fake server. It is guarded by its own
// mutex so a test can seed mail while a connection is being served.
type mailboxStore struct {
	mu        sync.Mutex
	boxes     map[string]*Mailbox
	order     []string
	uidNext   map[string]uint32
	modSeq    uint64
	selects   int
	searches  int
	fetches   int
	lastFetch string
}

func newMailboxStore() *mailboxStore {
	return &mailboxStore{boxes: make(map[string]*Mailbox), uidNext: make(map[string]uint32)}
}

// AddMailbox registers a mailbox; adding an existing name is a no-op.
func (s *Server) AddMailbox(name string, attrs []string, uidValidity uint32) {
	s.boxes.mu.Lock()
	defer s.boxes.mu.Unlock()
	s.boxes.add(name, attrs, uidValidity)
}

func (m *mailboxStore) add(name string, attrs []string, uidValidity uint32) *Mailbox {
	if box, ok := m.boxes[name]; ok {
		return box
	}
	if uidValidity == 0 {
		uidValidity = 1
	}
	box := &Mailbox{Name: name, Attrs: attrs, UIDValidity: uidValidity}
	m.boxes[name] = box
	m.order = append(m.order, name)
	m.uidNext[name] = 1
	return box
}

// AddMessage appends one message to a mailbox and returns its UID.
func (s *Server) AddMessage(mailbox string, msg Message) uint32 {
	s.boxes.mu.Lock()
	defer s.boxes.mu.Unlock()
	return s.boxes.append(mailbox, msg)
}

func (m *mailboxStore) append(mailbox string, msg Message) uint32 {
	box := m.add(mailbox, nil, 0)
	uid := m.uidNext[mailbox]
	m.uidNext[mailbox] = uid + 1
	m.modSeq++
	msg.UID = uid
	msg.ModSeq = m.modSeq
	if msg.Date == "" {
		msg.Date = "08-Nov-2026 10:00:00 +0800"
	}
	box.Messages = append(box.Messages, &msg)
	return uid
}

// list returns the mailboxes in registration order.
func (m *mailboxStore) list() []Mailbox {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Mailbox, 0, len(m.order))
	for _, name := range m.order {
		if box, ok := m.boxes[name]; ok {
			out = append(out, *box)
		}
	}
	return out
}

// mailbox returns one mailbox by name.
func (m *mailboxStore) mailbox(name string) *Mailbox {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.boxes[name]
}

// uidNextOf returns the UIDNEXT of one mailbox.
func (m *mailboxStore) uidNextOf(name string) uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	if next, ok := m.uidNext[name]; ok {
		return next
	}
	return 1
}

// search returns the UIDs of one mailbox matching the criteria the engine sends:
// an optional SINCE date and an optional UID range. The criteria string is the
// raw argument list of the UID SEARCH command.
func (m *mailboxStore) search(name, criteria string) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.searches++
	box, ok := m.boxes[name]
	if !ok {
		return nil
	}
	since := parseSince(criteria)
	uids := make([]uint32, 0, len(box.Messages))
	for _, msg := range box.Messages {
		if since != "" && !dateOnOrAfter(msg.Date, since) {
			continue
		}
		uids = append(uids, msg.UID)
	}
	sort.Slice(uids, func(i, j int) bool { return uids[i] < uids[j] })
	return uids
}

// messages returns the messages of one mailbox whose UID is in the set.
func (m *mailboxStore) messages(name string, uids []uint32) []Message {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[name]
	if !ok {
		return nil
	}
	want := make(map[uint32]bool, len(uids))
	for _, uid := range uids {
		want[uid] = true
	}
	out := make([]Message, 0, len(uids))
	for _, msg := range box.Messages {
		if want[msg.UID] {
			out = append(out, *msg)
		}
	}
	return out
}

// parseSince extracts the date of a SINCE criterion, e.g. "SINCE 9-Nov-2026".
func parseSince(criteria string) string {
	fields := strings.Fields(criteria)
	for i, field := range fields {
		if strings.EqualFold(field, "SINCE") && i+1 < len(fields) {
			return strings.Trim(fields[i+1], `"`)
		}
	}
	return ""
}

// dateOnOrAfter compares an INTERNALDATE with a SINCE date, both in the
// "8-Nov-2026" form IMAP uses. Only the day matters, so the time is dropped.
func dateOnOrAfter(internalDate, since string) bool {
	day := internalDate
	if idx := strings.IndexByte(day, ' '); idx > 0 {
		day = day[:idx]
	}
	return dayKey(day) >= dayKey(since)
}

// dayKey turns "8-Nov-2026" into a sortable "2026-11-08" key.
func dayKey(value string) string {
	parts := strings.Split(strings.TrimSpace(value), "-")
	if len(parts) != 3 {
		return value
	}
	day := parts[0]
	if len(day) == 1 {
		day = "0" + day
	}
	return parts[2] + "-" + monthKey(parts[1]) + "-" + day
}

func monthKey(name string) string {
	months := []string{"jan", "feb", "mar", "apr", "may", "jun",
		"jul", "aug", "sep", "oct", "nov", "dec"}
	lower := strings.ToLower(strings.TrimSpace(name))
	for i, month := range months {
		if lower == month {
			return []string{"01", "02", "03", "04", "05", "06",
				"07", "08", "09", "10", "11", "12"}[i]
		}
	}
	return "01"
}

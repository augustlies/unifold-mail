package fakemail

import (
	"sort"
	"strings"
)

// The mailbox mutations behind the write commands: flag changes, copies,
// expunges and the DELETED lookup the Level 3 fallback relies on.

// storeFlags applies one STORE operation to the matching messages and returns
// the UIDs it touched.
func (m *mailboxStore) storeFlags(mailbox string, uids []uint32, op string, flags []string) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil
	}
	want := uidMatcher(uids)
	var touched []uint32
	for _, msg := range box.Messages {
		if !want(msg.UID) {
			continue
		}
		m.modSeq++
		msg.Flags = applyFlags(msg.Flags, op, flags)
		msg.ModSeq = m.modSeq
		touched = append(touched, msg.UID)
	}
	return touched
}

// applyFlags returns the flag list after one STORE operation.
func applyFlags(current []string, op string, flags []string) []string {
	switch {
	case strings.HasPrefix(op, "+"):
		for _, flag := range flags {
			if !hasFlag(current, flag) {
				current = append(current, flag)
			}
		}
		return current
	case strings.HasPrefix(op, "-"):
		kept := make([]string, 0, len(current))
		for _, flag := range current {
			if !hasFlag(flags, flag) {
				kept = append(kept, flag)
			}
		}
		return kept
	default:
		return append([]string(nil), flags...)
	}
}

func hasFlag(flags []string, want string) bool {
	for _, flag := range flags {
		if strings.EqualFold(flag, want) {
			return true
		}
	}
	return false
}

// copyMessages appends copies of the matching messages to dst and returns the
// source UIDs, the destination UIDs and the destination UIDVALIDITY.
func (m *mailboxStore) copyMessages(src, dst string, uids []uint32) (srcUIDs, dstUIDs []uint32, uidValidity uint32, ok bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[src]
	if !ok {
		return nil, nil, 0, false
	}
	target, ok := m.boxes[dst]
	if !ok {
		return nil, nil, 0, false
	}
	want := uidMatcher(uids)
	for _, msg := range box.Messages {
		if !want(msg.UID) {
			continue
		}
		copied := *msg
		copied.UID = m.uidNext[dst]
		m.uidNext[dst] = copied.UID + 1
		m.modSeq++
		copied.ModSeq = m.modSeq
		copied.Flags = append([]string(nil), msg.Flags...)
		target.Messages = append(target.Messages, &copied)
		srcUIDs = append(srcUIDs, msg.UID)
		dstUIDs = append(dstUIDs, copied.UID)
	}
	return srcUIDs, dstUIDs, target.UIDValidity, true
}

// expungeUIDs removes the \Deleted messages among the given UIDs.
func (m *mailboxStore) expungeUIDs(mailbox string, uids []uint32) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil
	}
	want := uidMatcher(uids)
	return m.removeMessages(box, func(msg *Message) bool {
		return want(msg.UID) && hasFlag(msg.Flags, `\Deleted`)
	})
}

// removeUIDs removes the messages matching uids regardless of their flags,
// which is what RFC 6851 UID MOVE does.
func (m *mailboxStore) removeUIDs(mailbox string, uids []uint32) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil
	}
	want := uidMatcher(uids)
	return m.removeMessages(box, func(msg *Message) bool {
		return want(msg.UID)
	})
}

// expungeDeleted removes every \Deleted message of one mailbox.
func (m *mailboxStore) expungeDeleted(mailbox string) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil
	}
	return m.removeMessages(box, func(msg *Message) bool {
		return hasFlag(msg.Flags, `\Deleted`)
	})
}

// removeMessages drops the messages match selects and returns their UIDs.
func (m *mailboxStore) removeMessages(box *Mailbox, match func(*Message) bool) []uint32 {
	kept := make([]*Message, 0, len(box.Messages))
	var removed []uint32
	for _, msg := range box.Messages {
		if match(msg) {
			removed = append(removed, msg.UID)
			continue
		}
		kept = append(kept, msg)
	}
	box.Messages = kept
	return removed
}

// uidsOfSequences maps a sequence set onto the UIDs of one mailbox, which is
// what a non-UID COPY or MOVE addresses.
func (m *mailboxStore) uidsOfSequences(mailbox, seqSet string) ([]uint32, bool) {
	seqs, ok := parseUIDSet(seqSet)
	if !ok {
		return nil, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil, false
	}
	want := uidMatcher(seqs)
	uids := make([]uint32, 0, len(box.Messages))
	for i, msg := range box.Messages {
		if want(uint32(i + 1)) {
			uids = append(uids, msg.UID)
		}
	}
	return uids, true
}

// deletedUIDs returns the sorted UIDs of the \Deleted messages of one mailbox.
func (m *mailboxStore) deletedUIDs(mailbox string) []uint32 {
	m.mu.Lock()
	defer m.mu.Unlock()
	box, ok := m.boxes[mailbox]
	if !ok {
		return nil
	}
	var uids []uint32
	for _, msg := range box.Messages {
		if hasFlag(msg.Flags, `\Deleted`) {
			uids = append(uids, msg.UID)
		}
	}
	sort.Slice(uids, func(i, j int) bool { return uids[i] < uids[j] })
	return uids
}

// uidMatcher builds a predicate matching the UIDs of a parsed set; a zero
// sentinel matches every UID from the preceding value upwards.
func uidMatcher(uids []uint32) func(uint32) bool {
	want := make(map[uint32]bool, len(uids))
	openStart := uint32(0)
	for _, uid := range uids {
		if uid == 0 {
			openStart = 1
			continue
		}
		want[uid] = true
	}
	return func(uid uint32) bool {
		return want[uid] || (openStart > 0 && uid >= openStart)
	}
}

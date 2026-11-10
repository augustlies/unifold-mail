package fakemail

import (
	"sort"
)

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
	minUID, maxUID, hasUID := parseSearchUIDRange(criteria)
	textTerm := parseSearchKeyword(criteria, "TEXT")
	subjTerm := parseSearchKeyword(criteria, "SUBJECT")
	uids := make([]uint32, 0, len(box.Messages))
	for _, msg := range box.Messages {
		if since != "" && !dateOnOrAfter(msg.Date, since) {
			continue
		}
		if hasUID && (msg.UID < minUID || (maxUID > 0 && msg.UID > maxUID)) {
			continue
		}
		if textTerm != "" && !messageContainsTerm(*msg, textTerm, true) {
			continue
		}
		if subjTerm != "" && !messageContainsTerm(*msg, subjTerm, false) {
			continue
		}
		uids = append(uids, msg.UID)
	}
	sort.Slice(uids, func(i, j int) bool { return uids[i] < uids[j] })
	return uids
}

// messages returns the messages of one mailbox whose UID is in the set and
// whose ModSeq exceeds changedSince.
func (m *mailboxStore) messages(name, rawArgs string, uids []uint32, changedSince uint64) []Message {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.fetches++
	m.lastFetch = rawArgs
	box, ok := m.boxes[name]
	if !ok {
		return nil
	}
	want, openStart := make(map[uint32]bool, len(uids)), uint32(0)
	for _, uid := range uids {
		if uid == 0 {
			openStart = 1
			continue
		}
		want[uid] = true
	}
	out := make([]Message, 0, len(uids))
	for _, msg := range box.Messages {
		if !want[msg.UID] && (openStart == 0 || msg.UID < openStart) {
			continue
		}
		if changedSince > 0 && msg.ModSeq <= changedSince {
			continue
		}
		out = append(out, *msg)
	}
	return out
}

package fakemail

import (
	"strings"
	"sync"
)

// recorder counts the IMAP write commands the fake server accepts, so the M3
// end-to-end tests can assert on the remote traffic (COPY vs MOVE, the
// \Deleted marking and the EXPUNGE variants) without parsing a wire capture.
// APPEND and SMTP DATA stay in smtp_data_ext.go (AppendCount / SentCount).
type recorder struct {
	mu          sync.Mutex
	copyCmds    int
	moveCmds    int
	deleted     int // STORE commands that set or clear \Deleted
	expunges    int // plain EXPUNGE commands
	uidExpunges int // UID EXPUNGE commands (RFC 4315)
}

// recordCopy counts one accepted COPY (UID or sequence-number form).
func (r *recorder) recordCopy() {
	r.mu.Lock()
	r.copyCmds++
	r.mu.Unlock()
}

// recordMove counts one accepted MOVE (UID or sequence-number form).
func (r *recorder) recordMove() {
	r.mu.Lock()
	r.moveCmds++
	r.mu.Unlock()
}

// recordStoreDeleted counts one STORE whose flag list mentions \Deleted.
func (r *recorder) recordStoreDeleted(flags []string) {
	for _, flag := range flags {
		if strings.EqualFold(strings.TrimSpace(flag), "\\Deleted") {
			r.mu.Lock()
			r.deleted++
			r.mu.Unlock()
			return
		}
	}
}

// recordExpunge counts one plain EXPUNGE of the selected mailbox.
func (r *recorder) recordExpunge() {
	r.mu.Lock()
	r.expunges++
	r.mu.Unlock()
}

// recordUIDExpunge counts one UID EXPUNGE command.
func (r *recorder) recordUIDExpunge() {
	r.mu.Lock()
	r.uidExpunges++
	r.mu.Unlock()
}

// CommandCounts is a snapshot of the recorded IMAP write commands.
type CommandCounts struct {
	Copy         int
	Move         int
	StoreDeleted int
	Expunge      int
	UIDExpunge   int
}

// Counts returns the current write-command accounting.
func (s *Server) Counts() CommandCounts {
	s.rec.mu.Lock()
	defer s.rec.mu.Unlock()
	return CommandCounts{Copy: s.rec.copyCmds, Move: s.rec.moveCmds,
		StoreDeleted: s.rec.deleted, Expunge: s.rec.expunges, UIDExpunge: s.rec.uidExpunges}
}

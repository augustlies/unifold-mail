package imapengine

import (
	"context"
	"crypto/rand"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ThreadSubjectWindow is how far back the subject fallback looks. Two messages
// with the same normalised subject but more than seven days apart are treated
// as unrelated conversations (docs/BLUEPRINT.md §2.5).
const ThreadSubjectWindow = 7 * 24 * time.Hour

// MessageHeader is the envelope of one message as the threading algorithm sees
// it. It mirrors repository.MessageHeader so the engine does not import the
// database package; only the fields the resolver reads are declared here.
type MessageHeader struct {
	MessageID        string
	XGMMsgID         string
	XGMThrid         string
	InReplyTo        string
	ReferencesHeader string
	Subject          string
	ReceivedAt       int64
}

// ThreadCandidate is one already-stored message the resolver may match. It
// mirrors repository.ThreadCandidate so the engine does not depend on the
// database package.
type ThreadCandidate struct {
	MessageID        string
	XGMThrid         string
	ThreadID         string
	InReplyTo        string
	ReferencesHeader string
	Subject          string
	ReceivedAt       int64
}

// ThreadCandidatesFromRepo converts repository thread candidates into the
// imapengine representation.
func ThreadCandidatesFromRepo(rows []repository.ThreadCandidate) []ThreadCandidate {
	out := make([]ThreadCandidate, 0, len(rows))
	for _, r := range rows {
		out = append(out, ThreadCandidate{
			MessageID:        r.MessageID,
			XGMThrid:         r.XGMThrid,
			ThreadID:         r.ThreadID,
			InReplyTo:        r.InReplyTo,
			ReferencesHeader: r.ReferencesHeader,
			Subject:          r.Subject,
			ReceivedAt:       r.ReceivedAt,
		})
	}
	return out
}

// ThreadRepository is the slice of the repository the threading algorithm
// needs. Both lookups are scoped to one user, so a thread can never be merged
// across tenants (AGENTS.md 铁律 3).
type ThreadRepository interface {
	// ListThreadCandidates returns the stored messages of one account.
	ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]ThreadCandidate, error)
	// ListThreadCandidatesByMessageIDs returns the stored messages of one user
	// whose normalised Message-ID is one of ids, across all of the user's
	// accounts.
	ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]ThreadCandidate, error)
}

// threadCandidateLimit bounds the per-account scan. A mailbox with more stored
// messages than this still resolves through X-GM-THRID and References, which
// are looked up by index; only the subject fallback degrades.
const threadCandidateLimit = 5000

// subjectPrefixRe strips the reply/forward markers of a subject. It is applied
// repeatedly, so "Re: Fwd: 回复：合同" collapses to "合同".
var subjectPrefixRe = regexp.MustCompile(`(?i)^((re|fwd|fw|回复|答复|转发)(\[\d+\])?[:：]\s*)+`)

// messageIDRe extracts the bracketed identifiers of an In-Reply-To or
// References header. Unbracketed tokens are accepted as a fallback because
// some domestic mail systems omit the angle brackets.
var messageIDRe = regexp.MustCompile(`<([^<>]+)>`)

// ResolveThreadID decides which conversation a message belongs to and returns
// the thread id to store in messages.thread_id. The three priorities are the
// ones fixed in docs/BLUEPRINT.md §2.5:
//
//  1. Gmail's X-GM-THRID, matched inside the same account;
//  2. the Message-IDs of In-Reply-To and References, matched across the user's
//     accounts so a forwarded copy joins the original conversation;
//  3. the normalised subject, matched inside the same account within the last
//     seven days.
//
// When nothing matches a fresh UUID v7 is generated.
func ResolveThreadID(ctx context.Context, repo ThreadRepository, userID, accountID string, msg *MessageHeader) (string, error) {
	if repo == nil {
		return "", fmt.Errorf("imapengine: thread repository is required")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return "", fmt.Errorf("imapengine: user id and account id are required")
	}
	if msg == nil {
		return "", fmt.Errorf("imapengine: message header is required")
	}

	candidates, err := repo.ListThreadCandidates(ctx, userID, accountID, threadCandidateLimit)
	if err != nil {
		return "", fmt.Errorf("imapengine: list thread candidates: %w", err)
	}

	// Priority 1: Gmail's own thread id, scoped to this account.
	if thrid := strings.TrimSpace(msg.XGMThrid); thrid != "" {
		for _, c := range candidates {
			if strings.TrimSpace(c.XGMThrid) == thrid && strings.TrimSpace(c.ThreadID) != "" {
				return c.ThreadID, nil
			}
		}
	}

	// Priority 2: the RFC 5322 reference chain, across the user's accounts.
	refIDs := ReferenceMessageIDs(msg.InReplyTo, msg.ReferencesHeader)
	if len(refIDs) > 0 {
		linked, err := repo.ListThreadCandidatesByMessageIDs(ctx, userID, refIDs)
		if err != nil {
			return "", fmt.Errorf("imapengine: list referenced messages: %w", err)
		}
		if threadID := firstThreadID(linked); threadID != "" {
			return threadID, nil
		}
	}

	// Priority 3: the normalised subject inside the same account and window.
	if subject := NormalizeThreadSubject(msg.Subject); subject != "" {
		receivedAt := msg.ReceivedAt
		if receivedAt <= 0 {
			receivedAt = time.Now().UnixMilli()
		}
		if threadID := matchSubject(candidates, subject, receivedAt); threadID != "" {
			return threadID, nil
		}
	}

	return NewThreadID()
}

// matchSubject returns the thread id of the newest candidate whose normalised
// subject equals subject and whose receive time is within ThreadSubjectWindow
// of receivedAt. Candidates are expected newest-first.
func matchSubject(candidates []ThreadCandidate, subject string, receivedAt int64) string {
	window := ThreadSubjectWindow.Milliseconds()
	for _, c := range candidates {
		threadID := strings.TrimSpace(c.ThreadID)
		if threadID == "" || NormalizeThreadSubject(c.Subject) != subject {
			continue
		}
		delta := receivedAt - c.ReceivedAt
		if delta < 0 {
			delta = -delta
		}
		if delta <= window {
			return threadID
		}
	}
	return ""
}

// firstThreadID returns the thread id of the newest candidate that has one.
func firstThreadID(candidates []ThreadCandidate) string {
	for _, c := range candidates {
		if threadID := strings.TrimSpace(c.ThreadID); threadID != "" {
			return threadID
		}
	}
	return ""
}

// NormalizeThreadSubject strips every reply/forward prefix, collapses
// whitespace and lower-cases the result, so "Re: 回复：合同 评审" and
// "合同 评审" compare equal.
func NormalizeThreadSubject(subject string) string {
	normalized := strings.TrimSpace(subject)
	for {
		stripped := subjectPrefixRe.ReplaceAllString(normalized, "")
		if stripped == normalized {
			break
		}
		normalized = stripped
	}
	return strings.ToLower(strings.Join(strings.Fields(normalized), " "))
}

// ReferenceMessageIDs returns the normalised Message-IDs carried by an
// In-Reply-To header and a References header, in header order and without
// duplicates. The In-Reply-To value comes first because it is the direct
// parent of the message.
func ReferenceMessageIDs(inReplyTo, references string) []string {
	ids := make([]string, 0, 8)
	seen := make(map[string]struct{}, 8)
	for _, header := range []string{inReplyTo, references} {
		for _, id := range extractMessageIDs(header) {
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			ids = append(ids, id)
		}
	}
	return ids
}

// extractMessageIDs pulls the identifiers out of one header value.
func extractMessageIDs(header string) []string {
	header = strings.TrimSpace(header)
	if header == "" {
		return nil
	}
	matches := messageIDRe.FindAllStringSubmatch(header, -1)
	if len(matches) == 0 {
		// No angle brackets: treat the whole value as one identifier.
		if id := NormalizeMessageID(header); id != "" {
			return []string{id}
		}
		return nil
	}
	ids := make([]string, 0, len(matches))
	for _, match := range matches {
		if id := NormalizeMessageID(match[1]); id != "" {
			ids = append(ids, id)
		}
	}
	return ids
}

// NormalizeMessageID trims the angle brackets, surrounding whitespace and
// comments of an RFC 5322 Message-ID, so "<a@b>" and "a@b" compare equal.
func NormalizeMessageID(raw string) string {
	id := strings.TrimSpace(raw)
	// Drop the RFC 5322 comment before the brackets, otherwise "<a@x> (c)"
	// would keep a trailing '>' after the suffix trim.
	if idx := strings.IndexByte(id, '('); idx >= 0 {
		id = strings.TrimSpace(id[:idx])
	}
	id = strings.TrimPrefix(id, "<")
	id = strings.TrimSuffix(id, ">")
	return strings.TrimSpace(id)
}

// NewThreadID returns a fresh UUID v7, so thread ids sort by creation time like
// every other primary key of the project.
func NewThreadID() (string, error) {
	var b [16]byte
	ms := uint64(time.Now().UnixMilli())
	b[0], b[1], b[2] = byte(ms>>40), byte(ms>>32), byte(ms>>24)
	b[3], b[4], b[5] = byte(ms>>16), byte(ms>>8), byte(ms)
	if _, err := rand.Read(b[6:]); err != nil {
		return "", fmt.Errorf("imapengine: generate thread id: %w", err)
	}
	b[6] = b[6]&0x0f | 0x70 // version 7
	b[8] = b[8]&0x3f | 0x80 // RFC 4122 variant
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

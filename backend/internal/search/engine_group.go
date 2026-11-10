package search

import (
	"cmp"
	"context"
	"slices"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// finish groups the copies of one message, keeps the requested page and fills
// the locations and thread counts of every hit.
func (e *Engine) finish(ctx context.Context, userID string, hits []hit, req SearchRequest) ([]repository.MessageSummary, error) {
	if !req.dedupEnabled() {
		return e.rawPage(ctx, userID, hits, req.Limit)
	}
	groups, order := groupHits(hits)
	messages := make([]repository.MessageSummary, 0, min(len(order), req.Limit))
	for _, key := range order {
		if len(messages) == req.Limit {
			break
		}
		messages = append(messages, groups[key])
	}
	if err := e.fillLocationsAndThreads(ctx, userID, messages, true); err != nil {
		return nil, err
	}
	return messages, nil
}

// rawPage returns the hits without grouping, for a caller that asked for every
// copy of a message.
func (e *Engine) rawPage(ctx context.Context, userID string, hits []hit, limit int) ([]repository.MessageSummary, error) {
	messages := make([]repository.MessageSummary, 0, min(len(hits), limit))
	for _, h := range hits {
		if len(messages) == limit {
			break
		}
		messages = append(messages, repository.MessageSummary{
			MessageHeader: h.header,
			Locations:     []repository.MessageLocation{h.location},
		})
	}
	if err := e.fillLocationsAndThreads(ctx, userID, messages, false); err != nil {
		return nil, err
	}
	return messages, nil
}

// hit is one scanned candidate: the message, the role of its folder and the
// dedup key that groups the copies of one mail.
type hit struct {
	key      string
	header   repository.MessageHeader
	location repository.MessageLocation
}

// groupHits keeps one representative row per dedup key, newest first. The INBOX
// copy wins, then the newest one, which is the rule the unified inbox uses.
func groupHits(hits []hit) (map[string]repository.MessageSummary, []string) {
	groups := make(map[string]repository.MessageSummary, len(hits))
	roles := make(map[string]string, len(hits))
	order := make([]string, 0, len(hits))
	for _, h := range hits {
		current, ok := groups[h.key]
		if !ok {
			groups[h.key] = repository.MessageSummary{MessageHeader: h.header}
			roles[h.key] = h.location.FolderRole
			order = append(order, h.key)
			continue
		}
		if preferHit(h, current.MessageHeader, roles[h.key]) {
			groups[h.key] = repository.MessageSummary{MessageHeader: h.header}
			roles[h.key] = h.location.FolderRole
		}
	}
	slices.SortStableFunc(order, func(a, b string) int {
		ga, gb := groups[a], groups[b]
		if c := cmp.Compare(gb.ReceivedAt, ga.ReceivedAt); c != 0 {
			return c
		}
		return cmp.Compare(gb.ID, ga.ID)
	})
	return groups, order
}

// preferHit reports whether candidate should replace current as the
// representative row of a deduplicated message.
func preferHit(candidate hit, current repository.MessageHeader, currentRole string) bool {
	candidateInbox := candidate.location.FolderRole == "inbox"
	if candidateInbox != (currentRole == "inbox") {
		return candidateInbox
	}
	if candidate.header.ReceivedAt != current.ReceivedAt {
		return candidate.header.ReceivedAt > current.ReceivedAt
	}
	return candidate.header.ID > current.ID
}

// min returns the smaller of two ints.
func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

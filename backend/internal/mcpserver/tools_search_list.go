package mcpserver

import (
	"context"
	"errors"
	"fmt"
	"sort"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// messageLister is the optional Repo method search_emails uses when query is
// empty (*repository.Repository satisfies it).
type messageLister interface {
	ListMessages(ctx context.Context, userID string, filter repository.MessageFilter) (*repository.MessageListResult, error)
}

// runScopedList lists recent messages across the mailboxes in scope when
// search_emails is called without a keyword query, sorted newest first.
func runScopedList(ctx context.Context, repo Repo, userID string, args searchArgs,
	accounts []string) ([]repository.MessageSummary, string, error) {
	lister, ok := repo.(messageLister)
	if !ok {
		return nil, "", errors.New("list messages is not available")
	}
	fetchLimit := min(args.offset+args.limit+1, searchListMaxLimit)
	if args.from != "" || args.req.SinceMillis > 0 || args.req.UntilMillis > 0 {
		fetchLimit = repository.MessageListMaxLimit
	}
	scopes := accounts
	if scopes == nil {
		scopes = []string{repository.AccountFilterAll}
	}
	var hits []repository.MessageSummary
	for _, accountID := range scopes {
		res, err := lister.ListMessages(ctx, userID, repository.MessageFilter{
			AccountID:  accountID,
			FolderRole: args.req.FolderRole,
			UnreadOnly: args.req.UnreadOnly,
			Limit:      fetchLimit,
		})
		if err != nil {
			return nil, "", fmt.Errorf("list messages: %w", err)
		}
		for _, msg := range res.Messages {
			if args.req.SinceMillis > 0 && msg.ReceivedAt < args.req.SinceMillis {
				continue
			}
			if args.req.UntilMillis > 0 && msg.ReceivedAt > args.req.UntilMillis {
				continue
			}
			hits = append(hits, msg)
		}
	}
	sort.SliceStable(hits, func(i, j int) bool {
		if hits[i].ReceivedAt != hits[j].ReceivedAt {
			return hits[i].ReceivedAt > hits[j].ReceivedAt
		}
		return hits[i].ID > hits[j].ID
	})
	return hits, "list", nil
}

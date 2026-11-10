package search

import (
	"context"
	"fmt"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// fillLocations queries all folders where each message (by dedup key) appears
// under userID, and fillThreadCounts computes each thread's total message count.
func (e *Engine) fillLocationsAndThreads(ctx context.Context, userID string, messages []repository.MessageSummary, includeLocations bool) error {
	if len(messages) == 0 || e.db == nil {
		return nil
	}
	if includeLocations {
		if err := e.fillLocations(ctx, userID, messages); err != nil {
			return err
		}
	}
	return e.fillThreadCounts(ctx, userID, messages)
}

func (e *Engine) fillLocations(ctx context.Context, userID string, messages []repository.MessageSummary) error {
	keys := make([]string, 0, len(messages))
	seen := make(map[string]struct{}, len(messages))
	for _, msg := range messages {
		key := dedupKeyOf(msg.MessageHeader)
		if _, ok := seen[key]; !ok {
			seen[key] = struct{}{}
			keys = append(keys, key)
		}
	}
	args := make([]any, 0, len(keys)+1)
	args = append(args, userID)
	for _, k := range keys {
		args = append(args, k)
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(keys)), ",")
	rows, err := e.db.QueryContext(ctx,
		`SELECT `+dedupKeySQL+`, m.account_id, m.folder_id, f.role
		 FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE m.user_id = ? AND `+dedupKeySQL+` IN (`+placeholders+`)
		 ORDER BY m.received_at DESC, m.id DESC`, args...)
	if err != nil {
		return fmt.Errorf("search: fill locations: %w", err)
	}
	defer rows.Close()
	locs := make(map[string][]repository.MessageLocation, len(keys))
	for rows.Next() {
		var key string
		var loc repository.MessageLocation
		if err := rows.Scan(&key, &loc.AccountID, &loc.FolderID, &loc.FolderRole); err != nil {
			return fmt.Errorf("search: scan location: %w", err)
		}
		locs[key] = append(locs[key], loc)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("search: fill locations: %w", err)
	}
	for i := range messages {
		if found := locs[dedupKeyOf(messages[i].MessageHeader)]; len(found) > 0 {
			messages[i].Locations = found
		}
	}
	return nil
}

func (e *Engine) fillThreadCounts(ctx context.Context, userID string, messages []repository.MessageSummary) error {
	threads := make([]string, 0, len(messages))
	seen := make(map[string]struct{}, len(messages))
	for _, msg := range messages {
		if msg.ThreadID != "" {
			if _, ok := seen[msg.ThreadID]; !ok {
				seen[msg.ThreadID] = struct{}{}
				threads = append(threads, msg.ThreadID)
			}
		}
	}
	if len(threads) == 0 {
		return nil
	}
	args := make([]any, 0, len(threads)+1)
	args = append(args, userID)
	for _, tid := range threads {
		args = append(args, tid)
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(threads)), ",")
	rows, err := e.db.QueryContext(ctx,
		`SELECT thread_id, COUNT(*) FROM messages
		 WHERE user_id = ? AND thread_id IN (`+placeholders+`)
		 GROUP BY thread_id`, args...)
	if err != nil {
		return fmt.Errorf("search: count threads: %w", err)
	}
	defer rows.Close()
	counts := make(map[string]int, len(threads))
	for rows.Next() {
		var tid string
		var cnt int
		if err := rows.Scan(&tid, &cnt); err != nil {
			return fmt.Errorf("search: scan thread count: %w", err)
		}
		counts[tid] = cnt
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("search: count threads: %w", err)
	}
	for i := range messages {
		messages[i].ThreadCount = counts[messages[i].ThreadID]
	}
	return nil
}

func dedupKeyOf(msg repository.MessageHeader) string {
	if id := strings.TrimSpace(msg.XGMMsgID); id != "" {
		return id
	}
	if id := strings.TrimSpace(msg.MessageID); id != "" {
		return id
	}
	return msg.ID
}

package search

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Short-query policy (docs/BLUEPRINT.md §2.4): a trigram index cannot answer a
// one- or two-character query such as 发票 or 合同, so the scan is bounded to a
// time window and to a hard result cap instead of walking the whole mailbox.
const (
	// ShortQueryBodyCandidates bounds how many bodies of the window are
	// decompressed to look for the term, so the scan stays inside the memory
	// budget of the target machine (AGENTS.md 铁律 2).
	ShortQueryBodyCandidates = 200
	// ShortQueryBodyBytes bounds the decompressed text one candidate may
	// contribute to the scan.
	ShortQueryBodyBytes = 1 << 20
)

// shortQueryColumns is the candidate projection of the scan: the message
// columns plus the folder role and the dedup key, exactly like the unified
// inbox query.
const shortQueryColumns = `m.id, m.user_id, m.account_id, m.folder_id,
	m.remote_uid, m.modseq, m.message_id, x_gm_msgid, x_gm_thrid,
	m.thread_id, m.in_reply_to, m.references_header, m.subject, m.from_name,
	m.from_address, m.to_json, m.cc_json, m.bcc_json, m.reply_to_json,
	m.snippet, m.body_fetched, m.is_read, m.is_starred, m.is_answered,
	m.is_draft, m.has_attachments, m.attachment_names, m.size_bytes,
	m.sent_at, m.received_at, m.created_at, m.updated_at,
	f.role, ` + dedupKeySQL

// dedupKeySQL is the dedup key of one message: Gmail's X-GM-MSGID first, then
// the RFC 5322 Message-ID, then the local row id.
const dedupKeySQL = `COALESCE(NULLIF(m.x_gm_msgid, ''), NULLIF(m.message_id, ''), m.id)`

// messageColumns is the projection of the FTS branch, which joins the index
// back to messages and therefore needs the same columns.
const messageColumns = `m.id, m.user_id, m.account_id, m.folder_id,
	m.remote_uid, m.modseq, m.message_id, m.x_gm_msgid, m.x_gm_thrid,
	m.thread_id, m.in_reply_to, m.references_header, m.subject, m.from_name,
	m.from_address, m.to_json, m.cc_json, m.bcc_json, m.reply_to_json,
	m.snippet, m.body_fetched, m.is_read, m.is_starred, m.is_answered,
	m.is_draft, m.has_attachments, m.attachment_names, m.size_bytes,
	m.sent_at, m.received_at, m.created_at, m.updated_at,
	f.role, ` + dedupKeySQL

// searchShort answers a one- or two-character query.
//
// The window is the caller's, or the last ShortQueryWindow when none was given.
// Inside it the SQL pass matches the subject, the sender, the preview and the
// attachment names; the bodies of the remaining candidates are decompressed and
// checked for the term, because a short word is usually in the text and not in
// the subject. The result is capped at ShortQueryLimit.
func (e *Engine) searchShort(ctx context.Context, userID string, req SearchRequest, query string) (*SearchResult, error) {
	if e.db == nil {
		return nil, fmt.Errorf("%w: database handle is required for the scan branch", ErrInvalidSearch)
	}
	window := req
	if window.SinceMillis <= 0 {
		window.SinceMillis = e.now().Add(-ShortQueryWindow).UnixMilli()
	}
	where, args, err := e.filterClause(userID, window)
	if err != nil {
		return nil, err
	}
	escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(query)
	pat := "%" + escaped + "%"
	sqlMatched, err := e.queryShortSQL(ctx, where, args, pat)
	if err != nil {
		return nil, err
	}
	matched, err := e.appendShortBodies(ctx, userID, where, args, sqlMatched, query)
	if err != nil {
		return nil, err
	}
	messages, err := e.finish(ctx, userID, matched, req)
	if err != nil {
		return nil, err
	}
	if len(messages) > ShortQueryLimit {
		messages = messages[:ShortQueryLimit]
	}
	return &SearchResult{Messages: messages, Engine: "scan"}, nil
}

// queryShortSQL matches subject, from_name, from_address, snippet or
// attachment_names via SQL LIKE inside the bounded window.
func (e *Engine) queryShortSQL(ctx context.Context, where string, args []any, pat string) ([]hit, error) {
	all := make([]any, 0, len(args)+6)
	all = append(all, args...)
	all = append(all, pat, pat, pat, pat, pat, SearchCandidateLimit)
	rows, err := e.db.QueryContext(ctx,
		`SELECT `+shortQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE `+where+` AND (m.subject LIKE ? ESCAPE '\' OR m.from_name LIKE ? ESCAPE '\' OR m.from_address LIKE ? ESCAPE '\' OR m.snippet LIKE ? ESCAPE '\' OR m.attachment_names LIKE ? ESCAPE '\')
		 ORDER BY m.received_at DESC, m.id DESC
		 LIMIT ?`, all...)
	if err != nil {
		return nil, fmt.Errorf("search: short sql query: %w", err)
	}
	defer rows.Close()
	return scanHits(rows)
}

// appendShortBodies scans the remaining candidates in the time window and
// decompresses their stored bodies via repo.GetMessageBody to match query.
func (e *Engine) appendShortBodies(ctx context.Context, userID, where string, args []any, matched []hit, query string) ([]hit, error) {
	if len(matched) >= ShortQueryLimit {
		return matched, nil
	}
	all := append(append([]any(nil), args...), SearchCandidateLimit)
	rows, err := e.db.QueryContext(ctx,
		`SELECT `+shortQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE `+where+`
		 ORDER BY m.received_at DESC, m.id DESC
		 LIMIT ?`, all...)
	if err != nil {
		return nil, fmt.Errorf("search: short body candidates: %w", err)
	}
	defer rows.Close()
	candidates, err := scanHits(rows)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{}, len(matched))
	for _, h := range matched {
		seen[h.header.ID] = struct{}{}
	}
	scanned := 0
	for _, candidate := range candidates {
		if _, ok := seen[candidate.header.ID]; ok {
			continue
		}
		if len(matched) >= ShortQueryLimit || scanned >= ShortQueryBodyCandidates {
			break
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		scanned++
		plain, _, found, err := e.repo.GetMessageBody(ctx, userID, candidate.header.ID)
		if err != nil {
			return nil, err
		}
		if !found || !bodyContains(plain, query) {
			continue
		}
		matched = append(matched, candidate)
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].header.ReceivedAt != matched[j].header.ReceivedAt {
			return matched[i].header.ReceivedAt > matched[j].header.ReceivedAt
		}
		return matched[i].header.ID > matched[j].header.ID
	})
	return matched, nil
}

// bodyContains reports whether the decompressed body contains the needle. Only
// the first ShortQueryBodyBytes are inspected, which keeps a huge body from
// dominating the scan.
func bodyContains(plain, query string) bool {
	if len(plain) > ShortQueryBodyBytes {
		plain = plain[:ShortQueryBodyBytes]
	}
	return strings.Contains(plain, query) || strings.Contains(strings.ToLower(plain), strings.ToLower(query))
}

// now returns the clock of the short-query window.
func (e *Engine) now() time.Time {
	if e.Now != nil {
		return e.Now()
	}
	return time.Now()
}

// scanHits reads one candidate projection into hits.
func scanHits(rows *sql.Rows) ([]hit, error) {
	hits := make([]hit, 0, 32)
	for rows.Next() {
		var h hit
		var bodyFetched, isRead, isStarred, isAnswered, isDraft, hasAttachments int
		err := rows.Scan(&h.header.ID, &h.header.UserID, &h.header.AccountID,
			&h.header.FolderID, &h.header.RemoteUID, &h.header.ModSeq,
			&h.header.MessageID, &h.header.XGMMsgID, &h.header.XGMThrid,
			&h.header.ThreadID, &h.header.InReplyTo, &h.header.ReferencesHeader,
			&h.header.Subject, &h.header.FromName, &h.header.FromAddress,
			&h.header.ToJSON, &h.header.CcJSON, &h.header.BccJSON,
			&h.header.ReplyToJSON, &h.header.Snippet, &bodyFetched,
			&isRead, &isStarred, &isAnswered, &isDraft, &hasAttachments,
			&h.header.AttachmentNames, &h.header.SizeBytes, &h.header.SentAt,
			&h.header.ReceivedAt, &h.header.CreatedAt, &h.header.UpdatedAt,
			&h.location.FolderRole, &h.key)
		if err != nil {
			return nil, fmt.Errorf("search: scan hit: %w", err)
		}
		h.header.BodyFetched, h.header.IsRead = bodyFetched != 0, isRead != 0
		h.header.IsStarred, h.header.IsAnswered = isStarred != 0, isAnswered != 0
		h.header.IsDraft, h.header.HasAttachments = isDraft != 0, hasAttachments != 0
		h.location.AccountID, h.location.FolderID = h.header.AccountID, h.header.FolderID
		hits = append(hits, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("search: scan hits: %w", err)
	}
	return hits, nil
}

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

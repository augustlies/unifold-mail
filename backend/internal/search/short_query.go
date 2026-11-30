package search

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"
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
	m.snippet, m.ai_category, m.body_fetched, m.is_read, m.is_starred, m.is_answered,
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
	m.snippet, m.ai_category, m.body_fetched, m.is_read, m.is_starred, m.is_answered,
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
	sqlCapped := len(sqlMatched) > SearchCandidateLimit
	if sqlCapped {
		sqlMatched = sqlMatched[:SearchCandidateLimit]
	}
	matched, scanCapped, err := e.appendShortBodies(ctx, userID, where, args, sqlMatched, query)
	if err != nil {
		return nil, err
	}
	page := req
	page.Limit++
	messages, err := e.finish(ctx, userID, matched, page)
	if err != nil {
		return nil, err
	}
	hasMore := sqlCapped || scanCapped || len(messages) > req.Limit
	if len(messages) > req.Limit {
		messages = messages[:req.Limit]
	}
	return &SearchResult{Messages: messages, Engine: "scan", Total: len(messages), HasMore: hasMore}, nil
}

// queryShortSQL matches subject, from_name, from_address, snippet or
// attachment_names via SQL LIKE inside the bounded window.
func (e *Engine) queryShortSQL(ctx context.Context, where string, args []any, pat string) ([]hit, error) {
	all := make([]any, 0, len(args)+6)
	all = append(all, args...)
	all = append(all, pat, pat, pat, pat, pat, SearchCandidateLimit+1)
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
func (e *Engine) appendShortBodies(ctx context.Context, userID, where string, args []any, matched []hit, query string) ([]hit, bool, error) {
	if len(matched) >= ShortQueryLimit {
		return matched, true, nil
	}
	all := append(append([]any(nil), args...), SearchCandidateLimit+1)
	rows, err := e.db.QueryContext(ctx,
		`SELECT `+shortQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE `+where+`
		 ORDER BY m.received_at DESC, m.id DESC
		 LIMIT ?`, all...)
	if err != nil {
		return nil, false, fmt.Errorf("search: short body candidates: %w", err)
	}
	defer rows.Close()
	candidates, err := scanHits(rows)
	if err != nil {
		return nil, false, err
	}
	capped := len(candidates) > SearchCandidateLimit
	if capped {
		candidates = candidates[:SearchCandidateLimit]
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
			capped = true
			break
		}
		if err := ctx.Err(); err != nil {
			return nil, false, err
		}
		scanned++
		plain, _, found, err := e.repo.GetMessageBody(ctx, userID, candidate.header.ID)
		if err != nil {
			return nil, false, err
		}
		if !found {
			continue
		}
		if len(plain) > ShortQueryBodyBytes {
			capped = true
		}
		if !bodyContains(plain, query) {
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
	return matched, capped, nil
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
			&h.header.ReplyToJSON, &h.header.Snippet, &h.header.AICategory, &bodyFetched,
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

// Package search implements the dual-engine mail search of docs/BLUEPRINT.md
// §2.4: a query of three or more characters goes through the FTS5 trigram
// index, a one- or two-character query (发票, 合同, 王总) is answered by a
// bounded range scan, and an optional remote pass reaches the mail that is not
// stored locally yet.
//
// Every query is scoped to one user id, so a search can never return another
// tenant's mail (AGENTS.md 铁律 3).
package search

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Search policy (docs/BLUEPRINT.md §2.4).
const (
	// FTSMinRunes is the shortest query the trigram index can answer: a
	// trigram needs three characters.
	FTSMinRunes = 3
	// ShortQueryWindow is the default time window of a short query.
	ShortQueryWindow = 90 * 24 * time.Hour
	// ShortQueryLimit is the hard cap of a short-query result set.
	ShortQueryLimit = 100
	// SearchDefaultLimit is the page size when the caller asks for none.
	SearchDefaultLimit = 50
	// SearchMaxLimit caps the page size of every branch.
	SearchMaxLimit = 100
	// SearchCandidateLimit bounds how many rows one branch scans before the
	// page is cut, so a broad query cannot exhaust the 1GB memory budget.
	SearchCandidateLimit = 500
)

// ErrInvalidSearch marks an unusable search request.
var ErrInvalidSearch = errors.New("search: invalid request")

// SearchRequest is one search. AccountID "all" (or empty) spans every mailbox
// of the user; FolderRole narrows the view the same way the unified inbox does.
type SearchRequest struct {
	Query      string
	AccountID  string
	FolderID   string
	FolderRole string
	UnreadOnly bool
	// SinceMillis and UntilMillis bound received_at; zero means "no bound".
	// A short query defaults to the last ShortQueryWindow.
	SinceMillis int64
	UntilMillis int64
	// Remote asks the IMAP servers for mail that is not stored locally yet.
	Remote bool
	// Dedup groups the copies of one message; nil means true.
	Dedup *bool
	Limit int
}

// SearchResult is one page of hits plus the diagnostics of the branch that
// answered it.
type SearchResult struct {
	Messages []repository.MessageSummary `json:"messages"`
	// Engine is "fts", "scan" or "remote".
	Engine string `json:"engine"`
	// RemoteSkipped lists the accounts whose remote search failed; the local
	// hits are still returned.
	RemoteSkipped []string `json:"remote_skipped,omitempty"`
}

// Engine is the search entry point. It reads through the repository and, for
// the FTS branch, through the SQL handle the repository was built on.
type Engine struct {
	repo *repository.Repository
	db   *sql.DB
	// Remote performs the IMAP pass; nil disables remote search.
	Remote RemoteSearcher
	// Now is the clock of the short-query window; nil means time.Now.
	Now func() time.Time
}

// NewEngine wires the engine to its repository and database handle.
func NewEngine(repo *repository.Repository, db *sql.DB) *Engine {
	return &Engine{repo: repo, db: db}
}

// SearchMessages answers one search request.
func (e *Engine) SearchMessages(ctx context.Context, userID string, req SearchRequest) (*SearchResult, error) {
	if e == nil || e.repo == nil {
		return nil, fmt.Errorf("%w: engine is not configured", ErrInvalidSearch)
	}
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidSearch)
	}
	query := strings.TrimSpace(req.Query)
	if query == "" {
		return nil, fmt.Errorf("%w: query is required", ErrInvalidSearch)
	}
	req.Limit = clampLimit(req.Limit)
	if req.Remote {
		return e.searchRemote(ctx, userID, req, query)
	}
	if utf8.RuneCountInString(query) >= FTSMinRunes {
		return e.searchFTS(ctx, userID, req, query)
	}
	return e.searchShort(ctx, userID, req, query)
}

// clampLimit applies the page-size policy.
func clampLimit(limit int) int {
	switch {
	case limit <= 0:
		return SearchDefaultLimit
	case limit > SearchMaxLimit:
		return SearchMaxLimit
	default:
		return limit
	}
}

// dedupEnabled reports whether the copies of one message are grouped.
func (r SearchRequest) dedupEnabled() bool { return r.Dedup == nil || *r.Dedup }

// searchFTS answers a query of three or more characters from the trigram index.
//
// messages_fts is a contentless FTS5 table (content=''), so the index row is
// joined back to messages through its rowid; the user filter is applied on the
// messages row, which is what keeps the index shared but the results private.
func (e *Engine) searchFTS(ctx context.Context, userID string, req SearchRequest, query string) (*SearchResult, error) {
	if e.db == nil {
		return nil, fmt.Errorf("%w: database handle is required for the FTS branch", ErrInvalidSearch)
	}
	where, args, err := e.filterClause(userID, req)
	if err != nil {
		return nil, err
	}
	all := make([]any, 0, len(args)+2)
	all = append(all, ftsMatchQuery(query))
	all = append(all, args...)
	all = append(all, SearchCandidateLimit)
	rows, err := e.db.QueryContext(ctx,
		`SELECT `+messageColumns+` FROM messages_fts
		 JOIN messages m ON m.rowid = messages_fts.rowid
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE messages_fts MATCH ? AND `+where+`
		 ORDER BY m.received_at DESC, m.id DESC
		 LIMIT ?`, all...)
	if err != nil {
		return nil, fmt.Errorf("search: fts query: %w", err)
	}
	defer rows.Close()

	hits, err := scanHits(rows)
	if err != nil {
		return nil, err
	}
	messages, err := e.finish(ctx, userID, hits, req)
	if err != nil {
		return nil, err
	}
	return &SearchResult{Messages: messages, Engine: "fts"}, nil
}

// ftsMatchQuery quotes the query as one FTS5 phrase, so a user typing quotes,
// asterisks or NEAR never changes the shape of the MATCH expression.
func ftsMatchQuery(query string) string {
	return `"` + strings.ReplaceAll(query, `"`, `""`) + `"`
}

// filterClause builds the WHERE clause shared by the local branches. The user
// id is always the first argument, so no query can escape the tenant.
func (e *Engine) filterClause(userID string, req SearchRequest) (string, []any, error) {
	clauses := []string{"m.user_id = ?"}
	args := []any{userID}
	accountID := strings.TrimSpace(req.AccountID)
	if accountID != "" && !strings.EqualFold(accountID, repository.AccountFilterAll) {
		clauses = append(clauses, "m.account_id = ?")
		args = append(args, accountID)
	}
	if folderID := strings.TrimSpace(req.FolderID); folderID != "" {
		clauses = append(clauses, "m.folder_id = ?")
		args = append(args, folderID)
	}
	role := strings.ToLower(strings.TrimSpace(req.FolderRole))
	switch role {
	case "":
		// The unified view hides the folders a user does not want in a list,
		// unless a concrete folder was requested.
		if strings.TrimSpace(req.FolderID) == "" {
			clauses = append(clauses, "f.role NOT IN ('trash', 'junk', 'drafts')")
		}
	case repository.RoleStarred:
		clauses = append(clauses, "m.is_starred = 1", "f.role NOT IN ('trash', 'junk')")
	case "inbox", "sent", "drafts", "trash", "junk", "archive", "all", "important", "custom":
		clauses = append(clauses, "f.role = ?")
		args = append(args, role)
	default:
		return "", nil, fmt.Errorf("%w: unknown folder role %q", ErrInvalidSearch, req.FolderRole)
	}
	if req.UnreadOnly {
		clauses = append(clauses, "m.is_read = 0")
	}
	if req.SinceMillis > 0 {
		clauses = append(clauses, "m.received_at >= ?")
		args = append(args, req.SinceMillis)
	}
	if req.UntilMillis > 0 {
		clauses = append(clauses, "m.received_at <= ?")
		args = append(args, req.UntilMillis)
	}
	return strings.Join(clauses, " AND "), args, nil
}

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

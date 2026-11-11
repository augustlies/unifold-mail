package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
	"github.com/unifold-project/unifold/backend/internal/search"
)

// ToolSearchEmails is the dual-engine search tool.
const ToolSearchEmails = "search_emails"

// Paging policy of search_emails. Only the first search.SearchMaxLimit hits of
// a query can be paged through; a narrower query reaches older mail.
const (
	searchToolDefaultLimit = 20
	searchToolMaxLimit     = 50
)

func searchEmailsTool() mcp.Tool {
	return mcp.NewTool(ToolSearchEmails,
		mcp.WithDescription("Search the mail of the mailboxes this agent token may access. "+
			"1-2 character keywords (e.g. 发票) and longer phrases are both supported. "+
			"Returns summaries only; read full bodies with read_email_thread. Trash and junk are never searched."),
		mcp.WithString("query", mcp.Required(), mcp.Description("Keyword or phrase to search for.")),
		mcp.WithString("account_id", mcp.Description("Only search this mailbox (id from list_accounts).")),
		mcp.WithString("from", mcp.Description("Only keep mail whose sender name or address contains this text.")),
		mcp.WithBoolean("unread_only", mcp.Description("Only return unread mail.")),
		mcp.WithString("since", mcp.Description("Received at or after this time (RFC 3339 or YYYY-MM-DD).")),
		mcp.WithString("until", mcp.Description("Received at or before this time (RFC 3339 or YYYY-MM-DD, whole day).")),
		mcp.WithString("folder_role", mcp.Description("Optional folder role: inbox, sent, archive, starred, important, custom.")),
		mcp.WithNumber("limit", mcp.Description("Page size, default 20, max 50."), mcp.Min(1), mcp.Max(searchToolMaxLimit)),
		mcp.WithNumber("offset", mcp.Description("Number of hits to skip, default 0."), mcp.Min(0)),
		mcp.WithReadOnlyHintAnnotation(true),
		mcp.WithDestructiveHintAnnotation(false),
		mcp.WithIdempotentHintAnnotation(true),
		mcp.WithOpenWorldHintAnnotation(false),
	)
}

// searchHitView is the summary DTO of one hit. It never carries a body.
type searchHitView struct {
	MessageID string `json:"message_id"`
	ThreadID  string `json:"thread_id"`
	AccountID string `json:"account_id"`
	From      string `json:"from"`
	Subject   string `json:"subject"`
	Snippet   string `json:"snippet"`
	Date      string `json:"date"`
	Unread    bool   `json:"unread"`
}

// searchEmailsResult is the JSON payload of search_emails.
type searchEmailsResult struct {
	Messages   []searchHitView `json:"messages"`
	Count      int             `json:"count"`
	Offset     int             `json:"offset"`
	HasMore    bool            `json:"has_more"`
	NextOffset int             `json:"next_offset,omitempty"`
	Engine     string          `json:"engine"`
}

// searchArgs are the parsed tool arguments.
type searchArgs struct {
	req    search.SearchRequest
	from   string
	limit  int
	offset int
}

func searchEmailsHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, call mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionRead); err != nil {
			return toolScopeError(err), nil
		}
		agent, ok := middleware.AgentFromCtx(ctx)
		if !ok {
			return mcp.NewToolResultError("an agent token is required"), nil
		}
		if deps.Searcher == nil {
			return mcp.NewToolResultError("search is not available"), nil
		}
		args, err := parseSearchArgs(call)
		if err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		guard := middleware.AgentFolderFilter(ctx)
		if err := guard.CheckRole(args.req.FolderRole); err != nil {
			return toolScopeError(err), nil
		}
		accounts, err := searchAccountScope(ctx, deps, agent, args.req.AccountID)
		if err != nil {
			return toolScopeError(err), nil
		}
		hits, engine, err := runScopedSearch(ctx, deps.Searcher, agent.UserID, args, accounts)
		if err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		hits = guard.FilterSummaries(hits)
		payload, err := json.Marshal(pageSearchHits(ctx, hits, args, engine))
		if err != nil {
			return mcp.NewToolResultError("encode search result: " + err.Error()), nil
		}
		return mcp.NewToolResultText(string(payload)), nil
	}
}

// parseSearchArgs validates the tool arguments.
func parseSearchArgs(call mcp.CallToolRequest) (searchArgs, error) {
	query := strings.TrimSpace(call.GetString("query", ""))
	if query == "" {
		return searchArgs{}, errors.New("query is required")
	}
	since, err := parseSearchTime(call.GetString("since", ""), false)
	if err != nil {
		return searchArgs{}, err
	}
	until, err := parseSearchTime(call.GetString("until", ""), true)
	if err != nil {
		return searchArgs{}, err
	}
	limit := call.GetInt("limit", searchToolDefaultLimit)
	if limit <= 0 {
		limit = searchToolDefaultLimit
	}
	limit = min(limit, searchToolMaxLimit)
	offset := max(call.GetInt("offset", 0), 0)
	return searchArgs{
		req: search.SearchRequest{
			Query:       query,
			AccountID:   strings.TrimSpace(call.GetString("account_id", "")),
			FolderRole:  strings.ToLower(strings.TrimSpace(call.GetString("folder_role", ""))),
			UnreadOnly:  call.GetBool("unread_only", false),
			SinceMillis: since,
			UntilMillis: until,
		},
		from:   strings.ToLower(strings.TrimSpace(call.GetString("from", ""))),
		limit:  limit,
		offset: offset,
	}, nil
}

// parseSearchTime accepts RFC 3339 or a bare date; a bare "until" date covers
// the whole day (UTC).
func parseSearchTime(value string, endOfDay bool) (int64, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, nil
	}
	if t, err := time.Parse(time.RFC3339, value); err == nil {
		return t.UnixMilli(), nil
	}
	day, err := time.Parse(time.DateOnly, value)
	if err != nil {
		return 0, fmt.Errorf("invalid time %q: use RFC 3339 or YYYY-MM-DD", value)
	}
	if endOfDay {
		return day.Add(24*time.Hour).UnixMilli() - 1, nil
	}
	return day.UnixMilli(), nil
}

// searchAccountScope returns the mailbox ids to search. A requested mailbox
// outside the whitelist is refused, never widened; nil means "all mailboxes"
// for a wildcard token.
func searchAccountScope(ctx context.Context, deps Deps, agent middleware.AgentIdentity, accountID string) ([]string, error) {
	if accountID != "" && !strings.EqualFold(accountID, repository.AccountFilterAll) {
		if err := middleware.CheckAccountAllowedCtx(ctx, accountID); err != nil {
			return nil, err
		}
		return []string{accountID}, nil
	}
	if agent.AllowsAllAccounts() {
		return nil, nil
	}
	accounts, err := deps.Repo.ListAccounts(ctx, agent.UserID)
	if err != nil {
		return nil, fmt.Errorf("list accounts: %w", err)
	}
	ids := make([]string, 0, len(accounts))
	for _, account := range accounts {
		ids = append(ids, account.ID)
	}
	return middleware.FilterAllowedAccountIDsCtx(ctx, ids), nil
}

// runScopedSearch runs the engine once per mailbox in scope (or once across
// all mailboxes) and merges the hits newest first.
func runScopedSearch(ctx context.Context, searcher Searcher, userID string, args searchArgs,
	accounts []string) ([]repository.MessageSummary, string, error) {
	req := args.req
	req.Limit = min(args.offset+args.limit+1, search.SearchMaxLimit)
	if args.from != "" {
		req.Limit = search.SearchMaxLimit // the sender filter runs after the engine
	}
	scopes := accounts
	if scopes == nil {
		scopes = []string{repository.AccountFilterAll}
	}
	var hits []repository.MessageSummary
	engine := ""
	for _, accountID := range scopes {
		req.AccountID = accountID
		result, err := searcher.SearchMessages(ctx, userID, req)
		if err != nil {
			return nil, "", fmt.Errorf("search: %w", err)
		}
		engine = result.Engine
		hits = append(hits, result.Messages...)
	}
	sort.SliceStable(hits, func(i, j int) bool {
		if hits[i].ReceivedAt != hits[j].ReceivedAt {
			return hits[i].ReceivedAt > hits[j].ReceivedAt
		}
		return hits[i].ID > hits[j].ID
	})
	return hits, engine, nil
}

// pageSearchHits applies the whitelist and sender filters, then cuts the page.
func pageSearchHits(ctx context.Context, hits []repository.MessageSummary, args searchArgs, engine string) searchEmailsResult {
	kept := make([]repository.MessageSummary, 0, len(hits))
	for _, hit := range hits {
		if middleware.CheckAccountAllowedCtx(ctx, hit.AccountID) != nil {
			continue
		}
		if args.from != "" && !strings.Contains(strings.ToLower(hit.FromAddress), args.from) &&
			!strings.Contains(strings.ToLower(hit.FromName), args.from) {
			continue
		}
		kept = append(kept, hit)
	}
	result := searchEmailsResult{Messages: []searchHitView{}, Offset: args.offset, Engine: engine}
	if args.offset < len(kept) {
		end := min(args.offset+args.limit, len(kept))
		for _, hit := range kept[args.offset:end] {
			result.Messages = append(result.Messages, newSearchHitView(hit))
		}
		if end < len(kept) {
			result.HasMore, result.NextOffset = true, end
		}
	}
	result.Count = len(result.Messages)
	return result
}

func newSearchHitView(hit repository.MessageSummary) searchHitView {
	from := hit.FromAddress
	if name := strings.TrimSpace(hit.FromName); name != "" {
		from = fmt.Sprintf("%s <%s>", name, hit.FromAddress)
	}
	return searchHitView{
		MessageID: hit.ID,
		ThreadID:  hit.ThreadID,
		AccountID: hit.AccountID,
		From:      sanitizer.WrapUntrustedField(from),
		Subject:   sanitizer.WrapUntrustedField(hit.Subject),
		Snippet:   sanitizer.WrapUntrustedField(hit.Snippet),
		Date:      time.UnixMilli(hit.ReceivedAt).UTC().Format(time.RFC3339),
		Unread:    !hit.IsRead,
	}
}

// toolScopeError turns an Agent scope error into a tool error whose text
// starts with the shared ERR_AGENT_FORBIDDEN_* code.
func toolScopeError(err error) *mcp.CallToolResult {
	code := ""
	switch {
	case errors.Is(err, middleware.ErrAgentForbiddenFolder):
		code = middleware.ErrCodeAgentForbiddenFolder
	case errors.Is(err, middleware.ErrAgentForbiddenAccount):
		code = middleware.ErrCodeAgentForbiddenAccount
	case errors.Is(err, middleware.ErrAgentForbiddenPermission):
		code = middleware.ErrCodeAgentForbiddenPermission
	case errors.Is(err, middleware.ErrAgentForbiddenPermanentDelete):
		code = middleware.ErrCodeAgentForbiddenPermanentDelete
	default:
		return mcp.NewToolResultError(err.Error())
	}
	return mcp.NewToolResultError(code + ": " + err.Error())
}

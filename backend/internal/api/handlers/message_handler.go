package handlers

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/search"
)

// MessageReader is the read-only mail surface the handler needs: the unified
// inbox, one message, one conversation and the on-demand body reader. Every
// method is scoped to one user id, so a handler can never read across tenants
// (AGENTS.md 铁律 3).
type MessageReader interface {
	ListMessages(ctx context.Context, userID string, filter repository.MessageFilter) (*repository.MessageListResult, error)
	CountMessages(ctx context.Context, userID string, filter repository.MessageFilter) (int, error)
	GetMessage(ctx context.Context, userID, messageID string) (*repository.MessageHeader, error)
	ListAttachmentsByMessage(ctx context.Context, userID, messageID string) ([]repository.AttachmentRecord, error)
	EnsureMessageBody(ctx context.Context, userID, messageID string) (plainUTF8, htmlUTF8 string, err error)
	EnsureThreadBodies(ctx context.Context, userID, threadID string) ([]imapengine.ThreadMessageDetail, error)
}

// MessageSearcher is the dual-engine search of docs/BLUEPRINT.md §2.4.
type MessageSearcher interface {
	SearchMessages(ctx context.Context, userID string, req search.SearchRequest) (*search.SearchResult, error)
}

// MessageDetail is one message with its body and its attachment metadata, the
// shape the sandboxed reader renders.
type MessageDetail struct {
	Message     repository.MessageHeader      `json:"message"`
	BodyPlain   string                        `json:"body_plain"`
	BodyHTML    string                        `json:"body_html"`
	Attachments []repository.AttachmentRecord `json:"attachments"`
	// VerificationCode 是规则识别出的验证码，识别不出为空串（阅读区一键复制用）。
	VerificationCode string `json:"verification_code"`
}

// ThreadDetail is one conversation, oldest message first.
type ThreadDetail struct {
	ThreadID string                           `json:"thread_id"`
	Messages []imapengine.ThreadMessageDetail `json:"messages"`
}

// MessageHandler serves the read-only mail API: the unified inbox, one message,
// one conversation and the search that feeds them.
type MessageHandler struct {
	Repo     *repository.Repository
	Auth     *middleware.Authenticator
	Limiter  *middleware.Limiter
	Reader   MessageReader
	Searcher MessageSearcher
	// Either, when set, also lets gy_pat_ Agent tokens read mail; their calls
	// are bound to the token whitelist, never see trash/junk, get sanitized
	// bodies and are audited (message_agent_guard.go). Nil keeps human-only.
	Either *middleware.EitherAuthenticator
}

// NewMessageHandler wires the production defaults; tests may replace Reader and
// Searcher with fakes.
func NewMessageHandler(repo *repository.Repository, auth *middleware.Authenticator,
	reader MessageReader, searcher MessageSearcher) *MessageHandler {
	return &MessageHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(),
		Reader: reader, Searcher: searcher}
}

// RegisterProtected mounts the mail routes behind session/JWT auth (or human
// or Agent auth plus the read permission level when Either is set) and the
// general rate limiter.
func (h *MessageHandler) RegisterProtected(mux *http.ServeMux) {
	authenticate := h.Auth.Middleware
	if h.Either != nil {
		authenticate = h.Either.Middleware
	}
	readLevel := middleware.RequireAgentPermission(middleware.AgentPermissionRead)
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return authenticate(readLevel(h.Limiter.Middleware(handle(fn))))
	}
	mux.Handle("GET /api/v1/messages", protect(h.List))
	mux.Handle("GET /api/v1/messages/{id}", protect(h.Get))
	mux.Handle("GET /api/v1/threads/{thread_id}", protect(h.Thread))
}

// List returns one page of the unified inbox, or the hits of a search when q is
// set. The two branches share the same filters and the same envelope.
func (h *MessageHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	query := r.URL.Query()
	filter, apiErr := parseMessageFilter(query)
	if apiErr != nil {
		return apiErr
	}
	scope := h.agentScope(r)
	if apiErr := scope.checkListFilter(filter); apiErr != nil {
		return apiErr
	}
	userID := middleware.UserID(r)
	if q := strings.TrimSpace(query.Get("q")); q != "" {
		return h.search(w, r, scope, userID, q, filter)
	}
	if h.Reader == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "mail reading is not configured")
	}
	result, err := h.Reader.ListMessages(r.Context(), userID, filter)
	if err != nil {
		return messageError(err, "could not list messages")
	}
	messages := scope.filterSummaries(result.Messages)
	total := len(messages)
	if !scope.agent {
		count, err := h.Reader.CountMessages(r.Context(), userID, filter)
		if err != nil {
			return messageError(err, "could not count messages")
		}
		total = count
	}
	scope.audit(agentAuditListMessages, "messages", filter.AccountID, map[string]any{
		"folder_role": filter.FolderRole, "returned": len(messages)})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"messages": messages, "next_cursor": result.NextCursor,
		"total": total, "total_exact": !scope.agent})
	return nil
}

// search answers a query through the dual engine and reports which branch
// answered it, so the client can show "searched the server" hints.
func (h *MessageHandler) search(w http.ResponseWriter, r *http.Request, scope *agentMailScope,
	userID, query string, filter repository.MessageFilter) *apiError {
	if h.Searcher == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "search is not configured")
	}
	remote := queryBool(r.URL.Query(), "remote", false)
	if remote && scope.agent {
		return scope.deny(agentAuditListMessages, "messages", filter.AccountID, ErrAgentRemoteSearchForbidden)
	}
	result, err := h.Searcher.SearchMessages(r.Context(), userID, search.SearchRequest{
		Query: query, AccountID: filter.AccountID, FolderID: filter.FolderID,
		FolderRole: filter.FolderRole, Category: filter.Category, UnreadOnly: filter.UnreadOnly,
		Remote: remote,
		Dedup:  filter.Dedup, Limit: filter.Limit,
	})
	if err != nil {
		if errors.Is(err, search.ErrInvalidSearch) {
			return fail(http.StatusBadRequest, "INVALID_REQUEST", "the search query is not usable")
		}
		return messageError(err, "could not search messages")
	}
	messages := scope.filterSummaries(result.Messages)
	total := result.Total
	if scope.agent {
		total = len(messages)
	}
	scope.audit(agentAuditListMessages, "messages", filter.AccountID, map[string]any{
		"folder_role": filter.FolderRole, "search": true, "returned": len(messages)})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"messages": messages, "next_cursor": "", "total": total,
		"total_exact": result.TotalExact && !scope.agent, "has_more": result.HasMore,
		"engine": result.Engine, "remote_skipped": result.RemoteSkipped})
	return nil
}

// Get returns one message with its body, fetching the body on demand when the
// first sync only stored the envelope.
func (h *MessageHandler) Get(w http.ResponseWriter, r *http.Request) *apiError {
	messageID := r.PathValue("id")
	if strings.TrimSpace(messageID) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "message id is required")
	}
	if h.Reader == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "mail reading is not configured")
	}
	userID := middleware.UserID(r)
	msg, err := h.Reader.GetMessage(r.Context(), userID, messageID)
	if err != nil {
		return messageError(err, "could not load the message")
	}
	scope := h.agentScope(r)
	if apiErr := scope.checkMessage(*msg); apiErr != nil {
		return apiErr
	}
	plain, html, err := h.Reader.EnsureMessageBody(r.Context(), userID, messageID)
	if err != nil {
		return messageError(err, "could not load the message body")
	}
	attachments, err := h.Reader.ListAttachmentsByMessage(r.Context(), userID, messageID)
	if err != nil {
		return messageError(err, "could not load the attachments")
	}
	msg.BodyFetched = true
	scope.audit(agentAuditReadMessage, "message", messageID, map[string]any{"account_id": msg.AccountID})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"message": WrapAgentMessageBody(r, MessageDetail{
		Message: *msg, BodyPlain: plain, BodyHTML: html, Attachments: attachments,
		VerificationCode: verificationCodeFor(*msg, plain, html)})})
	return nil
}

// Thread returns one conversation with every body and attachment list, oldest
// message first, so the reader can stack it like a chat log.
func (h *MessageHandler) Thread(w http.ResponseWriter, r *http.Request) *apiError {
	threadID := r.PathValue("thread_id")
	if strings.TrimSpace(threadID) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "thread id is required")
	}
	if h.Reader == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "mail reading is not configured")
	}
	details, err := h.Reader.EnsureThreadBodies(r.Context(), middleware.UserID(r), threadID)
	if err != nil {
		return messageError(err, "could not load the conversation")
	}
	if len(details) == 0 {
		return fail(http.StatusNotFound, "NOT_FOUND", "conversation not found")
	}
	scope := h.agentScope(r)
	details, apiErr := scope.filterThread(threadID, details)
	if apiErr != nil {
		return apiErr
	}
	scope.audit(agentAuditReadThread, "thread", threadID, map[string]any{"returned": len(details)})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"thread": ThreadDetail{
		ThreadID: threadID, Messages: WrapAgentThreadBody(r, fillThreadVerificationCodes(details))}})
	return nil
}

// parseMessageFilter reads the query parameters of the unified inbox. account_id
// defaults to "all" and dedup to true, which is what the sidebar sends.
func parseMessageFilter(query map[string][]string) (repository.MessageFilter, *apiError) {
	values := func(key string) string {
		if list, ok := query[key]; ok && len(list) > 0 {
			return strings.TrimSpace(list[0])
		}
		return ""
	}
	filter := repository.MessageFilter{
		AccountID:  values("account_id"),
		FolderID:   values("folder_id"),
		FolderRole: values("folder_role"),
		Category:   values("category"),
		UnreadOnly: queryBool(query, "unread_only", false),
		Threaded:   true,
		Cursor:     values("cursor"),
	}
	if filter.AccountID == "" {
		filter.AccountID = repository.AccountFilterAll
	}
	dedup := queryBool(query, "dedup", true)
	filter.Dedup = &dedup
	if raw := values("limit"); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil || limit <= 0 {
			return filter, fail(http.StatusBadRequest, "INVALID_REQUEST", "limit must be a positive integer")
		}
		filter.Limit = limit
	}
	return filter, nil
}

// queryBool reads a boolean query parameter, accepting 1/true/yes and 0/false/no.
func queryBool(query map[string][]string, key string, fallback bool) bool {
	list, ok := query[key]
	if !ok || len(list) == 0 {
		return fallback
	}
	switch strings.ToLower(strings.TrimSpace(list[0])) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

// messageError maps a repository or engine failure onto the JSON envelope. A
// missing row and another tenant's row are both 404, so an id never reveals
// whether it exists elsewhere (AGENTS.md 铁律 3).
func messageError(err error, message string) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return fail(http.StatusGatewayTimeout, "TIMEOUT", "the mailbox did not answer in time")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}

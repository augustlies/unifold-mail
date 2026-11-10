package handlers

import (
	"context"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

// Sync policy of the manual trigger: one request may wait for the sync, but not
// forever, and the response summarises what the mailbox holds afterwards.
const (
	// ManualSyncTimeout bounds one manual sync so a slow server cannot pin a
	// request handler for minutes.
	ManualSyncTimeout = 2 * time.Minute
	// AttachmentStreamBuffer is the fixed copy buffer of a download; the bytes
	// are never held in memory (AGENTS.md 铁律 2).
	AttachmentStreamBuffer = imapengine.AttachmentStreamBuffer
)

// FolderLister lists the folders of one mailbox of one user and stores the
// per-folder overrides the settings screen sends.
type FolderLister interface {
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
	UpdateFolderOptions(ctx context.Context, userID, accountID, folderID string, role *string, syncEnabled *bool) (*repository.Folder, error)
}

// FolderOptionsRequest is the body of PATCH /api/v1/accounts/{id}/folders/{folder_id}.
// A nil field is left untouched, so the client may send only what changed.
type FolderOptionsRequest struct {
	Role        *string `json:"role"`
	SyncEnabled *bool   `json:"sync_enabled"`
}

// AccountSyncer runs the incremental sync of one mailbox.
type AccountSyncer interface {
	SyncAccount(ctx context.Context, userID, accountID string) error
}

// AttachmentStreamer streams the decoded bytes of one attachment.
type AttachmentStreamer interface {
	StreamAttachment(ctx context.Context, userID, attachmentID string, w io.Writer) (*repository.AttachmentRecord, error)
	StreamInlineByCID(ctx context.Context, userID, messageID, cid string, w io.Writer) (*repository.AttachmentRecord, error)
}

// AttachmentHandler serves the folder list, the manual sync trigger and the
// streaming attachment download. The account routes live here rather than in
// account_handler.go, which is already at its line budget.
type AttachmentHandler struct {
	Repo     *repository.Repository
	Auth     *middleware.Authenticator
	Limiter  *middleware.Limiter
	Folders  FolderLister
	Syncer   AccountSyncer
	Streamer AttachmentStreamer
}

// NewAttachmentHandler wires the production defaults; tests may replace the
// three services with fakes.
func NewAttachmentHandler(repo *repository.Repository, auth *middleware.Authenticator,
	folders FolderLister, syncer AccountSyncer, streamer AttachmentStreamer) *AttachmentHandler {
	return &AttachmentHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(),
		Folders: folders, Syncer: syncer, Streamer: streamer}
}

// RegisterProtected mounts the folder, sync and download routes behind
// session/JWT auth and the general rate limiter.
func (h *AttachmentHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/accounts/{id}/folders", protect(h.ListFolders))
	mux.Handle("PATCH /api/v1/accounts/{id}/folders/{folder_id}", protect(h.UpdateFolder))
	mux.Handle("POST /api/v1/accounts/{id}/sync", protect(h.Sync))
	mux.Handle("GET /api/v1/attachments/{id}/download", protect(h.Download))
}

// ListFolders returns the folders of one mailbox with their unread counters.
func (h *AttachmentHandler) ListFolders(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	userID := middleware.UserID(r)
	if _, apiErr := h.ownedAccount(r, userID, accountID); apiErr != nil {
		return apiErr
	}
	if h.Folders == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "folder listing is not configured")
	}
	folders, err := h.Folders.ListFoldersByAccount(r.Context(), userID, accountID)
	if err != nil {
		return messageError(err, "could not list the folders")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"folders": folders, "total": len(folders)})
	return nil
}

// UpdateFolder stores the role and the sync switch a user picked for one folder
// of one of their mailboxes. The account is resolved first, so a folder of
// another tenant is a 404 and never a silent no-op (AGENTS.md 铁律 3).
func (h *AttachmentHandler) UpdateFolder(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	folderID := r.PathValue("folder_id")
	userID := middleware.UserID(r)
	if _, apiErr := h.ownedAccount(r, userID, accountID); apiErr != nil {
		return apiErr
	}
	if strings.TrimSpace(folderID) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "folder id is required")
	}
	if h.Folders == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "folder listing is not configured")
	}
	var input FolderOptionsRequest
	if !middleware.DecodeJSON(w, r, &input) {
		return nil
	}
	if input.Role == nil && input.SyncEnabled == nil {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "a role or a sync flag is required")
	}
	if input.Role != nil && !repository.IsFolderRole(strings.ToLower(strings.TrimSpace(*input.Role))) {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "unknown folder role")
	}
	folder, err := h.Folders.UpdateFolderOptions(r.Context(), userID, accountID, folderID,
		input.Role, input.SyncEnabled)
	if err != nil {
		return messageError(err, "could not update the folder")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"folder": folder})
	return nil
}

// Sync triggers the incremental sync of one mailbox and reports the state it
// reached. A mailbox that is not configured for syncing is refused instead of
// silently doing nothing.
func (h *AttachmentHandler) Sync(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	userID := middleware.UserID(r)
	account, apiErr := h.ownedAccount(r, userID, accountID)
	if apiErr != nil {
		return apiErr
	}
	if h.Syncer == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "mailbox sync is not configured")
	}
	if !account.SyncEnabled {
		return fail(http.StatusConflict, "SYNC_DISABLED", "this mailbox is not enabled for syncing")
	}
	ctx, cancel := context.WithTimeout(r.Context(), ManualSyncTimeout)
	defer cancel()
	syncErr := h.Syncer.SyncAccount(ctx, userID, accountID)
	h.audit(r, accountID, syncErr)

	status := "ok"
	message := "the mailbox is up to date"
	if syncErr != nil {
		status, message = "error", "the mailbox could not be synchronised"
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"account_id": accountID, "status": status, "message": message,
		"synced": syncErr == nil, "started_at": time.Now().UnixMilli()})
	return nil
}

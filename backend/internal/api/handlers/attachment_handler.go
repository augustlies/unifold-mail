package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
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

// Download streams one attachment. The bytes go straight from the cache file or
// the IMAP literal to the response through a fixed buffer, so a 50MB attachment
// costs the same heap as a 50KB one.
func (h *AttachmentHandler) Download(w http.ResponseWriter, r *http.Request) *apiError {
	attachmentID := r.PathValue("id")
	userID := middleware.UserID(r)
	if strings.TrimSpace(attachmentID) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "attachment id is required")
	}
	if h.Streamer == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "attachment download is not configured")
	}
	query := r.URL.Query()
	inline := queryBool(query, "inline", false)
	cid := strings.TrimSpace(query.Get("cid"))
	messageID := strings.TrimSpace(query.Get("message_id"))

	// The metadata is read first so the headers are written before the first
	// byte of the body; a missing row is a 404 and never a half-written file.
	att, apiErr := h.attachmentMeta(r, userID, attachmentID, cid, messageID)
	if apiErr != nil {
		return apiErr
	}
	writeAttachmentHeaders(w, att, inline)

	var err error
	if cid != "" && messageID != "" {
		_, err = h.Streamer.StreamInlineByCID(r.Context(), userID, messageID, cid, w)
	} else {
		_, err = h.Streamer.StreamAttachment(r.Context(), userID, attachmentID, w)
	}
	if err != nil {
		// The headers are already sent, so the failure can only be logged by
		// the caller's access log; the client sees a truncated body.
		return nil
	}
	return nil
}

// attachmentMeta resolves the attachment a download addresses, either by id or
// through the cid: reference of an inline image.
func (h *AttachmentHandler) attachmentMeta(r *http.Request, userID, attachmentID, cid, messageID string) (*repository.AttachmentRecord, *apiError) {
	if cid != "" && messageID != "" {
		att, err := h.Repo.GetInlineAttachmentByCID(r.Context(), userID, messageID, cid)
		if err != nil {
			return nil, messageError(err, "could not load the attachment")
		}
		return att, nil
	}
	att, err := h.Repo.GetAttachment(r.Context(), userID, attachmentID)
	if err != nil {
		return nil, messageError(err, "could not load the attachment")
	}
	return att, nil
}

// writeAttachmentHeaders sets a safe content type, the disposition and the
// nosniff guard. Only a safe image type may be served inline, so an HTML part
// can never be rendered in the origin of the app.
func writeAttachmentHeaders(w http.ResponseWriter, att *repository.AttachmentRecord, inline bool) {
	contentType := safeContentType(att.ContentType)
	disposition := "attachment"
	if inline && isSafeInlineType(contentType) {
		disposition = "inline"
	}
	filename := strings.TrimSpace(att.Filename)
	if filename == "" {
		filename = "attachment"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disposition,
		map[string]string{"filename": filename}))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=0, must-revalidate")
	if att.SizeBytes > 0 && isRawTransferEncoding(att.Encoding) {
		w.Header().Set("Content-Length", fmt.Sprintf("%d", att.SizeBytes))
	}
}

func isRawTransferEncoding(encoding string) bool {
	switch strings.ToLower(strings.TrimSpace(encoding)) {
	case "", "7bit", "8bit", "binary":
		return true
	default:
		return false
	}
}

// safeContentType falls back to the octet stream for a missing or malformed
// content type, so a header can never carry a broken value.
func safeContentType(raw string) string {
	value := strings.TrimSpace(raw)
	if value == "" {
		return "application/octet-stream"
	}
	if _, _, err := mime.ParseMediaType(value); err != nil {
		return "application/octet-stream"
	}
	return value
}

// isSafeInlineType reports whether a content type may be rendered inline: only
// raster images, never SVG or HTML, which can carry script.
func isSafeInlineType(contentType string) bool {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}
	switch mediaType {
	case "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif":
		return true
	default:
		return false
	}
}

// ownedAccount resolves a mailbox of the caller; another user's id looks
// missing, so the API never confirms that an id exists elsewhere.
func (h *AttachmentHandler) ownedAccount(r *http.Request, userID, accountID string) (*repository.Account, *apiError) {
	if strings.TrimSpace(accountID) == "" {
		return nil, fail(http.StatusBadRequest, "INVALID_REQUEST", "mailbox id is required")
	}
	account, err := h.Repo.GetAccount(r.Context(), userID, accountID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, fail(http.StatusNotFound, "NOT_FOUND", "mailbox not found")
		}
		return nil, fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not load the mailbox")
	}
	return account, nil
}

// audit records a manual sync without any credential material.
func (h *AttachmentHandler) audit(r *http.Request, accountID string, syncErr error) {
	detail, err := json.Marshal(map[string]any{
		"account_id": accountID, "ok": syncErr == nil})
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), middleware.UserID(r), repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: "account.sync_requested",
		TargetType: "email_account", TargetID: accountID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

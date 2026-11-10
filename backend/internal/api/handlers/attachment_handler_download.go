package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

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

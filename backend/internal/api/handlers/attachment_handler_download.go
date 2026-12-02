package handlers

import (
	"encoding/json"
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

	// Resolve metadata before streaming so missing rows return a 404 without
	// committing a partial download response.
	att, apiErr := h.attachmentMeta(r, userID, attachmentID, cid, messageID)
	if apiErr != nil {
		return apiErr
	}
	streamWriter := &attachmentStreamResponseWriter{ResponseWriter: w, attachment: att, inline: inline}
	streamWriter.sniff = att.IsInline && safeContentType(att.ContentType) == "application/octet-stream"
	var err error
	if cid != "" && messageID != "" {
		_, err = h.Streamer.StreamInlineByCID(r.Context(), userID, messageID, cid, streamWriter)
	} else {
		_, err = h.Streamer.StreamAttachment(r.Context(), userID, attachmentID, streamWriter)
	}
	if err != nil {
		if streamWriter.started {
			// A response that already contains bytes cannot be replaced with an
			// error envelope; the client detects the interrupted stream.
			return nil
		}
		return messageError(err, "could not stream the attachment")
	}
	if err := streamWriter.start(); err != nil {
		return nil // the response was already started
	}
	return nil
}

// Keep only the first 512 decoded bytes for Content-Type detection, matching
// net/http. Never interpret active or unrecognized content as an inline image.
const attachmentSniffSize = 512

type attachmentStreamResponseWriter struct {
	http.ResponseWriter
	attachment *repository.AttachmentRecord
	inline     bool
	sniff      bool
	started    bool
	prefix     [attachmentSniffSize]byte
	prefixLen  int
}

func (w *attachmentStreamResponseWriter) Write(p []byte) (int, error) {
	if w.started {
		return w.ResponseWriter.Write(p)
	}
	if len(p) == 0 {
		return 0, nil
	}
	n := 0
	if w.sniff {
		n = copy(w.prefix[w.prefixLen:], p)
		w.prefixLen += n
		if w.prefixLen < len(w.prefix) {
			return n, nil
		}
	}
	if err := w.start(); err != nil {
		return n, err
	}
	if n == len(p) {
		return n, nil
	}
	written, err := w.ResponseWriter.Write(p[n:])
	return n + written, err
}

func (w *attachmentStreamResponseWriter) start() error {
	if w.started {
		return nil
	}
	att := *w.attachment
	if w.sniff && w.prefixLen != 0 {
		if detected := http.DetectContentType(w.prefix[:w.prefixLen]); isSafeInlineType(detected) {
			att.ContentType = detected
			if att.ContentID != "" && strings.EqualFold(strings.Trim(att.Filename, "<>"), att.ContentID) {
				att.Filename += "." + strings.TrimPrefix(strings.Replace(detected, "jpeg", "jpg", 1), "image/")
			}
		}
	}
	writeAttachmentHeaders(w.ResponseWriter, &att, w.inline)
	w.started = true
	if w.prefixLen != 0 {
		_, err := w.ResponseWriter.Write(w.prefix[:w.prefixLen])
		return err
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

// ownedAccount resolves a mailbox of the caller via loadOwnedAccount.
func (h *AttachmentHandler) ownedAccount(r *http.Request, userID, accountID string) (*repository.Account, *apiError) {
	return loadOwnedAccount(r, h.Repo, userID, accountID)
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

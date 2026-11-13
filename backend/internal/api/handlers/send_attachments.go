package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// errAgentAttachments refuses attachment fields on the Agent send path; the
// approval queue has no place for files yet (铁律 9: the gate itself is unchanged).
var errAgentAttachments = fail(http.StatusBadRequest, "INVALID_REQUEST", "Agent 发信暂不支持附件")

// hasAttachments reports whether the request names any upload or forwarded part.
func (in SendRequest) hasAttachments() bool {
	return len(cleanIDs(in.AttachmentIDs)) > 0 || len(cleanIDs(in.ForwardAttachmentIDs)) > 0
}

// resolveAttachments turns compose upload ids and original-mail attachment ids
// of userID into outgoing attachments. Ownership is checked through the
// user-scoped repository reads (foreign or unknown ids → repository.ErrNotFound),
// and the H08a count/size limits are checked against the stored sizes before any
// forwarded part is fetched. Forwarded parts are streamed to temporary files, so
// nothing is held in memory here; cleanup removes those files and is never nil.
func (h *SendHandler) resolveAttachments(ctx context.Context, userID string, uploadIDs, forwardIDs []string) ([]smtpengine.OutgoingAttachment, func(), error) {
	var temps []string
	cleanup := func() {
		for _, path := range temps {
			_ = os.Remove(path)
		}
	}
	uploadIDs, forwardIDs = uniqueIDs(uploadIDs), uniqueIDs(forwardIDs)
	if len(uploadIDs)+len(forwardIDs) == 0 {
		return nil, cleanup, nil
	}
	if h.Repo == nil || (len(forwardIDs) > 0 && h.Streamer == nil) {
		return nil, cleanup, errors.New("handlers: attachments are not configured")
	}
	if len(uploadIDs)+len(forwardIDs) > smtpengine.MaxAttachments {
		return nil, cleanup, fmt.Errorf("%w: 附件超过 %d 个", smtpengine.ErrInvalidRequest, smtpengine.MaxAttachments)
	}
	uploads := make([]*repository.ComposeUpload, 0, len(uploadIDs))
	forwards := make([]*repository.AttachmentRecord, 0, len(forwardIDs))
	var total int64
	checkSize := func(name string, size int64) error {
		if size > smtpengine.MaxAttachmentBytes {
			return fmt.Errorf("%w: 附件 %s 超过 20MB", smtpengine.ErrInvalidRequest, cleanUploadName(name))
		}
		if total += size; total > smtpengine.MaxTotalAttachmentSize {
			return fmt.Errorf("%w: 附件合计超过 25MB", smtpengine.ErrInvalidRequest)
		}
		return nil
	}
	for _, id := range uploadIDs {
		up, err := h.Repo.GetComposeUpload(ctx, userID, id)
		if err != nil {
			return nil, cleanup, err
		}
		if err := checkSize(up.Filename, up.SizeBytes); err != nil {
			return nil, cleanup, err
		}
		uploads = append(uploads, up)
	}
	for _, id := range forwardIDs {
		rec, err := h.Repo.GetAttachment(ctx, userID, id)
		if err != nil {
			return nil, cleanup, err
		}
		if err := checkSize(rec.Filename, rec.SizeBytes); err != nil {
			return nil, cleanup, err
		}
		forwards = append(forwards, rec)
	}

	out := make([]smtpengine.OutgoingAttachment, 0, len(uploads)+len(forwards))
	for _, up := range uploads {
		out = append(out, smtpengine.OutgoingAttachment{Filename: up.Filename, ContentType: up.ContentType,
			Size: up.SizeBytes, Open: openFile(up.Path)})
	}
	for _, rec := range forwards {
		path, size, err := h.spoolForward(ctx, userID, rec)
		if path != "" {
			temps = append(temps, path)
		}
		if err != nil {
			return nil, cleanup, err
		}
		out = append(out, smtpengine.OutgoingAttachment{Filename: rec.Filename, ContentType: rec.ContentType,
			Size: size, Open: openFile(path)})
	}
	return out, cleanup, nil
}

// spoolForward streams one original attachment into a temporary file next to
// the compose uploads (or the system temp dir) and returns its decoded size.
// More than MaxAttachmentBytes stops the copy. A returned path must be removed.
func (h *SendHandler) spoolForward(ctx context.Context, userID string, rec *repository.AttachmentRecord) (string, int64, error) {
	dir := ""
	if h.UploadDir != "" && filepath.Base(userID) == userID {
		dir = filepath.Join(h.UploadDir, userID)
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return "", 0, fmt.Errorf("handlers: forward attachment dir: %w", err)
		}
	}
	f, err := os.CreateTemp(dir, "forward-*.tmp")
	if err != nil {
		return "", 0, fmt.Errorf("handlers: forward attachment file: %w", err)
	}
	limited := &capWriter{w: f, left: smtpengine.MaxAttachmentBytes}
	_, streamErr := h.Streamer.StreamAttachment(ctx, userID, rec.ID, limited)
	closeErr := f.Close()
	switch {
	case limited.over:
		return f.Name(), 0, fmt.Errorf("%w: 附件 %s 超过 20MB", smtpengine.ErrInvalidRequest, cleanUploadName(rec.Filename))
	case streamErr != nil:
		return f.Name(), 0, fmt.Errorf("handlers: forward attachment: %w", streamErr)
	case closeErr != nil:
		return f.Name(), 0, fmt.Errorf("handlers: forward attachment file: %w", closeErr)
	}
	return f.Name(), limited.written, nil
}

// capWriter passes at most left bytes through and fails past the cap.
type capWriter struct {
	w             io.Writer
	left, written int64
	over          bool
}

func (c *capWriter) Write(p []byte) (int, error) {
	if int64(len(p)) > c.left {
		c.over = true
		return 0, errors.New("handlers: attachment exceeds the size cap")
	}
	n, err := c.w.Write(p)
	c.left -= int64(n)
	c.written += int64(n)
	return n, err
}

func openFile(path string) func() (io.ReadCloser, error) {
	return func() (io.ReadCloser, error) { return os.Open(path) }
}

// uniqueIDs is cleanIDs (action_handler.go) without repeated ids, keeping order.
func uniqueIDs(ids []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, id := range cleanIDs(ids) {
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// removeUsedUploads deletes the compose uploads a sent mail carried: row first
// (user scoped), then the file. The mail is already out, so failures are
// ignored; the janitor removes leftovers after 24 hours.
func (h *SendHandler) removeUsedUploads(ctx context.Context, userID string, ids []string) {
	if h.Repo == nil {
		return
	}
	for _, id := range uniqueIDs(ids) {
		up, err := h.Repo.GetComposeUpload(ctx, userID, id)
		if err == nil && h.Repo.DeleteComposeUpload(ctx, userID, id) == nil {
			_ = os.Remove(up.Path)
		}
	}
}

// auditUserSend writes mail.sent_by_user with counts only: no addresses,
// subject or body.
func (h *SendHandler) auditUserSend(r *http.Request, userID string, in SendRequest, atts []smtpengine.OutgoingAttachment) {
	if h.Repo == nil {
		return
	}
	recipients := 0
	for _, group := range [][]string{in.To, in.CC, in.BCC} {
		recipients += len(cleanIDs(group))
	}
	var size int64
	for _, att := range atts {
		size += att.Size
	}
	accountID := strings.TrimSpace(in.AccountID)
	detail, _ := json.Marshal(map[string]any{"account_id": accountID, "recipient_count": recipients,
		"attachment_count": len(atts), "attachment_bytes": size,
		"is_reply":   strings.TrimSpace(in.InReplyToMessageID) != "",
		"is_forward": strings.TrimSpace(in.ForwardOfMessageID) != "" || len(cleanIDs(in.ForwardAttachmentIDs)) > 0})
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: "mail.sent_by_user",
		TargetType: "email_account", TargetID: accountID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

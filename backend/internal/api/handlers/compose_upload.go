package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// Compose upload error codes and limits.
const (
	ErrCodeAttachmentTooLarge  = "ERR_ATTACHMENT_TOO_LARGE"
	ErrCodeUploadQuotaExceeded = "ERR_UPLOAD_QUOTA_EXCEEDED"
	MaxComposeUploadTotal      = 100 << 20 // unsent uploads one user may keep on disk
	composeUploadRequestLimit  = 21 << 20  // one 20MB file plus multipart framing
)

// ComposeUploadHandler stores compose-window files under Dir/<userID>/<id>.bin.
// Human sessions only (gy_pat_ → 401) with CSRF, via Authenticator.Middleware.
type ComposeUploadHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
	Dir     string
	quota   sync.Mutex // serialises sum-check-insert so parallel uploads respect the quota
}

// NewComposeUploadHandler wires the handler with the general rate limiter.
func NewComposeUploadHandler(repo *repository.Repository, auth *middleware.Authenticator, dir string) *ComposeUploadHandler {
	return &ComposeUploadHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(), Dir: dir}
}

// RegisterProtected mounts POST /api/v1/compose/uploads and DELETE …/{id}.
func (h *ComposeUploadHandler) RegisterProtected(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/compose/uploads", h.Auth.Middleware(h.Limiter.Middleware(handle(h.Upload))))
	mux.Handle("DELETE /api/v1/compose/uploads/{id}", h.Auth.Middleware(h.Limiter.Middleware(handle(h.Delete))))
}

var ( // shared and never mutated
	errUploadTooLarge = fail(http.StatusRequestEntityTooLarge, ErrCodeAttachmentTooLarge, "单个附件不能超过 20MB")
	errUploadQuota    = fail(http.StatusRequestEntityTooLarge, ErrCodeUploadQuotaExceeded, "未发出的附件合计不能超过 100MB，请先删掉一些")
	errUploadStore    = fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not store the upload")
)

// Upload streams the multipart "file" field to disk and records it.
func (h *ComposeUploadHandler) Upload(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	if userID == "" || filepath.Base(userID) != userID || h.Dir == "" {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "uploads are not available")
	}
	r.Body = http.MaxBytesReader(w, r.Body, composeUploadRequestLimit)
	part, apiErr := filePart(r)
	if apiErr != nil {
		return apiErr
	}
	defer part.Close()
	filename := cleanUploadName(part.FileName())
	contentType := uploadContentType(part.Header.Get("Content-Type"), filename)
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return errUploadStore
	}
	id := hex.EncodeToString(raw[:])
	path := filepath.Join(h.Dir, userID, id+".bin")
	size, apiErr := writeUploadFile(path, part)
	if apiErr != nil {
		return apiErr
	}
	up, apiErr := h.record(r, userID, repository.NewComposeUpload{
		ID: id, Filename: filename, ContentType: contentType, SizeBytes: size, Path: path})
	if apiErr != nil {
		_ = os.Remove(path)
		return apiErr
	}
	h.audit(r, userID, up)
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"id": up.ID, "filename": up.Filename,
		"content_type": up.ContentType, "size_bytes": up.SizeBytes})
	return nil
}

// record checks the per-user quota and inserts the row under the quota lock.
func (h *ComposeUploadHandler) record(r *http.Request, userID string, in repository.NewComposeUpload) (*repository.ComposeUpload, *apiError) {
	h.quota.Lock()
	defer h.quota.Unlock()
	used, err := h.Repo.SumComposeUploadBytes(r.Context(), userID)
	if err != nil {
		return nil, errUploadStore
	}
	if used+in.SizeBytes > MaxComposeUploadTotal {
		return nil, errUploadQuota
	}
	up, err := h.Repo.CreateComposeUpload(r.Context(), userID, in)
	if err != nil {
		return nil, errUploadStore
	}
	return up, nil
}

// Delete removes one upload of the caller: row first, then the file.
func (h *ComposeUploadHandler) Delete(w http.ResponseWriter, r *http.Request) *apiError {
	userID, id := middleware.UserID(r), r.PathValue("id")
	up, err := h.Repo.GetComposeUpload(r.Context(), userID, id)
	if err == nil {
		err = h.Repo.DeleteComposeUpload(r.Context(), userID, id)
	}
	if errors.Is(err, repository.ErrNotFound) {
		return fail(http.StatusNotFound, "NOT_FOUND", "upload not found")
	}
	if err == nil {
		if err = os.Remove(up.Path); errors.Is(err, os.ErrNotExist) {
			err = nil
		}
	}
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not delete the upload")
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// filePart advances the multipart stream to the "file" field.
func filePart(r *http.Request) (*multipart.Part, *apiError) {
	mr, err := r.MultipartReader()
	if err != nil {
		return nil, fail(http.StatusBadRequest, "INVALID_REQUEST", "body must be multipart/form-data with a file field")
	}
	for {
		part, err := mr.NextPart()
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				return nil, errUploadTooLarge
			}
			return nil, fail(http.StatusBadRequest, "INVALID_REQUEST", "multipart body has no file field")
		}
		if part.FormName() == "file" {
			return part, nil
		}
		_ = part.Close()
	}
}

// writeUploadFile streams src into a new file at path, counting bytes; past
// smtpengine.MaxAttachmentBytes or on any failure the file is removed.
func writeUploadFile(path string, src io.Reader) (int64, *apiError) {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return 0, errUploadStore
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, errUploadStore
	}
	n, copyErr := io.Copy(f, io.LimitReader(src, smtpengine.MaxAttachmentBytes+1))
	closeErr := f.Close()
	var maxErr *http.MaxBytesError
	switch {
	case n > smtpengine.MaxAttachmentBytes, errors.As(copyErr, &maxErr):
		_ = os.Remove(path)
		return 0, errUploadTooLarge
	case copyErr != nil, closeErr != nil:
		_ = os.Remove(path)
		return 0, fail(http.StatusBadRequest, "INVALID_REQUEST", "upload was interrupted")
	}
	return n, nil
}

// cleanUploadName repeats smtpengine's unexported cleanAttachmentName (H08a):
// drop any path, control/format characters and quotes, cap at 200 runes.
func cleanUploadName(name string) string {
	name = name[strings.LastIndexAny(name, `/\`)+1:] // -1 + 1 keeps the whole name
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '"' || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, name)
	runes := []rune(strings.TrimSpace(name))
	name = string(runes[:min(len(runes), 200)])
	if name == "" || name == "." || name == ".." {
		return "attachment"
	}
	return name
}

// uploadContentType: client media type, else by extension, else octet-stream.
func uploadContentType(given, filename string) string {
	for _, raw := range []string{given, mime.TypeByExtension(filepath.Ext(filename))} {
		mediaType, _, err := mime.ParseMediaType(strings.TrimSpace(raw))
		if err == nil && strings.Contains(mediaType, "/") {
			return mediaType
		}
	}
	return "application/octet-stream"
}

// audit records mail.upload_created with only the size and the extension.
func (h *ComposeUploadHandler) audit(r *http.Request, userID string, up *repository.ComposeUpload) {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(up.Filename), "."))
	if len([]rune(ext)) > 16 {
		ext = ""
	}
	detail, _ := json.Marshal(map[string]any{"size_bytes": up.SizeBytes, "extension": ext})
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: "mail.upload_created",
		TargetType: "compose_upload", TargetID: up.ID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

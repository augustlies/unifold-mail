package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// maxBackupImportBody caps the import request; a config package is a few KB.
const maxBackupImportBody = 1 << 20

// BackupHandler serves the backup-password protected configuration export and
// import (docs/BLUEPRINT.md 2.9). Both routes are human sessions only and
// limited to administrators.
type BackupHandler struct {
	Repo    *repository.Repository
	KEK     []byte
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
	// Snapshot backs POST /backup/snapshot; nil or in-memory answers 503.
	Snapshot SnapshotDB

	// busy is a capacity-1 semaphore: each Argon2id run takes 64MB, so only
	// one export or import may run at a time on a 1GB host.
	busy chan struct{}
}

// NewBackupHandler wires the handler with the general rate limiter.
func NewBackupHandler(repo *repository.Repository, kek []byte, auth *middleware.Authenticator) *BackupHandler {
	return &BackupHandler{Repo: repo, KEK: kek, Auth: auth,
		Limiter: middleware.NewGeneralLimiter(), busy: make(chan struct{}, 1)}
}

// RegisterProtected mounts export, import and snapshot behind the session middleware;
// gy_pat_ Agent tokens are not sessions and get 401.
func (h *BackupHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("POST /api/v1/system/backup/export", protect(h.Export))
	mux.Handle("POST /api/v1/system/backup/import", protect(h.Import))
	mux.Handle("POST /api/v1/system/backup/snapshot", protect(h.DownloadSnapshot))
}

type backupExportRequest struct {
	CurrentPassword string `json:"current_password"`
	BackupPassword  string `json:"backup_password"`
}

type backupImportRequest struct {
	BackupPassword string          `json:"backup_password"`
	Package        json.RawMessage `json:"package"`
}

// Export seals the caller's configuration with the backup password.
func (h *BackupHandler) Export(w http.ResponseWriter, r *http.Request) *apiError {
	if !middleware.IsAdmin(r) {
		return fail(http.StatusForbidden, "FORBIDDEN", "only an administrator can export a backup")
	}
	var req backupExportRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	release, apiErr := h.acquire()
	if apiErr != nil {
		return apiErr
	}
	defer release()

	userID := middleware.UserID(r)
	user, err := h.Repo.GetUserByID(r.Context(), userID)
	if err != nil {
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	if ok, err := crypto.VerifyPassword(req.CurrentPassword, user.PasswordHash); err != nil || !ok {
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid password")
	}
	payload, count, err := buildBackupPayload(r.Context(), h.Repo, h.KEK, userID)
	if err != nil {
		return fail(http.StatusInternalServerError, "ERR_BACKUP_EXPORT_FAILED", "could not assemble the backup")
	}
	pkg, err := crypto.EncryptBackupPayload(req.BackupPassword, payload)
	clear(payload)
	if err != nil {
		if errors.Is(err, crypto.ErrBackupPasswordTooShort) {
			return backupPasswordTooShort()
		}
		return fail(http.StatusInternalServerError, "ERR_BACKUP_EXPORT_FAILED", "could not encrypt the backup")
	}
	h.audit(r, "backup.export", map[string]int{"account_count": count})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"filename": "unifold-config-" + time.Now().UTC().Format("20060102") + ".unifold.enc",
		"package":  json.RawMessage(pkg),
	})
	return nil
}

// Import decrypts a package with the backup password and re-seals every
// credential with this host's KEK.
func (h *BackupHandler) Import(w http.ResponseWriter, r *http.Request) *apiError {
	if !middleware.IsAdmin(r) {
		return fail(http.StatusForbidden, "FORBIDDEN", "only an administrator can import a backup")
	}
	var req backupImportRequest
	r.Body = http.MaxBytesReader(w, r.Body, maxBackupImportBody)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return fail(http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "the backup package exceeds 1MB")
		}
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "request body must be valid JSON")
	}
	release, apiErr := h.acquire()
	if apiErr != nil {
		return apiErr
	}
	defer release()

	payload, err := crypto.DecryptBackupPayload(req.BackupPassword, req.Package)
	if err != nil {
		switch {
		case errors.Is(err, crypto.ErrBackupPasswordTooShort):
			return backupPasswordTooShort()
		case errors.Is(err, crypto.ErrBackupDecrypt):
			return fail(http.StatusBadRequest, "ERR_BACKUP_DECRYPT_FAILED",
				"wrong backup password or the package was modified")
		default:
			return backupFormatInvalid()
		}
	}
	result, err := restoreBackupPayload(r.Context(), h.Repo, h.KEK, middleware.UserID(r), payload)
	clear(payload)
	if err != nil {
		if errors.Is(err, errBackupPayload) {
			return backupFormatInvalid()
		}
		return fail(http.StatusInternalServerError, "ERR_BACKUP_IMPORT_FAILED", "could not restore the backup")
	}
	skipped := result.Skipped
	if skipped == nil {
		skipped = []string{}
	}
	h.audit(r, "backup.import", map[string]int{
		"imported": result.Imported, "skipped": len(skipped),
		"agent_tokens_not_restored": result.AgentTokensNotRestored})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"imported": result.Imported, "skipped": skipped,
		"agent_tokens_not_restored": result.AgentTokensNotRestored,
	})
	return nil
}

// acquire takes the backup semaphore or answers 429 when another run holds it.
func (h *BackupHandler) acquire() (func(), *apiError) {
	select {
	case h.busy <- struct{}{}:
		return func() { <-h.busy }, nil
	default:
		return nil, fail(http.StatusTooManyRequests, "ERR_BACKUP_BUSY",
			"another backup operation is running, please retry shortly")
	}
}

// audit records counts only: never passwords, credentials or package bytes.
func (h *BackupHandler) audit(r *http.Request, action string, counts map[string]int) {
	detail, err := json.Marshal(counts)
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), middleware.UserID(r), repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action, TargetType: "system",
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

func backupPasswordTooShort() *apiError {
	return fail(http.StatusBadRequest, "ERR_BACKUP_PASSWORD_TOO_SHORT",
		"the backup password must be at least 8 characters")
}

func backupFormatInvalid() *apiError {
	return fail(http.StatusBadRequest, "ERR_BACKUP_FORMAT_INVALID", "the file is not a valid backup package")
}

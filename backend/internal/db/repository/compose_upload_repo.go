package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// ComposeUpload is one file uploaded in the compose window and not yet sent.
// Path is the server-side file location and never leaves the API.
type ComposeUpload struct {
	ID          string `json:"id"`
	UserID      string `json:"-"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	SizeBytes   int64  `json:"size_bytes"`
	Path        string `json:"-"`
	CreatedAt   int64  `json:"created_at"`
}

// NewComposeUpload describes a stored upload. ID is chosen by the caller
// because the file on disk is already named after it; an empty ID gets a fresh one.
type NewComposeUpload struct {
	ID          string
	Filename    string
	ContentType string
	SizeBytes   int64
	Path        string
}

// ExpiredComposeUpload is the minimal row the cleanup job needs.
type ExpiredComposeUpload struct {
	ID     string
	UserID string
	Path   string
}

// CreateComposeUpload records one upload of userID.
func (r *Repository) CreateComposeUpload(ctx context.Context, userID string, in NewComposeUpload) (*ComposeUpload, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if in.Filename == "" || in.ContentType == "" || in.Path == "" || in.SizeBytes < 0 {
		return nil, fmt.Errorf("%w: filename, content type, path and size are required", ErrInvalidArgument)
	}
	up := &ComposeUpload{ID: in.ID, UserID: userID, Filename: in.Filename,
		ContentType: in.ContentType, SizeBytes: in.SizeBytes, Path: in.Path, CreatedAt: nowMillis()}
	if up.ID == "" {
		up.ID = newID()
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO compose_uploads (id, user_id, filename, content_type, size_bytes, path, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		up.ID, userID, up.Filename, up.ContentType, up.SizeBytes, up.Path, up.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create compose upload: %w", err)
	}
	return up, nil
}

// GetComposeUpload returns one upload of userID, or ErrNotFound.
func (r *Repository) GetComposeUpload(ctx context.Context, userID, id string) (*ComposeUpload, error) {
	up := &ComposeUpload{}
	err := r.db.QueryRowContext(ctx, `
		SELECT id, user_id, filename, content_type, size_bytes, path, created_at
		FROM compose_uploads WHERE user_id = ? AND id = ?`, userID, id).
		Scan(&up.ID, &up.UserID, &up.Filename, &up.ContentType, &up.SizeBytes, &up.Path, &up.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("compose upload: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: get compose upload: %w", err)
	}
	return up, nil
}

// DeleteComposeUpload removes the row of one upload of userID (the caller
// deletes the file). Unknown or foreign ids return ErrNotFound.
func (r *Repository) DeleteComposeUpload(ctx context.Context, userID, id string) error {
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM compose_uploads WHERE user_id = ? AND id = ?`, userID, id)
	if err != nil {
		return fmt.Errorf("repository: delete compose upload: %w", err)
	}
	return requireAffected(res, "delete compose upload")
}

// SumComposeUploadBytes returns the total size of userID's unsent uploads.
func (r *Repository) SumComposeUploadBytes(ctx context.Context, userID string) (int64, error) {
	var total int64
	err := r.db.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(size_bytes), 0) FROM compose_uploads WHERE user_id = ?`, userID).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("repository: sum compose uploads: %w", err)
	}
	return total, nil
}

// ListExpiredComposeUploads is a system-level scan for the cleanup job: it
// lists uploads of every user created before olderThanMs, oldest first, and
// returns only id, user_id and path so each row can then be deleted through
// the user-scoped DeleteComposeUpload. It deliberately has no userID filter.
func (r *Repository) ListExpiredComposeUploads(ctx context.Context, olderThanMs int64, limit int) ([]ExpiredComposeUpload, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, user_id, path FROM compose_uploads
		WHERE created_at < ? ORDER BY created_at, id LIMIT ?`, olderThanMs, limit)
	if err != nil {
		return nil, fmt.Errorf("repository: list expired compose uploads: %w", err)
	}
	defer rows.Close()
	var out []ExpiredComposeUpload
	for rows.Next() {
		var e ExpiredComposeUpload
		if err := rows.Scan(&e.ID, &e.UserID, &e.Path); err != nil {
			return nil, fmt.Errorf("repository: scan expired compose upload: %w", err)
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list expired compose uploads: %w", err)
	}
	return out, nil
}

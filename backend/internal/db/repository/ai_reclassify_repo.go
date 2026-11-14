package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
)

// AIReclassifyJob represents a per-user background job to reclassify existing messages.
type AIReclassifyJob struct {
	UserID           string
	SinceMs          int64
	CursorReceivedAt int64
	CursorID         string
	Total            int
	Done             int
	Status           string
	LastError        string
	StartedAt        int64
	UpdatedAt        int64
}

// AIReclassifyCandidate is a message eligible for reclassification.
type AIReclassifyCandidate struct {
	ID          string
	Subject     string
	FromName    string
	FromAddress string
	Snippet     string
	BodyFetched bool
	ReceivedAt  int64
}

// CountReclassifyCandidates counts messages for userID since sinceMs, excluding sent/drafts/trash/junk.
func (r *Repository) CountReclassifyCandidates(ctx context.Context, userID string, sinceMs int64) (int, error) {
	if userID == "" {
		return 0, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	var count int
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM messages m
		JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
		WHERE m.user_id = ? AND m.received_at >= ?
		  AND f.role NOT IN ('sent', 'drafts', 'trash', 'junk')
		  AND LOWER(TRIM(m.from_address)) NOT IN (SELECT from_address FROM sender_rules WHERE user_id = m.user_id)`,
		userID, sinceMs,
	).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("repository: count reclassify candidates: %w", err)
	}
	return count, nil
}

// StartReclassifyJob creates or overwrites the reclassify job for userID unless one is already active.
func (r *Repository) StartReclassifyJob(ctx context.Context, userID string, sinceMs int64, total int, nowMs int64) (AIReclassifyJob, error) {
	if userID == "" {
		return AIReclassifyJob{}, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	var existingStatus string
	err := r.db.QueryRowContext(ctx, `SELECT status FROM ai_reclassify_jobs WHERE user_id = ?`, userID).Scan(&existingStatus)
	if err == nil && (existingStatus == "running" || existingStatus == "waiting_quota") {
		return AIReclassifyJob{}, fmt.Errorf("%w: reclassify job already active", ErrConflict)
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return AIReclassifyJob{}, fmt.Errorf("repository: check reclassify job: %w", err)
	}

	_, err = r.db.ExecContext(ctx, `
		INSERT INTO ai_reclassify_jobs (
			user_id, since_ms, cursor_received_at, cursor_id,
			total, done, status, last_error, started_at, updated_at
		) VALUES (?, ?, ?, '', ?, 0, 'running', '', ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET
			since_ms = excluded.since_ms,
			cursor_received_at = excluded.cursor_received_at,
			cursor_id = '',
			total = excluded.total,
			done = 0,
			status = 'running',
			last_error = '',
			started_at = excluded.started_at,
			updated_at = excluded.updated_at`,
		userID, sinceMs, int64(math.MaxInt64), total, nowMs, nowMs,
	)
	if err != nil {
		return AIReclassifyJob{}, fmt.Errorf("repository: start reclassify job: %w", err)
	}
	return r.GetReclassifyJob(ctx, userID)
}

// GetReclassifyJob returns the reclassify job for userID, or ErrNotFound if none exists.
func (r *Repository) GetReclassifyJob(ctx context.Context, userID string) (AIReclassifyJob, error) {
	if userID == "" {
		return AIReclassifyJob{}, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	var job AIReclassifyJob
	err := r.db.QueryRowContext(ctx, `
		SELECT user_id, since_ms, cursor_received_at, cursor_id,
		       total, done, status, last_error, started_at, updated_at
		FROM ai_reclassify_jobs
		WHERE user_id = ?`, userID,
	).Scan(
		&job.UserID, &job.SinceMs, &job.CursorReceivedAt, &job.CursorID,
		&job.Total, &job.Done, &job.Status, &job.LastError, &job.StartedAt, &job.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return AIReclassifyJob{}, ErrNotFound
	}
	if err != nil {
		return AIReclassifyJob{}, fmt.Errorf("repository: get reclassify job: %w", err)
	}
	return job, nil
}

// ListReclassifyCandidates returns keyset-paginated messages for userID in descending (received_at, id) order.
func (r *Repository) ListReclassifyCandidates(ctx context.Context, userID string, sinceMs, afterReceivedAt int64, afterID string, limit int) ([]AIReclassifyCandidate, error) {
	if userID == "" {
		return nil, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = 20
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT m.id, m.subject, m.from_name, m.from_address, m.snippet, m.body_fetched, m.received_at
		FROM messages m
		JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
		WHERE m.user_id = ? AND m.received_at >= ?
		  AND f.role NOT IN ('sent', 'drafts', 'trash', 'junk')
		  AND LOWER(TRIM(m.from_address)) NOT IN (SELECT from_address FROM sender_rules WHERE user_id = m.user_id)
		  AND (m.received_at < ? OR (m.received_at = ? AND m.id < ?))
		ORDER BY m.received_at DESC, m.id DESC
		LIMIT ?`,
		userID, sinceMs, afterReceivedAt, afterReceivedAt, afterID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("repository: list reclassify candidates: %w", err)
	}
	defer rows.Close()

	var out []AIReclassifyCandidate
	for rows.Next() {
		var c AIReclassifyCandidate
		var bodyFetched int
		if err := rows.Scan(&c.ID, &c.Subject, &c.FromName, &c.FromAddress, &c.Snippet, &bodyFetched, &c.ReceivedAt); err != nil {
			return nil, fmt.Errorf("repository: scan reclassify candidate: %w", err)
		}
		c.BodyFetched = bodyFetched != 0
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list reclassify candidates: %w", err)
	}
	return out, nil
}

// AdvanceReclassifyJob updates cursor, done count, status, and last_error for userID's job.
func (r *Repository) AdvanceReclassifyJob(ctx context.Context, userID string, cursorAt int64, cursorID string, doneDelta int, status, lastError string, nowMs int64) error {
	if userID == "" {
		return fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	_, err := r.db.ExecContext(ctx, `
		UPDATE ai_reclassify_jobs
		SET cursor_received_at = ?, cursor_id = ?, done = done + ?,
		    status = ?, last_error = ?, updated_at = ?
		WHERE user_id = ?`,
		cursorAt, cursorID, doneDelta, status, lastError, nowMs, userID,
	)
	if err != nil {
		return fmt.Errorf("repository: advance reclassify job: %w", err)
	}
	return nil
}

// StopReclassifyJob marks an active reclassify job as stopped.
func (r *Repository) StopReclassifyJob(ctx context.Context, userID string, nowMs int64) error {
	if userID == "" {
		return fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	_, err := r.db.ExecContext(ctx, `
		UPDATE ai_reclassify_jobs
		SET status = 'stopped', updated_at = ?
		WHERE user_id = ? AND status IN ('running', 'waiting_quota')`,
		nowMs, userID,
	)
	if err != nil {
		return fmt.Errorf("repository: stop reclassify job: %w", err)
	}
	return nil
}

// ListActiveReclassifyUsers is a system-level scheduler query returning only user IDs with active reclassify jobs.
func (r *Repository) ListActiveReclassifyUsers(ctx context.Context) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT user_id FROM ai_reclassify_jobs WHERE status IN ('running', 'waiting_quota')`,
	)
	if err != nil {
		return nil, fmt.Errorf("repository: list active reclassify users: %w", err)
	}
	defer rows.Close()

	var users []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("repository: scan active reclassify user: %w", err)
		}
		users = append(users, id)
	}
	return users, rows.Err()
}

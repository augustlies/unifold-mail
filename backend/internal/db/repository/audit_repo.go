package repository

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Audit actor types recorded in audit_logs.actor_type.
const (
	ActorUser       = "user"
	ActorAgentToken = "agent_token"
	ActorSystem     = "system"
)

// Audit pagination bounds. The server never returns an unbounded history.
const (
	DefaultAuditLimit = 50
	MaxAuditLimit     = 200
)

// AuditEntry is one row of audit_logs. DetailJSON carries a redacted argument
// summary and must never contain passwords, credentials or message bodies
// (AGENTS.md 铁律 6).
type AuditEntry struct {
	ID         int64  `json:"id"`
	UserID     string `json:"user_id"`
	ActorType  string `json:"actor_type"`
	ActorID    string `json:"actor_id"`
	ActorName  string `json:"actor_name"`
	Action     string `json:"action"`
	TargetType string `json:"target_type"`
	TargetID   string `json:"target_id"`
	IPAddress  string `json:"ip_address"`
	DetailJSON string `json:"detail_json"`
	CreatedAt  int64  `json:"created_at"`
}

// NewAuditLog describes one audit record to append.
type NewAuditLog struct {
	ActorType  string
	ActorID    string
	Action     string
	TargetType string
	TargetID   string
	IPAddress  string
	DetailJSON string
}

const auditColumns = `id, user_id, actor_type, actor_id, action, target_type,
	target_id, ip_address, detail_json, created_at`

// InsertAuditLog appends one record for userID and returns its row id.
func (r *Repository) InsertAuditLog(ctx context.Context, userID string, in NewAuditLog) (int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if strings.TrimSpace(in.Action) == "" {
		return 0, fmt.Errorf("%w: audit action is required", ErrInvalidArgument)
	}
	actorType := in.ActorType
	if actorType == "" {
		actorType = ActorUser
	}
	switch actorType {
	case ActorUser, ActorAgentToken, ActorSystem:
	default:
		return 0, fmt.Errorf("%w: unknown actor type %q", ErrInvalidArgument, actorType)
	}
	actorID := in.ActorID
	if actorID == "" {
		actorID = userID
	}
	detail := in.DetailJSON
	if strings.TrimSpace(detail) == "" {
		detail = "{}"
	}
	if err := validateJSON(detail, "detail_json"); err != nil {
		return 0, err
	}

	res, err := r.db.ExecContext(ctx, `
		INSERT INTO audit_logs (user_id, actor_type, actor_id, action, target_type,
			target_id, ip_address, detail_json, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		userID, actorType, actorID, in.Action, in.TargetType, in.TargetID,
		in.IPAddress, detail, nowMillis())
	if err != nil {
		return 0, fmt.Errorf("repository: insert audit log: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, fmt.Errorf("repository: insert audit log: %w", err)
	}
	return id, nil
}

// ListAuditLogs returns one page of userID's audit history, newest first.
// limit is clamped to [1, MaxAuditLimit] and a negative offset is treated as 0.
func (r *Repository) ListAuditLogs(ctx context.Context, userID string, limit, offset int) ([]AuditEntry, error) {
	return r.ListAuditLogsByAction(ctx, userID, "", limit, offset)
}

// ListAuditLogsByAction returns one page of userID's audit history, optionally
// filtered by a case-insensitive substring match on action.
func (r *Repository) ListAuditLogsByAction(ctx context.Context, userID, action string, limit, offset int) ([]AuditEntry, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = DefaultAuditLimit
	}
	if limit > MaxAuditLimit {
		limit = MaxAuditLimit
	}
	if offset < 0 {
		offset = 0
	}

	query := `SELECT ` + auditColumns + ` FROM audit_logs WHERE user_id = ?`
	args := []any{userID}
	if kw := strings.TrimSpace(action); kw != "" {
		query += ` AND action LIKE ? ESCAPE '\'`
		args = append(args, escapeLikePattern(kw))
	}
	query += ` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
	args = append(args, limit, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list audit logs: %w", err)
	}
	defer rows.Close()

	entries := make([]AuditEntry, 0, limit)
	for rows.Next() {
		var entry AuditEntry
		if err := rows.Scan(&entry.ID, &entry.UserID, &entry.ActorType,
			&entry.ActorID, &entry.Action, &entry.TargetType, &entry.TargetID,
			&entry.IPAddress, &entry.DetailJSON, &entry.CreatedAt); err != nil {
			return nil, fmt.Errorf("repository: scan audit log: %w", err)
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list audit logs: %w", err)
	}
	return entries, nil
}

func escapeLikePattern(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(s) + "%"
}

// Shared helpers for every file of this package.

func requireAffected(res sql.Result, what string) error {
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: %s: %w", what, err)
	}
	if n == 0 {
		return fmt.Errorf("%s: %w", what, ErrNotFound)
	}
	return nil
}

func validateJSON(raw, field string) error {
	if !json.Valid([]byte(raw)) {
		return fmt.Errorf("%w: %s must be valid JSON", ErrInvalidArgument, field)
	}
	return nil
}

func nowMillis() int64 { return time.Now().UnixMilli() }

// newID returns a UUID v7 so primary keys sort by creation time. IDs made in
// the same millisecond stay strictly increasing (12-bit counter in rand_a,
// RFC 9562 method 1), so "ORDER BY created_at DESC, id DESC" is deterministic.
func newID() string {
	idMu.Lock()
	ms := uint64(time.Now().UnixMilli())
	if ms <= idLastMs {
		idSeq++
		if idSeq > 0x0fff {
			idLastMs++
			idSeq = 0
		}
		ms = idLastMs
	} else {
		idLastMs, idSeq = ms, 0
	}
	seq := idSeq
	idMu.Unlock()

	var b [16]byte
	b[0], b[1], b[2] = byte(ms>>40), byte(ms>>32), byte(ms>>24)
	b[3], b[4], b[5] = byte(ms>>16), byte(ms>>8), byte(ms)
	_, _ = rand.Read(b[8:])
	b[6] = 0x70 | byte(seq>>8) // version 7 + counter high bits
	b[7] = byte(seq)
	b[8] = b[8]&0x3f | 0x80 // RFC 4122 variant
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

var (
	idMu     sync.Mutex
	idLastMs uint64
	idSeq    uint16
)

func defaultString(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func defaultInt(value, fallback int) int {
	if value <= 0 {
		return fallback
	}
	return value
}

func boolToInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

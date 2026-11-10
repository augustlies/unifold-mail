package middleware

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Audit detail limits keep one audit_logs row small on the 1GB target and make
// it impossible to smuggle a full message body into the log.
const (
	auditWriteTimeout     = 5 * time.Second
	maxAuditStringBytes   = 256
	maxAuditDetailBytes   = 4 * 1024
	maxAuditListItems     = 50
	maxAuditDepth         = 4
	auditRedacted         = "[REDACTED]"
	auditTruncationSuffix = "…"
)

// agentTokenPattern finds gy_pat_ tokens embedded anywhere in a string value.
var agentTokenPattern = regexp.MustCompile(regexp.QuoteMeta(repository.AgentTokenPrefix) + `[A-Za-z0-9_\-]*`)

// auditSecretWords mark keys whose values are credentials (AGENTS.md 铁律 6).
var auditSecretWords = []string{"password", "passwd", "secret", "token", "credential",
	"authorization", "cookie", "dek", "master_key", "masterkey", "totp", "api_key", "apikey", "otp"}

// auditBodyKeys mark keys whose values are message content; only their size
// is kept.
var auditBodyKeys = map[string]bool{"body": true, "body_text": true, "body_html": true,
	"text": true, "html": true, "content": true, "raw": true, "raw_message": true,
	"message_body": true, "mime": true}

// AuditLogWriter is the slice of the repository the auditor needs.
type AuditLogWriter interface {
	InsertAuditLog(ctx context.Context, userID string, in repository.NewAuditLog) (int64, error)
}

// AgentAuditor records every Agent Token call into audit_logs.
type AgentAuditor struct {
	Repo AuditLogWriter
}

// AuditAgentCall appends one agent_token audit row for the caller of r. Human
// sessions are skipped (false, nil): they keep their existing audit path.
func (a *AgentAuditor) AuditAgentCall(r *http.Request, action, targetType, targetID string, detail any) (bool, error) {
	if r == nil {
		return false, nil
	}
	return a.AuditAgentCallCtx(r.Context(), action, targetType, targetID, detail)
}

// AuditAgentCallCtx is the context-only form shared by HTTP handlers and MCP
// tools. The write runs on a detached context so a client hanging up cannot
// erase its own trail.
func (a *AgentAuditor) AuditAgentCallCtx(ctx context.Context, action, targetType, targetID string, detail any) (bool, error) {
	agent, ok := AgentFromCtx(ctx)
	if !ok {
		return false, nil
	}
	if a == nil || a.Repo == nil {
		return false, fmt.Errorf("middleware: agent auditor is not configured")
	}
	writeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), auditWriteTimeout)
	defer cancel()
	_, err := a.Repo.InsertAuditLog(writeCtx, agent.UserID, repository.NewAuditLog{
		ActorType:  repository.ActorAgentToken,
		ActorID:    agent.TokenID,
		Action:     truncateAuditString(strings.TrimSpace(action)),
		TargetType: truncateAuditString(strings.TrimSpace(targetType)),
		TargetID:   sanitizeAuditString(strings.TrimSpace(targetID)),
		IPAddress:  agent.IPAddress,
		DetailJSON: SanitizeAuditDetail(detail),
	})
	if err != nil {
		return false, fmt.Errorf("middleware: audit agent call: %w", err)
	}
	return true, nil
}

// SanitizeAuditDetail turns detail into a redacted, size-capped JSON object:
// credential keys are replaced, body keys keep only their length, gy_pat_
// tokens are masked in every string, long strings and lists are truncated.
func SanitizeAuditDetail(detail any) string {
	if detail == nil {
		return "{}"
	}
	raw, err := json.Marshal(detail)
	if err != nil {
		return `{"detail_error":"unserializable"}`
	}
	var generic any
	if err := json.Unmarshal(raw, &generic); err != nil {
		return `{"detail_error":"unserializable"}`
	}
	clean := sanitizeAuditValue(generic, 0)
	if _, isObject := clean.(map[string]any); !isObject {
		clean = map[string]any{"value": clean}
	}
	out, err := json.Marshal(clean)
	if err != nil {
		return `{"detail_error":"unserializable"}`
	}
	if len(out) > maxAuditDetailBytes {
		return fmt.Sprintf(`{"detail_truncated":true,"detail_bytes":%d}`, len(out))
	}
	return string(out)
}

func sanitizeAuditValue(value any, depth int) any {
	switch v := value.(type) {
	case string:
		return sanitizeAuditString(v)
	case map[string]any:
		if depth >= maxAuditDepth {
			return "[nested]"
		}
		out := make(map[string]any, len(v))
		for key, item := range v {
			out[sanitizeAuditKey(key)] = sanitizeAuditField(key, item, depth)
		}
		return out
	case []any:
		if depth >= maxAuditDepth {
			return "[nested]"
		}
		limit := min(len(v), maxAuditListItems)
		out := make([]any, 0, limit+1)
		for _, item := range v[:limit] {
			out = append(out, sanitizeAuditValue(item, depth+1))
		}
		if len(v) > limit {
			out = append(out, fmt.Sprintf("[+%d more]", len(v)-limit))
		}
		return out
	}
	return value
}

func sanitizeAuditField(key string, value any, depth int) any {
	lower := strings.ToLower(strings.TrimSpace(key))
	if auditBodyKeys[lower] {
		if s, ok := value.(string); ok {
			return fmt.Sprintf("[omitted %d bytes]", len(s))
		}
		return "[omitted]"
	}
	if isAuditSecretKey(lower) {
		return auditRedacted
	}
	return sanitizeAuditValue(value, depth+1)
}

// isAuditSecretKey matches credential-like keys; identifiers and counters such
// as token_id or token_name stay readable.
func isAuditSecretKey(key string) bool {
	for _, suffix := range []string{"_id", "_ids", "_name", "_count", "_prefix"} {
		if strings.HasSuffix(key, suffix) {
			return false
		}
	}
	for _, word := range auditSecretWords {
		if strings.Contains(key, word) {
			return true
		}
	}
	return false
}

// sanitizeAuditKey redacts the key name itself: a credential key such as
// "gy_pat_xxx" or "password" must not survive as a JSON key either, otherwise
// the value redaction above could be bypassed by putting the secret in the key.
func sanitizeAuditKey(key string) string {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" {
		return "key"
	}
	if agentTokenPattern.MatchString(trimmed) || isAuditSecretKey(strings.ToLower(trimmed)) {
		return auditRedacted
	}
	return truncateAuditString(trimmed)
}

func sanitizeAuditString(value string) string {
	masked := agentTokenPattern.ReplaceAllString(value, repository.AgentTokenPrefix+auditRedacted)
	return truncateAuditString(masked)
}

// truncateAuditString cuts at a rune boundary so Chinese text stays valid UTF-8.
func truncateAuditString(value string) string {
	if len(value) <= maxAuditStringBytes {
		return value
	}
	cut := maxAuditStringBytes
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}
	return value[:cut] + auditTruncationSuffix
}

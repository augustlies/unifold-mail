package handlers

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/otpcode"
)

const (
	defaultWithinMinutes = 1440
	maxWithinMinutes     = 10080
	defaultCodeLimit     = 30
	maxCodeLimit         = 50
	candidateScanLimit   = 200
)

// VerificationCodeStore 窄接口定义验证码查询所需的数据库方法。
type VerificationCodeStore interface {
	ListCodeCandidates(ctx context.Context, userID string, sinceMs int64, limit int) ([]repository.CodeCandidate, error)
	GetMessageBody(ctx context.Context, userID, messageID string) (plainUTF8, htmlUTF8 string, found bool, err error)
}

// VerificationCodeHandler 处理最近验证码查询。
type VerificationCodeHandler struct {
	Store   VerificationCodeStore
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
	Now     func() time.Time
}

// NewVerificationCodeHandler 构造 VerificationCodeHandler。
func NewVerificationCodeHandler(store VerificationCodeStore, auth *middleware.Authenticator) *VerificationCodeHandler {
	return &VerificationCodeHandler{
		Store:   store,
		Auth:    auth,
		Limiter: middleware.NewGeneralLimiter(),
		Now:     time.Now,
	}
}

// RegisterProtected 注册受人类会话保护的验证码路由。
func (h *VerificationCodeHandler) RegisterProtected(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/verification-codes", h.Auth.Middleware(h.Limiter.Middleware(http.HandlerFunc(h.List))))
}

type verificationCodeItem struct {
	MessageID   string `json:"message_id"`
	ThreadID    string `json:"thread_id"`
	AccountID   string `json:"account_id"`
	FromName    string `json:"from_name"`
	FromAddress string `json:"from_address"`
	Subject     string `json:"subject"`
	Code        string `json:"code"`
	ReceivedAt  int64  `json:"received_at"`
	Source      string `json:"source"`
}

// List 返回最近一段时间内识别出的验证码列表。
func (h *VerificationCodeHandler) List(w http.ResponseWriter, r *http.Request) {
	userID := middleware.UserID(r)
	if userID == "" {
		middleware.WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		return
	}

	withinMinutes, err := parseBoundedInt(r.URL.Query().Get("within_minutes"), defaultWithinMinutes, 1, maxWithinMinutes)
	if err != nil {
		middleware.WriteError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid within_minutes")
		return
	}
	limit, err := parseBoundedInt(r.URL.Query().Get("limit"), defaultCodeLimit, 1, maxCodeLimit)
	if err != nil {
		middleware.WriteError(w, http.StatusBadRequest, "INVALID_ARGUMENT", "invalid limit")
		return
	}

	nowFn := h.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	sinceMs := nowFn().Add(-time.Duration(withinMinutes) * time.Minute).UnixMilli()

	candidates, err := h.Store.ListCodeCandidates(r.Context(), userID, sinceMs, candidateScanLimit)
	if err != nil {
		middleware.WriteError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to list verification codes")
		return
	}

	codes := make([]verificationCodeItem, 0, limit)
	for _, c := range candidates {
		text := c.Snippet
		if c.BodyFetched {
			if plain, _, found, err := h.Store.GetMessageBody(r.Context(), userID, c.ID); err == nil && found && plain != "" {
				text = text + "\n" + truncateRunes(plain, 2000)
			}
		}

		code, ok := otpcode.Extract(c.Subject, text)
		source := "rule"
		if !ok && c.AICategory == "otp" {
			code, ok = otpcode.ExtractWithHint(c.Subject, text, true)
			source = "ai"
		}
		if !ok {
			continue
		}

		codes = append(codes, verificationCodeItem{
			MessageID:   c.ID,
			ThreadID:    c.ThreadID,
			AccountID:   c.AccountID,
			FromName:    c.FromName,
			FromAddress: c.FromAddress,
			Subject:     c.Subject,
			Code:        code,
			ReceivedAt:  c.ReceivedAt,
			Source:      source,
		})
		if len(codes) >= limit {
			break
		}
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"codes": codes,
	})
}

func parseBoundedInt(raw string, def, minVal, maxVal int) (int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return def, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < minVal || v > maxVal {
		return 0, strconv.ErrRange
	}
	return v, nil
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	count := 0
	for i := range s {
		if count == maxRunes {
			return s[:i]
		}
		count++
	}
	return s
}

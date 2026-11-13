package handlers

import (
	"errors"
	"net/http"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const ErrCodeAIReclassifyRunning = "AI_RECLASSIFY_RUNNING"

type aiReclassifyEstimateView struct {
	Range          string `json:"range"`
	Messages       int    `json:"messages"`
	Calls          int    `json:"calls"`
	RemainingToday int    `json:"remaining_today"`
	DailyLimit     int    `json:"daily_limit"`
	DaysNeeded     int    `json:"days_needed"`
}

type startAIReclassifyRequest struct {
	Range string `json:"range"`
}

type aiReclassifyJobView struct {
	Status    string `json:"status"`
	Range     string `json:"range,omitempty"`
	Total     int    `json:"total,omitempty"`
	Done      int    `json:"done,omitempty"`
	LastError string `json:"last_error,omitempty"`
	StartedAt int64  `json:"started_at,omitempty"`
	UpdatedAt int64  `json:"updated_at,omitempty"`
}

// EstimateReclassify returns message count, remaining daily quota, and estimated days.
func (h *AIHandler) EstimateReclassify(w http.ResponseWriter, r *http.Request) *apiError {
	rng := r.URL.Query().Get("range")
	sinceMs, ok := reclassifySinceMs(rng, h.Now())
	if !ok {
		return aiInvalid("range 必须为 7d、30d 或 all")
	}
	userID := middleware.UserID(r)
	s, _, err := h.load(r.Context(), userID)
	if err != nil {
		return aiInternal()
	}
	dailyLimit := s.DailyLimit
	if dailyLimit <= 0 {
		dailyLimit = aiDefaultLimit
	}
	usedToday, err := h.Repo.AIUsageToday(r.Context(), userID, h.today())
	if err != nil {
		return aiInternal()
	}
	remaining := dailyLimit - usedToday
	if remaining < 0 {
		remaining = 0
	}
	messages, err := h.Repo.CountReclassifyCandidates(r.Context(), userID, sinceMs)
	if err != nil {
		return aiInternal()
	}
	calls := messages
	daysNeeded := 1
	if calls > remaining {
		daysNeeded = (calls-remaining+dailyLimit-1)/dailyLimit + 1
	}
	middleware.WriteJSON(w, http.StatusOK, aiReclassifyEstimateView{
		Range:          rng,
		Messages:       messages,
		Calls:          calls,
		RemainingToday: remaining,
		DailyLimit:     dailyLimit,
		DaysNeeded:     daysNeeded,
	})
	return nil
}

// StartReclassify creates a background reclassification job for existing messages.
func (h *AIHandler) StartReclassify(w http.ResponseWriter, r *http.Request) *apiError {
	var req startAIReclassifyRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	now := h.Now()
	sinceMs, ok := reclassifySinceMs(req.Range, now)
	if !ok {
		return aiInvalid("range 必须为 7d、30d 或 all")
	}
	userID := middleware.UserID(r)
	s, _, err := h.load(r.Context(), userID)
	if err != nil {
		return aiInternal()
	}
	if !s.Classify.Configured {
		return fail(http.StatusConflict, ErrCodeAINotConfigured, "请先配置「分类」AI 服务")
	}
	total, err := h.Repo.CountReclassifyCandidates(r.Context(), userID, sinceMs)
	if err != nil {
		return aiInternal()
	}
	job, err := h.Repo.StartReclassifyJob(r.Context(), userID, sinceMs, total, now.UnixMilli())
	if err != nil {
		if errors.Is(err, repository.ErrConflict) {
			return fail(http.StatusConflict, ErrCodeAIReclassifyRunning, "已有重新分类任务正在运行")
		}
		return aiInternal()
	}
	h.audit(r, "ai.reclassify_started", map[string]any{"range": req.Range, "total": total})
	middleware.WriteJSON(w, http.StatusAccepted, toReclassifyJobView(job))
	return nil
}

// GetReclassify returns the current or last reclassification job status.
func (h *AIHandler) GetReclassify(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	job, err := h.Repo.GetReclassifyJob(r.Context(), userID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			middleware.WriteJSON(w, http.StatusOK, aiReclassifyJobView{Status: "none"})
			return nil
		}
		return aiInternal()
	}
	middleware.WriteJSON(w, http.StatusOK, toReclassifyJobView(job))
	return nil
}

// StopReclassify stops the active reclassification job.
func (h *AIHandler) StopReclassify(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	if err := h.Repo.StopReclassifyJob(r.Context(), userID, h.Now().UnixMilli()); err != nil {
		return aiInternal()
	}
	h.audit(r, "ai.reclassify_stopped", map[string]any{})
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func reclassifySinceMs(rng string, now time.Time) (int64, bool) {
	switch rng {
	case "7d":
		return now.Add(-7 * 24 * time.Hour).UnixMilli(), true
	case "30d":
		return now.Add(-30 * 24 * time.Hour).UnixMilli(), true
	case "all":
		return 0, true
	default:
		return 0, false
	}
}

func toReclassifyJobView(job repository.AIReclassifyJob) aiReclassifyJobView {
	rng := "all"
	if job.SinceMs > 0 {
		diff := job.StartedAt - job.SinceMs
		if diff <= int64(8*24*time.Hour/time.Millisecond) {
			rng = "7d"
		} else {
			rng = "30d"
		}
	}
	return aiReclassifyJobView{
		Status:    job.Status,
		Range:     rng,
		Total:     job.Total,
		Done:      job.Done,
		LastError: job.LastError,
		StartedAt: job.StartedAt,
		UpdatedAt: job.UpdatedAt,
	}
}

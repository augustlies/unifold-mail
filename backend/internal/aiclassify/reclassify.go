package aiclassify

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

const maxReclassifyFailures = 3

func (c *Classifier) runReclassify(ctx context.Context, userID string, clf aiprovider.Classifier, remaining int) int {
	job, err := c.Repo.GetReclassifyJob(ctx, userID)
	if err != nil {
		return 0
	}
	now := c.now()
	nowMs := now.UnixMilli()
	day := now.In(beijingZone).Format("2006-01-02")

	if job.Status == "waiting_quota" {
		prevDay := time.UnixMilli(job.UpdatedAt).In(beijingZone).Format("2006-01-02")
		if prevDay == day {
			return 0
		}
		if err := c.Repo.AdvanceReclassifyJob(ctx, userID, job.CursorReceivedAt, job.CursorID, 0, "running", "", nowMs); err != nil {
			return 0
		}
		job.Status = "running"
	}
	if job.Status != "running" {
		return 0
	}
	if remaining <= 0 {
		_ = c.Repo.AdvanceReclassifyJob(ctx, userID, job.CursorReceivedAt, job.CursorID, 0, "waiting_quota", "", nowMs)
		return 0
	}

	limit := c.Batch
	if limit <= 0 {
		limit = defaultBatch
	}
	if remaining < limit {
		limit = remaining
	}

	candidates, err := c.Repo.ListReclassifyCandidates(ctx, userID, job.SinceMs, job.CursorReceivedAt, job.CursorID, limit)
	if err != nil {
		return 0
	}
	if len(candidates) == 0 {
		_ = c.Repo.AdvanceReclassifyJob(ctx, userID, job.CursorReceivedAt, job.CursorID, 0, "done", "", nowMs)
		return 0
	}

	used := 0
	lastAt := job.CursorReceivedAt
	lastID := job.CursorID
	failed := false

	for _, msg := range candidates {
		if ctx.Err() != nil {
			break
		}
		body := msg.Snippet
		if msg.BodyFetched {
			if plain, _, _, bodyErr := c.Repo.GetMessageBody(ctx, userID, msg.ID); bodyErr == nil && plain != "" {
				body = plain
			}
		}
		res, err := clf.Classify(ctx, aiprovider.Mail{
			FromName:    msg.FromName,
			FromAddress: msg.FromAddress,
			Subject:     msg.Subject,
			Body:        body,
		})
		if err != nil {
			if strings.Contains(err.Error(), "rate_limited") {
				c.setSkip(userID, rateLimitSkips)
			}
			fails := c.incReclassifyFail(userID)
			slog.Warn("ai reclassify: upstream failed", "user_id", userID, "fails", fails)
			if fails >= maxReclassifyFailures {
				_ = c.Repo.AdvanceReclassifyJob(ctx, userID, lastAt, lastID, used, "failed", readableError(err), nowMs)
				failed = true
			} else if used > 0 {
				_ = c.Repo.AdvanceReclassifyJob(ctx, userID, lastAt, lastID, used, "running", "", nowMs)
			}
			break
		}
		c.resetReclassifyFail(userID)
		if err := c.Repo.SetMessageAICategory(ctx, userID, msg.ID, res.Category); err != nil {
			continue
		}
		if _, err := c.Repo.IncrementAIUsage(ctx, userID, day); err != nil {
			slog.Warn("ai reclassify: increment usage failed", "user_id", userID)
		}
		lastAt = msg.ReceivedAt
		lastID = msg.ID
		used++
	}

	if !failed && used > 0 {
		nextStatus := "running"
		if used >= remaining {
			nextStatus = "waiting_quota"
		}
		_ = c.Repo.AdvanceReclassifyJob(ctx, userID, lastAt, lastID, used, nextStatus, "", nowMs)
		if c.Events != nil {
			c.Events.Publish(events.Event{
				UserID: userID,
				Type:   events.TypeMessageUpdated,
				Data:   map[string]any{"source": "ai_reclassify"},
			})
		}
	}
	return used
}

func (c *Classifier) incReclassifyFail(userID string) int {
	c.skipMu.Lock()
	defer c.skipMu.Unlock()
	if c.reclassifyFails == nil {
		c.reclassifyFails = make(map[string]int)
	}
	c.reclassifyFails[userID]++
	return c.reclassifyFails[userID]
}

func (c *Classifier) resetReclassifyFail(userID string) {
	c.skipMu.Lock()
	defer c.skipMu.Unlock()
	delete(c.reclassifyFails, userID)
}

func readableError(err error) string {
	s := err.Error()
	if len(s) > 200 {
		return s[:200]
	}
	return s
}

var _ = repository.AIReclassifyJob{}

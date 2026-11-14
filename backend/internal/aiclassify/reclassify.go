package aiclassify

import (
	"context"
	"log/slog"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

const maxReclassifyFailures = 3

func (c *Classifier) runReclassify(ctx context.Context, userID string, clf aiprovider.Classifier) int {
	job, err := c.Repo.GetReclassifyJob(ctx, userID)
	if err != nil {
		return 0
	}
	now := c.now()
	nowMs := now.UnixMilli()
	day := now.In(beijingZone).Format("2006-01-02")

	// Jobs left in the retired waiting_quota state by older versions resume.
	if job.Status == "waiting_quota" {
		if err := c.Repo.AdvanceReclassifyJob(ctx, userID, job.CursorReceivedAt, job.CursorID, 0, "running", "", nowMs); err != nil {
			return 0
		}
		job.Status = "running"
	}
	if job.Status != "running" {
		return 0
	}

	limit := c.Batch
	if limit <= 0 {
		limit = defaultBatch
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
	var roundErr error

	for _, msg := range candidates {
		if ctx.Err() != nil {
			break
		}
		saved, err := c.classifyOne(ctx, userID, day, clf, repository.AIClassifyCandidate{
			ID: msg.ID, Subject: msg.Subject, FromName: msg.FromName,
			FromAddress: msg.FromAddress, Snippet: msg.Snippet, BodyFetched: msg.BodyFetched,
		})
		if err != nil {
			roundErr = err
			break
		}
		if !saved {
			continue
		}
		lastAt = msg.ReceivedAt
		lastID = msg.ID
		used++
	}

	if roundErr != nil {
		fails := c.incReclassifyFail(userID)
		slog.Warn("ai reclassify: upstream failed", "user_id", userID, "fails", fails)
		nextStatus := "running"
		lastErr := ""
		if fails >= maxReclassifyFailures {
			nextStatus = "failed"
			lastErr = aiprovider.ReadableReason(roundErr)
		}
		_ = c.Repo.AdvanceReclassifyJob(ctx, userID, lastAt, lastID, used, nextStatus, lastErr, nowMs)
	} else {
		c.resetReclassifyFail(userID)
		if used > 0 {
			_ = c.Repo.AdvanceReclassifyJob(ctx, userID, lastAt, lastID, used, "running", "", nowMs)
		}
	}
	if used > 0 && c.Events != nil {
		c.Events.Publish(events.Event{
			UserID: userID,
			Type:   events.TypeMessageUpdated,
			Data:   map[string]any{"source": "ai_reclassify"},
		})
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

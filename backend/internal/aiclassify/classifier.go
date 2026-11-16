package aiclassify

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/otpcode"
)

const (
	defaultInterval = 60 * time.Second
	defaultBatch    = 20
	defaultWindow   = 7 * 24 * time.Hour
	rateLimitSkips  = 5
)

var beijingZone = time.FixedZone("CST", 8*3600)

// Classifier periodically classifies recent unclassified messages using each user's
// configured AI classify provider. It is strictly read-only toward mail servers.
type Classifier struct {
	Repo     *repository.Repository
	KEK      []byte
	Events   *events.Hub
	HTTP     *http.Client
	Interval time.Duration
	Batch    int
	Window   time.Duration
	Now      func() time.Time

	skipMu          sync.Mutex
	skipUsers       map[string]int
	reclassifyFails map[string]int
}

// Run executes RunOnce immediately and then on every Interval tick until ctx is canceled.
func (c *Classifier) Run(ctx context.Context) {
	if c == nil || c.Repo == nil {
		return
	}
	c.RunOnce(ctx)
	interval := c.Interval
	if interval <= 0 {
		interval = defaultInterval
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			c.RunOnce(ctx)
		}
	}
}

// RunOnce runs a single classification pass across all users with AI classify enabled.
func (c *Classifier) RunOnce(ctx context.Context) {
	if c == nil || c.Repo == nil || ctx.Err() != nil {
		return
	}
	users, err := c.Repo.ListAIClassifyUsers(ctx)
	if err != nil {
		slog.Warn("ai classify: list users failed", "err", err)
		return
	}
	reclassifyUsers, _ := c.Repo.ListActiveReclassifyUsers(ctx)
	reclassifySet := make(map[string]bool, len(reclassifyUsers))
	seen := make(map[string]bool, len(users)+len(reclassifyUsers))
	allUsers := make([]string, 0, len(users)+len(reclassifyUsers))
	for _, u := range users {
		seen[u] = true
		allUsers = append(allUsers, u)
	}
	for _, u := range reclassifyUsers {
		reclassifySet[u] = true
		if !seen[u] {
			seen[u] = true
			allUsers = append(allUsers, u)
		}
	}
	for _, userID := range allUsers {
		if ctx.Err() != nil {
			return
		}
		if c.consumeSkip(userID) {
			continue
		}
		c.processUser(ctx, userID, reclassifySet[userID])
	}
}

func (c *Classifier) processUser(ctx context.Context, userID string, hasReclassify bool) {
	settings, err := c.Repo.GetAISettings(ctx, userID)
	if err != nil || !settings.Classify.Configured || (!settings.ClassifyEnabled && !hasReclassify) {
		return
	}
	apiKey := ""
	if settings.Classify.EncryptedKey != "" && settings.Classify.EncryptedDEK != "" {
		rawKey, decErr := crypto.OpenCredential(c.KEK, settings.Classify.EncryptedKey, settings.Classify.EncryptedDEK)
		if decErr != nil {
			slog.Warn("ai classify: decrypt key failed", "user_id", userID)
			return
		}
		apiKey = string(rawKey)
	}
	clf, err := aiprovider.NewClassifier(aiprovider.Config{
		Provider: settings.Classify.Provider,
		BaseURL:  settings.Classify.BaseURL,
		APIKey:   apiKey,
		Model:    settings.Classify.Model,
	}, c.HTTP)
	if err != nil {
		return
	}

	now := c.now()
	day := now.In(beijingZone).Format("2006-01-02")
	if settings.ClassifyEnabled {
		batch := c.Batch
		if batch <= 0 {
			batch = defaultBatch
		}
		window := c.Window
		if window <= 0 {
			window = defaultWindow
		}
		sinceMs := now.Add(-window).UnixMilli()
		candidates, err := c.Repo.ListUnclassifiedMessages(ctx, userID, sinceMs, batch)
		if err == nil && len(candidates) > 0 {
			c.classifyAuto(ctx, userID, day, clf, candidates)
		}
	}
	if hasReclassify {
		c.runReclassify(ctx, userID, clf)
	}
}

func (c *Classifier) classifyAuto(ctx context.Context, userID, day string, clf aiprovider.Classifier, candidates []repository.AIClassifyCandidate) int {
	classified := 0
	for _, msg := range candidates {
		if ctx.Err() != nil {
			break
		}
		saved, err := c.classifyOne(ctx, userID, day, clf, msg)
		if err != nil {
			slog.Warn("ai classify: upstream failed", "user_id", userID, "classified", classified)
			break
		}
		if saved {
			classified++
		}
	}

	if classified > 0 && c.Events != nil {
		c.Events.Publish(events.Event{
			UserID: userID,
			Type:   events.TypeMessageUpdated,
			Data:   map[string]any{"source": "ai_classify"},
		})
	}
	return classified
}

// classifyOne (auto classify + reclassify): body → AI → store category → count usage.
// err != nil: upstream failed (rate limits pause the user); !saved: store failed, skip.
func (c *Classifier) classifyOne(ctx context.Context, userID, day string, clf aiprovider.Classifier, msg repository.AIClassifyCandidate) (saved bool, err error) {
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
		return false, err
	}
	// 明显的验证码信以规则为准：AI 误判成 important/promo/billing 时也改存 otp。
	if res.Category != repository.AICategoryOTP {
		if hit, ok := otpcode.JudgeByRule(msg.Subject, body); ok && hit.Code != "" {
			res.Category = repository.AICategoryOTP
		}
	}
	if err := c.Repo.SetMessageAICategory(ctx, userID, msg.ID, res.Category); err != nil {
		return false, nil
	}
	if _, err := c.Repo.IncrementAIUsage(ctx, userID, day); err != nil {
		slog.Warn("ai classify: increment usage failed", "user_id", userID)
	}
	return true, nil
}

func (c *Classifier) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *Classifier) consumeSkip(userID string) bool {
	c.skipMu.Lock()
	defer c.skipMu.Unlock()
	if c.skipUsers == nil {
		return false
	}
	n := c.skipUsers[userID]
	if n <= 0 {
		return false
	}
	if n == 1 {
		delete(c.skipUsers, userID)
	} else {
		c.skipUsers[userID] = n - 1
	}
	return true
}

func (c *Classifier) setSkip(userID string, rounds int) {
	c.skipMu.Lock()
	defer c.skipMu.Unlock()
	if c.skipUsers == nil {
		c.skipUsers = make(map[string]int)
	}
	c.skipUsers[userID] = rounds
}

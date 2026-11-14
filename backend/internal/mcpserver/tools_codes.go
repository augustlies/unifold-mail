package mcpserver

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/otpcode"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

const (
	// ToolWaitForVerificationCode is the MCP tool name for waiting on OTPs/magic links.
	ToolWaitForVerificationCode = "wait_for_verification_code"

	defaultWaitTimeoutSeconds = 120
	minWaitTimeoutSeconds     = 1
	maxWaitTimeoutSeconds     = 180
	maxBodyFetchPerRound      = 5
	maxCodeBodyRunes          = 2000
	codeCandidateScanLimit    = 200
)

var (
	codePollInterval      = 3 * time.Second
	codeKeepAliveInterval = 15 * time.Second
)

func waitForVerificationCodeTool() mcp.Tool {
	return mcp.NewTool(ToolWaitForVerificationCode,
		mcp.WithDescription("Call this BEFORE asking the human for any email verification code or sign-in link. "+
			"Waits (long-poll) for a new verification code or magic sign-in link in the mailboxes this token may read, "+
			"and returns it with sender, subject, recipient mailbox and received time. Returns status \"none\" on timeout. "+
			"Only mails judged to be verification mails are returned; marketing, spam, social notifications and login/security alerts never are."),
		mcp.WithString("email_address", mcp.Description("Optional recipient mailbox address to restrict waiting to.")),
		mcp.WithString("sender", mcp.Description("Optional case-insensitive substring matching sender name, address, or subject.")),
		mcp.WithNumber("since", mcp.Description("Optional Unix timestamp in seconds or milliseconds (defaults to now - 5 minutes).")),
		mcp.WithNumber("timeout_seconds", mcp.Description("Optional wait timeout in seconds (default 120, range 1-180).")),
		mcp.WithReadOnlyHintAnnotation(true),
		mcp.WithDestructiveHintAnnotation(false),
		mcp.WithIdempotentHintAnnotation(true),
		mcp.WithOpenWorldHintAnnotation(false),
	)
}

type waitCodeFoundResult struct {
	Status       string `json:"status"`
	Code         string `json:"code,omitempty"`
	Link         string `json:"link,omitempty"`
	Source       string `json:"source"`
	FromName     string `json:"from_name"`
	FromAddress  string `json:"from_address"`
	Subject      string `json:"subject"`
	AccountEmail string `json:"account_email"`
	ReceivedAt   string `json:"received_at"`
	MessageID    string `json:"message_id"`
}

type waitCodeNoneResult struct {
	Status        string `json:"status"`
	WaitedSeconds int    `json:"waited_seconds"`
}

func waitForVerificationCodeHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionRead); err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		agent, ok := middleware.AgentFromCtx(ctx)
		if !ok {
			return mcp.NewToolResultError("an agent token is required"), nil
		}

		emailFilter := strings.TrimSpace(req.GetString("email_address", ""))
		senderFilter := strings.ToLower(strings.TrimSpace(req.GetString("sender", "")))
		sinceMs := normalizeSinceMs(req.GetFloat("since", 0), time.Now())
		timeoutSec := normalizeWaitTimeoutSeconds(req.GetInt("timeout_seconds", defaultWaitTimeoutSeconds))

		start := time.Now()
		deadlineTimer := time.NewTimer(time.Duration(timeoutSec) * time.Second)
		defer deadlineTimer.Stop()
		pollTicker := time.NewTicker(codePollInterval)
		defer pollTicker.Stop()
		keepAliveTicker := time.NewTicker(codeKeepAliveInterval)
		defer keepAliveTicker.Stop()

		woken := false
		for {
			res, errMsg, done := pollVerificationCodeOnce(ctx, deps, agent.UserID, emailFilter, senderFilter, sinceMs, !woken)
			woken = true
			if errMsg != "" {
				return mcp.NewToolResultError(errMsg), nil
			}
			if done {
				return jsonToolResult(res), nil
			}

			select {
			case <-ctx.Done():
				return mcp.NewToolResultError(ctx.Err().Error()), nil
			case <-deadlineTimer.C:
				return jsonToolResult(waitCodeNoneResult{
					Status:        "none",
					WaitedSeconds: int(time.Since(start).Seconds()),
				}), nil
			case <-keepAliveTicker.C:
				sendWaitKeepAlive(ctx, req, int(time.Since(start).Seconds()), timeoutSec)
			case <-pollTicker.C:
			}
		}
	}
}

func pollVerificationCodeOnce(
	ctx context.Context,
	deps Deps,
	userID, emailFilter, senderFilter string,
	sinceMs int64,
	shouldWake bool,
) (*waitCodeFoundResult, string, bool) {
	accounts, err := deps.Repo.ListAccounts(ctx, userID)
	if err != nil {
		return nil, fmt.Sprintf("list accounts: %v", err), false
	}

	allowed := make(map[string]string, len(accounts))
	for _, acc := range accounts {
		if middleware.CheckAccountAllowedCtx(ctx, acc.ID) != nil {
			continue
		}
		allowed[acc.ID] = acc.EmailAddress
	}

	if emailFilter != "" {
		matched := false
		for _, addr := range allowed {
			if strings.EqualFold(addr, emailFilter) {
				matched = true
				break
			}
		}
		if !matched {
			return nil, "mailbox not accessible to this token", false
		}
	}

	if shouldWake && deps.Wake != nil {
		for accID, addr := range allowed {
			if emailFilter != "" && !strings.EqualFold(addr, emailFilter) {
				continue
			}
			deps.Wake(userID, accID)
		}
	}

	candidates, err := deps.Repo.ListCodeCandidates(ctx, userID, sinceMs, codeCandidateScanLimit)
	if err != nil {
		return nil, fmt.Sprintf("list code candidates: %v", err), false
	}

	var best *waitCodeFoundResult
	var bestReceived int64
	fetched := 0

	for _, c := range candidates {
		acctEmail, ok := allowed[c.AccountID]
		if !ok {
			continue
		}
		if emailFilter != "" && !strings.EqualFold(acctEmail, emailFilter) {
			continue
		}
		if senderFilter != "" &&
			!strings.Contains(strings.ToLower(c.FromName), senderFilter) &&
			!strings.Contains(strings.ToLower(c.FromAddress), senderFilter) &&
			!strings.Contains(strings.ToLower(c.Subject), senderFilter) {
			continue
		}

		text := c.Snippet
		var plain string
		if c.BodyFetched {
			if p, _, found, err := deps.Repo.GetMessageBody(ctx, userID, c.ID); err == nil && found {
				plain = p
			}
		} else if deps.Reader != nil && fetched < maxBodyFetchPerRound {
			fetched++
			p, _, err := deps.Reader.EnsureMessageBody(ctx, userID, c.ID)
			if err != nil {
				continue
			}
			plain = p
		}
		if plain != "" {
			text = text + "\n" + truncateCodeRunes(plain, maxCodeBodyRunes)
		}

		hit, ok := otpcode.Judge(c.AICategory, c.Subject, text)
		if !ok {
			continue
		}
		if best == nil || c.ReceivedAt > bestReceived {
			bestReceived = c.ReceivedAt
			best = &waitCodeFoundResult{
				Status:       "found",
				Code:         hit.Code,
				Link:         hit.Link,
				Source:       hit.Source,
				FromName:     sanitizer.WrapUntrustedField(c.FromName),
				FromAddress:  c.FromAddress,
				Subject:      sanitizer.WrapUntrustedField(c.Subject),
				AccountEmail: acctEmail,
				ReceivedAt:   time.UnixMilli(c.ReceivedAt).UTC().Format(time.RFC3339),
				MessageID:    c.ID,
			}
		}
	}

	if best != nil {
		return best, "", true
	}
	return nil, "", false
}

func sendWaitKeepAlive(ctx context.Context, req mcp.CallToolRequest, elapsedSec, totalSec int) {
	srv := server.ServerFromContext(ctx)
	if srv == nil {
		return
	}
	if req.Params.Meta != nil && req.Params.Meta.ProgressToken != nil {
		_ = srv.SendNotificationToClient(ctx, "notifications/progress", map[string]any{
			"progressToken": req.Params.Meta.ProgressToken,
			"progress":      elapsedSec,
			"total":         totalSec,
		})
		return
	}
	_ = srv.SendNotificationToClient(ctx, "notifications/message", map[string]any{
		"level": "debug",
		"data":  "waiting for verification code",
	})
}

func normalizeWaitTimeoutSeconds(v int) int {
	if v < minWaitTimeoutSeconds {
		return minWaitTimeoutSeconds
	}
	if v > maxWaitTimeoutSeconds {
		return maxWaitTimeoutSeconds
	}
	return v
}

func normalizeSinceMs(raw float64, now time.Time) int64 {
	if raw <= 0 {
		return now.Add(-5 * time.Minute).UnixMilli()
	}
	if raw < 1e12 {
		return int64(raw * 1000)
	}
	return int64(raw)
}

func truncateCodeRunes(s string, maxRunes int) string {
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

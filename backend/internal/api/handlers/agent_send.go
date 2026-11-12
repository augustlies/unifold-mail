package handlers

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// Agent send outcomes reported in AgentSendResult.Status.
const (
	AgentSendStatusPending = "pending_approval"
	AgentSendStatusSent    = "sent"
)

// ErrDailySendLimitExceeded is returned (wrapped in *DailySendLimitError) when
// a no-confirmation token has already used its daily_send_limit.
var ErrDailySendLimitExceeded = errors.New("agent token daily send limit exceeded")

// DailySendLimitError carries the numbers the 429 response reports.
type DailySendLimitError struct {
	Limit int
	Used  int
}

func (e *DailySendLimitError) Error() string {
	return fmt.Sprintf("%s: used %d of %d", ErrDailySendLimitExceeded, e.Used, e.Limit)
}

// Is lets errors.Is match ErrDailySendLimitExceeded.
func (e *DailySendLimitError) Is(target error) bool { return target == ErrDailySendLimitExceeded }

// AgentSendStore is the repository slice the Agent send path needs.
type AgentSendStore interface {
	middleware.AuditLogWriter
	CreateApproval(ctx context.Context, userID string, in repository.NewApproval) (*repository.Approval, error)
	CountTodaySentByToken(ctx context.Context, userID, tokenID string, dayStartMs int64) (int, error)
	GetMessage(ctx context.Context, userID, messageID string) (*repository.MessageHeader, error)
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
}

// AgentSendParams is one Agent send. The identity is explicit so the approval
// endpoint and the MCP send_email tool can call DispatchAgentSend without an
// *http.Request.
type AgentSendParams struct {
	Agent   middleware.AgentIdentity
	Request SendRequest
}

// AgentSendResult is what an Agent send produced: a queued approval
// (pending_approval) or a mail already handed to SMTP (sent).
type AgentSendResult struct {
	Status            string
	ApprovalID        string
	MessageID         string
	AnsweredMessageID string
	SkippedAppend     bool
}

// AgentSendService implements the Agent branch of POST /api/v1/messages/send:
// human confirmation queue (require_send_approval) or direct send under the
// token's daily_send_limit. It is the ApprovalInterceptor of SendHandler.
type AgentSendService struct {
	Store    AgentSendStore
	Sender   EmailSender
	SentCopy SentCopyHandler
	Accounts AccountLookup
	Events   *events.Hub
	Auditor  *middleware.AgentAuditor
	Now      func() time.Time

	// tokenLocks serialises the count-then-send of one token, so concurrent
	// calls cannot both slip under the daily limit.
	tokenLocks sync.Map
}

// NewAgentSendService wires the service over the repository.
func NewAgentSendService(repo *repository.Repository, sender EmailSender, sentCopy SentCopyHandler,
	accounts AccountLookup, hub *events.Hub) *AgentSendService {
	if accounts == nil && repo != nil {
		accounts = repo
	}
	return &AgentSendService{Store: repo, Sender: sender, SentCopy: sentCopy, Accounts: accounts,
		Events: hub, Auditor: &middleware.AgentAuditor{Repo: repo}, Now: time.Now}
}

// InterceptSend runs the Agent branch when ctx carries an Agent identity. A
// human session gets (nil, nil) and continues on the normal send path.
func (s *AgentSendService) InterceptSend(ctx context.Context, userID string, req SendRequest) (*AgentSendResult, error) {
	agent, ok := middleware.AgentFromCtx(ctx)
	if !ok {
		return nil, nil
	}
	if agent.UserID != userID {
		return nil, middleware.ErrAgentForbiddenAccount
	}
	return s.DispatchAgentSend(ctx, AgentSendParams{Agent: agent, Request: req})
}

// DispatchAgentSend checks the token's permission and mailbox scope, then
// either queues the mail for human approval or sends it within the daily
// limit. Every outcome past the scope checks is written to audit_logs.
func (s *AgentSendService) DispatchAgentSend(ctx context.Context, p AgentSendParams) (*AgentSendResult, error) {
	if s == nil || s.Store == nil {
		return nil, errors.New("handlers: agent send is not configured")
	}
	ctx = middleware.WithAgentIdentity(ctx, p.Agent)
	if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionSend); err != nil {
		return nil, err
	}
	req := p.Request
	req.AccountID = strings.TrimSpace(req.AccountID)
	req.InReplyToMessageID = strings.TrimSpace(req.InReplyToMessageID)
	if err := middleware.CheckAccountAllowedCtx(ctx, req.AccountID); err != nil {
		return nil, err
	}
	account, err := s.sendingAccount(ctx, p.Agent.UserID, req.AccountID)
	if err != nil {
		return nil, err
	}
	if err := s.checkReplyTarget(ctx, p.Agent.UserID, req.InReplyToMessageID); err != nil {
		s.audit(ctx, "", req, "rejected_reply_target", nil)
		return nil, err
	}
	if err := normalizeAgentBody(&req); err != nil {
		s.audit(ctx, "", req, "rejected_body_mismatch", nil)
		return nil, err
	}
	if p.Agent.RequireSendApproval {
		return s.queueForApproval(ctx, p.Agent, account, req)
	}
	return s.sendWithinLimit(ctx, p.Agent, req)
}

// sendingAccount refuses an unknown or receive-only mailbox before anything is
// queued, so a human is never asked to approve an unsendable mail.
func (s *AgentSendService) sendingAccount(ctx context.Context, userID, accountID string) (*repository.Account, error) {
	if s.Accounts == nil {
		return nil, errors.New("handlers: account lookup is not configured")
	}
	account, err := s.Accounts.GetAccount(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	if account.ReceiveOnly {
		return nil, smtpengine.ErrAccountReceiveOnly
	}
	return account, nil
}

// checkReplyTarget applies the MCP reply rule to the HTTP send route: the mail
// an Agent replies to must sit in a mailbox of the token whitelist and outside
// trash/junk, so a reply cannot touch mail the token may not read.
func (s *AgentSendService) checkReplyTarget(ctx context.Context, userID, messageID string) error {
	if messageID == "" {
		return nil
	}
	header, err := s.Store.GetMessage(ctx, userID, messageID)
	if err != nil {
		return err
	}
	if header == nil {
		return repository.ErrNotFound
	}
	if err := middleware.CheckAccountAllowedCtx(ctx, header.AccountID); err != nil {
		return err
	}
	folders, err := s.Store.ListFoldersByAccount(ctx, userID, header.AccountID)
	if err != nil {
		return err
	}
	role := ""
	for _, folder := range folders {
		if folder.ID == header.FolderID {
			role = folder.Role
			break
		}
	}
	return middleware.AgentFolderFilter(ctx).CheckRole(role)
}

// queueForApproval is case A: store a pending approval, notify the web/App
// clients over SSE and never touch SMTP.
func (s *AgentSendService) queueForApproval(ctx context.Context, agent middleware.AgentIdentity,
	account *repository.Account, req SendRequest) (*AgentSendResult, error) {
	approval, err := s.Store.CreateApproval(ctx, agent.UserID, newApprovalInput(agent, req, repository.ApprovalStatusPending))
	if err != nil {
		return nil, err
	}
	if s.Events != nil {
		s.Events.Publish(events.Event{
			Type: events.TypeApprovalPending, UserID: agent.UserID, AccountID: account.ID,
			Data: map[string]any{
				"approval_id": approval.ID, "token_id": agent.TokenID,
				"from_account_id": account.ID, "from_address": account.EmailAddress,
				"to": approval.To, "cc": approval.CC, "subject": approval.Subject,
			},
		})
	}
	s.audit(ctx, approval.ID, req, repository.ApprovalStatusPending, nil)
	return &AgentSendResult{Status: AgentSendStatusPending, ApprovalID: approval.ID}, nil
}

// sendWithinLimit is case B: count today's sends of the token, refuse at the
// limit, otherwise send, store the sent copy and record an auto_sent row.
func (s *AgentSendService) sendWithinLimit(ctx context.Context, agent middleware.AgentIdentity,
	req SendRequest) (*AgentSendResult, error) {
	if s.Sender == nil {
		return nil, errors.New("handlers: sending is not configured")
	}
	unlock := s.lockToken(agent.TokenID)
	defer unlock()
	used, err := s.Store.CountTodaySentByToken(ctx, agent.UserID, agent.TokenID, s.dayStart().UnixMilli())
	if err != nil {
		return nil, err
	}
	if used >= agent.DailySendLimit {
		limitErr := &DailySendLimitError{Limit: agent.DailySendLimit, Used: used}
		s.audit(ctx, "", req, "daily_limit_exceeded", map[string]any{"limit": limitErr.Limit, "used": used})
		return nil, limitErr
	}
	result, err := s.Sender.SendEmail(ctx, agent.UserID, toEngineRequest(req))
	if err != nil {
		s.audit(ctx, "", req, "send_failed", nil)
		return nil, err
	}
	storeSentCopy(ctx, s.SentCopy, s.Accounts, agent.UserID, req.AccountID, result)
	out := &AgentSendResult{Status: AgentSendStatusSent, MessageID: result.MessageID,
		AnsweredMessageID: result.AnsweredMessageID, SkippedAppend: result.SkippedAppend}
	// The mail is already with the provider: a failed bookkeeping write must
	// not report the send as failed, or the Agent would retry and send twice.
	approval, err := s.Store.CreateApproval(context.WithoutCancel(ctx), agent.UserID,
		newApprovalInput(agent, req, repository.ApprovalStatusAutoSent))
	if err == nil {
		out.ApprovalID = approval.ID
	}
	s.audit(ctx, out.ApprovalID, req, repository.ApprovalStatusAutoSent,
		map[string]any{"message_id": result.MessageID})
	return out, nil
}

// lockToken returns the unlock function of the token's send mutex.
func (s *AgentSendService) lockToken(tokenID string) func() {
	value, _ := s.tokenLocks.LoadOrStore(tokenID, &sync.Mutex{})
	mu := value.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

// dayStart is the server time zone's midnight of today.
func (s *AgentSendService) dayStart() time.Time {
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	y, m, d := now.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, now.Location())
}

// audit records one send_email row. Bodies are reduced to their size by
// SanitizeAuditDetail, so no message content reaches the log.
func (s *AgentSendService) audit(ctx context.Context, approvalID string, req SendRequest, outcome string, extra map[string]any) {
	if s.Auditor == nil {
		return
	}
	detail := map[string]any{"outcome": outcome, "from_account_id": req.AccountID,
		"to": req.To, "cc_count": len(req.CC), "bcc_count": len(req.BCC), "subject": req.Subject}
	for key, value := range extra {
		detail[key] = value
	}
	// The send already happened or was refused; a lost audit row must not
	// change the answer the caller gets.
	_, _ = s.Auditor.AuditAgentCallCtx(ctx, "send_email", "outbound_approval", approvalID, detail)
}

func newApprovalInput(agent middleware.AgentIdentity, req SendRequest, status string) repository.NewApproval {
	return repository.NewApproval{
		TokenID: agent.TokenID, FromAccountID: req.AccountID,
		To: req.To, CC: req.CC, BCC: req.BCC, Subject: req.Subject,
		BodyText: req.BodyText, BodyHTML: req.BodyHTML,
		InReplyToMessageID: req.InReplyToMessageID, Status: status,
	}
}

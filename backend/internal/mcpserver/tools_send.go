package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// Draft and send tools (permission == send).
const (
	ToolCreateDraft = "create_draft"
	ToolSendEmail   = "send_email"
)

// threadLister is the optional Repo method create_draft uses to resolve a
// thread_id to the newest message it replies to (*repository.Repository has it).
type threadLister interface {
	GetThreadMessages(ctx context.Context, userID, threadID string) ([]repository.MessageHeader, error)
}

// composeArgs are the mail fields shared by create_draft and send_email.
type composeArgs struct {
	accountID, inReplyTo, threadID string
	to, cc, bcc                    []string
	subject, bodyText, bodyHTML    string
}

func parseComposeArgs(call mcp.CallToolRequest) composeArgs {
	return composeArgs{
		accountID: strings.TrimSpace(call.GetString("account_id", "")),
		inReplyTo: strings.TrimSpace(call.GetString("in_reply_to_message_id", "")),
		threadID:  strings.TrimSpace(call.GetString("thread_id", "")),
		to:        call.GetStringSlice("to", nil), cc: call.GetStringSlice("cc", nil),
		bcc: call.GetStringSlice("bcc", nil), subject: call.GetString("subject", ""),
		bodyText: call.GetString("body_text", ""), bodyHTML: call.GetString("body_html", ""),
	}
}

// composeOptions declares the mail fields; withThread adds thread_id.
func composeOptions(withThread bool) []mcp.ToolOption {
	opts := []mcp.ToolOption{
		mcp.WithString("account_id", mcp.Required(), mcp.Description("Sending mailbox id (from list_accounts).")),
		mcp.WithArray("to", mcp.Required(), mcp.WithStringItems(), mcp.Description("Recipient addresses.")),
		mcp.WithArray("cc", mcp.WithStringItems(), mcp.Description("Cc addresses.")),
		mcp.WithArray("bcc", mcp.WithStringItems(), mcp.Description("Bcc addresses.")),
		mcp.WithString("subject", mcp.Description("Subject line.")),
		mcp.WithString("body_text", mcp.Description("Plain text body.")),
		mcp.WithString("body_html", mcp.Description("Optional HTML body.")),
		mcp.WithString("in_reply_to_message_id", mcp.Description("Message id this mail replies to.")),
	}
	if withThread {
		opts = append(opts, mcp.WithString("thread_id",
			mcp.Description("Thread to reply to; the newest readable message of it is used when in_reply_to_message_id is empty.")))
	}
	return append(opts, mcp.WithReadOnlyHintAnnotation(false), mcp.WithDestructiveHintAnnotation(false),
		mcp.WithOpenWorldHintAnnotation(true))
}

func createDraftTool() mcp.Tool {
	opts := append([]mcp.ToolOption{mcp.WithDescription("Save a new mail or reply as a draft in a mailbox " +
		"this agent token may send from. Nothing is sent. Returns draft_id.")}, composeOptions(true)...)
	return mcp.NewTool(ToolCreateDraft, opts...)
}

func sendEmailTool() mcp.Tool {
	opts := append([]mcp.ToolOption{mcp.WithDescription("Send a mail from a mailbox this agent token may send from. " +
		"Tokens that require human approval only queue it: the result is pending_approval with an approval_id. " +
		"Other tokens send at once within their daily send limit (ERR_DAILY_SEND_LIMIT_EXCEEDED beyond it). " +
		"body_text 与 body_html 同时提供时两者显示的文字必须一致，建议只给其中一种。")},
		composeOptions(false)...)
	return mcp.NewTool(ToolSendEmail, opts...)
}

// draftResult is the JSON payload of create_draft.
type draftResult struct {
	DraftID            string `json:"draft_id"`
	AccountID          string `json:"account_id"`
	InReplyToMessageID string `json:"in_reply_to_message_id,omitempty"`
}

// sendResult is the JSON payload of send_email.
type sendResult struct {
	Status            string `json:"status"`
	ApprovalID        string `json:"approval_id,omitempty"`
	MessageID         string `json:"message_id,omitempty"`
	AnsweredMessageID string `json:"answered_message_id,omitempty"`
}

// Both handlers may return early on any refusal; the tools/call hooks of
// Server still write one audit_logs row per call (see organizeEmailsHandler).
func createDraftHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, call mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		agent, refused := sendAgent(ctx)
		if refused != nil {
			return refused, nil
		}
		args := parseComposeArgs(call)
		if err := checkSendingAccount(ctx, deps, agent.UserID, args.accountID); err != nil {
			return sendToolError(err), nil
		}
		replyTo, err := resolveReplyTarget(ctx, deps, agent.UserID, args.inReplyTo, args.threadID)
		if err != nil {
			return sendToolError(err), nil
		}
		draft, err := deps.Repo.CreateOrUpdateDraft(ctx, agent.UserID, repository.Draft{
			AccountID: args.accountID, InReplyToMessageID: replyTo, To: args.to, CC: args.cc, BCC: args.bcc,
			Subject: args.subject, BodyText: args.bodyText, BodyHTML: args.bodyHTML,
		})
		if err != nil {
			return sendToolError(err), nil
		}
		return jsonToolResult(draftResult{DraftID: draft.ID, AccountID: draft.AccountID,
			InReplyToMessageID: draft.InReplyToMessageID}), nil
	}
}

// sendEmailHandler hands the mail to the Agent send core shared with the HTTP
// send route (approval queue or direct send under the daily limit).
func sendEmailHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, call mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		agent, refused := sendAgent(ctx)
		if refused != nil {
			return refused, nil
		}
		if deps.AgentSender == nil {
			return mcp.NewToolResultError("sending is not configured on this server"), nil
		}
		args := parseComposeArgs(call)
		if err := middleware.CheckAccountAllowedCtx(ctx, args.accountID); err != nil {
			return sendToolError(err), nil
		}
		replyTo, err := resolveReplyTarget(ctx, deps, agent.UserID, args.inReplyTo, "")
		if err != nil {
			return sendToolError(err), nil
		}
		result, err := deps.AgentSender.DispatchAgentSend(ctx, handlers.AgentSendParams{Agent: agent,
			Request: handlers.SendRequest{AccountID: args.accountID, InReplyToMessageID: replyTo,
				To: args.to, CC: args.cc, BCC: args.bcc, Subject: args.subject,
				BodyText: args.bodyText, BodyHTML: args.bodyHTML}})
		if err != nil {
			return sendToolError(err), nil
		}
		return jsonToolResult(sendResult{Status: result.Status, ApprovalID: result.ApprovalID,
			MessageID: result.MessageID, AnsweredMessageID: result.AnsweredMessageID}), nil
	}
}

// sendAgent requires an Agent identity with the send permission.
func sendAgent(ctx context.Context) (middleware.AgentIdentity, *mcp.CallToolResult) {
	if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionSend); err != nil {
		return middleware.AgentIdentity{}, toolScopeError(err)
	}
	agent, ok := middleware.AgentFromCtx(ctx)
	if !ok {
		return agent, mcp.NewToolResultError("an agent token is required")
	}
	return agent, nil
}

// checkSendingAccount allows a whitelisted mailbox that may send mail.
func checkSendingAccount(ctx context.Context, deps Deps, userID, accountID string) error {
	if accountID == "" {
		return errors.New("INVALID_REQUEST: account_id is required")
	}
	if err := middleware.CheckAccountAllowedCtx(ctx, accountID); err != nil {
		return err
	}
	account, err := deps.Repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		return err
	}
	if account.ReceiveOnly {
		return smtpengine.ErrAccountReceiveOnly
	}
	return nil
}

// resolveReplyTarget returns the message a draft or mail replies to, after
// checking it is inside the whitelist and outside trash/junk. A thread_id
// alone picks the newest readable message of the thread.
func resolveReplyTarget(ctx context.Context, deps Deps, userID, messageID, threadID string) (string, error) {
	roles := &folderRoles{deps: deps, userID: userID}
	if messageID != "" {
		header, err := deps.Repo.GetMessage(ctx, userID, messageID)
		if err == nil && header == nil {
			err = repository.ErrNotFound
		}
		if err != nil {
			return "", err
		}
		if threadID != "" && header.ThreadID != threadID {
			return "", errors.New("INVALID_REQUEST: in_reply_to_message_id is not part of thread_id")
		}
		return header.ID, checkMessageScope(ctx, roles, *header)
	}
	if threadID == "" {
		return "", nil
	}
	lister, ok := deps.Repo.(threadLister)
	if !ok {
		return "", errors.New("INVALID_REQUEST: thread_id is not supported, pass in_reply_to_message_id")
	}
	headers, err := lister.GetThreadMessages(ctx, userID, threadID)
	if err != nil {
		return "", err
	}
	var scopeErr error = repository.ErrNotFound
	for i := len(headers) - 1; i >= 0; i-- { // oldest first: walk back from the newest
		if scopeErr = checkMessageScope(ctx, roles, headers[i]); scopeErr == nil {
			return headers[i].ID, nil
		}
	}
	return "", scopeErr
}

// sendToolError maps refusals of both tools to "CODE: reason" tool errors.
func sendToolError(err error) *mcp.CallToolResult {
	var limitErr *handlers.DailySendLimitError
	switch {
	case errors.As(err, &limitErr):
		return mcp.NewToolResultError(fmt.Sprintf("ERR_DAILY_SEND_LIMIT_EXCEEDED: the agent token daily send limit is reached (limit %d, used %d)",
			limitErr.Limit, limitErr.Used))
	case errors.Is(err, handlers.ErrBodyMismatch):
		return mcp.NewToolResultError(handlers.ErrCodeBodyMismatch + ": body_text 与 body_html 显示的文字不一致；请只提供其中一种，或让两者一致")
	case errors.Is(err, smtpengine.ErrAccountReceiveOnly):
		return mcp.NewToolResultError("ERR_ACCOUNT_RECEIVE_ONLY: this mailbox is receive only")
	case errors.Is(err, repository.ErrNotFound), errors.Is(err, smtpengine.ErrAccountNotFound):
		return mcp.NewToolResultError("NOT_FOUND: mailbox or message not found")
	case errors.Is(err, repository.ErrInvalidArgument), errors.Is(err, smtpengine.ErrInvalidRequest):
		msg := err.Error()
		for _, prefix := range []string{"repository: invalid argument: ", "smtpengine: invalid request: "} {
			msg = strings.TrimPrefix(msg, prefix)
		}
		return mcp.NewToolResultError("INVALID_REQUEST: " + msg)
	case errors.Is(err, smtpengine.ErrRateLimited):
		return mcp.NewToolResultError("RATE_LIMITED: too many messages in a short time")
	case strings.HasPrefix(err.Error(), "INVALID_REQUEST"):
		return mcp.NewToolResultError(err.Error())
	}
	if res := toolScopeError(err); toolErrorText(res) != err.Error() {
		return res
	}
	// Storage and SMTP failures stay generic: no provider reply or internal
	// detail is echoed to the Agent.
	return mcp.NewToolResultError("INTERNAL_ERROR: the request could not be completed")
}

func jsonToolResult(v any) *mcp.CallToolResult {
	payload, err := json.Marshal(v)
	if err != nil {
		return mcp.NewToolResultError("encode result: " + err.Error())
	}
	return mcp.NewToolResultText(string(payload))
}

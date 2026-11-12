package handlers

import (
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

// WrapAgentMessageBody returns detail unchanged for a human session. For an
// Agent token call the body is replaced by the sanitized text wrapped in
// <untrusted_email_content> (sanitizer.WrapUntrustedEmail, capped at
// sanitizer.MaxSanitizedTextBytes) and the raw HTML is dropped, so hidden
// instructions never reach the Agent. HTTP returns the whole text at once.
func WrapAgentMessageBody(r *http.Request, detail MessageDetail) MessageDetail {
	if !middleware.IsAgentCall(r) {
		return detail
	}
	detail.BodyPlain, detail.BodyHTML = wrapAgentBody(detail.Message, detail.BodyHTML, detail.BodyPlain)
	detail.Message = wrapAgentHeader(detail.Message)
	detail.Attachments = wrapAgentAttachments(detail.Attachments)
	return detail
}

// wrapAgentHeader frames the header text fields an Agent can read. The body
// frame already carries the subject and sender, so it is built from the raw
// header before this runs.
func wrapAgentHeader(header repository.MessageHeader) repository.MessageHeader {
	header.Subject = sanitizer.WrapUntrustedField(header.Subject)
	header.FromName = sanitizer.WrapUntrustedField(header.FromName)
	header.FromAddress = sanitizer.WrapUntrustedField(header.FromAddress)
	header.Snippet = sanitizer.WrapUntrustedField(header.Snippet)
	header.AttachmentNames = sanitizer.WrapUntrustedField(header.AttachmentNames)
	return header
}

// wrapAgentAttachments returns a copy of the attachment metadata whose file
// names are framed for the Agent; the caller's slice is never modified.
func wrapAgentAttachments(items []repository.AttachmentRecord) []repository.AttachmentRecord {
	out := make([]repository.AttachmentRecord, len(items))
	for i, item := range items {
		item.Filename = sanitizer.WrapUntrustedField(item.Filename)
		out[i] = item
	}
	return out
}

// WrapAgentThreadBody applies WrapAgentMessageBody to every message of a
// thread, attachment names included. Human sessions get the slice back
// untouched; Agent calls get a copy.
func WrapAgentThreadBody(r *http.Request, msgs []imapengine.ThreadMessageDetail) []imapengine.ThreadMessageDetail {
	if !middleware.IsAgentCall(r) {
		return msgs
	}
	out := make([]imapengine.ThreadMessageDetail, len(msgs))
	for i, msg := range msgs {
		msg.BodyPlain, msg.BodyHTML = wrapAgentBody(msg.Message, msg.BodyHTML, msg.BodyPlain)
		msg.Message = wrapAgentHeader(msg.Message)
		msg.Attachments = wrapAgentAttachments(msg.Attachments)
		out[i] = msg
	}
	return out
}

// wrapAgentBody returns the wrapped plain body and an empty HTML body.
func wrapAgentBody(header repository.MessageHeader, rawHTML, rawPlain string) (string, string) {
	return sanitizer.WrapUntrustedEmail(header.Subject, agentFromLine(header), rawHTML, rawPlain), ""
}

// agentFromLine formats the sender as `Name <address>` or just the address.
func agentFromLine(header repository.MessageHeader) string {
	name := strings.TrimSpace(header.FromName)
	addr := strings.TrimSpace(header.FromAddress)
	switch {
	case name == "":
		return addr
	case addr == "":
		return name
	default:
		return name + " <" + addr + ">"
	}
}

// Audit actions written for Agent calls on the mail read routes.
const (
	agentAuditListMessages = "list_messages"
	agentAuditReadMessage  = "read_message"
	agentAuditReadThread   = "read_thread"
)

// agentMailScope applies the Agent token rules (mailbox whitelist, trash/junk
// guard, audit) to one mail read request. Human sessions get an inactive scope
// whose methods change nothing and write no audit row. The rules mirror the
// MCP read tools, whose helpers are private to package mcpserver.
type agentMailScope struct {
	h      *MessageHandler
	r      *http.Request
	agent  bool
	guard  middleware.AgentFolderGuard
	roles  map[string]string
	loaded map[string]bool
}

func (h *MessageHandler) agentScope(r *http.Request) *agentMailScope {
	return &agentMailScope{h: h, r: r, agent: middleware.IsAgentCall(r),
		guard: middleware.AgentFolderFilter(r.Context())}
}

// checkListFilter refuses an explicit request for a mailbox outside the
// whitelist or for the trash/junk roles, and audits the refusal.
func (s *agentMailScope) checkListFilter(filter repository.MessageFilter) *apiError {
	if !s.agent {
		return nil
	}
	err := s.guard.CheckRole(filter.FolderRole)
	if account := strings.TrimSpace(filter.AccountID); err == nil && account != "" &&
		!strings.EqualFold(account, repository.AccountFilterAll) {
		err = middleware.CheckAccountAllowed(s.r, account)
	}
	if err != nil {
		return s.deny(agentAuditListMessages, "messages", filter.AccountID, err)
	}
	return nil
}

// filterSummaries keeps the messages whose own mailbox is whitelisted, drops
// the locations of other mailboxes and every trash/junk location; a message
// left without a visible location is removed.
func (s *agentMailScope) filterSummaries(list []repository.MessageSummary) []repository.MessageSummary {
	if !s.agent {
		return list
	}
	kept := make([]repository.MessageSummary, 0, len(list))
	for _, summary := range list {
		if middleware.CheckAccountAllowed(s.r, summary.AccountID) != nil {
			continue
		}
		visible := make([]repository.MessageLocation, 0, len(summary.Locations))
		for _, location := range summary.Locations {
			if middleware.CheckAccountAllowed(s.r, location.AccountID) == nil {
				visible = append(visible, location)
			}
		}
		summary.Locations = visible
		summary.Subject = sanitizer.WrapUntrustedField(summary.Subject)
		summary.Snippet = sanitizer.WrapUntrustedField(summary.Snippet)
		summary.FromName = sanitizer.WrapUntrustedField(summary.FromName)
		summary.FromAddress = sanitizer.WrapUntrustedField(summary.FromAddress)
		kept = append(kept, summary)
	}
	return s.guard.FilterSummaries(kept)
}

// checkMessage refuses one message outside the whitelist or stored in a
// trash/junk folder, before its body is fetched.
func (s *agentMailScope) checkMessage(header repository.MessageHeader) *apiError {
	if !s.agent {
		return nil
	}
	if err := s.messageScope(header); err != nil {
		return s.deny(agentAuditReadMessage, "message", header.ID, err)
	}
	return nil
}

// filterThread keeps the thread messages the token may see. A thread with no
// visible message is refused with the scope error of its first message.
func (s *agentMailScope) filterThread(threadID string, msgs []imapengine.ThreadMessageDetail) (
	[]imapengine.ThreadMessageDetail, *apiError) {
	if !s.agent {
		return msgs, nil
	}
	visible := make([]imapengine.ThreadMessageDetail, 0, len(msgs))
	var firstErr error
	for _, msg := range msgs {
		if err := s.messageScope(msg.Message); err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		visible = append(visible, msg)
	}
	if len(visible) == 0 && firstErr != nil {
		return nil, s.deny(agentAuditReadThread, "thread", threadID, firstErr)
	}
	return visible, nil
}

// audit records one successful Agent call; human sessions write nothing.
func (s *agentMailScope) audit(action, targetType, targetID string, detail map[string]any) {
	if !s.agent || s.h.Repo == nil {
		return
	}
	auditor := &middleware.AgentAuditor{Repo: s.h.Repo}
	_, _ = auditor.AuditAgentCall(s.r, action, targetType, targetID, detail)
}

// ErrAgentRemoteSearchForbidden refuses a remote search from an Agent token:
// the IMAP pass reaches mail the local index does not hold yet, so an Agent may
// only search the local index, like the MCP search_emails tool.
var ErrAgentRemoteSearchForbidden = errors.New("agent tokens may only search the local index; remote=true is not allowed")

// ErrCodeAgentRemoteSearchForbidden is the error code of that refusal.
const ErrCodeAgentRemoteSearchForbidden = "ERR_AGENT_REMOTE_SEARCH_FORBIDDEN"

// deny audits a refused Agent call and maps the scope error to 403.
func (s *agentMailScope) deny(action, targetType, targetID string, err error) *apiError {
	var code string
	switch {
	case errors.Is(err, middleware.ErrAgentForbiddenFolder):
		code = middleware.ErrCodeAgentForbiddenFolder
	case errors.Is(err, middleware.ErrAgentForbiddenAccount):
		code = middleware.ErrCodeAgentForbiddenAccount
	case errors.Is(err, ErrAgentRemoteSearchForbidden):
		code = ErrCodeAgentRemoteSearchForbidden
	default:
		return messageError(err, "could not check the agent token scope")
	}
	s.audit(action, targetType, targetID, map[string]any{"denied": true, "error": code})
	return fail(http.StatusForbidden, code, err.Error())
}

// messageScope applies the whitelist and the trash/junk guard to one header.
func (s *agentMailScope) messageScope(header repository.MessageHeader) error {
	if err := middleware.CheckAccountAllowed(s.r, header.AccountID); err != nil {
		return err
	}
	role, err := s.folderRole(header.AccountID, header.FolderID)
	if err != nil {
		return err
	}
	return s.guard.CheckRole(role)
}

// folderRole resolves a folder id to its role, loading each mailbox once.
func (s *agentMailScope) folderRole(accountID, folderID string) (string, error) {
	if s.h.Repo == nil {
		return "", errors.New("agent scope: folder lookup is not configured")
	}
	if s.roles == nil {
		s.roles, s.loaded = map[string]string{}, map[string]bool{}
	}
	if !s.loaded[accountID] {
		folders, err := s.h.Repo.ListFoldersByAccount(s.r.Context(), middleware.UserID(s.r), accountID)
		if err != nil {
			return "", err
		}
		for _, folder := range folders {
			s.roles[folder.ID] = folder.Role
		}
		s.loaded[accountID] = true
	}
	return s.roles[folderID], nil
}

package handlers

import (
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
	return detail
}

// WrapAgentThreadBody applies WrapAgentMessageBody to every message of a
// thread. Human sessions get the slice back untouched; Agent calls get a copy.
func WrapAgentThreadBody(r *http.Request, msgs []imapengine.ThreadMessageDetail) []imapengine.ThreadMessageDetail {
	if !middleware.IsAgentCall(r) {
		return msgs
	}
	out := make([]imapengine.ThreadMessageDetail, len(msgs))
	for i, msg := range msgs {
		msg.BodyPlain, msg.BodyHTML = wrapAgentBody(msg.Message, msg.BodyHTML, msg.BodyPlain)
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

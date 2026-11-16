package handlers_test

import (
	"net/http"
	"testing"
)

// TestMessageDetailIncludesVerificationCode proves the reader gets the code the
// rules extracted from the body, and an empty string when there is none.
func TestMessageDetailIncludesVerificationCode(t *testing.T) {
	f := newMailFixture(t)
	f.reader.detail.Message.Subject = "492452 — your weeny code"
	f.reader.detail.BodyPlain = "Your code: 492452 Expires in 10 minutes"
	f.reader.detail.BodyHTML = "<p>Your code: 492452 Expires in 10 minutes</p>"

	data := f.data(f.call(http.MethodGet, "/api/v1/messages/"+f.message.ID, nil), http.StatusOK)
	detail := data["message"].(map[string]any)
	if detail["verification_code"] != "492452" {
		t.Fatalf("verification_code = %v, want 492452", detail["verification_code"])
	}

	f.reader.detail.Message.Subject = "增值税电子普通发票通知"
	f.reader.detail.BodyPlain = "您的增值税电子普通发票已开具"
	f.reader.detail.BodyHTML = "<p>发票</p>"
	data = f.data(f.call(http.MethodGet, "/api/v1/messages/"+f.message.ID, nil), http.StatusOK)
	detail = data["message"].(map[string]any)
	if detail["verification_code"] != "" {
		t.Fatalf("verification_code = %v, want empty", detail["verification_code"])
	}
}

// TestMessageDetailVerificationCodeFallsBackToHTML proves an HTML-only body is
// converted to visible text before the rules run.
func TestMessageDetailVerificationCodeFallsBackToHTML(t *testing.T) {
	f := newMailFixture(t)
	f.reader.detail.Message.Subject = "Your verification code"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = "<p>Your verification code: <b>731905</b></p>"

	data := f.data(f.call(http.MethodGet, "/api/v1/messages/"+f.message.ID, nil), http.StatusOK)
	detail := data["message"].(map[string]any)
	if detail["verification_code"] != "731905" {
		t.Fatalf("verification_code = %v, want 731905", detail["verification_code"])
	}
}

// TestThreadIncludesVerificationCodes proves every message of a conversation
// carries its own code, and messages without one stay empty.
func TestThreadIncludesVerificationCodes(t *testing.T) {
	f := newMailFixture(t)
	f.reader.thread[0].Message.Subject = "492452 — your weeny code"
	f.reader.thread[0].BodyPlain = "Your code: 492452 Expires in 10 minutes"
	f.reader.thread[1].Message.Subject = "Re: 增值税电子普通发票通知"
	f.reader.thread[1].BodyPlain = "收到，谢谢"

	data := f.data(f.call(http.MethodGet, "/api/v1/threads/thread-invoice", nil), http.StatusOK)
	thread := data["thread"].(map[string]any)
	messages := thread["messages"].([]any)
	if len(messages) != 2 {
		t.Fatalf("thread messages = %d, want 2", len(messages))
	}
	if code := messages[0].(map[string]any)["verification_code"]; code != "492452" {
		t.Fatalf("first verification_code = %v, want 492452", code)
	}
	if code := messages[1].(map[string]any)["verification_code"]; code != "" {
		t.Fatalf("second verification_code = %v, want empty", code)
	}
}

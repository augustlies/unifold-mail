package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// captureSender records each request and reads its attachments like go-mail would.
type captureSender struct {
	mu    sync.Mutex
	calls int
	files map[string]string // filename -> content
	err   error
}

func (c *captureSender) SendEmail(_ context.Context, _ string, req smtpengine.SendRequest) (*smtpengine.SendResult, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls++
	if c.err != nil {
		return nil, c.err
	}
	c.files = map[string]string{}
	for _, att := range req.Attachments {
		rc, err := att.Open()
		if err != nil {
			return nil, err
		}
		data, _ := io.ReadAll(rc)
		_ = rc.Close()
		if int64(len(data)) != att.Size {
			return nil, fmt.Errorf("size %d, declared %d", len(data), att.Size)
		}
		c.files[att.Filename] = string(data)
	}
	return &smtpengine.SendResult{MessageID: "<sent@example.org>"}, nil
}

// mapStreamer serves original attachment bytes by attachment id.
type mapStreamer map[string][]byte

func (m mapStreamer) StreamAttachment(_ context.Context, _, id string, w io.Writer) (*repository.AttachmentRecord, error) {
	data, ok := m[id]
	if !ok {
		return nil, repository.ErrNotFound
	}
	_, err := w.Write(data)
	return &repository.AttachmentRecord{ID: id}, err
}

func (mapStreamer) StreamInlineByCID(context.Context, string, string, string, io.Writer) (*repository.AttachmentRecord, error) {
	return nil, repository.ErrNotFound
}

type sendAttachEnv struct {
	*uploadEnv
	sender    *captureSender
	accountID string
	messageID string
	forwardID string
}

const forwardedPDF = "%PDF-1.4 原邮件附件"

func newSendAttachEnv(t *testing.T) *sendAttachEnv {
	t.Helper()
	ctx := context.Background()
	env := &sendAttachEnv{uploadEnv: newUploadEnv(t), sender: &captureSender{}}
	issuer, _ := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32)) // same key as newUploadEnv
	authn := middleware.NewAuthenticator(env.repo, issuer)
	alice := env.users["alice"]
	account := createMailAccount(t, env.repo, alice, bytes.Repeat([]byte{0x24}, crypto.KeySize), "alice@gmail.com")
	folders, err := env.repo.UpsertFolders(ctx, alice, account.ID, []repository.NewFolder{{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	msg := insertMailMessage(t, env.repo, alice, account.ID, folders[0].ID, "orig@example.org", "合同")
	if err := env.repo.ReplaceMessageAttachments(ctx, alice, msg.ID, []repository.AttachmentRecord{{
		PartID: "2", Filename: "合同.pdf", ContentType: "application/pdf", Encoding: "base64",
		SizeBytes: int64(len(forwardedPDF))}}); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	stored, err := env.repo.ListAttachmentsByMessage(ctx, alice, msg.ID)
	if err != nil || len(stored) != 1 {
		t.Fatalf("ListAttachmentsByMessage = %d, %v", len(stored), err)
	}
	env.accountID, env.messageID, env.forwardID = account.ID, msg.ID, stored[0].ID

	h := handlers.NewSendHandler(env.repo, authn, env.sender, nil, nil, nil)
	h.Limiter = middleware.NewLimiter(1000, 0, 0)
	h.Either = middleware.NewEitherAuthenticator(authn, middleware.NewAgentAuthenticator(env.repo))
	h.Approval = handlers.NewAgentSendService(env.repo, env.sender, nil, nil, nil)
	h.Streamer = mapStreamer{env.forwardID: []byte(forwardedPDF)}
	h.UploadDir = env.dir
	h.RegisterProtected(env.mux)
	return env
}

// send posts a send request as user (or with bearer) and returns status and error message.
func (e *sendAttachEnv) send(user, bearer string, body map[string]any) (int, string) {
	e.t.Helper()
	body["account_id"] = e.accountID
	if body["to"] == nil {
		body["to"] = []string{"bob@example.org", "carol@example.org"}
	}
	body["subject"], body["body_text"] = "附件", "见附件。"
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	rec := e.do(req, user, bearer == "", bearer)
	var envelope struct {
		Error struct{ Message string } `json:"error"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &envelope)
	return rec.Code, envelope.Error.Message
}

func (e *sendAttachEnv) upload(user, name, content string) string {
	e.t.Helper()
	return decodeUpload(e.t, e.do(uploadRequest(e.t, name, "text/csv", strings.NewReader(content)), user, true, "")).ID
}

func TestSendWithAttachmentsUploadAndForward(t *testing.T) {
	env := newSendAttachEnv(t)
	alice := env.users["alice"]
	upID := env.upload("alice", "报表.csv", "月份,金额\n11,100\n")
	code, msg := env.send("alice", "", map[string]any{"attachment_ids": []string{upID},
		"forward_attachment_ids": []string{env.forwardID}, "forward_of_message_id": env.messageID})
	if code != http.StatusOK {
		t.Fatalf("status = %d (%s)", code, msg)
	}
	if len(env.sender.files) != 2 || env.sender.files["报表.csv"] != "月份,金额\n11,100\n" ||
		env.sender.files["合同.pdf"] != forwardedPDF {
		t.Fatalf("sender attachments = %q", env.sender.files)
	}
	if _, err := env.repo.GetComposeUpload(context.Background(), alice, upID); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("upload row after send: %v", err)
	}
	if left := filesUnder(t, env.dir); len(left) != 0 {
		t.Fatalf("files left after send (upload or forward temp): %v", left)
	}
	logs, _ := env.repo.ListAuditLogsByAction(context.Background(), alice, "mail.sent_by_user", 0, 0)
	if len(logs) != 1 {
		t.Fatalf("mail.sent_by_user audits = %d", len(logs))
	}
	var detail map[string]any
	_ = json.Unmarshal([]byte(logs[0].DetailJSON), &detail)
	if detail["attachment_count"] != float64(2) || detail["recipient_count"] != float64(2) ||
		detail["is_forward"] != true || detail["is_reply"] != false || detail["account_id"] != env.accountID ||
		detail["attachment_bytes"] != float64(len("月份,金额\n11,100\n")+len(forwardedPDF)) {
		t.Fatalf("audit detail = %v", detail)
	}
	if strings.Contains(logs[0].DetailJSON, "@") || strings.Contains(logs[0].DetailJSON, "见附件") {
		t.Fatalf("audit detail leaks addresses or body: %s", logs[0].DetailJSON)
	}
}

func TestSendWithAttachmentsForeignIDsAreNotFound(t *testing.T) {
	env := newSendAttachEnv(t)
	bobUpload := env.upload("bob", "bob.csv", "secret")
	if code, _ := env.send("alice", "", map[string]any{"attachment_ids": []string{bobUpload}}); code != http.StatusNotFound {
		t.Fatalf("foreign upload status = %d, want 404", code)
	}
	code, _ := env.send("bob", "", map[string]any{"forward_attachment_ids": []string{env.forwardID}})
	if code != http.StatusNotFound {
		t.Fatalf("foreign forwarded attachment status = %d, want 404", code)
	}
	if env.sender.calls != 0 {
		t.Fatalf("sender called %d times", env.sender.calls)
	}
	if _, err := env.repo.GetComposeUpload(context.Background(), env.users["bob"], bobUpload); err != nil {
		t.Fatalf("bob's upload touched: %v", err)
	}
}

func TestSendWithAttachmentsOverTotalLimit(t *testing.T) {
	env := newSendAttachEnv(t)
	alice := env.users["alice"]
	var ids []string
	for i := 0; i < 2; i++ { // 2 × 15MB recorded: over the 25MB total before any file is opened
		up, err := env.repo.CreateComposeUpload(context.Background(), alice, repository.NewComposeUpload{
			Filename: fmt.Sprintf("big%d.bin", i), ContentType: "application/octet-stream",
			SizeBytes: 15 << 20, Path: env.dir + "/missing.bin"})
		if err != nil {
			t.Fatalf("CreateComposeUpload: %v", err)
		}
		ids = append(ids, up.ID)
	}
	code, msg := env.send("alice", "", map[string]any{"attachment_ids": ids})
	if code != http.StatusBadRequest || msg != "附件合计超过 25MB" {
		t.Fatalf("status = %d, message %q", code, msg)
	}
	if env.sender.calls != 0 {
		t.Fatalf("sender called %d times", env.sender.calls)
	}
}

func TestSendWithAttachmentsValidationReason(t *testing.T) {
	env := newSendAttachEnv(t)
	env.sender.err = fmt.Errorf("%w: 收件人超过 50 个", smtpengine.ErrInvalidRequest)
	if code, msg := env.send("alice", "", map[string]any{}); code != http.StatusBadRequest || msg != "收件人超过 50 个" {
		t.Fatalf("status = %d, message %q", code, msg)
	}
	env.sender.err = fmt.Errorf("%w: account acc-1 has no SMTP host", smtpengine.ErrInvalidRequest)
	if code, msg := env.send("alice", "", map[string]any{}); code != http.StatusBadRequest || strings.Contains(msg, "acc-1") {
		t.Fatalf("internal detail: status = %d, message %q", code, msg)
	}
}

func TestSendWithAttachmentsAgentTokenRefused(t *testing.T) {
	env := newSendAttachEnv(t)
	alice := env.users["alice"]
	created, err := env.repo.CreateAgentToken(context.Background(), alice, repository.NewAgentToken{
		Name: "bot", PermissionLevel: "send", AllowedAccountIDs: []string{env.accountID},
		RequireSendApproval: true, DailySendLimit: 5})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	upID := env.upload("alice", "a.csv", "x")
	for _, body := range []map[string]any{
		{"attachment_ids": []string{upID}},
		{"forward_attachment_ids": []string{env.forwardID}},
	} {
		code, msg := env.send("", created.Plaintext, body)
		if code != http.StatusBadRequest || msg != "Agent 发信暂不支持附件" {
			t.Fatalf("agent status = %d, message %q", code, msg)
		}
	}
	if list, _ := env.repo.ListApprovals(context.Background(), alice, "", 0, 0); len(list) != 0 {
		t.Fatalf("approvals created: %d", len(list))
	}
	if env.sender.calls != 0 {
		t.Fatalf("sender called %d times", env.sender.calls)
	}
	if _, err := env.repo.GetComposeUpload(context.Background(), alice, upID); err != nil {
		t.Fatalf("upload removed by refused agent send: %v", err)
	}
	// Without attachment fields the same token still goes through the approval gate.
	if code, msg := env.send("", created.Plaintext, map[string]any{}); code != http.StatusAccepted {
		t.Fatalf("plain agent send status = %d (%s), want 202", code, msg)
	}
}

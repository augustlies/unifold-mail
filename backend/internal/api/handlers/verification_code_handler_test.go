package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func authRequestWithCookies(method, url string, cookies map[string]string) *http.Request {
	req := httptest.NewRequest(method, url, nil)
	for k, v := range cookies {
		req.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	return req
}

func TestVerificationCodes_ListAndFilters(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	now := time.Now().UTC()

	// 创建 sent 文件夹
	folders, err := f.repo.UpsertFolders(ctx, f.userID, f.account.ID, []repository.NewFolder{
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("upsert sent folder: %v", err)
	}
	var sentID string
	for _, fld := range folders {
		if fld.Role == "sent" {
			sentID = fld.ID
			break
		}
	}
	if sentID == "" {
		t.Fatalf("sent folder not found in %+v", folders)
	}

	// 1. 较早的规则命中邮件（20 分钟前）
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_old_rule", AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_1",
		RemoteUID: 101, Subject: "登录验证码", FromName: "GitHub", FromAddress: "noreply@github.com",
		Snippet: "Your verification code is 112233", ReceivedAt: now.Add(-20 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_old_rule: %v", err)
	}

	// 2. AI 分类命中邮件：主题包含关键词，验证码在关键词近邻
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_new_ai", AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_2",
		RemoteUID: 102, Subject: "482910 是你的登录验证码", FromName: "Acme", FromAddress: "no-reply@acme.com",
		Snippet: "请在页面输入完成操作。", ReceivedAt: now.Add(-5 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_new_ai: %v", err)
	}
	if err := f.repo.SetMessageAICategory(ctx, f.userID, "m_new_ai", "otp"); err != nil {
		t.Fatalf("set ai category: %v", err)
	}

	// 2a. 仅有主题数字的 OTP 分类邮件不应被提取为验证码。
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_ai_subject_digits", AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_2a",
		RemoteUID: 1021, Subject: "883921 安全通知", FromName: "Acme", FromAddress: "no-reply@acme.com",
		Snippet: "请在页面查看订单与快递信息。", ReceivedAt: now.Add(-4 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_ai_subject_digits: %v", err)
	}
	if err := f.repo.SetMessageAICategory(ctx, f.userID, "m_ai_subject_digits", "otp"); err != nil {
		t.Fatalf("set ai category m_ai_subject_digits: %v", err)
	}

	// 2b. 登录提醒误判防护：ai_category='otp' 但正文是登录提醒，接口返回里不应出现
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_login_alert", AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_2b",
		RemoteUID: 1020, Subject: "New login to your Example AI Account", FromName: "Example AI", FromAddress: "noreply@example.com",
		Snippet:    "Time: Sat, 14 Nov 2026 04:40:47 +0000 IP address: 192.0.2.10 please change your password (https://accounts.example.com/change-password) and enable two-factor authentication. © 2026 Example LLC 800 Example St., Austin, TX 78701, USA",
		ReceivedAt: now.Add(-3 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_login_alert: %v", err)
	}
	if err := f.repo.SetMessageAICategory(ctx, f.userID, "m_login_alert", "otp"); err != nil {
		t.Fatalf("set ai category m_login_alert: %v", err)
	}

	// 3. 超出 within_minutes=60 的邮件（90 分钟前）
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_too_old", AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_3",
		RemoteUID: 103, Subject: "验证码", FromName: "Old", FromAddress: "old@example.com",
		Snippet: "验证码：999888", ReceivedAt: now.Add(-90 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_too_old: %v", err)
	}

	// 4. sent 文件夹里的邮件不算
	_, err = f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		ID: "m_sent", AccountID: f.account.ID, FolderID: sentID, ThreadID: "t_4",
		RemoteUID: 104, Subject: "验证码", FromName: "Me", FromAddress: "me@example.com",
		Snippet: "验证码：777666", ReceivedAt: now.Add(-2 * time.Minute).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("insert m_sent: %v", err)
	}

	// 5. 另一个用户的邮件（跨用户隔离）
	otherAcc, err := f.repo.CreateAccount(ctx, f.otherID, repository.NewAccount{
		EmailAddress: "other@example.com",
		IMAPHost:     "imap.example.com", IMAPPort: 993, SMTPHost: "smtp.example.com", SMTPPort: 465,
		EncryptedCredential: "c", EncryptedDEK: "d",
	})
	if err != nil {
		t.Fatalf("create other account: %v", err)
	}
	otherFolders, err := f.repo.UpsertFolders(ctx, f.otherID, otherAcc.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "Inbox", Role: "inbox", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("upsert other folder: %v", err)
	}
	if _, err := f.repo.InsertMessage(ctx, f.otherID, repository.MessageHeader{
		ID: "m_other", AccountID: otherAcc.ID, FolderID: otherFolders[0].ID, ThreadID: "t_other",
		RemoteUID: 1, Subject: "验证码", FromName: "Other", FromAddress: "x@example.com",
		Snippet: "验证码：555444", ReceivedAt: now.Add(-1 * time.Minute).UnixMilli(),
	}); err != nil {
		t.Fatalf("insert m_other: %v", err)
	}

	h := handlers.NewVerificationCodeHandler(f.repo, f.auth)
	h.Now = func() time.Time { return now }
	mux := http.NewServeMux()
	h.RegisterProtected(mux)

	req := authRequestWithCookies(http.MethodGet, "/api/v1/verification-codes?within_minutes=60&limit=10", f.cookies)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("verification-code list status = %d, want 200", rec.Code)
	}

	var resp struct {
		Data struct {
			Codes []struct {
				MessageID string `json:"message_id"`
				Code      string `json:"code"`
				Source    string `json:"source"`
			} `json:"codes"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(resp.Data.Codes) != 2 {
		t.Fatalf("got %d code entries, want 2", len(resp.Data.Codes))
	}
	// Verify ordering and source without printing code values on failure.
	if resp.Data.Codes[0].MessageID != "m_new_ai" || resp.Data.Codes[0].Source != "ai" {
		t.Fatalf("first entry identity/source mismatch")
	}
	if resp.Data.Codes[1].MessageID != "m_old_rule" || resp.Data.Codes[1].Source != "rule" {
		t.Fatalf("second entry identity/source mismatch")
	}
	for _, item := range resp.Data.Codes {
		if item.MessageID == "m_ai_subject_digits" {
			t.Fatalf("subject-only OTP classification must not produce a code")
		}
	}
}

func TestVerificationCodes_AgentForbiddenAndBadParams(t *testing.T) {
	f := newMailFixture(t)
	h := handlers.NewVerificationCodeHandler(f.repo, f.auth)
	mux := http.NewServeMux()
	h.RegisterProtected(mux)

	// Agent 令牌 401 AGENT_TOKEN_NOT_ALLOWED
	agentReq := httptest.NewRequest(http.MethodGet, "/api/v1/verification-codes", nil)
	agentReq.Header.Set("Authorization", "Bearer gy_pat_test_token")
	agentRec := httptest.NewRecorder()
	mux.ServeHTTP(agentRec, agentReq)
	if agentRec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token status = %d, want 401", agentRec.Code)
	}
	var errResp struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(agentRec.Body.Bytes(), &errResp); err != nil || errResp.Error.Code != "AGENT_TOKEN_NOT_ALLOWED" {
		t.Fatalf("agent token code = %q, want AGENT_TOKEN_NOT_ALLOWED (body=%s)", errResp.Error.Code, agentRec.Body.String())
	}

	// 参数越界 400
	badURLs := []string{
		"/api/v1/verification-codes?within_minutes=0",
		"/api/v1/verification-codes?within_minutes=10081",
		"/api/v1/verification-codes?limit=0",
		"/api/v1/verification-codes?limit=51",
		"/api/v1/verification-codes?limit=abc",
	}
	for _, u := range badURLs {
		req := authRequestWithCookies(http.MethodGet, u, f.cookies)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("GET %s status = %d, want 400", u, rec.Code)
		}
	}
}

func TestVerificationCodes_ClassifyFirstThenRuleFallback(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	now := time.Now().UTC()

	mails := []struct {
		id, category, subject, snippet string
	}{
		{"m_cat_otp", "otp", "账号验证", "您的验证码：482913，5分钟内有效"},
		{"m_cat_promo", "promo", "会员福利", "领取福利请输入验证码：482914，退订回 T"},
		{"m_cat_important", "important", "账号通知", "您的验证码：482915，请勿泄露"},
		{"m_rule_code", "", "Example 登录", "您的验证码：482916，5分钟内有效"},
		{"m_rule_alert", "", "异地登录提醒", "您的账号于 2026-11-14 12:40 在 192.0.2.10 登录。安全编号 482917，切勿透露验证码。"},
	}
	for i, m := range mails {
		if _, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
			ID: m.id, AccountID: f.account.ID, FolderID: f.inbox.ID, ThreadID: "t_" + m.id,
			RemoteUID: int64(200 + i), Subject: m.subject, FromName: "Example", FromAddress: "noreply@example.com",
			Snippet: m.snippet, ReceivedAt: now.Add(-time.Duration(10-i) * time.Minute).UnixMilli(),
		}); err != nil {
			t.Fatalf("insert %s: %v", m.id, err)
		}
		if m.category != "" {
			if err := f.repo.SetMessageAICategory(ctx, f.userID, m.id, m.category); err != nil {
				t.Fatalf("set ai category %s: %v", m.id, err)
			}
		}
	}

	h := handlers.NewVerificationCodeHandler(f.repo, f.auth)
	h.Now = func() time.Time { return now }
	mux := http.NewServeMux()
	h.RegisterProtected(mux)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, authRequestWithCookies(http.MethodGet, "/api/v1/verification-codes?within_minutes=60", f.cookies))
	if rec.Code != http.StatusOK {
		t.Fatalf("verification-code category status = %d, want 200", rec.Code)
	}
	var resp struct {
		Data struct {
			Codes []struct {
				MessageID string `json:"message_id"`
				Code      string `json:"code"`
				Source    string `json:"source"`
			} `json:"codes"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	got := map[string]string{}
	for _, c := range resp.Data.Codes {
		got[c.MessageID] = c.Source
	}
	want := map[string]string{
		"m_cat_otp":   "ai",
		"m_rule_code": "rule",
	}
	if len(got) != len(want) {
		t.Fatalf("got %d verification-code entries, want %d", len(got), len(want))
	}
	for id, source := range want {
		if got[id] != source {
			t.Fatalf("verification-code entry %s has unexpected source", id)
		}
	}
}

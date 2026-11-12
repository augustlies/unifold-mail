package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestAuditActorNameResolution(t *testing.T) {
	mail := newMailFixture(t)
	ctx := context.Background()

	tokActive, err := mail.repo.CreateAgentToken(ctx, mail.userID, repository.NewAgentToken{
		Name: "测试 key", PermissionLevel: "read"})
	if err != nil {
		t.Fatalf("CreateAgentToken active: %v", err)
	}
	tokRevoked, err := mail.repo.CreateAgentToken(ctx, mail.userID, repository.NewAgentToken{
		Name: "已吊销 key", PermissionLevel: "read"})
	if err != nil {
		t.Fatalf("CreateAgentToken revoked: %v", err)
	}
	if err := mail.repo.RevokeAgentToken(ctx, mail.userID, tokRevoked.Token.ID); err != nil {
		t.Fatalf("RevokeAgentToken: %v", err)
	}
	otherTok, err := mail.repo.CreateAgentToken(ctx, mail.otherID, repository.NewAgentToken{
		Name: "别人 key", PermissionLevel: "read"})
	if err != nil {
		t.Fatalf("CreateAgentToken other: %v", err)
	}

	records := []repository.NewAuditLog{
		{ActorType: repository.ActorUser, ActorID: mail.userID, Action: "auth.login"},
		{ActorType: repository.ActorAgentToken, ActorID: tokActive.Token.ID, Action: "list_messages"},
		{ActorType: repository.ActorAgentToken, ActorID: tokRevoked.Token.ID, Action: "read_message"},
		{ActorType: repository.ActorAgentToken, ActorID: otherTok.Token.ID, Action: "foreign_token"},
		{ActorType: repository.ActorSystem, ActorID: "system", Action: "janitor.run"},
	}
	for _, rec := range records {
		if _, err := mail.repo.InsertAuditLog(ctx, mail.userID, rec); err != nil {
			t.Fatalf("InsertAuditLog(%s): %v", rec.Action, err)
		}
	}

	rr := auditRequest(mail, "?limit=20", mail.cookies, "")
	if rr.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/audit-logs = %d: %s", rr.Code, rr.Body.String())
	}

	var env struct {
		Data struct {
			AuditLogs []struct {
				Action    string `json:"action"`
				ActorName string `json:"actor_name"`
			} `json:"audit_logs"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &env); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	got := make(map[string]string, len(env.Data.AuditLogs))
	for _, item := range env.Data.AuditLogs {
		got[item.Action] = item.ActorName
	}
	if got["auth.login"] != "alice" {
		t.Fatalf("user actor_name = %q, want alice", got["auth.login"])
	}
	if got["list_messages"] != "测试 key" {
		t.Fatalf("active token actor_name = %q, want 测试 key", got["list_messages"])
	}
	if got["read_message"] != "已吊销 key" {
		t.Fatalf("revoked token actor_name = %q, want 已吊销 key", got["read_message"])
	}
	if got["foreign_token"] != "" {
		t.Fatalf("foreign token actor_name = %q, want empty", got["foreign_token"])
	}
	if got["janitor.run"] != "" {
		t.Fatalf("system actor_name = %q, want empty", got["janitor.run"])
	}
}

func TestAuditActorNameActionFilter(t *testing.T) {
	mail := newMailFixture(t)
	ctx := context.Background()

	for _, action := range []string{"approval.approve", "approval.reject", "auth.login", "100%_literal"} {
		if _, err := mail.repo.InsertAuditLog(ctx, mail.userID, repository.NewAuditLog{
			ActorType: repository.ActorUser, ActorID: mail.userID, Action: action,
		}); err != nil {
			t.Fatalf("InsertAuditLog(%s): %v", action, err)
		}
	}

	rr := auditRequest(mail, "?action=APPROVAL&limit=1&offset=1", mail.cookies, "")
	if rr.Code != http.StatusOK {
		t.Fatalf("GET action=APPROVAL = %d: %s", rr.Code, rr.Body.String())
	}
	var env struct {
		Data struct {
			AuditLogs []struct {
				Action string `json:"action"`
			} `json:"audit_logs"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &env); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(env.Data.AuditLogs) != 1 || env.Data.AuditLogs[0].Action != "approval.approve" {
		t.Fatalf("paged approval filter = %+v, want [approval.approve]", env.Data.AuditLogs)
	}

	rrPct := auditRequest(mail, "?action=%25", mail.cookies, "")
	if rrPct.Code != http.StatusOK {
		t.Fatalf("GET action=%% = %d: %s", rrPct.Code, rrPct.Body.String())
	}
	if err := json.Unmarshal(rrPct.Body.Bytes(), &env); err != nil {
		t.Fatalf("unmarshal pct: %v", err)
	}
	if len(env.Data.AuditLogs) != 1 || env.Data.AuditLogs[0].Action != "100%_literal" {
		t.Fatalf("percent filter = %+v, want only [100%%_literal]", env.Data.AuditLogs)
	}
}

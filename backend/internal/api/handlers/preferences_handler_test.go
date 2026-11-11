package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const preferencesPath = "/api/v1/preferences"

// preferencesLocale decodes {data: {locale}} and asserts the status.
func preferencesLocale(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) string {
	t.Helper()
	if rec.Code != wantStatus {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, wantStatus, rec.Body.String())
	}
	var env struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode: %v (%s)", err, rec.Body.String())
	}
	if len(env.Data) != 1 {
		t.Fatalf("data = %v, want only locale", env.Data)
	}
	locale, _ := env.Data["locale"].(string)
	return locale
}

func TestPreferencesDefaultIsSystem(t *testing.T) {
	host := newBackupHost(t, 0x51)
	admin := host.login("admin", adminPassword)
	if got := preferencesLocale(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK); got != "system" {
		t.Fatalf("default locale = %q, want system", got)
	}
}

func TestPreferencesUpdateThenReadBack(t *testing.T) {
	host := newBackupHost(t, 0x52)
	admin := host.login("admin", adminPassword)
	for _, locale := range []string{"en-US", "zh-CN", "system", "en-US"} {
		rec := host.send(http.MethodPatch, preferencesPath, map[string]string{"locale": locale}, admin, "")
		if got := preferencesLocale(t, rec, http.StatusOK); got != locale {
			t.Fatalf("PATCH returned %q, want %q", got, locale)
		}
		if got := preferencesLocale(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK); got != locale {
			t.Fatalf("GET after PATCH = %q, want %q", got, locale)
		}
	}
	user, err := host.repo.GetUserByID(context.Background(), host.userID)
	if err != nil || user.Locale != "en-US" {
		t.Fatalf("stored locale = %v, %v", user, err)
	}
}

func TestPreferencesRejectsInvalidLocale(t *testing.T) {
	host := newBackupHost(t, 0x53)
	admin := host.login("admin", adminPassword)
	for _, body := range []any{
		map[string]string{"locale": "fr-FR"},
		map[string]string{"locale": "zh"},
		map[string]string{"locale": ""},
		map[string]any{"locale": 1},
		map[string]string{},
	} {
		rec := host.send(http.MethodPatch, preferencesPath, body, admin, "")
		code := backupErrorCode(t, rec, http.StatusBadRequest)
		if code != "ERR_INVALID_LOCALE" && code != "INVALID_REQUEST" {
			t.Fatalf("body %v code = %s", body, code)
		}
		if _, isNum := body.(map[string]any); !isNum && code != "ERR_INVALID_LOCALE" {
			t.Fatalf("body %v code = %s, want ERR_INVALID_LOCALE", body, code)
		}
	}
	if rec := host.send(http.MethodPatch, preferencesPath, []byte("{not json"), admin, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("broken JSON = %d, want 400", rec.Code)
	}
	if got := preferencesLocale(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK); got != "system" {
		t.Fatalf("locale after rejected updates = %q, want system", got)
	}
}

func TestPreferencesAreIsolatedPerUser(t *testing.T) {
	host := newBackupHost(t, 0x54)
	admin := host.login("admin", adminPassword)
	member := host.login("member", backupMemberPass)
	preferencesLocale(t, host.send(http.MethodPatch, preferencesPath, map[string]string{"locale": "en-US"}, admin, ""), http.StatusOK)
	preferencesLocale(t, host.send(http.MethodPatch, preferencesPath, map[string]string{"locale": "zh-CN"}, member, ""), http.StatusOK)
	if got := preferencesLocale(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK); got != "en-US" {
		t.Fatalf("admin locale = %q, want en-US", got)
	}
	if got := preferencesLocale(t, host.send(http.MethodGet, preferencesPath, nil, member, ""), http.StatusOK); got != "zh-CN" {
		t.Fatalf("member locale = %q, want zh-CN (non-admin allowed)", got)
	}
}

func TestPreferencesRejectAgentTokenAndAnonymous(t *testing.T) {
	host := newBackupHost(t, 0x55)
	accounts := host.seedAccounts()
	token, err := host.repo.CreateAgentToken(context.Background(), host.userID, repository.NewAgentToken{
		Name: "agent", PermissionLevel: "send", AllowedAccountIDs: []string{accounts[0].ID},
		RequireSendApproval: true, DailySendLimit: 20,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	for _, method := range []string{http.MethodGet, http.MethodPatch} {
		body := map[string]string{"locale": "en-US"}
		if rec := host.send(method, preferencesPath, body, nil, token.Plaintext); rec.Code != http.StatusUnauthorized {
			t.Fatalf("gy_pat_ %s = %d, want 401", method, rec.Code)
		}
		if rec := host.send(method, preferencesPath, body, nil, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("anonymous %s = %d, want 401", method, rec.Code)
		}
	}
	user, err := host.repo.GetUserByID(context.Background(), host.userID)
	if err != nil || user.Locale != "system" {
		t.Fatalf("locale after rejected callers = %v, %v", user, err)
	}
}

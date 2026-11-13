package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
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

type sidebarOrderPayload struct {
	Aggregate []string `json:"aggregate"`
	Accounts  []string `json:"accounts"`
}

func decodePreferences(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) (string, sidebarOrderPayload) {
	t.Helper()
	if rec.Code != wantStatus {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, wantStatus, rec.Body.String())
	}
	var env struct {
		Data struct {
			Locale       string              `json:"locale"`
			SidebarOrder sidebarOrderPayload `json:"sidebar_order"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode: %v (%s)", err, rec.Body.String())
	}
	return env.Data.Locale, env.Data.SidebarOrder
}

func TestPreferencesSidebarOrderRoundTrip(t *testing.T) {
	host := newBackupHost(t, 0x56)
	admin := host.login("admin", adminPassword)

	loc, order := decodePreferences(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK)
	if loc != "system" || len(order.Aggregate) != 0 || len(order.Accounts) != 0 {
		t.Fatalf("initial = (%q, %+v)", loc, order)
	}

	want := sidebarOrderPayload{
		Aggregate: []string{"codes", "inbox", "starred"},
		Accounts:  []string{"acc-2", "acc-1"},
	}
	loc, order = decodePreferences(t, host.send(http.MethodPatch, preferencesPath, map[string]any{
		"sidebar_order": want,
	}, admin, ""), http.StatusOK)
	if loc != "system" || !reflect.DeepEqual(order, want) {
		t.Fatalf("after PATCH order = (%q, %+v), want (%q, %+v)", loc, order, "system", want)
	}

	// Updating only locale preserves sidebar_order.
	loc, order = decodePreferences(t, host.send(http.MethodPatch, preferencesPath, map[string]any{
		"locale": "zh-CN",
	}, admin, ""), http.StatusOK)
	if loc != "zh-CN" || !reflect.DeepEqual(order, want) {
		t.Fatalf("after PATCH locale = (%q, %+v), want (%q, %+v)", loc, order, "zh-CN", want)
	}

	loc, order = decodePreferences(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK)
	if loc != "zh-CN" || !reflect.DeepEqual(order, want) {
		t.Fatalf("GET = (%q, %+v), want (%q, %+v)", loc, order, "zh-CN", want)
	}
}

func TestPreferencesSidebarOrderValidation(t *testing.T) {
	host := newBackupHost(t, 0x57)
	admin := host.login("admin", adminPassword)

	tooManyAcc := make([]string, 101)
	for i := range tooManyAcc {
		tooManyAcc[i] = strings.Repeat("a", 2) + string(rune('0'+i%10)) + string(rune('a'+i/10))
	}

	invalid := []sidebarOrderPayload{
		{Aggregate: []string{"unknown"}, Accounts: []string{}},
		{Aggregate: []string{"inbox", "inbox"}, Accounts: []string{}},
		{Aggregate: []string{}, Accounts: []string{""}},
		{Aggregate: []string{}, Accounts: []string{strings.Repeat("x", 65)}},
		{Aggregate: []string{}, Accounts: []string{"acc-1", "acc-1"}},
		{Aggregate: []string{}, Accounts: tooManyAcc},
	}
	for i, order := range invalid {
		rec := host.send(http.MethodPatch, preferencesPath, map[string]any{"sidebar_order": order}, admin, "")
		if code := backupErrorCode(t, rec, http.StatusBadRequest); code != "ERR_INVALID_PREFERENCES" {
			t.Fatalf("case %d: code = %s, want ERR_INVALID_PREFERENCES", i, code)
		}
	}
}

func TestPreferencesSidebarOrderIsolatedAndAuth(t *testing.T) {
	host := newBackupHost(t, 0x58)
	admin := host.login("admin", adminPassword)
	member := host.login("member", backupMemberPass)

	wantAdmin := sidebarOrderPayload{Aggregate: []string{"inbox", "codes"}, Accounts: []string{"a1"}}
	wantMember := sidebarOrderPayload{Aggregate: []string{"trash"}, Accounts: []string{"m1"}}
	decodePreferences(t, host.send(http.MethodPatch, preferencesPath, map[string]any{"sidebar_order": wantAdmin}, admin, ""), http.StatusOK)
	decodePreferences(t, host.send(http.MethodPatch, preferencesPath, map[string]any{"sidebar_order": wantMember}, member, ""), http.StatusOK)

	_, gotAdmin := decodePreferences(t, host.send(http.MethodGet, preferencesPath, nil, admin, ""), http.StatusOK)
	_, gotMember := decodePreferences(t, host.send(http.MethodGet, preferencesPath, nil, member, ""), http.StatusOK)
	if !reflect.DeepEqual(gotAdmin, wantAdmin) || !reflect.DeepEqual(gotMember, wantMember) {
		t.Fatalf("isolated = (%+v, %+v)", gotAdmin, gotMember)
	}

	accounts := host.seedAccounts()
	token, err := host.repo.CreateAgentToken(context.Background(), host.userID, repository.NewAgentToken{
		Name: "agent", PermissionLevel: "send", AllowedAccountIDs: []string{accounts[0].ID},
		RequireSendApproval: true, DailySendLimit: 20,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	rec := host.send(http.MethodPatch, preferencesPath, map[string]any{"sidebar_order": wantAdmin}, nil, token.Plaintext)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("agent PATCH = %d, want 401", rec.Code)
	}
}

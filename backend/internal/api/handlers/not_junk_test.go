package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestNotJunk(t *testing.T) {
	for _, scenario := range []struct {
		name, role, rule, errorCode string
		inbox                       bool
		status                      int
	}{
		{"remove junk rule", "junk", "junk", "", true, http.StatusOK},
		{"preserve category rule", "junk", "billing", "", true, http.StatusOK},
		{"no rule", "junk", "", "", true, http.StatusOK},
		{"missing inbox", "junk", "junk", "NO_INBOX_FOLDER", false, http.StatusConflict},
		{"wrong folder", "inbox", "junk", "INVALID_REQUEST", true, http.StatusBadRequest},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			fixture := newSenderRuleFixture(t)
			ctx := context.Background()
			folders := []repository.NewFolder{{RemoteName: "Junk", Role: "junk", SyncEnabled: true}}
			if scenario.inbox {
				folders = append(folders, repository.NewFolder{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true})
			}
			if _, err := fixture.repo.UpsertFolders(ctx, fixture.userID, fixture.accountID, folders); err != nil {
				t.Fatal(err)
			}
			folder, err := fixture.repo.FolderByRole(ctx, fixture.userID, fixture.accountID, scenario.role)
			if err != nil {
				t.Fatal(err)
			}
			const sender = "Junk-Sender@Example.test"
			msg, err := fixture.repo.InsertMessage(ctx, fixture.userID, repository.MessageHeader{
				AccountID: fixture.accountID, FolderID: folder.ID, RemoteUID: 101, ThreadID: "thr-junk",
				Subject: "Private subject", FromAddress: sender, ReceivedAt: 1000, AICategory: "other",
			})
			if err != nil {
				t.Fatal(err)
			}
			if scenario.rule != "" {
				if _, err := fixture.repo.UpsertSenderRule(ctx, fixture.userID, strings.ToLower(sender), scenario.rule); err != nil {
					t.Fatal(err)
				}
			}
			handler := NewActionHandler(fixture.repo, fixture.auth, nil, nil)
			wakes := 0
			handler.Wake = func(userID, accountID string) {
				if userID != fixture.userID || accountID != fixture.accountID {
					t.Fatal("unexpected sync wake scope")
				}
				wakes++
			}
			mux := http.NewServeMux()
			handler.RegisterProtected(mux)
			path := "/api/v1/messages/" + msg.ID + "/not-junk"
			if rec := fixture.doAuthReq(t, mux, http.MethodPost, path, "", false); rec.Code != http.StatusForbidden {
				t.Fatalf("missing CSRF: got %d, want 403", rec.Code)
			}
			req := httptest.NewRequest(http.MethodPost, path, nil)
			req.Header.Set("Authorization", "Bearer gy_pat_fake")
			unauthorized := httptest.NewRecorder()
			mux.ServeHTTP(unauthorized, req)
			if unauthorized.Code != http.StatusUnauthorized {
				t.Fatalf("agent auth: got %d, want 401", unauthorized.Code)
			}
			rec := fixture.doAuthReq(t, mux, http.MethodPost, path, "", true)
			if rec.Code != scenario.status || !strings.Contains(rec.Body.String(), scenario.errorCode) {
				t.Fatalf("status=%d body=%s, want %d %s", rec.Code, rec.Body.String(), scenario.status, scenario.errorCode)
			}
			actions, err := fixture.repo.ListSyncActions(ctx, fixture.userID, fixture.accountID, 10)
			if err != nil {
				t.Fatal(err)
			}
			wantFolder, wantRule := folder.ID, scenario.rule
			if scenario.status == http.StatusOK {
				removed := scenario.rule == "junk"
				if removed {
					wantRule = ""
				}
				var envelope struct{ Data notJunkResult }
				if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil || envelope.Data != (notJunkResult{msg.ID, true, removed}) {
					t.Fatalf("unexpected result: %s (%v)", rec.Body.String(), err)
				}
				inbox, err := fixture.repo.FolderByRole(ctx, fixture.userID, fixture.accountID, "inbox")
				if err != nil {
					t.Fatal(err)
				}
				wantFolder = inbox.ID
				if wakes != 1 || len(actions) != 1 || actions[0].ActionType != "MOVE" || actions[0].MessageID != msg.ID || actions[0].RemoteFolder != "Junk" || actions[0].TargetRemoteFolder != "INBOX" {
					t.Fatalf("wakes=%d, expected one MOVE from Junk to INBOX, got %+v", wakes, actions)
				}
			} else if wakes != 0 || len(actions) != 0 {
				t.Fatalf("rejected action had side effects: wakes=%d actions=%+v", wakes, actions)
			}
			stored, err := fixture.repo.GetMessage(ctx, fixture.userID, msg.ID)
			if err != nil || stored.FolderID != wantFolder || stored.AICategory != "other" {
				t.Fatalf("unexpected saved message: %+v (%v)", stored, err)
			}
			rule, err := fixture.repo.MatchSenderRule(ctx, fixture.userID, sender)
			if err != nil || (wantRule == "" && rule != nil) || (wantRule != "" && (rule == nil || rule.Target != wantRule)) {
				t.Fatalf("rule=%+v (%v), want %q", rule, err, wantRule)
			}
		})
	}
}

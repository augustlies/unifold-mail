package api_test

import (
	"bytes"
	"context"
	"database/sql"
	"io"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func seedAutostartAccount(t *testing.T, base *m2Env, kek []byte, email string, box m3Mailbox, syncEnabled bool) string {
	t.Helper()
	encCred, encDEK, _, err := crypto.SealCredential(kek, 1, []byte(box.Password()))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	imapHost, imapPort := splitAddr(t, box.Server.IMAPAddr())
	smtpHost, smtpPort := splitAddr(t, box.Server.SMTPAddr())
	acc, err := base.repo.CreateAccount(context.Background(), base.userID, repository.NewAccount{
		EmailAddress:        email,
		DisplayName:         email,
		AuthType:            "password",
		IMAPHost:            imapHost,
		IMAPPort:            imapPort,
		IMAPSecurity:        "none",
		IMAPUsername:        email,
		SMTPHost:            smtpHost,
		SMTPPort:            smtpPort,
		SMTPSecurity:        "none",
		SMTPUsername:        email,
		EncryptedCredential: encCred,
		EncryptedDEK:        encDEK,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	if !syncEnabled {
		if _, err := base.sqlDB.Exec(`UPDATE email_accounts SET sync_enabled = 0 WHERE id = ?`, acc.ID); err != nil {
			t.Fatalf("disable sync_enabled: %v", err)
		}
	}
	return acc.ID
}

type autostartHealthDB struct{ *sql.DB }

func (d autostartHealthDB) Ping(ctx context.Context) error { return d.DB.PingContext(ctx) }
func (autostartHealthDB) JournalMode(context.Context) (string, error) { return "wal", nil }

func TestRuntimeAutoStartWatchesEnabledAndSkipsDisabled(t *testing.T) {
	base := newM2Env(t)
	kek := bytes.Repeat([]byte{0x42}, crypto.KeySize)
	signKey := bytes.Repeat([]byte{0x24}, 32)

	enabledBox := m3StartMailbox(t, "auto-on@example.com", "custom", fakemail.Config{})
	enabledBox.Server.AddMailbox("INBOX", nil, 1)
	enabledBox.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <pre@example.com>\r\nSubject: Pre-existing\r\n\r\n"),
		Subject: "Pre-existing", From: "Bob <bob@example.com>", To: "auto-on@example.com",
	})
	seedAutostartAccount(t, base, kek, "auto-on@example.com", enabledBox, true)

	disabledBox := m3StartMailbox(t, "auto-off@example.com", "custom", fakemail.Config{})
	disabledBox.Server.AddMailbox("INBOX", nil, 1)
	seedAutostartAccount(t, base, kek, "auto-off@example.com", disabledBox, false)

	subCtx, subCancel := context.WithCancel(context.Background())
	defer subCancel()
	hub := events.NewHub()
	sub := hub.Subscribe(subCtx, base.userID)

	handler, err := api.New(api.Options{
		Repo:       base.repo,
		KEK:        kek,
		SigningKey: signKey,
		Database:   autostartHealthDB{base.sqlDB},
		Events:     hub,
		AutoSync:   true,
	})
	if err != nil {
		t.Fatalf("api.New(AutoSync:true): %v", err)
	}
	closeAuto := func() {
		if closer, ok := handler.(io.Closer); ok {
			_ = closer.Close()
		}
	}
	t.Cleanup(closeAuto)

	// 1. Enabled account enters IDLE and backfills pre-existing mail without any sync call.
	if !enabledBox.Server.WaitIMAPIdle(1, 10*time.Second) {
		t.Fatal("enabled account did not enter IDLE on startup")
	}
	m3WaitFor(t, "pre-existing message synced", 10*time.Second, func() bool {
		msgs, err := base.repo.ListMessages(context.Background(), base.userID, repository.MessageFilter{Limit: 10})
		return err == nil && len(msgs.Messages) >= 1
	})

	// 2. New mail delivered after startup triggers message.new via SSE and lands in DB.
	enabledBox.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <live@example.com>\r\nSubject: Live\r\n\r\n"),
		Subject: "Live", From: "Bob <bob@example.com>", To: "auto-on@example.com",
	})
	if n := enabledBox.Server.NotifyIMAP(); n < 1 {
		t.Fatalf("NotifyIMAP reached %d connections, want >= 1", n)
	}
	deadline := time.After(10 * time.Second)
	gotNew := false
	for !gotNew {
		select {
		case frame := <-sub.Frames:
			if bytes.Contains(frame, []byte(events.TypeMessageNew)) {
				gotNew = true
			}
		case <-deadline:
			t.Fatal("timed out waiting for message.new event")
		}
	}
	m3WaitFor(t, "live message synced", 10*time.Second, func() bool {
		msgs, err := base.repo.ListMessages(context.Background(), base.userID, repository.MessageFilter{Limit: 10})
		return err == nil && len(msgs.Messages) >= 2
	})

	// 3. Disabled account never opens any IMAP connection.
	if stats := disabledBox.Server.IMAPStats(); stats.Open != 0 || stats.Total != 0 {
		t.Fatalf("disabled account opened connections: %+v", stats)
	}

	// 4. Close() closes all open IMAP connections.
	closeAuto()
	m3WaitFor(t, "all IMAP connections closed after Close()", 5*time.Second, func() bool {
		return enabledBox.Server.IMAPStats().Open == 0
	})
}

func TestRuntimeAccountReadyOnCreateAndPatch(t *testing.T) {
	base := newM2Env(t)
	kek := bytes.Repeat([]byte{0x42}, crypto.KeySize)
	signKey := bytes.Repeat([]byte{0x24}, 32)
	handler, err := api.New(api.Options{
		Repo:       base.repo,
		KEK:        kek,
		SigningKey: signKey,
		Database:   autostartHealthDB{base.sqlDB},
		AutoSync:   true,
	})
	if err != nil {
		t.Fatalf("api.New(AutoSync:true): %v", err)
	}
	t.Cleanup(func() {
		if closer, ok := handler.(io.Closer); ok {
			_ = closer.Close()
		}
	})

	env := &e2eEnv{t: t, handler: handler, repo: base.repo, cookies: map[string]string{}}
	loginRec := env.call("POST", "/api/v1/auth/login", map[string]any{"username": "admin", "password": "correct-horse-battery-staple"}, nil)
	if loginRec.Code != 200 {
		t.Fatalf("login status = %d: %s", loginRec.Code, loginRec.Body.String())
	}
	env.cookies = map[string]string{}
	for _, c := range loginRec.Result().Cookies() {
		env.cookies[c.Name] = c.Value
	}

	box := m3StartMailbox(t, "ready@example.com", "custom", fakemail.Config{})
	box.Server.AddMailbox("INBOX", nil, 1)
	box.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <ready-1@example.com>\r\nSubject: Ready\r\n\r\n"),
		Subject: "Ready", From: "Bob <bob@example.com>", To: "ready@example.com",
	})
	imapHost, imapPort := splitAddr(t, box.Server.IMAPAddr())
	smtpHost, smtpPort := splitAddr(t, box.Server.SMTPAddr())

	// 1. POST /api/v1/accounts starts IDLE and syncs pre-existing mail without calling /sync.
	created := env.data(env.call("POST", "/api/v1/accounts", map[string]any{
		"email_address": "ready@example.com",
		"provider_code": "custom",
		"credential":    box.Password(),
		"imap":          map[string]any{"host": imapHost, "port": imapPort, "security": "none", "username": "ready@example.com"},
		"smtp":          map[string]any{"host": smtpHost, "port": smtpPort, "security": "none", "username": "ready@example.com"},
	}, nil), 201)
	accountID := created["account"].(map[string]any)["id"].(string)

	if !box.Server.WaitIMAPIdle(1, 10*time.Second) {
		t.Fatal("newly created account did not enter IDLE within 10s")
	}
	m3WaitFor(t, "newly created account synced", 10*time.Second, func() bool {
		msgs, err := base.repo.ListMessages(context.Background(), base.userID, repository.MessageFilter{Limit: 10})
		return err == nil && len(msgs.Messages) >= 1
	})

	// 2. PATCH display_name only does not open new IMAP connections.
	beforeDisplayStats := box.Server.IMAPStats()
	env.data(env.call("PATCH", "/api/v1/accounts/"+accountID, map[string]any{
		"display_name": "Renamed",
	}, nil), 200)
	time.Sleep(150 * time.Millisecond)
	afterDisplayStats := box.Server.IMAPStats()
	if afterDisplayStats.Total != beforeDisplayStats.Total {
		t.Fatalf("display_name PATCH changed total connections: before=%+v after=%+v", beforeDisplayStats, afterDisplayStats)
	}

	// 3. PATCH credential closes old connection and enters IDLE with new credential within 10s.
	env.data(env.call("PATCH", "/api/v1/accounts/"+accountID, map[string]any{
		"credential": box.Password(),
	}, nil), 200)
	if !box.Server.WaitIMAPIdle(2, 10*time.Second) {
		t.Fatal("account did not re-enter IDLE after credential PATCH within 10s")
	}

	// 4. PATCH sync_enabled=false closes connections and does not reconnect.
	env.data(env.call("PATCH", "/api/v1/accounts/"+accountID, map[string]any{
		"sync_enabled": false,
	}, nil), 200)
	m3WaitFor(t, "connections closed after sync_enabled=false", 5*time.Second, func() bool {
		return box.Server.IMAPStats().Open == 0
	})
	closedTotal := box.Server.IMAPStats().Total
	time.Sleep(200 * time.Millisecond)
	if box.Server.IMAPStats().Open != 0 || box.Server.IMAPStats().Total != closedTotal {
		t.Fatalf("sync_enabled=false reconnected: %+v", box.Server.IMAPStats())
	}
}

package smtpengine

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/mailoauth"
)

const (
	testOAuthToken = "ya29.fake-access-token"
	testOAuthID    = "acc-oauth"
)

// fakeTokenSource hands out one fixed access token and records the calls.
type fakeTokenSource struct {
	mu      sync.Mutex
	token   string
	err     error
	calls   int
	userIDs []string
	accIDs  []string
}

func (f *fakeTokenSource) AccessToken(_ context.Context, userID, accountID string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.userIDs = append(f.userIDs, userID)
	f.accIDs = append(f.accIDs, accountID)
	if f.err != nil {
		return "", f.err
	}
	return f.token, nil
}

func (f *fakeTokenSource) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

// newOAuthAccount builds an OAuth2 mailbox whose sealed credential is a token
// JSON, exactly like the one the OAuth2 callback stores.
func newOAuthAccount(t *testing.T, kek []byte, id, email string) *repository.Account {
	t.Helper()
	raw, err := (&mailoauth.Token{
		Provider: mailoauth.ProviderGoogle, AccessToken: testOAuthToken,
		RefreshToken: "1//refresh", TokenType: "Bearer", Expiry: time.Now().Add(time.Hour),
	}).Marshal()
	if err != nil {
		t.Fatalf("marshal token: %v", err)
	}
	cred, dek, _, err := crypto.SealCredential(kek, 1, raw)
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	return &repository.Account{
		ID: id, UserID: testUserID, EmailAddress: email, DisplayName: "Alice",
		ProviderCode: "google", AuthType: authTypeOAuth2,
		SMTPHost: "smtp.gmail.com", SMTPPort: 465, SMTPSecurity: "tls", SMTPUsername: email,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	}
}

// captureSend records the credential handed to the SMTP dialer.
type captureSend struct {
	mu         sync.Mutex
	calls      int
	credential string
	accountID  string
}

func (c *captureSend) send(_ context.Context, account *repository.Account, credential string, _ *mail.Msg) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls++
	c.credential = credential
	c.accountID = account.ID
	return nil
}

func (c *captureSend) snapshot() (int, string, string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.calls, c.credential, c.accountID
}

func oauthSendRequest(accountID string) SendRequest {
	return SendRequest{
		AccountID: accountID, To: []string{"bob@example.org"},
		Subject: "季度报告", BodyText: "见附件。",
	}
}

func TestSMTPXOAuth2SendsWithFreshToken(t *testing.T) {
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	account := newOAuthAccount(t, kek, testOAuthID, "alice@gmail.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{testOAuthID: account}}, nil, kek)
	source := &fakeTokenSource{token: testOAuthToken}
	sender.OAuth = source
	capture := &captureSend{}
	sender.SendFunc = capture.send

	if _, err := sender.SendEmail(context.Background(), testUserID, oauthSendRequest(testOAuthID)); err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	calls, credential, accountID := capture.snapshot()
	if calls != 1 {
		t.Fatalf("send calls = %d, want 1", calls)
	}
	if credential != testOAuthToken {
		t.Fatal("credential is not the token from the token source")
	}
	if accountID != testOAuthID {
		t.Fatalf("account id = %q, want %q", accountID, testOAuthID)
	}
	if source.callCount() != 1 {
		t.Fatalf("token source calls = %d, want 1", source.callCount())
	}
	if source.userIDs[0] != testUserID || source.accIDs[0] != testOAuthID {
		t.Fatalf("token source asked for user %q account %q", source.userIDs[0], source.accIDs[0])
	}
}

func TestSMTPXOAuth2PasswordAccountKeepsSealedCredential(t *testing.T) {
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)
	source := &fakeTokenSource{token: testOAuthToken}
	sender.OAuth = source
	capture := &captureSend{}
	sender.SendFunc = capture.send

	if _, err := sender.SendEmail(context.Background(), testUserID, oauthSendRequest("acc-1")); err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	_, credential, _ := capture.snapshot()
	if credential != testPassword {
		t.Fatal("credential is not the sealed app password")
	}
	if source.callCount() != 0 {
		t.Fatalf("token source calls = %d, want 0 for a password account", source.callCount())
	}
}

// authOverPipe dials a scripted SMTP server that advertises both PLAIN and
// XOAUTH2, applies authOptions and returns the mechanism and the decoded
// initial response the client actually sent. go-mail keeps the chosen AUTH
// type unexported, so the wire is the only place to observe it.
func authOverPipe(t *testing.T, account *repository.Account, credential string) (string, string) {
	t.Helper()
	clientConn, serverConn := net.Pipe()
	authLine := make(chan string, 1)
	go func() {
		defer serverConn.Close()
		r := bufio.NewReader(serverConn)
		write := func(s string) { _, _ = serverConn.Write([]byte(s)) }
		write("220 localhost ESMTP\r\n")
		for {
			line, err := r.ReadString('\n')
			if err != nil {
				return
			}
			switch verb := strings.ToUpper(strings.Fields(line + " x")[0]); verb {
			case "EHLO":
				write("250-localhost\r\n250 AUTH PLAIN XOAUTH2\r\n")
			case "AUTH":
				authLine <- strings.TrimSpace(line)
				write("235 2.7.0 accepted\r\n")
			case "QUIT":
				write("221 bye\r\n")
				return
			default: // NOOP liveness checks
				write("250 ok\r\n")
			}
		}
	}()
	opts := []mail.Option{
		mail.WithPort(587), mail.WithTLSPolicy(mail.NoTLS), mail.WithUsername("alice@gmail.com"),
		mail.WithDialContextFunc(func(context.Context, string, string) (net.Conn, error) { return clientConn, nil }),
	}
	client, err := mail.NewClient("localhost", append(opts, authOptions(account, credential)...)...)
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if err := client.DialWithContext(context.Background()); err != nil {
		t.Fatalf("dial and authenticate: %v", err)
	}
	_ = client.Close()
	var line string
	select {
	case line = <-authLine:
	case <-time.After(5 * time.Second):
		t.Fatal("client never sent AUTH")
	}
	fields := strings.Fields(line)
	if len(fields) != 3 || !strings.EqualFold(fields[0], "AUTH") {
		t.Fatalf("unexpected AUTH command shape (%d fields)", len(fields))
	}
	payload, err := base64.StdEncoding.DecodeString(fields[2])
	if err != nil {
		t.Fatalf("decode AUTH initial response: %v", err)
	}
	return fields[1], string(payload)
}

func TestSMTPXOAuth2AuthOptions(t *testing.T) {
	mech, payload := authOverPipe(t, &repository.Account{AuthType: authTypeOAuth2}, testOAuthToken)
	if mech != string(mail.SMTPAuthXOAUTH2) {
		t.Fatalf("oauth2 account mechanism = %q, want %q", mech, mail.SMTPAuthXOAUTH2)
	}
	if payload != "user=alice@gmail.com\x01auth=Bearer "+testOAuthToken+"\x01\x01" {
		t.Fatal("XOAUTH2 initial response does not carry the access token as bearer")
	}

	for _, authType := range []string{"password", ""} {
		mech, payload := authOverPipe(t, &repository.Account{AuthType: authType}, testPassword)
		if mech != string(mail.SMTPAuthPlain) {
			t.Fatalf("auth_type %q mechanism = %q, want %q", authType, mech, mail.SMTPAuthPlain)
		}
		if payload != "\x00alice@gmail.com\x00"+testPassword {
			t.Fatalf("auth_type %q PLAIN response does not carry the app password", authType)
		}
	}
}

func TestSMTPXOAuth2InvalidGrantFailsWithoutSending(t *testing.T) {
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	account := newOAuthAccount(t, kek, testOAuthID, "alice@gmail.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{testOAuthID: account}}, nil, kek)
	sender.OAuth = &fakeTokenSource{err: errors.Join(errors.New("mailoauth: refresh"), mailoauth.ErrInvalidGrant)}
	capture := &captureSend{}
	sender.SendFunc = capture.send

	_, err := sender.SendEmail(context.Background(), testUserID, oauthSendRequest(testOAuthID))
	if err == nil {
		t.Fatal("SendEmail succeeded for an invalid_grant token source")
	}
	if !errors.Is(err, mailoauth.ErrInvalidGrant) {
		t.Fatalf("error does not wrap ErrInvalidGrant: %v", err)
	}
	if strings.Contains(err.Error(), testOAuthToken) {
		t.Fatal("error message leaks the access token")
	}
	if calls, _, _ := capture.snapshot(); calls != 0 {
		t.Fatalf("send calls = %d, want 0 when the token cannot be refreshed", calls)
	}
}

func TestSMTPXOAuth2MissingTokenSourceFails(t *testing.T) {
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	account := newOAuthAccount(t, kek, testOAuthID, "alice@gmail.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{testOAuthID: account}}, nil, kek)
	capture := &captureSend{}
	sender.SendFunc = capture.send

	_, err := sender.SendEmail(context.Background(), testUserID, oauthSendRequest(testOAuthID))
	if !errors.Is(err, ErrOAuth2NotConfigured) {
		t.Fatalf("error = %v, want ErrOAuth2NotConfigured", err)
	}
	if calls, _, _ := capture.snapshot(); calls != 0 {
		t.Fatalf("send calls = %d, want 0 without a token source", calls)
	}
}

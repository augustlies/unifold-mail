package imapengine

import (
	"bufio"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/mailoauth"
)

// scriptedIMAP is a minimal IMAP server: it greets with caps, answers
// AUTHENTICATE according to accept and records every SASL payload.
type scriptedIMAP struct {
	t      *testing.T
	ln     net.Listener
	caps   string
	accept func(mech string, payload []byte) bool

	mu       sync.Mutex
	payloads []string
	replies  []string // client responses to the error challenge
}

func newScriptedIMAP(t *testing.T, caps string, accept func(string, []byte) bool) *scriptedIMAP {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	s := &scriptedIMAP{t: t, ln: ln, caps: caps, accept: accept}
	t.Cleanup(func() { _ = ln.Close() })
	go s.serve()
	return s
}

func (s *scriptedIMAP) serve() {
	for {
		conn, err := s.ln.Accept()
		if err != nil {
			return
		}
		go s.handle(conn)
	}
}

func (s *scriptedIMAP) handle(conn net.Conn) {
	defer conn.Close()
	r := bufio.NewReader(conn)
	write := func(line string) { _, _ = fmt.Fprintf(conn, "%s\r\n", line) }
	write("* OK [CAPABILITY " + s.caps + "] scripted ready")
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		fields := strings.Fields(strings.TrimRight(line, "\r\n"))
		if len(fields) < 2 {
			continue
		}
		tag, cmd := fields[0], strings.ToUpper(fields[1])
		switch cmd {
		case "CAPABILITY":
			write("* CAPABILITY " + s.caps)
			write(tag + " OK done")
		case "AUTHENTICATE":
			s.authenticate(r, write, tag, fields[2:])
		case "LOGOUT":
			write("* BYE bye")
			write(tag + " OK done")
			return
		default:
			write(tag + " OK done")
		}
	}
}

func (s *scriptedIMAP) authenticate(r *bufio.Reader, write func(string), tag string, args []string) {
	if len(args) == 0 {
		write(tag + " BAD missing mechanism")
		return
	}
	mech, encoded := strings.ToUpper(args[0]), ""
	if len(args) > 1 {
		encoded = args[1]
	} else {
		write("+ ")
		line, _ := r.ReadString('\n')
		encoded = strings.TrimRight(line, "\r\n")
	}
	payload, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		write(tag + " BAD invalid base64")
		return
	}
	s.mu.Lock()
	s.payloads = append(s.payloads, mech+" "+string(payload))
	s.mu.Unlock()
	if s.accept(mech, payload) {
		write(tag + " OK [CAPABILITY IMAP4rev1] authenticated")
		return
	}
	challenge := base64.StdEncoding.EncodeToString([]byte(`{"status":"401","schemes":"bearer"}`))
	write("+ " + challenge)
	line, _ := r.ReadString('\n')
	s.mu.Lock()
	s.replies = append(s.replies, strings.TrimRight(line, "\r\n"))
	s.mu.Unlock()
	write(tag + " NO [AUTHENTICATIONFAILED] Invalid credentials")
}

func (s *scriptedIMAP) recorded() ([]string, []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.payloads...), append([]string(nil), s.replies...)
}

func (s *scriptedIMAP) config(token func(context.Context) (string, error)) AccountConnConfig {
	addr := s.ln.Addr().(*net.TCPAddr)
	return AccountConnConfig{
		UserID: "u1", AccountID: "a1", EmailAddress: "alice@gmail.com",
		IMAPHost: "127.0.0.1", IMAPPort: addr.Port, IMAPSecurity: "none",
		Credential: "must-not-be-used", AccessToken: token,
	}
}

func staticToken(tok string) func(context.Context) (string, error) {
	return func(context.Context) (string, error) { return tok, nil }
}

func xoauth2Payload(user, tok string) string {
	return "user=" + user + "\x01auth=Bearer " + tok + "\x01\x01"
}

func dialScripted(t *testing.T, cfg AccountConnConfig) (*imapclient.Client, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return dialAccount(ctx, cfg, nil)
}

func TestXOAuth2InitialResponseBytes(t *testing.T) {
	c := newXOAuth2Client("alice@gmail.com", "ya29.secret")
	mech, ir, err := c.Start()
	if err != nil || mech != "XOAUTH2" {
		t.Fatalf("Start() = %q, %v", mech, err)
	}
	want := []byte("user=alice@gmail.com\x01auth=Bearer ya29.secret\x01\x01")
	if string(ir) != string(want) {
		t.Fatalf("initial response mismatch (len %d, want %d); bytes withheld because they carry the token", len(ir), len(want))
	}
	resp, err := c.Next([]byte(`{"status":"401"}`))
	if err != nil || resp == nil || len(resp) != 0 {
		t.Fatalf("Next(error challenge) len %d, nil %t, err %v; want empty response", len(resp), resp == nil, err)
	}
	if _, err := c.Next([]byte(`{}`)); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("second Next() = %v, want ErrAuthFailed", err)
	}
}

func TestXOAuth2MechanismSelection(t *testing.T) {
	cases := []struct {
		name string
		caps imap.CapSet
		want string
		err  error
	}{
		{"xoauth2 preferred", imap.CapSet{"AUTH=OAUTHBEARER": {}, "AUTH=XOAUTH2": {}}, "XOAUTH2", nil},
		{"xoauth2 only", imap.CapSet{"IMAP4rev1": {}, "AUTH=XOAUTH2": {}}, "XOAUTH2", nil},
		{"oauthbearer fallback", imap.CapSet{"AUTH=PLAIN": {}, "AUTH=OAUTHBEARER": {}}, "OAUTHBEARER", nil},
		{"neither", imap.CapSet{"AUTH=PLAIN": {}, "IMAP4rev1": {}}, "", ErrNoOAuthMechanism},
	}
	for _, tc := range cases {
		got, err := chooseOAuthMechanism(tc.caps)
		if got != tc.want || !errors.Is(err, tc.err) {
			t.Errorf("%s: chooseOAuthMechanism = %q, %v; want %q, %v", tc.name, got, err, tc.want, tc.err)
		}
	}
}

func TestXOAuth2HandshakeSucceeds(t *testing.T) {
	want := xoauth2Payload("alice@gmail.com", "tok-good")
	srv := newScriptedIMAP(t, "IMAP4rev1 SASL-IR AUTH=XOAUTH2", func(mech string, p []byte) bool {
		return mech == "XOAUTH2" && string(p) == want
	})
	client, err := dialScripted(t, srv.config(staticToken("tok-good")))
	if err != nil {
		t.Fatalf("dialAccount: %v", err)
	}
	_ = client.Close()
	payloads, _ := srv.recorded()
	if len(payloads) != 1 || payloads[0] != "XOAUTH2 "+want {
		t.Fatalf("server saw %d AUTHENTICATE payloads, first matches = %t; want one exact XOAUTH2 payload",
			len(payloads), len(payloads) > 0 && payloads[0] == "XOAUTH2 "+want)
	}
}

func TestXOAuth2HandshakeWithoutSASLIR(t *testing.T) {
	want := xoauth2Payload("alice@gmail.com", "tok-good")
	srv := newScriptedIMAP(t, "IMAP4rev1 AUTH=XOAUTH2", func(mech string, p []byte) bool {
		return mech == "XOAUTH2" && string(p) == want
	})
	client, err := dialScripted(t, srv.config(staticToken("tok-good")))
	if err != nil {
		t.Fatalf("dialAccount without SASL-IR: %v", err)
	}
	_ = client.Close()
}

func TestXOAuth2HandshakeRejected(t *testing.T) {
	srv := newScriptedIMAP(t, "IMAP4rev1 SASL-IR AUTH=XOAUTH2", func(string, []byte) bool { return false })
	_, err := dialScripted(t, srv.config(staticToken("tok-revoked-secret")))
	if !IsAuthFailed(err) || !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("dialAccount = %v, want an authentication failure", err)
	}
	if strings.Contains(err.Error(), "tok-revoked-secret") {
		t.Fatal("error message leaked the access token")
	}
	_, replies := srv.recorded()
	// go-imap encodes a zero-length SASL response as "=" (RFC 4959).
	if len(replies) != 1 || (replies[0] != "" && replies[0] != "=") {
		t.Fatalf("client sent %d replies to error challenge (first len %d), want one empty response",
			len(replies), firstLen(replies))
	}
}

func TestXOAuth2OAuthBearerFallback(t *testing.T) {
	srv := newScriptedIMAP(t, "IMAP4rev1 SASL-IR AUTH=OAUTHBEARER", func(mech string, p []byte) bool {
		return mech == "OAUTHBEARER" && strings.HasPrefix(string(p), "n,a=alice@gmail.com,") &&
			strings.HasSuffix(string(p), "\x01auth=Bearer tok-bearer\x01\x01")
	})
	client, err := dialScripted(t, srv.config(staticToken("tok-bearer")))
	if err != nil {
		t.Fatalf("dialAccount via OAUTHBEARER: %v", err)
	}
	_ = client.Close()
}

func TestXOAuth2NoMechanismAdvertised(t *testing.T) {
	srv := newScriptedIMAP(t, "IMAP4rev1 AUTH=PLAIN", func(string, []byte) bool { return true })
	_, err := dialScripted(t, srv.config(staticToken("tok")))
	if !errors.Is(err, ErrNoOAuthMechanism) {
		t.Fatalf("dialAccount = %v, want ErrNoOAuthMechanism", err)
	}
	if payloads, _ := srv.recorded(); len(payloads) != 0 {
		t.Fatalf("client sent %d AUTHENTICATE commands without a supported mechanism", len(payloads))
	}
}

func TestXOAuth2InvalidGrantLatchesAuthError(t *testing.T) {
	srv := newScriptedIMAP(t, "IMAP4rev1 SASL-IR AUTH=XOAUTH2", func(string, []byte) bool { return true })
	var calls int
	var mu sync.Mutex
	cfg := srv.config(func(context.Context) (string, error) {
		mu.Lock()
		calls++
		mu.Unlock()
		return "", fmt.Errorf("wrapped: %w", mailoauth.ErrInvalidGrant)
	})
	manager := NewAccountConnManager(cfg, ConnManagerOptions{WorkerIdle: time.Second})
	t.Cleanup(func() { _ = manager.Close() })
	err := manager.WithWorker(context.Background(), func(*imapclient.Client) error { return nil })
	if !IsAuthFailed(err) || !errors.Is(err, mailoauth.ErrInvalidGrant) {
		t.Fatalf("WithWorker = %v, want auth failure wrapping ErrInvalidGrant", err)
	}
	if status, _ := manager.Status(); !manager.AuthFailed() || status != AccountStatusAuthError {
		t.Fatalf("status = %q, authFail = %v; want auth_error latched", status, manager.AuthFailed())
	}
	if err := manager.WithWorker(context.Background(), func(*imapclient.Client) error { return nil }); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("second WithWorker = %v, want ErrAuthFailed without redial", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if calls != 1 {
		t.Fatalf("AccessToken called %d times, want 1 (no reconnect after auth_error)", calls)
	}
}

func TestXOAuth2TokenFetchedPerDial(t *testing.T) {
	var n int
	var mu sync.Mutex
	srv := newScriptedIMAP(t, "IMAP4rev1 SASL-IR AUTH=XOAUTH2", func(_ string, p []byte) bool {
		return strings.Contains(string(p), "auth=Bearer tok-")
	})
	cfg := srv.config(func(context.Context) (string, error) {
		mu.Lock()
		defer mu.Unlock()
		n++
		return fmt.Sprintf("tok-%d", n), nil
	})
	for i := 1; i <= 2; i++ {
		client, err := dialScripted(t, cfg)
		if err != nil {
			t.Fatalf("dial %d: %v", i, err)
		}
		_ = client.Close()
	}
	payloads, _ := srv.recorded()
	if len(payloads) != 2 || !strings.Contains(payloads[0], "tok-1") || !strings.Contains(payloads[1], "tok-2") {
		t.Fatalf("saw %d payloads, want 2 each carrying a fresh token per dial", len(payloads))
	}
}

// firstLen reports the length of the first recorded reply without printing it.
func firstLen(replies []string) int {
	if len(replies) == 0 {
		return -1
	}
	return len(replies[0])
}

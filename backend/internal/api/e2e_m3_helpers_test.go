package api_test

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// The M3 end-to-end helpers (M3-T10a): a multi-account fakemail fixture (a
// server without MOVE, a qq.com account and a 163.com account), polling
// helpers with a timeout and an SSE reader for /api/v1/events. The test flows
// themselves live in e2e_m3_test.go and e2e_m3_send_test.go (M3-T10b/c).

// m3Addresses of the three fake mailboxes the M3 fixture starts.
const (
	m3NoMoveAddress  = "plain@example.com"
	m3QQAddress      = "bob@qq.com"
	m3NeteaseAddress = "carol@163.com"
)

// m3Mailbox is one fake mailbox plus the identity the API needs.
type m3Mailbox struct {
	Server   *fakemail.Server
	Address  string
	Provider string
}

// Password returns the credential every fake mailbox accepts.
func (m m3Mailbox) Password() string { return m2MailboxSecret }

// IMAPHostPort splits the IMAP listener address the wizard payload needs.
func (m m3Mailbox) IMAPHostPort(t *testing.T) (string, int) {
	t.Helper()
	return splitAddr(t, m.Server.IMAPAddr())
}

// SMTPHostPort splits the SMTP listener address the wizard payload needs.
func (m m3Mailbox) SMTPHostPort(t *testing.T) (string, int) {
	t.Helper()
	return splitAddr(t, m.Server.SMTPAddr())
}

// m3Fixture holds the three running fake mailboxes.
type m3Fixture struct {
	NoMove  m3Mailbox // no MOVE capability: exercises the COPY + EXPUNGE fallback
	QQ      m3Mailbox // qq.com: the provider auto-saves the sent copy
	NetEase m3Mailbox // 163.com: Unifold must APPEND to the remote Sent
}

// newM3Fixture starts the three fake mailboxes and seeds their folders.
func newM3Fixture(t *testing.T) *m3Fixture {
	t.Helper()
	f := &m3Fixture{
		NoMove:  m3StartMailbox(t, m3NoMoveAddress, "custom", fakemail.Config{NoMove: true}),
		QQ:      m3StartMailbox(t, m3QQAddress, "qq", fakemail.Config{}),
		NetEase: m3StartMailbox(t, m3NeteaseAddress, "netease", fakemail.Config{}),
	}
	for _, m := range []m3Mailbox{f.NoMove, f.QQ, f.NetEase} {
		m.Server.AddMailbox("INBOX", nil, 1)
		m.Server.AddMailbox("Sent Messages", []string{`\Sent`}, 1)
	}
	return f
}

// m3StartMailbox starts one fake IMAP+SMTP pair and registers its cleanup.
func m3StartMailbox(t *testing.T, address, provider string, cfg fakemail.Config) m3Mailbox {
	t.Helper()
	cfg.Username = address
	cfg.Password = m2MailboxSecret
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New(%s): %v", address, err)
	}
	t.Cleanup(func() { _ = server.Close() })
	return m3Mailbox{Server: server, Address: address, Provider: provider}
}

// m3CreateAccount registers one fixture mailbox through the API.
func (e *m2Env) m3CreateAccount(t *testing.T, m m3Mailbox) string {
	t.Helper()
	return e.createAccount(m.Address, m.Provider, m.Server)
}

// m3WaitFor polls cond until it holds or the timeout elapses.
func m3WaitFor(t *testing.T, what string, timeout time.Duration, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// m3WaitFolder waits until the account's folder list contains name.
func (e *m2Env) m3WaitFolder(t *testing.T, accountID, name string) {
	t.Helper()
	m3WaitFor(t, "folder "+name, 10*time.Second, func() bool {
		list := e.data(e.call(http.MethodGet,
			"/api/v1/accounts/"+accountID+"/folders", nil, nil), http.StatusOK)
		items, _ := list["folders"].([]any)
		for _, item := range items {
			if folder, ok := item.(map[string]any); ok && folder["name"] == name {
				return true
			}
		}
		return false
	})
}

// m3WaitMessageCount waits until the unified inbox holds n messages.
func (e *m2Env) m3WaitMessageCount(t *testing.T, n int) {
	t.Helper()
	m3WaitFor(t, "message count", 10*time.Second, func() bool {
		list := e.data(e.call(http.MethodGet, "/api/v1/messages", nil, nil), http.StatusOK)
		switch messages := list["messages"].(type) {
		case []any:
			return len(messages) >= n
		case map[string]any:
			total, _ := messages["total"].(float64)
			return int(total) >= n
		}
		return false
	})
}

// m3SSE is one open /api/v1/events stream of the logged-in user.
type m3SSE struct {
	server *httptest.Server
	body   io.ReadCloser
	frames chan map[string]any
	done   chan struct{}
}

// m3OpenSSE connects the event stream with the session cookies.
func (e *m2Env) m3OpenSSE(t *testing.T) *m3SSE {
	t.Helper()
	ts := httptest.NewServer(e.handler)
	req, err := http.NewRequest(http.MethodGet, ts.URL+"/api/v1/events", nil)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	for name, value := range e.cookies {
		if value != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	resp, err := ts.Client().Do(req)
	if err != nil {
		t.Fatalf("GET /api/v1/events: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/v1/events: status %d", resp.StatusCode)
	}
	stream := &m3SSE{server: ts, body: resp.Body,
		frames: make(chan map[string]any, 64), done: make(chan struct{})}
	go stream.read()
	t.Cleanup(stream.close)
	return stream
}

// read parses the SSE frames into JSON maps.
func (s *m3SSE) read() {
	defer close(s.done)
	scanner := bufio.NewScanner(s.body)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var frame map[string]any
		if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &frame); err != nil {
			continue
		}
		select {
		case s.frames <- frame:
		default: // a stuck reader must not pin the goroutine
		}
	}
}

// waitEvent returns the first frame of the given type or fails on timeout.
func (s *m3SSE) waitEvent(t *testing.T, eventType string, timeout time.Duration) map[string]any {
	t.Helper()
	deadline := time.After(timeout)
	for {
		select {
		case frame := <-s.frames:
			if frame["type"] == eventType {
				return frame
			}
		case <-deadline:
			t.Fatalf("timed out waiting for SSE event %q", eventType)
		case <-s.done:
			t.Fatalf("event stream closed while waiting for %q", eventType)
		}
	}
}

// close shuts the stream and its test server down.
func (s *m3SSE) close() {
	_ = s.body.Close()
	s.server.Close()
	select {
	case <-s.done:
	case <-time.After(5 * time.Second):
	}
}

// m3EventTypes are the wire names the M3 tests wait for (events/hub.go).
var m3EventTypes = struct{ New, Updated, AccountStatus string }{
	New: events.TypeMessageNew, Updated: events.TypeMessageUpdated,
	AccountStatus: events.TypeAccountStatus,
}

package imapengine

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const probeSecret = "probe-app-secret-123"

// fakeProbeIMAP is a plaintext IMAP server for one probe connection. Before it
// greets it reads and discards whatever the client sends, the way QQ Mail drops
// commands that arrive ahead of its greeting over TLS 1.3.
type fakeProbeIMAP struct {
	ln        net.Listener
	accepted  chan struct{}
	closed    chan struct{} // closed once the server sees the client hang up
	discarded atomic.Int64  // bytes the client sent before the greeting
}

type fakeProbeMode int

const (
	modeRejectLogin fakeProbeMode = iota // greet late, answer LOGIN with NO
	modeNoGreeting                       // accept, never say anything
	modeSilentLogin                      // greet, never answer LOGIN
)

func newFakeProbeIMAP(t *testing.T, mode fakeProbeMode) *fakeProbeIMAP {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	s := &fakeProbeIMAP{ln: ln, accepted: make(chan struct{}), closed: make(chan struct{})}
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.serve(mode)
	}()
	t.Cleanup(func() {
		_ = ln.Close()
		<-done
	})
	return s
}

func (s *fakeProbeIMAP) config() Config {
	host, port, _ := net.SplitHostPort(s.ln.Addr().String())
	number, _ := strconv.Atoi(port)
	return Config{EmailAddress: "carol@example.com", IMAPHost: host, IMAPPort: number,
		IMAPSecurity: "none", Credential: probeSecret, ReceiveOnly: true}
}

func (s *fakeProbeIMAP) serve(mode fakeProbeMode) {
	conn, err := s.ln.Accept()
	if err != nil {
		return
	}
	close(s.accepted)
	defer close(s.closed)
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	if mode == modeNoGreeting {
		_, _ = io.Copy(io.Discard, conn)
		return
	}
	if mode == modeRejectLogin {
		s.discardBeforeGreeting(conn, 200*time.Millisecond)
	}
	_, _ = io.WriteString(conn, "* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] fake ready\r\n")
	r := bufio.NewReader(conn)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		tag, command := fields[0], strings.ToUpper(fields[1])
		switch {
		case command == "CAPABILITY":
			_, _ = io.WriteString(conn, "* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n"+tag+" OK done\r\n")
		case command == "LOGIN" && mode == modeSilentLogin:
			// never answer
		case command == "LOGIN":
			_, _ = io.WriteString(conn, tag+" NO [AUTHENTICATIONFAILED] Invalid credentials\r\n")
		case command == "LOGOUT":
			_, _ = io.WriteString(conn, "* BYE\r\n"+tag+" OK bye\r\n")
			return
		default:
			_, _ = io.WriteString(conn, tag+" BAD unknown\r\n")
		}
	}
}

func (s *fakeProbeIMAP) discardBeforeGreeting(conn net.Conn, window time.Duration) {
	_ = conn.SetReadDeadline(time.Now().Add(window))
	buf := make([]byte, 512)
	for {
		n, err := conn.Read(buf)
		s.discarded.Add(int64(n))
		if err != nil {
			break
		}
	}
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
}

func shortProbeTimeout(t *testing.T, d time.Duration) {
	t.Helper()
	old := probeTotalTimeout
	probeTotalTimeout = d
	t.Cleanup(func() { probeTotalTimeout = old })
}

func assertNoProbeSecret(t *testing.T, secret string, texts ...string) {
	t.Helper()
	for _, text := range texts {
		if strings.Contains(text, secret) {
			t.Fatalf("probe output leaks the credential: %q", text)
		}
	}
}

func assertResultClean(t *testing.T, result *Result) {
	t.Helper()
	texts := []string{result.Detail}
	if result.Diagnosis != nil {
		texts = append(texts, result.Diagnosis.MessageZh, result.Diagnosis.MessageEn)
	}
	assertNoProbeSecret(t, probeSecret, texts...)
}

func waitClosed(t *testing.T, s *fakeProbeIMAP) {
	t.Helper()
	select {
	case <-s.closed:
	case <-time.After(2 * time.Second):
		t.Fatal("the probe left its IMAP connection open")
	}
}

func TestProbeWaitsForGreetingBeforeLogin(t *testing.T) {
	server := newFakeProbeIMAP(t, modeRejectLogin)
	start := time.Now()
	result := TestAccountConnection(context.Background(), server.config())
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("probe took %v, want about one second", elapsed)
	}
	if result.OK || result.Diagnosis == nil || result.Diagnosis.Code != CodeAuthFailed ||
		result.Diagnosis.Step != StepLogin {
		t.Fatalf("result = %+v diagnosis = %+v, want AUTH_FAILED at login", result, result.Diagnosis)
	}
	if n := server.discarded.Load(); n != 0 {
		t.Fatalf("client sent %d bytes before the greeting", n)
	}
	if result.Detail != "login: "+CodeAuthFailed {
		t.Fatalf("detail = %q", result.Detail)
	}
	assertResultClean(t, result)
	waitClosed(t, server)
}

func TestProbeGreetingTimeout(t *testing.T) {
	shortProbeTimeout(t, 300*time.Millisecond)
	server := newFakeProbeIMAP(t, modeNoGreeting)
	start := time.Now()
	result := TestAccountConnection(context.Background(), server.config())
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("probe took %v, want about 300ms", elapsed)
	}
	if result.Diagnosis == nil || result.Diagnosis.Code != CodeTimeout ||
		result.Diagnosis.Step != StepGreeting {
		t.Fatalf("diagnosis = %+v, want TIMEOUT at greeting", result.Diagnosis)
	}
	if !strings.Contains(result.Diagnosis.MessageZh, "问候") ||
		!strings.Contains(result.Diagnosis.MessageEn, "greeting") {
		t.Fatalf("timeout hint does not name the step: %+v", result.Diagnosis)
	}
	assertResultClean(t, result)
	waitClosed(t, server)
}

func TestProbeLoginTimeout(t *testing.T) {
	shortProbeTimeout(t, 300*time.Millisecond)
	server := newFakeProbeIMAP(t, modeSilentLogin)
	result := TestAccountConnection(context.Background(), server.config())
	if result.Diagnosis == nil || result.Diagnosis.Code != CodeTimeout ||
		result.Diagnosis.Step != StepLogin {
		t.Fatalf("diagnosis = %+v, want TIMEOUT at login", result.Diagnosis)
	}
	if !strings.Contains(result.Diagnosis.MessageZh, "登录步骤超时") ||
		!strings.Contains(result.Diagnosis.MessageEn, "login step") {
		t.Fatalf("timeout hint does not name the login step: %+v", result.Diagnosis)
	}
	assertResultClean(t, result)
	waitClosed(t, server)
}

func TestProbeConnectionRefusedStep(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	host, port, _ := net.SplitHostPort(ln.Addr().String())
	_ = ln.Close()
	number, _ := strconv.Atoi(port)
	for _, security := range []string{"none", "tls"} {
		result := TestAccountConnection(context.Background(), Config{
			EmailAddress: "carol@example.com", IMAPHost: host, IMAPPort: number,
			IMAPSecurity: security, Credential: probeSecret, ReceiveOnly: true})
		if result.Diagnosis == nil || result.Diagnosis.Code != CodeConnectionRefus ||
			result.Diagnosis.Step != StepConnect {
			t.Fatalf("%s: diagnosis = %+v, want CONNECTION_REFUSED at connect", security, result.Diagnosis)
		}
		if !strings.Contains(result.Diagnosis.MessageZh, "失败步骤：连接服务器") {
			t.Fatalf("%s: hint misses the step: %q", security, result.Diagnosis.MessageZh)
		}
		assertResultClean(t, result)
	}
}

func TestProbeCancelClosesConnection(t *testing.T) {
	server := newFakeProbeIMAP(t, modeNoGreeting)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		<-server.accepted
		cancel()
	}()
	start := time.Now()
	result := TestAccountConnection(ctx, server.config())
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("cancelled probe took %v", elapsed)
	}
	if result.OK || result.Diagnosis == nil || result.Diagnosis.Code != CodeTimeout {
		t.Fatalf("cancelled probe result = %+v", result)
	}
	assertResultClean(t, result)
	waitClosed(t, server)
}

func TestDialStepClassifiesErrors(t *testing.T) {
	dnsErr := &net.OpError{Op: "dial", Err: &net.DNSError{Err: "no such host", IsNotFound: true}}
	if got := dialStep(dnsErr, "tls"); got != StepDNS {
		t.Fatalf("dns error step = %q", got)
	}
	if got := dialStep(&net.OpError{Op: "dial", Err: os.ErrDeadlineExceeded}, "tls"); got != StepConnect {
		t.Fatalf("dial error step = %q", got)
	}
	if got := dialStep(errors.New("tls: handshake failure"), "tls"); got != StepTLS {
		t.Fatalf("handshake error step = %q", got)
	}
	if got := dialStep(errors.New("anything"), "none"); got != StepConnect {
		t.Fatalf("plaintext dial step = %q", got)
	}
}

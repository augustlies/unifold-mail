package imapengine

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"io"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// starttlsSMTP is a minimal SMTP server that only speaks plaintext until the
// client sends STARTTLS, then requires every later command on the TLS channel.
// It records whether AUTH PLAIN arrived over TLS, which is what the STARTTLS
// probe must guarantee.
type starttlsSMTP struct {
	ln      net.Listener
	cert    tls.Certificate
	certDER []byte
	mu      sync.Mutex
	authOK  bool
	plain   []string // commands received before the upgrade
	secure  []string // commands received after the upgrade
	wg      sync.WaitGroup
}

func newStartTLSSMTP(t *testing.T, username, password string) *starttlsSMTP {
	t.Helper()
	cert, der := selfSignedCert(t)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	s := &starttlsSMTP{ln: ln, cert: cert, certDER: der}
	s.wg.Add(1)
	go s.serve(username, password)
	t.Cleanup(func() {
		_ = ln.Close()
		s.wg.Wait()
	})
	return s
}

func (s *starttlsSMTP) addr() (string, int) {
	host, port, _ := net.SplitHostPort(s.ln.Addr().String())
	n := 0
	for _, c := range port {
		n = n*10 + int(c-'0')
	}
	return host, n
}

func (s *starttlsSMTP) record(secure bool, line string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if secure {
		s.secure = append(s.secure, line)
		return
	}
	s.plain = append(s.plain, line)
}

func (s *starttlsSMTP) authedOverTLS() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.authOK
}

func (s *starttlsSMTP) serve(username, password string) {
	defer s.wg.Done()
	conn, err := s.ln.Accept()
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))
	r, w := bufio.NewReader(conn), bufio.NewWriter(conn)
	reply := func(line string) {
		_, _ = w.WriteString(line + "\r\n")
		_ = w.Flush()
	}
	reply("220 starttls fake SMTP ready")
	secure := false
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		s.record(secure, line)
		fields := strings.Fields(line)
		if len(fields) == 0 {
			reply("500 5.5.2 Empty command")
			continue
		}
		switch strings.ToUpper(fields[0]) {
		case "EHLO", "HELO":
			reply("250-starttls fake SMTP")
			if !secure {
				reply("250-STARTTLS")
			}
			reply("250 AUTH PLAIN")
		case "STARTTLS":
			if secure {
				reply("503 5.5.1 Already secured")
				continue
			}
			reply("220 2.0.0 Ready to start TLS")
			tlsConn := tls.Server(conn, &tls.Config{
				Certificates: []tls.Certificate{s.cert},
				MinVersion:   tls.VersionTLS12,
			})
			if err := tlsConn.Handshake(); err != nil {
				return
			}
			conn = tlsConn
			r, w = bufio.NewReader(conn), bufio.NewWriter(conn)
			secure = true
		case "AUTH":
			if !secure {
				reply("530 5.7.0 Must issue STARTTLS first")
				continue
			}
			if len(fields) < 3 || !strings.EqualFold(fields[1], "PLAIN") {
				reply("504 5.5.4 Unsupported mechanism")
				continue
			}
			raw, err := base64.StdEncoding.DecodeString(fields[2])
			if err != nil {
				reply("501 5.5.2 Malformed base64")
				continue
			}
			parts := strings.Split(string(raw), "\x00")
			if len(parts) != 3 || parts[1] != username || parts[2] != password {
				reply("535 5.7.8 Authentication failed")
				continue
			}
			s.mu.Lock()
			s.authOK = true
			s.mu.Unlock()
			reply("235 2.7.0 Authentication successful")
		case "QUIT":
			reply("221 2.0.0 Bye")
			return
		default:
			reply("500 5.5.2 Unrecognized command")
		}
	}
}

// selfSignedCert mints a throwaway certificate for 127.0.0.1 so the probe can
// complete a real TLS handshake without touching the network.
func selfSignedCert(t *testing.T) (tls.Certificate, []byte) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "127.0.0.1"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:           []net.IP{net.ParseIP("127.0.0.1")},
		IsCA:                  true,
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("create certificate: %v", err)
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, der
}

// writeCACert stores the certificate as PEM so SSL_CERT_FILE can point at it.
func writeCACert(t *testing.T, der []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "starttls-ca.pem")
	pem := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	if err := os.WriteFile(path, pem, 0o600); err != nil {
		t.Fatalf("write CA file: %v", err)
	}
	return path
}

// TestReviewSMTPSProbeKeepsTLSAfterStartTLS pins the STARTTLS upgrade: after the
// handshake the probe must keep talking on the TLS channel, so the server sees
// EHLO and AUTH PLAIN only inside TLS and the probe reports success.
func TestReviewSMTPSProbeKeepsTLSAfterStartTLS(t *testing.T) {
	const (
		username = "alice@example.com"
		password = "app-password-16x"
	)
	server := newStartTLSSMTP(t, username, password)
	host, port := server.addr()

	// The probe builds its own tls.Config, so the throwaway certificate is
	// trusted through SSL_CERT_FILE, which crypto/x509 reads on Linux.
	t.Setenv("SSL_CERT_FILE", writeCACert(t, server.certDER))

	cfg := Config{
		EmailAddress: username,
		SMTPHost:     host,
		SMTPPort:     port,
		SMTPSecurity: "starttls",
		SMTPUsername: username,
		Credential:   password,
	}
	if err := probeSMTP(context.Background(), cfg); err != nil {
		t.Fatalf("probeSMTP over STARTTLS: %v", err)
	}
	if !server.authedOverTLS() {
		t.Fatalf("AUTH PLAIN never reached the server over TLS; plaintext commands: %v",
			server.plain)
	}
}

// TestSMTPProbeGreetingTimeout pins the shared deadline: an SMTP server that
// accepts the connection but never greets must fail as TIMEOUT at the
// smtp_connect step once ctx runs out, instead of hanging.
func TestSMTPProbeGreetingTimeout(t *testing.T) {
	const secret = "smtp-secret-never-shown"
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.Copy(io.Discard, conn) // never greets; returns once the probe hangs up
	}()
	host, port, _ := net.SplitHostPort(ln.Addr().String())
	number, _ := strconv.Atoi(port)

	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	start := time.Now()
	err = probeSMTP(ctx, Config{EmailAddress: "bob@example.com", SMTPHost: host,
		SMTPPort: number, SMTPSecurity: "starttls", Credential: secret})
	if err == nil {
		t.Fatal("probeSMTP succeeded against a silent server")
	}
	if elapsed := time.Since(start); elapsed > 3*time.Second {
		t.Fatalf("probeSMTP took %v, want about 300ms", elapsed)
	}
	diagnosis := diagnose(ctx, err, "smtp")
	if diagnosis.Code != CodeTimeout || diagnosis.Step != StepSMTPConnect {
		t.Fatalf("diagnosis = %+v, want TIMEOUT at smtp_connect", diagnosis)
	}
	assertNoProbeSecret(t, secret, err.Error(), detailOf(diagnosis),
		diagnosis.MessageZh, diagnosis.MessageEn)
}

package fakemail

import (
	"bufio"
	"encoding/base64"
	"net"
	"strings"
)

// handleSMTP implements the RFC 5321 subset Unifold needs: greeting, EHLO,
// AUTH PLAIN, QUIT and, through smtp_data_ext.go, the MAIL FROM / RCPT TO /
// DATA submission transaction.
func (s *Server) handleSMTP(raw net.Conn) {
	r, w := bufio.NewReader(raw), bufio.NewWriter(raw)
	reply := func(line string) {
		_, _ = w.WriteString(line + "\r\n")
		_ = w.Flush()
	}
	reply("220 unifold fake SMTP ready")
	session := &smtpSession{}
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		fields := strings.Fields(strings.TrimRight(line, "\r\n"))
		if len(fields) == 0 {
			reply("500 5.5.2 Empty command")
			continue
		}
		switch strings.ToUpper(fields[0]) {
		case "EHLO", "HELO":
			reply("250-unifold fake SMTP")
			reply("250-AUTH PLAIN")
			reply("250-8BITMIME")
			reply("250 SIZE 10485760")
		case "AUTH":
			s.smtpAuth(r, reply, fields)
		case "QUIT":
			reply("221 2.0.0 Bye")
			return
		default:
			if !s.handleSMTPData(r, reply, fields, session) {
				return
			}
		}
	}
}

// smtpAuth answers AUTH PLAIN, accepting the configured account only.
func (s *Server) smtpAuth(r *bufio.Reader, reply func(string), fields []string) {
	if len(fields) < 2 || !strings.EqualFold(fields[1], "PLAIN") {
		reply("504 5.5.4 Unsupported authentication mechanism")
		return
	}
	encoded := ""
	if len(fields) > 2 {
		encoded = fields[2]
	} else {
		reply("334 ")
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		encoded = strings.TrimSpace(line)
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		reply("501 5.5.2 Malformed base64")
		return
	}
	parts := strings.Split(string(raw), "\x00")
	if s.cfg.RejectAuth || len(parts) != 3 ||
		parts[1] != s.cfg.Username || parts[2] != s.cfg.Password {
		reply("535 5.7.8 Authentication failed")
		return
	}
	reply("235 2.7.0 Authentication successful")
}

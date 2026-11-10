package smtpengine

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

func parseSentRFC822(account *repository.Account, folder *repository.Folder, raw []byte) (repository.MessageHeader, string, string) {
	now := time.Now().UnixMilli()
	uid := folder.UIDNext
	if uid <= 0 {
		uid = now*1000 + localSentUIDSeq.Add(1)%1000
	}
	hdr := repository.MessageHeader{
		AccountID: account.ID, FolderID: folder.ID, RemoteUID: uid,
		FromName: account.DisplayName, FromAddress: account.EmailAddress,
		ToJSON: "[]", CcJSON: "[]", BccJSON: "[]", ReplyToJSON: "[]",
		IsRead: true, SizeBytes: int64(len(raw)), SentAt: now, ReceivedAt: now,
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		return hdr, string(raw), ""
	}
	h := parsed.Header
	hdr.MessageID = imapengine.NormalizeMessageID(h.Get("Message-ID"))
	hdr.InReplyTo, hdr.ReferencesHeader = strings.TrimSpace(h.Get("In-Reply-To")), strings.TrimSpace(h.Get("References"))
	hdr.Subject = imapengine.DecodeRFC2047Header(h.Get("Subject"))
	hdr.ToJSON, hdr.CcJSON = formatAddrListJSON(h.Get("To")), formatAddrListJSON(h.Get("Cc"))
	if d, err := h.Date(); err == nil && !d.IsZero() {
		hdr.SentAt, hdr.ReceivedAt = d.UnixMilli(), d.UnixMilli()
	}
	plain, html := extractMIMEBodies(h.Get("Content-Type"), h.Get("Content-Transfer-Encoding"), parsed.Body)
	hdr.Snippet = imapengine.ExtractSnippet(plain, html)
	return hdr, plain, html
}

func formatAddrListJSON(raw string) string {
	addrs, err := mail.ParseAddressList(raw)
	if err != nil || len(addrs) == 0 {
		return "[]"
	}
	type item struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	out := make([]item, 0, len(addrs))
	for _, a := range addrs {
		out = append(out, item{Name: a.Name, Address: a.Address})
	}
	b, _ := json.Marshal(out)
	return string(b)
}

func extractMIMEBodies(contentType, transferEnc string, r io.Reader) (plain, html string) {
	if strings.EqualFold(strings.TrimSpace(transferEnc), "quoted-printable") {
		r = quotedprintable.NewReader(r)
	}
	mediaType, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		b, _ := io.ReadAll(r)
		return string(b), ""
	}
	if strings.HasPrefix(mediaType, "multipart/") && params["boundary"] != "" {
		mr := multipart.NewReader(r, params["boundary"])
		for {
			p, err := mr.NextPart()
			if err != nil {
				break
			}
			pt, pb := extractMIMEBodies(p.Header.Get("Content-Type"), p.Header.Get("Content-Transfer-Encoding"), p)
			if pt != "" && plain == "" {
				plain = pt
			}
			if pb != "" && html == "" {
				html = pb
			}
		}
		return plain, html
	}
	b, _ := io.ReadAll(r)
	if strings.EqualFold(mediaType, "text/html") {
		return "", string(b)
	}
	return string(b), ""
}

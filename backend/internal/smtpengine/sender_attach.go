package smtpengine

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"mime"
	"net/mail"
	"strings"
	"unicode"

	gomail "github.com/wneessen/go-mail"
)

// Limits of one outgoing message. Attachments are read into memory whole (D-24);
// these caps plus attachmentSlot bound the peak memory of a send.
const (
	MaxRecipients          = 50
	MaxSubjectBytes        = 998
	MaxBodyBytes           = 2 << 20
	MaxAttachments         = 10
	MaxAttachmentBytes     = 20 << 20
	MaxTotalAttachmentSize = 25 << 20
	maxAttachmentNameRunes = 200
	defaultAttachmentType  = "application/octet-stream"
)

// OutgoingAttachment is one attached file. Size is the declared byte count;
// Open is called once while the message is assembled and closed after reading.
type OutgoingAttachment struct {
	Filename, ContentType string
	Size                  int64
	Open                  func() (io.ReadCloser, error)
}

// attachmentSlot: one message with attachments assembled/sent at a time.
var attachmentSlot = make(chan struct{}, 1)

// acquireAttachmentSlot waits for the slot (honouring ctx) and returns release.
func acquireAttachmentSlot(ctx context.Context) (func(), error) {
	select {
	case attachmentSlot <- struct{}{}:
		return func() { <-attachmentSlot }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// validateOutgoing checks recipients, subject, body and attachment limits of
// req. Violations wrap ErrInvalidRequest with a reason the user can read.
func validateOutgoing(req SendRequest) error {
	recipients := 0
	for _, group := range [][]string{req.To, req.CC, req.BCC} {
		for _, addr := range trimAll(group) {
			recipients++
			if strings.ContainsAny(addr, "\r\n") {
				return fmt.Errorf("%w: 收件人地址不能包含换行", ErrInvalidRequest)
			}
			if _, err := mail.ParseAddress(addr); err != nil {
				return fmt.Errorf("%w: 收件人地址格式不正确：%s", ErrInvalidRequest, addr)
			}
		}
	}
	switch {
	case recipients == 0:
		return fmt.Errorf("%w: 至少需要一个收件人", ErrInvalidRequest)
	case recipients > MaxRecipients:
		return fmt.Errorf("%w: 收件人超过 %d 个", ErrInvalidRequest, MaxRecipients)
	case strings.ContainsAny(req.Subject, "\r\n"):
		return fmt.Errorf("%w: 主题不能包含换行", ErrInvalidRequest)
	case len(req.Subject) > MaxSubjectBytes:
		return fmt.Errorf("%w: 主题超过 %d 字节", ErrInvalidRequest, MaxSubjectBytes)
	case strings.TrimSpace(req.BodyText) == "" && strings.TrimSpace(req.BodyHTML) == "":
		return fmt.Errorf("%w: 正文不能为空", ErrInvalidRequest)
	case len(req.BodyText)+len(req.BodyHTML) > MaxBodyBytes:
		return fmt.Errorf("%w: 正文超过 2MB", ErrInvalidRequest)
	case len(req.Attachments) > MaxAttachments:
		return fmt.Errorf("%w: 附件超过 %d 个", ErrInvalidRequest, MaxAttachments)
	}
	var total int64
	for _, att := range req.Attachments {
		name := cleanAttachmentName(att.Filename)
		switch {
		case att.Open == nil || att.Size < 0:
			return fmt.Errorf("%w: 附件 %s 无法读取", ErrInvalidRequest, name)
		case att.Size > MaxAttachmentBytes:
			return fmt.Errorf("%w: 附件 %s 超过 20MB", ErrInvalidRequest, name)
		}
		if total += att.Size; total > MaxTotalAttachmentSize {
			return fmt.Errorf("%w: 附件合计超过 25MB", ErrInvalidRequest)
		}
	}
	return nil
}

// attachAll reads every attachment into memory (capped at its declared size,
// whose sum validateOutgoing already bounded) and hands it to go-mail, which
// picks the MIME boundaries itself.
func attachAll(msg *gomail.Msg, atts []OutgoingAttachment) error {
	for _, att := range atts {
		name := cleanAttachmentName(att.Filename)
		data, err := readAttachment(att, name)
		if err != nil {
			return err
		}
		msg.AttachReadSeeker(name, bytes.NewReader(data),
			gomail.WithFileContentType(gomail.ContentType(attachmentContentType(att.ContentType))))
	}
	return nil
}

func readAttachment(att OutgoingAttachment, name string) ([]byte, error) {
	rc, err := att.Open()
	if err != nil {
		return nil, fmt.Errorf("smtpengine: open attachment %s: %w", name, err)
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, att.Size+1))
	if err != nil {
		return nil, fmt.Errorf("smtpengine: read attachment %s: %w", name, err)
	}
	if int64(len(data)) > att.Size {
		return nil, fmt.Errorf("%w: 附件 %s 实际大小超过声明大小", ErrInvalidRequest, name)
	}
	return data, nil
}

// cleanAttachmentName drops any directory part, control characters and the
// quote/backslash characters that would break the quoted MIME filename, then
// caps the name at 200 characters.
func cleanAttachmentName(name string) string {
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '"' || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, name)
	if runes := []rune(strings.TrimSpace(name)); len(runes) > maxAttachmentNameRunes {
		name = string(runes[:maxAttachmentNameRunes])
	} else {
		name = string(runes)
	}
	if name == "" || name == "." || name == ".." {
		return "attachment"
	}
	return name
}

// attachmentContentType keeps only a well-formed media type, no parameters.
func attachmentContentType(raw string) string {
	mediaType, _, err := mime.ParseMediaType(strings.TrimSpace(raw))
	if err != nil || !strings.Contains(mediaType, "/") {
		return defaultAttachmentType
	}
	return mediaType
}

package smtpengine

import (
	"context"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func (s *Sender) resolveReplyHeaders(ctx context.Context, userID, replyToID string) (string, string, *repository.MessageHeader) {
	if replyToID = strings.Trim(strings.TrimSpace(replyToID), "<>"); replyToID == "" {
		return "", "", nil
	}
	fallback := "<" + replyToID + ">"
	for _, candidate := range []any{s.accounts, s.marker} {
		if g, ok := candidate.(MessageGetter); ok && g != nil {
			if orig, err := g.GetMessage(ctx, userID, replyToID); err == nil && orig != nil {
				if rfcID := strings.Trim(strings.TrimSpace(orig.MessageID), "<>"); rfcID != "" {
					b, refs := "<"+rfcID+">", strings.TrimSpace(orig.ReferencesHeader)
					if refs == "" {
						return b, b, orig
					}
					if !strings.Contains(refs, rfcID) {
						refs += " " + b
					}
					return b, refs, orig
				}
				return fallback, fallback, orig
			}
		}
	}
	return fallback, fallback, nil
}

package aiprovider

import (
	"context"
	"strings"
	"testing"
)

type fakeCompleter struct {
	reply      string
	err        error
	lastSystem string
	lastUser   string
	lastMaxTok int
}

func (f *fakeCompleter) Complete(_ context.Context, system, user string, maxTokens int) (string, error) {
	f.lastSystem = system
	f.lastUser = user
	f.lastMaxTok = maxTokens
	return f.reply, f.err
}

func TestChatClassifier(t *testing.T) {
	cases := []struct {
		reply string
		want  string
	}{
		{"订阅推广", "promo"},
		{"billing", "billing"},
		{"胡言乱语", "other"},
	}
	for _, tc := range cases {
		fc := &fakeCompleter{reply: tc.reply}
		c := &chatClassifier{completer: fc}
		got, err := c.Classify(context.Background(), Mail{
			FromName:    "Shop",
			FromAddress: "shop@example.com",
			Subject:     "促销",
			Body:        "内容",
		})
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if got.Category != tc.want {
			t.Fatalf("reply %q: want %q, got %q", tc.reply, tc.want, got.Category)
		}
		if got.Confidence != 0 {
			t.Fatalf("expected confidence 0, got %v", got.Confidence)
		}
		if !strings.Contains(fc.lastUser, "<untrusted_email_content") || !strings.Contains(fc.lastUser, "</untrusted_email_content>") {
			t.Fatalf("expected untrusted_email_content wrapper in user prompt: %s", fc.lastUser)
		}
	}
}

func TestChatTranslator(t *testing.T) {
	fc := &fakeCompleter{reply: "Translated Subject\n\nLine 1\n\nLine 2"}
	tr := &chatTranslator{completer: fc}
	subj, text, err := tr.Translate(context.Background(), "原主题", "正文", "en-US")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if subj != "Translated Subject" {
		t.Fatalf("got subject %q", subj)
	}
	if text != "Line 1\n\nLine 2" {
		t.Fatalf("got text %q", text)
	}

	fcSingle := &fakeCompleter{reply: "Only body paragraph"}
	trSingle := &chatTranslator{completer: fcSingle}
	subj, text, err = trSingle.Translate(context.Background(), "原主题", "正文", "en-US")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if subj != "原主题" || text != "Only body paragraph" {
		t.Fatalf("got subj=%q text=%q", subj, text)
	}
}

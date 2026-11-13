package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

type fakeSegmentCompleter struct {
	reply      string
	err        error
	lastSystem string
	lastUser   string
	lastMaxTok int
}

func (f *fakeSegmentCompleter) Complete(_ context.Context, system, user string, maxTokens int) (string, error) {
	f.lastSystem = system
	f.lastUser = user
	f.lastMaxTok = maxTokens
	if f.err != nil {
		return "", f.err
	}
	return f.reply, nil
}

func TestTranslateSegments_ValidJSONAndPromptFrame(t *testing.T) {
	fc := &fakeSegmentCompleter{
		reply: `{"subject":"你好","segments":["第一段","","第三段"]}`,
	}
	tr := &chatTranslator{completer: fc}

	subj, out, err := tr.TranslateSegments(context.Background(), "Hello", []string{"First", "KeepMe", "Third"}, "简体中文")
	if err != nil {
		t.Fatalf("TranslateSegments error: %v", err)
	}
	if subj != "你好" {
		t.Fatalf("subject = %q, want 你好", subj)
	}
	if len(out) != 3 || out[0] != "第一段" || out[1] != "KeepMe" || out[2] != "第三段" {
		t.Fatalf("out = %#v, want [第一段 KeepMe 第三段]", out)
	}
	if !strings.Contains(fc.lastUser, "<untrusted_email_content") || !strings.Contains(fc.lastUser, "</untrusted_email_content>") {
		t.Fatalf("user prompt missing untrusted_email_content frame: %s", fc.lastUser)
	}
	if !strings.Contains(fc.lastSystem, "<untrusted_email_content>") {
		t.Fatalf("system prompt missing untrusted_email_content instruction: %s", fc.lastSystem)
	}
	if fc.lastMaxTok != translateMaxTokens {
		t.Fatalf("maxTokens = %d, want %d", fc.lastMaxTok, translateMaxTokens)
	}
}

func TestTranslateSegments_StripsJSONCodeFence(t *testing.T) {
	payload, _ := json.Marshal(segmentPayload{
		Subject:  "主题",
		Segments: []string{"段落一", "段落二"},
	})
	fc := &fakeSegmentCompleter{
		reply: "```json\n" + string(payload) + "\n```",
	}
	tr := &chatTranslator{completer: fc}

	subj, out, err := tr.TranslateSegments(context.Background(), "Subj", []string{"One", "Two"}, "简体中文")
	if err != nil {
		t.Fatalf("TranslateSegments error: %v", err)
	}
	if subj != "主题" || len(out) != 2 || out[0] != "段落一" || out[1] != "段落二" {
		t.Fatalf("got subj=%q out=%#v", subj, out)
	}
}

func TestTranslateSegments_CountMismatchOrInvalidJSONReturnsBadResponse(t *testing.T) {
	for _, reply := range []string{
		`{"subject":"s","segments":["only-one"]}`,
		`not json at all`,
	} {
		fc := &fakeSegmentCompleter{reply: reply}
		tr := &chatTranslator{completer: fc}
		_, _, err := tr.TranslateSegments(context.Background(), "Subj", []string{"One", "Two"}, "简体中文")
		var ue *UpstreamError
		if !errors.As(err, &ue) || ue.Kind != "bad_response" {
			t.Fatalf("reply=%q: err=%v, want UpstreamError bad_response", reply, err)
		}
	}
}

func TestSegmentBatch_Boundaries(t *testing.T) {
	if got := SegmentBatch(nil, 40, 3000); got != nil {
		t.Fatalf("empty input = %#v, want nil", got)
	}

	segs := []string{"aaa", "bbb", "ccc", "dddd", "ee"}
	// maxCount=2, maxRunes=6 -> [0,1] (6 runes), [2] (3 runes, adding 3rd would be 7>6), [3,4] (6 runes)
	batches := SegmentBatch(segs, 2, 6)
	if len(batches) != 3 {
		t.Fatalf("len(batches) = %d, want 3 (%#v)", len(batches), batches)
	}
	if len(batches[0]) != 2 || batches[0][0] != 0 || batches[0][1] != 1 {
		t.Fatalf("batch 0 = %#v", batches[0])
	}
	if len(batches[1]) != 1 || batches[1][0] != 2 {
		t.Fatalf("batch 1 = %#v", batches[1])
	}
	if len(batches[2]) != 2 || batches[2][0] != 3 || batches[2][1] != 4 {
		t.Fatalf("batch 2 = %#v", batches[2])
	}
}

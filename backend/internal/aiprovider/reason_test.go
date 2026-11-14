package aiprovider

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestReadableReasonKinds(t *testing.T) {
	cases := []struct {
		kind string
		want string
	}{
		{"unauthorized", "AI 服务拒绝了这个 key"},
		{"not_found", "找不到这个模型或地址"},
		{"rate_limited", "AI 服务限流"},
		{"timeout", "连接超时"},
		{"bad_response", "AI 返回的内容看不懂"},
		{"network", "连不上 AI 服务"},
		{"upstream", "AI 服务出错"},
		{"something_else", "AI 服务出错"},
	}
	for _, tc := range cases {
		err := &UpstreamError{Kind: tc.kind, Status: 500}
		if got := ReadableReason(err); got != tc.want {
			t.Errorf("ReadableReason(%q) = %q, want %q", tc.kind, got, tc.want)
		}
	}
}

func TestReadableReasonTimeoutAndUnknown(t *testing.T) {
	if got := ReadableReason(context.DeadlineExceeded); got != "连接超时" {
		t.Errorf("DeadlineExceeded = %q, want 连接超时", got)
	}
	wrapped := fmt.Errorf("call failed: %w", errors.New("upstream-said-something-private"))
	got := ReadableReason(wrapped)
	if got != "AI 服务出错" {
		t.Errorf("unknown error = %q, want AI 服务出错", got)
	}
	if strings.Contains(got, "upstream-said-something-private") {
		t.Fatalf("ReadableReason leaked upstream text: %q", got)
	}
}

package aiprovider

import (
	"context"
	"errors"
)

var upstreamReasons = map[string]string{
	"unauthorized": "AI 服务拒绝了这个 key",
	"not_found":    "找不到这个模型或地址",
	"rate_limited": "AI 服务限流",
	"timeout":      "连接超时",
	"bad_response": "AI 返回的内容看不懂",
	"network":      "连不上 AI 服务",
}

// ReadableReason maps a provider failure to a user-facing Chinese reason
// without ever leaking err.Error() or upstream response bodies.
func ReadableReason(err error) string {
	kind := "upstream"
	var upstream *UpstreamError
	switch {
	case errors.As(err, &upstream):
		kind = upstream.Kind
	case errors.Is(err, context.DeadlineExceeded):
		kind = "timeout"
	}
	if reason, ok := upstreamReasons[kind]; ok {
		return reason
	}
	return "AI 服务出错"
}

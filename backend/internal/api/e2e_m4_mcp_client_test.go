package api_test

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// The M4 MCP client helpers (M4-T10a): JSON-RPC initialize / tools/list /
// tools/call with a gy_pat_ bearer over /mcp (Streamable HTTP) and /mcp/sse,
// each round trip bounded by m4Timeout (e2e_m4_helpers_test.go).

// m4RPCError is a JSON-RPC error object.
type m4RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// m4RPCResponse is one decoded JSON-RPC response.
type m4RPCResponse struct {
	ID     any            `json:"id"`
	Result map[string]any `json:"result"`
	Error  *m4RPCError    `json:"error"`
}

// m4MCPCaller is either MCP transport: it sends one request, returns its reply.
type m4MCPCaller interface {
	rpc(t *testing.T, method string, params any) m4RPCResponse
}

// m4MCPBase holds what both transports share: a real listener (SSE needs a
// streaming connection), the bearer and the JSON-RPC id counter.
type m4MCPBase struct {
	srv    *httptest.Server
	bearer string
	nextID int
}

// m4NewMCPBase starts a listener on the production handler.
func (e *m2Env) m4NewMCPBase(t *testing.T, token string) m4MCPBase {
	t.Helper()
	srv := httptest.NewServer(e.handler)
	t.Cleanup(srv.Close)
	return m4MCPBase{srv: srv, bearer: token}
}

// post sends one JSON-RPC body with the bearer (and session header if set).
func (b *m4MCPBase) post(t *testing.T, path, session string, body []byte) (*http.Response, []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), m4Timeout)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, b.srv.URL+path, strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Authorization", "Bearer "+b.bearer)
	if session != "" {
		req.Header.Set("Mcp-Session-Id", session)
	}
	resp, err := b.srv.Client().Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp, raw
}

// request encodes one JSON-RPC request; notifications carry no id.
func (b *m4MCPBase) request(t *testing.T, method string, params any, notify bool) ([]byte, int) {
	t.Helper()
	msg := map[string]any{"jsonrpc": "2.0", "method": method}
	if params != nil {
		msg["params"] = params
	}
	id := 0
	if !notify {
		b.nextID++
		id = b.nextID
		msg["id"] = id
	}
	raw, err := json.Marshal(msg)
	if err != nil {
		t.Fatalf("marshal %s: %v", method, err)
	}
	return raw, id
}

// m4InitializeParams is the client half of the MCP handshake.
var m4InitializeParams = map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{},
	"clientInfo": map[string]any{"name": "unifold-e2e", "version": "1"}}

// m4StreamableMCP talks to /mcp (Streamable HTTP).
type m4StreamableMCP struct {
	m4MCPBase
	session string
}

// m4OpenStreamableMCP runs initialize on /mcp and keeps the Mcp-Session-Id.
func (e *m2Env) m4OpenStreamableMCP(t *testing.T, token string) *m4StreamableMCP {
	t.Helper()
	c := &m4StreamableMCP{m4MCPBase: e.m4NewMCPBase(t, token)}
	body, _ := c.request(t, "initialize", m4InitializeParams, false)
	resp, raw := c.post(t, "/mcp", "", body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("MCP initialize status = %d, body = %s", resp.StatusCode, raw)
	}
	c.session = resp.Header.Get("Mcp-Session-Id")
	if out := m4DecodeRPC(t, raw); out.Error != nil || out.Result["serverInfo"] == nil {
		t.Fatalf("MCP initialize = %s", raw)
	}
	note, _ := c.request(t, "notifications/initialized", nil, true)
	c.post(t, "/mcp", c.session, note)
	return c
}

// rpc posts one request to /mcp and decodes the JSON or SSE-framed reply.
func (c *m4StreamableMCP) rpc(t *testing.T, method string, params any) m4RPCResponse {
	t.Helper()
	body, _ := c.request(t, method, params, false)
	resp, raw := c.post(t, "/mcp", c.session, body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("MCP %s status = %d, body = %s", method, resp.StatusCode, raw)
	}
	if strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.HasPrefix(line, "data:") {
				raw = []byte(strings.TrimSpace(strings.TrimPrefix(line, "data:")))
			}
		}
	}
	return m4DecodeRPC(t, raw)
}

// m4DecodeRPC decodes one JSON-RPC response body.
func m4DecodeRPC(t *testing.T, raw []byte) m4RPCResponse {
	t.Helper()
	var out m4RPCResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode JSON-RPC %q: %v", raw, err)
	}
	return out
}

// m4SSEMCP talks to /mcp/sse: requests go to the announced endpoint, replies
// come back as "message" events on the stream.
type m4SSEMCP struct {
	m4MCPBase
	endpoint string
	body     io.ReadCloser
	messages chan m4RPCResponse
}

// m4OpenSSEMCP opens /mcp/sse, reads the endpoint event and initializes.
func (e *m2Env) m4OpenSSEMCP(t *testing.T, token string) *m4SSEMCP {
	t.Helper()
	c := &m4SSEMCP{m4MCPBase: e.m4NewMCPBase(t, token), messages: make(chan m4RPCResponse, 16)}
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, c.srv.URL+"/mcp/sse", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := c.srv.Client().Do(req)
	if err != nil {
		cancel()
		t.Fatalf("GET /mcp/sse: %v", err)
	}
	t.Cleanup(func() { cancel(); _ = resp.Body.Close() })
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /mcp/sse status = %d", resp.StatusCode)
	}
	c.body = resp.Body
	endpoint := make(chan string, 1)
	go c.read(endpoint)
	select {
	case c.endpoint = <-endpoint:
	case <-time.After(m4Timeout):
		t.Fatalf("timed out waiting for the MCP SSE endpoint event")
	}
	if out := c.rpc(t, "initialize", m4InitializeParams); out.Error != nil || out.Result["serverInfo"] == nil {
		t.Fatalf("MCP SSE initialize = %+v", out)
	}
	note, _ := c.request(t, "notifications/initialized", nil, true)
	c.post(t, c.endpoint, "", note)
	return c
}

// read splits the stream into the endpoint event and JSON-RPC messages.
func (c *m4SSEMCP) read(endpoint chan<- string) {
	defer close(c.messages)
	scanner := bufio.NewScanner(c.body)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	event := ""
	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		switch {
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:"):
			data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			if event == "endpoint" {
				endpoint <- data
				continue
			}
			var out m4RPCResponse
			if event == "message" && json.Unmarshal([]byte(data), &out) == nil {
				c.messages <- out
			}
		}
	}
}

// rpc posts to the session endpoint and waits for the reply with the same id.
func (c *m4SSEMCP) rpc(t *testing.T, method string, params any) m4RPCResponse {
	t.Helper()
	body, id := c.request(t, method, params, false)
	if resp, raw := c.post(t, c.endpoint, "", body); resp.StatusCode != http.StatusAccepted {
		t.Fatalf("MCP SSE %s status = %d, body = %s", method, resp.StatusCode, raw)
	}
	deadline := time.After(m4Timeout)
	for {
		select {
		case out, ok := <-c.messages:
			if !ok {
				t.Fatalf("MCP SSE stream closed waiting for %s", method)
			}
			if got, _ := out.ID.(float64); int(got) == id {
				return out
			}
		case <-deadline:
			t.Fatalf("timed out waiting for MCP SSE reply to %s", method)
		}
	}
}

// m4ToolResult is one tools/call result: the text of its first content block
// and, when that text is JSON, the decoded payload.
type m4ToolResult struct {
	IsError bool
	Text    string
	Payload map[string]any
}

// m4ErrorCode returns the "ERR_...:" prefix of a refused tool call.
func (r m4ToolResult) m4ErrorCode() string {
	code, _, _ := strings.Cut(r.Text, ":")
	return strings.TrimSpace(code)
}

// m4CallTool runs tools/call and fails on a JSON-RPC level error.
func m4CallTool(t *testing.T, c m4MCPCaller, name string, args map[string]any) m4ToolResult {
	t.Helper()
	out := c.rpc(t, "tools/call", map[string]any{"name": name, "arguments": args})
	if out.Error != nil {
		t.Fatalf("tools/call %s JSON-RPC error %d: %s", name, out.Error.Code, out.Error.Message)
	}
	res := m4ToolResult{}
	res.IsError, _ = out.Result["isError"].(bool)
	if content, _ := out.Result["content"].([]any); len(content) > 0 {
		first, _ := content[0].(map[string]any)
		res.Text, _ = first["text"].(string)
	}
	_ = json.Unmarshal([]byte(res.Text), &res.Payload)
	return res
}

// m4ListTools returns the tool names of tools/list.
func m4ListTools(t *testing.T, c m4MCPCaller) []string {
	t.Helper()
	out := c.rpc(t, "tools/list", map[string]any{})
	if out.Error != nil {
		t.Fatalf("tools/list error %d: %s", out.Error.Code, out.Error.Message)
	}
	tools, _ := out.Result["tools"].([]any)
	names := make([]string, 0, len(tools))
	for _, tool := range tools {
		if m, ok := tool.(map[string]any); ok {
			name, _ := m["name"].(string)
			names = append(names, name)
		}
	}
	return names
}

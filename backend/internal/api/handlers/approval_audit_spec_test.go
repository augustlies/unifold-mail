package handlers

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// These tests lock docs/openapi.yaml to the approval queue, the audit log and
// the Agent send responses (M4-T06c). They reuse the indentation walker from
// agent_token_spec_test.go.

// specResponseCodes lists the status codes of one operation, sorted.
func specResponseCodes(t *testing.T, op []string) []string {
	t.Helper()
	var got []string
	for _, line := range specBlock(t, op, "responses", 6) {
		if specIndent(line) == 8 {
			key, _, _ := strings.Cut(strings.TrimSpace(line), ":")
			got = append(got, strings.Trim(key, "'"))
		}
	}
	sort.Strings(got)
	return got
}

func specOperation(t *testing.T, lines []string, path, method string) []string {
	t.Helper()
	return specBlock(t, specBlock(t, specBlock(t, lines, "paths", 0), path, 2), method, 4)
}

// specInlineEnum reads `enum: [a, b]` from the first line containing marker.
func specInlineEnum(t *testing.T, block []string, marker string) []string {
	t.Helper()
	for _, line := range block {
		if !strings.Contains(line, marker) {
			continue
		}
		_, rest, ok := strings.Cut(line, "enum: [")
		if !ok {
			break
		}
		inner, _, _ := strings.Cut(rest, "]")
		var out []string
		for _, item := range strings.Split(inner, ",") {
			out = append(out, strings.TrimSpace(item))
		}
		sort.Strings(out)
		return out
	}
	t.Fatalf("openapi.yaml: enum for %q not found", marker)
	return nil
}

func sortedStrings(values ...string) []string {
	out := slices.Clone(values)
	sort.Strings(out)
	return out
}

func TestApprovalAuditSpecPathsMatchRoutes(t *testing.T) {
	lines := specLines(t)
	paths := specBlock(t, lines, "paths", 0)
	either := middleware.NewEitherAuthenticator(nil, nil)
	mux := http.NewServeMux()
	NewApprovalHandler(nil, either, nil, nil).RegisterProtected(mux)
	NewAuditHandler(nil, either).RegisterProtected(mux)
	cases := map[string][]string{
		"/api/v1/approvals":              {"get"},
		"/api/v1/approvals/{id}":         {"get"},
		"/api/v1/approvals/{id}/approve": {"post"},
		"/api/v1/approvals/{id}/reject":  {"post"},
		"/api/v1/audit-logs":             {"get"},
	}
	for path, methods := range cases {
		if got := specKeys(specBlock(t, paths, path, 2), 4); !slices.Equal(got, methods) {
			t.Fatalf("%s: spec methods %v, want %v", path, got, methods)
		}
		concrete := strings.Replace(path, "{id}", "apr-1", 1)
		for _, method := range methods {
			req := httptest.NewRequest(strings.ToUpper(method), concrete, nil)
			if _, pattern := mux.Handler(req); pattern != strings.ToUpper(method)+" "+path {
				t.Fatalf("%s %s: router pattern %q, spec and routes disagree", method, path, pattern)
			}
		}
	}
	for _, probe := range []struct{ method, path string }{
		{http.MethodPost, "/api/v1/approvals"},
		{http.MethodGet, "/api/v1/approvals/apr-1/approve"},
		{http.MethodDelete, "/api/v1/audit-logs"},
	} {
		if _, pattern := mux.Handler(httptest.NewRequest(probe.method, probe.path, nil)); pattern != "" {
			t.Fatalf("%s %s is routed (%q) but not in the spec", probe.method, probe.path, pattern)
		}
	}
}

func TestApprovalAuditSpecResponses(t *testing.T) {
	lines := specLines(t)
	cases := []struct {
		path, method, forbidden string
		codes, mustName         []string
	}{
		{"/api/v1/approvals", "get", ErrCodeAgentForbiddenApproval,
			[]string{"200", "400", "401", "403", "429"}, []string{"INVALID_REQUEST"}},
		{"/api/v1/approvals/{id}/approve", "post", ErrCodeAgentForbiddenApproval,
			[]string{"202", "401", "403", "404", "409", "429", "502", "503"},
			[]string{"NOT_FOUND", "ERR_APPROVAL_ALREADY_DECIDED", ErrCodeApprovalSendFailed, "CSRF"}},
		{"/api/v1/approvals/{id}/reject", "post", ErrCodeAgentForbiddenApproval,
			[]string{"200", "401", "403", "404", "409", "429"},
			[]string{"NOT_FOUND", "ERR_APPROVAL_ALREADY_DECIDED", "CSRF"}},
		{"/api/v1/audit-logs", "get", ErrCodeAgentForbiddenAuditLog,
			[]string{"200", "400", "401", "403", "429"}, []string{"INVALID_REQUEST", "limit", "offset"}},
	}
	for _, c := range cases {
		op := specOperation(t, lines, c.path, c.method)
		// 202 belongs to the send endpoint only; approve answers synchronously.
		if got := specResponseCodes(t, op); !slices.Equal(got, c.codes) {
			t.Fatalf("%s %s: responses %v, want %v", c.method, c.path, got, c.codes)
		}
		text := strings.Join(op, "\n")
		if !strings.Contains(text, "仅限人类管理员会话") || !strings.Contains(text, c.forbidden) {
			t.Fatalf("%s %s: description must state 仅限人类管理员会话 and %s", c.method, c.path, c.forbidden)
		}
		for _, name := range c.mustName {
			if !strings.Contains(text, name) {
				t.Fatalf("%s %s: spec must name %s", c.method, c.path, name)
			}
		}
	}
	list := strings.Join(specOperation(t, lines, "/api/v1/approvals", "get"), "\n")
	for _, param := range []string{"name: status", "name: limit", "name: offset"} {
		if !strings.Contains(list, param) {
			t.Fatalf("GET /api/v1/approvals must document %s", param)
		}
	}

	// The documented 403 codes are exactly what the guards return to an Agent.
	agentReq := func(method, path string) *http.Request {
		req := httptest.NewRequest(method, path, nil)
		return req.WithContext(middleware.WithAgentIdentity(req.Context(), middleware.AgentIdentity{UserID: "u1"}))
	}
	if apiErr := guardHumanReviewer(agentReq(http.MethodGet, "/api/v1/approvals")); apiErr == nil ||
		apiErr.status != http.StatusForbidden || apiErr.code != ErrCodeAgentForbiddenApproval {
		t.Fatalf("approval guard = %+v, want 403 %s", apiErr, ErrCodeAgentForbiddenApproval)
	}
	audit := NewAuditHandler(nil, nil)
	if apiErr := audit.List(httptest.NewRecorder(), agentReq(http.MethodGet, "/api/v1/audit-logs")); apiErr == nil ||
		apiErr.status != http.StatusForbidden || apiErr.code != ErrCodeAgentForbiddenAuditLog {
		t.Fatalf("audit guard = %+v, want 403 %s", apiErr, ErrCodeAgentForbiddenAuditLog)
	}
}

func TestApprovalAuditSpecSchemasMatchStructs(t *testing.T) {
	lines := specLines(t)

	viewFields := jsonFields(reflect.TypeOf(approvalView{}))
	assertSameFields(t, "OutboundApproval", schemaProps(t, lines, "OutboundApproval"), viewFields)
	assertSameFields(t, "OutboundApproval.required",
		specFlowList(t, schemaBlock(t, lines, "OutboundApproval"), "required", 6), viewFields)
	approval := schemaBlock(t, lines, "OutboundApproval")
	accountLine := strings.Join(specBlock(t, approval, "properties", 6), "\n")
	for _, field := range jsonFields(reflect.TypeOf(approvalAccount{})) {
		if !strings.Contains(accountLine, field+": {type: string}") {
			t.Fatalf("OutboundApproval.from_account must document %s", field)
		}
	}
	text := strings.Join(approval, "\n")
	for _, banned := range []string{"token_hash:", "body_text:", "body_html:"} {
		if strings.Contains(text, banned) {
			t.Fatalf("OutboundApproval documents %s", banned)
		}
	}
	item := strings.Join(schemaBlock(t, lines, "ApprovalListItem"), "\n")
	if !strings.Contains(item, "$ref: '#/components/schemas/OutboundApproval'") {
		t.Fatal("ApprovalListItem must reuse OutboundApproval")
	}

	entryFields := jsonFields(reflect.TypeOf(repository.AuditEntry{}))
	assertSameFields(t, "AuditLogEntry", schemaProps(t, lines, "AuditLogEntry"), entryFields)
	assertSameFields(t, "AuditLogEntry.required",
		specFlowList(t, schemaBlock(t, lines, "AuditLogEntry"), "required", 6), entryFields)
	entry := schemaBlock(t, lines, "AuditLogEntry")
	assertSameFields(t, "AuditLogEntry.actor_type", specInlineEnum(t, entry, "actor_type:"),
		sortedStrings(repository.ActorUser, repository.ActorAgentToken, repository.ActorSystem))
	if !strings.Contains(strings.Join(entry, "\n"), "已脱敏") {
		t.Fatal("AuditLogEntry.detail_json must be marked as a redacted summary")
	}
	// The list wrappers are one-line flow mappings.
	schemas := strings.Join(specBlock(t, lines, "schemas", 2), "\n")
	for _, want := range []string{
		"    AuditLogList: {type: object, required: [audit_logs, limit, offset]",
		"    ApprovalList: {type: object, required: [approvals]",
	} {
		if !strings.Contains(schemas, want) {
			t.Fatalf("schemas must contain %q to match the handler response", want)
		}
	}
}

func TestApprovalAuditSpecStatusAndEvents(t *testing.T) {
	lines := specLines(t)
	statuses := sortedStrings(repository.ApprovalStatusPending, repository.ApprovalStatusApprovedSent,
		repository.ApprovalStatusRejected, repository.ApprovalStatusFailed, repository.ApprovalStatusAutoSent)
	schemas := specBlock(t, lines, "schemas", 2)
	got := specInlineEnum(t, schemas, "ApprovalStatus: {type: string")
	assertSameFields(t, "ApprovalStatus", got, statuses)
	for _, status := range statuses {
		if !repository.ValidApprovalStatus(status) {
			t.Fatalf("repository rejects documented status %q", status)
		}
	}
	if repository.ValidApprovalStatus("approved") {
		t.Fatal("repository accepts an undocumented status")
	}

	frame := schemaBlock(t, lines, "EventFrame")
	assertSameFields(t, "EventFrame.type", specInlineEnum(t, frame, "type: {type: string"),
		sortedStrings(events.TypeMessageNew, events.TypeMessageUpdated, events.TypeAccountStatus,
			events.TypeApprovalPending, TypeApprovalApproved, TypeApprovalRejected, TypeApprovalFailed,
			events.TypeResyncRequired))
}

func TestSendSpecAgentResponses(t *testing.T) {
	lines := specLines(t)
	op := specOperation(t, lines, "/api/v1/messages/send", "post")
	if got := specResponseCodes(t, op); !slices.Equal(got,
		[]string{"200", "202", "400", "401", "403", "404", "422", "429", "503"}) {
		t.Fatalf("POST /api/v1/messages/send responses %v", got)
	}
	text := strings.Join(op, "\n")
	for _, name := range []string{"ERR_DAILY_SEND_LIMIT_EXCEEDED", "RATE_LIMITED", AgentSendStatusPending,
		ErrCodeBodyMismatch, middleware.ErrCodeAgentForbiddenPermission, "SendPendingEnvelope", "DailyLimitErrorEnvelope"} {
		if !strings.Contains(text, name) {
			t.Fatalf("POST /api/v1/messages/send must name %s", name)
		}
	}
	schemas := strings.Join(specBlock(t, lines, "schemas", 2), "\n")
	for _, want := range []string{
		"SendPendingPayload: {type: object, additionalProperties: false, required: [status, approval_id], " +
			"properties: {status: {type: string, const: " + AgentSendStatusPending + "}",
		"limit: {type: integer", "used: {type: integer",
	} {
		if !strings.Contains(schemas, want) {
			t.Fatalf("schemas must contain %q", want)
		}
	}
	result := schemaProps(t, lines, "SendResultPayload")
	for _, field := range []string{"approval_id", "status"} {
		if !slices.Contains(result, field) {
			t.Fatalf("SendResultPayload must document the agent field %s", field)
		}
	}
}

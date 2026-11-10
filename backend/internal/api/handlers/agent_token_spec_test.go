package handlers

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// These tests lock docs/openapi.yaml to the agent token implementation
// (M4-T06b). The spec is read as plain text with an indentation walker so no
// YAML dependency is needed; the agent token blocks are written in block
// style on purpose.

func specLines(t *testing.T) []string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "docs", "openapi.yaml"))
	if err != nil {
		t.Fatalf("read openapi.yaml: %v", err)
	}
	return strings.Split(string(raw), "\n")
}

func specIndent(line string) int {
	return len(line) - len(strings.TrimLeft(line, " "))
}

// specBlock returns the lines nested under the key `header` at indent within
// lines (the header line itself excluded).
func specBlock(t *testing.T, lines []string, header string, indent int) []string {
	t.Helper()
	want := strings.Repeat(" ", indent) + header + ":"
	for i, line := range lines {
		if strings.TrimRight(line, " ") != want {
			continue
		}
		end := i + 1
		for end < len(lines) && (strings.TrimSpace(lines[end]) == "" || specIndent(lines[end]) > indent) {
			end++
		}
		return lines[i+1 : end]
	}
	t.Fatalf("openapi.yaml: block %q at indent %d not found", header, indent)
	return nil
}

// specKeys lists the mapping keys found exactly at indent.
func specKeys(block []string, indent int) []string {
	var keys []string
	for _, line := range block {
		if specIndent(line) != indent || strings.TrimSpace(line) == "" {
			continue
		}
		key, _, ok := strings.Cut(strings.TrimSpace(line), ":")
		if ok && !strings.HasPrefix(key, "-") {
			keys = append(keys, strings.Trim(key, `'"`))
		}
	}
	sort.Strings(keys)
	return keys
}

// specFlowList parses `key: [a, b]` at indent inside block.
func specFlowList(t *testing.T, block []string, key string, indent int) []string {
	t.Helper()
	prefix := strings.Repeat(" ", indent) + key + ": ["
	for _, line := range block {
		if strings.HasPrefix(line, prefix) {
			inner := strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(line), key+": ["), "]")
			var out []string
			for _, item := range strings.Split(inner, ",") {
				out = append(out, strings.TrimSpace(item))
			}
			sort.Strings(out)
			return out
		}
	}
	t.Fatalf("openapi.yaml: %q not found", key)
	return nil
}

func schemaBlock(t *testing.T, lines []string, name string) []string {
	t.Helper()
	return specBlock(t, specBlock(t, lines, "schemas", 2), name, 4)
}

func schemaProps(t *testing.T, lines []string, name string) []string {
	t.Helper()
	return specKeys(specBlock(t, schemaBlock(t, lines, name), "properties", 6), 8)
}

// jsonFields lists the json names of a struct, flattening embedded pointers
// the way encoding/json does and skipping json:"-".
func jsonFields(typ reflect.Type) []string {
	if typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	var out []string
	for i := 0; i < typ.NumField(); i++ {
		field := typ.Field(i)
		tag := strings.Split(field.Tag.Get("json"), ",")[0]
		if field.Anonymous && tag == "" {
			out = append(out, jsonFields(field.Type)...)
			continue
		}
		if tag != "-" && tag != "" {
			out = append(out, tag)
		}
	}
	sort.Strings(out)
	return out
}

func assertSameFields(t *testing.T, what string, spec, impl []string) {
	t.Helper()
	if !slices.Equal(spec, impl) {
		t.Fatalf("%s: spec fields %v, implementation fields %v", what, spec, impl)
	}
}

func TestAgentTokenSpecPathsMatchRoutes(t *testing.T) {
	lines := specLines(t)
	paths := specBlock(t, lines, "paths", 0)
	cases := map[string][]string{
		"/api/v1/agent-tokens":      {"get", "post"},
		"/api/v1/agent-tokens/{id}": {"delete", "patch"},
	}
	mux := http.NewServeMux()
	NewAgentTokenHandler(nil, middleware.NewEitherAuthenticator(nil, nil)).RegisterProtected(mux)
	for path, methods := range cases {
		block := specBlock(t, paths, path, 2)
		if got := specKeys(block, 4); !slices.Equal(got, methods) {
			t.Fatalf("%s: spec methods %v, want %v", path, got, methods)
		}
		concrete := strings.Replace(path, "{id}", "tok-1", 1)
		for _, method := range methods {
			req := httptest.NewRequest(strings.ToUpper(method), concrete, nil)
			if _, pattern := mux.Handler(req); pattern != strings.ToUpper(method)+" "+path {
				t.Fatalf("%s %s: router pattern %q, spec and routes disagree", method, path, pattern)
			}
		}
	}
	// A method the spec does not list must not be routed either.
	if _, pattern := mux.Handler(httptest.NewRequest(http.MethodPut, "/api/v1/agent-tokens/tok-1", nil)); pattern != "" {
		t.Fatalf("PUT is routed (%q) but not in the spec", pattern)
	}
}

func TestAgentTokenSpecErrorCodes(t *testing.T) {
	lines := specLines(t)
	paths := specBlock(t, lines, "paths", 0)
	ops := map[string][]string{
		"get":    {"'200'", "'401'", "'403'", "'429'"},
		"post":   {"'201'", "'400'", "'401'", "'403'", "'429'"},
		"patch":  {"'200'", "'400'", "'401'", "'403'", "'404'", "'429'"},
		"delete": {"'200'", "'401'", "'403'", "'404'", "'429'"},
	}
	for method, codes := range ops {
		path := "/api/v1/agent-tokens"
		if method == "patch" || method == "delete" {
			path += "/{id}"
		}
		op := specBlock(t, specBlock(t, paths, path, 2), method, 4)
		text := strings.Join(op, "\n")
		responses := specBlock(t, op, "responses", 6)
		var got []string
		for _, line := range responses {
			if specIndent(line) == 8 {
				key, _, _ := strings.Cut(strings.TrimSpace(line), ":")
				got = append(got, key)
			}
		}
		sort.Strings(got)
		if !slices.Equal(got, codes) {
			t.Fatalf("%s %s: responses %v, want %v", method, path, got, codes)
		}
		if !strings.Contains(text, ErrCodeAgentForbiddenTokenAdmin) || !strings.Contains(text, "仅限人类会话") {
			t.Fatalf("%s %s: description must state 仅限人类会话 and %s", method, path, ErrCodeAgentForbiddenTokenAdmin)
		}
		if method != "get" && !strings.Contains(text, "CSRF") {
			t.Fatalf("%s %s: unsafe method must take the CSRF header", method, path)
		}
		if slices.Contains(codes, "'404'") && !strings.Contains(text, "NOT_FOUND") {
			t.Fatalf("%s %s: 404 must name NOT_FOUND", method, path)
		}
		if slices.Contains(codes, "'400'") && !strings.Contains(text, "INVALID_REQUEST") {
			t.Fatalf("%s %s: 400 must name INVALID_REQUEST", method, path)
		}
	}

	// The documented 403 code is exactly what the guard returns to an Agent.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/agent-tokens", nil)
	req = req.WithContext(middleware.WithAgentIdentity(req.Context(), middleware.AgentIdentity{UserID: "u1"}))
	apiErr := guardHumanTokenAdmin(req)
	if apiErr == nil || apiErr.status != http.StatusForbidden || apiErr.code != ErrCodeAgentForbiddenTokenAdmin {
		t.Fatalf("guard = %+v, want 403 %s", apiErr, ErrCodeAgentForbiddenTokenAdmin)
	}
}

func TestAgentTokenSpecSchemasMatchStructs(t *testing.T) {
	lines := specLines(t)

	tokenFields := jsonFields(reflect.TypeOf(repository.AgentToken{}))
	assertSameFields(t, "AgentToken", schemaProps(t, lines, "AgentToken"), tokenFields)
	assertSameFields(t, "AgentToken.required",
		specFlowList(t, schemaBlock(t, lines, "AgentToken"), "required", 6), tokenFields)
	assertSameFields(t, "CreateAgentTokenRequest", schemaProps(t, lines, "CreateAgentTokenRequest"),
		jsonFields(reflect.TypeOf(createAgentTokenRequest{})))
	assertSameFields(t, "UpdateAgentTokenRequest", schemaProps(t, lines, "UpdateAgentTokenRequest"),
		jsonFields(reflect.TypeOf(updateAgentTokenRequest{})))

	// token_hash must never be documented anywhere in the agent token schemas.
	for _, name := range []string{"AgentToken", "CreateAgentTokenRequest", "UpdateAgentTokenRequest", "CreateAgentTokenResponse"} {
		if strings.Contains(strings.Join(schemaBlock(t, lines, name), "\n"), "token_hash:") {
			t.Fatalf("%s documents token_hash", name)
		}
	}

	// The create response is AgentToken plus the one-time plaintext token,
	// matching createdAgentTokenView.
	created := strings.Join(schemaBlock(t, lines, "CreateAgentTokenResponse"), "\n")
	if !strings.Contains(created, "$ref: '#/components/schemas/AgentToken'") ||
		!strings.Contains(created, "required: [token]") || !strings.Contains(created, "token: {type: string") {
		t.Fatalf("CreateAgentTokenResponse must be AgentToken + required token:\n%s", created)
	}
	view := jsonFields(reflect.TypeOf(createdAgentTokenView{}))
	want := append(slices.Clone(tokenFields), "token")
	sort.Strings(want)
	assertSameFields(t, "createdAgentTokenView", want, view)

	required := specFlowList(t, schemaBlock(t, lines, "CreateAgentTokenRequest"), "required", 6)
	assertSameFields(t, "CreateAgentTokenRequest.required", required, []string{"name", "permission_level"})
}

func TestAgentTokenSpecValueRules(t *testing.T) {
	lines := specLines(t)
	enum := "enum: [" + strings.Join([]string{repository.AgentPermissionRead,
		repository.AgentPermissionOrganize, repository.AgentPermissionSend}, ", ") + "]"
	for _, name := range []string{"AgentToken", "CreateAgentTokenRequest", "UpdateAgentTokenRequest"} {
		block := schemaBlock(t, lines, name)
		text := strings.Join(block, "\n")
		if !strings.Contains(text, "permission_level: {type: string, "+enum+"}") {
			t.Fatalf("%s: permission_level must be %s", name, enum)
		}
		if !strings.Contains(text, "daily_send_limit: {type: integer, minimum: 0") {
			t.Fatalf("%s: daily_send_limit must be a non-negative integer", name)
		}
		if !strings.Contains(text, "allowed_account_ids: {type: array") || !strings.Contains(text, "items: {type: string}") {
			t.Fatalf("%s: allowed_account_ids must be a string array", name)
		}
	}
	create := strings.Join(schemaBlock(t, lines, "CreateAgentTokenRequest"), "\n")
	if !strings.Contains(create, "require_send_approval: {type: boolean, default: true") {
		t.Fatal("CreateAgentTokenRequest.require_send_approval must default to true")
	}
	if !strings.Contains(create, `["*"]`) {
		t.Fatal(`CreateAgentTokenRequest.allowed_account_ids must document ["*"]`)
	}
	update := strings.Join(schemaBlock(t, lines, "UpdateAgentTokenRequest"), "\n")
	if !strings.Contains(update, "allowed_account_ids: {type: array, minItems: 1") ||
		!strings.Contains(update, "minProperties: 1") {
		t.Fatal("UpdateAgentTokenRequest must reject an empty list and an empty body")
	}
}

package api

import (
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/mcpserver"
)

// mountAgentRoutes builds and registers the handlers whose routes AI Agent
// tokens can reach next to human sessions. Every route here goes through the
// human-or-agent authenticator, so an Agent hitting a human-only endpoint
// gets the endpoint's own 403 instead of a bare 401. Later M4 cards
// (agent-tokens, /mcp, /mcp/sse) construct and register their handlers here.
func mountAgentRoutes(mux *http.ServeMux, app *appRoutes) {
	// GET /api/v1/approvals and POST /api/v1/approvals/{id}/approve|reject;
	// guardHumanReviewer turns every Agent call into 403
	// ERR_AGENT_FORBIDDEN_APPROVAL and audits it (actor_type=agent_token).
	// /approve sends through the shared core.
	var auditor *middleware.AgentAuditor
	if app.Repo != nil { // a typed nil Repo must not become a non-nil writer
		auditor = &middleware.AgentAuditor{Repo: app.Repo}
	}
	approvalHandler := handlers.NewApprovalHandler(app.Repo, app.Either, app.Events, auditor)
	approvalHandler.Sender = app.SendCore
	approvalHandler.RegisterProtected(mux)
	app.ApprovalHandler = approvalHandler

	// GET/POST /api/v1/agent-tokens; guardHumanTokenAdmin turns every Agent
	// call into 403 ERR_AGENT_FORBIDDEN_TOKEN_ADMIN.
	handlers.NewAgentTokenHandler(app.Repo, app.Either).RegisterProtected(mux)

	// /mcp (Streamable HTTP), /mcp/sse and its /mcp/message endpoint: gy_pat_
	// tokens only. Later MCP cards only touch the mcpserver package.
	mcp, err := mcpserver.New(mcpDeps(app))
	if err != nil {
		panic(err) // Repo and Either.Agent are always wired by mountAppRoutes
	}
	perToken := middleware.NewGeneralLimiter()
	perIP := middleware.NewLimiter(middleware.MCPIPRequestsPerMinute, 0, 0)
	limitMCP := func(h http.Handler) http.Handler {
		return perIP.Middleware(perToken.KeyedMiddleware(middleware.AgentTokenRateKey)(h))
	}
	mux.Handle(mcpserver.PathStreamable, limitMCP(mcp.StreamableHandler()))
	mux.Handle("GET "+mcpserver.PathSSE, limitMCP(mcp.SSEHandler()))
	mux.Handle("POST "+mcpserver.PathSSEMessage, limitMCP(mcp.SSEMessageHandler()))
}

// mcpDeps assembles the MCP tool dependencies once from the shared services.
// Handlers left unset (route tests build a partial appRoutes) leave the
// matching dependency nil.
func mcpDeps(app *appRoutes) mcpserver.Deps {
	// Typed nil pointers must not become non-nil interfaces.
	deps := mcpserver.Deps{Hub: app.Events}
	if app.Repo != nil {
		deps.Repo = app.Repo
	}
	if app.SendCore != nil {
		deps.AgentSender = app.SendCore
	}
	if app.Either != nil {
		deps.Auth = app.Either.Agent
	}
	if app.MessageHandler != nil {
		deps.Reader, deps.Searcher = app.MessageHandler.Reader, app.MessageHandler.Searcher
	}
	if app.ActionHandler != nil {
		deps.Wake = app.ActionHandler.Wake
	}
	return deps
}

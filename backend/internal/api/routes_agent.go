package api

import (
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
)

// mountAgentRoutes builds and registers the handlers whose routes AI Agent
// tokens can reach next to human sessions. Every route here goes through the
// human-or-agent authenticator, so an Agent hitting a human-only endpoint
// gets the endpoint's own 403 instead of a bare 401. Later M4 cards
// (agent-tokens, /mcp, /mcp/sse) construct and register their handlers here.
func mountAgentRoutes(mux *http.ServeMux, app *appRoutes) {
	// GET /api/v1/approvals and POST /api/v1/approvals/{id}/approve|reject;
	// guardHumanReviewer turns every Agent call into 403
	// ERR_AGENT_FORBIDDEN_APPROVAL. /approve sends through the shared core.
	approvalHandler := handlers.NewApprovalHandler(app.Repo, app.Either, app.Events)
	approvalHandler.Sender = app.SendCore
	approvalHandler.RegisterProtected(mux)
	app.ApprovalHandler = approvalHandler

	// GET/POST /api/v1/agent-tokens; guardHumanTokenAdmin turns every Agent
	// call into 403 ERR_AGENT_FORBIDDEN_TOKEN_ADMIN.
	handlers.NewAgentTokenHandler(app.Repo, app.Either).RegisterProtected(mux)
}

package api

import (
	"net/http"
)

// mountAgentRoutes registers the routes that AI Agent tokens can reach next to
// human sessions. Every route here goes through the human-or-agent
// authenticator, so an Agent hitting a human-only endpoint gets the
// endpoint's own 403 instead of a bare 401. Later M4 cards (agent-tokens,
// /mcp, /mcp/sse) add their routes here too.
func mountAgentRoutes(mux *http.ServeMux, app *appRoutes) {
	// The ApprovalHandler is built in mountAppRoutes with the shared send core
	// and app.Either; this mounts GET /api/v1/approvals and
	// POST /api/v1/approvals/{id}/approve|reject. guardHumanReviewer turns
	// every Agent call into 403 ERR_AGENT_FORBIDDEN_APPROVAL.
	if app.ApprovalHandler.Auth == nil {
		app.ApprovalHandler.Auth = app.Either
	}
	app.ApprovalHandler.RegisterProtected(mux)
}

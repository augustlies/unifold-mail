package middleware

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// agentTouchTimeout bounds the detached last_used_at update so a slow database
// can never pile up goroutines on the 1 vCPU / 1GB target.
const agentTouchTimeout = 5 * time.Second

// AgentIdentity is the resolved caller of a gy_pat_ token. It is injected into
// the request context by AgentAuthenticator.Middleware and read back by the
// scope guards, the send handler and the MCP server.
type AgentIdentity struct {
	UserID              string
	TokenID             string
	PermissionLevel     string
	AllowedAccountIDs   []string
	RequireSendApproval bool
	DailySendLimit      int
	IPAddress           string
}

// AllowsAllAccounts reports whether the token may reach every mailbox.
func (a AgentIdentity) AllowsAllAccounts() bool {
	for _, id := range a.AllowedAccountIDs {
		if strings.TrimSpace(id) == "*" {
			return true
		}
	}
	return false
}

type agentIdentityKey struct{}

// AgentFromContext returns the Agent identity of an HTTP request, if any.
func AgentFromContext(r *http.Request) (AgentIdentity, bool) {
	if r == nil {
		return AgentIdentity{}, false
	}
	return AgentFromCtx(r.Context())
}

// AgentFromCtx returns the Agent identity carried by ctx. MCP tools only have a
// context, so every guard must be reachable through this helper.
func AgentFromCtx(ctx context.Context) (AgentIdentity, bool) {
	if ctx == nil {
		return AgentIdentity{}, false
	}
	id, ok := ctx.Value(agentIdentityKey{}).(AgentIdentity)
	return id, ok
}

// WithAgentIdentity stores an Agent identity in ctx. It exists so the MCP
// server can reuse the same guards as the HTTP routes.
func WithAgentIdentity(ctx context.Context, id AgentIdentity) context.Context {
	return context.WithValue(ctx, agentIdentityKey{}, id)
}

// AgentAuthenticator validates AI Agent access tokens. It is deliberately
// separate from Authenticator: the human middleware treats every Bearer as a
// JWT, so a gy_pat_ token must never reach it.
type AgentAuthenticator struct {
	Repo *repository.Repository
	Now  func() time.Time
	// TouchTimeout bounds the detached last_used_at update.
	TouchTimeout time.Duration
}

// NewAgentAuthenticator wires the production defaults.
func NewAgentAuthenticator(repo *repository.Repository) *AgentAuthenticator {
	return &AgentAuthenticator{Repo: repo, Now: time.Now, TouchTimeout: agentTouchTimeout}
}

// Middleware authenticates Authorization: Bearer gy_pat_<token>. Requests
// without that prefix are passed through untouched so the human session
// middleware can handle them.
func (a *AgentAuthenticator) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := bearerToken(r)
		if !strings.HasPrefix(raw, repository.AgentTokenPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		agent, err := a.authenticate(r.Context(), raw)
		if err != nil {
			// Revoked, expired and unknown tokens share one answer so the
			// response never reveals which of the three happened.
			WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "invalid or expired agent token")
			return
		}
		agent.IPAddress = ClientIP(r)
		a.touchLastUsed(agent)
		// withIdentity keeps middleware.UserID(r) working for Agent calls, so
		// existing handlers need no caller-type branch.
		req := withIdentity(r, identity{userID: agent.UserID})
		next.ServeHTTP(w, req.WithContext(WithAgentIdentity(req.Context(), agent)))
	})
}

// authenticate resolves the plaintext token and enforces revocation and expiry.
func (a *AgentAuthenticator) authenticate(ctx context.Context, raw string) (AgentIdentity, error) {
	token, err := a.Repo.AgentTokenByHash(ctx, hashToken(raw))
	if err != nil {
		return AgentIdentity{}, err
	}
	if token.RevokedAt > 0 {
		return AgentIdentity{}, ErrUnauthorized
	}
	if token.ExpiresAt > 0 && token.ExpiresAt <= a.now().UnixMilli() {
		return AgentIdentity{}, ErrUnauthorized
	}
	return AgentIdentity{
		UserID:              token.UserID,
		TokenID:             token.ID,
		PermissionLevel:     token.PermissionLevel,
		AllowedAccountIDs:   append([]string(nil), token.AllowedAccountIDs...),
		RequireSendApproval: token.RequireSendApproval,
		DailySendLimit:      token.DailySendLimit,
	}, nil
}

// touchLastUsed records the use on a detached context: the request may be
// cancelled the moment the handler returns, and the update must still land.
func (a *AgentAuthenticator) touchLastUsed(id AgentIdentity) {
	timeout := a.TouchTimeout
	if timeout <= 0 {
		timeout = agentTouchTimeout
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		_ = a.Repo.TouchAgentTokenLastUsed(ctx, id.UserID, id.TokenID)
	}()
}

func (a *AgentAuthenticator) now() time.Time {
	if a.Now == nil {
		return time.Now()
	}
	return a.Now()
}

package middleware

import (
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// EitherAuthenticator accepts both human sessions (cookie or mobile JWT) and
// AI Agent gy_pat_ tokens on the same route (M4-T01f). Routes that must stay
// human-only keep using Authenticator.Middleware directly.
type EitherAuthenticator struct {
	Human *Authenticator
	Agent *AgentAuthenticator
}

// NewEitherAuthenticator wires the production defaults.
func NewEitherAuthenticator(human *Authenticator, agent *AgentAuthenticator) *EitherAuthenticator {
	return &EitherAuthenticator{Human: human, Agent: agent}
}

// Middleware resolves the caller. A gy_pat_ Bearer goes through the Agent
// authenticator; everything else (including no Bearer at all) is handed to the
// human session middleware unchanged. An invalid gy_pat_ token does not lock
// the caller out: a valid human cookie session still authenticates the
// request, and only when both paths fail is the request rejected with 401.
func (e *EitherAuthenticator) Middleware(next http.Handler) http.Handler {
	human := e.Human.Middleware(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := bearerToken(r)
		if !strings.HasPrefix(raw, repository.AgentTokenPrefix) {
			human.ServeHTTP(w, r)
			return
		}
		agent, err := e.Agent.authenticate(r.Context(), raw)
		if err == nil {
			agent.IPAddress = ClientIP(r)
			e.Agent.touchLastUsed(agent)
			req := withIdentity(r, identity{userID: agent.UserID})
			next.ServeHTTP(w, req.WithContext(WithAgentIdentity(req.Context(), agent)))
			return
		}
		// Unknown, revoked or expired agent token: fall back to the human
		// session. The Bearer header is dropped so the human middleware does
		// not mistake it for a mobile JWT and answer 401 prematurely.
		fallback := r.Clone(r.Context())
		fallback.Header.Del("Authorization")
		human.ServeHTTP(w, fallback)
	})
}

// CurrentUserID returns the authenticated caller's user id for both human
// sessions and Agent tokens. Downstream handlers never need to branch on the
// caller type to learn who owns the data.
func CurrentUserID(r *http.Request) string { return UserID(r) }

// IsAgentCall reports whether the request was authenticated with an Agent
// token. Guards such as "an Agent must never approve its own outbound email"
// (M4-T03c) and "only humans may manage tokens" (M4-T04a) rely on it.
func IsAgentCall(r *http.Request) bool {
	_, ok := AgentFromContext(r)
	return ok
}

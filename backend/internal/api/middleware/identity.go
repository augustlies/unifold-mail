package middleware

import (
	"context"
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type identity struct {
	userID    string
	role      string
	sessionID string
}

type identityKey struct{}

func UserID(r *http.Request) string { return identityOf(r).userID }

func Role(r *http.Request) string { return identityOf(r).role }

func SessionID(r *http.Request) string { return identityOf(r).sessionID }

func IsAdmin(r *http.Request) bool { return identityOf(r).role == repository.RoleAdmin }

func identityOf(r *http.Request) identity {
	id, _ := r.Context().Value(identityKey{}).(identity)
	return id
}

func withIdentity(r *http.Request, id identity) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), identityKey{}, id))
}

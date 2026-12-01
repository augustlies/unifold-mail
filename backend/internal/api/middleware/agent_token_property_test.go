package middleware

import (
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/quick"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Property-based tests for Agent token authentication and scope checks. Inputs
// derive from a seed (printed on failure) and quick runs with a fixed Rand, so
// the file is deterministic.

const pbtSeed = 20260131

func pbtCheck(t *testing.T, name string, maxCount int, prop any) {
	t.Helper()
	cfg := &quick.Config{MaxCount: maxCount, Rand: rand.New(rand.NewSource(pbtSeed))}
	if err := quick.Check(prop, cfg); err != nil {
		t.Errorf("%s: %v", name, err)
	}
}

func pick[T any](r *rand.Rand, items []T) T { return items[r.Intn(len(items))] }

const base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

func randomChars(r *rand.Rand, alphabet string, n int) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = alphabet[r.Intn(len(alphabet))]
	}
	return string(b)
}

// mutateToken returns a string that differs from token by one edit: a changed,
// inserted, deleted or swapped character, a truncation, an extension, a case
// flip of the secret part, or a fresh random secret.
func mutateToken(r *rand.Rand, token string) string {
	const junk = base62 + "-_=+/ .:;!\x00\u00e9"
	runes := []rune(token)
	switch r.Intn(8) {
	case 0: // change one character
		i := r.Intn(len(runes))
		old := runes[i]
		for runes[i] == old {
			runes[i] = rune(junk[r.Intn(len(junk))])
		}
	case 1: // insert one character
		i := r.Intn(len(runes) + 1)
		runes = append(runes[:i], append([]rune{rune(junk[r.Intn(len(junk))])}, runes[i:]...)...)
	case 2: // delete one character
		i := r.Intn(len(runes))
		runes = append(runes[:i], runes[i+1:]...)
	case 3: // swap two neighbouring different characters
		for tries := 0; tries < 50; tries++ {
			i := r.Intn(len(runes) - 1)
			if runes[i] != runes[i+1] {
				runes[i], runes[i+1] = runes[i+1], runes[i]
				break
			}
		}
	case 4: // truncate
		runes = runes[:r.Intn(len(runes))]
	case 5: // extend
		runes = append(runes, []rune(randomChars(r, junk, 1+r.Intn(8)))...)
	case 6: // flip the case of the secret
		prefix := len(repository.AgentTokenPrefix)
		for i := prefix; i < len(runes); i++ {
			if c := runes[i]; c >= 'a' && c <= 'z' {
				runes[i] = c - 32
			} else if c >= 'A' && c <= 'Z' {
				runes[i] = c + 32
			}
		}
	default: // fresh secret of the right shape
		return repository.AgentTokenPrefix + randomChars(r, base62, 32)
	}
	return string(runes)
}

// P-TOKEN-1: no forged or mutated token authenticates. A token that still
// starts with gy_pat_ is answered 401 without reaching the handler; one that
// does not is passed to the human middleware and never carries an Agent
// identity. The genuine token keeps working throughout.
func TestPropertyForgedAndMutatedTokensNeverAuthenticate(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "pbt-owner")
	genuine := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "genuine", PermissionLevel: repository.AgentPermissionSend,
	})
	auth := NewAgentAuthenticator(repo)

	probe := &agentProbe{}
	if rec := serveAgent(t, auth, probe, "Bearer "+genuine.Plaintext); rec.Code != http.StatusNoContent || !probe.found {
		t.Fatalf("genuine token rejected: %d", rec.Code)
	}

	pbtCheck(t, "mutated tokens", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var candidate string
		if r.Intn(3) == 0 {
			candidate = repository.AgentTokenPrefix + randomChars(r, base62, r.Intn(64))
		} else {
			candidate = mutateToken(r, genuine.Plaintext)
		}
		if strings.TrimSpace(candidate) == genuine.Plaintext {
			return true // the edit was only outer whitespace, which the header parser trims by design
		}
		p := &agentProbe{}
		rec := serveAgent(t, auth, p, "Bearer "+candidate)
		if p.found {
			t.Logf("identity injected for %q", candidate)
			return false
		}
		if strings.HasPrefix(strings.TrimSpace(candidate), repository.AgentTokenPrefix) &&
			(rec.Code != http.StatusUnauthorized || p.called) {
			t.Logf("%q: status %d, handler called %v; want 401 without reaching the handler", candidate, rec.Code, p.called)
			return false
		}
		return true
	})

	probe = &agentProbe{}
	if rec := serveAgent(t, auth, probe, "Bearer "+genuine.Plaintext); rec.Code != http.StatusNoContent || !probe.found {
		t.Fatalf("genuine token rejected after the property run: %d", rec.Code)
	}
}

// P-TOKEN-2: arbitrary Authorization header values never panic, never inject an
// Agent identity, and bearerToken returns exactly the trimmed remainder after a
// case-insensitive "Bearer " (or "" for any other scheme).
func TestPropertyAuthorizationHeaderParsing(t *testing.T) {
	repo := newAgentTestRepo(t)
	auth := NewAgentAuthenticator(repo)
	schemes := []string{"Bearer ", "bearer ", "BEARER ", "Basic ", "Bearer", "Token ", "", "Bearer\t"}
	pbtCheck(t, "header parsing", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		raw := make([]byte, r.Intn(64))
		r.Read(raw)
		value := pick(r, schemes) + strings.NewReplacer("\r", "", "\n", "").Replace(string(raw))
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		req.Header["Authorization"] = []string{value}

		want := ""
		if len(value) > len("Bearer ") && strings.EqualFold(value[:len("Bearer ")], "Bearer ") {
			want = strings.TrimSpace(value[len("Bearer "):])
		}
		if got := bearerToken(req); got != want {
			t.Logf("bearerToken(%q) = %q, want %q", value, got, want)
			return false
		}
		p := &agentProbe{}
		rec := httptest.NewRecorder()
		auth.Middleware(p.handler()).ServeHTTP(rec, req)
		return !p.found
	})
}

// P-TOKEN-3: hashing is a pure, injective-in-practice, 64-hex function that
// agrees between the middleware and the repository, and never contains the
// plaintext.
func TestPropertyTokenHashing(t *testing.T) {
	pbtCheck(t, "hashing", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		a := repository.AgentTokenPrefix + randomChars(r, base62, 32)
		b := mutateToken(r, a)
		ha, hb := hashToken(a), hashToken(b)
		return ha == repository.HashAgentToken(a) && len(ha) == 64 && !strings.Contains(ha, a) &&
			hashToken(a) == ha && (a == b || ha != hb)
	})
}

// P-TOKEN-4: a token authenticates exactly when it is not revoked and not
// expired at the authenticator's clock (expiry instant itself is expired);
// tokens without expiry never expire.
func TestPropertyRevocationAndExpiryDecideAuthentication(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "pbt-owner")
	auth := NewAgentAuthenticator(repo)
	pbtCheck(t, "revoked/expired", 60, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		base := time.Now()
		ttl := time.Hour + time.Duration(r.Intn(1000))*time.Second
		noExpiry := r.Intn(4) == 0
		in := repository.NewAgentToken{Name: "t", PermissionLevel: repository.AgentPermissionRead}
		if !noExpiry {
			in.ExpiresAt = base.Add(ttl).UnixMilli()
		}
		created := issueAgentToken(t, repo, user.ID, in)
		revoked := r.Intn(3) == 0
		if revoked {
			if err := repo.RevokeAgentToken(context.Background(), user.ID, created.Token.ID); err != nil {
				return false
			}
		}
		expiryAt := time.UnixMilli(in.ExpiresAt)
		clock := pick(r, []time.Time{
			base, base.Add(ttl / 2), expiryAt.Add(-time.Millisecond), expiryAt, expiryAt.Add(time.Millisecond),
			expiryAt.Add(24 * time.Hour), base.Add(100 * 365 * 24 * time.Hour),
		})
		auth.Now = func() time.Time { return clock }
		wantOK := !revoked && (noExpiry || clock.UnixMilli() < in.ExpiresAt)
		p := &agentProbe{}
		rec := serveAgent(t, auth, p, "Bearer "+created.Plaintext)
		gotOK := rec.Code == http.StatusNoContent && p.found
		if gotOK != wantOK || (!gotOK && rec.Code != http.StatusUnauthorized) {
			t.Logf("seed %d: revoked=%v noExpiry=%v clock-expiry=%dms: authenticated=%v (status %d), want %v",
				seed, revoked, noExpiry, clock.UnixMilli()-in.ExpiresAt, gotOK, rec.Code, wantOK)
			return false
		}
		return true
	})
}

var permissionLevels = []string{AgentPermissionRead, AgentPermissionOrganize, AgentPermissionSend}

func levelIndex(level string) int {
	for i, l := range permissionLevels {
		if l == strings.ToLower(strings.TrimSpace(level)) {
			return i
		}
	}
	return -1
}

// P-TOKEN-5: AgentPermissionAllows is the order relation read < organize <
// send over the three known levels (case and outer whitespace ignored) and
// denies everything when either side is not a known level.
func TestPropertyPermissionHierarchy(t *testing.T) {
	spell := func(r *rand.Rand) string {
		switch r.Intn(5) {
		case 0:
			return pick(r, permissionLevels)
		case 1:
			return " " + strings.ToUpper(pick(r, permissionLevels)) + "\t"
		case 2:
			return randomChars(r, base62+" -_*", r.Intn(12))
		case 3:
			return pick(r, []string{"", "admin", "root", "sendx", "se nd", "organise", "*", "all", "write"})
		default:
			return pick(r, permissionLevels)
		}
	}
	pbtCheck(t, "hierarchy", 500, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		have, want := spell(r), spell(r)
		hi, wi := levelIndex(have), levelIndex(want)
		expected := hi >= 0 && wi >= 0 && hi >= wi
		if AgentPermissionAllows(have, want) != expected {
			t.Logf("Allows(%q, %q) = %v, want %v", have, want, !expected, expected)
			return false
		}
		// Monotone: whatever a level may do, every higher level may do too.
		if expected {
			for _, higher := range permissionLevels[hi:] {
				if !AgentPermissionAllows(higher, want) {
					return false
				}
			}
		}
		// Only "send" can satisfy a send requirement.
		return wi != 2 || AgentPermissionAllows(have, want) == (hi == 2)
	})
}

// P-TOKEN-6: for any combination of the other token attributes (mailbox
// whitelist, approval flag, daily limit, ids, IP), a token below send is
// denied send-only operations, a read token is denied organize operations, and
// the ctx guard and the HTTP guard give the same answer. Human sessions pass.
func TestPropertyMissingPermissionIsAlwaysDenied(t *testing.T) {
	pbtCheck(t, "scope denial", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		agent := AgentIdentity{
			UserID: "u-" + randomChars(r, base62, 4), TokenID: "t-" + randomChars(r, base62, 4),
			PermissionLevel:     pick(r, permissionLevels),
			AllowedAccountIDs:   pick(r, [][]string{nil, {"*"}, {"a"}, {"a", "b", "*"}, {" * "}}),
			RequireSendApproval: r.Intn(2) == 0,
			DailySendLimit:      r.Intn(1000),
			IPAddress:           "203.0.113." + fmt.Sprint(r.Intn(255)),
		}
		ctx := WithAgentIdentity(context.Background(), agent)
		for _, need := range permissionLevels {
			err := CheckAgentPermission(ctx, need)
			if (err == nil) != (levelIndex(agent.PermissionLevel) >= levelIndex(need)) {
				t.Logf("%s token checked for %s: err=%v", agent.PermissionLevel, need, err)
				return false
			}
			req := httptest.NewRequest(http.MethodPost, "/x", nil).WithContext(ctx)
			rec := httptest.NewRecorder()
			reached := false
			RequireAgentPermission(need)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true })).ServeHTTP(rec, req)
			if reached != (err == nil) || (!reached && rec.Code != http.StatusForbidden) {
				t.Logf("HTTP guard disagrees with ctx guard for %s/%s", agent.PermissionLevel, need)
				return false
			}
			if CheckAgentPermission(context.Background(), need) != nil { // human session
				return false
			}
		}
		return true
	})
}

// P-TOKEN-7: through the genuine chain (token row -> AgentAuthenticator ->
// RequireAgentPermission) a token created at level L reaches exactly the
// routes that require a level <= L, whatever whitelist, approval flag and
// limit it was created with.
func TestPropertyIssuedTokenReachesOnlyItsPermissionLevel(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "pbt-owner")
	auth := NewAgentAuthenticator(repo)
	pbtCheck(t, "issued token scope", 45, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		level := pick(r, permissionLevels)
		created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
			Name: "scoped", PermissionLevel: level,
			AllowedAccountIDs:   pick(r, [][]string{nil, {"*"}, {"acc-1"}, {"acc-1", "acc-2"}}),
			RequireSendApproval: r.Intn(2) == 0, DailySendLimit: r.Intn(100),
		})
		for _, need := range permissionLevels {
			p := &agentProbe{}
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/x", nil)
			req.Header.Set("Authorization", "Bearer "+created.Plaintext)
			auth.Middleware(RequireAgentPermission(need)(p.handler())).ServeHTTP(rec, req)
			want := levelIndex(level) >= levelIndex(need)
			if p.called != want || (!want && rec.Code != http.StatusForbidden) {
				t.Logf("%s token on a %s route: reached=%v status=%d", level, need, p.called, rec.Code)
				return false
			}
		}
		return true
	})
}

var accountRefPool = []string{
	"acc-1", "acc-2", "ACC-1", " acc-1 ", "acc-3", "alice@163.com", "Alice@163.COM", "bob@163.com", "*", " * ", "**", "",
	" ", "acc-1\n", "账号-1", "acc_1", "acc-1 ", "a*", "?",
}

func normRef(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// accountOracle restates the whitelist rule: "*" (after trimming) opens every
// mailbox; otherwise an id must equal a whitelist entry ignoring case and outer
// whitespace, and an empty id is never allowed.
func accountOracle(list []string, id string) bool {
	set := map[string]bool{}
	for _, e := range list {
		if normRef(e) == "*" {
			return true
		}
		set[normRef(e)] = true
	}
	return normRef(id) != "" && set[normRef(id)]
}

func randomAccountRef(r *rand.Rand) string {
	if r.Intn(4) == 0 {
		return randomChars(r, base62+"@.-_ *", r.Intn(14))
	}
	return pick(r, accountRefPool)
}

// P-TOKEN-8: the mailbox whitelist is enforced for arbitrary ids. An id is
// allowed exactly when the oracle says so (an empty or missing whitelist
// allows nothing, "*" cannot be claimed by the caller), CheckAccountAllowedCtx
// and FilterAllowedAccountIDsCtx agree, filtering preserves order, and human
// sessions are unaffected.
func TestPropertyAccountAllowListEnforced(t *testing.T) {
	pbtCheck(t, "allow-list", 600, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		list := make([]string, r.Intn(5))
		for i := range list {
			list[i] = randomAccountRef(r)
		}
		ctx := WithAgentIdentity(context.Background(), AgentIdentity{UserID: "u", PermissionLevel: AgentPermissionRead, AllowedAccountIDs: list})
		ids := make([]string, r.Intn(8))
		for i := range ids {
			ids[i] = randomAccountRef(r)
		}

		var wantKept []string
		for _, id := range ids {
			allowed := accountOracle(list, id)
			if allowed {
				wantKept = append(wantKept, id)
			}
			if err := CheckAccountAllowedCtx(ctx, id); (err == nil) != allowed || (err != nil && err != ErrAgentForbiddenAccount) {
				t.Logf("whitelist %q, id %q: err=%v, want allowed=%v", list, id, err, allowed)
				return false
			}
			if CheckAccountAllowedCtx(context.Background(), id) != nil { // human session
				return false
			}
		}
		kept := FilterAllowedAccountIDsCtx(ctx, ids)
		if strings.Join(kept, "\x00") != strings.Join(wantKept, "\x00") || len(kept) != len(wantKept) {
			t.Logf("whitelist %q ids %q: kept %q, want %q", list, ids, kept, wantKept)
			return false
		}
		if human := FilterAllowedAccountIDsCtx(context.Background(), ids); len(human) != len(ids) {
			return false
		}
		return true
	})
}

// P-TOKEN-9: a token issued by the repository keeps its whitelist when it
// comes back through authentication: the identity carries the stored ids,
// "*" only when it was stored, and the default (no ids) is "*".
func TestPropertyAuthenticatedIdentityCarriesStoredWhitelist(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "pbt-owner")
	auth := NewAgentAuthenticator(repo)
	pbtCheck(t, "stored whitelist", 40, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var ids []string
		for i, n := 0, r.Intn(4); i < n; i++ {
			ids = append(ids, "acc-"+randomChars(r, base62, 5))
		}
		created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
			Name: "wl", PermissionLevel: repository.AgentPermissionRead, AllowedAccountIDs: ids,
		})
		p := &agentProbe{}
		if rec := serveAgent(t, auth, p, "Bearer "+created.Plaintext); rec.Code != http.StatusNoContent {
			return false
		}
		if len(ids) == 0 {
			return p.agent.AllowsAllAccounts()
		}
		if p.agent.AllowsAllAccounts() || len(p.agent.AllowedAccountIDs) != len(ids) {
			return false
		}
		for _, id := range ids {
			if CheckAccountAllowedCtx(WithAgentIdentity(context.Background(), p.agent), id) != nil {
				return false
			}
		}
		return CheckAccountAllowedCtx(WithAgentIdentity(context.Background(), p.agent), "acc-other") != nil
	})
}

// P-TOKEN-10: the folder guard hides trash and junk (any case or padding)
// from Agents and nothing else, human sessions see everything, and Clause
// never interpolates anything but a plain column reference.
func TestPropertyFolderGuardAndPermanentDelete(t *testing.T) {
	roles := []string{"inbox", "sent", "drafts", "archive", "all", "important", "", "trash", "junk", "TRASH", " Junk ", "spam", "trashx"}
	pbtCheck(t, "folder guard", 500, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		agentCtx := WithAgentIdentity(context.Background(), AgentIdentity{UserID: "u"})
		role := pick(r, roles)
		hidden := normRef(role) == "trash" || normRef(role) == "junk"
		if AgentFolderFilter(agentCtx).AllowsRole(role) == hidden || !AgentFolderFilter(context.Background()).AllowsRole(role) {
			t.Logf("role %q", role)
			return false
		}
		if (AgentFolderFilter(agentCtx).CheckRole(role) != nil) != hidden {
			return false
		}
		clause, args := AgentFolderFilter(agentCtx).Clause(randomChars(r, base62+"._ ;'\"-()", r.Intn(12)))
		if strings.ContainsAny(clause, ";'\"-") || len(args) != len(AgentHiddenFolderRoles) ||
			!strings.Contains(clause, "NOT IN (?, ?)") {
			t.Logf("unsafe clause %q", clause)
			return false
		}
		if humanClause, humanArgs := AgentFolderFilter(context.Background()).Clause("f.role"); humanClause != "" || humanArgs != nil {
			return false
		}

		// Permanent delete is refused for the whole batch, in any spelling.
		spellings := []string{"delete_permanently", "DELETE_PERMANENTLY", "delete-permanently", " Delete Permanently ", "delete permanently"}
		batch := []string{"archive", "mark_read", "trash"}
		at := r.Intn(len(batch) + 1)
		batch = append(batch[:at], append([]string{pick(r, spellings)}, batch[at:]...)...)
		return RejectAgentPermanentDelete(agentCtx, batch) == ErrAgentForbiddenPermanentDelete &&
			RejectAgentPermanentDelete(context.Background(), batch) == nil &&
			RejectAgentPermanentDelete(agentCtx, []string{"archive", "mark_read", "trash"}) == nil
	})
}

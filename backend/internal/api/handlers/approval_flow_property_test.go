package handlers

import (
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/quick"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Model-based property test of the whole outbound approval flow: Agent send,
// human approve / reject over HTTP, Agent self-approval attempts, a failing
// SMTP server, repeated and concurrent decisions, and no-confirmation sends
// under a daily limit. The real handlers, SQLite and the fakemail SMTP server
// run underneath; a small in-test model predicts every response, the stored
// state, the number of mails that reached SMTP and the audit trail.

const approvalFlowSeed = 20260131

// flowModelItem is one queued approval in the model.
type flowModelItem struct {
	id     string
	status string // pending, approved_sent, rejected or failed
}

// flowDecide posts /approve or /reject with a session cookie or, for a
// gy_pat_ value, as an Agent.
func flowDecide(f *approvalSendFixture, credential, id, verb string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/approvals/"+id+"/"+verb, nil)
	if strings.HasPrefix(credential, "gy_pat_") {
		req.Header.Set("Authorization", "Bearer "+credential)
	} else {
		req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: credential})
		req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf-token"})
		req.Header.Set("X-CSRF-Token", "csrf-token")
	}
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	return rec
}

// flowSettle waits until an approved approval left approved_sent without a
// send time, that is until the background delivery finished one way or the other.
func flowSettle(f *approvalSendFixture, id string) *repository.Approval {
	var a *repository.Approval
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		a = f.load(id)
		if a.Status != repository.ApprovalStatusApprovedSent || a.SentAt != 0 {
			return a
		}
	}
	return a
}

func TestPropertyApprovalFlowNeverSendsWithoutApproval(t *testing.T) {
	cfg := &quick.Config{MaxCount: 6, Rand: rand.New(rand.NewSource(approvalFlowSeed))}
	if err := quick.Check(func(seed int64) bool { return runApprovalFlowSequence(t, seed) }, cfg); err != nil {
		t.Error(err)
	}
}

func runApprovalFlowSequence(t *testing.T, seed int64) (ok bool) {
	t.Helper()
	r := rand.New(rand.NewSource(seed))
	f := newApprovalSendFixture(t)
	ctx := context.Background()
	step := 0
	bad := func(format string, args ...any) bool {
		t.Logf("seed %d, step %d: %s", seed, step, fmt.Sprintf(format, args...))
		return false
	}

	reviewer := f.session(f.userID)
	stranger, err := f.repo.CreateUser(ctx, "mallory", "argon2-hash", repository.RoleMember)
	if err != nil {
		return bad("CreateUser: %v", err)
	}
	strangerSession := f.session(stranger.ID)
	selfApprover, err := f.repo.CreateAgentToken(ctx, f.userID, repository.NewAgentToken{
		Name: "self-approver", PermissionLevel: repository.AgentPermissionSend, RequireSendApproval: true})
	if err != nil {
		return bad("CreateAgentToken: %v", err)
	}
	queueAgent := f.agent(repository.AgentPermissionSend, true, 5, "*")
	const autoLimit = 2
	autoAgent := f.agent(repository.AgentPermissionSend, false, autoLimit, "*")

	broken := &failingSender{}
	brokenService := &AgentSendService{Sender: broken, SentCopy: f.sentCopy, Accounts: f.repo}
	var (
		items       []*flowModelItem
		wantSMTP    int // mails that must have reached the fake SMTP server
		autoUsed    int
		agentTries  int
		useBroken   bool
		approved    = map[string]bool{} // approvals a human released, whatever SMTP said
		rejected    = map[string]bool{}
		lastStatus  = map[string]string{}
		failedCount int
	)

	enqueue := func() {
		body := f.send(queueAgent, f.account.ID, http.StatusAccepted)
		id, _ := body["approval_id"].(string)
		items = append(items, &flowModelItem{id: id, status: repository.ApprovalStatusPending})
	}
	enqueue()

	// finishApprove applies the outcome of a successful approve to the model.
	finishApprove := func(it *flowModelItem) {
		approved[it.id] = true
		if useBroken {
			it.status = repository.ApprovalStatusFailed
			failedCount++
		} else {
			it.status = repository.ApprovalStatusApprovedSent
			wantSMTP++
		}
		flowSettle(f, it.id)
	}

	for ; step < 18; step++ {
		it := items[r.Intn(len(items))]
		switch op := r.Intn(11); {
		case op <= 1: // enqueue another Agent mail
			enqueue()
		case op <= 3: // human approve (possibly a replay)
			rec := flowDecide(f, reviewer, it.id, "approve")
			wantCode := http.StatusConflict
			if it.status == repository.ApprovalStatusPending {
				wantCode = http.StatusAccepted
			}
			if rec.Code != wantCode {
				return bad("approve of a %s approval = %d, want %d: %s", it.status, rec.Code, wantCode, rec.Body.String())
			}
			if wantCode == http.StatusAccepted {
				finishApprove(it)
			}
		case op == 4: // human reject (possibly a replay)
			rec := flowDecide(f, reviewer, it.id, "reject")
			wantCode := http.StatusConflict
			if it.status == repository.ApprovalStatusPending {
				wantCode = http.StatusOK
				it.status = repository.ApprovalStatusRejected
				rejected[it.id] = true
			}
			if rec.Code != wantCode {
				return bad("reject of a %s approval = %d, want %d: %s", it.status, rec.Code, wantCode, rec.Body.String())
			}
		case op == 5: // an Agent token tries to decide approvals itself
			verb := []string{"approve", "reject"}[r.Intn(2)]
			agentTries++
			if rec := flowDecide(f, selfApprover.Plaintext, it.id, verb); rec.Code != http.StatusForbidden {
				return bad("agent %s = %d, want 403", verb, rec.Code)
			}
		case op == 6: // another tenant tries to decide this approval
			verb := []string{"approve", "reject"}[r.Intn(2)]
			if rec := flowDecide(f, strangerSession, it.id, verb); rec.Code != http.StatusNotFound {
				return bad("foreign %s = %d, want 404", verb, rec.Code)
			}
		case op == 7: // SMTP starts or stops refusing mail
			useBroken = !useBroken
			if useBroken {
				f.approval.Sender = brokenService
			} else {
				f.approval.Sender = f.service
			}
		case op == 8: // no-confirmation token: allowed only under its daily limit
			want := http.StatusOK
			if autoUsed >= autoLimit {
				want = http.StatusTooManyRequests
			}
			f.send(autoAgent, f.account.ID, want)
			if want == http.StatusOK {
				autoUsed++
				wantSMTP++
			}
		case op == 9: // approve and reject race: exactly one decision wins
			if it.status != repository.ApprovalStatusPending {
				continue
			}
			codes := make([]int, 2)
			var wg sync.WaitGroup
			for i, verb := range []string{"approve", "reject"} {
				wg.Add(1)
				go func() {
					defer wg.Done()
					codes[i] = flowDecide(f, reviewer, it.id, verb).Code
				}()
			}
			wg.Wait()
			switch {
			case codes[0] == http.StatusAccepted && codes[1] == http.StatusConflict:
				finishApprove(it)
			case codes[0] == http.StatusConflict && codes[1] == http.StatusOK:
				it.status = repository.ApprovalStatusRejected
				rejected[it.id] = true
			default:
				return bad("racing approve/reject = %v, want exactly one winner", codes)
			}
		default: // unknown approval id
			if rec := flowDecide(f, reviewer, "no-such-approval", "approve"); rec.Code != http.StatusNotFound {
				return bad("unknown approval = %d, want 404", rec.Code)
			}
		}

		// Invariants after every step.
		if got := f.smtp.SentCount(); got != wantSMTP {
			return bad("SMTP received %d mails, model expects %d (nothing may be sent without approval)", got, wantSMTP)
		}
		if broken.calls != failedCount {
			return bad("failing sender called %d times, model expects %d", broken.calls, failedCount)
		}
		for _, m := range items {
			a := f.load(m.id)
			if a.Status != m.status {
				return bad("approval %s is %q, model says %q", m.id, a.Status, m.status)
			}
			if prev, seen := lastStatus[m.id]; seen && prev != a.Status && !repository.CanTransitionApproval(prev, a.Status) {
				return bad("approval %s moved %s -> %s, which is not a legal transition", m.id, prev, a.Status)
			}
			lastStatus[m.id] = a.Status
			switch a.Status {
			case repository.ApprovalStatusPending:
				if a.ReviewedAt != 0 || a.SentAt != 0 {
					return bad("pending approval %s has review or send time", m.id)
				}
			case repository.ApprovalStatusApprovedSent:
				if a.ReviewedAt == 0 || a.SentAt == 0 {
					return bad("approved approval %s lacks reviewed_at/sent_at: %+v", m.id, a)
				}
			case repository.ApprovalStatusRejected:
				if a.ReviewedAt == 0 || a.SentAt != 0 {
					return bad("rejected approval %s has wrong timestamps: %+v", m.id, a)
				}
			case repository.ApprovalStatusFailed:
				if a.SentAt != 0 || a.ErrorMessage == "" {
					return bad("failed approval %s lacks an error or has sent_at: %+v", m.id, a)
				}
			}
		}
	}

	// Audit trail: one human row per decision, none per replay, one denied
	// agent row per self-approval attempt, one failure row per failed send.
	counts := map[string]int{}
	perTarget := map[string]int{}
	agentRows := 0
	for _, entry := range f.auditActions() {
		if !strings.HasPrefix(entry.Action, "approval.") {
			continue
		}
		if entry.ActorType == repository.ActorAgentToken {
			agentRows++
			if !strings.Contains(entry.DetailJSON, `"denied":true`) {
				return bad("agent approval audit row is not marked denied: %+v", entry)
			}
			continue
		}
		counts[entry.Action]++
		perTarget[entry.Action+"|"+entry.TargetID]++
	}
	for key, n := range perTarget {
		if n != 1 {
			return bad("audit action|target %q recorded %d times, want once (decisions are idempotent)", key, n)
		}
	}
	if counts["approval.approve"] != len(approved) || counts["approval.reject"] != len(rejected) ||
		counts["approval.approve_failed"] != failedCount || agentRows != agentTries {
		return bad("audit counts %v agent rows %d; model: approved %d rejected %d failed %d agent attempts %d",
			counts, agentRows, len(approved), len(rejected), failedCount, agentTries)
	}
	for id := range approved {
		if rejected[id] {
			return bad("approval %s was both approved and rejected", id)
		}
	}
	return true
}

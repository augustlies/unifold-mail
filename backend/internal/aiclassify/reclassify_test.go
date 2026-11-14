package aiclassify

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func seedReclassifySettings(t *testing.T, env *testEnv, userID, baseURL string, classifyEnabled bool, dailyLimit int) {
	t.Helper()
	ctx := context.Background()
	encKey, encDEK, _, err := crypto.SealCredential(env.kek, 1, []byte("test-key"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	err = env.repo.UpsertAISettings(ctx, userID, &repository.AISettings{
		ClassifyEnabled: classifyEnabled,
		DailyLimit:      dailyLimit,
		Classify: repository.AIGroupSettings{
			Provider:     "openai",
			BaseURL:      baseURL,
			Model:        "gpt-4o-mini",
			EncryptedKey: encKey,
			EncryptedDEK: encDEK,
			Configured:   true,
		},
	})
	if err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}
}

var reclassifyTestUID atomic.Int64

func seedReclassifyMsg(t *testing.T, env *testEnv, userID, accID, folderID, msgID, aiCat string, receivedAt int64) {
	t.Helper()
	uid := reclassifyTestUID.Add(1)
	_, err := env.sqlDB.ExecContext(context.Background(), `
		INSERT INTO messages (
			id, user_id, account_id, folder_id, remote_uid, thread_id, subject,
			from_name, from_address, to_json, cc_json, sent_at, received_at,
			size_bytes, snippet, body_fetched, ai_category, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 'thr-1', 'Subj', 'Sender', 's@example.com', '[]', '[]', ?, ?, 100, 'body', 0, ?, 1000, 1000)`,
		msgID, userID, accID, folderID, uid, receivedAt, receivedAt, aiCat,
	)
	if err != nil {
		t.Fatalf("seed message %s: %v", msgID, err)
	}
}

// seedUsageToday records calls far above the retired daily limit.
func seedUsageToday(t *testing.T, env *testEnv, userID string, calls int) string {
	t.Helper()
	day := env.now.In(beijingZone).Format("2006-01-02")
	if _, err := env.sqlDB.ExecContext(context.Background(),
		`INSERT INTO ai_usage (user_id, day, calls) VALUES (?, ?, ?)`, userID, day, calls); err != nil {
		t.Fatalf("seed ai_usage: %v", err)
	}
	return day
}

func TestReclassifyIgnoresOldDailyLimitAndOverwrites(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u1", "inbox")

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
		})
	}))
	defer srv.Close()

	// ClassifyEnabled=false: reclassify must still run; the stored limit of 5
	// and 6000 calls already used today no longer stop it.
	seedReclassifySettings(t, env, uid, srv.URL, false, 5)
	day := seedUsageToday(t, env, uid, 6000)
	for i := 1; i <= 12; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-%02d", i), "spam", int64(1000+i))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 12, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 20, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)
	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Done != 12 || job.Status != "running" {
		t.Fatalf("first round job = %+v; want done=12 running", job)
	}
	clf.RunOnce(ctx)
	job, _ = env.repo.GetReclassifyJob(ctx, uid)
	if job.Done != 12 || job.Status != "done" {
		t.Fatalf("second round job = %+v; want done=12 done", job)
	}
	if calls.Load() != 12 {
		t.Fatalf("total calls = %d; want 12", calls.Load())
	}
	if used, _ := env.repo.AIUsageToday(ctx, uid, day); used != 6012 {
		t.Fatalf("used today = %d; want 6012", used)
	}
}

func TestReclassifyStopAndUpstreamError(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u2", "inbox")

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 10)
	seedReclassifyMsg(t, env, uid, accID, folderID, "m-1", "", 2000)
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 1, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Now: func() time.Time { return env.now }}
	// 3 consecutive 500s -> failed, cursor not advanced
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)
	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Status != "failed" || job.Done != 0 || job.LastError == "" {
		t.Fatalf("after 3 errors job = %+v; want failed with done=0", job)
	}

	// Stop prevents further calls
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 1, env.now.UnixMilli()); err != nil {
		t.Fatalf("restart: %v", err)
	}
	if err := env.repo.StopReclassifyJob(ctx, uid, env.now.UnixMilli()); err != nil {
		t.Fatalf("stop: %v", err)
	}
	before := calls.Load()
	clf.RunOnce(ctx)
	if calls.Load() != before {
		t.Fatalf("expected no calls after stop")
	}
}

func TestReclassifyAndAutoClassifyNotCapped(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u3", "inbox")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
		})
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, true, 5)
	day := seedUsageToday(t, env, uid, 6000)
	// 2 unclassified (picked up by auto-classify) + 4 already classified (only reclassify)
	seedReclassifyMsg(t, env, uid, accID, folderID, "m-u1", "", env.now.UnixMilli()-1000)
	seedReclassifyMsg(t, env, uid, accID, folderID, "m-u2", "", env.now.UnixMilli()-2000)
	for i := 1; i <= 4; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-c%d", i), "spam", env.now.UnixMilli()-int64(3000+i*1000))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 6, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 20, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)

	if got := env.aiCategory(t, "m-u1"); got == "" {
		t.Fatal("m-u1 should be classified")
	}
	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Done != 6 || job.Status != "running" {
		t.Fatalf("job = %+v; want done=6 running", job)
	}
	// 2 auto-classify calls + 6 reclassify calls are still counted.
	if used, _ := env.repo.AIUsageToday(ctx, uid, day); used != 6008 {
		t.Fatalf("used today = %d; want 6008", used)
	}
}

func TestReclassifyUpstreamErrorAfterProgress(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u4", "inbox")

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) <= 2 {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
			})
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 10)
	for i := 1; i <= 4; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-%d", i), "spam", int64(1000+i))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 4, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 20, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)

	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Done != 2 || job.CursorID != "m-3" || job.Status != "running" {
		t.Fatalf("job = %+v; want done=2 cursor=m-3 running", job)
	}
}

func TestReclassifyFailsAfterThreeRounds(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u5", "inbox")

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Odd calls succeed, even calls 500 -> each round succeeds 1 then fails
		if calls.Add(1)%2 == 1 {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
			})
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 10)
	for i := 1; i <= 5; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-%d", i), "spam", int64(1000+i))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 5, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 20, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)

	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Status != "failed" || job.Done != 3 {
		t.Fatalf("job = %+v; want failed done=3", job)
	}
}

func TestReclassifyFailCountResetsOnCleanRound(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u6", "inbox")

	var shouldFail atomic.Bool
	shouldFail.Store(true)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if shouldFail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
		})
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 10)
	for i := 1; i <= 3; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-%d", i), "spam", int64(1000+i))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 3, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 1, Now: func() time.Time { return env.now }}
	// 2 failed rounds -> clean round -> 2 failed rounds -> still running
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)
	shouldFail.Store(false)
	clf.RunOnce(ctx)
	shouldFail.Store(true)
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)

	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Status != "running" {
		t.Fatalf("job = %+v; want running", job)
	}
}

func TestReclassifyLastErrorReadable(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-u7", "inbox")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("upstream-said-something-private"))
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 10)
	seedReclassifyMsg(t, env, uid, accID, folderID, "m-1", "spam", 1000)
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 1, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)
	clf.RunOnce(ctx)

	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Status != "failed" || job.LastError != "AI 服务出错" {
		t.Fatalf("job = %+v; want failed with LastError='AI 服务出错'", job)
	}
}

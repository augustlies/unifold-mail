package aiclassify

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReclassifyResumesLegacyWaitingQuota(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	uid, accID, folderID := env.seedUserAndFolder(t, "reclass-legacy", "inbox")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": "work"}}},
		})
	}))
	defer srv.Close()

	seedReclassifySettings(t, env, uid, srv.URL, false, 5)
	for i := 1; i <= 3; i++ {
		seedReclassifyMsg(t, env, uid, accID, folderID, fmt.Sprintf("m-%d", i), "spam", int64(1000+i))
	}
	if _, err := env.repo.StartReclassifyJob(ctx, uid, 0, 3, env.now.UnixMilli()); err != nil {
		t.Fatalf("StartReclassifyJob: %v", err)
	}
	// A row left by an older version, parked earlier the same day.
	if _, err := env.sqlDB.ExecContext(ctx,
		`UPDATE ai_reclassify_jobs SET status = 'waiting_quota', updated_at = ? WHERE user_id = ?`,
		env.now.UnixMilli(), uid); err != nil {
		t.Fatalf("park job: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Batch: 20, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)
	job, _ := env.repo.GetReclassifyJob(ctx, uid)
	if job.Done != 3 || job.Status != "running" {
		t.Fatalf("job = %+v; want done=3 running", job)
	}
}

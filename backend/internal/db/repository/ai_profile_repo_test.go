package repository

import (
	"context"
	"fmt"
	"testing"
)

func mustAIProfile(t *testing.T, repo *Repository, userID, grp, name string) *AIProfile {
	t.Helper()
	p, err := repo.CreateAIProfile(context.Background(), userID, &AIProfile{
		Group: grp, Name: name, Provider: "openai", Preset: "deepseek",
		BaseURL: "https://api.example.com/v1", Model: name + "-model",
		EncryptedKey: "key-" + name, EncryptedDEK: "dek-" + name, KeyLast4: "ab12",
	})
	if err != nil {
		t.Fatalf("CreateAIProfile(%s): %v", name, err)
	}
	return p
}

func TestAIProfileCreateKeepsExisting(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	first := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "first")
	second := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "first") // same name: still a new row
	if first.ID == second.ID || first.KeyVersion != 1 || first.CreatedAt == 0 {
		t.Fatalf("create must always add a new profile: %q %q v%d", first.ID, second.ID, first.KeyVersion)
	}
	list, err := repo.ListAIProfiles(ctx, alice.ID, AIGroupTranslate)
	if err != nil || len(list) != 2 || list[0].ID != first.ID || list[1].ID != second.ID {
		t.Fatalf("ListAIProfiles = %d %v", len(list), err)
	}
	if list[0].EncryptedKey != "key-first" || list[0].KeyLast4 != "ab12" {
		t.Fatal("stored ciphertext or key hint mismatch")
	}
	if other, err := repo.ListAIProfiles(ctx, alice.ID, AIGroupClassify); err != nil || len(other) != 0 {
		t.Fatalf("classify group must be empty: %d %v", len(other), err)
	}
	if _, err := repo.GetAISettings(ctx, alice.ID); err == nil {
		t.Fatal("creating a profile must not create or activate ai_settings")
	}
	for _, bad := range []*AIProfile{
		nil,
		{Group: "other", Name: "x", Provider: "openai"},
		{Group: AIGroupClassify, Name: " ", Provider: "openai"},
		{Group: AIGroupClassify, Name: "x"},
		{Group: AIGroupClassify, Name: "x", Provider: "openai", KeyLast4: "12345"},
	} {
		_, err := repo.CreateAIProfile(ctx, alice.ID, bad)
		wantErr(t, err, ErrInvalidArgument)
	}
	_, err = repo.ListAIProfiles(ctx, alice.ID, "bogus")
	wantErr(t, err, ErrInvalidArgument)
}

func TestAIProfileActivateCopiesIntoSettings(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	a := mustAIProfile(t, repo, alice.ID, AIGroupClassify, "a")
	b := mustAIProfile(t, repo, alice.ID, AIGroupClassify, "b")

	// No ai_settings row yet: activation creates one with defaults.
	if err := repo.ActivateAIProfile(ctx, alice.ID, a.ID); err != nil {
		t.Fatalf("Activate a: %v", err)
	}
	s, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil || !s.Classify.Configured || s.Classify.Model != "a-model" || s.Classify.EncryptedKey != "key-a" ||
		s.DailyLimit != 500 || s.Translate.Configured || s.Translate.Provider != "openai" {
		t.Fatalf("after activate a: %+v %v", s, err)
	}
	s.ClassifyEnabled, s.DailyLimit = true, 42
	if err := repo.UpsertAISettings(ctx, alice.ID, s); err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}
	if err := repo.ActivateAIProfile(ctx, alice.ID, b.ID); err != nil {
		t.Fatalf("Activate b: %v", err)
	}
	s, err = repo.GetAISettings(ctx, alice.ID)
	if err != nil || s.Classify.Model != "b-model" || s.Classify.EncryptedDEK != "dek-b" ||
		!s.ClassifyEnabled || s.DailyLimit != 42 {
		t.Fatalf("after activate b: %+v %v", s, err)
	}
	if id := activeProfileID(t, repo, alice.ID, AIGroupClassify); id != b.ID {
		t.Fatalf("active classify = %q, want b", id)
	}
	if _, err := repo.GetAIProfile(ctx, alice.ID, a.ID); err != nil {
		t.Fatalf("old profile must stay after switching: %v", err)
	}
	wantErr(t, repo.ActivateAIProfile(ctx, alice.ID, "missing"), ErrNotFound)
}

func TestAIProfileUpdateSyncsActive(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	active := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "active")
	idle := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "idle")
	if err := repo.ActivateAIProfile(ctx, alice.ID, active.ID); err != nil {
		t.Fatalf("Activate: %v", err)
	}

	idle.Model, idle.Group = "idle-v2", AIGroupClassify // group change must be ignored
	if err := repo.UpdateAIProfile(ctx, alice.ID, idle); err != nil {
		t.Fatalf("Update idle: %v", err)
	}
	got, err := repo.GetAIProfile(ctx, alice.ID, idle.ID)
	if err != nil || got.Model != "idle-v2" || got.Group != AIGroupTranslate {
		t.Fatalf("idle after update: %+v %v", got, err)
	}
	if s, _ := repo.GetAISettings(ctx, alice.ID); s.Translate.Model != "active-model" {
		t.Fatalf("editing an inactive profile must not touch ai_settings: %q", s.Translate.Model)
	}

	active.Name, active.Model, active.EncryptedKey, active.EncryptedDEK = "renamed", "active-v2", "key-new", "dek-new"
	if err := repo.UpdateAIProfile(ctx, alice.ID, active); err != nil {
		t.Fatalf("Update active: %v", err)
	}
	s, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil || s.Translate.Model != "active-v2" || s.Translate.EncryptedKey != "key-new" ||
		s.Translate.EncryptedDEK != "dek-new" || !s.Translate.Configured {
		t.Fatalf("active edit not synced: %+v %v", s.Translate, err)
	}

	wantErr(t, repo.UpdateAIProfile(ctx, alice.ID, &AIProfile{ID: "missing", Name: "x", Provider: "openai"}), ErrNotFound)
	active.Name = ""
	wantErr(t, repo.UpdateAIProfile(ctx, alice.ID, active), ErrInvalidArgument)
}

func TestAIProfileDeleteActiveClearsGroup(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	classify := mustAIProfile(t, repo, alice.ID, AIGroupClassify, "c")
	spare := mustAIProfile(t, repo, alice.ID, AIGroupClassify, "spare")
	translate := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "t")
	for _, id := range []string{classify.ID, translate.ID} {
		if err := repo.ActivateAIProfile(ctx, alice.ID, id); err != nil {
			t.Fatalf("Activate: %v", err)
		}
	}
	s, _ := repo.GetAISettings(ctx, alice.ID)
	s.ClassifyEnabled = true
	if err := repo.UpsertAISettings(ctx, alice.ID, s); err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}

	// Deleting an inactive profile leaves ai_settings alone.
	if err := repo.DeleteAIProfile(ctx, alice.ID, spare.ID); err != nil {
		t.Fatalf("Delete spare: %v", err)
	}
	if s, _ := repo.GetAISettings(ctx, alice.ID); !s.Classify.Configured || !s.ClassifyEnabled {
		t.Fatal("deleting an inactive profile must not clear the group")
	}

	if err := repo.DeleteAIProfile(ctx, alice.ID, classify.ID); err != nil {
		t.Fatalf("Delete active classify: %v", err)
	}
	s, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil || s.Classify.Configured || s.ClassifyEnabled || s.Classify.EncryptedKey != "" ||
		s.Classify.EncryptedDEK != "" || s.Classify.Model != "" || s.Classify.Provider != "jev" {
		t.Fatalf("classify group not cleared: %+v %v", s, err)
	}
	if id := activeProfileID(t, repo, alice.ID, AIGroupClassify); id != "" {
		t.Fatalf("classify_profile_id = %q, want empty", id)
	}
	if !s.Translate.Configured || s.Translate.Model != "t-model" {
		t.Fatalf("translate group must be untouched: %+v", s.Translate)
	}

	if err := repo.DeleteAIProfile(ctx, alice.ID, translate.ID); err != nil {
		t.Fatalf("Delete active translate: %v", err)
	}
	if s, _ := repo.GetAISettings(ctx, alice.ID); s.Translate.Configured || s.Translate.Provider != "openai" ||
		s.Translate.EncryptedKey != "" {
		t.Fatalf("translate group not cleared: %+v", s.Translate)
	}
	wantErr(t, repo.DeleteAIProfile(ctx, alice.ID, translate.ID), ErrNotFound)
}

func TestAIProfileLimitPerGroup(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	for i := 0; i < MaxAIProfilesPerGroup; i++ {
		mustAIProfile(t, repo, alice.ID, AIGroupClassify, fmt.Sprintf("p%02d", i))
	}
	_, err := repo.CreateAIProfile(ctx, alice.ID, &AIProfile{Group: AIGroupClassify, Name: "over", Provider: "jev"})
	wantErr(t, err, ErrInvalidArgument)
	// The other group and other users have their own budget.
	mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "translate-ok")
	bob := mustUser(t, repo, "bob")
	mustAIProfile(t, repo, bob.ID, AIGroupClassify, "bob-ok")
}

func TestAIProfileUserIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	p := mustAIProfile(t, repo, alice.ID, AIGroupTranslate, "alice")

	_, err := repo.GetAIProfile(ctx, bob.ID, p.ID)
	wantErr(t, err, ErrNotFound)
	if list, err := repo.ListAIProfiles(ctx, bob.ID, AIGroupTranslate); err != nil || len(list) != 0 {
		t.Fatalf("bob must not list alice's profiles: %d %v", len(list), err)
	}
	wantErr(t, repo.ActivateAIProfile(ctx, bob.ID, p.ID), ErrNotFound)
	wantErr(t, repo.UpdateAIProfile(ctx, bob.ID, p), ErrNotFound)
	wantErr(t, repo.DeleteAIProfile(ctx, bob.ID, p.ID), ErrNotFound)
	wantErr(t, repo.SetAIProfileTestResult(ctx, bob.ID, p.ID, true, "ok", 1), ErrNotFound)
	wantErr(t, repo.SetAIProfileKeyLast4(ctx, bob.ID, p.ID, "zzzz"), ErrNotFound)
	if _, err := repo.GetAISettings(ctx, bob.ID); err == nil {
		t.Fatal("bob's failed activation must not create ai_settings")
	}
	got, err := repo.GetAIProfile(ctx, alice.ID, p.ID)
	if err != nil || got.KeyLast4 != "ab12" || got.LastTestOK != nil {
		t.Fatalf("alice's profile changed by bob: %+v %v", got, err)
	}
	_, err = repo.GetAIProfile(ctx, "", p.ID)
	wantErr(t, err, ErrInvalidArgument)
}

func TestAIProfileTestResultAndKeyHint(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	p := mustAIProfile(t, repo, alice.ID, AIGroupClassify, "p")

	if err := repo.SetAIProfileTestResult(ctx, alice.ID, p.ID, false, "连接失败：密钥无效", 1700); err != nil {
		t.Fatalf("SetAIProfileTestResult: %v", err)
	}
	if err := repo.SetAIProfileKeyLast4(ctx, alice.ID, p.ID, "wxyz"); err != nil {
		t.Fatalf("SetAIProfileKeyLast4: %v", err)
	}
	got, err := repo.GetAIProfile(ctx, alice.ID, p.ID)
	if err != nil || got.LastTestOK == nil || *got.LastTestOK || got.LastTestAt == nil || *got.LastTestAt != 1700 ||
		got.LastTestMessage != "连接失败：密钥无效" || got.KeyLast4 != "wxyz" {
		t.Fatalf("test result / key hint not stored: %+v %v", got, err)
	}
	if err := repo.SetAIProfileTestResult(ctx, alice.ID, p.ID, true, "连接成功（12 毫秒）", 1800); err != nil {
		t.Fatalf("SetAIProfileTestResult ok: %v", err)
	}
	if got, _ := repo.GetAIProfile(ctx, alice.ID, p.ID); !*got.LastTestOK || *got.LastTestAt != 1800 {
		t.Fatal("second test result not stored")
	}
	wantErr(t, repo.SetAIProfileKeyLast4(ctx, alice.ID, p.ID, "12345"), ErrInvalidArgument)
}

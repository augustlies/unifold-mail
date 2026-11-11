package config

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMasterKeyFileStageAndCommit(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "master.key")
	oldKey := bytes.Repeat([]byte{1}, MasterKeySize)
	newKey := bytes.Repeat([]byte{2}, MasterKeySize)
	if err := writeMasterKeyFile(path, oldKey); err != nil {
		t.Fatalf("write old key: %v", err)
	}

	staged, err := StageMasterKeyFile(path, newKey)
	if err != nil || staged != path+".new" {
		t.Fatalf("StageMasterKeyFile = %q, %v", staged, err)
	}
	assertMode0600(t, staged)
	if got, err := ReadMasterKeyFile(path); err != nil || !bytes.Equal(got, oldKey) {
		t.Fatal("staging must leave the original key file untouched")
	}

	backup, err := CommitMasterKeyFile(path, staged)
	if err != nil {
		t.Fatalf("CommitMasterKeyFile: %v", err)
	}
	if !strings.HasPrefix(backup, path+".old-") {
		t.Fatalf("backup path = %q", backup)
	}
	if got, err := ReadMasterKeyFile(path); err != nil || !bytes.Equal(got, newKey) {
		t.Fatal("key file must hold the new key after commit")
	}
	if got, err := ReadMasterKeyFile(backup); err != nil || !bytes.Equal(got, oldKey) {
		t.Fatal("backup must hold the old key")
	}
	assertMode0600(t, path)
	assertMode0600(t, backup)
	if _, err := os.Stat(staged); !os.IsNotExist(err) {
		t.Fatalf("staged file must be gone after rename: %v", err)
	}
}

func TestMasterKeyFileCommitWithoutPrevious(t *testing.T) {
	path := filepath.Join(t.TempDir(), "master.key")
	newKey := bytes.Repeat([]byte{3}, MasterKeySize)
	staged, err := StageMasterKeyFile(path, newKey)
	if err != nil {
		t.Fatalf("StageMasterKeyFile: %v", err)
	}
	backup, err := CommitMasterKeyFile(path, staged)
	if err != nil || backup != "" {
		t.Fatalf("CommitMasterKeyFile = %q, %v", backup, err)
	}
	if got, err := ReadMasterKeyFile(path); err != nil || !bytes.Equal(got, newKey) {
		t.Fatal("key file must hold the new key")
	}
}

func TestMasterKeyFileStageRefusesExistingStaged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "master.key")
	if err := os.WriteFile(path+".new", []byte("keep me\n"), 0o600); err != nil {
		t.Fatalf("seed staged file: %v", err)
	}
	if _, err := StageMasterKeyFile(path, bytes.Repeat([]byte{4}, MasterKeySize)); err == nil {
		t.Fatal("an existing staged key must not be overwritten")
	}
	if data, _ := os.ReadFile(path + ".new"); string(data) != "keep me\n" {
		t.Fatalf("staged file was modified: %q", data)
	}
	if _, err := StageMasterKeyFile("", bytes.Repeat([]byte{4}, MasterKeySize)); err == nil {
		t.Fatal("empty path must be rejected")
	}
}

func TestMasterKeyFileDiscard(t *testing.T) {
	path := filepath.Join(t.TempDir(), "master.key")
	staged, err := StageMasterKeyFile(path, bytes.Repeat([]byte{5}, MasterKeySize))
	if err != nil {
		t.Fatalf("StageMasterKeyFile: %v", err)
	}
	if err := DiscardStagedMasterKey(staged); err != nil {
		t.Fatalf("DiscardStagedMasterKey: %v", err)
	}
	if _, err := os.Stat(staged); !os.IsNotExist(err) {
		t.Fatalf("staged file must be removed: %v", err)
	}
	if err := DiscardStagedMasterKey(staged); err != nil {
		t.Fatalf("discarding a missing file must succeed: %v", err)
	}
	if err := DiscardStagedMasterKey(""); err != nil {
		t.Fatalf("discarding an empty path must succeed: %v", err)
	}
}

func TestMasterKeyFileCommitFailsWithoutStaged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "master.key")
	if err := writeMasterKeyFile(path, bytes.Repeat([]byte{6}, MasterKeySize)); err != nil {
		t.Fatalf("write key: %v", err)
	}
	if _, err := CommitMasterKeyFile(path, path+".missing"); err == nil {
		t.Fatal("commit without a staged file must fail")
	}
	if got, err := ReadMasterKeyFile(path); err != nil || !bytes.Equal(got, bytes.Repeat([]byte{6}, MasterKeySize)) {
		t.Fatal("failed commit must leave the key file untouched")
	}
}

func assertMode0600(t *testing.T, path string) {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat %s: %v", path, err)
	}
	if mode := info.Mode().Perm(); mode != 0o600 {
		t.Fatalf("%s mode = %o, want 600", path, mode)
	}
}

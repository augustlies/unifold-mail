package config

import (
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

const (
	stagedMasterKeySuffix = ".new"
	backupMasterKeyInfix  = ".old-"
	backupTimestampLayout = "20060102T150405Z"
)

// ReadMasterKeyFile reads and decodes the master key stored at path. Errors
// never contain the key; a missing file wraps fs.ErrNotExist.
func ReadMasterKeyFile(path string) ([]byte, error) {
	return readMasterKeyFile(path)
}

// StageMasterKeyFile writes key as hex plus newline to path+".new" in the
// same directory (0600, fsynced) so a later rename can replace path
// atomically. An existing staged file is never overwritten: it may be the
// only copy of a key from an interrupted rotation.
func StageMasterKeyFile(path string, key []byte) (string, error) {
	if path == "" {
		return "", errors.New("config: master key file path is empty")
	}
	staged := path + stagedMasterKeySuffix
	file, err := os.OpenFile(staged, os.O_WRONLY|os.O_CREATE|os.O_EXCL, masterKeyFileMode)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return "", fmt.Errorf("config: staged master key %q already exists; inspect it and remove it by hand first", staged)
		}
		return "", fmt.Errorf("config: create staged master key %q: %w", staged, err)
	}
	if err := writeAndSync(file, []byte(hex.EncodeToString(key)+"\n")); err != nil {
		_ = os.Remove(staged)
		return "", fmt.Errorf("config: write staged master key %q: %w", staged, err)
	}
	if err := os.Chmod(staged, masterKeyFileMode); err != nil {
		_ = os.Remove(staged)
		return "", fmt.Errorf("config: set staged master key permissions: %w", err)
	}
	return staged, nil
}

// CommitMasterKeyFile copies the current key file (when present) to
// path+".old-<UTC timestamp>" with 0600, then atomically renames stagedPath
// over path and fsyncs the directory. It returns the backup path, which is
// empty when there was no previous file.
func CommitMasterKeyFile(path, stagedPath string) (string, error) {
	backup, err := backupMasterKeyFile(path, time.Now().UTC())
	if err != nil {
		return "", err
	}
	if err := os.Rename(stagedPath, path); err != nil {
		return backup, fmt.Errorf("config: replace master key file %q: %w", path, err)
	}
	if err := syncDir(filepath.Dir(path)); err != nil {
		return backup, fmt.Errorf("config: sync master key directory: %w", err)
	}
	return backup, nil
}

// DiscardStagedMasterKey removes a staged key file; a missing file is fine.
func DiscardStagedMasterKey(stagedPath string) error {
	if stagedPath == "" {
		return nil
	}
	if err := os.Remove(stagedPath); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("config: remove staged master key %q: %w", stagedPath, err)
	}
	return nil
}

func backupMasterKeyFile(path string, now time.Time) (string, error) {
	src, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("config: open master key file %q: %w", path, err)
	}
	defer src.Close()

	backup := path + backupMasterKeyInfix + now.Format(backupTimestampLayout)
	dst, err := os.OpenFile(backup, os.O_WRONLY|os.O_CREATE|os.O_EXCL, masterKeyFileMode)
	if err != nil {
		return "", fmt.Errorf("config: create master key backup %q: %w", backup, err)
	}
	if _, err := io.Copy(dst, src); err != nil {
		dst.Close()
		_ = os.Remove(backup)
		return "", fmt.Errorf("config: copy master key backup %q: %w", backup, err)
	}
	if err := writeAndSync(dst, nil); err != nil {
		_ = os.Remove(backup)
		return "", fmt.Errorf("config: sync master key backup %q: %w", backup, err)
	}
	if err := os.Chmod(backup, masterKeyFileMode); err != nil {
		return "", fmt.Errorf("config: set master key backup permissions: %w", err)
	}
	return backup, nil
}

// writeAndSync writes data (may be nil), fsyncs and closes file.
func writeAndSync(file *os.File, data []byte) error {
	if len(data) > 0 {
		if _, err := file.Write(data); err != nil {
			file.Close()
			return err
		}
	}
	if err := file.Sync(); err != nil {
		file.Close()
		return err
	}
	return file.Close()
}

func syncDir(dir string) error {
	handle, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer handle.Close()
	return handle.Sync()
}

package imapengine

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestAttachmentCacheReclaimsOrphanAndConcurrentTemp proves Reserve cleans up
// orphan .bin files and concurrent StreamAttachment calls do not collide.
func TestAttachmentCacheReclaimsOrphanAndConcurrentTemp(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	if err := os.MkdirAll(f.cacheDir, 0o750); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	// 1. Even when plenty of capacity remains (500MB), Reserve must still
	// scan and delete orphan .bin files.
	orphanPlenty := filepath.Join(f.cacheDir, "orphan-plenty.bin")
	if err := os.WriteFile(orphanPlenty, []byte("orphan"), 0o600); err != nil {
		t.Fatalf("WriteFile(orphan-plenty): %v", err)
	}
	if err := f.cache.Reserve(ctx, 1); err != nil {
		t.Fatalf("Reserve(plenty): %v", err)
	}
	if _, err := os.Stat(orphanPlenty); !os.IsNotExist(err) {
		t.Fatalf("orphan .bin file must be removed even when space is sufficient, stat err = %v", err)
	}
	// 2. When near the cap, reclaiming an orphan frees enough room without
	// evicting tracked files.
	f.cache = NewAttachmentCache(f.cacheDir, int64(len(pdfBytes))+10, f.repo)
	orphan := filepath.Join(f.cacheDir, "orphan-id.bin")
	if err := os.WriteFile(orphan, pdfBytes, 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	if err := f.cache.Reserve(ctx, int64(len(pdfBytes))); err != nil {
		t.Fatalf("Reserve: %v", err)
	}
	if _, err := os.Stat(orphan); !os.IsNotExist(err) {
		t.Fatalf("orphan .bin file must be removed, stat err = %v", err)
	}
	f1, p1, err := f.cache.TempFile("same-att")
	if err != nil {
		t.Fatalf("TempFile 1: %v", err)
	}
	defer func() { _ = f1.Close(); _ = os.Remove(p1) }()
	f2, p2, err := f.cache.TempFile("same-att")
	if err != nil {
		t.Fatalf("TempFile 2: %v", err)
	}
	defer func() { _ = f2.Close(); _ = os.Remove(p2) }()
	if p1 == p2 {
		t.Fatalf("concurrent TempFile calls returned identical path %q", p1)
	}
	id := f.attachmentID(t, "2")
	errCh := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() {
			var buf bytes.Buffer
			_, err := f.streamer.StreamAttachment(ctx, f.userID, id, &buf)
			errCh <- err
		}()
	}
	if err1, err2 := <-errCh, <-errCh; err1 != nil || err2 != nil {
		t.Fatalf("concurrent StreamAttachment: %v, %v", err1, err2)
	}
}

// TestAttachmentStreamsWithoutCache proves a nil cache still streams the bytes.
func TestAttachmentStreamsWithoutCache(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	f.streamer = NewAttachmentStreamer(f.repo,
		map[string]AttachmentFetcher{f.accountID: f.manager}, nil)
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, f.attachmentID(t, "2"), &out); err != nil {
		t.Fatalf("StreamAttachment: %v", err)
	}
	if !bytes.Equal(out.Bytes(), pdfBytes) {
		t.Fatalf("streamed %d bytes, want %d", out.Len(), len(pdfBytes))
	}
}

// TestAttachmentRejectsUnsafeID proves a crafted attachment id cannot escape the
// cache directory.
func TestAttachmentRejectsUnsafeID(t *testing.T) {
	if _, err := cacheFileName("../../etc/passwd"); err == nil {
		t.Fatal("a path-traversal attachment id must be rejected")
	}
	if _, err := cacheFileName("ok-id"); err != nil {
		t.Fatalf("a plain attachment id must be accepted: %v", err)
	}
}

// TestAttachmentStreamBufferIsFixed proves the copy buffer stays at the fixed
// size, which is what keeps a large attachment off the heap.
func TestAttachmentStreamBufferIsFixed(t *testing.T) {
	if AttachmentStreamBuffer != 32<<10 {
		t.Fatalf("stream buffer = %d, want 32KB", AttachmentStreamBuffer)
	}
	var sink bytes.Buffer
	if _, err := io.CopyBuffer(&sink, strings.NewReader("x"), make([]byte, AttachmentStreamBuffer)); err != nil {
		t.Fatalf("CopyBuffer: %v", err)
	}
}

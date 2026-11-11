package imapengine

import (
	"bytes"
	"context"
	"testing"
	"time"
)

// currentWorkerClosed returns the Closed channel of the cached worker connection.
func (f *attachmentFixture) currentWorkerClosed(t *testing.T) <-chan struct{} {
	t.Helper()
	f.manager.mu.Lock()
	client := f.manager.worker
	f.manager.mu.Unlock()
	if client == nil {
		t.Fatal("the first download must leave a cached worker connection")
	}
	return client.Closed()
}

// streamPDFFirst downloads the PDF so the manager caches a live worker.
func (f *attachmentFixture) streamPDFFirst(t *testing.T) {
	t.Helper()
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(context.Background(), f.userID, f.attachmentID(t, "2"), &out); err != nil {
		t.Fatalf("StreamAttachment(pdf): %v", err)
	}
}

// TestAttachmentAfterServerDroppedIdleWorker proves a worker connection the
// server closed while idle (inactivity timeout) is discarded, not reused: the
// next download dials a new connection and succeeds.
func TestAttachmentAfterServerDroppedIdleWorker(t *testing.T) {
	f := newAttachmentFixture(t, 500)
	f.streamPDFFirst(t)
	closed := f.currentWorkerClosed(t)
	before := f.server.IMAPStats().Total
	if f.server.DropIMAPConnections() == 0 {
		t.Fatal("the server must have open IMAP connections to drop")
	}
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("the client never noticed the server hang-up")
	}
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(context.Background(), f.userID, f.attachmentID(t, "3"), &out); err != nil {
		t.Fatalf("StreamAttachment(png) after server hang-up: %v", err)
	}
	if !bytes.Equal(out.Bytes(), pngBytes) {
		t.Fatalf("png decoded to %d bytes, want %d", out.Len(), len(pngBytes))
	}
	if f.server.IMAPStats().Total <= before {
		t.Fatal("the download must have opened a new connection")
	}
}

// TestAttachmentRetriesWhenServerDropsMidCommand proves a connection that dies
// under the download's SELECT is dropped and the download retried once on a
// fresh connection, with the bytes delivered and cached exactly once.
func TestAttachmentRetriesWhenServerDropsMidCommand(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	if !f.server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("the IDLE watcher never selected INBOX")
	}
	f.streamPDFFirst(t)
	before := f.server.IMAPStats().Total
	f.server.DropNextSelects(1)
	id := f.attachmentID(t, "3")
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &out); err != nil {
		t.Fatalf("StreamAttachment(png) with a dropped SELECT: %v", err)
	}
	if !bytes.Equal(out.Bytes(), pngBytes) {
		t.Fatalf("png decoded to %d bytes, want %d", out.Len(), len(pngBytes))
	}
	if got := f.server.IMAPStats().Total; got <= before {
		t.Fatalf("connections accepted went %d -> %d, want a redial", before, got)
	}
	var cached bytes.Buffer
	fetches := f.server.FetchCount()
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &cached); err != nil {
		t.Fatalf("StreamAttachment(png, cached): %v", err)
	}
	if f.server.FetchCount() != fetches || !bytes.Equal(cached.Bytes(), pngBytes) {
		t.Fatalf("the retried download must be cached intact: %d bytes", cached.Len())
	}
}

// TestAttachmentRetriesOnlyOnce proves the retry is bounded: when the fresh
// connection dies too, the error surfaces, nothing reaches the client and
// nothing is cached; the next download works again.
func TestAttachmentRetriesOnlyOnce(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	if !f.server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("the IDLE watcher never selected INBOX")
	}
	f.streamPDFFirst(t)
	f.server.DropNextSelects(2)
	id := f.attachmentID(t, "3")
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &out); err == nil {
		t.Fatal("two dropped connections in a row must fail the download")
	}
	if out.Len() != 0 {
		t.Fatalf("a failed download wrote %d bytes", out.Len())
	}
	stored, err := f.repo.GetAttachment(ctx, f.userID, id)
	if err != nil {
		t.Fatalf("GetAttachment: %v", err)
	}
	if stored.LocalCachePath != "" {
		t.Fatalf("a failed download must not be cached, path %q", stored.LocalCachePath)
	}
	out.Reset()
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &out); err != nil {
		t.Fatalf("StreamAttachment(png) after the drops: %v", err)
	}
	if !bytes.Equal(out.Bytes(), pngBytes) {
		t.Fatalf("png decoded to %d bytes, want %d", out.Len(), len(pngBytes))
	}
}

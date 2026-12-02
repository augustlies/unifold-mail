package handlers_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type failingAttachmentStreamer struct {
	partial []byte
	err     error
}

func (s failingAttachmentStreamer) StreamAttachment(_ context.Context, _, _ string, w io.Writer) (*repository.AttachmentRecord, error) {
	if len(s.partial) > 0 {
		if _, err := w.Write(s.partial); err != nil {
			return nil, err
		}
	}
	return nil, s.err
}

func (s failingAttachmentStreamer) StreamInlineByCID(ctx context.Context, userID, messageID, cid string, w io.Writer) (*repository.AttachmentRecord, error) {
	return s.StreamAttachment(ctx, userID, messageID+"/"+cid, w)
}

func callAttachmentDownload(t *testing.T, f *mailFixture, streamer handlers.AttachmentStreamer, attachmentID string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	handler := handlers.NewAttachmentHandler(f.repo, f.auth, nil, nil, streamer)
	handler.RegisterProtected(mux)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/attachments/"+attachmentID, nil)
	for name, value := range f.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestAttachmentDownloadReturnsErrorBeforeFirstByte(t *testing.T) {
	f := newMailFixture(t)
	if err := f.repo.ReplaceMessageAttachments(context.Background(), f.userID, f.message.ID, []repository.AttachmentRecord{{
		PartID: "2", Filename: "notes.txt", ContentType: "text/plain", Encoding: "8bit", SizeBytes: 20,
	}}); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	attachments, err := f.repo.ListAttachmentsByMessage(context.Background(), f.userID, f.message.ID)
	if err != nil || len(attachments) != 1 {
		t.Fatalf("ListAttachmentsByMessage = %d, %v", len(attachments), err)
	}

	rec := callAttachmentDownload(t, f, failingAttachmentStreamer{err: errors.New("upstream unavailable")}, attachments[0].ID+"/download")
	if code := f.errorCode(rec, http.StatusInternalServerError); code != "INTERNAL_ERROR" {
		t.Fatalf("error code = %q, want INTERNAL_ERROR", code)
	}
	for _, name := range []string{"Content-Disposition", "Content-Length", "X-Content-Type-Options", "Cache-Control"} {
		if got := rec.Header().Get(name); got != "" {
			t.Errorf("%s = %q after a pre-stream failure", name, got)
		}
	}
}

func TestAttachmentDownloadDoesNotAppendErrorAfterStreamingStarts(t *testing.T) {
	f := newMailFixture(t)
	partial := []byte("partial attachment")
	rec := callAttachmentDownload(t, f, failingAttachmentStreamer{
		partial: partial, err: errors.New("upstream interrupted"),
	}, f.attach.ID+"/download")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 after streaming started", rec.Code)
	}
	if got := rec.Body.Bytes(); string(got) != string(partial) {
		t.Fatalf("body = %q, want only the partial attachment bytes", got)
	}
}

func TestAttachmentDownloadDetectsRasterOnlyForGenericInlineParts(t *testing.T) {
	f := newMailFixture(t)
	for _, tc := range []struct {
		name, query, contentType, disposition, extension string
		inline                                           bool
		payload                                          []byte
	}{
		{"preview", "?inline=true", "image/jpeg", "inline", ".jpg", true, []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0}},
		{"download", "", "image/jpeg", "attachment", ".jpg", true, append([]byte{0xff, 0xd8, 0xff}, make([]byte, 600)...)},
		{"non-image", "?inline=true", "application/octet-stream", "attachment", "", true, []byte("<html>not an image</html>")},
		{"regular attachment", "?inline=true", "application/octet-stream", "attachment", "", false, []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const cid = "body-image@example.test"
			err := f.repo.ReplaceMessageAttachments(context.Background(), f.userID, f.message.ID, []repository.AttachmentRecord{{
				PartID: "2", Filename: cid, ContentID: cid, ContentType: "application/octet-stream",
				Encoding: "base64", IsInline: tc.inline,
			}})
			if err != nil {
				t.Fatalf("ReplaceMessageAttachments: %v", err)
			}
			attachments, err := f.repo.ListAttachmentsByMessage(context.Background(), f.userID, f.message.ID)
			if err != nil || len(attachments) != 1 {
				t.Fatalf("ListAttachmentsByMessage = %d, %v", len(attachments), err)
			}
			rec := callAttachmentDownload(t, f, &fakeStreamer{payload: tc.payload}, attachments[0].ID+"/download"+tc.query)
			if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), tc.payload) {
				t.Fatalf("status %d or streamed bytes differ", rec.Code)
			}
			if got := rec.Header().Get("Content-Type"); got != tc.contentType {
				t.Errorf("Content-Type = %q, want %q", got, tc.contentType)
			}
			if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, tc.disposition+";") || !strings.Contains(got, cid+tc.extension) {
				t.Errorf("Content-Disposition = %q", got)
			}
		})
	}
}

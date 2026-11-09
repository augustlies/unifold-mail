package imapengine

import (
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

// TestSyncMessageHeaderEpochAndPre1970Times proves messageHeader uses IsZero()
// instead of <= 0 for fallback checks, preserving Unix Epoch and pre-1970 timestamps.
func TestSyncMessageHeaderEpochAndPre1970Times(t *testing.T) {
	epoch := time.Unix(0, 0).UTC()
	pre1970 := time.Date(1969, 12, 31, 12, 0, 0, 0, time.UTC)
	fixedNow := time.Date(2026, 11, 9, 10, 0, 0, 0, time.UTC)
	w := &SyncWorker{Now: func() time.Time { return fixedNow }}

	// Case 1: InternalDate is Epoch (0ms), Envelope.Date is pre-1970 (<0ms).
	h1 := w.messageHeader(&imapclient.FetchMessageBuffer{
		InternalDate: epoch,
		Envelope:     &imap.Envelope{Date: pre1970},
	})
	if h1.ReceivedAt != 0 || h1.SentAt != pre1970.UnixMilli() {
		t.Fatalf("case 1 got recv=%d sent=%d, want 0/%d", h1.ReceivedAt, h1.SentAt, pre1970.UnixMilli())
	}

	// Case 2: InternalDate is missing (Zero), Envelope.Date is Epoch (0ms).
	h2 := w.messageHeader(&imapclient.FetchMessageBuffer{
		Envelope: &imap.Envelope{Date: epoch},
	})
	if h2.ReceivedAt != 0 || h2.SentAt != 0 {
		t.Fatalf("case 2 got recv=%d sent=%d, want 0/0", h2.ReceivedAt, h2.SentAt)
	}

	// Case 3: InternalDate is pre-1970 (<0ms), Envelope.Date is missing (Zero).
	h3 := w.messageHeader(&imapclient.FetchMessageBuffer{
		InternalDate: pre1970,
		Envelope:     &imap.Envelope{},
	})
	if h3.ReceivedAt != pre1970.UnixMilli() || h3.SentAt != pre1970.UnixMilli() {
		t.Fatalf("case 3 got recv=%d sent=%d, want %d/%d", h3.ReceivedAt, h3.SentAt, pre1970.UnixMilli(), pre1970.UnixMilli())
	}

	// Case 4: Both InternalDate and Envelope.Date are missing (Zero).
	h4 := w.messageHeader(&imapclient.FetchMessageBuffer{})
	if h4.ReceivedAt != fixedNow.UnixMilli() || h4.SentAt != fixedNow.UnixMilli() {
		t.Fatalf("case 4 got recv=%d sent=%d, want %d", h4.ReceivedAt, h4.SentAt, fixedNow.UnixMilli())
	}
}

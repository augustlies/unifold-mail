package imapengine

import (
	"testing"
	"time"
)

func TestInboxPollInterval(t *testing.T) {
	if InboxPollInterval != 30*time.Second {
		t.Fatalf("InboxPollInterval = %v, want 30s", InboxPollInterval)
	}
}

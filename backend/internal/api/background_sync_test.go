package api

import "testing"

func TestBackgroundSyncStateCoalescesAndEscalates(t *testing.T) {
	var state backgroundSyncState
	if !state.request(false) {
		t.Fatal("first request should start a sync")
	}
	if state.request(false) || state.request(true) {
		t.Fatal("requests during a sync should be coalesced")
	}
	again, full := state.complete()
	if !again || !full {
		t.Fatalf("pending state = (%v, %v), want one full follow-up", again, full)
	}
	if again, _ := state.complete(); again {
		t.Fatal("coalesced follow-up should clear the pending state")
	}
	if !state.request(false) {
		t.Fatal("a request after completion should start a new sync")
	}
}

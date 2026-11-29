package imapengine

import "testing"

func TestInboxPollStateDetectsInitialAndUIDChanges(t *testing.T) {
	var state inboxPollState
	if resync, changed := state.observe(10, 5, 4); !resync || changed {
		t.Fatalf("first poll = resync %v changed %v, want true/false", resync, changed)
	}
	if resync, changed := state.observe(10, 6, 4); resync || !changed {
		t.Fatalf("same-count UIDNEXT advance = resync %v changed %v, want false/true", resync, changed)
	}
	if resync, changed := state.observe(10, 6, 3); !resync || !changed {
		t.Fatalf("count decrease = resync %v changed %v, want true/true", resync, changed)
	}
	if resync, changed := state.observe(10, 5, 3); !resync || !changed {
		t.Fatalf("UIDNEXT regression = resync %v changed %v, want true/true", resync, changed)
	}
	if resync, changed := state.observe(11, 1, 1); !resync || !changed {
		t.Fatalf("UIDVALIDITY change = resync %v changed %v, want true/true", resync, changed)
	}
	if resync, changed := state.observe(11, 1, 1); resync || changed {
		t.Fatalf("unchanged poll = resync %v changed %v, want false/false", resync, changed)
	}
}

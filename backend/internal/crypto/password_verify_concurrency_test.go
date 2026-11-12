package crypto

import (
	"testing"
	"time"
)

// argonVerifyCapacity is the global Argon2id budget the review asks for:
// 2 x 64MB in flight, so a burst of logins cannot exhaust the 1GB container.
const argonVerifyCapacity = 2

// TestReviewPasswordVerifyCapsConcurrentArgon2id pins the global Argon2id
// capacity: on a 1GB host a handful of parallel password checks must not be
// able to allocate 8 x 64MB at the same time.
func TestReviewPasswordVerifyCapsConcurrentArgon2id(t *testing.T) {
	hash, err := HashPassword("review-p3-02-password")
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}

	// The semaphore is process-wide, so the test observes it from the outside:
	// it holds every slot itself and checks that a verification cannot start
	// until a slot is handed back.
	held := make([]func(), 0, argonVerifyCapacity)
	for i := 0; i < argonVerifyCapacity; i++ {
		held = append(held, acquireArgonSlot())
	}
	started := make(chan struct{})
	done := make(chan struct{})
	go func() {
		close(started)
		ok, err := VerifyPassword("review-p3-02-password", hash)
		if err != nil || !ok {
			t.Errorf("VerifyPassword = %v, %v; want true, nil", ok, err)
		}
		close(done)
	}()
	<-started
	select {
	case <-done:
		t.Fatalf("VerifyPassword ran while all %d Argon2id slots were taken: "+
			"concurrent derivations are unbounded", argonVerifyCapacity)
	case <-time.After(200 * time.Millisecond):
	}
	for _, release := range held {
		release()
	}
	select {
	case <-done:
	case <-time.After(2 * time.Minute):
		t.Fatal("VerifyPassword never finished after the Argon2id slots were released")
	}
}

// TestReviewPasswordVerifyReleasesArgon2idSlot proves the capacity is not
// leaked: sequential verifications keep working after a burst.
func TestReviewPasswordVerifyReleasesArgon2idSlot(t *testing.T) {
	hash, err := HashPassword("review-p3-02-sequential")
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 2+2; i++ {
			if ok, err := VerifyPassword("review-p3-02-sequential", hash); err != nil || !ok {
				t.Errorf("VerifyPassword #%d = %v, %v; want true, nil", i, ok, err)
				return
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Minute):
		t.Fatal("sequential verifications blocked: the Argon2id slot was not released")
	}
}

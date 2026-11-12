package crypto

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"

	"golang.org/x/crypto/argon2"
)

const (
	// Argon2id parameters are fixed by docs/BLUEPRINT.md 3.2.
	argonTime    = 3
	argonMemory  = 64 * 1024
	argonThreads = 2
	argonKeyLen  = 32
	argonSaltLen = 16

	// argonMaxConcurrent caps how many Argon2id derivations run at once. Each
	// one allocates argonMemory (64MB), so an unbounded burst of login or
	// password checks would exhaust the 1GB container budget.
	argonMaxConcurrent = 2
)

// argonSlots is the process-wide Argon2id semaphore shared by hashing and
// verification.
var argonSlots = make(chan struct{}, argonMaxConcurrent)

// acquireArgonSlot blocks until an Argon2id derivation slot is free and
// returns the release function.
func acquireArgonSlot() func() {
	argonSlots <- struct{}{}
	var once sync.Once
	return func() { once.Do(func() { <-argonSlots }) }
}

// ErrInvalidPasswordHash means the stored PHC string cannot be parsed or its
// parameters are outside the accepted bounds.
var ErrInvalidPasswordHash = errors.New("crypto: invalid password hash")

// argonBounds rejects absurd parameters so a tampered database row cannot
// turn a login attempt into a memory-exhaustion event.
type argonParams struct {
	memory  uint32
	time    uint32
	threads uint8
	salt    []byte
	hash    []byte
}

// HashPassword derives an Argon2id hash and returns a standard PHC string:
// $argon2id$v=19$m=65536,t=3,p=2$<salt>$<hash>.
func HashPassword(plain string) (string, error) {
	salt := make([]byte, argonSaltLen)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return "", fmt.Errorf("crypto: generate salt: %w", err)
	}
	release := acquireArgonSlot()
	hash := argon2.IDKey([]byte(plain), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	release()
	enc := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemory, argonTime, argonThreads,
		enc.EncodeToString(salt), enc.EncodeToString(hash),
	), nil
}

// VerifyPassword reports whether plain matches encodedHash. A malformed hash
// is an error; a simple mismatch returns (false, nil). Comparison is
// constant-time.
func VerifyPassword(plain, encodedHash string) (bool, error) {
	params, err := parsePasswordHash(encodedHash)
	if err != nil {
		return false, err
	}
	release := acquireArgonSlot()
	computed := argon2.IDKey([]byte(plain), params.salt, params.time,
		params.memory, params.threads, uint32(len(params.hash)))
	release()
	return subtle.ConstantTimeCompare(computed, params.hash) == 1, nil
}

func parsePasswordHash(encoded string) (*argonParams, error) {
	// Leading "$" produces an empty first field.
	parts := strings.Split(strings.TrimSpace(encoded), "$")
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" {
		return nil, ErrInvalidPasswordHash
	}

	version, ok := strings.CutPrefix(parts[2], "v=")
	if !ok {
		return nil, ErrInvalidPasswordHash
	}
	if v, err := strconv.Atoi(version); err != nil || v != argon2.Version {
		return nil, fmt.Errorf("%w: unsupported version", ErrInvalidPasswordHash)
	}

	params := &argonParams{}
	seen := 0
	for _, field := range strings.Split(parts[3], ",") {
		key, value, ok := strings.Cut(field, "=")
		if !ok {
			return nil, ErrInvalidPasswordHash
		}
		n, err := strconv.ParseUint(value, 10, 32)
		if err != nil {
			return nil, ErrInvalidPasswordHash
		}
		switch key {
		case "m":
			params.memory = uint32(n)
			seen |= 1
		case "t":
			params.time = uint32(n)
			seen |= 2
		case "p":
			if n == 0 || n > 255 {
				return nil, ErrInvalidPasswordHash
			}
			params.threads = uint8(n)
			seen |= 4
		default:
			return nil, ErrInvalidPasswordHash
		}
	}
	if seen != 7 || !params.withinBounds() {
		return nil, ErrInvalidPasswordHash
	}

	enc := base64.RawStdEncoding
	salt, err := enc.DecodeString(parts[4])
	if err != nil || len(salt) < 8 || len(salt) > 64 {
		return nil, fmt.Errorf("%w: bad salt", ErrInvalidPasswordHash)
	}
	hash, err := enc.DecodeString(parts[5])
	if err != nil || len(hash) < 16 || len(hash) > 128 {
		return nil, fmt.Errorf("%w: bad digest", ErrInvalidPasswordHash)
	}
	params.salt, params.hash = salt, hash
	return params, nil
}

func (p *argonParams) withinBounds() bool {
	const (
		maxMemory  = 256 * 1024 // 256 MiB
		maxTime    = 10
		maxThreads = 16
	)
	return p.memory >= 8*1024 && p.memory <= maxMemory &&
		p.time >= 1 && p.time <= maxTime &&
		p.threads >= 1 && p.threads <= maxThreads
}

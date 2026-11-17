package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

const (
	// EnvBodyCacheMaxMB caps the total compressed size (in MiB) of cached
	// message bodies before background caching stops. Set to 0 to disable
	// background caching (on-demand opens still store bodies).
	EnvBodyCacheMaxMB = "UNIFOLD_BODY_CACHE_MAX_MB"

	// DefaultBodyCacheMaxMB is the default 1 GiB disk budget for message_bodies.
	DefaultBodyCacheMaxMB = 1024
)

// BodyCacheMaxMBFromEnv reads UNIFOLD_BODY_CACHE_MAX_MB from the environment.
// Unset or empty returns DefaultBodyCacheMaxMB; 0 disables background caching;
// negative or non-integer values return an error.
func BodyCacheMaxMBFromEnv() (int64, error) {
	return ParseBodyCacheMaxMB(os.Getenv(EnvBodyCacheMaxMB))
}

// ParseBodyCacheMaxMB parses a raw UNIFOLD_BODY_CACHE_MAX_MB value.
func ParseBodyCacheMaxMB(raw string) (int64, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return DefaultBodyCacheMaxMB, nil
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("config: %s must be a non-negative integer", EnvBodyCacheMaxMB)
	}
	return n, nil
}

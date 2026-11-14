package config

import (
	"fmt"
	"net/url"
	"os"
	"strings"
)

const (
	// EnvAICatalogURL configures the remote models.dev catalog JSON URL.
	// Set to "off" (case-insensitive) to disable automatic background updates.
	EnvAICatalogURL = "UNIFOLD_AI_CATALOG_URL"

	// DefaultAICatalogURL is the default upstream models.dev catalog URL.
	DefaultAICatalogURL = "https://models.dev/api.json"
)

// AICatalogURLFromEnv reads UNIFOLD_AI_CATALOG_URL from the environment.
// Unset or empty returns DefaultAICatalogURL; "off" (case-insensitive)
// returns "" to disable automatic updates; any other value must be an
// https:// URL with a non-empty host.
func AICatalogURLFromEnv() (string, error) {
	return parseAICatalogURL(os.Getenv(EnvAICatalogURL))
}

func parseAICatalogURL(raw string) (string, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return DefaultAICatalogURL, nil
	}
	if strings.EqualFold(v, "off") {
		return "", nil
	}
	u, err := url.Parse(v)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", fmt.Errorf("config: %s must be \"off\" or an https:// URL with a host", EnvAICatalogURL)
	}
	return v, nil
}

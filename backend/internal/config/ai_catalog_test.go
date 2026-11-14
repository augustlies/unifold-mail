package config

import "testing"

func TestAICatalogURLFromEnv(t *testing.T) {
	t.Run("default when unset", func(t *testing.T) {
		t.Setenv(EnvAICatalogURL, "")
		got, err := AICatalogURLFromEnv()
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != DefaultAICatalogURL {
			t.Fatalf("got %q, want %q", got, DefaultAICatalogURL)
		}
	})

	t.Run("off disables refresh", func(t *testing.T) {
		for _, v := range []string{"off", "OFF", " Off "} {
			t.Setenv(EnvAICatalogURL, v)
			got, err := AICatalogURLFromEnv()
			if err != nil {
				t.Fatalf("value %q: unexpected error: %v", v, err)
			}
			if got != "" {
				t.Fatalf("value %q: got %q, want empty", v, got)
			}
		}
	})

	t.Run("non-https rejected", func(t *testing.T) {
		for _, v := range []string{"http://models.dev/api.json", "ftp://models.dev/api.json", "https://", "not-a-url"} {
			t.Setenv(EnvAICatalogURL, v)
			if _, err := AICatalogURLFromEnv(); err == nil {
				t.Fatalf("value %q: expected error, got nil", v)
			}
		}
	})
}

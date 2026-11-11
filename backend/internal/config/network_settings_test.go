package config

import (
	"errors"
	"net/netip"
	"strings"
	"testing"
)

// networkEnv builds a getenv func over a fixed map.
func networkEnv(env map[string]string) func(string) string {
	return func(key string) string { return env[key] }
}

func TestNetworkSettingsDefaultsToSecureCookiesAndNoProxy(t *testing.T) {
	settings, err := LoadNetworkSettings(networkEnv(nil))
	if err != nil {
		t.Fatalf("LoadNetworkSettings: %v", err)
	}
	if settings.CookieSecure != CookieSecureAlways {
		t.Fatalf("CookieSecure = %q, want %q", settings.CookieSecure, CookieSecureAlways)
	}
	if len(settings.TrustedProxies) != 0 {
		t.Fatalf("TrustedProxies = %v, want empty", settings.TrustedProxies)
	}
}

func TestNetworkSettingsNilGetenvUsesDefaults(t *testing.T) {
	settings, err := LoadNetworkSettings(nil)
	if err != nil {
		t.Fatalf("LoadNetworkSettings: %v", err)
	}
	if settings.CookieSecure != CookieSecureAlways || len(settings.TrustedProxies) != 0 {
		t.Fatalf("settings = %+v, want defaults", settings)
	}
}

func TestNetworkSettingsCookieSecureSpellings(t *testing.T) {
	cases := map[string]CookieSecureMode{
		"":         CookieSecureAlways,
		"true":     CookieSecureAlways,
		"1":        CookieSecureAlways,
		"always":   CookieSecureAlways,
		"  TRUE  ": CookieSecureAlways,
		"Always":   CookieSecureAlways,
		"auto":     CookieSecureAuto,
		"AUTO":     CookieSecureAuto,
		" Auto ":   CookieSecureAuto,
		"false":    CookieSecureOff,
		"0":        CookieSecureOff,
		"off":      CookieSecureOff,
		"OFF":      CookieSecureOff,
	}
	for raw, want := range cases {
		settings, err := LoadNetworkSettings(networkEnv(map[string]string{EnvCookieSecure: raw}))
		if err != nil {
			t.Fatalf("LoadNetworkSettings(%q): %v", raw, err)
		}
		if settings.CookieSecure != want {
			t.Fatalf("LoadNetworkSettings(%q).CookieSecure = %q, want %q", raw, settings.CookieSecure, want)
		}
	}
}

func TestNetworkSettingsRejectsUnknownCookieSecure(t *testing.T) {
	for _, raw := range []string{"yes", "sometimes", "2", "alwayss", "offf"} {
		_, err := LoadNetworkSettings(networkEnv(map[string]string{EnvCookieSecure: raw}))
		if !errors.Is(err, ErrInvalidNetworkSetting) {
			t.Fatalf("LoadNetworkSettings(%q) error = %v, want ErrInvalidNetworkSetting", raw, err)
		}
		if !strings.Contains(err.Error(), EnvCookieSecure) {
			t.Fatalf("error %q does not name %s", err, EnvCookieSecure)
		}
		if strings.Contains(err.Error(), raw) {
			t.Fatalf("error %q echoes the rejected value %q", err, raw)
		}
	}
}

func TestNetworkSettingsParsesTrustedProxies(t *testing.T) {
	raw := " 172.30.53.53/32 , 10.0.0.0/8 ,192.168.1.7, fd00::1 ,2001:db8::/32, "
	settings, err := LoadNetworkSettings(networkEnv(map[string]string{EnvTrustedProxies: raw}))
	if err != nil {
		t.Fatalf("LoadNetworkSettings: %v", err)
	}
	want := []netip.Prefix{
		netip.MustParsePrefix("172.30.53.53/32"),
		netip.MustParsePrefix("10.0.0.0/8"),
		netip.MustParsePrefix("192.168.1.7/32"),
		netip.MustParsePrefix("fd00::1/128"),
		netip.MustParsePrefix("2001:db8::/32"),
	}
	if len(settings.TrustedProxies) != len(want) {
		t.Fatalf("TrustedProxies = %v, want %v", settings.TrustedProxies, want)
	}
	for i := range want {
		if settings.TrustedProxies[i] != want[i] {
			t.Fatalf("TrustedProxies[%d] = %v, want %v", i, settings.TrustedProxies[i], want[i])
		}
	}
}

func TestNetworkSettingsMasksHostBits(t *testing.T) {
	settings, err := LoadNetworkSettings(networkEnv(map[string]string{EnvTrustedProxies: "10.1.2.3/8"}))
	if err != nil {
		t.Fatalf("LoadNetworkSettings: %v", err)
	}
	if len(settings.TrustedProxies) != 1 || settings.TrustedProxies[0] != netip.MustParsePrefix("10.0.0.0/8") {
		t.Fatalf("TrustedProxies = %v, want [10.0.0.0/8]", settings.TrustedProxies)
	}
}

func TestNetworkSettingsEmptyTrustedProxies(t *testing.T) {
	for _, raw := range []string{"", "   ", " , , "} {
		settings, err := LoadNetworkSettings(networkEnv(map[string]string{EnvTrustedProxies: raw}))
		if err != nil {
			t.Fatalf("LoadNetworkSettings(%q): %v", raw, err)
		}
		if len(settings.TrustedProxies) != 0 {
			t.Fatalf("LoadNetworkSettings(%q).TrustedProxies = %v, want empty", raw, settings.TrustedProxies)
		}
	}
}

func TestNetworkSettingsRejectsTrustEveryone(t *testing.T) {
	for _, raw := range []string{"0.0.0.0/0", "::/0", "172.30.53.53/32,0.0.0.0/0"} {
		_, err := LoadNetworkSettings(networkEnv(map[string]string{EnvTrustedProxies: raw}))
		if !errors.Is(err, ErrInvalidNetworkSetting) {
			t.Fatalf("LoadNetworkSettings(%q) error = %v, want ErrInvalidNetworkSetting", raw, err)
		}
		if !strings.Contains(err.Error(), EnvTrustedProxies) {
			t.Fatalf("error %q does not name %s", err, EnvTrustedProxies)
		}
	}
}

func TestNetworkSettingsRejectsBadProxyEntries(t *testing.T) {
	for _, raw := range []string{"not-an-ip", "10.0.0.0/33", "10.0.0.0/", "172.30.53.53/32,bogus", "fd00::1/129"} {
		_, err := LoadNetworkSettings(networkEnv(map[string]string{EnvTrustedProxies: raw}))
		if !errors.Is(err, ErrInvalidNetworkSetting) {
			t.Fatalf("LoadNetworkSettings(%q) error = %v, want ErrInvalidNetworkSetting", raw, err)
		}
		if strings.Contains(err.Error(), raw) {
			t.Fatalf("error %q echoes the rejected value %q", err, raw)
		}
	}
}

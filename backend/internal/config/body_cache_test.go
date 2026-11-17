package config

import "testing"

func TestParseBodyCacheMaxMB(t *testing.T) {
	t.Parallel()
	cases := []struct {
		raw     string
		want    int64
		wantErr bool
	}{
		{"", DefaultBodyCacheMaxMB, false},
		{"   ", DefaultBodyCacheMaxMB, false},
		{"0", 0, false},
		{"512", 512, false},
		{"-1", 0, true},
		{"abc", 0, true},
	}
	for _, tc := range cases {
		got, err := ParseBodyCacheMaxMB(tc.raw)
		if (err != nil) != tc.wantErr {
			t.Errorf("ParseBodyCacheMaxMB(%q) err=%v, wantErr=%v", tc.raw, err, tc.wantErr)
			continue
		}
		if !tc.wantErr && got != tc.want {
			t.Errorf("ParseBodyCacheMaxMB(%q)=%d, want %d", tc.raw, got, tc.want)
		}
	}
}

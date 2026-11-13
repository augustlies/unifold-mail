package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestBiviaClassifyRequestAndCategories(t *testing.T) {
	cases := []struct {
		label string
		want  string
		prob  float64
	}{
		{"重要", "important", 0.91},
		{"订阅推广", "promo", 0.84},
		{"账单订单", "billing", 0.95},
		{"验证码", "otp", 0.99},
	}

	for _, tc := range cases {
		t.Run(tc.label, func(t *testing.T) {
			var gotPath, gotAuth string
			var gotBody biviaRequest
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				gotPath = r.URL.Path
				gotAuth = r.Header.Get("Authorization")
				if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
					t.Fatalf("decode body: %v", err)
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{
					"status":       "answered",
					"abstain":      false,
					"value":        tc.label,
					"probability":  tc.prob,
					"distribution": map[string]float64{tc.label: tc.prob},
				})
			}))
			defer srv.Close()

			clf, err := NewClassifier(Config{
				Provider: "bivia",
				BaseURL:  srv.URL,
				APIKey:   "bivia-secret-key",
			}, srv.Client())
			if err != nil {
				t.Fatalf("NewClassifier: %v", err)
			}

			res, err := clf.Classify(context.Background(), Mail{
				FromName:    "Bob",
				FromAddress: "bob@example.com",
				Subject:     "Notice",
				Body:        strings.Repeat("a", 2500),
			})
			if err != nil {
				t.Fatalf("Classify: %v", err)
			}
			if gotPath != "/choice" {
				t.Fatalf("path = %q, want /choice", gotPath)
			}
			if gotAuth != "Bearer bivia-secret-key" {
				t.Fatalf("auth = %q, want Bearer bivia-secret-key", gotAuth)
			}
			if gotBody.Question != biviaQuestion {
				t.Fatalf("question mismatch: %q", gotBody.Question)
			}
			wantChoices := []string{"重要", "订阅推广", "账单订单", "验证码"}
			if !reflect.DeepEqual(gotBody.Choices, wantChoices) {
				t.Fatalf("choices = %v, want %v", gotBody.Choices, wantChoices)
			}
			if utf8.RuneCountInString(gotBody.State) > StateMaxRunes {
				t.Fatalf("state runes = %d, want <= %d", utf8.RuneCountInString(gotBody.State), StateMaxRunes)
			}
			if res.Category != tc.want || res.Confidence != tc.prob {
				t.Fatalf("got %+v, want {%s %v}", res, tc.want, tc.prob)
			}
		})
	}
}

func TestBiviaAbstainRefusedAndErrors(t *testing.T) {
	t.Run("abstain_true", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":      "answered",
				"abstain":     true,
				"value":       "重要",
				"probability": 0.4,
			})
		}))
		defer srv.Close()

		clf, err := NewClassifier(Config{Provider: "bivia", BaseURL: srv.URL, APIKey: "k"}, srv.Client())
		if err != nil {
			t.Fatalf("NewClassifier: %v", err)
		}
		res, err := clf.Classify(context.Background(), Mail{Subject: "x"})
		if err != nil {
			t.Fatalf("Classify: %v", err)
		}
		if res.Category != "other" || res.Confidence != 0 {
			t.Fatalf("got %+v, want {other 0}", res)
		}
	})

	t.Run("status_refused", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":  "refused",
				"abstain": false,
			})
		}))
		defer srv.Close()

		clf, err := NewClassifier(Config{Provider: "bivia", BaseURL: srv.URL, APIKey: "k"}, srv.Client())
		if err != nil {
			t.Fatalf("NewClassifier: %v", err)
		}
		res, err := clf.Classify(context.Background(), Mail{Subject: "x"})
		if err != nil {
			t.Fatalf("Classify: %v", err)
		}
		if res.Category != "other" || res.Confidence != 0 {
			t.Fatalf("got %+v, want {other 0}", res)
		}
	})

	t.Run("unknown_value", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":      "answered",
				"abstain":     false,
				"value":       "未知",
				"probability": 0.8,
			})
		}))
		defer srv.Close()

		clf, err := NewClassifier(Config{Provider: "bivia", BaseURL: srv.URL, APIKey: "k"}, srv.Client())
		if err != nil {
			t.Fatalf("NewClassifier: %v", err)
		}
		_, err = clf.Classify(context.Background(), Mail{Subject: "x"})
		var ue *UpstreamError
		if !errors.As(err, &ue) || ue.Kind != "bad_response" {
			t.Fatalf("err = %v, want bad_response", err)
		}
	})

	statuses := []struct {
		code int
		kind string
	}{
		{401, "unauthorized"},
		{429, "rate_limited"},
		{500, "upstream"},
	}
	for _, st := range statuses {
		t.Run(st.kind, func(t *testing.T) {
			secret := "super-secret-bivia-key-123"
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(st.code)
				_, _ = w.Write([]byte(`{"error":"bad ` + secret + `"}`))
			}))
			defer srv.Close()

			clf, err := NewClassifier(Config{Provider: "bivia", BaseURL: srv.URL, APIKey: secret}, srv.Client())
			if err != nil {
				t.Fatalf("NewClassifier: %v", err)
			}
			_, err = clf.Classify(context.Background(), Mail{Subject: "x"})
			var ue *UpstreamError
			if !errors.As(err, &ue) || ue.Kind != st.kind {
				t.Fatalf("err = %v, want kind %s", err, st.kind)
			}
			if strings.Contains(err.Error(), secret) {
				t.Fatalf("error leaked secret: %v", err)
			}
		})
	}
}

func TestBiviaNotTranslator(t *testing.T) {
	_, err := NewTranslator(Config{Provider: "bivia", APIKey: "k"}, nil)
	if !errors.Is(err, ErrNotTranslator) {
		t.Fatalf("err = %v, want ErrNotTranslator", err)
	}
}

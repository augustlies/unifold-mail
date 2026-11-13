package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestJevClassifyRequestAndCategories(t *testing.T) {
	cases := []struct {
		label string
		want  string
		conf  float64
	}{
		{"重要", "important", 0.92},
		{"订阅推广", "promo", 0.85},
		{"账单订单", "billing", 0.97},
		{"验证码", "otp", 0.99},
	}

	for _, tc := range cases {
		t.Run(tc.label, func(t *testing.T) {
			var gotPath, gotAuth string
			var gotBody jevRequest
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				gotPath = r.URL.Path
				gotAuth = r.Header.Get("Authorization")
				if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
					t.Fatalf("decode body: %v", err)
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{
					"answers": map[string]any{
						"cat": map[string]any{
							"choice":     tc.label,
							"confidence": tc.conf,
						},
					},
				})
			}))
			defer srv.Close()

			clf, err := NewClassifier(Config{
				Provider: "jev",
				BaseURL:  srv.URL,
				APIKey:   "jev-secret-key",
			}, srv.Client())
			if err != nil {
				t.Fatalf("NewClassifier: %v", err)
			}

			res, err := clf.Classify(context.Background(), Mail{
				FromName:    "Alice",
				FromAddress: "alice@example.com",
				Subject:     "Hello",
				Body:        strings.Repeat("中", 2500),
			})
			if err != nil {
				t.Fatalf("Classify: %v", err)
			}
			if gotPath != "/systemone" {
				t.Fatalf("path = %q, want /systemone", gotPath)
			}
			if gotAuth != "Bearer jev-secret-key" {
				t.Fatalf("auth = %q, want Bearer jev-secret-key", gotAuth)
			}
			if gotBody.Model != "jev-latest" {
				t.Fatalf("model = %q, want jev-latest", gotBody.Model)
			}
			if utf8.RuneCountInString(gotBody.State) > StateMaxRunes {
				t.Fatalf("state runes = %d, want <= %d", utf8.RuneCountInString(gotBody.State), StateMaxRunes)
			}
			q, ok := gotBody.Questions["cat"]
			if !ok || q.Type != "choice" || q.Instructions != ClassifyQuestion {
				t.Fatalf("unexpected question: %+v", q)
			}
			if len(q.Criteria) != len(CategoryCriteria) {
				t.Fatalf("criteria len = %d, want %d", len(q.Criteria), len(CategoryCriteria))
			}
			for k, v := range CategoryCriteria {
				if q.Criteria[k] != v {
					t.Fatalf("criteria[%q] = %q, want %q", k, q.Criteria[k], v)
				}
			}
			if res.Category != tc.want || res.Confidence != tc.conf {
				t.Fatalf("got %+v, want {%s %v}", res, tc.want, tc.conf)
			}
		})
	}
}

func TestJevUnknownChoiceAndErrors(t *testing.T) {
	t.Run("unknown_choice", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"cat": map[string]any{"choice": "未知类别", "confidence": 0.5},
				},
			})
		}))
		defer srv.Close()

		clf, err := NewClassifier(Config{Provider: "jev", BaseURL: srv.URL, APIKey: "k"}, srv.Client())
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
			secret := "super-secret-jev-key-123"
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(st.code)
				_, _ = w.Write([]byte(`{"error":"bad ` + secret + `"}`))
			}))
			defer srv.Close()

			clf, err := NewClassifier(Config{Provider: "jev", BaseURL: srv.URL, APIKey: secret}, srv.Client())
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

func TestJevNotTranslator(t *testing.T) {
	_, err := NewTranslator(Config{Provider: "jev", APIKey: "k"}, nil)
	if !errors.Is(err, ErrNotTranslator) {
		t.Fatalf("err = %v, want ErrNotTranslator", err)
	}
}

package handlers_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestAICatalogEndpoints(t *testing.T) {
	f := newMailFixture(t)

	t.Run("classify includes typesafe-jev, translate excludes it", func(t *testing.T) {
		rec := aiCall(f, http.MethodGet, "/api/v1/ai/catalog?group=classify", "", "", false)
		if rec.Code != http.StatusOK {
			t.Fatalf("classify status = %d, want 200: %s", rec.Code, rec.Body.String())
		}
		var out struct {
			Data struct {
				Source    string `json:"source"`
				Providers []struct {
					ID         string `json:"id"`
					ModelCount int    `json:"model_count"`
				} `json:"providers"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode classify: %v", err)
		}
		if out.Data.Source == "" || len(out.Data.Providers) == 0 {
			t.Fatalf("empty catalog response: %+v", out.Data)
		}
		foundJev := false
		for _, p := range out.Data.Providers {
			if p.ID == "typesafe-jev" {
				foundJev = true
				break
			}
		}
		if !foundJev {
			t.Fatalf("expected typesafe-jev in classify catalog")
		}

		rec2 := aiCall(f, http.MethodGet, "/api/v1/ai/catalog?group=translate", "", "", false)
		if rec2.Code != http.StatusOK {
			t.Fatalf("translate status = %d, want 200", rec2.Code)
		}
		var out2 struct {
			Data struct {
				Providers []struct {
					ID string `json:"id"`
				} `json:"providers"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec2.Body.Bytes(), &out2); err != nil {
			t.Fatalf("decode translate: %v", err)
		}
		for _, p := range out2.Data.Providers {
			if p.ID == "typesafe-jev" {
				t.Fatalf("did not expect typesafe-jev in translate catalog")
			}
		}
	})

	t.Run("invalid group returns 400", func(t *testing.T) {
		rec := aiCall(f, http.MethodGet, "/api/v1/ai/catalog?group=bogus", "", "", false)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", rec.Code)
		}
	})

	t.Run("agent token rejected with 401", func(t *testing.T) {
		rec := aiCall(f, http.MethodGet, "/api/v1/ai/catalog", "", "gy_pat_invalid_for_human_route", false)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("catalog models unknown id 404 and kimi alias works", func(t *testing.T) {
		rec404 := aiCall(f, http.MethodGet, "/api/v1/ai/catalog/does-not-exist/models", "", "", false)
		if rec404.Code != http.StatusNotFound {
			t.Fatalf("unknown id status = %d, want 404", rec404.Code)
		}

		recKimi := aiCall(f, http.MethodGet, "/api/v1/ai/catalog/kimi/models", "", "", false)
		if recKimi.Code != http.StatusOK {
			t.Fatalf("kimi alias status = %d, want 200: %s", recKimi.Code, recKimi.Body.String())
		}
		var out struct {
			Data struct {
				ProviderID string `json:"provider_id"`
				Models     []struct {
					ID string `json:"id"`
				} `json:"models"`
			} `json:"data"`
		}
		if err := json.Unmarshal(recKimi.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode kimi models: %v", err)
		}
		if out.Data.ProviderID != "kimi" || len(out.Data.Models) == 0 {
			t.Fatalf("unexpected kimi models response: %+v", out.Data)
		}
	})
}

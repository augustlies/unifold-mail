package handlers

import (
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
)

type aiCatalogProviderView struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Protocol      string `json:"protocol"`
	BaseURL       string `json:"base_url"`
	Doc           string `json:"doc,omitempty"`
	KeyOptional   bool   `json:"key_optional,omitempty"`
	ModelOptional bool   `json:"model_optional,omitempty"`
	ClassifyOnly  bool   `json:"classify_only,omitempty"`
	ModelCount    int    `json:"model_count"`
}

type aiCatalogView struct {
	Source      string                  `json:"source"`
	GeneratedAt string                  `json:"generated_at"`
	Providers   []aiCatalogProviderView `json:"providers"`
}

type aiCatalogModelsView struct {
	ProviderID string                    `json:"provider_id"`
	Models     []aiprovider.CatalogModel `json:"models"`
}

// Catalog handles GET /api/v1/ai/catalog?group=classify|translate.
func (h *AIHandler) Catalog(w http.ResponseWriter, r *http.Request) *apiError {
	group := strings.TrimSpace(r.URL.Query().Get("group"))
	if group == "" {
		group = aiGroupClassify
	}
	if group != aiGroupClassify && group != aiGroupTranslate {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "invalid group")
	}
	source, generatedAt := aiprovider.CatalogInfo()
	raw := aiprovider.CatalogProviders(group)
	providers := make([]aiCatalogProviderView, 0, len(raw))
	for _, p := range raw {
		providers = append(providers, aiCatalogProviderView{
			ID:            p.ID,
			Name:          p.Name,
			Protocol:      p.Protocol,
			BaseURL:       p.BaseURL,
			Doc:           p.Doc,
			KeyOptional:   p.KeyOptional,
			ModelOptional: p.ModelOptional,
			ClassifyOnly:  p.ClassifyOnly,
			ModelCount:    len(p.Models),
		})
	}
	middleware.WriteJSON(w, http.StatusOK, aiCatalogView{
		Source:      source,
		GeneratedAt: generatedAt,
		Providers:   providers,
	})
	return nil
}

// CatalogModels handles GET /api/v1/ai/catalog/{id}/models.
func (h *AIHandler) CatalogModels(w http.ResponseWriter, r *http.Request) *apiError {
	id := strings.TrimSpace(r.PathValue("id"))
	models, ok := aiprovider.CatalogModels(id)
	if !ok {
		return fail(http.StatusNotFound, "NOT_FOUND", "catalog provider not found")
	}
	if models == nil {
		models = []aiprovider.CatalogModel{}
	}
	middleware.WriteJSON(w, http.StatusOK, aiCatalogModelsView{
		ProviderID: id,
		Models:     models,
	})
	return nil
}

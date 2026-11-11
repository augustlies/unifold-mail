package handlers

import (
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	approvalDisplayHTML = "html"
	approvalDisplayText = "text"
)

// approvalDetailView extends approvalView with the full stored body
// alternatives, the visible-text projection of body_html and the mismatch flag.
// It never carries the token plaintext or token_hash (AGENTS.md 铁律 6).
type approvalDetailView struct {
	approvalView
	BodyText     string `json:"body_text"`
	BodyHTML     string `json:"body_html"`
	BodyHTMLText string `json:"body_html_text"`
	DisplayBody  string `json:"display_body"`
	BodyMismatch bool   `json:"body_mismatch"`
}

// Get serves GET /api/v1/approvals/{id} for a human reviewer, returning the
// complete outbound message body that would be sent alongside its visible-text
// consistency check. List keeps the 200-rune preview; Get never truncates.
func (h *ApprovalHandler) Get(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanReviewer(r); err != nil {
		return err
	}
	userID := middleware.CurrentUserID(r)
	id := strings.TrimSpace(r.PathValue("id"))
	approval, err := h.Repo.GetApproval(r.Context(), userID, id)
	if err != nil {
		return approvalError(err, "could not load the approval")
	}
	views, err := h.views(r, userID, []repository.Approval{*approval})
	if err != nil || len(views) != 1 {
		return approvalError(err, "could not load the approval")
	}
	displayBody := approvalDisplayText
	if strings.TrimSpace(approval.BodyHTML) != "" {
		displayBody = approvalDisplayHTML
	}
	middleware.WriteJSON(w, http.StatusOK, approvalDetailView{
		approvalView: views[0],
		BodyText:     approval.BodyText,
		BodyHTML:     approval.BodyHTML,
		BodyHTMLText: approvalVisibleText(approval.BodyHTML),
		DisplayBody:  displayBody,
		BodyMismatch: bodiesDiffer(approval.BodyText, approval.BodyHTML),
	})
	return nil
}

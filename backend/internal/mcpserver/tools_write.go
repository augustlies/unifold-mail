package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// ToolOrganizeEmails is the batch organise tool (permission >= organize).
const ToolOrganizeEmails = "organize_emails"

// organizeActions are the actions an Agent may run. delete_permanently is
// absent on purpose and is refused by RejectAgentPermanentDelete first.
var organizeActions = map[string]bool{
	"mark_read": true, "mark_unread": true, "star": true, "unstar": true,
	"archive": true, "trash": true, "move": true,
}

// folderActions move mail; archive and trash file it into the folder of that
// role, move into target_folder_id. A batch may contain at most one of them.
var folderActions = map[string]string{"archive": "archive", "trash": "trash", "move": ""}

// registerWriteTools registers every tool that changes mail state.
func registerWriteTools(s *server.MCPServer, deps Deps) {
	s.AddTool(organizeEmailsTool(), organizeEmailsHandler(deps))
	s.AddTool(createDraftTool(), createDraftHandler(deps))
	s.AddTool(sendEmailTool(), sendEmailHandler(deps))
}

func organizeEmailsTool() mcp.Tool {
	return mcp.NewTool(ToolOrganizeEmails,
		mcp.WithDescription("Organise mail of the mailboxes this agent token may access: "+
			"mark_read, mark_unread, star, unstar, archive, trash, move. Permanent deletion is never allowed. "+
			"The whole batch is refused when any message is out of scope (other mailbox, trash or junk)."),
		mcp.WithArray("message_ids", mcp.Required(), mcp.WithStringItems(),
			mcp.Description("Message ids (from search_emails or read_email_thread).")),
		mcp.WithArray("actions", mcp.Required(), mcp.WithStringItems(),
			mcp.Description("One or more actions applied to every message, in order.")),
		mcp.WithString("target_folder_id", mcp.Description("Destination folder id, required by move.")),
		mcp.WithReadOnlyHintAnnotation(false),
		mcp.WithDestructiveHintAnnotation(false),
		mcp.WithIdempotentHintAnnotation(true),
		mcp.WithOpenWorldHintAnnotation(true),
	)
}

// organizePlan is a fully validated batch: nothing has been applied yet.
type organizePlan struct {
	ids      []string
	actions  []string
	accounts []string
	target   string // destination folder of the folder action, if any
}

// organizeResult is the JSON payload of organize_emails.
type organizeResult struct {
	Applied        bool     `json:"applied"`
	Actions        []string `json:"actions"`
	Count          int      `json:"count"`
	TargetFolderID string   `json:"target_folder_id,omitempty"`
}

// organizeEmailsHandler may return early on any refusal. Each call, refused or
// not, still leaves exactly one audit_logs row (actor_type agent_token,
// action organize_emails, sanitized arguments with actions and message_ids,
// is_error and the refusal reason): Server.auditToolResult and auditToolError,
// registered as tools/call hooks in New, run after every handler return.
func organizeEmailsHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, call mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionOrganize); err != nil {
			return toolScopeError(err), nil
		}
		agent, ok := middleware.AgentFromCtx(ctx)
		if !ok {
			return mcp.NewToolResultError("an agent token is required"), nil
		}
		actions := call.GetStringSlice("actions", nil)
		// The permanent-delete guard runs before any validation or write, so
		// no sibling action of the same batch can slip through.
		if err := middleware.RejectAgentPermanentDelete(ctx, actions); err != nil {
			return toolScopeError(err), nil
		}
		plan, err := planOrganize(ctx, deps, agent.UserID, call.GetStringSlice("message_ids", nil),
			actions, call.GetString("target_folder_id", ""))
		if err != nil {
			return toolScopeError(err), nil
		}
		if err := applyOrganize(ctx, deps, agent.UserID, plan); err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		payload, err := json.Marshal(organizeResult{Applied: true, Actions: plan.actions,
			Count: len(plan.ids), TargetFolderID: plan.target})
		if err != nil {
			return mcp.NewToolResultError("encode organize result: " + err.Error()), nil
		}
		return mcp.NewToolResultText(string(payload)), nil
	}
}

// planOrganize validates the whole batch before anything runs: known actions,
// every message readable, inside the whitelist and outside trash/junk, and a
// usable destination for the folder action.
func planOrganize(ctx context.Context, deps Deps, userID string, rawIDs, rawActions []string,
	targetFolderID string) (*organizePlan, error) {
	plan := &organizePlan{ids: uniqueValues(rawIDs, false), actions: uniqueValues(rawActions, true)}
	if len(plan.ids) == 0 {
		return nil, errors.New("INVALID_REQUEST: at least one message id is required")
	}
	if len(plan.actions) == 0 {
		return nil, errors.New("INVALID_REQUEST: at least one action is required")
	}
	folderAction := ""
	for _, action := range plan.actions {
		if !organizeActions[action] {
			return nil, fmt.Errorf("INVALID_REQUEST: unknown action %q; available actions: mark_read, mark_unread, star, unstar, archive, trash, move", action)
		}
		if _, moves := folderActions[action]; moves {
			if folderAction != "" {
				return nil, errors.New("INVALID_REQUEST: only one of archive, trash and move per call")
			}
			folderAction = action
		}
	}
	roles := &folderRoles{deps: deps, userID: userID}
	seen := map[string]bool{}
	for _, id := range plan.ids {
		header, err := deps.Repo.GetMessage(ctx, userID, id)
		if errors.Is(err, repository.ErrNotFound) || (err == nil && header == nil) {
			return nil, fmt.Errorf("NOT_FOUND: message %s not found", id)
		}
		if err != nil {
			return nil, fmt.Errorf("load message: %w", err)
		}
		if err := checkMessageScope(ctx, roles, *header); err != nil {
			return nil, err
		}
		if !seen[header.AccountID] {
			seen[header.AccountID] = true
			plan.accounts = append(plan.accounts, header.AccountID)
		}
	}
	if folderAction == "" {
		return plan, nil
	}
	if len(plan.accounts) != 1 {
		return nil, fmt.Errorf("INVALID_REQUEST: %s needs messages of a single mailbox", folderAction)
	}
	target, err := resolveTargetFolder(ctx, deps, userID, plan.accounts[0], folderAction, targetFolderID)
	if err != nil {
		return nil, err
	}
	plan.target = target
	return plan, nil
}

// resolveTargetFolder picks the destination of archive/trash by folder role
// and checks a move destination belongs to the mailbox and is not trash/junk
// (trash has its own action; junk is never reachable by an Agent).
func resolveTargetFolder(ctx context.Context, deps Deps, userID, accountID, action, targetFolderID string) (string, error) {
	folders, err := deps.Repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return "", fmt.Errorf("list folders: %w", err)
	}
	if role := folderActions[action]; role != "" {
		for _, folder := range folders {
			if folder.Role == role {
				return folder.ID, nil
			}
		}
		return "", fmt.Errorf("NOT_FOUND: the mailbox has no %s folder", role)
	}
	targetFolderID = strings.TrimSpace(targetFolderID)
	if targetFolderID == "" {
		return "", errors.New("INVALID_REQUEST: target_folder_id is required for move")
	}
	for _, folder := range folders {
		if folder.ID == targetFolderID {
			if err := middleware.AgentFolderFilter(ctx).CheckRole(folder.Role); err != nil {
				return "", err
			}
			return folder.ID, nil
		}
	}
	return "", fmt.Errorf("NOT_FOUND: folder %s not found in the mailbox", targetFolderID)
}

// applyOrganize runs the same four steps as the HTTP batch-action handler for
// each action: Repo.ApplyBatchAction (optimistic update + sync_actions queue),
// wake the Worker, broadcast message.updated with the same payload shape.
func applyOrganize(ctx context.Context, deps Deps, userID string, plan *organizePlan) error {
	for _, action := range plan.actions {
		target := ""
		if _, moves := folderActions[action]; moves {
			target = plan.target
		}
		if err := deps.Repo.ApplyBatchAction(ctx, userID, plan.ids, action, target); err != nil {
			return fmt.Errorf("apply %s: %w", action, err)
		}
		if deps.Wake != nil {
			for _, accountID := range plan.accounts {
				deps.Wake(userID, accountID)
			}
		}
		if deps.Hub != nil {
			deps.Hub.Publish(events.Event{
				Type: events.TypeMessageUpdated, UserID: userID,
				Data: map[string]any{"message_ids": plan.ids, "action": action, "target_folder_id": target},
			})
		}
	}
	return nil
}

// uniqueValues trims, drops blanks and duplicates; lower folds action names.
func uniqueValues(values []string, lower bool) []string {
	out := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if lower {
			value = strings.ToLower(value)
		}
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

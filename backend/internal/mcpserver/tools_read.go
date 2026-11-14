package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Tool names exposed by the read-only tool set.
const (
	ToolListAccounts = "list_accounts"
)

// registerReadTools registers every read-only tool (permission >= read) on s.
func registerReadTools(s *server.MCPServer, deps Deps) {
	s.AddTool(listAccountsTool(), listAccountsHandler(deps))
	s.AddTool(searchEmailsTool(), searchEmailsHandler(deps))
	s.AddTool(readEmailThreadTool(), readEmailThreadHandler(deps))
	s.AddTool(listPendingApprovalsTool(), listPendingApprovalsHandler(deps))
	s.AddTool(waitForVerificationCodeTool(), waitForVerificationCodeHandler(deps))
}

func listAccountsTool() mcp.Tool {
	return mcp.NewTool(ToolListAccounts,
		mcp.WithDescription("List the mailboxes this agent token may access, with a folder sync summary. "+
			"Credentials are never returned. "+
			"Results are live: the user may add mailboxes at any time, so call this again instead of caching the list."),
		mcp.WithReadOnlyHintAnnotation(true),
		mcp.WithDestructiveHintAnnotation(false),
		mcp.WithIdempotentHintAnnotation(true),
		mcp.WithOpenWorldHintAnnotation(false),
	)
}

// accountView is the explicit DTO of one mailbox. It is copied field by field
// from repository.Account so no credential column (encrypted_credential,
// encrypted_dek, IMAP/SMTP usernames) can ever reach an MCP response.
type accountView struct {
	ID            string         `json:"id"`
	EmailAddress  string         `json:"email_address"`
	DisplayName   string         `json:"display_name"`
	Color         string         `json:"color"`
	ProviderCode  string         `json:"provider_code"`
	ReceiveOnly   bool           `json:"receive_only"`
	SyncEnabled   bool           `json:"sync_enabled"`
	Status        string         `json:"status"`
	LastSyncedAt  int64          `json:"last_synced_at"`
	FolderSummary folderOverview `json:"folder_summary"`
}

// folderOverview is the folder sync summary of one mailbox.
type folderOverview struct {
	TotalFolders  int `json:"total_folders"`
	SyncedFolders int `json:"synced_folders"`
	UnreadCount   int `json:"unread_count"`
	TotalMessages int `json:"total_messages"`
}

// listAccountsResult is the JSON payload of list_accounts.
type listAccountsResult struct {
	Accounts []accountView `json:"accounts"`
	Count    int           `json:"count"`
}

func listAccountsHandler(deps Deps) server.ToolHandlerFunc {
	return func(ctx context.Context, _ mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if err := middleware.CheckAgentPermission(ctx, middleware.AgentPermissionRead); err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		agent, ok := middleware.AgentFromCtx(ctx)
		if !ok {
			return mcp.NewToolResultError("an agent token is required"), nil
		}
		accounts, err := deps.Repo.ListAccounts(ctx, agent.UserID)
		if err != nil {
			return mcp.NewToolResultError(fmt.Sprintf("list accounts: %v", err)), nil
		}
		views := make([]accountView, 0, len(accounts))
		for _, account := range accounts {
			if middleware.CheckAccountAllowedCtx(ctx, account.ID) != nil {
				continue
			}
			view := newAccountView(account)
			folders, err := deps.Repo.ListFoldersByAccount(ctx, agent.UserID, account.ID)
			if err != nil {
				return mcp.NewToolResultError(fmt.Sprintf("list folders: %v", err)), nil
			}
			view.FolderSummary = summarizeFolders(ctx, folders)
			views = append(views, view)
		}
		payload, err := json.Marshal(listAccountsResult{Accounts: views, Count: len(views)})
		if err != nil {
			return mcp.NewToolResultError("encode accounts: " + err.Error()), nil
		}
		return mcp.NewToolResultText(string(payload)), nil
	}
}

// newAccountView copies the whitelisted fields of one account.
func newAccountView(account repository.Account) accountView {
	return accountView{
		ID:           account.ID,
		EmailAddress: account.EmailAddress,
		DisplayName:  account.DisplayName,
		Color:        account.Color,
		ProviderCode: account.ProviderCode,
		ReceiveOnly:  account.ReceiveOnly,
		SyncEnabled:  account.SyncEnabled,
		Status:       account.Status,
		LastSyncedAt: account.LastSyncedAt,
	}
}

// summarizeFolders counts the folders an Agent may see; trash and junk are
// hidden by the shared Agent folder guard.
func summarizeFolders(ctx context.Context, folders []repository.Folder) folderOverview {
	guard := middleware.AgentFolderFilter(ctx)
	summary := folderOverview{}
	for _, folder := range folders {
		if !guard.AllowsRole(folder.Role) {
			continue
		}
		summary.TotalFolders++
		if folder.SyncEnabled {
			summary.SyncedFolders++
		}
		summary.UnreadCount += folder.UnreadCount
		summary.TotalMessages += folder.TotalCount
	}
	return summary
}

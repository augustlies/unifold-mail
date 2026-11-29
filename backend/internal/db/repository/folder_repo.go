package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// Folder is a row of folders: one IMAP mailbox of one account. SyncEnabled is
// false for Gmail's All Mail / Important labels, which duplicate INBOX.
type Folder struct {
	ID            string `json:"id"`
	UserID        string `json:"user_id"`
	AccountID     string `json:"account_id"`
	RemoteName    string `json:"remote_name"`
	DisplayName   string `json:"display_name"`
	Role          string `json:"role"`
	SyncEnabled   bool   `json:"sync_enabled"`
	UIDValidity   int64  `json:"uid_validity"`
	UIDNext       int64  `json:"uid_next"`
	HighestModSeq int64  `json:"highest_modseq"`
	UnreadCount   int    `json:"unread_count"`
	TotalCount    int    `json:"total_count"`
	CreatedAt     int64  `json:"created_at"`
	UpdatedAt     int64  `json:"updated_at"`
}

// NewFolder is one folder to upsert. The caller fills Role and SyncEnabled from
// imapengine.ClassifyFolder, so the Gmail label filter is decided once, at
// discovery time.
type NewFolder struct {
	RemoteName  string
	DisplayName string
	Role        string
	SyncEnabled bool
	DemotedFrom string
}

const folderColumns = `id, user_id, account_id, remote_name, display_name, role,
	sync_enabled, uid_validity, uid_next, highest_modseq, unread_count,
	total_count, created_at, updated_at`

// UpsertFolders inserts or refreshes the folders of one account and returns the
// stored rows ordered by role then name. A folder that already exists keeps its
// sync state (uid_validity, uid_next, highest_modseq), its counters, its
// sync_enabled flag and a non-custom role (or one the user picked in the
// settings screen), so a rediscovery run never overrules UpdateFolderOptions;
// only the display name is refreshed, and the role only when the existing row
// is still 'custom' and the incoming classification is specific. The sync flag
// is written on insert only: the classifier reports true for ordinary folders,
// so re-applying it would re-enable a folder the user turned off. The account
// must belong to userID.
func (r *Repository) UpsertFolders(ctx context.Context, userID, accountID string, folders []NewFolder) ([]Folder, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	if _, err := r.GetAccount(ctx, userID, accountID); err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("repository: upsert folders: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	now := nowMillis()
	for _, folder := range folders {
		remoteName := strings.TrimSpace(folder.RemoteName)
		if remoteName == "" {
			return nil, fmt.Errorf("%w: folder remote name is required", ErrInvalidArgument)
		}
		displayName := defaultString(strings.TrimSpace(folder.DisplayName), remoteName)
		role := defaultString(strings.TrimSpace(folder.Role), "custom")
		demotedFrom := strings.TrimSpace(folder.DemotedFrom)
		// The sync flag is only written on insert: a rediscovery run must not
		// overrule a user who enabled a folder the classifier disabled.
		_, err := tx.ExecContext(ctx, `
			INSERT INTO folders (id, user_id, account_id, remote_name, display_name,
				role, sync_enabled, uid_validity, uid_next, highest_modseq,
				unread_count, total_count, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, ?, ?)
			ON CONFLICT(account_id, remote_name) DO UPDATE SET
				display_name = excluded.display_name,
				role = CASE
					WHEN ? != '' AND folders.role = ? THEN 'custom'
					WHEN folders.role = 'custom' AND excluded.role != 'custom' THEN excluded.role
					ELSE folders.role
				END,
				updated_at = excluded.updated_at
			WHERE folders.user_id = excluded.user_id`,
			newID(), userID, accountID, remoteName, displayName, role,
			boolToInt(folder.SyncEnabled), now, now, demotedFrom, demotedFrom)
		if err != nil {
			return nil, fmt.Errorf("repository: upsert folder %s: %w", remoteName, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("repository: upsert folders: %w", err)
	}
	return r.ListFoldersByAccount(ctx, userID, accountID)
}

// ListFoldersByAccount returns every folder of one mailbox of userID, ordered
// by role then remote name so the sidebar order is stable.
func (r *Repository) ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]Folder, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+folderColumns+` FROM folders
		 WHERE user_id = ? AND account_id = ?
		 ORDER BY role ASC, remote_name ASC`, userID, accountID)
	if err != nil {
		return nil, fmt.Errorf("repository: query folders: %w", err)
	}
	defer rows.Close()

	folders := make([]Folder, 0, 8)
	for rows.Next() {
		folder, err := scanFolder(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan folder: %w", err)
		}
		folders = append(folders, *folder)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: query folders: %w", err)
	}
	return folders, nil
}

// FolderByRemoteName looks up one synchronized IMAP folder of an account.
func (r *Repository) FolderByRemoteName(ctx context.Context, userID, accountID, remoteName string) (*Folder, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" || strings.TrimSpace(remoteName) == "" {
		return nil, fmt.Errorf("%w: user id, account id and remote folder are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx, `
		SELECT `+folderColumns+` FROM folders
		WHERE user_id = ? AND account_id = ? AND remote_name = ?`,
		userID, accountID, remoteName)
	folder, err := scanFolder(row)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, fmt.Errorf("folder %s: %w", remoteName, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get folder by remote name: %w", err)
	}
	return folder, nil
}

// UpdateFolderSyncState stores the IMAP sync cursors of one folder and
// recomputes its total_count and unread_count from the stored messages, so the
// sidebar reflects the sync that just ran. A changed uid_validity invalidates
// the cached UIDs, so uid_next and highest_modseq are reset to the supplied
// values (the caller re-syncs from scratch).
func (r *Repository) UpdateFolderSyncState(ctx context.Context, userID, folderID string, uidValidity, uidNext, highestModSeq int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	if uidValidity < 0 || uidNext < 0 || highestModSeq < 0 {
		return fmt.Errorf("%w: sync cursors must not be negative", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE folders SET uid_validity = ?, uid_next = ?, highest_modseq = ?,
			total_count = (SELECT COUNT(*) FROM messages
				WHERE messages.user_id = folders.user_id
				  AND messages.folder_id = folders.id),
			unread_count = (SELECT COUNT(*) FROM messages
				WHERE messages.user_id = folders.user_id
				  AND messages.folder_id = folders.id
				  AND messages.is_read = 0),
			updated_at = ?
		WHERE user_id = ? AND id = ?`,
		uidValidity, uidNext, highestModSeq, nowMillis(), userID, folderID)
	if err != nil {
		return fmt.Errorf("repository: update folder sync state: %w", err)
	}
	return requireAffected(res, "folder "+folderID)
}

// FolderRoles lists the roles a user may assign to a folder. The classifier
// picks one at discovery time; this is the set the settings screen may choose
// from when a server reports no special-use attribute.
var FolderRoles = []string{"inbox", "sent", "drafts", "trash", "junk", "archive", "all", "important", "custom"}

// IsFolderRole reports whether role is one of FolderRoles.
func IsFolderRole(role string) bool {
	for _, known := range FolderRoles {
		if role == known {
			return true
		}
	}
	return false
}

// UpdateFolderOptions lets a user override what discovery decided for one
// folder: its role and whether it takes part in syncing. A nil field is left
// untouched, so the settings screen can send only what changed. The folder must
// belong to the account of userID, otherwise it is reported as missing.
func (r *Repository) UpdateFolderOptions(ctx context.Context, userID, accountID, folderID string, role *string, syncEnabled *bool) (*Folder, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" || strings.TrimSpace(folderID) == "" {
		return nil, fmt.Errorf("%w: user id, account id and folder id are required", ErrInvalidArgument)
	}
	if role == nil && syncEnabled == nil {
		return nil, fmt.Errorf("%w: a role or a sync flag is required", ErrInvalidArgument)
	}
	normalizedRole := ""
	if role != nil {
		normalizedRole = strings.ToLower(strings.TrimSpace(*role))
		if !IsFolderRole(normalizedRole) {
			return nil, fmt.Errorf("%w: unknown folder role %q", ErrInvalidArgument, normalizedRole)
		}
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE folders SET
			role = CASE WHEN ? = '' THEN role ELSE ? END,
			sync_enabled = CASE WHEN ? < 0 THEN sync_enabled ELSE ? END,
			updated_at = ?
		WHERE user_id = ? AND account_id = ? AND id = ?`,
		normalizedRole, normalizedRole,
		syncFlag(syncEnabled), syncFlag(syncEnabled),
		nowMillis(), userID, accountID, folderID)
	if err != nil {
		return nil, fmt.Errorf("repository: update folder options: %w", err)
	}
	if err := requireAffected(res, "folder "+folderID); err != nil {
		return nil, err
	}
	return r.getFolder(ctx, userID, accountID, folderID)
}

// getFolder reads one folder of one mailbox of userID.
func (r *Repository) getFolder(ctx context.Context, userID, accountID, folderID string) (*Folder, error) {
	row := r.db.QueryRowContext(ctx,
		`SELECT `+folderColumns+` FROM folders
		 WHERE user_id = ? AND account_id = ? AND id = ?`, userID, accountID, folderID)
	folder, err := scanFolder(row)
	if err != nil {
		if err == ErrNotFound {
			return nil, err
		}
		return nil, fmt.Errorf("repository: query folder: %w", err)
	}
	return folder, nil
}

// syncFlag encodes the tri-state of the sync switch: -1 leaves the column
// untouched, 0 disables and 1 enables.
func syncFlag(syncEnabled *bool) int {
	if syncEnabled == nil {
		return -1
	}
	return boolToInt(*syncEnabled)
}

func scanFolder(row rowScanner) (*Folder, error) {
	var folder Folder
	var syncEnabled int
	err := row.Scan(&folder.ID, &folder.UserID, &folder.AccountID,
		&folder.RemoteName, &folder.DisplayName, &folder.Role, &syncEnabled,
		&folder.UIDValidity, &folder.UIDNext, &folder.HighestModSeq,
		&folder.UnreadCount, &folder.TotalCount, &folder.CreatedAt,
		&folder.UpdatedAt)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	folder.SyncEnabled = syncEnabled != 0
	return &folder, nil
}

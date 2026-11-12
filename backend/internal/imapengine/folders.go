package imapengine

import (
	"strings"

	"github.com/emersion/go-imap/v2"
)

// Folder roles stored in folders.role (docs/BLUEPRINT.md §2.7).
const (
	RoleInbox     = "inbox"
	RoleSent      = "sent"
	RoleDrafts    = "drafts"
	RoleTrash     = "trash"
	RoleJunk      = "junk"
	RoleArchive   = "archive"
	RoleAll       = "all"
	RoleImportant = "important"
	RoleCustom    = "custom"
)

// specialUseRoles maps the RFC 6154 / RFC 8457 SPECIAL-USE attributes to a
// role. \Inbox is not a real attribute (INBOX is always the INBOX), but some
// servers echo it, so it is accepted here as well.
var specialUseRoles = map[string]string{
	`\inbox`:     RoleInbox,
	`\sent`:      RoleSent,
	`\drafts`:    RoleDrafts,
	`\trash`:     RoleTrash,
	`\junk`:      RoleJunk,
	`\archive`:   RoleArchive,
	`\all`:       RoleAll,
	`\important`: RoleImportant,
}

// nameRoles is the fallback table used when a server sends no SPECIAL-USE
// attribute. Keys are lower-cased and whitespace-collapsed remote names, so
// "Sent Items", "已发送" and "[Gmail]/Sent Mail" all resolve.
var nameRoles = map[string]string{
	"inbox": RoleInbox, "收件箱": RoleInbox, "收信匣": RoleInbox,

	"sent": RoleSent, "sent items": RoleSent, "sent messages": RoleSent,
	"sent mail": RoleSent, "sent mails": RoleSent, "已发送": RoleSent,
	"已发送邮件": RoleSent, "已寄出": RoleSent,

	"drafts": RoleDrafts, "draft": RoleDrafts, "草稿": RoleDrafts,
	"草稿箱": RoleDrafts,

	"trash": RoleTrash, "deleted": RoleTrash, "deleted items": RoleTrash,
	"deleted messages": RoleTrash, "bin": RoleTrash, "已删除": RoleTrash,
	"已删除邮件": RoleTrash, "废纸篓": RoleTrash, "垃圾箱": RoleTrash,

	"junk": RoleJunk, "spam": RoleJunk, "junk e-mail": RoleJunk,
	"junk email": RoleJunk, "bulk mail": RoleJunk, "垃圾邮件": RoleJunk,
	"广告邮件": RoleJunk, "垃圾箱邮件": RoleJunk,

	"archive": RoleArchive, "archives": RoleArchive, "归档": RoleArchive,
	"归档邮件": RoleArchive, "存档": RoleArchive,

	"all": RoleAll, "all mail": RoleAll, "所有邮件": RoleAll,
	"所有信箱": RoleAll,

	"important": RoleImportant, "重要": RoleImportant,
	"重要邮件": RoleImportant,
}

// gmailOnlyRoles are the Gmail label folders that duplicate INBOX content.
var gmailOnlyRoles = map[string]bool{RoleAll: true, RoleImportant: true}

// gmailDuplicateNames are the four Gmail label names (English and Chinese UI)
// that mirror every message already present in INBOX. They are matched on the
// normalised full remote name, so a plain "All Mail" folder of another
// provider keeps syncing.
var gmailDuplicateNames = map[string]string{
	"[gmail]/all mail":  RoleAll,
	"[gmail]/所有邮件":      RoleAll,
	"[gmail]/important": RoleImportant,
	"[gmail]/重要":        RoleImportant,
}

// ClassifyFolder normalises one IMAP LIST entry into a folder role and decides
// whether the folder takes part in synchronisation.
//
// SPECIAL-USE attributes win over the name table. Gmail's [Gmail]/All Mail and
// [Gmail]/Important mirror every message already present in INBOX, so they are
// classified as all/important with syncEnabled=false (docs/BLUEPRINT.md §2.2).
// The filter applies to Gmail mailboxes (provider_code = 'gmail') and to any
// mailbox whose LIST entry carries \All / \Important or one of the four
// [Gmail]/... names, which covers a Google Workspace mailbox configured as
// "custom". A user label such as "Work/All Mail" carries neither and keeps
// syncing.
func ClassifyFolder(providerCode, remoteName string, attrs []string) (role string, syncEnabled bool) {
	role = roleFromAttrs(attrs)
	if role == "" {
		role = roleFromName(remoteName)
	}
	if role == "" {
		role = RoleCustom
	}
	if isGmailDuplicate(providerCode, remoteName, attrs) {
		return role, false
	}
	return role, true
}

// isGmailDuplicate reports whether the LIST entry is one of Gmail's duplicate
// labels: the \All / \Important SPECIAL-USE attributes, one of the four Gmail
// full names, or a Gmail mailbox whose top-level folder is named like one of
// them. A nested user label such as "Work/All Mail" is never matched by name.
func isGmailDuplicate(providerCode, remoteName string, attrs []string) bool {
	if gmailOnlyRoles[roleFromAttrs(attrs)] {
		return true
	}
	name := normalizeFolderName(remoteName)
	if _, ok := gmailDuplicateNames[name]; ok {
		return true
	}
	return gmailOnlyRoles[nameRoles[name]] && isGmailProvider(providerCode)
}

// roleFromAttrs returns the first SPECIAL-USE role found in attrs, or "".
func roleFromAttrs(attrs []string) string {
	for _, attr := range attrs {
		if role, ok := specialUseRoles[strings.ToLower(strings.TrimSpace(attr))]; ok {
			return role
		}
	}
	return ""
}

// roleFromName resolves a role from the remote name. The full name is tried
// first ("[Gmail]/All Mail"), then the last hierarchy segment ("All Mail"), so
// both "[Gmail]/Sent Mail" and "INBOX/Sent" resolve.
func roleFromName(remoteName string) string {
	name := normalizeFolderName(remoteName)
	if name == "" {
		return ""
	}
	if role, ok := nameRoles[name]; ok {
		return role
	}
	if idx := strings.LastIndexAny(name, "/."); idx >= 0 {
		if role, ok := nameRoles[strings.TrimSpace(name[idx+1:])]; ok {
			return role
		}
	}
	return ""
}

// normalizeFolderName lower-cases a remote name and collapses whitespace so
// "Sent  Items" and "sent items" compare equal.
func normalizeFolderName(remoteName string) string {
	return strings.Join(strings.Fields(strings.ToLower(remoteName)), " ")
}

// isGmailProvider reports whether providerCode identifies a Gmail mailbox.
func isGmailProvider(providerCode string) bool {
	code := strings.ToLower(strings.TrimSpace(providerCode))
	return code == "gmail" || code == "google" || code == "google_workspace"
}

// FolderInfo is one classified folder ready for repository.UpsertFolders.
// SyncEnabled is false for Gmail's All Mail / Important labels.
type FolderInfo struct {
	RemoteName  string `json:"remote_name"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	SyncEnabled bool   `json:"sync_enabled"`
	DemotedFrom string `json:"demoted_from,omitempty"`
}

// ClassifyListData converts the result of an IMAP LIST into FolderInfo values.
// Entries flagged \Noselect or \NonExistent cannot hold messages and are
// dropped, as are duplicates of the same remote name.
func ClassifyListData(providerCode string, list []imap.ListData) []FolderInfo {
	folders := make([]FolderInfo, 0, len(list))
	hasSpecial := make([]bool, 0, len(list))
	seen := make(map[string]bool, len(list))
	for _, item := range list {
		name := strings.TrimSpace(item.Mailbox)
		if name == "" || seen[name] || hasAttr(item.Attrs, imap.MailboxAttrNoSelect) ||
			hasAttr(item.Attrs, imap.MailboxAttrNonExistent) {
			continue
		}
		seen[name] = true
		attrs := make([]string, 0, len(item.Attrs))
		for _, attr := range item.Attrs {
			attrs = append(attrs, string(attr))
		}
		role, syncEnabled := ClassifyFolder(providerCode, name, attrs)
		folders = append(folders, FolderInfo{
			RemoteName:  name,
			DisplayName: displayNameOf(name),
			Role:        role,
			SyncEnabled: syncEnabled,
		})
		hasSpecial = append(hasSpecial, roleFromAttrs(attrs) != "")
	}
	dedupeFolderRoles(folders, hasSpecial)
	return folders
}

func dedupeFolderRoles(folders []FolderInfo, hasSpecial []bool) {
	bestIdx := make(map[string]int, 8)
	for i := range folders {
		role := folders[i].Role
		if role == "" || role == RoleCustom {
			continue
		}
		prev, ok := bestIdx[role]
		if !ok {
			bestIdx[role] = i
			continue
		}
		if folderBeats(folders[i], hasSpecial[i], folders[prev], hasSpecial[prev]) {
			folders[prev].DemotedFrom = role
			folders[prev].Role = RoleCustom
			bestIdx[role] = i
		} else {
			folders[i].DemotedFrom = role
			folders[i].Role = RoleCustom
		}
	}
}

func folderBeats(a FolderInfo, aSpecial bool, b FolderInfo, bSpecial bool) bool {
	if aSpecial != bSpecial {
		return aSpecial
	}
	aGmail := strings.HasPrefix(strings.ToLower(a.RemoteName), "[gmail]/")
	bGmail := strings.HasPrefix(strings.ToLower(b.RemoteName), "[gmail]/")
	if aGmail != bGmail {
		return aGmail
	}
	return a.RemoteName < b.RemoteName
}

func hasAttr(attrs []imap.MailboxAttr, want imap.MailboxAttr) bool {
	for _, attr := range attrs {
		if attr == want {
			return true
		}
	}
	return false
}

// displayNameOf strips the hierarchy prefix so "[Gmail]/All Mail" shows as
// "All Mail" while a plain "INBOX" stays untouched.
func displayNameOf(remoteName string) string {
	if idx := strings.LastIndex(remoteName, "/"); idx >= 0 && idx+1 < len(remoteName) {
		return strings.TrimSpace(remoteName[idx+1:])
	}
	return remoteName
}

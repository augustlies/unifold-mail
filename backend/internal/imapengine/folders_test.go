package imapengine

import (
	"testing"

	"github.com/emersion/go-imap/v2"
)

func TestClassifyFolderSpecialUseAttrs(t *testing.T) {
	cases := []struct {
		name     string
		provider string
		remote   string
		attrs    []string
		wantRole string
		wantSync bool
	}{
		{"inbox attr", "netease", "INBOX", []string{`\HasNoChildren`}, RoleInbox, true},
		{"sent attr", "netease", "Sent Messages", []string{`\Sent`, `\HasNoChildren`}, RoleSent, true},
		{"drafts attr", "qq", "Drafts", []string{`\Drafts`}, RoleDrafts, true},
		{"trash attr", "outlook", "Deleted Items", []string{`\Trash`}, RoleTrash, true},
		{"junk attr", "outlook", "Junk Email", []string{`\Junk`}, RoleJunk, true},
		{"archive attr", "custom", "Archives", []string{`\Archive`}, RoleArchive, true},
		{"all attr gmail", "gmail", "[Gmail]/All Mail", []string{`\All`, `\HasNoChildren`}, RoleAll, false},
		{"important attr gmail", "gmail", "[Gmail]/Important", []string{`\Important`}, RoleImportant, false},
		{"attr beats name", "netease", "已发送", []string{`\Drafts`}, RoleDrafts, true},
		{"case insensitive attr", "qq", "Sent", []string{`\SENT`}, RoleSent, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			role, syncEnabled := ClassifyFolder(tc.provider, tc.remote, tc.attrs)
			if role != tc.wantRole || syncEnabled != tc.wantSync {
				t.Fatalf("ClassifyFolder(%q, %q, %v) = (%q, %v), want (%q, %v)",
					tc.provider, tc.remote, tc.attrs, role, syncEnabled, tc.wantRole, tc.wantSync)
			}
		})
	}
}

func TestClassifyFolderNameFallback(t *testing.T) {
	cases := []struct {
		provider, remote, wantRole string
	}{
		{"netease", "INBOX", RoleInbox},
		{"netease", "收件箱", RoleInbox},
		{"netease", "已发送", RoleSent},
		{"netease", "已发送邮件", RoleSent},
		{"netease", "草稿箱", RoleDrafts},
		{"netease", "已删除", RoleTrash},
		{"netease", "垃圾邮件", RoleJunk},
		{"netease", "归档", RoleArchive},
		{"qq", "Sent Messages", RoleSent},
		{"qq", "Drafts", RoleDrafts},
		{"qq", "Deleted Messages", RoleTrash},
		{"qq", "Spam", RoleJunk},
		{"outlook", "Sent Items", RoleSent},
		{"outlook", "Deleted Items", RoleTrash},
		{"outlook", "Junk Email", RoleJunk},
		{"outlook", "Archive", RoleArchive},
		{"custom", "Sent  Items", RoleSent},
		{"custom", "INBOX/Sent", RoleSent},
		{"custom", "Work/Projects", RoleCustom},
		{"custom", "发票", RoleCustom},
		{"custom", "", RoleCustom},
	}
	for _, tc := range cases {
		t.Run(tc.provider+"/"+tc.remote, func(t *testing.T) {
			role, syncEnabled := ClassifyFolder(tc.provider, tc.remote, nil)
			if role != tc.wantRole {
				t.Fatalf("role = %q, want %q", role, tc.wantRole)
			}
			if !syncEnabled {
				t.Fatalf("non-Gmail folder %q must sync by default", tc.remote)
			}
		})
	}
}

func TestClassifyFolderGmailDuplicateLabels(t *testing.T) {
	// Gmail in both the English and the Chinese UI, with and without
	// SPECIAL-USE attributes: All Mail / Important must never sync.
	duplicates := []struct {
		remote string
		role   string
	}{
		{"[Gmail]/All Mail", RoleAll},
		{"[Gmail]/所有邮件", RoleAll},
		{"[Gmail]/Important", RoleImportant},
		{"[Gmail]/重要", RoleImportant},
	}
	for _, tc := range duplicates {
		for _, attrs := range [][]string{nil, {`\HasNoChildren`}} {
			role, syncEnabled := ClassifyFolder("gmail", tc.remote, attrs)
			if role != tc.role {
				t.Fatalf("ClassifyFolder(gmail, %q) role = %q, want %q", tc.remote, role, tc.role)
			}
			if syncEnabled {
				t.Fatalf("Gmail folder %q must default to sync_enabled = 0", tc.remote)
			}
		}
	}
	// The remaining Gmail folders keep syncing.
	for _, remote := range []string{"INBOX", "[Gmail]/Sent Mail", "[Gmail]/Drafts", "[Gmail]/Trash", "[Gmail]/Spam", "Work"} {
		if _, syncEnabled := ClassifyFolder("gmail", remote, nil); !syncEnabled {
			t.Fatalf("Gmail folder %q must stay enabled", remote)
		}
	}
	// A non-Gmail provider that happens to expose an "All Mail" folder keeps it.
	if role, syncEnabled := ClassifyFolder("custom", "All Mail", nil); role != RoleAll || !syncEnabled {
		t.Fatalf("custom All Mail = (%q, %v), want (all, true)", role, syncEnabled)
	}
}

func TestClassifyFolderGmailDuplicatesBeyondProvider(t *testing.T) {
	// A Google Workspace mailbox may be configured as "custom": the duplicate
	// labels must still be disabled through their attributes or full names.
	providers := []string{"custom", "", "netease", "outlook"}
	byAttr := []struct {
		remote string
		attrs  []string
		role   string
	}{
		{"All Mail", []string{`\All`}, RoleAll},
		{"所有邮件", []string{`\All`, `\HasNoChildren`}, RoleAll},
		{"Important", []string{`\Important`}, RoleImportant},
		{"重要", []string{`\IMPORTANT`}, RoleImportant},
	}
	byName := []struct {
		remote string
		role   string
	}{
		{"[Gmail]/All Mail", RoleAll},
		{"[Gmail]/所有邮件", RoleAll},
		{"[Gmail]/Important", RoleImportant},
		{"[Gmail]/重要", RoleImportant},
	}
	for _, provider := range providers {
		for _, tc := range byAttr {
			role, syncEnabled := ClassifyFolder(provider, tc.remote, tc.attrs)
			if role != tc.role || syncEnabled {
				t.Fatalf("ClassifyFolder(%q, %q, %v) = (%q, %v), want (%q, false)",
					provider, tc.remote, tc.attrs, role, syncEnabled, tc.role)
			}
		}
		for _, tc := range byName {
			for _, attrs := range [][]string{nil, {`\HasNoChildren`}} {
				role, syncEnabled := ClassifyFolder(provider, tc.remote, attrs)
				if role != tc.role || syncEnabled {
					t.Fatalf("ClassifyFolder(%q, %q, %v) = (%q, %v), want (%q, false)",
						provider, tc.remote, attrs, role, syncEnabled, tc.role)
				}
			}
		}
	}
	// Non-Gmail folders of a custom provider keep syncing.
	for _, remote := range []string{"All Mail", "Important", "Archive", "Work/All Mail"} {
		if _, syncEnabled := ClassifyFolder("custom", remote, nil); !syncEnabled {
			t.Fatalf("custom folder %q must stay enabled", remote)
		}
	}
}

func TestClassifyFolderGmailProviderFilter(t *testing.T) {
	// docs/BLUEPRINT.md §2.2: provider_code = 'gmail' alone is enough to keep
	// the all/important roles out of the sync, whatever the server names them.
	for _, provider := range []string{"gmail", "Gmail", " google ", "google_workspace"} {
		for _, remote := range []string{"All Mail", "所有邮件", "Important", "重要", "[Gmail]/All Mail"} {
			role, syncEnabled := ClassifyFolder(provider, remote, nil)
			if !gmailOnlyRoles[role] || syncEnabled {
				t.Fatalf("ClassifyFolder(%q, %q) = (%q, %v), want (all|important, false)",
					provider, remote, role, syncEnabled)
			}
		}
	}
	// The same names on a non-Gmail provider are ordinary folders.
	for _, remote := range []string{"All Mail", "Important"} {
		if _, syncEnabled := ClassifyFolder("netease", remote, nil); !syncEnabled {
			t.Fatalf("netease folder %q must stay enabled", remote)
		}
	}
}

func TestClassifyFolderGmailCustomLabelsStayEnabled(t *testing.T) {
	// A Gmail account may hold user labels whose last hierarchy segment looks
	// like a duplicate label. Without \All / \Important and without one of the
	// four [Gmail]/... full names they are ordinary labels and must sync.
	cases := []struct {
		remote   string
		wantRole string
	}{
		{"Work/All Mail", RoleAll},
		{"Work/Important", RoleImportant},
		{"Work/All Mail/2024", RoleCustom},
		{"[Gmail]/All Mail/Archive", RoleArchive},
	}
	for _, tc := range cases {
		for _, attrs := range [][]string{nil, {`\HasNoChildren`}} {
			role, syncEnabled := ClassifyFolder("gmail", tc.remote, attrs)
			if role != tc.wantRole || !syncEnabled {
				t.Fatalf("ClassifyFolder(gmail, %q, %v) = (%q, %v), want (%q, true)",
					tc.remote, attrs, role, syncEnabled, tc.wantRole)
			}
		}
	}
	// A top-level label named exactly like a duplicate label is still a user
	// label on a non-Gmail provider, and stays filtered on Gmail.
	for _, remote := range []string{"All Mail", "Important", "所有邮件", "重要"} {
		if _, syncEnabled := ClassifyFolder("custom", remote, nil); !syncEnabled {
			t.Fatalf("custom label %q must stay enabled", remote)
		}
		if _, syncEnabled := ClassifyFolder("gmail", remote, nil); syncEnabled {
			t.Fatalf("gmail label %q must stay disabled", remote)
		}
	}
	// The same names stay filtered when the server really flags them.
	if role, syncEnabled := ClassifyFolder("gmail", "Work/All Mail", []string{`\All`}); role != RoleAll || syncEnabled {
		t.Fatalf("attr-flagged Work/All Mail = (%q, %v), want (all, false)", role, syncEnabled)
	}
	if role, syncEnabled := ClassifyFolder("gmail", "Work/Important", []string{`\Important`}); role != RoleImportant || syncEnabled {
		t.Fatalf("attr-flagged Work/Important = (%q, %v), want (important, false)", role, syncEnabled)
	}
	// Reserved Gmail names keep being filtered even with a trailing space or
	// different casing, because the full normalised name is matched.
	for _, remote := range []string{"[Gmail]/All Mail", "[gmail]/all  mail", "[Gmail]/Important", "[Gmail]/重要"} {
		if _, syncEnabled := ClassifyFolder("gmail", remote, nil); syncEnabled {
			t.Fatalf("reserved Gmail folder %q must stay disabled", remote)
		}
	}
}

func TestClassifyListData(t *testing.T) {
	list := []imap.ListData{
		{Mailbox: "INBOX", Delim: '/', Attrs: []imap.MailboxAttr{imap.MailboxAttrHasNoChildren}},
		{Mailbox: "[Gmail]", Delim: '/', Attrs: []imap.MailboxAttr{imap.MailboxAttrNoSelect}},
		{Mailbox: "[Gmail]/All Mail", Delim: '/', Attrs: []imap.MailboxAttr{imap.MailboxAttrAll}},
		{Mailbox: "[Gmail]/Important", Delim: '/', Attrs: []imap.MailboxAttr{imap.MailboxAttrImportant}},
		{Mailbox: "[Gmail]/Sent Mail", Delim: '/', Attrs: []imap.MailboxAttr{imap.MailboxAttrSent}},
		{Mailbox: "Work", Delim: '/'},
		{Mailbox: "Work", Delim: '/'},
		{Mailbox: "  ", Delim: '/'},
	}
	folders := ClassifyListData("gmail", list)
	if len(folders) != 5 {
		t.Fatalf("got %d folders, want 5: %+v", len(folders), folders)
	}
	want := map[string]struct {
		role string
		sync bool
	}{
		"INBOX":             {RoleInbox, true},
		"[Gmail]/All Mail":  {RoleAll, false},
		"[Gmail]/Important": {RoleImportant, false},
		"[Gmail]/Sent Mail": {RoleSent, true},
		"Work":              {RoleCustom, true},
	}
	for _, folder := range folders {
		expected, ok := want[folder.RemoteName]
		if !ok {
			t.Fatalf("unexpected folder %q", folder.RemoteName)
		}
		if folder.Role != expected.role || folder.SyncEnabled != expected.sync {
			t.Fatalf("folder %q = (%q, %v), want (%q, %v)",
				folder.RemoteName, folder.Role, folder.SyncEnabled, expected.role, expected.sync)
		}
		if folder.DisplayName == "" {
			t.Fatalf("folder %q has no display name", folder.RemoteName)
		}
	}
	if folders[1].DisplayName != "All Mail" {
		t.Fatalf("display name = %q, want %q", folders[1].DisplayName, "All Mail")
	}
}

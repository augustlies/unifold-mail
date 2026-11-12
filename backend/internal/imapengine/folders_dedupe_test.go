package imapengine

import (
	"testing"

	"github.com/emersion/go-imap/v2"
)

func TestClassifyDedupeGmailSpecialUseWins(t *testing.T) {
	list := []imap.ListData{
		{Mailbox: "Sent"},
		{Mailbox: "[Gmail]/已发邮件", Attrs: []imap.MailboxAttr{imap.MailboxAttrSent}},
	}
	got := ClassifyListData("gmail", list)
	if len(got) != 2 {
		t.Fatalf("len(got) = %d, want 2", len(got))
	}
	if got[0].Role != RoleCustom || got[0].DemotedFrom != RoleSent {
		t.Fatalf("Sent = %+v, want role=custom demoted_from=sent", got[0])
	}
	if got[1].Role != RoleSent || got[1].DemotedFrom != "" {
		t.Fatalf("[Gmail]/已发邮件 = %+v, want role=sent demoted_from empty", got[1])
	}
}

func TestClassifyDedupeSingleSentKept(t *testing.T) {
	list := []imap.ListData{
		{Mailbox: "INBOX"},
		{Mailbox: "Sent"},
	}
	got := ClassifyListData("custom", list)
	if len(got) != 2 {
		t.Fatalf("len(got) = %d, want 2", len(got))
	}
	if got[1].Role != RoleSent || got[1].DemotedFrom != "" {
		t.Fatalf("Sent = %+v, want role=sent demoted_from empty", got[1])
	}
}

func TestClassifyDedupeNonGmailAlphabetical(t *testing.T) {
	list := []imap.ListData{
		{Mailbox: "Sent Items"},
		{Mailbox: "Sent"},
	}
	got := ClassifyListData("custom", list)
	if len(got) != 2 {
		t.Fatalf("len(got) = %d, want 2", len(got))
	}
	if got[0].Role != RoleCustom || got[0].DemotedFrom != RoleSent {
		t.Fatalf("Sent Items = %+v, want role=custom demoted_from=sent", got[0])
	}
	if got[1].Role != RoleSent || got[1].DemotedFrom != "" {
		t.Fatalf("Sent = %+v, want role=sent demoted_from empty", got[1])
	}
}

func TestClassifyDedupeGmailPrefixTieBreak(t *testing.T) {
	list := []imap.ListData{
		{Mailbox: "Sent"},
		{Mailbox: "[Gmail]/Sent Mail"},
	}
	got := ClassifyListData("gmail", list)
	if len(got) != 2 {
		t.Fatalf("len(got) = %d, want 2", len(got))
	}
	if got[0].Role != RoleCustom || got[0].DemotedFrom != RoleSent {
		t.Fatalf("Sent = %+v, want role=custom demoted_from=sent", got[0])
	}
	if got[1].Role != RoleSent || got[1].DemotedFrom != "" {
		t.Fatalf("[Gmail]/Sent Mail = %+v, want role=sent demoted_from empty", got[1])
	}
}

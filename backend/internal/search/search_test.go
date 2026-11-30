package search

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// seedLocalMail stores the mail the local branches search: an invoice whose
// subject and body carry 增值税电子普通发票, a contract whose body carries 劳务合同,
// a reimbursement mail whose body carries 年度报销单, and a GitHub alert.
func seedLocalMail(t *testing.T, f *searchFixture) {
	t.Helper()
	invoice := repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 1,
		MessageID: "invoice-2026@example.com", Subject: "增值税电子普通发票通知",
		FromName: "张三", FromAddress: "zhangsan@163.com",
		Snippet: "价税合计 人民币壹佰元整",
	}
	f.insertWithBody(t, invoice, "增值税电子普通发票 价税合计 人民币壹佰元整")
	// The same Gmail mail also sits in the Work label folder.
	work := invoice
	work.FolderID, work.RemoteUID = f.workID, 1
	f.insertWithBody(t, work, "增值税电子普通发票 价税合计 人民币壹佰元整")

	f.insertWithBody(t, repository.MessageHeader{
		AccountID: f.schoolID, FolderID: f.schoolFolderID(t), RemoteUID: 1,
		MessageID: "contract-2026@example.com", Subject: "2024 年度合作说明",
		FromName: "李四", FromAddress: "lisi@school.edu.cn",
		Snippet: "请查收附件",
	}, "双方签署的劳务合同自即日起生效，合同期限一年。")

	f.insertWithBody(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 2,
		MessageID: "expense-2026@example.com", Subject: "本月费用汇总",
		FromName: "财务部", FromAddress: "finance@example.com",
		Snippet: "详见正文",
	}, "请在本周五前提交年度报销单，逾期不再受理。")

	f.insertWithBody(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 3,
		MessageID: "github-2026@example.com", Subject: "GitHub Security Alert",
		FromName: "GitHub", FromAddress: "noreply@github.com",
		Snippet: "A new sign-in to your account",
	}, "A new sign-in to your GitHub account was detected.")
}

// TestSearchShortChineseWords proves a one- or two-character Chinese query is
// answered by the range scan, both from a header field and from a body that is
// only stored zstd-compressed, and that the result stays under the cap.
func TestSearchShortChineseWords(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)

	for _, tc := range []struct{ query, want string }{
		{"发票", "增值税电子普通发票通知"},
		{"合同", "2024 年度合作说明"},
		{"王总", ""},
	} {
		result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: tc.query})
		if err != nil {
			t.Fatalf("SearchMessages(%q): %v", tc.query, err)
		}
		if result.Engine != "scan" {
			t.Fatalf("query %q used engine %q, want the range scan", tc.query, result.Engine)
		}
		if len(result.Messages) > ShortQueryLimit {
			t.Fatalf("query %q returned %d messages, want at most %d",
				tc.query, len(result.Messages), ShortQueryLimit)
		}
		if tc.want == "" {
			if len(result.Messages) != 0 {
				t.Fatalf("query %q matched %v, want nothing", tc.query, subjects(result.Messages))
			}
			continue
		}
		if !contains(result.Messages, tc.want) {
			t.Fatalf("query %q returned %v, want %q", tc.query, subjects(result.Messages), tc.want)
		}
	}
}

// TestSearchShortQueryDedupsGmailLabels proves the scan groups the copies of one
// Gmail message and reports every place it sits.
func TestSearchShortQueryDedupsGmailLabels(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "发票"})
	if err != nil {
		t.Fatalf("SearchMessages: %v", err)
	}
	if len(result.Messages) != 1 {
		t.Fatalf("got %d messages, want the invoice once: %v", len(result.Messages), subjects(result.Messages))
	}
	if result.Total != 1 || result.TotalExact || result.HasMore {
		t.Fatalf("short-search metadata = %+v", result)
	}
	msg := result.Messages[0]
	if msg.FolderID != f.inboxID {
		t.Fatalf("representative folder = %s, want the INBOX copy", msg.FolderID)
	}
	if len(msg.Locations) != 2 {
		t.Fatalf("locations = %+v, want INBOX and Work", msg.Locations)
	}
	roles := make(map[string]bool, len(msg.Locations))
	for _, location := range msg.Locations {
		roles[location.FolderRole] = true
	}
	if !roles["inbox"] || !roles["custom"] {
		t.Fatalf("locations = %+v, want the inbox and the label folder", msg.Locations)
	}
}

func TestSearchFTSTotalHonorsFiltersAndDuplicateIdentity(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	for i := 1; i <= 60; i++ {
		id := fmt.Sprintf("filtered-%d@example.com", i)
		f.insert(t, repository.MessageHeader{AccountID: f.gmailID, FolderID: f.inboxID,
			RemoteUID: int64(i), MessageID: id, XGMMsgID: fmt.Sprintf("gm-%d", i),
			Subject: "Quarterly audit report", AICategory: "billing", IsRead: i%2 == 0, ReceivedAt: f.nowMillis + int64(i)})
	}
	// Two distinct local rows represent one Gmail message and use the provider id
	// as the dedup identity even though their Message-IDs differ.
	f.insert(t, repository.MessageHeader{AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 70,
		MessageID: "gmail-copy-a@example.com", XGMMsgID: "gmail-shared", Subject: "Quarterly audit report"})
	f.insert(t, repository.MessageHeader{AccountID: f.schoolID, FolderID: f.schoolFolderID(t), RemoteUID: 70,
		MessageID: "gmail-copy-b@example.com", XGMMsgID: "gmail-shared", Subject: "Quarterly audit report"})
	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "audit report", UnreadOnly: true, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if result.Total != 31 || len(result.Messages) != 31 || !result.TotalExact {
		t.Fatalf("filtered results count=%d total=%d exact=%v", len(result.Messages), result.Total, result.TotalExact)
	}
	if result.HasMore {
		t.Fatalf("unexpected search flags: %+v", result)
	}
	shared := 0
	for _, message := range result.Messages {
		if message.XGMMsgID == "gmail-shared" {
			shared++
		}
	}
	if shared != 1 {
		t.Fatalf("provider id duplicate returned %d times", shared)
	}
	filtered, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "audit report", AccountID: f.gmailID, FolderID: f.inboxID,
		FolderRole: "inbox", Category: "billing", UnreadOnly: true, Limit: 5,
	})
	if err != nil {
		t.Fatal(err)
	}
	if filtered.Total != 30 || len(filtered.Messages) != 5 || !filtered.TotalExact || !filtered.HasMore {
		t.Fatalf("filtered results count=%d total=%d exact=%v more=%v", len(filtered.Messages), filtered.Total, filtered.TotalExact, filtered.HasMore)
	}
	for _, message := range filtered.Messages {
		if message.AccountID != f.gmailID || message.FolderID != f.inboxID || message.IsRead || message.AICategory != "billing" {
			t.Fatalf("hit does not match filter: %+v", message)
		}
	}
}

func TestSearchFTSTotalCountsMessagesWithinThreads(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	for i := 1; i <= 60; i++ {
		f.insert(t, repository.MessageHeader{AccountID: f.gmailID, FolderID: f.inboxID,
			RemoteUID: int64(i), MessageID: fmt.Sprintf("total-%d@example.com", i),
			ThreadID: fmt.Sprintf("thread-%d", (i+1)/2), Subject: "Quarterly audit report", ReceivedAt: f.nowMillis + int64(i)})
	}
	page, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "audit report", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Messages) != 50 || page.Total != 60 || !page.TotalExact || !page.HasMore {
		t.Fatalf("message search metadata = len %d total %d exact %v more %v", len(page.Messages), page.Total, page.TotalExact, page.HasMore)
	}
}

func TestSearchShortQueryReportsBodyScanCap(t *testing.T) {
	f := newLocalSearchFixture(t)
	for i := 1; i <= ShortQueryBodyCandidates+1; i++ {
		f.insert(t, repository.MessageHeader{
			AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(i),
			Subject: "Maintenance notice",
		})
	}
	result, err := f.engine.SearchMessages(context.Background(), f.userID, SearchRequest{Query: "合同"})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Messages) != 0 || result.Total != 0 || result.TotalExact || !result.HasMore {
		t.Fatalf("capped scan metadata = %+v", result)
	}
}

func TestSearchRemoteReportsFolderCap(t *testing.T) {
	f := newLocalSearchFixture(t)
	const subject = "Remote cap report"
	f.server = newFakeServer(t)
	f.manager = newManager(t, f.server, f.userID, f.gmailID)
	f.engine.Remote = &WorkerRemoteSearcher{Repo: f.repo,
		Managers: map[string]*imapengine.AccountConnManager{f.gmailID: f.manager}}
	for i := 0; i <= RemoteSearchLimit; i++ {
		f.server.AddMessage("INBOX", fakemail.Message{
			Raw:     []byte("Subject: " + subject + "\r\n\r\n"),
			Subject: subject, From: "sender@example.com", To: "alice@gmail.com",
		})
	}
	result, err := f.engine.SearchMessages(context.Background(), f.userID, SearchRequest{
		Query: subject, AccountID: f.gmailID, Remote: true, Limit: RemoteSearchLimit + 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Messages) != RemoteSearchLimit || result.Total != RemoteSearchLimit || result.TotalExact || !result.HasMore {
		t.Fatalf("remote results count=%d total=%d exact=%v more=%v", len(result.Messages), result.Total, result.TotalExact, result.HasMore)
	}
}

// TestSearchShortQueryWindow proves the scan honours the time window: a mail
// older than the default 90 days is not scanned, and an explicit window finds
// it again.
func TestSearchShortQueryWindow(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	old := f.nowMillis - (120 * 24 * 60 * 60 * 1000)
	f.insertWithBody(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 9,
		MessageID: "old-contract@example.com", Subject: "旧合同归档",
		FromName: "档案室", FromAddress: "archive@example.com",
		ReceivedAt: old,
	}, "旧版劳务合同扫描件")

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "合同"})
	if err != nil {
		t.Fatalf("SearchMessages: %v", err)
	}
	if contains(result.Messages, "旧合同归档") {
		t.Fatal("the default 90-day window must not scan a 120-day-old mail")
	}
	result, err = f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "合同", SinceMillis: f.nowMillis - (200 * 24 * 60 * 60 * 1000),
	})
	if err != nil {
		t.Fatalf("SearchMessages(window): %v", err)
	}
	if !contains(result.Messages, "旧合同归档") {
		t.Fatalf("an explicit window must find the old mail, got %v", subjects(result.Messages))
	}
}

// TestSearchFTSLongQueries proves a query of three or more characters goes
// through the trigram index and finds the term in the subject, in the sender
// and in the compressed body.
func TestSearchFTSLongQueries(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)

	for _, tc := range []struct{ query, want string }{
		{"报销单", "本月费用汇总"},
		{"电子普通发票", "增值税电子普通发票通知"},
		{"GitHub", "GitHub Security Alert"},
		{"zhangsan@163.com", "增值税电子普通发票通知"},
	} {
		result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: tc.query})
		if err != nil {
			t.Fatalf("SearchMessages(%q): %v", tc.query, err)
		}
		if result.Engine != "fts" {
			t.Fatalf("query %q used engine %q, want the trigram index", tc.query, result.Engine)
		}
		if !contains(result.Messages, tc.want) {
			t.Fatalf("query %q returned %v, want %q", tc.query, subjects(result.Messages), tc.want)
		}
	}
}

// TestSearchFTSQuotesQuery proves a query with FTS5 syntax characters is treated
// as a phrase instead of breaking the MATCH expression.
func TestSearchFTSQuotesQuery(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: `"发票" OR *`})
	if err != nil {
		t.Fatalf("SearchMessages: %v", err)
	}
	if len(result.Messages) != 0 {
		t.Fatalf("a quoted phrase must not match, got %v", subjects(result.Messages))
	}
}

// TestSearchFTSFilters proves the account, role and unread filters of the index
// branch, and that the copies of one Gmail message are grouped.
func TestSearchFTSFilters(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "电子普通发票", AccountID: f.gmailID, FolderRole: "inbox",
	})
	if err != nil {
		t.Fatalf("SearchMessages: %v", err)
	}
	if len(result.Messages) != 1 || len(result.Messages[0].Locations) != 2 {
		t.Fatalf("got %v with %d locations, want one message in two folders",
			subjects(result.Messages), len(result.Messages[0].Locations))
	}

	result, err = f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "电子普通发票", AccountID: f.schoolID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(school): %v", err)
	}
	if len(result.Messages) != 0 {
		t.Fatalf("the school account must not hold the invoice, got %v", subjects(result.Messages))
	}

	result, err = f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "电子普通发票", UnreadOnly: true,
	})
	if err != nil {
		t.Fatalf("SearchMessages(unread): %v", err)
	}
	if len(result.Messages) != 1 {
		t.Fatalf("the invoice is unread, got %v", subjects(result.Messages))
	}
}

// TestSearchRemotePullsUnknownMail proves the remote pass asks the IMAP server
// for mail the local index does not know, stores the envelope and merges it into
// the result.
func TestSearchRemotePullsUnknownMail(t *testing.T) {
	ctx := context.Background()
	f := newSearchFixture(t)
	seedLocalMail(t, f)
	f.server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Subject: " + gbkInvoiceSubject + "\r\n\r\n"),
		Subject: "2020年增值税电子普通发票历史归档", From: "张三 <zhangsan@163.com>",
		To: "alice@gmail.com",
	})

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "发票", Remote: true, AccountID: f.gmailID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote): %v", err)
	}
	if result.Engine != "remote" {
		t.Fatalf("engine = %q, want remote", result.Engine)
	}
	if len(result.RemoteSkipped) != 0 {
		t.Fatalf("remote pass skipped %v", result.RemoteSkipped)
	}
	if !contains(result.Messages, "2020年增值税电子普通发票历史归档") {
		t.Fatalf("the remote hit was not merged, got %v", subjects(result.Messages))
	}
	stored, err := f.repo.ListRecentUnfetchedMessages(ctx, f.userID, f.gmailID, 0, 0)
	if err != nil {
		t.Fatalf("ListRecentUnfetchedMessages: %v", err)
	}
	if len(stored) == 0 {
		t.Fatal("the remote hit must be stored as an envelope with body_fetched = 0")
	}
	for _, msg := range stored {
		if msg.BodyFetched {
			t.Fatalf("remote hit %s must stay body_fetched = 0", msg.Subject)
		}
	}
}

// TestSearchRemoteSkipsBrokenAccount proves one unreachable mailbox does not
// hide the local hits.
func TestSearchRemoteSkipsBrokenAccount(t *testing.T) {
	ctx := context.Background()
	f := newSearchFixture(t)
	seedLocalMail(t, f)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "发票", Remote: true,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote): %v", err)
	}
	if len(result.RemoteSkipped) != 1 || result.RemoteSkipped[0] != f.schoolID {
		t.Fatalf("remote skipped = %v, want the account without a connection manager", result.RemoteSkipped)
	}
	if !contains(result.Messages, "增值税电子普通发票通知") {
		t.Fatalf("the local hits must survive a broken account, got %v", subjects(result.Messages))
	}
}

// TestSearchIsolatesUsers proves a user never sees another tenant's mail, in
// either branch.
func TestSearchIsolatesUsers(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)
	bob, err := f.repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser(bob): %v", err)
	}
	for _, query := range []string{"发票", "电子普通发票"} {
		result, err := f.engine.SearchMessages(ctx, bob.ID, SearchRequest{Query: query})
		if err != nil {
			t.Fatalf("SearchMessages(%q): %v", query, err)
		}
		if len(result.Messages) != 0 {
			t.Fatalf("user bob searched %q and got %v", query, subjects(result.Messages))
		}
	}
}

// TestSearchRejectsBadRequests proves the request validation.
func TestSearchRejectsBadRequests(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	for _, req := range []SearchRequest{
		{Query: "   "},
		{Query: "发票", FolderRole: "nonsense"},
	} {
		if _, err := f.engine.SearchMessages(ctx, f.userID, req); err == nil {
			t.Fatalf("request %+v must be rejected", req)
		}
	}
	if _, err := f.engine.SearchMessages(ctx, "", SearchRequest{Query: "发票"}); err == nil {
		t.Fatal("a search without a user id must be rejected")
	}
	if _, err := (*Engine)(nil).SearchMessages(ctx, f.userID, SearchRequest{Query: "发票"}); err == nil {
		t.Fatal("a nil engine must be rejected")
	}
}

// TestSearchLimitPolicy proves the page size is clamped to the documented range.
func TestSearchLimitPolicy(t *testing.T) {
	for _, tc := range []struct{ in, want int }{
		{0, SearchDefaultLimit}, {-3, SearchDefaultLimit},
		{10, 10}, {500, SearchMaxLimit},
	} {
		if got := clampLimit(tc.in); got != tc.want {
			t.Fatalf("clampLimit(%d) = %d, want %d", tc.in, got, tc.want)
		}
	}
	if !strings.Contains(ftsMatchQuery(`a"b`), `""`) {
		t.Fatal("a quote in the query must be escaped")
	}
}

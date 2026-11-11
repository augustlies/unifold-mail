//go:build !race

package api_test

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// The M5 memory load fixture (M5-T06a): ten fake mailboxes with one account
// each (so twenty IMAP connections, IDLE + Worker per account), thousands of
// zstd-compressed bodies written straight through the repository, one 20MB
// attachment and a heap sampler. The test that drives it and asserts the
// HeapAlloc budget is TestMemoryFootprintUnder1GBLimit (M5-T06b).
//
// The race detector inflates memory several times over, so this file and the
// memory test are excluded from `go test -race` (make test) by the build tag.

const (
	memoryLoadAccounts       = 10
	memoryLoadConnsPerAcct   = 2 // IDLE on INBOX + one Worker (AGENTS.md 铁律 2)
	memoryLoadAttachmentSize = 20 << 20
	memoryLoadAttachmentName = "quarterly-archive.bin"
	// memoryLoadSeedUIDBase keeps seeded remote UIDs far away from the UIDs
	// fakemail hands out, so a later sync never collides with them.
	memoryLoadSeedUIDBase = 1_000_000
	memoryLoadSyncTimeout = 15 * time.Second
)

// memoryLoadEnv is the wired stack plus the ten accounts it registered.
type memoryLoadEnv struct {
	*m2Env
	mailboxes  []m3Mailbox
	accountIDs []string
	inboxIDs   []string // INBOX folder id per account, same order as accountIDs

	// attachmentID is the stored id of the 20MB attachment; its expected
	// length and SHA-256 let a download verify the bytes without buffering.
	attachmentID     string
	attachmentSize   int64
	attachmentSHA256 [sha256.Size]byte

	serverOnce sync.Once
	server     *httptest.Server
}

// newMemoryLoadEnv starts ten fake mailboxes, registers one account per
// mailbox, syncs each one and waits until every account holds its IDLE and
// Worker connections (twenty in total).
func newMemoryLoadEnv(t *testing.T) *memoryLoadEnv {
	t.Helper()
	env := &memoryLoadEnv{m2Env: newM2Env(t)}
	payload := memoryLoadAttachmentBytes(memoryLoadAttachmentSize)
	env.attachmentSize = int64(len(payload))
	env.attachmentSHA256 = sha256.Sum256(payload)

	for i := 0; i < memoryLoadAccounts; i++ {
		address := fmt.Sprintf("load%02d@example.com", i+1)
		box := m3StartMailbox(t, address, "custom", fakemail.Config{})
		box.Server.AddMailbox("INBOX", nil, 1)
		if i == 0 {
			addMemoryLoadAttachment(box.Server, address, payload)
		}
		env.mailboxes = append(env.mailboxes, box)
	}
	for _, box := range env.mailboxes {
		accountID := env.m3CreateAccount(t, box)
		env.syncAccount(accountID)
		if !box.Server.WaitIMAPIdle(1, memoryLoadSyncTimeout) {
			t.Fatalf("IDLE connection of %s never entered IDLE", box.Address)
		}
		env.accountIDs = append(env.accountIDs, accountID)
		env.inboxIDs = append(env.inboxIDs, env.memoryInboxID(t, accountID))
	}
	want := memoryLoadAccounts * memoryLoadConnsPerAcct
	m3WaitFor(t, fmt.Sprintf("%d open IMAP connections", want), memoryLoadSyncTimeout, func() bool {
		return env.openIMAPConns() == want
	})
	env.attachmentID = env.memoryAttachmentID(t, env.accountIDs[0])
	return env
}

// openIMAPConns sums the IMAP connections currently open on the ten servers.
func (env *memoryLoadEnv) openIMAPConns() int {
	total := 0
	for _, box := range env.mailboxes {
		total += box.Server.IMAPStats().Open
	}
	return total
}

// addMemoryLoadAttachment stores one mail carrying the 20MB Base64 part.
func addMemoryLoadAttachment(server *fakemail.Server, address string, payload []byte) {
	server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <memory-load-attachment@example.com>\r\n" +
			"Subject: 季度归档 Quarterly archive\r\nContent-Type: multipart/mixed\r\n\r\n"),
		Subject: "季度归档 Quarterly archive",
		From:    "Archive Bot <archive@example.com>",
		To:      address,
		Date:    "09-Nov-2026 08:00:00 +0800",
		Attachments: []fakemail.AttachmentPart{{
			PartID: "2", Filename: memoryLoadAttachmentName,
			ContentType: "application/octet-stream", Encoding: "base64", Data: payload,
		}},
	})
}

// memoryLoadAttachmentBytes generates n deterministic pseudo-random bytes
// (xorshift32 with a fixed seed), so every run downloads the same payload.
func memoryLoadAttachmentBytes(n int) []byte {
	out := make([]byte, n)
	state := uint32(0x9e3779b9)
	for i := range out {
		state ^= state << 13
		state ^= state >> 17
		state ^= state << 5
		out[i] = byte(state)
	}
	return out
}

// memoryInboxID returns the INBOX folder id of one account.
func (env *memoryLoadEnv) memoryInboxID(t *testing.T, accountID string) string {
	t.Helper()
	folders, err := env.repo.ListFoldersByAccount(context.Background(), env.userID, accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount(%s): %v", accountID, err)
	}
	for _, folder := range folders {
		if folder.Role == "inbox" {
			return folder.ID
		}
	}
	t.Fatalf("account %s has no inbox among %d folders", accountID, len(folders))
	return ""
}

// memoryAttachmentID opens the attachment mail through the API (which fetches
// its body and BODYSTRUCTURE on demand) and returns the attachment id.
func (env *memoryLoadEnv) memoryAttachmentID(t *testing.T, accountID string) string {
	t.Helper()
	list := env.data(env.call(http.MethodGet, "/api/v1/messages?account_id="+accountID,
		nil, nil), http.StatusOK)
	messages, _ := list["messages"].([]any)
	if len(messages) != 1 {
		t.Fatalf("attachment account lists %d messages, want 1", len(messages))
	}
	summary, _ := messages[0].(map[string]any)
	messageID, _ := summary["id"].(string)
	detail := env.data(env.call(http.MethodGet, "/api/v1/messages/"+messageID, nil, nil),
		http.StatusOK)["message"].(map[string]any)
	attachments, _ := detail["attachments"].([]any)
	if len(attachments) != 1 {
		t.Fatalf("attachment mail has %d attachments, want 1", len(attachments))
	}
	attachment, _ := attachments[0].(map[string]any)
	if attachment["filename"] != memoryLoadAttachmentName {
		t.Fatalf("attachment metadata = %v", attachment)
	}
	id, _ := attachment["id"].(string)
	return id
}

// seedMemoryMessages writes perAccount messages into every account's INBOX via
// repo.InsertMessage + repo.SaveMessageBody, which zstd-compresses the body
// and maintains the contentless FTS index. Bodies mix Chinese and English so
// both the ≥3-character FTS5 path and the 1–2 character scan have hits.
func seedMemoryMessages(t *testing.T, env *memoryLoadEnv, perAccount int) int {
	t.Helper()
	ctx := context.Background()
	base := time.Date(2026, 11, 1, 9, 0, 0, 0, time.UTC).UnixMilli()
	total := 0
	for a, accountID := range env.accountIDs {
		for i := 0; i < perAccount; i++ {
			subject, plain := memoryLoadContent(a, i)
			received := base - int64(a*perAccount+i)*int64(time.Minute/time.Millisecond)
			stored, err := env.repo.InsertMessage(ctx, env.userID, repository.MessageHeader{
				AccountID:   accountID,
				FolderID:    env.inboxIDs[a],
				RemoteUID:   int64(memoryLoadSeedUIDBase + i),
				MessageID:   fmt.Sprintf("<load-%02d-%05d@example.com>", a, i),
				ThreadID:    fmt.Sprintf("load-thread-%02d-%04d", a, i/5),
				Subject:     subject,
				FromName:    fmt.Sprintf("同事 %d", i%17),
				FromAddress: fmt.Sprintf("colleague%d@example.com", i%17),
				ToJSON:      fmt.Sprintf(`[{"name":"","address":%q}]`, env.mailboxes[a].Address),
				Snippet:     imapengine.ExtractSnippet(plain, ""),
				IsRead:      i%3 == 0,
				SizeBytes:   int64(len(plain)),
				ReceivedAt:  received,
			})
			if err != nil {
				t.Fatalf("InsertMessage(account %d, #%d): %v", a, i, err)
			}
			if err := env.repo.SaveMessageBody(ctx, env.userID, stored.ID, plain, ""); err != nil {
				t.Fatalf("SaveMessageBody(account %d, #%d): %v", a, i, err)
			}
			total++
		}
	}
	return total
}

// memoryLoadTopics cycle through the seeded subjects and bodies.
var memoryLoadTopics = []struct{ zh, en string }{
	{"增值税发票", "VAT invoice"},
	{"季度财务报告", "quarterly finance report"},
	{"项目进度更新", "project status update"},
	{"会议纪要", "meeting minutes"},
	{"服务器维护通知", "server maintenance notice"},
	{"招聘面试安排", "interview schedule"},
	{"合同续签提醒", "contract renewal reminder"},
}

// memoryLoadContent builds one deterministic subject and a ~1KB mixed body.
func memoryLoadContent(account, index int) (subject, plain string) {
	topic := memoryLoadTopics[(account+index)%len(memoryLoadTopics)]
	subject = fmt.Sprintf("%s %s #%d-%d", topic.zh, topic.en, account, index)
	paragraph := fmt.Sprintf("您好，关于%s的事项请查收附件并在本周五前回复。"+
		"Hello, please review the %s and reply before Friday. 编号 %d-%d。\n",
		topic.zh, topic.en, account, index)
	for len(plain) < 1024 {
		plain += paragraph
	}
	return subject, plain
}

// liveServer returns a real HTTP server over the wired handler. Attachment
// downloads must go through it: httptest.ResponseRecorder buffers the whole
// body in memory and would hide whether the download streams.
func (env *memoryLoadEnv) liveServer() *httptest.Server {
	env.serverOnce.Do(func() {
		env.server = httptest.NewServer(env.handler)
		env.t.Cleanup(env.server.Close)
	})
	return env.server
}

// streamAttachmentDownload downloads the 20MB attachment through liveServer,
// discarding the bytes with io.Copy while hashing them, and fails unless the
// length and SHA-256 match the generated payload.
func (env *memoryLoadEnv) streamAttachmentDownload(t *testing.T) int64 {
	t.Helper()
	server := env.liveServer()
	req, err := http.NewRequest(http.MethodGet,
		server.URL+"/api/v1/attachments/"+env.attachmentID+"/download", nil)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	for name, value := range env.cookies {
		if value != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatalf("download attachment: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("download status = %d", resp.StatusCode)
	}
	hasher := sha256.New()
	n, err := io.Copy(io.Discard, io.TeeReader(resp.Body, hasher))
	if err != nil {
		t.Fatalf("stream attachment: %v", err)
	}
	var sum [sha256.Size]byte
	copy(sum[:], hasher.Sum(nil))
	if n != env.attachmentSize || sum != env.attachmentSHA256 {
		t.Fatalf("downloaded %d bytes (digest match %v), want %d", n, sum == env.attachmentSHA256, env.attachmentSize)
	}
	return n
}

// startHeapSampler reads runtime.MemStats every interval in the background.
// The returned stop takes one final sample, ends the goroutine and returns the
// sample with the highest HeapAlloc seen.
func startHeapSampler(interval time.Duration) (stop func() runtime.MemStats) {
	if interval <= 0 {
		interval = 10 * time.Millisecond
	}
	var (
		mu   sync.Mutex
		peak runtime.MemStats
	)
	sample := func() {
		var stats runtime.MemStats
		runtime.ReadMemStats(&stats)
		mu.Lock()
		if stats.HeapAlloc > peak.HeapAlloc {
			peak = stats
		}
		mu.Unlock()
	}
	sample()
	done := make(chan struct{})
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				sample()
			}
		}
	}()
	var once sync.Once
	return func() runtime.MemStats {
		once.Do(func() {
			close(done)
			<-finished
			sample()
		})
		mu.Lock()
		defer mu.Unlock()
		return peak
	}
}

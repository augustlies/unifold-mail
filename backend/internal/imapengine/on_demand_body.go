package imapengine

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// On-demand body policy (docs/BLUEPRINT.md §2.3): the first sync stores headers
// and a preview only, so opening a message fetches its body right away instead
// of waiting for the background backfill.
const (
	// OnDemandBodyLimit truncates one fetched body at 2MB, the same cap the
	// background backfill uses.
	OnDemandBodyLimit = BackfillBodyLimit
	// OnDemandThreadLimit bounds how many bodies one thread request fetches.
	OnDemandThreadLimit = 20
)

// BodyRepository is the repository slice the on-demand reader needs. Every
// method is scoped to one user, so a body can never be read across tenants
// (AGENTS.md 铁律 3).
type BodyRepository interface {
	GetMessage(ctx context.Context, userID, messageID string) (*repository.MessageHeader, error)
	GetMessageBody(ctx context.Context, userID, messageID string) (plainUTF8, htmlUTF8 string, found bool, err error)
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
	GetThreadMessages(ctx context.Context, userID, threadID string) ([]repository.MessageHeader, error)
	ListAttachmentsByMessage(ctx context.Context, userID, messageID string) ([]repository.AttachmentRecord, error)
}

// ThreadMessageDetail is one message of a conversation with its body and its
// attachment metadata, ready for the thread reader.
type ThreadMessageDetail struct {
	Message     repository.MessageHeader      `json:"message"`
	BodyPlain   string                        `json:"body_plain"`
	BodyHTML    string                        `json:"body_html"`
	Attachments []repository.AttachmentRecord `json:"attachments"`
	// VerificationCode 由 handler 层按规则从正文里取出，识别不出为空串。
	VerificationCode string `json:"verification_code"`
}

// BodyFetcher is the worker connection the on-demand reader fetches through. It
// is the AccountConnManager in production and a fake in the tests.
type BodyFetcher interface {
	WithWorker(ctx context.Context, fn func(client *imapclient.Client) error) error
}

// BodyFetchStateStore is an optional repository extension for recording body
// fetch failures and clearing them on success.
type BodyFetchStateStore interface {
	RecordBodyFetchFailure(ctx context.Context, userID, messageID, errKind string, attemptAtMs int64) error
	ClearBodyFetchState(ctx context.Context, userID, messageID string) error
}

// BodyService reads message bodies on demand: a body already compressed in
// message_bodies is decompressed, a missing one is fetched from the IMAP server
// through the account's worker connection and stored compressed.
type BodyService struct {
	repo     BodyRepository
	fetchers map[string]BodyFetcher
}

// NewBodyService wires the reader to its repository and to the connection
// manager of every account it may fetch from.
func NewBodyService(repo BodyRepository, fetchers map[string]BodyFetcher) *BodyService {
	return &BodyService{repo: repo, fetchers: fetchers}
}

// EnsureMessageBody returns the UTF-8 plain-text and HTML bodies of one message,
// fetching and storing them when the first sync only stored the envelope.
func (s *BodyService) EnsureMessageBody(ctx context.Context, userID, messageID string) (plainUTF8, htmlUTF8 string, err error) {
	if s == nil || s.repo == nil {
		return "", "", fmt.Errorf("imapengine: body service is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return "", "", fmt.Errorf("imapengine: user id and message id are required")
	}
	msg, err := s.repo.GetMessage(ctx, userID, messageID)
	if err != nil {
		return "", "", err
	}
	if msg.BodyFetched {
		plain, html, found, err := s.repo.GetMessageBody(ctx, userID, messageID)
		if err != nil {
			return "", "", err
		}
		if found {
			// An HTML-only body stored before the plain text was derived on
			// save has an empty preview and an empty full-text row. Saving it
			// again derives both; a failure keeps the readable body.
			if strings.TrimSpace(msg.Snippet) == "" && strings.TrimSpace(html) != "" &&
				strings.TrimSpace(plain) != "" {
				_ = s.repo.SaveMessageBody(ctx, userID, messageID, plain, html)
			}
			return plain, html, nil
		}
	}
	return s.fetchAndStore(ctx, userID, msg)
}

// EnsureThreadBodies returns every message of one conversation, oldest first,
// with its body and attachments. The bodies are fetched on demand, at most
// OnDemandThreadLimit per call; a body that cannot be fetched keeps the stored
// preview instead of failing the whole conversation.
func (s *BodyService) EnsureThreadBodies(ctx context.Context, userID, threadID string) ([]ThreadMessageDetail, error) {
	if s == nil || s.repo == nil {
		return nil, fmt.Errorf("imapengine: body service is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(threadID) == "" {
		return nil, fmt.Errorf("imapengine: user id and thread id are required")
	}
	messages, err := s.repo.GetThreadMessages(ctx, userID, threadID)
	if err != nil {
		return nil, err
	}
	details := make([]ThreadMessageDetail, 0, len(messages))
	fetched := 0
	for i := range messages {
		detail := ThreadMessageDetail{Message: messages[i]}
		if fetched < OnDemandThreadLimit {
			plain, html, err := s.EnsureMessageBody(ctx, userID, messages[i].ID)
			switch {
			case err == nil:
				detail.BodyPlain, detail.BodyHTML = plain, html
				// The header was read before the fetch, so it still says the
				// body is missing; the reader must see the stored state.
				detail.Message.BodyFetched = true
				fetched++
			case ctx.Err() != nil:
				return nil, ctx.Err()
			}
		}
		attachments, err := s.repo.ListAttachmentsByMessage(ctx, userID, messages[i].ID)
		if err != nil {
			return nil, err
		}
		detail.Attachments = attachments
		details = append(details, detail)
	}
	return details, nil
}

// fetchAndStore fetches the text parts of one message from its mailbox and
// stores them compressed in message_bodies.
func (s *BodyService) fetchAndStore(ctx context.Context, userID string, msg *repository.MessageHeader) (string, string, error) {
	fetcher, ok := s.fetchers[msg.AccountID]
	if !ok || fetcher == nil {
		return "", "", fmt.Errorf("imapengine: no connection manager for account %s", msg.AccountID)
	}
	folders, err := s.repo.ListFoldersByAccount(ctx, userID, msg.AccountID)
	if err != nil {
		return "", "", err
	}
	folder, ok := folderByID(folders, msg.FolderID)
	if !ok {
		return "", "", fmt.Errorf("imapengine: folder %s: %w", msg.FolderID, repository.ErrNotFound)
	}
	if msg.FolderUIDValidity <= 0 || folder.UIDValidity != msg.FolderUIDValidity {
		return "", "", ErrUIDValidityChanged
	}
	var plain, html string
	err = fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
		var fetchErr error
		plain, html, fetchErr = fetchStoredText(client, folder.RemoteName,
			imap.UID(msg.RemoteUID), msg.FolderUIDValidity, OnDemandBodyLimit)
		return fetchErr
	})
	if err != nil {
		if ctx.Err() == nil {
			if store, ok := s.repo.(BodyFetchStateStore); ok {
				_ = store.RecordBodyFetchFailure(ctx, userID, msg.ID, classifyBodyFetchError(err), time.Now().UnixMilli())
			}
		}
		return "", "", err
	}
	if err := s.repo.SaveMessageBody(ctx, userID, msg.ID, plain, html); err != nil {
		return "", "", err
	}
	if store, ok := s.repo.(BodyFetchStateStore); ok {
		_ = store.ClearBodyFetchState(ctx, userID, msg.ID)
	}
	return plain, html, nil
}

func fetchStoredText(client *imapclient.Client, folderRemoteName string, uid imap.UID,
	expectedUIDValidity, limit int64) (plain, html string, err error) {
	if expectedUIDValidity <= 0 {
		return "", "", ErrUIDValidityChanged
	}
	selected, err := client.Select(folderRemoteName, nil).Wait()
	if err != nil {
		return "", "", fmt.Errorf("imapengine: select %s: %w", folderRemoteName, err)
	}
	if selected == nil || int64(selected.UIDValidity) != expectedUIDValidity {
		return "", "", ErrUIDValidityChanged
	}
	buffers, err := client.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{
		UID:           true,
		BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
	}).Collect()
	if err != nil {
		return "", "", fmt.Errorf("imapengine: fetch body structure: %w", err)
	}
	if len(buffers) == 0 || buffers[0] == nil {
		return "", "", fmt.Errorf("imapengine: message %d is gone", uid)
	}
	return fetchMessageText(client, uid, buffers[0].BodyStructure, limit)
}

func classifyBodyFetchError(err error) string {
	if err != nil && strings.Contains(err.Error(), " is gone") {
		return repository.BodyFetchErrorGone
	}
	return repository.BodyFetchErrorTransient
}

// fetchMessageText fetches the plain-text and HTML parts of one message and
// transcodes them to UTF-8, capped at limit.
func fetchMessageText(client *imapclient.Client, uid imap.UID, bs imap.BodyStructure, limit int64) (plain, html string, err error) {
	parts := ParseBodyParts(bs)
	if len(parts) == 0 {
		return "", "", nil
	}
	sections := make([]*imap.FetchItemBodySection, 0, len(parts))
	for _, part := range parts {
		sections = append(sections, &imap.FetchItemBodySection{
			Part:    partPath(part.PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: limit},
			Peek:    true,
		})
	}
	buffers, err := client.Fetch(imap.UIDSetNum(uid),
		&imap.FetchOptions{UID: true, BodySection: sections}).Collect()
	if err != nil {
		return "", "", fmt.Errorf("imapengine: fetch body: %w", err)
	}
	if len(buffers) == 0 || buffers[0] == nil {
		return "", "", fmt.Errorf("imapengine: message %d is gone", uid)
	}
	byPart := make(map[string]BodyPart, len(parts))
	for _, part := range parts {
		byPart[part.PartID] = part
	}
	for _, section := range buffers[0].BodySection {
		if section.Section == nil {
			continue
		}
		part, ok := byPart[joinPartPath(section.Section.Part)]
		if !ok {
			continue
		}
		text := string(decodeBodySection(part, section.Bytes, limit))
		if part.ContentType == "text/html" {
			html = appendBodyPart(html, text)
			continue
		}
		plain = appendBodyPart(plain, text)
	}
	return derivePlainText(plain, html), html, nil
}

// folderByID finds one folder of an account by its local id.
func folderByID(folders []repository.Folder, folderID string) (repository.Folder, bool) {
	for _, folder := range folders {
		if folder.ID == folderID {
			return folder, true
		}
	}
	return repository.Folder{}, false
}

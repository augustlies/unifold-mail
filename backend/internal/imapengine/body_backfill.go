package imapengine

import (
	"context"
	"fmt"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Background body backfill policy (docs/BLUEPRINT.md §2.3).
const (
	BackfillWindow    = 7 * 24 * time.Hour
	BackfillRate      = 2
	BackfillBatch     = 20
	BackfillBodyLimit = 2 << 20
)

// fetchTextParts fetches the plain-text and HTML parts of one message and
// transcodes them to UTF-8, capped at BackfillBodyLimit.
func (w *SyncWorker) fetchTextParts(client *imapclient.Client, uid imap.UID, bs imap.BodyStructure) (plain, html string, err error) {
	parts := ParseBodyParts(bs)
	if len(parts) == 0 {
		return "", "", nil
	}
	sections := make([]*imap.FetchItemBodySection, 0, len(parts))
	for _, part := range parts {
		sections = append(sections, &imap.FetchItemBodySection{
			Part:    partPath(part.PartID),
			Partial: &imap.SectionPartial{Offset: 0, Size: BackfillBodyLimit},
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
		text := string(decodeBodySection(part, section.Bytes, BackfillBodyLimit))
		if part.ContentType == "text/html" {
			html = appendBodyPart(html, text)
			continue
		}
		plain = appendBodyPart(plain, text)
	}
	return derivePlainText(plain, html), html, nil
}

// sleepContext waits for d and reports false when ctx was cancelled first.
func sleepContext(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// BackfillRecentBodies fetches the missing bodies of the mail received in the
// last seven days and stores them compressed in message_bodies, at most
// BackfillRate messages per second. A body that cannot be fetched is skipped,
// not fatal: the next pass retries it.
func (w *SyncWorker) BackfillRecentBodies(ctx context.Context, userID, accountID string) error {
	if err := w.validate(userID, accountID); err != nil {
		return err
	}
	since := w.now().Add(-BackfillWindow).UnixMilli()
	pending, err := w.repo.ListRecentUnfetchedMessages(ctx, userID, accountID, since, BackfillBatch)
	if err != nil {
		return err
	}
	if len(pending) == 0 {
		return nil
	}
	folders, err := w.repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return err
	}
	byID := make(map[string]repository.Folder, len(folders))
	for _, folder := range folders {
		byID[folder.ID] = folder
	}
	interval := time.Second / BackfillRate
	for i := range pending {
		if err := ctx.Err(); err != nil {
			return err
		}
		folder, ok := byID[pending[i].FolderID]
		if !ok {
			continue
		}
		if err := w.backfillOne(ctx, userID, &folder, &pending[i]); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			continue
		}
		if i+1 < len(pending) && !sleepContext(ctx, interval) {
			return ctx.Err()
		}
	}
	return nil
}

// backfillOne fetches and stores the body of one message: the folder is selected
// on the worker connection, the text parts are transcoded and handed to
// SaveMessageBody, which also indexes messages_fts.
func (w *SyncWorker) backfillOne(ctx context.Context, userID string, folder *repository.Folder, msg *repository.MessageHeader) error {
	return w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		uids := imap.UIDSetNum(imap.UID(msg.RemoteUID))
		options := &imap.FetchOptions{
			UID:           true,
			BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		}
		buffers, err := client.Fetch(uids, options).Collect()
		if err != nil {
			return fmt.Errorf("imapengine: fetch body structure: %w", err)
		}
		if len(buffers) == 0 || buffers[0] == nil {
			return fmt.Errorf("imapengine: message %d is gone", msg.RemoteUID)
		}
		plain, html, err := w.fetchTextParts(client, imap.UID(msg.RemoteUID), buffers[0].BodyStructure)
		if err != nil {
			return err
		}
		return w.repo.SaveMessageBody(ctx, userID, msg.ID, plain, html)
	})
}

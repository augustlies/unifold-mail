package imapengine

import (
	"context"
	"fmt"
	"io"
	"os"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Reconnect policy of one download: real servers drop idle connections, so the
// worker handed to a download may already be dead. AccountConnManager.Do drops
// a connection that fails with a network error; the download then dials a new
// one and tries exactly once more. A retry is only safe while the client has
// received nothing, so once a byte reached w the first error is final.
const attachmentFetchAttempts = 2

// fetchWithRetry selects the folder and streams one part through the worker,
// retrying once on a fresh connection when the first one turns out broken
// before any byte was written to w.
func (s *AttachmentStreamer) fetchWithRetry(ctx context.Context, fetcher AttachmentFetcher, mailbox string,
	remoteUID, expectedUIDValidity int64, att *repository.AttachmentRecord, w io.Writer, temp *os.File) error {
	if expectedUIDValidity <= 0 {
		return ErrUIDValidityChanged
	}
	out := &countingWriter{w: w}
	var err error
	for attempt := 0; attempt < attachmentFetchAttempts; attempt++ {
		if attempt > 0 {
			if resetErr := resetStaging(temp); resetErr != nil {
				return err
			}
		}
		err = fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
			selected, err := client.Select(mailbox, nil).Wait()
			if err != nil {
				return fmt.Errorf("imapengine: select %s: %w", mailbox, err)
			}
			if selected == nil || int64(selected.UIDValidity) != expectedUIDValidity {
				return ErrUIDValidityChanged
			}
			return s.streamPart(client, remoteUID, att, out, temp)
		})
		if err == nil || out.n > 0 || !isConnBroken(err) || ctx.Err() != nil {
			return err
		}
	}
	return err
}

// resetStaging empties the staging file before a retry: the tee may have
// cached bytes the client never received.
func resetStaging(temp *os.File) error {
	if temp == nil {
		return nil
	}
	if err := temp.Truncate(0); err != nil {
		return err
	}
	_, err := temp.Seek(0, io.SeekStart)
	return err
}

// countingWriter counts the bytes that reached the client.
type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}

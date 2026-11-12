package repository

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"sync"

	"github.com/klauspost/compress/zstd"
)

// bodyCompressionZstd is the value stored in message_bodies.compression. The
// column exists so a future algorithm can be added without a migration
// (AGENTS.md 铁律 4).
const bodyCompressionZstd = "zstd"

// zstdEncoderPool and zstdDecoderPool reuse the (expensive) zstd contexts
// across calls. A zstd.Writer allocates several hundred KB of window buffers,
// so creating one per message would blow the 1GB memory budget of the target
// machine (AGENTS.md 铁律 2).
var (
	zstdEncoderPool = sync.Pool{New: func() any {
		enc, err := zstd.NewWriter(nil,
			zstd.WithEncoderLevel(zstd.SpeedDefault),
			zstd.WithEncoderConcurrency(1),
			zstd.WithWindowSize(1<<20))
		if err != nil {
			// NewWriter only fails on invalid options, which are constants.
			panic(fmt.Sprintf("repository: create zstd encoder: %v", err))
		}
		return enc
	}}
	zstdDecoderPool = sync.Pool{New: func() any {
		dec, err := zstd.NewReader(nil,
			zstd.WithDecoderConcurrency(1),
			zstd.WithDecoderMaxMemory(64<<20))
		if err != nil {
			panic(fmt.Sprintf("repository: create zstd decoder: %v", err))
		}
		return dec
	}}
)

// compressBody zstd-compresses one UTF-8 body. An empty body is stored as NULL
// so a text-only or HTML-only message does not pay for an empty frame.
func compressBody(text string) ([]byte, error) {
	if text == "" {
		return nil, nil
	}
	enc := zstdEncoderPool.Get().(*zstd.Encoder)
	defer zstdEncoderPool.Put(enc)
	compressed := enc.EncodeAll([]byte(text), make([]byte, 0, len(text)/2+64))
	return compressed, nil
}

// decompressBody reverses compressBody. A NULL or empty column decodes to "".
func decompressBody(blob []byte) (string, error) {
	if len(blob) == 0 {
		return "", nil
	}
	dec := zstdDecoderPool.Get().(*zstd.Decoder)
	defer zstdDecoderPool.Put(dec)
	plain, err := dec.DecodeAll(blob, nil)
	if err != nil {
		return "", fmt.Errorf("repository: decompress body: %w", err)
	}
	return string(plain), nil
}

// SaveMessageBody compresses the plain-text and HTML bodies of one message into
// message_bodies, flips messages.body_fetched to 1, fills an empty snippet and
// indexes the plain text in messages_fts, all in one transaction. An empty
// plain body of an HTML-only message is derived from the HTML first. The message must belong to userID;
// a message of another tenant is reported as ErrNotFound and nothing is
// written.
//
// messages_fts is a contentless FTS5 table (content=”), so the row is inserted
// with an explicit rowid equal to the messages rowid: that is what lets a
// search join the index back to messages without storing a second copy of the
// text (docs/BLUEPRINT.md §2.4).
func (r *Repository) SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	plainUTF8 = plainOrDerived(plainUTF8, htmlUTF8)
	plainBlob, err := compressBody(plainUTF8)
	if err != nil {
		return err
	}
	htmlBlob, err := compressBody(htmlUTF8)
	if err != nil {
		return err
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: save message body: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var rowid int64
	var subject, fromName, fromAddress, toJSON, attachmentNames string
	err = tx.QueryRowContext(ctx,
		`SELECT rowid, subject, from_name, from_address, to_json, attachment_names
		 FROM messages WHERE user_id = ? AND id = ?`, userID, messageID).
		Scan(&rowid, &subject, &fromName, &fromAddress, &toJSON, &attachmentNames)
	if err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("message %s: %w", messageID, ErrNotFound)
		}
		return fmt.Errorf("repository: lookup message: %w", err)
	}

	now := nowMillis()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO message_bodies (message_id, user_id, compression,
			body_plain_zstd, body_html_zstd, fetched_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(message_id) DO UPDATE SET
			compression = excluded.compression,
			body_plain_zstd = excluded.body_plain_zstd,
			body_html_zstd = excluded.body_html_zstd,
			fetched_at = excluded.fetched_at
		WHERE message_bodies.user_id = excluded.user_id`,
		messageID, userID, bodyCompressionZstd, plainBlob, htmlBlob, now); err != nil {
		return fmt.Errorf("repository: upsert message body: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE messages SET body_fetched = 1, updated_at = ?
		 WHERE user_id = ? AND id = ?`, now, userID, messageID); err != nil {
		return fmt.Errorf("repository: mark body fetched: %w", err)
	}
	// The sync-time preview fetch is best effort, so a message can reach this
	// point with an empty snippet; fill it from the stored body. A non-empty
	// snippet is never overwritten.
	if preview := bodySnippet(plainUTF8); preview != "" {
		if _, err := tx.ExecContext(ctx,
			`UPDATE messages SET snippet = ?
			 WHERE user_id = ? AND id = ? AND TRIM(snippet) = ''`,
			preview, userID, messageID); err != nil {
			return fmt.Errorf("repository: fill message snippet: %w", err)
		}
	}
	// A contentless FTS5 table cannot be updated in place, so the previous
	// index row is deleted before the new text is inserted.
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM messages_fts WHERE rowid = ?`, rowid); err != nil {
		return fmt.Errorf("repository: clear message index: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO messages_fts (rowid, message_id, user_id, subject, from_text,
			to_text, body_plain, attachment_names)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		rowid, messageID, userID, subject, fromName+" "+fromAddress,
		recipientText(toJSON), plainUTF8, attachmentNames); err != nil {
		return fmt.Errorf("repository: index message body: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: save message body: %w", err)
	}
	return nil
}

// GetMessageBody decompresses the stored bodies of one message. found is false
// when the message has no row in message_bodies yet (body_fetched = 0), which
// is the signal for the caller to fetch the body from the IMAP server.
func (r *Repository) GetMessageBody(ctx context.Context, userID, messageID string) (plainUTF8, htmlUTF8 string, found bool, err error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return "", "", false, fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	var plainBlob, htmlBlob []byte
	err = r.db.QueryRowContext(ctx,
		`SELECT body_plain_zstd, body_html_zstd FROM message_bodies
		 WHERE user_id = ? AND message_id = ?`, userID, messageID).
		Scan(&plainBlob, &htmlBlob)
	if err != nil {
		if err == sql.ErrNoRows {
			return "", "", false, nil
		}
		return "", "", false, fmt.Errorf("repository: get message body: %w", err)
	}
	plainUTF8, err = decompressBody(plainBlob)
	if err != nil {
		return "", "", false, err
	}
	htmlUTF8, err = decompressBody(htmlBlob)
	if err != nil {
		return "", "", false, err
	}
	return plainOrDerived(plainUTF8, htmlUTF8), htmlUTF8, true, nil
}

// indexMessageEnvelopeFTS writes an envelope-level FTS5 row (using snippet as
// body_plain) for a newly inserted message whose full body has not been fetched
// yet, so >=3-character FTS5 searches immediately find its headers and snippet.
func (r *Repository) indexMessageEnvelopeFTS(ctx context.Context, userID, messageID string) error {
	var rowid int64
	var subject, fromName, fromAddress, toJSON, snippet, attachmentNames string
	var bodyFetched int
	err := r.db.QueryRowContext(ctx,
		`SELECT rowid, subject, from_name, from_address, to_json, snippet, attachment_names, body_fetched
		 FROM messages WHERE user_id = ? AND id = ?`, userID, messageID).
		Scan(&rowid, &subject, &fromName, &fromAddress, &toJSON, &snippet, &attachmentNames, &bodyFetched)
	if err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("message %s: %w", messageID, ErrNotFound)
		}
		return fmt.Errorf("repository: lookup message for fts: %w", err)
	}
	if bodyFetched != 0 {
		return nil
	}
	if _, err := r.db.ExecContext(ctx, `DELETE FROM messages_fts WHERE rowid = ?`, rowid); err != nil {
		return fmt.Errorf("repository: clear envelope fts: %w", err)
	}
	if _, err := r.db.ExecContext(ctx, `
		INSERT INTO messages_fts (rowid, message_id, user_id, subject, from_text,
			to_text, body_plain, attachment_names)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		rowid, messageID, userID, subject, fromName+" "+fromAddress,
		recipientText(toJSON), snippet, attachmentNames); err != nil {
		return fmt.Errorf("repository: index envelope fts: %w", err)
	}
	return nil
}

// recipientText flattens the to_json array into the plain text indexed in
// messages_fts.to_text without leaking JSON field names ("name", "address").
func recipientText(toJSON string) string {
	if toJSON == "" || toJSON == "[]" {
		return ""
	}
	var items []struct {
		Name    string `json:"name"`
		Address string `json:"address"`
	}
	if err := json.Unmarshal([]byte(toJSON), &items); err != nil {
		return ""
	}
	var b strings.Builder
	for _, item := range items {
		for _, val := range []string{strings.TrimSpace(item.Name), strings.TrimSpace(item.Address)} {
			if val == "" {
				continue
			}
			if b.Len() > 0 {
				b.WriteByte(' ')
			}
			b.WriteString(val)
		}
	}
	return b.String()
}

// bodyPlainForTest exposes the decompression path to the package tests without
// widening the public API.
func bodyPlainForTest(blob []byte) (string, error) {
	var buf bytes.Buffer
	buf.Write(blob)
	return decompressBody(buf.Bytes())
}

package repository

import (
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
)

type messageCursor struct {
	receivedAt int64
	id         string
}

func (c messageCursor) before(receivedAt int64, id string) bool {
	if c.id == "" {
		return true
	}
	if receivedAt != c.receivedAt {
		return receivedAt < c.receivedAt
	}
	return id < c.id
}

func encodeMessageCursor(receivedAt int64, id string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(receivedAt, 10) + ":" + id))
}

func decodeMessageCursor(cursor string) (messageCursor, error) {
	cursor = strings.TrimSpace(cursor)
	if cursor == "" {
		return messageCursor{}, nil
	}
	malformed := fmt.Errorf("%w: malformed cursor", ErrInvalidArgument)
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return messageCursor{}, malformed
	}
	parts := strings.SplitN(string(raw), ":", 2)
	if len(parts) != 2 {
		return messageCursor{}, malformed
	}
	receivedAt, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || parts[1] == "" {
		return messageCursor{}, malformed
	}
	return messageCursor{receivedAt: receivedAt, id: parts[1]}, nil
}

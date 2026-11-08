package imapengine

import (
	"strings"

	"github.com/emersion/go-imap/v2"
)

// walkBodyStructure visits every single part in DFS pre-order and hands it the
// IMAP part path ("1", "1.2", "2"). Multipart containers are skipped: they hold
// no bytes of their own.
func walkBodyStructure(bs imap.BodyStructure, visit func(partID string, part *imap.BodyStructureSinglePart)) {
	bs.Walk(func(path []int, part imap.BodyStructure) bool {
		single, ok := part.(*imap.BodyStructureSinglePart)
		if !ok {
			return true
		}
		visit(joinPartPath(path), single)
		return true
	})
}

// joinPartPath renders an IMAP part path as "1.2". A single-part message has the
// path [1], which is addressed as "1".
func joinPartPath(path []int) string {
	if len(path) == 0 {
		return "1"
	}
	var b strings.Builder
	for i, num := range path {
		if i > 0 {
			b.WriteByte('.')
		}
		b.WriteString(itoa(num))
	}
	return b.String()
}

// itoa formats a small positive int without pulling strconv into the hot path.
func itoa(n int) string {
	if n <= 0 {
		return "0"
	}
	var digits [8]byte
	pos := len(digits)
	for n > 0 {
		pos--
		digits[pos] = byte('0' + n%10)
		n /= 10
	}
	return string(digits[pos:])
}

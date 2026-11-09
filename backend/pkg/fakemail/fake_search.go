package fakemail

import (
	"strings"
)

// The search and date helpers of the in-memory mailbox store: they parse the
// criteria the engine sends and compare the INTERNALDATE of a message with a
// SINCE date. They live apart from the store so each file stays small.

func parseSearchKeyword(criteria, key string) string {
	upper := strings.ToUpper(criteria)
	marker := strings.ToUpper(key) + " "
	idx := strings.Index(upper, marker)
	if idx < 0 {
		return ""
	}
	rest := strings.TrimSpace(criteria[idx+len(marker):])
	if rest == "" {
		return ""
	}
	if rest[0] == '"' {
		val, _, ok := parseQuoted(rest)
		if ok {
			return val
		}
	}
	if sp := strings.IndexByte(rest, ' '); sp >= 0 {
		rest = rest[:sp]
	}
	return strings.Trim(rest, `"`)
}

func messageContainsTerm(msg Message, term string, includeRaw bool) bool {
	needle := strings.ToLower(term)
	if strings.Contains(strings.ToLower(msg.Subject), needle) {
		return true
	}
	if includeRaw && strings.Contains(strings.ToLower(string(msg.Raw)), needle) {
		return true
	}
	return false
}

// parseSearchUIDRange extracts a "UID start:stop" criterion from SEARCH args.
func parseSearchUIDRange(criteria string) (minUID, maxUID uint32, ok bool) {
	fields := strings.Fields(criteria)
	for i, field := range fields {
		if strings.EqualFold(field, "UID") && i+1 < len(fields) {
			return parseUIDBounds(fields[i+1])
		}
	}
	return 0, 0, false
}

// parseSince extracts the date of a SINCE criterion, e.g. "SINCE 9-Nov-2026".
func parseSince(criteria string) string {
	fields := strings.Fields(criteria)
	for i, field := range fields {
		if strings.EqualFold(field, "SINCE") && i+1 < len(fields) {
			return strings.Trim(fields[i+1], `"`)
		}
	}
	return ""
}

// dateOnOrAfter compares an INTERNALDATE with a SINCE date, both in the
// "8-Nov-2026" form IMAP uses. Only the day matters, so the time is dropped.
func dateOnOrAfter(internalDate, since string) bool {
	day := internalDate
	if idx := strings.IndexByte(day, ' '); idx > 0 {
		day = day[:idx]
	}
	return dayKey(day) >= dayKey(since)
}

// dayKey turns "8-Nov-2026" into a sortable "2026-11-08" key.
func dayKey(value string) string {
	parts := strings.Split(strings.TrimSpace(value), "-")
	if len(parts) != 3 {
		return value
	}
	day := parts[0]
	if len(day) == 1 {
		day = "0" + day
	}
	return parts[2] + "-" + monthKey(parts[1]) + "-" + day
}

func monthKey(name string) string {
	months := []string{"jan", "feb", "mar", "apr", "may", "jun",
		"jul", "aug", "sep", "oct", "nov", "dec"}
	lower := strings.ToLower(strings.TrimSpace(name))
	for i, month := range months {
		if lower == month {
			return []string{"01", "02", "03", "04", "05", "06",
				"07", "08", "09", "10", "11", "12"}[i]
		}
	}
	return "01"
}

package fakemail

import "strings"

// splitCommand splits "T1 LOGIN ..." into tag, command and arguments.
func splitCommand(line string) (tag, command, rest string, ok bool) {
	fields := strings.SplitN(strings.TrimSpace(line), " ", 3)
	if len(fields) < 2 {
		return "", "", "", false
	}
	if len(fields) == 3 {
		rest = fields[2]
	}
	return fields[0], strings.ToUpper(fields[1]), rest, true
}

// parseArguments reads space separated IMAP strings (quoted or atom).
func parseArguments(input string) ([]string, bool) {
	var args []string
	for input = strings.TrimSpace(input); input != ""; {
		if input[0] == '(' {
			return nil, false
		}
		if input[0] == '"' {
			value, rest, ok := parseQuoted(input)
			if !ok {
				return nil, false
			}
			args = append(args, value)
			input = strings.TrimSpace(rest)
			continue
		}
		end := strings.IndexByte(input, ' ')
		if end < 0 {
			return append(args, input), true
		}
		args = append(args, input[:end])
		input = strings.TrimSpace(input[end+1:])
	}
	return args, len(args) > 0
}

// parseQuoted decodes a leading quoted string and returns the remainder.
func parseQuoted(input string) (value, rest string, ok bool) {
	var b strings.Builder
	for i := 1; i < len(input); i++ {
		switch input[i] {
		case '\\':
			if i+1 >= len(input) {
				return "", "", false
			}
			i++
			b.WriteByte(input[i])
		case '"':
			return b.String(), input[i+1:], true
		default:
			b.WriteByte(input[i])
		}
	}
	return "", "", false
}

// parseUIDBounds parses "5:*" or "5:10" or "5" into inclusive UID bounds (max=0 means "*").
func parseUIDBounds(raw string) (minUID, maxUID uint32, ok bool) {
	raw = strings.TrimSpace(raw)
	if colon := strings.IndexByte(raw, ':'); colon >= 0 {
		left, right := strings.TrimSpace(raw[:colon]), strings.TrimSpace(raw[colon+1:])
		start, err := parseUIDAtom(left)
		if err != nil {
			return 0, 0, false
		}
		stop, err := parseUIDAtom(right)
		if err != nil {
			return 0, 0, false
		}
		return start, stop, true
	}
	v, err := parseUIDAtom(raw)
	if err != nil {
		return 0, 0, false
	}
	return v, v, true
}

func parseUIDAtom(s string) (uint32, error) {
	if s == "*" {
		return 0, nil
	}
	var n uint32
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, errInvalidUID
		}
		n = n*10 + uint32(s[i]-'0')
	}
	if len(s) == 0 {
		return 0, errInvalidUID
	}
	return n, nil
}

type uidParseError string

func (e uidParseError) Error() string { return string(e) }

const errInvalidUID = uidParseError("invalid uid")

// quoteMailbox quotes a mailbox name for a LIST response.
func quoteMailbox(name string) string {
	if strings.ContainsAny(name, " ()[]{}%*\"\\") {
		return `"` + strings.ReplaceAll(name, `"`, `\"`) + `"`
	}
	return name
}

// unquoteMailbox strips the quotes of a SELECT argument.
func unquoteMailbox(name string) string {
	if len(name) >= 2 && name[0] == '"' && name[len(name)-1] == '"' {
		return strings.ReplaceAll(name[1:len(name)-1], `\"`, `"`)
	}
	return name
}

// quoteNString renders an IMAP nstring, using NIL for the empty value.
func quoteNString(value string) string {
	if value == "" {
		return "NIL"
	}
	return `"` + strings.ReplaceAll(strings.ReplaceAll(value, `\`, `\\`), `"`, `\"`) + `"`
}



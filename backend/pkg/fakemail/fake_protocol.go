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

package repository

import (
	"context"
	"fmt"
	"strings"
)

const (
	defaultContactSuggestLimit = 10
	maxContactSuggestLimit     = 20
)

// ContactSuggestion represents an autocompleted recipient candidate.
type ContactSuggestion struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Count   int    `json:"-"` // sent + received occurrences
}

// automatedLocalParts are local-part fragments of notification/bounce senders.
// Addresses the user never wrote to are hidden when their local part contains one.
var automatedLocalParts = []string{
	"noreply", "no-reply", "donotreply", "do-not-reply",
	"notification", "mailer-daemon", "postmaster", "bounce",
}

// likeLiteral escapes LIKE wildcards so user input matches literally (ESCAPE '\').
var likeLiteral = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

const contactsBaseQuery = `
WITH raw_contacts AS (
	SELECT TRIM(from_name) AS name, LOWER(TRIM(from_address)) AS address,
	       0 AS is_sent, received_at AS at
	FROM messages
	WHERE user_id = ? AND TRIM(from_address) != ''
	UNION ALL
	SELECT TRIM(COALESCE(json_extract(j.value, '$.name'), '')) AS name,
	       LOWER(TRIM(COALESCE(json_extract(j.value, '$.address'), ''))) AS address,
	       1 AS is_sent,
	       CASE WHEN m.sent_at > 0 THEN m.sent_at ELSE m.received_at END AS at
	FROM messages m
	JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
	JOIN json_each(m.to_json) j
	WHERE m.user_id = ? AND f.role = 'sent'
	  AND json_valid(m.to_json)
	  AND TRIM(COALESCE(json_extract(j.value, '$.address'), '')) != ''
	UNION ALL
	SELECT TRIM(COALESCE(json_extract(j.value, '$.name'), '')) AS name,
	       LOWER(TRIM(COALESCE(json_extract(j.value, '$.address'), ''))) AS address,
	       1 AS is_sent,
	       CASE WHEN m.sent_at > 0 THEN m.sent_at ELSE m.received_at END AS at
	FROM messages m
	JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
	JOIN json_each(m.cc_json) j
	WHERE m.user_id = ? AND f.role = 'sent'
	  AND json_valid(m.cc_json)
	  AND TRIM(COALESCE(json_extract(j.value, '$.address'), '')) != ''
),
own_addresses AS (
	SELECT LOWER(TRIM(email_address)) AS address
	FROM email_accounts
	WHERE user_id = ?
),
grouped AS (
	SELECT address, MAX(name) AS name,
	       SUM(is_sent) AS sent_cnt, SUM(1 - is_sent) AS recv_cnt, MAX(at) AS last_at,
	       CASE WHEN instr(address, '@') > 0
	            THEN substr(address, 1, instr(address, '@') - 1) ELSE address END AS local_part
	FROM raw_contacts
	WHERE address NOT IN (SELECT address FROM own_addresses)
	GROUP BY address
)
SELECT name, address, sent_cnt + recv_cnt
FROM grouped
WHERE `

// SuggestContacts returns up to limit (capped at 20) recipient suggestions,
// excluding the user's own mailbox addresses. People the user has sent mail
// to rank first (sent count, then most recent exchange, then received count).
// A non-empty prefix matches address prefix, display-name substring or
// local-part substring; an empty prefix returns recently written-to contacts.
// Receive-only notification/bounce addresses are never suggested.
func (r *Repository) SuggestContacts(ctx context.Context, userID, prefix string, limit int) ([]ContactSuggestion, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, ErrInvalidArgument
	}
	if limit <= 0 {
		limit = defaultContactSuggestLimit
	} else if limit > maxContactSuggestLimit {
		limit = maxContactSuggestLimit
	}

	args := []any{userID, userID, userID, userID}
	automated := make([]string, 0, len(automatedLocalParts))
	for _, part := range automatedLocalParts {
		automated = append(automated, "local_part LIKE ?")
		args = append(args, "%"+part+"%")
	}
	where := "(sent_cnt > 0 OR NOT (" + strings.Join(automated, " OR ") + "))"

	q := strings.TrimSpace(prefix)
	if q == "" {
		where += " AND sent_cnt > 0"
	} else {
		escaped := likeLiteral.Replace(strings.ToLower(q))
		where += ` AND (address LIKE ? ESCAPE '\' OR LOWER(name) LIKE ? ESCAPE '\' OR local_part LIKE ? ESCAPE '\')`
		args = append(args, escaped+"%", "%"+escaped+"%", "%"+escaped+"%")
	}
	args = append(args, limit)
	query := contactsBaseQuery + where + `
ORDER BY sent_cnt DESC, last_at DESC, recv_cnt DESC, address ASC
LIMIT ?`

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("suggest contacts: %w", err)
	}
	defer rows.Close()

	out := make([]ContactSuggestion, 0)
	for rows.Next() {
		var item ContactSuggestion
		if err := rows.Scan(&item.Name, &item.Address, &item.Count); err != nil {
			return nil, fmt.Errorf("scan contact suggestion: %w", err)
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate contact suggestions: %w", err)
	}
	return out, nil
}

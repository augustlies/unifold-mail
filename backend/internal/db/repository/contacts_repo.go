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
	Count   int    `json:"-"`
}

// SuggestContacts returns up to limit (capped at 20) recipient suggestions
// matching prefix by address prefix or display name substring, ordered by
// frequency descending and excluding the user's own mailbox addresses.
func (r *Repository) SuggestContacts(ctx context.Context, userID, prefix string, limit int) ([]ContactSuggestion, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, ErrInvalidArgument
	}
	q := strings.TrimSpace(prefix)
	if len([]rune(q)) < 1 {
		return []ContactSuggestion{}, nil
	}
	if limit <= 0 {
		limit = defaultContactSuggestLimit
	} else if limit > maxContactSuggestLimit {
		limit = maxContactSuggestLimit
	}

	escaped := escapeLikePattern(strings.ToLower(q))
	addrPattern := escaped + "%"
	namePattern := "%" + escaped + "%"

	const query = `
WITH raw_contacts AS (
	SELECT TRIM(from_name) AS name, LOWER(TRIM(from_address)) AS address
	FROM messages
	WHERE user_id = ? AND TRIM(from_address) != ''
	UNION ALL
	SELECT TRIM(COALESCE(json_extract(j.value, '$.name'), '')) AS name,
	       LOWER(TRIM(COALESCE(json_extract(j.value, '$.address'), ''))) AS address
	FROM messages m
	JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
	JOIN json_each(m.to_json) j
	WHERE m.user_id = ? AND f.role = 'sent'
	  AND json_valid(m.to_json)
	  AND TRIM(COALESCE(json_extract(j.value, '$.address'), '')) != ''
	UNION ALL
	SELECT TRIM(COALESCE(json_extract(j.value, '$.name'), '')) AS name,
	       LOWER(TRIM(COALESCE(json_extract(j.value, '$.address'), ''))) AS address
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
	SELECT address, MAX(name) AS name, COUNT(*) AS cnt
	FROM raw_contacts
	WHERE address NOT IN (SELECT address FROM own_addresses)
	GROUP BY address
)
SELECT name, address, cnt
FROM grouped
WHERE (LOWER(address) LIKE ? ESCAPE '\' OR LOWER(name) LIKE ? ESCAPE '\')
ORDER BY cnt DESC, address ASC
LIMIT ?`

	rows, err := r.db.QueryContext(ctx, query,
		userID, userID, userID, userID,
		addrPattern, namePattern, limit,
	)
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

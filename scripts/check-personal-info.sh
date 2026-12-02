#!/usr/bin/env bash
set -euo pipefail

PATTERNS_B64="ZWN1dFwuZWR1fHN1ZWV4aW58YXVndXN0ZHFlfGF1Z3VzdGxpZXNAfDE1Nzc5MDUxNjIxfDM3MjU0MTQzMDE3fGRxZTM1NTc5NzQ5Mzk="
PATTERNS=$(printf '%s' "$PATTERNS_B64" | base64 -d)

# The public judge demo host (stored base64 like the patterns) is the only allowed match. It is removed
# (case-insensitively, as a whole host name, not as part of a longer one) from each matched line before the
# patterns are tested again.
ALLOWED_HOST_B64="a2lyb3dlZW4uc3VlZXhpbi5kZXY="
ALLOWED_HOST=$(printf '%s' "$ALLOWED_HOST_B64" | base64 -d | sed 's/\./\\./g')
ALLOWED_STRIP="s/(^|[^a-z0-9.-])${ALLOWED_HOST}(\$|[^a-z0-9.-]|\\.(\$|[^a-z0-9]))/\\1\\2/g"

matches=$(git grep -n -I -i -E "$PATTERNS" -- . ':!pnpm-lock.yaml' || true)
failed=0
while IFS= read -r line; do
  [ -n "$line" ] || continue
  content=$(printf '%s' "$line" | sed -E 's/^[^:]*:[0-9]+://' | tr 'A-Z' 'a-z')
  # Run twice so two hosts separated by a single character are both removed.
  content=$(printf '%s' "$content" | sed -E "$ALLOWED_STRIP" | sed -E "$ALLOWED_STRIP")
  if printf '%s' "$content" | grep -q -i -E "$PATTERNS"; then
    printf '%s\n' "$line"
    failed=1
  fi
done <<< "$matches"

if [ "$failed" -ne 0 ]; then
  echo "ERROR: personal info pattern matched above" >&2
  exit 1
fi
